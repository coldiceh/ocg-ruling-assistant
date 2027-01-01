import { createHash, randomBytes } from "node:crypto";
import { playerAnswer } from "./publicAnswerPresentation.mjs";

// Only server-owned continuations live here. The browser receives a random
// capability, never the prompt/evidence or provider credentials.
export const PUBLIC_PREPARATION_TTL_SECONDS = 15 * 60;
export const PUBLIC_PREPARATION_RUNNING_TTL_SECONDS = 15 * 60;
export const PUBLIC_SOURCE_SNAPSHOT_TTL_SECONDS = 30 * 24 * 60 * 60;
export const PUBLIC_SOURCE_TRANSLATION_TTL_SECONDS = 90 * 24 * 60 * 60;
const PREFIX = "public-answer-preparation:v1:";
const SOURCE_PREFIX = "public-answer-source:v1:";
const TRANSLATION_PREFIX = "public-answer-source-translation:v1:";
const TRANSLATION_LOCK_PREFIX = "public-answer-source-translation-lock:v1:";
const CLAIM = `
local raw = redis.call("GET", KEYS[1])
if not raw then return {"missing"} end
local record = cjson.decode(raw)
if record.deployment ~= ARGV[1] then return {"deployment_changed"} end
if record.state == "completed" then return {"completed", record.result} end
if record.state ~= "ready" then return {record.state} end
record.state = "running"
redis.call("SET", KEYS[1], cjson.encode(record), "EX", ARGV[2])
return {"claimed", record.preparation}
`.trim();
const FINISH = `
local raw = redis.call("GET", KEYS[1])
if not raw then return "missing" end
local record = cjson.decode(raw)
if record.deployment ~= ARGV[1] then return "conflict" end
if record.state == "completed" then
  if record.result == ARGV[3] then return "saved" end
  return "conflict"
end
if record.state ~= "running" then return "conflict" end
record.state = ARGV[2]
record.result = ARGV[3]
redis.call("SET", KEYS[1], cjson.encode(record), "KEEPTTL")
return "saved"
`.trim();
const STATUS = `
local raw = redis.call("GET", KEYS[1])
if not raw then return {"missing"} end
local record = cjson.decode(raw)
if record.deployment ~= ARGV[1] then return {"deployment_changed"} end
if record.state == "completed" then return {"completed", record.result} end
return {record.state}
`.trim();

export function isPublicPreparationId(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

// Answer links (?a=<id> on the page): a finished answer is kept under its own random id so the page
// can show it again after a refresh, or to whoever opens the link. Reading one calls no model.
const SHARE_PREFIX = "public-answer-share:v1:";
export const PUBLIC_ANSWER_SHARE_DEFAULT_TTL_DAYS = 30;
// A record past this size is not kept: that answer is still shown, only without a link.
export const PUBLIC_ANSWER_SHARE_MAX_BYTES = 900_000;
const SHARE_QUESTION_MAX_CHARACTERS = 12_000;
// The debug fields the page shows (model name, unresolved card names, total time). Everything else under
// debug stays out of a link, request diagnostics and costs included.
const SHARE_DEBUG_KEYS = ["providerUsed", "modelUsed", "modelName", "dryRun", "unresolvedMentions",
  "ambiguousMentions", "modelCardNameCandidates", "timingsMs"];

export function isPublicAnswerShareId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16}$/u.test(value);
}

export function publicAnswerShareTtlSeconds(env = {}) {
  const days = Number(env.PUBLIC_ANSWER_SHARE_TTL_DAYS);
  const bounded = Number.isInteger(days) && days >= 1 && days <= 365 ? days : PUBLIC_ANSWER_SHARE_DEFAULT_TTL_DAYS;
  return bounded * 24 * 60 * 60;
}

// What a link keeps: the question, the answer as the page renders it (without the downloadable
// evidence package and without internal debug fields) and the stage timings.
export function publicAnswerShareRecord({ question, answer, progress = null, createdAt }) {
  const { evidencePackage: _package, debug, shareId: _shareId, ...shown } = playerAnswer(answer, { includeDetails: true }) || {};
  const keptDebug = debug && typeof debug === "object"
    ? Object.fromEntries(SHARE_DEBUG_KEYS.filter((key) => Object.hasOwn(debug, key)).map((key) => [key, debug[key]]))
    : {};
  return {
    version: 1,
    createdAt,
    question: Array.from(typeof question === "string" ? question : "").slice(0, SHARE_QUESTION_MAX_CHARACTERS).join(""),
    answer: { ...shown, ...(Object.keys(keptDebug).length ? { debug: keptDebug } : {}) },
    ...(progress && typeof progress === "object" ? { progress } : {}),
  };
}

export function createPublicAnswerPreparationStore({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const url = String(env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || env.REDIS_REST_API_URL || "").trim();
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || env.REDIS_REST_API_TOKEN || "").trim();
  if (!url || !token) throw preparationError("资料暂存服务尚未配置", "answer_preparation_storage_unavailable", 503);
  const deployment = String(env.VERCEL_DEPLOYMENT_ID || env.VERCEL_URL || env.VERCEL_GIT_COMMIT_SHA || "local");
  const key = (id) => {
    if (!isPublicPreparationId(id)) throw preparationError("无效的资料准备凭证", "invalid_preparation_id", 400);
    return PREFIX + createHash("sha256").update(id).digest("hex");
  };
  const sourceKey = (id) => SOURCE_PREFIX + createHash("sha256").update(id).digest("hex");
  // Keys hold a hash of the link id, so a listing of the database does not reveal working links.
  const shareKey = (id) => SHARE_PREFIX + createHash("sha256").update(id).digest("hex");
  const shareTtlSeconds = publicAnswerShareTtlSeconds(env);
  const translationKey = (identity) => createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  async function command(args) {
    // No automatic transport retry: an acknowledged claim is required before
    // a model is called. A lost acknowledgement never makes the record ready.
    try {
      const response = await fetchImpl(url, {
        method: "POST", redirect: "error",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(args), signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("storage_http_error");
      const body = await response.json();
      if (body.error || !Object.hasOwn(body, "result")) throw new Error("storage_response_error");
      return body.result;
    } catch {
      throw preparationError("资料暂存服务暂时不可用，请稍后再试", "answer_preparation_storage_unavailable", 503);
    }
  }
  async function readStatus(id) {
    const result = await command(["EVAL", STATUS, 1, key(id), deployment]);
    if (!Array.isArray(result)) throw preparationError("资料状态无法确认", "answer_preparation_state_unknown", 503);
    return result;
  }
  return {
    // Returns the new link id, or null when the record is too large or the write was not confirmed.
    async saveAnswerShare(record) {
      const serialized = JSON.stringify(record);
      if (Buffer.byteLength(serialized, "utf8") > PUBLIC_ANSWER_SHARE_MAX_BYTES) return null;
      const id = randomBytes(12).toString("base64url");
      const result = await command(["SET", shareKey(id), serialized, "EX", shareTtlSeconds, "NX"]);
      return result === "OK" ? id : null;
    },
    async readAnswerShare(id) {
      if (!isPublicAnswerShareId(id)) throw preparationError("无效的回答链接", "invalid_answer_share_id", 400);
      const raw = await command(["GET", shareKey(id)]);
      if (typeof raw !== "string") throw preparationError("回答链接已过期或不存在", "answer_share_missing", 410);
      return JSON.parse(raw);
    },
    async saveSourceSnapshot(id, sources) {
      if (!isPublicPreparationId(id)) throw preparationError("无效的来源凭证", "invalid_source_snapshot_id", 400);
      const selected = (Array.isArray(sources) ? sources : []).filter((item) =>
        typeof item?.id === "string" && item.id && /^[0-9a-f]{64}$/u.test(String(item.sourceHash || "")));
      if (!selected.length) return false;
      const record = JSON.stringify({ system: "OCG", sources: selected });
      const result = await command(["SET", sourceKey(id), record, "EX", PUBLIC_SOURCE_SNAPSHOT_TTL_SECONDS, "NX"]);
      return result === "OK";
    },
    async readSourceSnapshot(id) {
      if (!isPublicPreparationId(id)) throw preparationError("无效的来源凭证", "invalid_source_snapshot_id", 400);
      const raw = await command(["GET", sourceKey(id)]);
      if (typeof raw !== "string") throw preparationError("来源快照已过期", "source_snapshot_expired", 410);
      return JSON.parse(raw);
    },
    async readSourceTranslation(identity) {
      const raw = await command(["GET", TRANSLATION_PREFIX + translationKey(identity)]);
      return typeof raw === "string" ? JSON.parse(raw) : null;
    },
    async saveSourceTranslation(identity, value) {
      await command(["SET", TRANSLATION_PREFIX + translationKey(identity), JSON.stringify(value),
        "EX", PUBLIC_SOURCE_TRANSLATION_TTL_SECONDS, "NX"]);
    },
    async claimSourceTranslation(identity) {
      const result = await command(["SET", TRANSLATION_LOCK_PREFIX + translationKey(identity), "1", "EX", 120, "NX"]);
      return result === "OK";
    },
    async create(preparation) {
      const id = randomBytes(32).toString("hex");
      // Nested JSON is stored as an opaque string. Redis Lua must not roundtrip
      // evidence arrays, nulls or text through cjson before final generation.
      const record = JSON.stringify({ state: "ready", deployment, preparation: JSON.stringify(preparation) });
      const result = await command(["SET", key(id), record, "EX", PUBLIC_PREPARATION_TTL_SECONDS, "NX"]);
      if (result !== "OK") throw preparationError("资料保存未确认", "answer_preparation_save_unconfirmed", 503);
      return id;
    },
    async claim(id) {
      const result = await command(["EVAL", CLAIM, 1, key(id), deployment, PUBLIC_PREPARATION_RUNNING_TTL_SECONDS]);
      if (!Array.isArray(result)) throw preparationError("资料状态无法确认", "answer_preparation_state_unknown", 503);
      if (result[0] === "claimed") return { state: "claimed", preparation: JSON.parse(result[1]) };
      if (result[0] === "completed") return { state: "completed", result: JSON.parse(result[1]) };
      const messages = {
        missing: ["资料准备结果已过期或不存在，请重新提交问题", "answer_preparation_expired", 410],
        deployment_changed: ["服务已更新，请重新提交问题", "answer_preparation_deployment_changed", 409],
        running: ["本次作答已启动，执行状态尚未确认；未重复调用模型", "answer_preparation_in_progress", 409],
        failed: ["本次作答未能完成；未重复调用模型", "answer_preparation_failed", 409],
      };
      throw preparationError(...(messages[result[0]] || ["资料状态无法确认", "answer_preparation_state_unknown", 503]));
    },
    async status(id) {
      const result = await readStatus(id);
      if (result[0] === "completed") return { state: "completed", result: JSON.parse(result[1]) };
      if (["ready", "running", "failed"].includes(result[0])) return { state: result[0] };
      const messages = {
        missing: ["资料准备结果已过期或不存在，请重新提交问题", "answer_preparation_expired", 410],
        deployment_changed: ["服务已更新，请重新提交问题", "answer_preparation_deployment_changed", 409],
      };
      throw preparationError(...(messages[result[0]] || ["资料状态无法确认", "answer_preparation_state_unknown", 503]));
    },
    async complete(id, result) {
      const serialized = JSON.stringify(result);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const saved = await command(["EVAL", FINISH, 1, key(id), deployment, "completed", serialized]);
          if (saved === "saved") return;
        } catch {
          // A lost write acknowledgement is confirmed through the read-only path.
        }
        try {
          const current = await readStatus(id);
          if (current[0] === "completed" && current[1] === serialized) return;
          if (current[0] !== "running") break;
        } catch {
          // One bounded retry remains safe because FINISH is idempotent.
        }
      }
      throw preparationError("回答保存未确认", "answer_preparation_save_unconfirmed", 503);
    },
    async fail(id) {
      await command(["EVAL", FINISH, 1, key(id), deployment, "failed", "null"]);
    },
  };
}

export function preparationError(message, code, statusCode) {
  return Object.assign(new Error(message), { code, statusCode });
}
