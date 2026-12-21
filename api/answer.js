import {
  answerPublicRulingQuestion,
  createPublicAnswerAbortContext,
  declaredRequestBodyBytes,
  getPublicAnswerModelInfo,
  parsePublicAnswerPayload,
  persistPublicAnswerLatency,
  publicAnswerHttpError,
  readPublicAnswerAvailability,
} from "../backend/publicAnswerService.mjs";
import {
  classifyPublicRequestChannel,
  presentPublicAnswer,
} from "../backend/publicAnswerPresentation.mjs";
import {
  beginPublicAnswerEventStream,
  createPublicAnswerProgress,
  sendPublicAnswerEvent,
  wantsPublicAnswerProgress,
} from "../backend/publicAnswerProgress.mjs";
import { createPublicAnswerPreparationStore, publicAnswerShareRecord } from "../backend/publicAnswerPreparationStore.mjs";
import { answerSourceChanges } from "../backend/answerSourceChanges.mjs";
import { translatePublicSource } from "../backend/publicSourceTranslation.mjs";
import { enforcePublicRequestRateLimit } from "../backend/publicRequestRateLimit.mjs";
import { readQueryAuditRequestContext } from "../backend/publicQueryAudit.mjs";
import { preparePublicAnswer, finalizePublicAnswer, preparedAnswerProgress } from "../backend/publicPreparedAnswerService.mjs";
import { awaitEngineReproAtMainCompletion, engineReproSectionText, engineReproWaitDeadline } from "../backend/engineRepro/session.mjs";
import {
  buildPublicOfftopicRiskControlAnswer,
  readPublicOfftopicRiskControl,
} from "../backend/publicOfftopicRiskControl.mjs";
const allowedOrigin = process.env.ALLOWED_ORIGIN || "*";

export function createPublicAnswerHandler({
  env = process.env,
  createStore = createPublicAnswerPreparationStore,
  prepare = preparePublicAnswer,
  finalize = finalizePublicAnswer,
  readRiskControl = readPublicOfftopicRiskControl,
  rateLimit = enforcePublicRequestRateLimit,
  answer = answerPublicRulingQuestion,
  translate = translatePublicSource,
  compareSources = answerSourceChanges,
  waitEngineRepro = awaitEngineReproAtMainCompletion,
  now = Date.now,
} = {}) {
return async function handler(request, response) {
  setCors(response);

  if (request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }

  if (request.method === "GET") {
    const shareId = readShareQuery(request);
    if (shareId !== null) {
      await respondWithAnswerShare({ response, shareId, env, createStore, compareSources });
      return;
    }
    response.status(200).json(await getPublicAnswerModelInfo({ env }));
    return;
  }

  if (request.method !== "POST") {
    response.status(405).json({ error: "Method not allowed" });
    return;
  }

  const requestAbort = createPublicAnswerAbortContext(request, response);
  try {
    const requestChannel = classifyPublicRequestChannel(request.body);
    const payload = parsePublicAnswerPayload(request.body, {
      declaredBytes: declaredRequestBodyBytes(request),
    });
    await rateLimit({ request, env, action: payload.action, signal: requestAbort.signal });
    if (payload.action === "translate_source") {
      const availability = await readPublicAnswerAvailability({ env, readRiskControl });
      if (availability?.active) {
        throw Object.assign(new Error("服务暂时暂停，请稍后重试。"), { code: "public_service_paused", statusCode: 503 });
      }
      const result = await translate({ payload, store: createStore({ env }), env,
        signal: requestAbort.signal });
      response.status(result.status === "pending" ? 202 : 200).json(result);
      return;
    }
    if (["prepare", "finalize", "status"].includes(payload.action)) {
      await answerInSeparateRequest({ request, response, requestAbort, requestChannel,
        payload, env, store: createStore({ env }), prepare, finalize, readRiskControl, now, waitEngineRepro });
      return;
    }
    if (wantsPublicAnswerProgress(request, requestChannel)) {
      await answerWithProgressStream({
        request,
        response,
        requestAbort,
        requestChannel,
        payload,
        env,
        answer,
      });
      return;
    }
    const result = await answer({
      payload,
      env,
      requestContext: readQueryAuditRequestContext(request, env),
      signal: requestAbort.signal,
    });
    response.status(200).json(presentPublicAnswer(result.answer, {
      channel: requestChannel,
      env,
    }));
    // The answer is already on the wire. This best-effort write cannot replace
    // or delay the successful response observed by the client.
    await persistPublicAnswerLatency({
      latency: result.latency,
      env,
    }).catch(() => null);
  } catch (error) {
    if (requestAbort.signal.aborted) return;
    const httpError = publicAnswerHttpError(error);
    if (httpError.payload.retryAfterSeconds) response.setHeader("Retry-After", String(httpError.payload.retryAfterSeconds));
    response.status(httpError.statusCode).json(httpError.payload);
  } finally {
    requestAbort.cleanup();
  }
};
}

export default createPublicAnswerHandler();

// 仅引擎复现: after the evidence is prepared, the same request waits for the engine reproduction that the
// preparation started (by history record id, up to this invocation's own limit) and returns its section
// with the preparation; the final model is not called. A preparation without a reproduction (switch off,
// no card in the question, nothing stored) reads not_started.
async function engineOnlySection(wait, { env, waitEngineRepro }) {
  if (!wait?.auditId || !Number.isFinite(wait.requestStartedAt)) return { status: "not_started" };
  const section = await waitEngineRepro({ env, auditId: wait.auditId, requestStartedAt: wait.requestStartedAt,
    waitDeadlineAt: engineReproWaitDeadline(wait.requestStartedAt, env) }).catch(() => null);
  if (!section) return { status: "not_started" };
  return { status: section.status, questionStatus: section.questionStatus || null,
    ...(section.shownStatus ? { shownStatus: section.shownStatus } : {}),
    concise: engineReproSectionText(section), rendered: typeof section.rendered === "string" ? section.rendered : null };
}

async function answerInSeparateRequest({ request, response, requestAbort, requestChannel,
  payload, env, store, prepare, finalize, readRiskControl, now, waitEngineRepro }) {
  const streaming = wantsPublicAnswerProgress(request, requestChannel);
  if (payload.action === "status") {
    const status = await store.status(payload.preparationId);
    response.status(200).json({
      status: status.state,
      ...(status.result ? {
        result: {
          ...status.result,
          answer: presentPublicAnswer(status.result.answer, { channel: "web", env }),
        },
      } : {}),
    });
    return;
  }
  if (payload.action === "finalize") {
    const activeControl = await readPublicAnswerAvailability({ env, readRiskControl });
    if (activeControl?.active === true) {
      const answer = presentPublicAnswer(
        buildPublicOfftopicRiskControlAnswer({ status: activeControl, env }),
        { channel: requestChannel, env },
      );
      if (streaming) {
        beginPublicAnswerEventStream(response);
        const measured = createPublicAnswerProgress().complete();
        sendPublicAnswerEvent(response, "answer", { answer, progress: measured });
        sendPublicAnswerEvent(response, "end", measured);
        response.end();
      } else {
        response.status(200).json(answer);
      }
      return;
    }
  }

  // Claim is an atomic one-way state transition before any final generation.
  // Unknown claim outcomes are never retried or treated as authorization.
  const claim = payload.action === "finalize" ? await store.claim(payload.preparationId) : null;
  const finalizeStartedAtMs = claim?.state === "claimed" ? now() : null;
  if (streaming) beginPublicAnswerEventStream(response);
  const progress = createPublicAnswerProgress({
    emit: streaming ? (type, data) => sendPublicAnswerEvent(response, type, data) : () => {},
    ...(claim?.state === "claimed" ? {
      initialProgress: preparedAnswerProgress(claim.preparation), initialStageId: "generate_ruling",
    } : {}),
  });
  let timer;
  try {
    let result;
    let measured;
    if (claim?.state === "completed") {
      result = claim.result;
      measured = result.progress;
    } else {
      progress.start();
      timer = setInterval(() => progress.tick(), 1000);
      timer.unref?.();
      result = payload.action === "prepare"
        ? await prepare({ payload, env, signal: requestAbort.signal, progress, store,
          requestContext: readQueryAuditRequestContext(request, env) })
        : await finalize({ preparation: claim.preparation, env, signal: requestAbort.signal, progress });
      measured = result.progress || progress.complete();
      if (claim?.state === "claimed") {
        const finalizeCompletedAtMs = now();
        const completionPersistenceStartedAtMs = now();
        result = {
          ...result,
          answer: {
            ...result.answer,
            debug: {
              ...result.answer?.debug,
              requestDiagnostics: {
                ...result.answer?.debug?.requestDiagnostics,
                preparationId: payload.preparationId,
                finalizeStartedAt: new Date(finalizeStartedAtMs).toISOString(),
                finalizeCompletedAt: new Date(finalizeCompletedAtMs).toISOString(),
                completionPersistenceStartedAt: new Date(completionPersistenceStartedAtMs).toISOString(),
              },
            },
          },
          latency: {
            ...result.latency,
            preparationId: payload.preparationId,
            finalizeStartedAtMs,
            finalizeCompletedAtMs,
            completionPersistenceStartedAtMs,
          },
        };
        if (Array.isArray(result.answer?.usedEvidence) && result.answer.usedEvidence.length) {
          try {
            if (await store.saveSourceSnapshot(payload.preparationId, result.answer.usedEvidence)) {
              result.answer.sourceSnapshotId = payload.preparationId;
            }
          } catch { /* The answer remains readable if translation storage is unavailable. */ }
        }
        // The answer's own link (?a=<id>). Saved before completion so a page that recovers this
        // answer after a refresh gets the link too. Without storage the answer is shown without one.
        try {
          const shareId = await store.saveAnswerShare(publicAnswerShareRecord({
            question: claim.preparation?.question, answer: result.answer, progress: measured,
            createdAt: new Date(finalizeCompletedAtMs).toISOString(),
          }));
          if (shareId) result.answer.shareId = shareId;
        } catch { /* A missing link never withholds the answer. */ }
        // A storage acknowledgement failure must not discard a real answer.
        // The record stays running/completed, preventing duplicate generation.
        try {
          await store.complete(payload.preparationId, { ...result, progress: measured });
        } catch (error) {
          result = {
            ...result,
            answer: {
              ...result.answer,
              debug: {
                ...result.answer?.debug,
                requestDiagnostics: {
                  ...result.answer?.debug?.requestDiagnostics,
                  completionPersistence: {
                    status: "save-unconfirmed",
                    code: error?.code || "answer_preparation_save_unconfirmed",
                  },
                },
              },
            },
          };
        }
      }
    }
    if (requestAbort.signal.aborted) return;
    if (result.preparationId) {
      let engineRepro = null;
      if (payload.engineOnly === true) {
        if (streaming) sendPublicAnswerEvent(response, "phase_start", { phase: "engine_repro" });
        engineRepro = await engineOnlySection(result.engineReproWait, { env, waitEngineRepro });
        if (requestAbort.signal.aborted) return;
      }
      const prepared = { preparationId: result.preparationId, progress: measured,
        evidencePreview: result.evidencePreview || [], evidencePackage: result.evidencePackage,
        ...(engineRepro ? { engineRepro } : {}) };
      if (streaming) {
        sendPublicAnswerEvent(response, "prepared", prepared);
        sendPublicAnswerEvent(response, "end", measured);
        response.end();
      } else {
        response.status(200).json({ status: "evidence_prepared", ...prepared });
      }
      return;
    }
    const answer = presentPublicAnswer(result.answer, { channel: requestChannel, env });
    if (streaming) {
      sendPublicAnswerEvent(response, "answer", { answer, progress: measured });
      sendPublicAnswerEvent(response, "end", measured);
      response.end();
    } else {
      response.status(200).json(answer);
    }
    if (claim?.state !== "completed") {
      await persistPublicAnswerLatency({ latency: result.latency, env }).catch(() => null);
    }
  } catch (error) {
    if (claim?.state === "claimed") await store.fail(payload.preparationId).catch(() => null);
    if (requestAbort.signal.aborted) return;
    if (!streaming) throw error;
    const stageId = progress.activeStageId;
    const measured = progress.fail();
    const httpError = publicAnswerHttpError(error);
    sendPublicAnswerEvent(response, "error", { ...httpError.payload, statusCode: httpError.statusCode,
      stageId, serverElapsedMs: measured.totalMs });
    sendPublicAnswerEvent(response, "end", measured);
    response.end();
  } finally {
    clearInterval(timer);
  }
}

async function answerWithProgressStream({
  request,
  response,
  requestAbort,
  requestChannel,
  payload,
  env,
  answer,
}) {
  beginPublicAnswerEventStream(response);
  const progress = createPublicAnswerProgress({
    emit: (type, data) => sendPublicAnswerEvent(response, type, data),
  });
  progress.start();
  const tickTimer = setInterval(() => progress.tick(), 1_000);
  tickTimer.unref?.();
  try {
    const result = await answer({
      payload,
      env,
      requestContext: readQueryAuditRequestContext(request, env),
      signal: requestAbort.signal,
      progress,
    });
    const measuredProgress = progress.complete();
    // Named differently from the injected `answer` function above: a block-scoped
    // `const answer` here would shadow it and make the `await answer(...)` call a
    // temporal-dead-zone error, which broke this single-request stream route.
    const presented = presentPublicAnswer(result.answer, {
      channel: requestChannel,
      env,
    });
    sendPublicAnswerEvent(response, "answer", { answer: presented, progress: measuredProgress });
    sendPublicAnswerEvent(response, "end", measuredProgress);
    response.end();
    await persistPublicAnswerLatency({
      latency: result.latency,
      env,
    }).catch(() => null);
  } catch (error) {
    if (requestAbort.signal.aborted) return;
    const activeStageId = progress.activeStageId;
    const measuredProgress = progress.fail();
    const httpError = publicAnswerHttpError(error);
    sendPublicAnswerEvent(response, "error", {
      ...httpError.payload,
      statusCode: httpError.statusCode,
      stageId: activeStageId,
      serverElapsedMs: measuredProgress.totalMs,
    });
    sendPublicAnswerEvent(response, "end", measuredProgress);
    response.end();
  } finally {
    clearInterval(tickTimer);
  }
}

// GET /api/answer?share=<id> reads storage and the deployed source snapshot only.
function readShareQuery(request) {
  let value = request?.query?.share;
  if (value === undefined) {
    try {
      value = new URL(String(request?.url || ""), "http://localhost").searchParams.get("share") ?? undefined;
    } catch {
      value = undefined;
    }
  }
  if (Array.isArray(value)) value = value[0];
  return value === undefined || value === null ? null : String(value);
}

async function respondWithAnswerShare({ response, shareId, env, createStore, compareSources }) {
  try {
    const record = await createStore({ env }).readAnswerShare(shareId);
    let sourceChanges = [];
    try {
      sourceChanges = await compareSources(record.answer?.usedEvidence);
    } catch { /* A failed comparison must not break the link or claim a change. */ }
    // The answer is immutable, but its source notices depend on the release.
    response.setHeader("cache-control", "public, max-age=0, s-maxage=300");
    response.status(200).json({
      share: {
        id: shareId,
        createdAt: record.createdAt || null,
        question: typeof record.question === "string" ? record.question : "",
        answer: presentPublicAnswer({ ...record.answer, shareId,
          ...(sourceChanges.length ? { sourceChanges } : {}) }, { channel: "web", env }),
        ...(record.progress ? { progress: record.progress } : {}),
      },
    });
  } catch (error) {
    const httpError = publicAnswerHttpError(error);
    response.setHeader("cache-control", "no-store");
    response.status(httpError.statusCode).json(httpError.payload);
  }
}

function setCors(response) {
  response.setHeader("access-control-allow-origin", allowedOrigin);
  response.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  response.setHeader("access-control-allow-headers", "content-type");
  response.setHeader("access-control-expose-headers", "Retry-After");
}
