import assert from "node:assert/strict";
import test from "node:test";
import { createAdminQueriesHandler } from "../api/admin-queries.js";
import {
  createAdminSessionManager,
  createMemoryAdminSessionStore,
} from "../backend/adminSession.mjs";
import {
  appendQueryAudit,
  listQueryAudits,
  queryAuditStorageStatus,
  updateQueryAudit,
} from "../backend/queryAuditStore.mjs";

const redisEnv = {
  UPSTASH_REDIS_REST_URL: "https://redis.example.test",
  UPSTASH_REDIS_REST_TOKEN: "test-token",
};

test("query_audit_persists_preparing_request_context_without_expiry", async () => {
  const commands = [];
  const fetchImpl = async (_url, options) => {
    const command = JSON.parse(options.body);
    commands.push(command);
    return jsonResponse(1);
  };

  const result = await appendQueryAudit({
    question: "  合成查询输入1  ",
    mode: "rag",
    requestId: "request-1",
    requestContext: {
      ip: "203.0.113.18",
      ipSource: "x-forwarded-for",
      headers: { authorization: "must-not-be-stored" },
      cookies: "must-not-be-stored",
    },
    profileId: "official-astra-low",
    env: redisEnv,
    fetchImpl,
    now: new Date("2026-07-16T02:03:04.000Z"),
  });

  assert.equal(result.stored, true);
  assert.deepEqual(commands.map((command) => command[0]), ["LPUSH", "LTRIM", "PERSIST"]);
  const stored = JSON.parse(commands[0][2]);
  assert.deepEqual(Object.keys(stored).sort(), [
    "createdAt", "id", "ip", "ipSource", "mode", "profileId", "question", "requestId", "status",
  ]);
  assert.match(stored.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  assert.equal(stored.question, "合成查询输入1");
  assert.equal(stored.createdAt, "2026-07-16T02:03:04.000Z");
  assert.equal(stored.mode, "rag");
  assert.equal(stored.status, "preparing");
  assert.equal(stored.requestId, "request-1");
  assert.equal(stored.ip, "203.0.113.18");
  assert.equal(stored.ipSource, "x-forwarded-for");
  assert.equal(stored.profileId, "official-astra-low");
  assert.ok(!("headers" in stored));
  assert.ok(!("cookies" in stored));
  assert.equal(commands[1][3], "9999");
  assert.deepEqual(commands[2], ["PERSIST", "rag-query-audit:v1"]);
});

test("query audit ids remain unique for identical questions created in the same millisecond", async () => {
  const fetchImpl = async () => jsonResponse(1);
  const input = {
    question: "合成查询输入2",
    env: redisEnv,
    fetchImpl,
    now: new Date("2026-07-16T02:03:04.000Z"),
  };
  const [first, second] = await Promise.all([appendQueryAudit(input), appendQueryAudit(input)]);
  assert.notEqual(first.entry.id, second.entry.id);
});

test("query audit keeps a valid 12000-character public question intact", async () => {
  const question = "问".repeat(12000);
  let stored;
  await appendQueryAudit({
    question,
    env: redisEnv,
    fetchImpl: async (_url, options) => {
      const command = JSON.parse(options.body);
      if (command[0] === "LPUSH") stored = JSON.parse(command[2]);
      return jsonResponse(1);
    },
  });
  assert.equal(stored.question, question);
});

test("query audit counts the 12000-character public limit by Unicode code point", async () => {
  const question = "𠮷".repeat(12000);
  let stored;
  await appendQueryAudit({
    question,
    env: redisEnv,
    fetchImpl: async (_url, options) => {
      const command = JSON.parse(options.body);
      if (command[0] === "LPUSH") stored = JSON.parse(command[2]);
      return jsonResponse(1);
    },
  });
  assert.equal(stored.question, question);
  assert.equal(Array.from(stored.question).length, 12000);
});

test("query_audit_list_parses_entries", async () => {
  assert.equal(queryAuditStorageStatus({}).persistent, false);

  const entries = [{
    id: "entry-1",
    createdAt: "2026-07-16T02:03:04.000Z",
    question: "合成查询输入3",
    mode: "rag",
    requestId: "request-1",
    ip: "203.0.113.18",
    ipSource: "x-forwarded-for",
    profileId: "official-astra-low",
    status: "completed",
    completedAt: "2026-07-16T02:03:08.000Z",
    answer: "合成响应内容1",
    model: "gpt-6-astra",
    reasoningEffort: "low",
    latencyMs: 4000,
  }, {
    id: "legacy-entry",
    createdAt: "2026-07-15T02:03:04.000Z",
    question: "合成查询输入4",
    mode: "rag",
  }];
  const commands = [];
  const result = await listQueryAudits({
    limit: 12,
    env: redisEnv,
    fetchImpl: async (_url, options) => {
      const command = JSON.parse(options.body);
      commands.push(command);
      return jsonResponse(entries.map((entry) => JSON.stringify(entry)));
    },
  });

  assert.deepEqual(commands[0], ["LRANGE", "rag-query-audit:v1", "0", "11"]);
  assert.deepEqual(result.entries, entries);
  assert.equal(Object.hasOwn(result.entries[1], "status"), false);
  assert.equal(Object.hasOwn(result.entries[1], "answer"), false);
});

test("query audit update atomically finds the exact id and merges only allowed fields", async () => {
  const original = {
    id: "entry-target",
    createdAt: "2026-07-16T02:03:04.000Z",
    question: "合成查询输入3",
    mode: "rag",
    status: "preparing",
    ip: "203.0.113.18",
  };
  const commands = [];
  const answer = "合成响应内容2";
  const result = await updateQueryAudit({
    id: original.id,
    patch: {
      status: "completed",
      completedAt: "2026-07-16T02:03:08.000Z",
      answer,
      model: "gpt-6-astra",
      reasoningEffort: "low",
      latencyMs: 4000,
      errorCode: "",
      profileId: "official-astra-low",
      question: "must-not-change",
      ip: "must-not-change",
      headers: { authorization: "must-not-be-stored" },
      cookies: "must-not-be-stored",
      rawError: "must-not-be-stored",
    },
    env: redisEnv,
    fetchImpl: async (_url, options) => {
      const command = JSON.parse(options.body);
      commands.push(command);
      return jsonResponse(JSON.stringify({ ...original, ...JSON.parse(command[5]) }));
    },
  });

  assert.equal(result.updated, true);
  assert.equal(result.entry.answer, answer);
  assert.equal(result.entry.ip, original.ip);
  assert.equal(result.entry.question, original.question);
  assert.deepEqual(commands[0].slice(0, 1), ["EVAL"]);
  assert.equal(commands[0][2], "1");
  assert.equal(commands[0][3], "rag-query-audit:v1");
  assert.equal(commands[0][4], original.id);
  assert.match(commands[0][1], /for first = 0, 999, 50 do[\s\S]*LRANGE[\s\S]*first, first \+ 49/u);
  assert.match(commands[0][1], /entry\.id == ARGV\[1\]/u);
  assert.match(commands[0][1], /LSET/u);
  assert.equal(commands[0][1].includes("LPUSH"), false);
  assert.deepEqual(Object.keys(JSON.parse(commands[0][5])).sort(), [
    "answer", "completedAt", "errorCode", "latencyMs", "model", "profileId", "reasoningEffort", "status",
  ]);
});

test("query audit update leaves an evicted id absent and validates mechanical patch fields", async () => {
  const missing = await updateQueryAudit({
    id: "evicted-entry",
    patch: { status: "failed", errorCode: "public_error" },
    env: redisEnv,
    fetchImpl: async () => jsonResponse(null),
  });
  assert.deepEqual(missing, {
    updated: false,
    enabled: true,
    storage: "redis",
    persistent: true,
    reason: "not_found",
  });
  await assert.rejects(
    updateQueryAudit({ id: "entry", patch: { status: "unknown" }, env: redisEnv, fetchImpl: async () => jsonResponse(null) }),
    /query_audit_status_invalid/u,
  );
  await assert.rejects(
    updateQueryAudit({ id: "entry", patch: { latencyMs: -1 }, env: redisEnv, fetchImpl: async () => jsonResponse(null) }),
    /query_audit_latency_invalid/u,
  );
});

test("query audit retention supports 10000 questions while default listing remains 100", async () => {
  const appendCommands = [];
  await appendQueryAudit({
    question: "合成查询输入5",
    env: {
      ...redisEnv,
      QUERY_AUDIT_MAX_ENTRIES: "50000",
    },
    fetchImpl: async (_url, options) => {
      appendCommands.push(JSON.parse(options.body));
      return jsonResponse(1);
    },
  });
  assert.deepEqual(appendCommands[1], ["LTRIM", "rag-query-audit:v1", "0", "9999"]);

  const lowerConfiguredCommands = [];
  await appendQueryAudit({
    question: "合成查询输入6",
    env: {
      ...redisEnv,
      QUERY_AUDIT_MAX_ENTRIES: "20",
    },
    fetchImpl: async (_url, options) => {
      lowerConfiguredCommands.push(JSON.parse(options.body));
      return jsonResponse(1);
    },
  });
  assert.deepEqual(lowerConfiguredCommands[1], ["LTRIM", "rag-query-audit:v1", "0", "19"]);

  const listCommands = [];
  await listQueryAudits({
    limit: 500,
    env: redisEnv,
    fetchImpl: async (_url, options) => {
      listCommands.push(JSON.parse(options.body));
      return jsonResponse([]);
    },
  });
  assert.deepEqual(listCommands[0], ["LRANGE", "rag-query-audit:v1", "0", "499"]);

  const defaultListCommands = [];
  await listQueryAudits({
    env: redisEnv,
    fetchImpl: async (_url, options) => {
      defaultListCommands.push(JSON.parse(options.body));
      return jsonResponse([]);
    },
  });
  assert.deepEqual(defaultListCommands[0], ["LRANGE", "rag-query-audit:v1", "0", "99"]);
});

test("query audit makes room when Upstash refuses a longer list, and deletes nothing on any other refusal", async () => {
  const refusingOnce = (error) => {
    const commands = [];
    let refused = false;
    return { commands, fetchImpl: async (_url, options) => {
      const command = JSON.parse(options.body);
      commands.push(command);
      if (!refused && ["LPUSH", "EVAL"].includes(command[0])) {
        refused = true;
        return { ok: false, status: 400, json: async () => ({ error }) };
      }
      if (command[0] === "EVAL") {
        return jsonResponse(JSON.stringify({ id: "entry", createdAt: "2026-12-07T00:00:00.000Z", question: "合成查询输入8" }));
      }
      return jsonResponse(command[0] === "LLEN" ? 9000 : 1);
    } };
  };
  const tooLong = "ERR max single record size exceeded. Limit: 104857600 bytes, Actual: 104857700 bytes";

  const append = refusingOnce(tooLong);
  const appended = await appendQueryAudit({ question: "合成查询输入8", env: redisEnv, fetchImpl: append.fetchImpl });
  assert.equal(appended.stored, true);
  assert.deepEqual(append.commands.map((command) => command[0]), ["LPUSH", "LLEN", "LTRIM", "LPUSH", "LTRIM", "PERSIST"]);
  assert.deepEqual(append.commands[2], ["LTRIM", "rag-query-audit:v1", "0", "8099"]);
  assert.deepEqual(append.commands[3], append.commands[0]);

  const update = refusingOnce(`ERR Error running script: ${tooLong}`);
  const updated = await updateQueryAudit({ id: "entry", patch: { answer: "合成响应内容3" }, env: redisEnv, fetchImpl: update.fetchImpl });
  assert.equal(updated.updated, true);
  assert.deepEqual(update.commands.map((command) => command[0]), ["EVAL", "LLEN", "LTRIM", "EVAL"]);

  for (const error of ["ERR DB capacity quota exceeded", "ERR max request size exceeded", undefined]) {
    const other = refusingOnce(error);
    await assert.rejects(appendQueryAudit({ question: "合成查询输入8", env: redisEnv, fetchImpl: other.fetchImpl }),
      { message: error || "redis 400" });
    assert.deepEqual(other.commands.map((command) => command[0]), ["LPUSH"]);
  }
});

test("query audit listing reads one page at a time and says where the next one begins", async () => {
  const stored = Array.from({ length: 2300 }, (_, index) => JSON.stringify({
    id: `entry-${index}`, createdAt: "2026-12-07T00:00:00.000Z", question: `合成查询输入${index}`, mode: "rag",
  }));
  const fetchImpl = async (_url, options) => {
    const [command, , start, stop] = JSON.parse(options.body);
    return jsonResponse(command === "LLEN" ? stored.length : stored.slice(Number(start), Number(stop) + 1));
  };
  const page = (input) => listQueryAudits({ env: redisEnv, fetchImpl, ...input });

  const firstPage = await page({ limit: 200 });
  assert.equal(firstPage.entries.length, 200);
  assert.equal(firstPage.total, 2300);
  assert.equal(firstPage.maxEntries, 10000);
  assert.equal(firstPage.nextOffset, 200);

  const middle = await page({ limit: "200", offset: "1000" });
  assert.equal(middle.entries[0].id, "entry-1000");
  assert.equal(middle.nextOffset, 1200);

  const largest = await page({ limit: 5000, offset: 1500 });
  assert.equal(largest.entries.length, 500);
  assert.equal(largest.nextOffset, 2000);

  const last = await page({ limit: 500, offset: largest.nextOffset });
  assert.equal(last.entries.at(-1).id, "entry-2299");
  assert.equal(last.nextOffset, null);
  assert.equal((await page({ offset: 2300 })).nextOffset, null);
});

test("query audit listing ends a page before the response is too large for Vercel", async () => {
  const stored = Array.from({ length: 300 }, (_, index) => JSON.stringify({
    id: `entry-${index}`, createdAt: "2026-12-07T00:00:00.000Z", question: "问".repeat(12000), mode: "rag",
  }));
  const seen = [];
  for (let offset = 0; offset !== null;) {
    const page = await listQueryAudits({ limit: 1000, offset, env: redisEnv, fetchImpl: async (_url, options) => {
      const [command, , start, stop] = JSON.parse(options.body);
      return jsonResponse(command === "LLEN" ? stored.length : stored.slice(Number(start), Number(stop) + 1));
    } });
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 4_500_000);
    seen.push(...page.entries.map((entry) => entry.id));
    offset = page.nextOffset;
  }
  assert.deepEqual(seen, stored.map((value) => JSON.parse(value).id));
});

test("query audit timeout covers a stalled response body and aborts the request", async () => {
  let requestSignal;
  const startedAt = Date.now();
  await assert.rejects(
    listQueryAudits({
      env: { ...redisEnv, QUERY_AUDIT_REDIS_TIMEOUT_MS: "250" },
      fetchImpl: async (_url, options) => {
        requestSignal = options.signal;
        return { ok: true, status: 200, json: async () => new Promise(() => {}) };
      },
    }),
    /query_audit_redis_timeout/u,
  );
  assert.equal(requestSignal.aborted, true);
  assert.ok(Date.now() - startedAt < 1000);
});

function jsonResponse(result) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ result }),
  };
}
test("admin_queries_endpoint_uses_cookie_session_and_never_body_password", async () => {
  const origin = "https://admin.example.test";
  const env = {
    ...redisEnv,
    ADMIN_ALLOWED_ORIGIN: origin,
    ADMIN_SESSION_PASSWORD: "owner-secret",
  };
  const manager = createAdminSessionManager({
    env,
    store: createMemoryAdminSessionStore(),
  });
  const handler = createAdminQueriesHandler({
    env,
    manager,
    listQueries: async ({ limit, offset }) => ({
      entries: [{
        id: "entry-2",
        createdAt: "2026-07-16T03:04:05.000Z",
        question: "合成查询输入7",
        mode: "rag",
      }],
      count: 1,
      receivedLimit: limit,
      receivedOffset: offset,
    }),
  });

  let response = createJsonResponse();
  await handler({
    method: "POST",
    url: "/api/admin-queries",
    headers: { origin },
    body: { password: "owner-secret", limit: 5 },
  }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(response.payload.error, "admin_session_required");

  const login = await manager.login({
    request: {
      headers: {
        origin,
        "x-forwarded-for": "203.0.113.12",
      },
    },
    body: { password: "owner-secret" },
  });
  assert.equal(login.ok, true);
  const cookie = String(login.setCookie).split(";", 1)[0];

  response = createJsonResponse();
  await handler({
    method: "GET",
    url: "/api/admin-queries?limit=5&offset=200&admin=1",
    headers: { origin, cookie },
  }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.entries[0].question, "合成查询输入7");
  assert.equal(response.payload.receivedLimit, "5");
  assert.equal(response.payload.receivedOffset, "200");
  assert.equal(response.headers["access-control-allow-origin"], origin);
  assert.equal(response.headers["access-control-allow-credentials"], "true");
  assert.notEqual(response.headers["access-control-allow-origin"], "*");
});

function createJsonResponse() {
  return {
    statusCode: 0,
    headers: {},
    payload: null,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
    end() {
      return this;
    },
  };
}
