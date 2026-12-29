import { createHash, randomUUID } from "node:crypto";
import { safeFirstQaStages } from "./qaStageAudit.mjs";

const DEFAULT_KEY = "rag-query-audit:v1";
// How many questions the history keeps: past it, every new question deletes the oldest one.
const DEFAULT_MAX_ENTRIES = 10000;
const MAX_ENTRIES = 10000;
// One read returns a page of it. Vercel refuses a response over 4.5 MB, so a page also ends at MAX_LIST_BYTES.
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;
const MAX_LIST_BYTES = 3_500_000;
const DEFAULT_RETENTION_DAYS = 30;
const DEFAULT_TIMEOUT_MS = 1800;
const MAX_QUESTION_LENGTH = 12000;
// The record to update belongs to a question being answered, so it is among the newest, which come first. Reading
// them a few at a time keeps this fast however long the history is: on Upstash a running script blocks every other
// command of the database.
const UPDATE_SEARCH_ENTRIES = 1000;
const UPDATE_SEARCH_STEP = 50;
const UPDATE_ENTRY = `
for first = 0, ${UPDATE_SEARCH_ENTRIES - 1}, ${UPDATE_SEARCH_STEP} do
  local values = redis.call("LRANGE", KEYS[1], first, first + ${UPDATE_SEARCH_STEP - 1})
  if #values == 0 then return nil end
  for index, raw in ipairs(values) do
    local decoded, entry = pcall(cjson.decode, raw)
    if decoded and type(entry) == "table" and entry.id == ARGV[1] then
      local patch = cjson.decode(ARGV[2])
      for field, value in pairs(patch) do
        entry[field] = value
      end
      local updated = cjson.encode(entry)
      redis.call("LSET", KEYS[1], first + index - 1, updated)
      return updated
    end
  end
end
return nil
`.trim();
const AUDIT_STATUSES = new Set(["preparing", "prepared", "completed", "blocked", "failed"]);
const AUDIT_DIAGNOSTIC_VALUES = {
  scopeResult: new Set(["in_scope", "out_of_scope", "uncertain"]),
  scopeReason: new Set(["ruling_question", "not_ruling_question", "ambiguous", "disabled",
    "private_or_dry_run", "deepseek_not_configured", "classifier_unavailable",
    "classifier_timeout", "classifier_public_query_scope_timeout", "classifier_failed"]),
  errorStage: new Set(["scope", "request_admission", "evidence_selection", "preparation", "generation"]),
};

// Diagnostic additions are enums, never arbitrary provider text or prompts.
// Apply the same filter before storage and when reading existing records.
export function safeQueryAuditDiagnostics(source) {
  return Object.fromEntries(Object.entries(AUDIT_DIAGNOSTIC_VALUES)
    .filter(([field, allowed]) => allowed.has(source?.[field]))
    .map(([field]) => [field, source[field]]));
}

// Timing diagnostics only: no model text, provider identifiers or request IDs.
// Filter on both write and read so old records cannot expand the projection.
export function safeQueryAuditStreamMetrics(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const metrics = {};
  const durations = ['requestToResponseHeadersMs', 'requestToFirstByteMs', 'requestToFirstEventMs',
    'requestToFirstContentMs', 'requestToDoneMs', 'requestToCompleteMs', 'responseBodyReadMs'];
  const counts = ['networkChunkCount', 'sseEventCount', 'visibleContentChunkCount'];
  const bytes = ['responseBytes', 'visibleContentBytes'];
  for (const field of [...durations, ...counts, ...bytes]) {
    const value = source[field];
    const duration = durations.includes(field);
    if (value === null && duration) metrics[field] = null;
    else if (typeof value === 'number' && Number.isFinite(value) && value >= 0
        && (duration ? value <= 86_400_000 : Number.isSafeInteger(value)
          && value <= (counts.includes(field) ? 250_000 : 32 * 1024 * 1024))) {
      metrics[field] = value;
    }
  }
  return Object.keys(metrics).length ? { streamMetrics: metrics } : {};
}

// Experimental engine-reproduction summary (admin-only). Short tokens, numbers and the rendered
// section text only; nothing else from the reproduction record enters the audit.
export function safeQueryAuditEngineRepro(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const token = (v) => typeof v === 'string' && /^[\p{L}\p{N}_.:-]{1,40}$/u.test(v) ? v : null;
  const numbers = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {})
    .filter(([k, v]) => /^[A-Za-z]{1,40}$/u.test(k) && typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 86_400_000)
    .slice(0, 12));
  const out = {
    status: token(source.status),
    // the status the section's first line showed (未得出结果 when the replay ran without a result); absent on
    // entries written before 2026-11-29
    ...(token(source.shownStatus) ? { shownStatus: token(source.shownStatus) } : {}),
    reasonCodes: (Array.isArray(source.reasonCodes) ? source.reasonCodes : []).map(token).filter(Boolean).slice(0, 8),
    flags: (Array.isArray(source.flags) ? source.flags : []).map(token).filter(Boolean).slice(0, 8),
    timings: numbers(source.timings),
    answerDelay: source.answerDelay ? numbers(source.answerDelay) : null,
    plannerCalls: Number.isSafeInteger(source.plannerCalls) && source.plannerCalls >= 0 && source.plannerCalls <= 4 ? source.plannerCalls : null,
    // how many single decisions the model was asked to answer (2026-12-04; absent when none, and on earlier entries)
    ...(Number.isSafeInteger(source.stepCalls) && source.stepCalls > 0 && source.stepCalls <= 40 ? { stepCalls: source.stepCalls } : {}),
    // why such a call brought no answer ("openai_http_400:invalid_request_error"; 2026-12-06: for two days every one of
    // them was refused, and the history only showed how many there had been)
    ...((list) => (list.length ? { stepErrors: list } : {}))((Array.isArray(source.stepErrors) ? source.stepErrors : []).map(token).filter(Boolean).slice(0, 3)),
    rendered: typeof source.rendered === 'string' ? source.rendered.slice(0, 12000) : null,
  };
  return { engineRepro: out };
}

// Numeric retrieval timings only. Nested request bodies and source text never
// enter the audit through this projection. Stage times may overlap.
export function safeQueryAuditRetrievalTimings(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const timings = {};
  for (const field of ['assetLoadWait', 'indexesWait', 'assets', 'plan', 'queryEmbedding',
    'ruleDenseSearch', 'qaDenseSearch', 'lexicalSearch', 'navigationSearch',
    'candidateAssembly', 'search', 'selection', 'packing', 'total']) {
    const value = source[field];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86_400_000) {
      timings[field] = value;
    }
  }
  return Object.keys(timings).length ? { retrievalTimingsMs: timings } : {};
}

export function queryAuditStorageStatus(env = globalThis.process?.env || {}) {
  if (isDisabled(env.QUERY_AUDIT_ENABLED)) {
    return { enabled: false, storage: "disabled", persistent: false };
  }
  const redis = redisConfig(env);
  if (!redis.url || !redis.token) {
    return { enabled: false, storage: "unconfigured", persistent: false };
  }
  return { enabled: true, storage: "redis", persistent: true };
}

// Private Redis records, separate from the query-history list and all HTTP
// projections. Each key expires independently under the existing audit policy.
// These are diagnostic-copy limits, never model/evidence limits.
export async function saveSelectionIdentityDiagnostic({ event, requestId,
  env = globalThis.process?.env || {}, fetchImpl = globalThis.fetch } = {}) {
  if (event?.type !== 'selection_identity_failure' || !queryAuditStorageStatus(env).enabled) {
    return { stored: false };
  }
  try {
    const scalarFields = ['attempt', 'retryAvailable', 'model', 'providerId', 'reasoningEffort',
      'requestSha256', 'responseId'];
    const record = { type: event.type, requestId: requestId || randomUUID(),
      createdAt: new Date().toISOString(),
      ...Object.fromEntries(scalarFields.filter(key => ['string', 'number', 'boolean'].includes(typeof event[key]))
        .map(key => [key, event[key]])),
      rawSelectedIds: event.rawSelectedIds, selectedIds: event.selectedIds, unknownIds: event.unknownIds,
      remappedSelectedIds: (Array.isArray(event.remappedSelectedIds) ? event.remappedSelectedIds : []).map(item => Object.fromEntries(
        ['raw', 'alias', 'matchedBy'].filter(key => typeof item?.[key] === 'string').map(key => [key, item[key]]))),
      offered: (event.offered || []).map(entry => Object.fromEntries(
        ['alias', 'id', 'kind', 'bodySha256'].filter(key => typeof entry[key] === 'string').map(key => [key, entry[key]]))),
      revisions: Object.fromEntries(['dataRevision', 'bundleRevision', 'ruleRevision', 'qaRevision',
        'navigationRevision', 'structureMappingRevision', 'ruleDenseRevision', 'qaDenseRevision']
        .filter(key => typeof event.revisions?.[key] === 'string').map(key => [key, event.revisions[key]])),
    };
    let serialized = JSON.stringify(record);
    const originalBytes = Buffer.byteLength(serialized);
    if (originalBytes > 256 * 1024) serialized = JSON.stringify({
      type: record.type, requestId: record.requestId, createdAt: record.createdAt, attempt: record.attempt,
      incomplete: true, originalBytes,
      diagnosticSha256: createHash('sha256').update(serialized).digest('hex'),
      selectedCount: record.selectedIds?.length, unknownCount: record.unknownIds?.length,
      offeredCount: record.offered.length,
    });
    const prefix = String(env.QUERY_AUDIT_REDIS_KEY || DEFAULT_KEY).trim() || DEFAULT_KEY;
    const retentionSeconds = boundedInteger(env.QUERY_AUDIT_RETENTION_DAYS, DEFAULT_RETENTION_DAYS, 1, 90) * 86400;
    await redisCommand(env, fetchImpl, ['SET', `${prefix}:selection-identity:${record.requestId}:${record.attempt}`,
      serialized, 'EX', String(retentionSeconds)]);
    return { stored: true };
  } catch { return { stored: false }; }
}

export async function appendQueryAudit({
  question,
  mode = "rag",
  requestId,
  requestContext,
  profileId,
  env = globalThis.process?.env || {},
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  const status = queryAuditStorageStatus(env);
  const normalizedQuestion = Array.from(String(question || "").trim())
    .slice(0, MAX_QUESTION_LENGTH)
    .join("");
  if (!status.enabled || !normalizedQuestion || typeof fetchImpl !== "function") {
    return {
      stored: false,
      ...status,
      reason: !normalizedQuestion ? "empty_question" : status.storage,
    };
  }

  const createdAt = validDate(now).toISOString();
  const entry = {
    id: randomUUID(),
    createdAt,
    question: normalizedQuestion,
    mode: String(mode || "rag").slice(0, 32),
    status: "preparing",
    ...optionalString("requestId", requestId),
    ...optionalString("ip", requestContext?.ip),
    ...optionalString("ipSource", requestContext?.ipSource),
    ...optionalString("requestChannel", requestContext?.requestChannel),
    ...optionalString("profileId", profileId),
  };
  const key = String(env.QUERY_AUDIT_REDIS_KEY || DEFAULT_KEY).trim() || DEFAULT_KEY;
  const maxEntries = queryAuditMaxEntries(env);

  await historyWriteCommand(env, fetchImpl, key, ["LPUSH", key, JSON.stringify(entry)]);
  await Promise.all([
    redisCommand(env, fetchImpl, ["LTRIM", key, "0", String(maxEntries - 1)]),
    // The history has no expiry. Until 2026-12-07 all of it was deleted after 30 days without a question.
    redisCommand(env, fetchImpl, ["PERSIST", key]),
  ]);
  return { stored: true, ...status, entry };
}

export async function updateQueryAudit({
  id,
  patch,
  env = globalThis.process?.env || {},
  fetchImpl = globalThis.fetch,
} = {}) {
  const storage = queryAuditStorageStatus(env);
  const normalizedId = String(id || "").trim();
  if (!storage.enabled || typeof fetchImpl !== "function") {
    const error = new Error("query_audit_storage_unavailable");
    error.code = "query_audit_storage_unavailable";
    throw error;
  }
  if (!normalizedId) {
    const error = new Error("query_audit_id_required");
    error.code = "query_audit_id_required";
    throw error;
  }

  const normalizedPatch = normalizeAuditPatch(patch);
  const key = String(env.QUERY_AUDIT_REDIS_KEY || DEFAULT_KEY).trim() || DEFAULT_KEY;
  const updated = await historyWriteCommand(env, fetchImpl, key, [
    "EVAL", UPDATE_ENTRY, "1", key, normalizedId, JSON.stringify(normalizedPatch),
  ]);
  if (updated === null || updated === undefined) {
    return { updated: false, ...storage, reason: "not_found" };
  }
  const entry = parseEntry(updated);
  if (!entry) throw new Error("query_audit_update_response_invalid");
  return { updated: true, ...storage, entry };
}

// The records from `offset` on, newest first, and where the next page begins (null after the oldest record).
// A question asked between two pages moves every record one place down, so the second page can repeat a record of
// the first; it never skips one.
export async function listQueryAudits({
  limit = DEFAULT_LIST_LIMIT,
  offset = 0,
  env = globalThis.process?.env || {},
  fetchImpl = globalThis.fetch,
} = {}) {
  const status = queryAuditStorageStatus(env);
  if (!status.enabled || typeof fetchImpl !== "function") {
    const error = new Error("query_audit_storage_unavailable");
    error.code = "query_audit_storage_unavailable";
    throw error;
  }

  const key = String(env.QUERY_AUDIT_REDIS_KEY || DEFAULT_KEY).trim() || DEFAULT_KEY;
  const safeLimit = boundedInteger(limit, DEFAULT_LIST_LIMIT, 1, MAX_LIST_LIMIT);
  const first = boundedInteger(offset, 0, 0, MAX_ENTRIES);
  const values = await redisCommand(env, fetchImpl, ["LRANGE", key, String(first), String(first + safeLimit - 1)]);
  const length = await redisCommand(env, fetchImpl, ["LLEN", key]);
  const entries = [];
  let next = first;
  let bytes = 0;
  for (const value of Array.isArray(values) ? values : []) {
    bytes += Buffer.byteLength(String(value));
    if (bytes > MAX_LIST_BYTES && next > first) break;
    next += 1;
    const entry = parseEntry(value);
    if (entry) entries.push(entry);
  }
  const total = Number.isSafeInteger(length) ? length : next;
  return {
    ...status,
    entries,
    count: entries.length,
    total,
    maxEntries: queryAuditMaxEntries(env),
    nextOffset: next > first && next < total ? next : null,
  };
}

function queryAuditMaxEntries(env) {
  return boundedInteger(env.QUERY_AUDIT_MAX_ENTRIES, DEFAULT_MAX_ENTRIES, 10, MAX_ENTRIES);
}

// The history is one Redis list, and Upstash refuses to make a list larger than 100 MB. Deleting its oldest tenth
// makes room, so that a history of unusually long records still takes new ones.
async function historyWriteCommand(env, fetchImpl, key, command) {
  try {
    return await redisCommand(env, fetchImpl, command);
  } catch (error) {
    if (!/max single record size exceeded/iu.test(error?.message)) throw error;
    const length = Number(await redisCommand(env, fetchImpl, ["LLEN", key]));
    await redisCommand(env, fetchImpl, ["LTRIM", key, "0", String(Math.floor(length * 0.9) - 1)]);
    return redisCommand(env, fetchImpl, command);
  }
}

async function redisCommand(env, fetchImpl, command) {
  const redis = redisConfig(env);
  if (!redis.url || !redis.token) throw new Error("redis_not_configured");
  const timeoutMs = boundedInteger(env.QUERY_AUDIT_REDIS_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 250, 5000);
  const controller = new AbortController();
  return withTimeout((async () => {
    const response = await fetchImpl(redis.url, {
      method: "POST",
      headers: {
        authorization: "Bearer " + redis.token,
        "content-type": "application/json",
      },
      body: JSON.stringify(command),
      signal: controller.signal,
    });
    if (!response?.ok) {
      const refusal = await response?.json?.().catch(() => null);
      throw new Error(String(refusal?.error || "redis " + (response?.status || "error")));
    }
    const payload = await response.json();
    if (payload?.error) throw new Error(String(payload.error));
    return payload?.result;
  })(), timeoutMs, "query_audit_redis_timeout", () => controller.abort());
}

function redisConfig(env = {}) {
  return {
    url: String(env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || env.REDIS_REST_API_URL || "").trim(),
    token: String(env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || env.REDIS_REST_API_TOKEN || "").trim(),
  };
}

function parseEntry(value) {
  try {
    const parsed = JSON.parse(String(value || ""));
    const question = String(parsed?.question || "").trim();
    const createdAt = String(parsed?.createdAt || "").trim();
    if (!question || !createdAt) return null;
    const entry = {
      id: String(parsed.id || ""),
      createdAt,
      question,
      mode: String(parsed.mode || "rag"),
    };
    for (const field of ["requestId", "ip", "ipSource", "requestChannel", "profileId", "status", "completedAt", "answer", "model", "reasoningEffort", "errorCode"]) {
      if (Object.hasOwn(parsed, field)) entry[field] = parsed[field];
    }
    if (Object.hasOwn(parsed, "latencyMs")) entry.latencyMs = parsed.latencyMs;
    Object.assign(entry, safeQueryAuditDiagnostics(parsed));
    Object.assign(entry, safeQueryAuditStreamMetrics(parsed.streamMetrics));
    Object.assign(entry, safeQueryAuditRetrievalTimings(parsed.retrievalTimingsMs));
    Object.assign(entry, safeFirstQaStages(parsed.firstQaStages));
    if (Object.hasOwn(parsed, "engineRepro")) Object.assign(entry, safeQueryAuditEngineRepro(parsed.engineRepro));
    return entry;
  } catch {
    return null;
  }
}

function normalizeAuditPatch(patch) {
  const source = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
  const normalized = {};
  if (Object.hasOwn(source, "status")) {
    if (!AUDIT_STATUSES.has(source.status)) throw new TypeError("query_audit_status_invalid");
    normalized.status = source.status;
  }
  for (const field of ["completedAt", "answer", "model", "reasoningEffort", "errorCode", "profileId"]) {
    if (!Object.hasOwn(source, field)) continue;
    if (typeof source[field] !== "string") throw new TypeError(`query_audit_${field}_invalid`);
    normalized[field] = source[field];
  }
  if (Object.hasOwn(source, "latencyMs")) {
    if (!Number.isFinite(source.latencyMs) || source.latencyMs < 0) {
      throw new TypeError("query_audit_latency_invalid");
    }
    normalized.latencyMs = source.latencyMs;
  }
  return { ...normalized, ...safeQueryAuditDiagnostics(source), ...safeQueryAuditStreamMetrics(source.streamMetrics),
    ...safeQueryAuditRetrievalTimings(source.retrievalTimingsMs),
    ...safeFirstQaStages(source.firstQaStages),
    ...(Object.hasOwn(source, "engineRepro") ? safeQueryAuditEngineRepro(source.engineRepro) : {}) };
}

function optionalString(field, value) {
  if (typeof value !== "string" || !value.trim()) return {};
  return { [field]: value.trim() };
}

function validDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(number)));
}

function isDisabled(value) {
  return /^(?:0|false|off|no)$/iu.test(String(value || "").trim());
}

function withTimeout(promise, timeoutMs, label, onTimeout = () => {}) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(label));
      onTimeout();
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
