import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { createPublicAnswerHandler } from "../api/answer.js";
import {
  createPublicAnswerPreparationStore,
  isPublicAnswerShareId,
  PUBLIC_ANSWER_SHARE_MAX_BYTES,
  publicAnswerShareRecord,
  publicAnswerShareTtlSeconds,
} from "../backend/publicAnswerPreparationStore.mjs";
import { preparePublicAnswer, finalizePublicAnswer } from "../backend/publicPreparedAnswerService.mjs";

// Answer links (?a=<id>): a finished answer is kept under a random id and read back with
// GET /api/answer?share=<id>. Synthetic Redis and synthetic models; nothing here calls a provider.

const env = { MODEL_PROVIDER: "mock", PUBLIC_RULING_MODEL_PROFILE: "official-astra-low",
  UPSTASH_REDIS_REST_URL: "https://redis.invalid", UPSTASH_REDIS_REST_TOKEN: "test-only-secret", VERCEL_GIT_COMMIT_SHA: "test-release" };
const question = "Synthetic linked question";
const body = { action: "prepare", question, mode: "rag", rulingVersion: "latest", rulingModelProfile: "official-astra-low" };
const continuation = { promptBundle: { prompt: "Synthetic exact prompt\n[]", allowedEvidenceIds: [] }, evidence: { records: [], empty: null }, cardResolution: { resolvedCards: [] } };
const DAY = 24 * 60 * 60;

function redis() {
  const values = new Map();
  const commands = [];
  const fetchImpl = async (url, options) => {
    assert.equal(url, env.UPSTASH_REDIS_REST_URL);
    const args = JSON.parse(options.body);
    commands.push(args);
    let result;
    if (args[0] === "SET") {
      result = values.has(args[1]) ? null : "OK";
      if (result) values.set(args[1], args[2]);
    } else if (args[0] === "GET") {
      result = values.get(args[1]) ?? null;
    } else {
      assert.equal(args[0], "EVAL");
      const [, script, , key, deployment] = args;
      const raw = values.get(key);
      const record = raw ? JSON.parse(raw) : null;
      if (script.includes("record.state = ARGV[2]")) {
        result = record?.state === "running" ? "saved" : "conflict";
        if (result === "saved") values.set(key, JSON.stringify({ ...record, state: args[5], result: args[6] }));
      } else if (!record) result = ["missing"];
      else if (record.deployment !== deployment) result = ["deployment_changed"];
      else if (record.state === "completed") result = ["completed", record.result];
      else if (!script.includes('"claimed"') || record.state !== "ready") result = [record.state];
      else {
        values.set(key, JSON.stringify({ ...record, state: "running" }));
        result = ["claimed", record.preparation];
      }
    }
    return { ok: true, json: async () => ({ result }) };
  };
  return { values, commands, fetchImpl, store: createPublicAnswerPreparationStore({ env, fetchImpl }) };
}

function response() {
  return Object.assign(new EventEmitter(), {
    statusCode: 0, chunks: [], headers: {}, writableEnded: false,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; this.writableEnded = true; return this; },
    write(value) { this.chunks.push(value); },
    end() { this.writableEnded = true; }, flushHeaders() {},
  });
}
const post = (payload) => ({ method: "POST", url: "/api/answer?progress=1", headers: { accept: "text/event-stream" }, body: payload });
const events = (res) => res.chunks.join("").split("\n\n").filter(Boolean)
  .map((block) => ({ type: block.split("\n")[0].slice(7), data: JSON.parse(block.split("\n")[1].slice(6)) }));

const finalAnswer = () => ({
  shortAnswer: "Final synthetic answer", rulingVersion: "latest", effectiveRulingVersion: "latest",
  usedEvidence: [{ id: "qa-1", type: "official_qa", title: "Synthetic Q&A", sourceHash: "a".repeat(64) }],
  cards: [{ name: "Synthetic card", passcode: "1" }],
  engineRepro: { status: "reproduced", concise: "【ygopro 引擎复现（实验性）】已复现\n结论：synthetic" },
  evidencePackage: { text: "Synthetic supplemented package", filename: "ocg-evidence.txt", supplemented: true },
  debug: { modelUsed: "synthetic-model", providerUsed: "openai", timingsMs: { total: 1234 },
    cloudCosts: { actualCny: 0.3 }, budgetStatus: { spentUsd: 1 } },
});

function fixture({ storeOverride = (store) => store } = {}) {
  const r = redis();
  const handler = createPublicAnswerHandler({ env, createStore: () => storeOverride(r.store),
    rateLimit: async () => ({ allowed: true }),
    readRiskControl: async () => ({ ok: true, active: false }),
    prepare: (options) => preparePublicAnswer({ ...options, answerPublic: async (input) => {
      input.progress.transition("extract_card_names");
      return { answer: { status: "evidence_prepared", continuation, rulingVersion: "latest",
        debug: { requestDiagnostics: { scope: { scope: "in_scope" } } } }, latency: { profileId: body.rulingModelProfile } };
    } }),
    finalize: (options) => finalizePublicAnswer({ ...options, finalize: async () => finalAnswer() }),
  });
  return { ...r, handler };
}

async function askAndAnswer(f) {
  const prepared = response();
  await f.handler(post(body), prepared);
  const preparationId = events(prepared).find((event) => event.type === "prepared")?.data.preparationId;
  assert.match(preparationId, /^[0-9a-f]{64}$/u);
  const finalized = response();
  await f.handler(post({ action: "finalize", preparationId }), finalized);
  const answer = events(finalized).find((event) => event.type === "answer")?.data.answer;
  assert.ok(answer, "the final answer is streamed");
  return { preparationId, answer };
}

async function openLink(handler, id) {
  const res = response();
  await handler({ method: "GET", url: `/api/answer?share=${encodeURIComponent(id)}`, headers: {} }, res);
  return res;
}

test("a link keeps the question, the shown answer and its timings, without the package or internal debug fields", () => {
  const preparationId = "b".repeat(64);
  const record = publicAnswerShareRecord({
    question: "  Q  ",
    answer: { ...finalAnswer(), shareId: "old-link-id-0000", sourceSnapshotId: preparationId,
      debug: { ...finalAnswer().debug, requestDiagnostics: { preparationId } } },
    progress: { totalMs: 1234, stageDurationsMs: { generate_ruling: 1000 } },
    createdAt: "2026-12-16T00:00:00.000Z",
  });
  assert.equal(record.version, 1);
  assert.equal(record.question, "  Q  ");
  assert.equal(record.createdAt, "2026-12-16T00:00:00.000Z");
  assert.deepEqual(record.progress, { totalMs: 1234, stageDurationsMs: { generate_ruling: 1000 } });
  assert.equal(record.answer.shortAnswer, "Final synthetic answer");
  assert.deepEqual(record.answer.usedEvidence, finalAnswer().usedEvidence);
  assert.deepEqual(record.answer.cards, finalAnswer().cards);
  assert.deepEqual(record.answer.engineRepro, finalAnswer().engineRepro);
  assert.equal(Object.hasOwn(record.answer, "evidencePackage"), false);
  assert.equal(Object.hasOwn(record.answer, "shareId"), false);
  assert.deepEqual(record.answer.debug, { modelUsed: "synthetic-model", providerUsed: "openai", timingsMs: { total: 1234 } });
  // The source-translation id stays (translations of the sources keep working); request diagnostics do not.
  assert.equal(record.answer.sourceSnapshotId, preparationId);
  assert.equal(JSON.stringify(record.answer.debug).includes(preparationId), false);
});

test("links are kept 30 days unless PUBLIC_ANSWER_SHARE_TTL_DAYS names 1 to 365", () => {
  assert.equal(publicAnswerShareTtlSeconds({}), 30 * DAY);
  assert.equal(publicAnswerShareTtlSeconds({ PUBLIC_ANSWER_SHARE_TTL_DAYS: "90" }), 90 * DAY);
  for (const bad of ["0", "366", "2.5", "abc", ""]) {
    assert.equal(publicAnswerShareTtlSeconds({ PUBLIC_ANSWER_SHARE_TTL_DAYS: bad }), 30 * DAY, bad);
  }
});

test("the store writes a link once under a hashed key and reads it back; unknown, malformed and oversized links fail plainly", async () => {
  const r = redis();
  const id = await r.store.saveAnswerShare({ version: 1, question: "Q", answer: { shortAnswer: "A" } });
  assert.ok(isPublicAnswerShareId(id), id);
  const [command, key, value, ...options] = r.commands.at(-1);
  assert.equal(command, "SET");
  assert.equal(key, `public-answer-share:v1:${createHash("sha256").update(id).digest("hex")}`);
  assert.equal(key.includes(id), false);
  assert.deepEqual(JSON.parse(value), { version: 1, question: "Q", answer: { shortAnswer: "A" } });
  assert.deepEqual(options, ["EX", 30 * DAY, "NX"]);
  assert.deepEqual(await r.store.readAnswerShare(id), { version: 1, question: "Q", answer: { shortAnswer: "A" } });

  await assert.rejects(r.store.readAnswerShare("A".repeat(16)), { code: "answer_share_missing", statusCode: 410 });
  await assert.rejects(r.store.readAnswerShare("short"), { code: "invalid_answer_share_id", statusCode: 400 });
  await assert.rejects(r.store.readAnswerShare("a".repeat(15) + "/"), { code: "invalid_answer_share_id", statusCode: 400 });

  const before = r.commands.length;
  assert.equal(await r.store.saveAnswerShare({ answer: { shortAnswer: "x".repeat(PUBLIC_ANSWER_SHARE_MAX_BYTES) } }), null);
  assert.equal(r.commands.length, before, "an oversized record is not sent");
});

test("a finished answer carries its link; opening it returns the same question and answer without any model", async () => {
  const f = fixture();
  const { preparationId, answer } = await askAndAnswer(f);
  assert.ok(isPublicAnswerShareId(answer.shareId), answer.shareId);
  const stored = [...f.values.entries()].find(([key]) => key.startsWith("public-answer-share:v1:"));
  assert.ok(stored, "the link record is in storage");
  assert.equal(stored[1].includes("Synthetic supplemented package"), false);
  assert.equal(stored[1].includes('"requestDiagnostics"'), false);
  assert.equal(stored[1].includes('"cloudCosts"'), false);

  const opened = await openLink(f.handler, answer.shareId);
  assert.equal(opened.statusCode, 200);
  assert.equal(opened.headers["cache-control"], "public, max-age=300, s-maxage=86400");
  assert.equal(opened.headers["access-control-allow-origin"], "*");
  const { share } = opened.payload;
  assert.equal(share.id, answer.shareId);
  assert.equal(share.question, question);
  assert.match(share.createdAt, /^\d{4}-\d\d-\d\dT/u);
  assert.equal(share.answer.shareId, answer.shareId);
  assert.equal(share.answer.shortAnswer, answer.shortAnswer);
  assert.deepEqual(share.answer.usedEvidence, answer.usedEvidence);
  assert.deepEqual(share.answer.engineRepro, answer.engineRepro);
  assert.equal(typeof share.progress?.totalMs, "number");
  assert.equal(JSON.stringify(opened.payload).includes(`"preparationId":"${preparationId}"`), false);

  // A page that refreshed during the answer recovers it by status, link included.
  const status = response();
  await f.handler(post({ action: "status", preparationId }), status);
  assert.equal(status.payload.status, "completed");
  assert.equal(status.payload.result.answer.shareId, answer.shareId);
});

test("opening an unknown or malformed link answers 410 or 400 and is not cached", async () => {
  const f = fixture();
  const unknown = await openLink(f.handler, "Zz9_-Zz9_-Zz9_-Z");
  assert.equal(unknown.statusCode, 410);
  assert.equal(unknown.payload.code, "answer_share_missing");
  assert.equal(unknown.headers["cache-control"], "no-store");
  const malformed = await openLink(f.handler, "not-a-link");
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.payload.code, "invalid_answer_share_id");
  assert.equal(malformed.headers["cache-control"], "no-store");
  assert.equal(f.commands.some((args) => args[0] === "GET" && String(args[1]).includes("not-a-link")), false);
});

test("when the link cannot be saved the answer is still delivered, only without a link", async () => {
  const f = fixture({ storeOverride: (store) => ({ ...store,
    saveAnswerShare: async () => { throw Object.assign(new Error("storage down"), { statusCode: 503 }); } }) });
  const { answer } = await askAndAnswer(f);
  assert.equal(answer.shortAnswer.startsWith("Final synthetic answer"), true);
  assert.equal(Object.hasOwn(answer, "shareId"), false);
});

// The page side: the address carries ?a=<id> only while that answer is shown; other parameters stay.
test("the page puts the answer's id in the address, keeps other parameters and drops it for anything else", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const start = app.indexOf("const answerLinkParam");
  const end = app.indexOf("async function loadAnswerFromLink");
  assert.ok(start > 0 && end > start, "answer-link helpers are present");
  const calls = [];
  const window = {
    location: { href: "https://example.test/ocg-ruling-assistant/?debug=1", search: "?debug=1" },
    history: { state: null, replaceState(state, title, url) {
      calls.push(url);
      window.location.href = url;
      window.location.search = new URL(url).search;
    } },
  };
  const helpers = new Function("window", `${app.slice(start, end)}
    return { normalizeAnswerShareId, readAnswerLinkFromAddress, syncAnswerLink };`)(window);

  assert.equal(helpers.readAnswerLinkFromAddress(), null);
  helpers.syncAnswerLink("Link0001_ab-CDef");
  assert.equal(window.location.href, "https://example.test/ocg-ruling-assistant/?debug=1&a=Link0001_ab-CDef");
  assert.equal(helpers.readAnswerLinkFromAddress(), "Link0001_ab-CDef");
  helpers.syncAnswerLink("Link0001_ab-CDef");
  assert.equal(calls.length, 1, "an unchanged link does not touch the history");
  helpers.syncAnswerLink("not a link id");
  assert.equal(window.location.href, "https://example.test/ocg-ruling-assistant/?debug=1");
  helpers.syncAnswerLink("");
  assert.equal(calls.length, 2);
  for (const bad of ["", "short", "Link0001_ab-CDef!", "a".repeat(17), null, undefined]) {
    assert.equal(helpers.normalizeAnswerShareId(bad), "", String(bad));
  }
});
