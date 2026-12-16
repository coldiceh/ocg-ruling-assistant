import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
const client = app.slice(
  app.indexOf("async function requestBackendAnswer"),
  app.indexOf("function renderPending"),
);

function createClient(fetchImpl, {
  selectedProfile = "official-astra-low",
  requestId = null,
  onPrepared = null,
  sessionStorageImpl = {
    values: new Map(),
    setItem(key, value) { this.values.set(key, value); },
    getItem(key) { return this.values.get(key) ?? null; },
    removeItem(key) { this.values.delete(key); },
  },
} = {}) {
  return new Function("fetch", "TextDecoder", "onPrepared", "sessionStorage", `
    const appConfig = { answerApiUrl: "https://example.invalid/api/answer" };
    const publicAnswerPreparationStorageKey = "ocg-public-answer-preparation-id";
    let selectedRulingModelProfile = ${JSON.stringify(selectedProfile)};
    let selectedRulingVersion = "latest";
    let analysisRequestId = ${JSON.stringify(requestId ?? 0)};
    let activeAnalysisPhase = null;
    let preparedEvidencePackage = null;
    let preparedEvidenceDiagnostics = null;
    const ui = {
      evidencePackagePanel: { hidden: true },
      evidencePackageStatus: { textContent: "" },
      evidencePackageDownload: { hidden: true },
      evidenceDiagnosticsDownload: { hidden: true },
    };
    const downloads = [];
    function downloadAdminFile(filename, text, type) { downloads.push({ filename, text, type }); }
    const preparedProgress = [];
    function applyPendingStageProgressEvent() {}
    function applyPreparedProgress(progress) {
      preparedProgress.push(progress);
      if (typeof onPrepared === "function") onPrepared(progress);
    }
    function readFiniteDuration(value) {
      if (value === null || value === undefined || value === "") return null;
      const duration = Number(value);
      return Number.isFinite(duration) && duration >= 0 ? duration : null;
    }
    ${client}
    return {
      request: requestBackendAnswer,
      requestPrepared: requestPreparedAnswer,
      preparedProgress,
      setAnalysisRequestId(value) { analysisRequestId = value; },
      getAnalysisRequestId() { return analysisRequestId; },
      getSelectedProfile() { return selectedRulingModelProfile; },
      getPreparedEvidencePackage() { return preparedEvidencePackage; },
      getPreparedEvidenceDiagnostics() { return preparedEvidenceDiagnostics; },
      diagnosticsDownloadHidden() { return ui.evidenceDiagnosticsDownload.hidden; },
      downloadEvidence: downloadPreparedEvidencePackage,
      downloadDiagnostics: downloadPreparedEvidenceDiagnostics,
      clearEvidence: clearPreparedEvidencePackage,
      downloads,
      getActiveAnalysisPhase() { return activeAnalysisPhase; },
      recover: recoverStoredPublicAnswer,
      readStoredPreparationId: readStoredPublicAnswerPreparationId,
    };
  `)(fetchImpl, TextDecoder, onPrepared, sessionStorageImpl);
}

function sse(...events) {
  return new Response(
    events.map(({ type, data = {} }) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join(""),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

function preparedEvent(id = "a".repeat(64), totalMs = 120, evidencePackage = null) {
  return {
    type: "prepared",
    data: {
      preparationId: id,
      ...(evidencePackage ? { evidencePackage } : {}),
      progress: {
        totalMs,
        stageDurationsMs: { understand: totalMs },
      },
    },
  };
}

function answerEvent() {
  return { type: "answer", data: { answer: { effectiveRulingVersion: "latest", verdict: "synthetic" } } };
}

function endEvent() {
  return { type: "end", data: {} };
}

test("prepare/finalize sends the exact two body shapes in serial order", async () => {
  const requests = [];
  const stored = new Map();
  const sessionStorageImpl = {
    setItem(key, value) { stored.set(key, value); },
    getItem(key) { return stored.get(key) ?? null; },
    removeItem(key) { stored.delete(key); },
  };
  const clientInstance = createClient(async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    if (requests.length === 1) {
      return sse(
        { type: "stage_start", data: { stageId: "understand" } },
        preparedEvent(),
        endEvent(),
      );
    }
    assert.equal(clientInstance.readStoredPreparationId(), "a".repeat(64));
    return sse(
      { type: "stage_start", data: { stageId: "generate_ruling" } },
      answerEvent(),
      endEvent(),
    );
  }, { sessionStorageImpl });

  const result = await clientInstance.request("Synthetic question", "latest", { requestId: 0, answerLocale: "ja" });
  assert.equal(result.verdict, "synthetic");
  assert.deepEqual(requests.map((item) => item.url), [
    "https://example.invalid/api/answer?progress=1",
    "https://example.invalid/api/answer?progress=1",
  ]);
  assert.deepEqual(requests[0].body, {
    question: "Synthetic question",
    mode: "rag",
    rulingModelProfile: "official-astra-low",
    evidenceSelector: "luna",
    rulingVersion: "latest",
    answerLocale: "ja",
    action: "prepare",
  });
  assert.deepEqual(requests[1].body, {
    action: "finalize",
    preparationId: "a".repeat(64),
  });
  assert.equal(clientInstance.preparedProgress.length, 1);
  assert.equal(clientInstance.readStoredPreparationId(), "");
});

test("a completed stored preparation is recovered through a read-only status request", async () => {
  const preparationId = "9".repeat(64);
  const stored = new Map([["ocg-public-answer-preparation-id", preparationId]]);
  const sessionStorageImpl = {
    setItem(key, value) { stored.set(key, value); },
    getItem(key) { return stored.get(key) ?? null; },
    removeItem(key) { stored.delete(key); },
  };
  const requests = [];
  const recoveredAnswer = { effectiveRulingVersion: "latest", verdict: "recovered", answerLocale: "en" };
  const clientInstance = createClient(async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({
      status: "completed",
      result: { answer: recoveredAnswer, progress: { totalMs: 240 } },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }, { sessionStorageImpl });

  const recovered = await clientInstance.recover();
  assert.equal(recovered.verdict, recoveredAnswer.verdict);
  assert.equal(recovered.effectiveRulingVersion, "latest");
  assert.equal(recovered.requestedRulingVersion, "latest");
  assert.equal(recovered.answerLocale, "en");
  assert.deepEqual(requests[0].body, { action: "status", preparationId });
  assert.equal(requests[0].options.signal, undefined);
  assert.equal(clientInstance.readStoredPreparationId(), "");
  assert.deepEqual(clientInstance.preparedProgress, [{ totalMs: 240 }]);
});

test("recovery restores the supplemented package after refresh or interrupted finalize", async () => {
  for (const hadFirstPackage of [false, true]) {
    const preparationId = "7".repeat(64);
    const initialDiagnostics = { ruleHints: { bounded: { selectedIds: ["E7"] } } };
    const firstPackage = { text: "FIRST_PACKAGE", filename: "first-evidence.txt", diagnostics: initialDiagnostics };
    const supplemented = { text: "SUPPLEMENTED_PACKAGE", filename: "supplemented-evidence.txt", supplemented: true };
    const stored = new Map([["ocg-public-answer-preparation-id", preparationId]]);
    const requests = [];
    const clientInstance = createClient(async (_url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      if (body.action === "prepare") return sse(preparedEvent(preparationId, 120, firstPackage), endEvent());
      if (body.action === "finalize") throw new TypeError("synthetic_disconnect");
      assert.equal(body.action, "status");
      return Response.json({ status: "completed", result: { answer: {
        effectiveRulingVersion: "latest", verdict: "recovered-supplement", evidencePackage: supplemented,
      } } });
    }, { sessionStorageImpl: {
      setItem(key, value) { stored.set(key, value); },
      getItem(key) { return stored.get(key) ?? null; },
      removeItem(key) { stored.delete(key); },
    } });
    if (hadFirstPackage) {
      await assert.rejects(clientInstance.request("Synthetic question", "latest"));
      assert.deepEqual(clientInstance.getPreparedEvidencePackage(), firstPackage);
    } else {
      assert.equal(clientInstance.getPreparedEvidencePackage(), null);
    }
    const beforeRecovery = requests.length;
    const answer = await clientInstance.recover();
    assert.equal(answer.verdict, "recovered-supplement");
    assert.deepEqual(clientInstance.getPreparedEvidencePackage(), {
      text: supplemented.text, filename: supplemented.filename,
    });
    const trace = clientInstance.getPreparedEvidenceDiagnostics();
    if (hadFirstPackage) {
      assert.equal(trace.currentEvidenceStage, "supplemented_finalize");
      assert.deepEqual(trace.stages[0].diagnostics, initialDiagnostics);
      assert.equal(trace.stages[1].diagnostics, null);
    } else {
      assert.equal(trace, null, "a refresh cannot reconstruct diagnostics not returned by status");
      assert.equal(clientInstance.diagnosticsDownloadHidden(), true);
    }
    assert.deepEqual(requests.slice(beforeRecovery), [{ action: "status", preparationId }]);
    assert.equal(clientInstance.readStoredPreparationId(), "");
  }
});

test("ready and running recovery poll only status for the same preparation until completion", async () => {
  const preparationId = "8".repeat(64);
  const stored = new Map([["ocg-public-answer-preparation-id", preparationId]]);
  const sessionStorageImpl = {
    setItem(key, value) { stored.set(key, value); },
    getItem(key) { return stored.get(key) ?? null; },
    removeItem(key) { stored.delete(key); },
  };
  const requests = [];
  const states = ["ready", "running", "completed"];
  const clientInstance = createClient(async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const status = states.shift();
    return new Response(JSON.stringify(status === "completed"
      ? { status, result: { answer: { effectiveRulingVersion: "latest", verdict: "recovered-after-poll" } } }
      : { status }), { status: 200, headers: { "content-type": "application/json" } });
  }, { sessionStorageImpl });
  const waits = [];

  const recovered = await clientInstance.recover({
    maxAttempts: 3,
    pollIntervalMs: 5,
    wait: async (milliseconds) => { waits.push(milliseconds); },
  });
  assert.equal(recovered.verdict, "recovered-after-poll");
  assert.deepEqual(requests, Array.from({ length: 3 }, () => ({ action: "status", preparationId })));
  assert.deepEqual(waits, [5, 5]);
  assert.equal(requests.some((body) => body.action === "finalize"), false);
  assert.equal(clientInstance.readStoredPreparationId(), "");
});

test("prepare-only sends one prepare request and retains the downloadable package", async () => {
  const requests = [];
  const evidencePackage = { text: "PROMPT_VISIBLE", filename: "question-evidence.txt" };
  const clientInstance = createClient(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return sse(preparedEvent("f".repeat(64), 80, evidencePackage), endEvent());
  });

  const result = await clientInstance.request("Synthetic question", "latest", { prepareOnly: true });
  assert.equal(result.kind, "prepared");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].action, "prepare");
  assert.equal(requests[0].evidenceSelector, "luna");
  assert.deepEqual(clientInstance.getPreparedEvidencePackage(), evidencePackage);
});

test("the page retains the initial trace and downloads it separately without changing evidence or sending requests", async () => {
  const requests = [];
  const ruleHints = {
    queryPlan: { needs: [{ question: "合成子问", ruleQuery: "合成规则查询", qaQuery: "合成问答查询" }] },
    bounded: {
      schedulerContract: { id: "synthetic-rrf" },
      reading: { lanes: [{ channel: "dense", hits: [{ unitKey: "rule:target", sourceRank: 10 }] }],
        offered: [{ unitKey: "rule:target", atomIds: ["rule:target:atom:1"] }],
        omitted: [{ unitKey: "qa:unrelated", reason: "reading_capacity" }] },
      selectedIds: ["E12"], tokenCounts: [{ tokens: 120 }],
    },
  };
  const evidencePackage = { text: "原样正文\r\n第二行\n", filename: "合成-evidence.txt", diagnostics: {
    request: { requestId: "synthetic-request", headers: { authorization: "DO_NOT_KEEP" }, preparationId: "DO_NOT_KEEP" },
    ruleHints: { ...ruleHints, apiKey: "DO_NOT_KEEP", nested: { requestHeaders: { cookie: "DO_NOT_KEEP" },
      refresh_token: "DO_NOT_KEEP", requestBody: { prompt: "DO_NOT_KEEP" } } },
    unknownTransport: { password: "DO_NOT_KEEP" },
  } };
  const clientInstance = createClient(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return requests.length === 1 ? sse(preparedEvent("d".repeat(64), 120, evidencePackage), endEvent())
      : sse(answerEvent(), endEvent());
  });
  await clientInstance.request("Synthetic question", "latest");
  assert.equal(clientInstance.diagnosticsDownloadHidden(), false);
  assert.equal(clientInstance.downloadEvidence(), true);
  assert.equal(clientInstance.downloadDiagnostics(), true);
  assert.equal(requests.length, 2, "both downloads are local and do not rerun a model");
  assert.deepEqual(clientInstance.downloads[0], {
    filename: evidencePackage.filename, text: evidencePackage.text, type: "text/plain;charset=utf-8",
  });
  const traceDownload = clientInstance.downloads[1];
  assert.equal(traceDownload.filename, "ocg-evidence-diagnostics.json");
  assert.equal(traceDownload.type, "application/json;charset=utf-8");
  const trace = JSON.parse(traceDownload.text);
  assert.equal(trace.currentEvidenceStage, "initial_prepare");
  assert.equal(trace.stages[0].diagnostics.request.requestId, "synthetic-request");
  assert.deepEqual(trace.stages[0].diagnostics.ruleHints.queryPlan, ruleHints.queryPlan);
  assert.deepEqual(trace.stages[0].diagnostics.ruleHints.bounded, ruleHints.bounded);
  assert.doesNotMatch(traceDownload.text, /DO_NOT_KEEP|原样正文|authorization|headers|requestBody/iu);
});

test("a supplemented download preserves the initial trace and explicitly distinguishes missing or supplied final trace", async () => {
  for (const withFinalDiagnostics of [false, true]) {
    let calls = 0;
    const initialDiagnostics = { request: { requestId: "initial-request" },
      ruleHints: { queryPlan: { needs: [{ question: "Initial need" }] } } };
    const finalDiagnostics = { ruleHints: { queryPlan: { needs: [{ question: "Supplement need" }] } } };
    const firstPackage = { text: "FIRST_ONLY", filename: "first.txt", diagnostics: initialDiagnostics };
    const supplemented = { text: "UPDATED\r\n正文", filename: "final.txt", supplemented: true,
      ...(withFinalDiagnostics ? { diagnostics: finalDiagnostics } : {}) };
    const clientInstance = createClient(async () => {
      calls++;
      return calls === 1 ? sse(preparedEvent("e".repeat(64), 120, firstPackage), endEvent())
        : sse({ type: "answer", data: { answer: { effectiveRulingVersion: "latest", evidencePackage: supplemented } } }, endEvent());
    });
    await clientInstance.request("Synthetic question", "latest");
    clientInstance.downloadEvidence();
    clientInstance.downloadDiagnostics();
    assert.equal(calls, 2);
    assert.equal(clientInstance.downloads[0].text, supplemented.text);
    assert.equal(clientInstance.downloads[0].filename, supplemented.filename);
    const trace = JSON.parse(clientInstance.downloads[1].text);
    assert.equal(trace.currentEvidenceStage, "supplemented_finalize");
    assert.deepEqual(trace.stages.map((row) => row.stage), ["initial_prepare", "supplemented_finalize"]);
    assert.deepEqual(trace.stages[0].diagnostics, initialDiagnostics);
    assert.deepEqual(trace.stages[1].diagnostics, withFinalDiagnostics ? finalDiagnostics : null);
    assert.doesNotMatch(clientInstance.downloads[1].text, /FIRST_ONLY|UPDATED/u);
  }
});

test("failed finalization retains diagnostics, while a new preparation or Clear removes the previous trace", async () => {
  let calls = 0;
  const evidencePackage = { text: "EVIDENCE", filename: "evidence.txt", diagnostics: {
    ruleHints: { bounded: { selectedIds: ["E3"] } },
  } };
  const clientInstance = createClient(async () => {
    calls++;
    if (calls === 2) return sse({ type: "error", data: { code: "model_provider_timeout" } });
    return sse(preparedEvent("f".repeat(64), 120,
      calls === 3 ? { text: "NEW_WITHOUT_TRACE", filename: "new.txt" } : evidencePackage), endEvent());
  });
  await assert.rejects(clientInstance.request("First question", "latest"));
  assert.equal(clientInstance.downloadDiagnostics(), true);
  await clientInstance.request("Second question", "latest", { prepareOnly: true });
  assert.equal(clientInstance.downloadDiagnostics(), false);
  assert.equal(clientInstance.diagnosticsDownloadHidden(), true);
  assert.equal(clientInstance.getPreparedEvidenceDiagnostics(), null);
  await clientInstance.request("Third question", "latest", { prepareOnly: true });
  assert.equal(clientInstance.diagnosticsDownloadHidden(), false);
  clientInstance.clearEvidence();
  assert.equal(clientInstance.downloadEvidence(), false);
  assert.equal(clientInstance.downloadDiagnostics(), false);
  assert.equal(clientInstance.diagnosticsDownloadHidden(), true);
});

test("Luna choice reaches both evidence-only and complete workflows without a finalize override", async () => {
  for (const prepareOnly of [true, false]) {
    const requests = [];
    const clientInstance = createClient(async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return requests.length === 1
        ? sse(preparedEvent(), endEvent())
        : sse(answerEvent(), endEvent());
    });
    await clientInstance.request("Synthetic question", "latest", { evidenceSelector: "luna", prepareOnly });
    assert.equal(requests[0].evidenceSelector, "luna");
    assert.equal(requests.length, prepareOnly ? 1 : 2);
    if (!prepareOnly) assert.deepEqual(requests[1], { action: "finalize", preparationId: "a".repeat(64) });
  }
});

// 2026-10-16 规则变更: Luna selection (b.ai relay) is the default again and
// Decisions (official API) is the alternative; the 2026-10-14 hidden-Luna
// contract is superseded.
test("the evidence selector defaults to Luna and is labeled in all supported languages", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<label[^>]+for="evidenceSelector"/u);
  assert.match(html, /value="luna" selected>Luna（默认）/u);
  assert.match(html, /<option id="evidenceSelectorDecisions" value="decisions">Decisions<\/option>/u);
  assert.match(app, /evidenceSelector: ui\.evidenceSelector\?\.value \|\| "luna"/u);
  assert.match(app, /"Luna（默认）": "Luna \(default\)"/u);
  assert.match(app, /"Luna（默认）": "Luna（既定）"/u);
  assert.match(app, /"准备证据": "Evidence preparation"/u);
  assert.match(app, /"准备证据": "根拠資料の準備"/u);
  const pendingSource = app.slice(app.indexOf("function setQueryPending"), app.indexOf("function syncRulingVersionButtons"));
  const select = { disabled: false, setAttribute() {} };
  const setPending = new Function("ui", `
    function selectedRulingModelIsAvailable() { return true; }
    function syncRulingModelSelect() {}
    function syncRulingVersionButtons() {}
    ${pendingSource}
    return setQueryPending;
  `)({ analyzeButton: { setAttribute() {} }, evidenceSelector: select });
  setPending(true);
  assert.equal(select.disabled, true);
  setPending(false);
  assert.equal(select.disabled, false);
});

test("legacy answer still completes with only the prepare request", async () => {
  let calls = 0;
  const clientInstance = createClient(async () => {
    calls += 1;
    return sse(answerEvent(), endEvent());
  });

  const result = await clientInstance.request("Synthetic question", "latest");
  assert.equal(result.verdict, "synthetic");
  assert.equal(calls, 1);
});

test("a local out-of-scope refusal validates and renders without a finalize request", async () => {
  let calls = 0;
  const answer = { answerLevel: "out_of_scope", shortAnswer: "仅支持游戏王规则与裁定问题。", riskFlags: ["out_of_scope"] };
  const clientInstance = createClient(async () => {
    calls++;
    return sse({ type: "answer", data: { answer } }, endEvent());
  });
  const result = await clientInstance.request("Synthetic unrelated request", "latest");
  assert.equal(result.answerLevel, "out_of_scope");
  assert.equal(result.effectiveRulingVersion, "latest");
  assert.equal(calls, 1);

  const renderSource = app.slice(app.indexOf("function renderBackendAnswer"), app.indexOf("function renderAnswerVersion"));
  let rendered;
  const render = new Function("renderRagAnswer", `
    let lastRenderedBackendAnswer;
    const ui = { stepsTitle: {}, stepsList: {} };
    function completePendingStages() {}
    function syncAnswerLink() {}
    function renderAnswerVersion() {}
    function renderEngineSimulation() {}
    ${renderSource}
    return renderBackendAnswer;
  `)((value) => { rendered = value; });
  render(result);
  assert.equal(rendered, result);
  assert.match(app, /out_of_scope: \{ confidence: "服务范围", className: "is-caution", title: "本题不在服务范围"/u);

  const risks = app.slice(app.indexOf("function publicRiskLines"), app.indexOf("function ragBudgetLines"));
  const publicRiskLines = new Function(`function formatRiskFlag(value) { return value; } ${risks}; return publicRiskLines;`)();
  assert.deepEqual(publicRiskLines(["out_of_scope"]), []);
});

test("a refusal does not bypass explicit ruling-version validation", async () => {
  for (const versions of [
    { rulingVersion: "invalid-version" },
    { effectiveRulingVersion: "latest", rulingVersion: "invalid-version" },
  ]) {
    const clientInstance = createClient(async () => sse({
      type: "answer", data: { answer: { answerLevel: "out_of_scope", ...versions } },
    }, endEvent()));
    await assert.rejects(clientInstance.request("Synthetic input", "latest"), { code: "ruling_version_response_invalid" });
  }
});

test("preparation progress is applied once and remains accumulated through finalization", async () => {
  const totals = [];
  const clientInstance = createClient(async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.action === "prepare") {
      return sse(
        { type: "stage_end", data: { stageId: "understand", durationMs: 120 } },
        preparedEvent("b".repeat(64), 120),
        endEvent(),
      );
    }
    return sse(
      { type: "tick", data: { stageId: "generate_ruling", serverElapsedMs: 180 } },
      answerEvent(),
      { type: "end", data: { totalMs: 240 } },
    );
  }, { onPrepared: (progress) => totals.push(progress.totalMs) });

  await clientInstance.request("Synthetic question", "latest");
  assert.deepEqual(totals, [120]);
  assert.deepEqual(clientInstance.preparedProgress.map((item) => item.totalMs), [120]);
});

test("no final request occurs after cancellation or stale request", async () => {
  for (const scenario of ["cancel", "stale"]) {
    let calls = 0;
    let controller;
    const requestController = new AbortController();
    const clientInstance = createClient(async (_url, options) => {
      calls += 1;
      controller = options.signal;
      return sse(preparedEvent(), endEvent());
    }, {
      requestId: 1,
      onPrepared: () => {
        if (scenario === "cancel") controller?.abort();
      },
    });
    if (scenario === "stale") clientInstance.setAnalysisRequestId(2);
    await assert.rejects(clientInstance.request("Synthetic question", "latest", {
      requestId: 1,
      signal: requestController.signal,
    }));
    assert.equal(calls, 1, scenario);
    assert.equal(clientInstance.preparedProgress.length, scenario === "stale" ? 0 : 1, scenario);
  }
});

test("errors and malformed terminal events stop before finalization", async () => {
  const cases = [
    ["error", sse({ type: "error", data: { code: "synthetic_failure" } })],
    ["missing end", sse(preparedEvent())],
    ["invalid token", sse(preparedEvent("not-a-token"), endEvent())],
    ["duplicate prepared", sse(preparedEvent(), preparedEvent(), endEvent())],
    ["mixed answer and prepared", sse(answerEvent(), preparedEvent(), endEvent())],
  ];
  for (const [label, response] of cases) {
    let calls = 0;
    const clientInstance = createClient(async () => {
      calls += 1;
      return response;
    });
    await assert.rejects(clientInstance.request("Synthetic question", "latest"), undefined, label);
    assert.equal(calls, 1, label);
  }
});

test("prepared on the final stream is rejected without another request", async () => {
  let calls = 0;
  const clientInstance = createClient(async (_url, options) => {
    calls += 1;
    return calls === 1
      ? sse(preparedEvent("c".repeat(64)), endEvent())
      : sse(preparedEvent("d".repeat(64)), endEvent());
  });
  await assert.rejects(clientInstance.request("Synthetic question", "latest"));
  assert.equal(calls, 2);
});

test("a prepared evidence package remains available when finalization fails", async () => {
  let calls = 0;
  const evidencePackage = { text: "PROMPT_VISIBLE", filename: "retained-evidence.txt" };
  const clientInstance = createClient(async () => {
    calls += 1;
    return calls === 1
      ? sse(preparedEvent("e".repeat(64), 120, evidencePackage), endEvent())
      : sse({ type: "error", data: { code: "model_provider_timeout" } });
  });

  await assert.rejects(clientInstance.request("Synthetic question", "latest"));
  assert.equal(calls, 2);
  assert.deepEqual(clientInstance.getPreparedEvidencePackage(), evidencePackage);
});

test("preparation HTTP conflicts and stream failures remain request failures", async () => {
  for (const [status, code] of [[409, "answer_preparation_in_progress"], [410, "answer_preparation_missing"]]) {
    const clientInstance = createClient(async () => ({
      ok: false,
      status,
      json: async () => ({ code, error: "Synthetic preparation state" }),
    }));
    await assert.rejects(clientInstance.request("Synthetic question", "latest"), (error) => {
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      assert.equal(error.requestFailure, true);
      assert.equal(error.publicMessage, "Synthetic preparation state");
      return true;
    });
  }

  const clientInstance = createClient(async () => sse({
    type: "error",
    data: {
      code: "answer_preparation_storage_unavailable",
      statusCode: 503,
      error: "Synthetic storage failure",
    },
  }));
  await assert.rejects(clientInstance.request("Synthetic question", "latest"), (error) => {
    assert.equal(error.code, "answer_preparation_storage_unavailable");
    assert.equal(error.status, 503);
    assert.equal(error.requestFailure, true);
    assert.equal(error.publicMessage, "Synthetic storage failure");
    return true;
  });
});

test("editing the question does not abort or invalidate a dispatched final request", () => {
  const source = app.slice(
    app.indexOf("function scheduleAnalysis"),
    app.indexOf("init();", app.indexOf("function scheduleAnalysis")),
  );
  let cleared = 0;
  let reset = 0;
  const run = new Function("clearTimeout", "clearPreparedEvidencePackage", "resetAnalysis", `
    let analysisTimer = 7;
    let analysisRequestId = 11;
    let activeAnalysisPhase = "finalize";
    const appConfig = { answerApiUrl: "https://example.invalid/api/answer" };
    const ui = { questionInput: { value: "edited while finalizing" } };
    function analyzeQuestion() {}
    function setTimeout() { throw new Error("must not schedule another request"); }
    ${source}
    scheduleAnalysis();
    return { analysisRequestId, activeAnalysisPhase };
  `)(() => {}, () => { cleared += 1; }, () => { reset += 1; });

  assert.deepEqual(run, { analysisRequestId: 11, activeAnalysisPhase: "finalize" });
  assert.equal(cleared, 0);
  assert.equal(reset, 0);
});

test("the prepared evidence reaches the page before the finalize request; a failing display changes nothing", async () => {
  const preview = [
    { id: "ocg-rule:c03:atom:58", type: "rule-doc", title: "战斗阶段流程 ¶", sourceUrl: "https://example.invalid/rule", text: "正文" },
    { id: "faq-7574-2", type: "card-faq", title: "奥尼斯特 FAQ 2", sourceUrl: "https://example.invalid/faq" },
    { title: "no id: dropped" },
    "not an object",
  ];
  const order = [];
  const respond = (url, options) => {
    const { action } = JSON.parse(options.body);
    order.push(action);
    if (action === "prepare") {
      const event = preparedEvent("c".repeat(64));
      event.data.evidencePreview = preview;
      return sse(event, endEvent());
    }
    return sse(answerEvent(), endEvent());
  };
  const shown = [];
  const result = await createClient(async (url, options) => respond(url, options)).request("Synthetic question", "latest", {
    requestId: 0,
    onEvidencePrepared: (prepared) => { order.push("shown"); shown.push(prepared.evidencePreview); },
  });
  assert.equal(result.verdict, "synthetic");
  assert.deepEqual(order, ["prepare", "shown", "finalize"]);
  assert.deepEqual(shown, [preview.slice(0, 2)], "only plain objects with an id are kept, unchanged");

  order.length = 0;
  const unaffected = await createClient(async (url, options) => respond(url, options)).request("Synthetic question", "latest", {
    requestId: 0,
    onEvidencePrepared: () => { order.push("shown"); throw new Error("display failure"); },
  });
  assert.equal(unaffected.verdict, "synthetic");
  assert.deepEqual(order, ["prepare", "shown", "finalize"]);
});

test("a prepare-only request does not show the evidence list", async () => {
  let shown = 0;
  const result = await createClient(async () => {
    const event = preparedEvent("d".repeat(64));
    event.data.evidencePreview = [{ id: "x", title: "X" }];
    return sse(event, endEvent());
  }).request("Synthetic question", "latest", { requestId: 0, prepareOnly: true, onEvidencePrepared: () => { shown += 1; } });
  assert.equal(result.kind, "prepared");
  assert.equal(shown, 0);
});

test("a prepare-only result is finalized later with one finalize request for the same preparation", async () => {
  const requests = [];
  const clientInstance = createClient(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return sse({ type: "stage_start", data: { stageId: "generate_ruling" } }, answerEvent(), endEvent());
  });
  const answer = await clientInstance.requestPrepared("b".repeat(64), "latest", { requestId: 0 });
  assert.equal(answer.verdict, "synthetic");
  assert.deepEqual(requests, [{ action: "finalize", preparationId: "b".repeat(64) }], "the evidence is not prepared again");
});

test("a finalized answer from a supplementary round replaces the downloadable package", async () => {
  const prepared = { text: "FIRST_PACKAGE", filename: "ocg-evidence.txt" };
  const supplemented = { text: "SUPPLEMENTED_PACKAGE", filename: "ocg-evidence.txt", supplemented: true };
  let calls = 0;
  const clientInstance = createClient(async () => {
    calls += 1;
    return calls === 1
      ? sse(preparedEvent("f".repeat(64), 120, prepared), endEvent())
      : sse({ type: "phase_start", data: { phase: "evidence_supplement" } },
        { type: "phase_end", data: { phase: "evidence_supplement" } },
        { type: "answer", data: { answer: { effectiveRulingVersion: "latest", verdict: "synthetic", evidencePackage: supplemented } } },
        endEvent());
  });
  const answer = await clientInstance.request("Synthetic question", "latest");
  assert.equal(answer.verdict, "synthetic");
  assert.deepEqual(clientInstance.getPreparedEvidencePackage(), { text: "SUPPLEMENTED_PACKAGE", filename: "ocg-evidence.txt" });

  calls = 0;
  const unchanged = createClient(async () => {
    calls += 1;
    return calls === 1 ? sse(preparedEvent("f".repeat(64), 120, prepared), endEvent()) : sse(answerEvent(), endEvent());
  });
  await unchanged.request("Synthetic question", "latest");
  assert.deepEqual(unchanged.getPreparedEvidencePackage(), prepared);
});

test("the evidence_supplement phase tells the reader that evidence is being searched again", () => {
  const render = app.slice(app.indexOf("function renderPendingStages"), app.indexOf("function completePendingStages"));
  const lineStart = app.indexOf("function lt(");
  const lt = app.slice(lineStart, app.indexOf("\n", lineStart));
  const page = new Function("document", `
    let selectedUiLocale = "zh-CN";
    let pendingStageStates = [{ status: "running", durationMs: null, activeElapsedMs: 0 }];
    let pendingStageIndex = 0;
    let pendingPipelineStatus = "running";
    let pendingPipelinePhase = "";
    const ui = { pipelineStageList: { appendChild() {} }, verdictTitle: { textContent: "" }, verdictBody: { textContent: "" } };
    function getPendingStages() { return [{ id: "generate_ruling", label: "生成裁定", body: "正在根据已准备的资料生成裁定分析。" }]; }
    function clearElement() {}
    function tr(value) { return value; }
    function formatPendingStageDuration() { return ""; }
    function renderPendingPipelineTotal() {}
    ${lt}
    ${render}
    return (phase, locale) => {
      pendingPipelinePhase = phase;
      selectedUiLocale = locale;
      renderPendingStages();
      return { title: ui.verdictTitle.textContent, body: ui.verdictBody.textContent };
    };
  `)({ createElement: () => ({ append() {} }) });
  const zh = page("evidence_supplement", "zh-CN");
  assert.equal(zh.title, "证据不足，正在补充检索…");
  assert.match(zh.body, /只补一次/u);
  assert.equal(page("evidence_supplement", "en").title, "Evidence insufficient, running a supplementary search…");
  assert.equal(page("evidence_supplement", "ja").title, "根拠が不足しているため、追加検索しています…");
  assert.equal(page("", "zh-CN").title, "正在生成裁定");
});
