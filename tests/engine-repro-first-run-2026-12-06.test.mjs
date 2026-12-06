import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { engineReproConciseText, engineReproDigest } from "../backend/engineRepro/concise.mjs";
import { CONCLUSION_INSTRUCTIONS, CONCLUSION_MODEL, buildConclusionInput, engineAccount, engineAccounts } from "../backend/engineRepro/conclusion.mjs";
import { redisCommand } from "../backend/engineRepro/limits.mjs";
import { JSON_OUTPUT_LINE, OFFICIAL_RESPONSES_URL, createOfficialModelCall, jsonRequestInput } from "../backend/engineRepro/modelCalls.mjs";
import { runEngineReproduction } from "../backend/engineRepro/reproduce.mjs";
import { createEngineReproSession, engineReproSectionText } from "../backend/engineRepro/session.mjs";
import { STEP_INSTRUCTIONS } from "../backend/engineRepro/stepLoop.mjs";
import { loopAwareTimeout } from "../backend/loopAwareTimeout.mjs";
import { safeQueryAuditEngineRepro } from "../backend/queryAuditStore.mjs";

// The first 11 questions after the step-by-step engine section went live (2026-12-05 evening to 12-06): 4 read 未复现,
// 3 未得出结果, and in none of the 7 that ran had the model seen what the engine did. Three separate causes; each has
// its tests here. Synthetic cards only; nothing is about a real card or question.

// ---- the step calls: JSON output needs the word in the request's input -------------------------------------------

const TRAP = 9800001, BEAST = 9800002;
const NAMES = new Map([[TRAP, "测试陷阱"], [BEAST, "测试怪兽"]]);
const QUESTION = "对方的「测试怪兽」直接攻击，我方发动「测试陷阱」，战斗后我方还剩多少基本分？";
const decision = (index, kind, player, extra = {}) => ({ index, kind, player, phase: "main2", turn: 1, turn_player: 1, timing: null,
  passable: false, chain_links: 0, in_activation: false, in_resolution: false, after_chain_end: false, options: [], ...extra });
const IDLE = decision(9, "idle", 1, { options: [{ id: 0, cmd: "to_ep" }] });
const PROCESS = ["【引擎复现】", "状态：已按步骤回放完成", "局面：", "先攻：P1", "P0：LP 8000；魔陷区[0]：测试陷阱（里侧）", "过程：",
  "—— 第 1 回合，回合玩家 P1 ——", "[主要阶段1]", "  · 此时 P0 本可发动：发动测试陷阱（未发动）", "  ▶ 步骤1：P1 行动选择 → 进入战斗阶段",
  "  攻击宣言：P1的怪兽区[0]的怪兽 → 直接攻击", "  ▶ 步骤2：P0 连锁/发动窗口（攻击宣言时） → 发动测试陷阱",
  "P0 发动 测试陷阱（连锁1，从魔法与陷阱区）", "  连锁处理完毕", "  ▶ 作答：P1 选择行动 → 进入主要阶段2", "  P0 受到 1000 伤害",
  "  ■ 回放在此结束：P1 的行动选择", "  （另有 15 个响应窗口无可发动效果，已跳过）", "结束时基本分：P0 7000，P1 8000", "探测 #1：P0 …"].join("\n");
const engineResult = () => ({ status: "replayed", reason_code: null, failure: null, setup_consumed: 1,
  completion: { kind: "action_window", decision_index: 9 }, pending: { required: true, decision: IDLE }, probes: [], log: [],
  decisions: [{ decision: IDLE, by: "end", choice: null, log_pos: 0 }],
  state: { turn: 1, turn_player: 1, phase: "main2", players: { 0: { lp: 7000, mzone: [], szone: [], hand: [], grave: [] },
    1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [] } } }, rendered_zh: PROCESS });
const branch = { id: "b1", assumption: null, observe: "战斗后的基本分", result_lp: true,
  scenario: { first_player: 1, players: [{ szone: [{ seq: 0, code: TRAP, position: "facedown" }] }, { mzone: [{ seq: 0, code: BEAST, position: "faceup_attack" }] }] },
  actions: { setup: [{ player: 1, decision: "idle", choose: { cmd: "to_bp" } }] } };
const PLAN = { applicability: "applicable", reason_code: null, quoted_span: "还剩多少基本分", what_not_why: false, assumptions: [],
  sub_questions: [{ id: "q1", quoted_span: "还剩多少基本分", unrepresentable: null, branches: [branch] }] };
const FIX = { sub_questions: [{ id: "q1", branches: [{ id: "b1", scenario: branch.scenario, actions: branch.actions, result_lp: true }] }] };
const ANSWER = { perQuestion: [{ id: "q1", verdict: "observed", sentence: "还剩 7000。", used: ["o1"] }] };

const stageOf = (body) => (body.instructions === STEP_INSTRUCTIONS ? "step" : body.instructions === CONCLUSION_INSTRUCTIONS ? "conclusion"
  : body.input.includes("## 上一次的计划") ? "repair" : "plan");
// api.openai.com as far as this section is concerned, with the rule the stand-ins of the other tests leave out: a
// request for JSON output is refused unless the word is in its `input` (`instructions` do not count).
function openAi({ steps = [], refuse = () => false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, OFFICIAL_RESPONSES_URL);
    const body = JSON.parse(init.body);
    const stage = stageOf(body);
    const refused = refuse(stage) || (body.text.format.type === "json_object" && !/json/iu.test(body.input));
    calls.push({ stage, body, refused });
    if (refused) {
      return new Response(JSON.stringify({ error: { type: "invalid_request_error", param: "input", code: null,
        message: "Response input messages must contain the word 'json' in some form to use 'text.format' of type 'json_object'." } }), { status: 400 });
    }
    const text = JSON.stringify({ plan: PLAN, repair: FIX, conclusion: ANSWER }[stage] ?? steps.shift() ?? { done: true });
    return new Response(JSON.stringify({ status: "completed", model: body.model, usage: { input_tokens: 10, output_tokens: 5 },
      output: [{ type: "message", content: [{ type: "output_text", text }] }] }), { status: 200 });
  };
  return { calls, fetchImpl };
}
const limits = { admit: async () => {}, reserve: async () => ({}), settle: async () => {} };
const engine = async (op, body) => {
  if (op === "cards") return { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code) || `工具卡${code}`, types: ["怪兽", "效果"], text: "卡文", script: "stable" })) };
  if (op === "related") return { related: [] };
  if (op === "names") return { names: {} };
  return { result: { ...engineResult(), scenario: body.scenario } };
};
const reproduce = (api) => runEngineReproduction({ question: QUESTION, engine, conclusion: CONCLUSION_MODEL, clock: () => 0,
  identity: { resolved: [{ cid: "1", mentionedAs: ["测试陷阱"] }, { cid: "2", mentionedAs: ["测试怪兽"] }], unresolved: [], groupMentions: [] },
  cardsById: new Map([["1", { effectText: "卡文" }], ["2", { effectText: "卡文" }]]), cidMap: { 1: TRAP, 2: BEAST },
  modelCall: createOfficialModelCall({ env: { ENGINE_REPRO_OPENAI_API_KEY: "test-key" }, limits, fetchImpl: api.fetchImpl }) });

test("no request of the section is refused for its JSON output: plan, look, rewrite, closing sentence", async () => {
  const api = openAi({ steps: [{ rebuild: true, why: "局面不对" }, { done: true }] });
  const record = await reproduce(api);
  const stages = api.calls.map((call) => call.stage);
  for (const stage of ["plan", "step", "repair", "conclusion"]) assert.ok(stages.includes(stage), `${stage} in ${stages}`);
  assert.deepEqual(api.calls.filter((call) => call.refused).map((call) => call.stage), []);
  // the inputs say it themselves; the transport's own line is for a text that does not
  for (const call of api.calls) assert.match(call.body.input, /json/iu, call.stage);
  assert.ok(record.steps.length && record.steps.every((step) => !step.error), JSON.stringify(record.steps));
  // the model has seen the run, so the section does not say that nobody looked
  assert.doesNotMatch(engineReproConciseText(engineReproDigest(record)), /没有经过模型复核/u);
});

test("an input that does not say JSON gets one line that does; any other is sent as it was written", async () => {
  assert.equal(jsonRequestInput("题目"), `题目\n\n${JSON_OUTPUT_LINE}`);
  assert.match(JSON_OUTPUT_LINE, /json/iu);
  assert.equal(jsonRequestInput("按上面的格式输出 JSON。"), "按上面的格式输出 JSON。");
  assert.equal(jsonRequestInput("one json object"), "one json object");
  const api = openAi();
  await createOfficialModelCall({ env: { ENGINE_REPRO_OPENAI_API_KEY: "test-key" }, limits, fetchImpl: api.fetchImpl })(
    { model: "gpt-6-luna", instructions: CONCLUSION_INSTRUCTIONS, input: "题目", reasoningEffort: "low", maxOutputTokens: 100 });
  assert.deepEqual(api.calls.map((call) => [call.refused, call.body.input]), [[false, `题目\n\n${JSON_OUTPUT_LINE}`]]);
});

test("a step call that was refused says so in the record and in the history, not only that there was one", async () => {
  const record = await reproduce(openAi({ refuse: (stage) => stage === "step" }));
  assert.equal(record.steps[0].error, "engine_repro_model_error");
  assert.equal(record.steps[0].errorMessage, "openai_http_400:invalid_request_error");
  assert.match(engineReproConciseText(engineReproDigest(record)), /没有经过模型复核/u);
  const audit = (more) => safeQueryAuditEngineRepro({ status: "已复现", stepCalls: 2, ...more }).engineRepro;
  assert.deepEqual(audit({ stepErrors: ["openai_http_400:invalid_request_error"] }).stepErrors, ["openai_http_400:invalid_request_error"]);
  assert.ok(!Object.hasOwn(audit({ stepErrors: [] }), "stepErrors"));
  assert.ok(!Object.hasOwn(audit({ stepErrors: ["free text with spaces", 3, null] }), "stepErrors"), "tokens only");
});

// ---- a cold start: the process holds itself up, and its own store calls time out ----------------------------------

// A store in a thread of its own, so that it goes on answering while this one is held up.
async function store(t) {
  const worker = new Worker(`const { parentPort } = require("node:worker_threads");
    require("node:http").createServer((req, res) => { req.resume(); req.on("end", () => {
      if (req.url !== "/never") setTimeout(() => { res.setHeader("content-type", "application/json"); res.end('{"result":7}'); }, 20); }); })
      .listen(0, "127.0.0.1", function () { parentPort.postMessage(this.address().port); });`, { eval: true });
  t.after(() => worker.terminate());
  const url = `http://127.0.0.1:${await new Promise((resolve) => { worker.once("message", resolve); })}`;
  await (await fetch(url, { method: "POST", body: "[]" })).json();       // connected
  return url;
}
const holdLoop = (ms) => { const until = performance.now() + ms; while (performance.now() < until); };
// the request is out, and what comes next in the loop is its timers (sockets are looked at after them)
const sent = () => new Promise((resolve) => { setTimeout(() => setImmediate(resolve), 5); });
const isTimeout = (error) => error?.name === "TimeoutError" && error.code === 23;

test("a store that answered while the loop was held up is not a timeout", async (t) => {
  const url = await store(t);
  const call = async (signal, heldMs) => {
    const answer = fetch(url, { method: "POST", body: "[]", signal }).then((response) => response.json());
    answer.catch(() => null);
    await sent();
    holdLoop(heldMs);
    return answer;
  };
  // what happened in production: the answer was there after 20 ms, the limit is 300 ms, the loop was busy for longer
  await assert.rejects(call(AbortSignal.timeout(300), 900), isTimeout);
  assert.deepEqual(await call(loopAwareTimeout(300), 900), { result: 7 });
  // the loop is free again just after the limit, so the timer itself is hardly late
  assert.deepEqual(await call(loopAwareTimeout(300), 320), { result: 7 });
  // the section's own store calls (the per-minute counter, the daily budget, the stored result)
  const env = { KV_REST_API_URL: url, KV_REST_API_TOKEN: "test" };
  const counted = redisCommand(env, globalThis.fetch, ["INCR", "k"], 300);
  await sent();
  holdLoop(900);
  assert.equal(await counted, 7);
});

test("a store that does not answer is still a timeout, half a second later", async (t) => {
  const url = await store(t);
  const startedAt = performance.now();
  await assert.rejects(fetch(`${url}/never`, { method: "POST", body: "[]", signal: loopAwareTimeout(200) }), isTimeout);
  const ms = performance.now() - startedAt;
  assert.ok(ms >= 690 && ms < 3000, `${Math.round(ms)} ms`);
});

test("when the counter does not answer, the section says that, and not that the engine or the planner was slow", async () => {
  const session = createEngineReproSession({ env: { ENGINE_REPRO_ENABLED: "true" }, requestStartedAt: 0, now: () => 0, waitUntil: () => {},
    cidMap: {}, engine, modelCall: async () => assert.fail("no model is called"), command: async () => null,
    limits: { ...limits, admit: async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); } } });
  session.onCardTextsReady({ question: QUESTION, cardResolution: { resolvedCards: [] }, cards: [] });
  const record = await session.promise;
  assert.deepEqual([record.error.name, record.error.stage], ["TimeoutError", "admission"]);
  assert.equal(record.rendered, "【ygopro 引擎复现（实验性，未经评测）】\n状态：未复现 —— engine_error（admission：TimeoutError）");
  const text = engineReproSectionText({ status: "done", digest: engineReproDigest(record) });
  assert.match(text, /^【ygopro 引擎复现（实验性）】未复现\n\n原因：网站后台的计数服务没有及时回应，复现没有开始。/u);
});

// ---- the closing sentence: written from the results and from what happened ----------------------------------------

test("the engine's account: what happened in the duel, in order, with the players called what the section calls them", () => {
  assert.equal(engineAccount(engineResult()), ["—— 第 1 回合，回合玩家 对方 ——", "[主要阶段1]", "对方 行动选择 → 进入战斗阶段",
    "攻击宣言：对方的怪兽区[0]的怪兽 → 直接攻击", "我方 连锁/发动窗口（攻击宣言时） → 发动测试陷阱", "我方 发动 测试陷阱（连锁1，从魔法与陷阱区）",
    "连锁处理完毕", "对方 选择行动 → 进入主要阶段2", "我方 受到 1000 伤害"].join("\n"));
  // no account (an engine that sends none, a run that was refused): nothing
  for (const none of [null, {}, { rendered_zh: "状态：未复现" }]) assert.equal(engineAccount(none), "");
  // a long one keeps its beginning and its end
  const long = engineAccount({ rendered_zh: `过程：\n开头\n${"中间的事\n".repeat(3000)}结尾\n结束时基本分：P0 8000` });
  assert.ok(long.length < 7000 && long.startsWith("开头\n") && long.includes("……（中间省略）……") && long.endsWith("结尾"));
});

test("the model that writes the closing sentence is told what happened, besides where things ended up", async () => {
  const api = openAi();
  const record = await reproduce(api);
  const input = api.calls.find((call) => call.stage === "conclusion").body.input;
  const account = input.split("## 引擎里的经过")[1].split("\n## ")[0];
  assert.match(input, /\[o\d\] 到对方主要阶段2时，基本分 我方 8000→7000，对方 8000（没有变化）/u);
  assert.match(account, /我方 发动 测试陷阱/u);
  assert.match(account, /我方 受到 1000 伤害/u);
  assert.equal(record.conclusion.status, "done");
  for (const rule of ["先在“引擎里的经过”里核对题目说的那几步", "计划里的看点和假设只是打算怎么做，不能证明这些事发生过",
    "题目问“为什么”时，用经过里的事实说清是哪一步造成的"]) assert.ok(CONCLUSION_INSTRUCTIONS.includes(rule), rule);
});

test("two runs: each account under its own label; a run that gave no result has none", () => {
  const digest = { observations: [], subQuestions: [{ quotedSpan: "一", branches: [{ ok: true, label: "假设「甲」" }, { ok: true, label: "假设「乙」" }, { ok: false, label: "假设「丙」" }] }] };
  const run = (what) => ({ engine: { rendered_zh: `过程：\n  ${what}\n结束时基本分：` } });
  const accounts = engineAccounts({ subQuestions: [{ branches: [run("甲的经过"), run("乙的经过"), run("丙的经过")] }] }, digest);
  assert.deepEqual(accounts, [{ label: "假设「甲」", text: "甲的经过" }, { label: "假设「乙」", text: "乙的经过" }]);
  assert.match(buildConclusionInput({ question: "题目", digest, accounts }), /\n【假设「甲」】\n甲的经过\n【假设「乙」】\n乙的经过\n/u);
  assert.doesNotMatch(buildConclusionInput({ question: "题目", digest }), /引擎里的经过/u);
});
