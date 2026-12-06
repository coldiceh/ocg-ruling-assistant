import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuestion, branchOutcome, reproductionFailure } from "../backend/engineRepro/aggregate.mjs";
import { engineReproConciseText, engineReproDigest } from "../backend/engineRepro/concise.mjs";
import { DEFAULT_TIME_LIMIT_MS, faceUpFieldCodes, runEngineReproduction } from "../backend/engineRepro/reproduce.mjs";
import { RELATED_TEXT_TOKENS, preparePlannerContext } from "../backend/engineRepro/plannerContext.mjs";
import { PLANNER_INSTRUCTIONS, PLANNER_STEP_NOTE, PROMPT_VERSION, buildRepairInput, plannerInstructions } from "../backend/engineRepro/plannerPrompt.mjs";
import { createEngineReproSession, plannerFromEnv, timeLimitFromEnv } from "../backend/engineRepro/session.mjs";
import { safeQueryAuditEngineRepro } from "../backend/queryAuditStore.mjs";
import { DEFAULT_STEPPER, STEP_INSTRUCTIONS, applyStepReply, atRest, boardText, decisionWords, madeDecisions, parseStepReply,
  passedChances, pendingOf, selectionHint, skippedChances, stepBegun, stepFeedback, stepperFromEnv, unwatchedChances, wantsTurn } from "../backend/engineRepro/stepLoop.mjs";

// 2026-12-04: the engine is answered one decision at a time. A plan written in one go had to predict every
// question the engine would ask; a replay that stopped at a question the plan had not foreseen got one blind
// rewrite. Now the replay reports the decision it stopped at (ocg-sim-core result.pending), the model is shown
// that decision with its options and answers it by number, and the replay goes on (actions.answers).
// Synthetic cards only; nothing here is about a real card or question.
const SHIELD = 9700001, SET = 9700002, WIPE = 9700003;
const NAMES = new Map([[SHIELD, "测试代替怪兽"], [SET, "测试盖放怪兽"], [WIPE, "测试全破怪兽"]]);
const YES_NO = [{ id: 0, cmd: "yes", answer: true }, { id: 1, cmd: "no", answer: false }];
const decision = (index, kind, player = 0, extra = {}) => ({ index, kind, player, phase: "main1", turn: 1, turn_player: 1,
  timing: null, passable: false, chain_links: 0, in_activation: false, in_resolution: false, after_chain_end: false,
  options: [], ...extra });
const QUESTION = decision(11, "effect_yn", 0, { in_resolution: true, options: YES_NO, desc: 96,
  desc_text: "是否使用[%ls]的效果代替破坏？", activation_offer: false,
  card: { card: SHIELD, name: "测试代替怪兽", controller: 0, from: "mzone", seq: 5 } });
const OFFER = decision(8, "effect_yn", 1, { passable: true, options: YES_NO, desc: 221, activation_offer: true,
  card: { card: WIPE, name: "测试全破怪兽", controller: 1, from: "mzone", seq: 0 } });
const IDLE = decision(14, "idle", 1, { options: [{ id: 0, cmd: "to_bp" }, { id: 1, cmd: "to_ep" }] });
const board = () => ({ schema: "ocg-repro-scenario/v1", seed: 2026, first_player: 1, players: [
  { lp: 8000, draw_count: 0, deck: [], mzone: [{ seq: 5, code: SHIELD, position: "faceup_attack" }, { seq: 0, code: SET, position: "facedown_defense" }] },
  { lp: 8000, draw_count: 0, deck: [], mzone: [{ seq: 0, code: WIPE, position: "faceup_attack" }] }] });
const stateOf = (answered) => ({ turn: 1, turn_player: 1, phase: "main1", players: {
  0: { lp: 8000, mzone: answered ? [{ card: SET, name: "测试盖放怪兽", seq: 0, position: "facedown_defense" }]
    : [{ card: SHIELD, name: "测试代替怪兽", seq: 5, position: "faceup_attack" }, { card: SET, name: "测试盖放怪兽", seq: 0, position: "facedown_defense" }],
  szone: [], hand: [], grave: [], extra: [], deck: [],
  removed: answered ? [{ card: SHIELD, name: "测试代替怪兽", seq: 0, position: "faceup_attack" }] : [] },
  1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] } } });
const STEP = { player: 1, decision: "idle", choose: { cmd: "activate", card: WIPE, from: "mzone" } };
// the plan's check point names a description number the engine's question does not carry
const PROBE = { after: 1, player: 0, decision_kind: "yesno", target: { card: SHIELD, desc: SHIELD * 16 + 1 }, until: "chain_end" };
const probeResult = (probe, result) => ({ ...probe, index: 0, result, windows: [], ambiguous: false,
  interval: { end: "chain_end", completed: result === "absent" },
  same_card: [{ decision: 11, kind: "effect_yn", player: 0, desc: 96, desc_text: "是否使用[%ls]的效果代替破坏？" }] });

// What the engine answers for the board above: without an answer the replay stops at the question; with one
// it runs on to the next action choice.
function engineResult(actions) {
  const answers = new Map((actions.answers || []).map((a) => [a.decision, a.choice]));
  const setup = { decision: decision(1, "idle", 1), by: "setup", step: 0, choice: [0], log_pos: 0 };
  if (!answers.has(11)) {
    return { status: "not_reproduced", reason_code: "action_mismatch", setup_consumed: 1, completion: null,
      failure: { reason: "required_decision_pending", step: 1, step_spec: null, decision: QUESTION, detail: null },
      pending: { required: true, decision: QUESTION }, decisions: [setup], log: [], state: stateOf(false),
      probes: actions.probes.map((p) => probeResult(p, "incomplete")),
      rendered_zh: "【引擎复现】\n局面：\n  P0：测试代替怪兽、测试盖放怪兽\n过程：\n  ▶ 步骤1：P1 行动选择 → 发动测试全破怪兽\n  连锁1 开始处理\n结束时基本分：P0 8000，P1 8000" };
  }
  const yes = answers.get(11)[0] === 0;
  return { status: "replayed", reason_code: null, failure: null, setup_consumed: 1,
    completion: { kind: "action_window", decision_index: 14 }, pending: { required: true, decision: IDLE },
    decisions: [setup, { decision: QUESTION, by: "answer", choice: answers.get(11), log_pos: 1 },
      { decision: IDLE, by: "end", choice: null, log_pos: 2 }],
    log: [], state: stateOf(yes), probes: actions.probes.map((p) => probeResult(p, "absent")),
    rendered_zh: "【引擎复现】\n局面：\n过程：\n  ▶ 作答：P0 询问「是否使用测试代替怪兽的效果代替破坏？」 → 是\n结束时基本分：P0 8000，P1 8000" };
}
const PLAN = { applicability: "applicable", reason_code: null, what_not_why: false, assumptions: [], extra_cards: [],
  sub_questions: [{ id: "q1", quoted_span: "能代替破坏吗", unrepresentable: null, branches: [{ id: "b1", observe: "有没有代替破坏的询问",
    scenario: board(), actions: { setup: [STEP], probes: [PROBE] } }] }] };

// a record as the reproduction leaves it, for one branch given directly
function recordOf(branch) {
  const record = { cards: [], plan: { applicability: "applicable", assumptions: [], extra_cards: [] }, subQuestions: [{ id: "q1",
    quoted_span: "能代替破坏吗", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), ...branch }] }] };
  record.summary = aggregateQuestion(record);
  return record;
}

async function run({ replies, stepper, engineOf = engineResult, plan = PLAN, fix = "", failStep = null } = {}) {
  const modelCalls = [], replays = [];
  const pending = [...(replies || [])];
  const engine = async (op, body) => {
    if (op === "cards") return { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code) || `卡${code}`,
      types: ["怪兽", "效果"], text: "测试卡文", script: "stable" })) };
    if (op === "related") return { related: [] };
    if (op === "names") return { names: {} };
    if (op !== "reproduce") throw new Error(`unexpected engine op ${op}`);
    replays.push(structuredClone(body.actions));
    return { result: engineOf(body.actions) };
  };
  const record = await runEngineReproduction({ question: "对方全破时，能用测试代替怪兽给盖放的怪兽代替破坏吗",
    identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }],
      unresolved: [], groupMentions: [] },
    cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]),
    cidMap: { 1: SHIELD, 2: SET, 3: WIPE }, engine, ...(stepper ? { stepper } : {}),
    modelCall: async (opts) => {
      modelCalls.push(opts);
      if (opts.stage === "step" && failStep) throw failStep;
      const text = opts.stage === "plan" ? JSON.stringify(plan) : opts.stage === "repair" ? fix
        : typeof pending[0] === "string" ? pending.shift() : JSON.stringify(pending.shift() ?? { done: true });
      return { status: "completed", outputText: text, usage: { input_tokens: 10, output_tokens: 5 }, costUsd: 0.001 };
    } });
  return { record, modelCalls, replays, branch: record.subQuestions?.[0]?.branches?.[0] };
}

test("a question the plan did not foresee is shown with its options; the answer goes back by decision number", async () => {
  const { record, modelCalls, replays, branch } = await run({ replies: [{ note: true, drop: [1], answer: 0, watch: [SET, SHIELD], last: true }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step"], "one small call, no rewrite");
  const shown = modelCalls[1];
  assert.equal(shown.instructions, STEP_INSTRUCTIONS);
  assert.match(shown.input, /现在等回答的是第 11 个决定（必须回答）/u);
  assert.match(shown.input, /P0（我方）：被询问「是否使用测试代替怪兽的效果代替破坏？」/u);
  assert.match(shown.input, /选项：0 = 是；1 = 否/u);
  assert.match(shown.input, /描述号 15520001[67]，一直看到这次连锁处理完 —— 还没看到（观察没结束）；这张卡被问到过的是 「是否使用测试代替怪兽的效果代替破坏？」（描述号 96）/u);
  assert.match(shown.input, /测试代替怪兽（卡号 9700001）：可以代替破坏。/u);
  assert.ok(!shown.input.includes("setup 步骤"), "the long plan-writing instructions are not sent again");
  // the engine got the plan's step and the answer bound to decision 11
  assert.equal(replays.length, 2);
  assert.deepEqual(replays[1].answers, [{ decision: 11, choice: [0] }]);
  assert.equal(replays[1].ask_optional, undefined, "after the answer called the last, later optional windows are passed as before");
  assert.deepEqual(replays[1].setup, [STEP]);
  assert.deepEqual(replays[1].probes, [], "the check point the model gave up is not sent again");
  assert.equal(record.summary.status, "已复现");
  assert.equal(branchOutcome(branch).ok, true);
  assert.deepEqual(branch.noted, [{ decision: 11 }]);
  const text = engineReproConciseText(engineReproDigest(record));
  assert.match(text, /我方在对方主要阶段1（连锁 1 处理中）被询问「是否使用测试代替怪兽的效果代替破坏？」；这次运行里选了「是」/u);
  assert.match(text, /我方的「测试代替怪兽」被除外/u);
  assert.match(text, /我方场上的「测试盖放怪兽」：里侧守备表示/u);
  assert.deepEqual(record.steps.map((s) => [s.sub_question, s.branch, s.decision, s.kind]), [["q1", "b1", 11, "effect_yn"]]);
  assert.equal(record.modelUsage.filter((u) => u.stage === "step").length, 1);
  assert.ok(record.timings.stepMs >= 0);
});

test("done with nothing marked leaves the open check point to the rewrite; a marked question is where the replay may end", async () => {
  const { modelCalls, replays, branch } = await run({ replies: [{ done: true }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "repair"], "nothing marked, the check point still open");
  assert.equal(replays.length, 1, "done costs no replay");
  assert.equal(branchOutcome(branch).ok, false);
  // The engine only knows that a required decision waits. A branch that carries the mark for that decision
  // is complete: the question is quoted, and nothing that would come after it is reported.
  const actions = { setup: [STEP], probes: [] };
  const record = recordOf({ actions, engine: engineResult(actions), noted: [{ decision: 11 }], resultCards: [{ card: SET, controller: 0 }] });
  const marked = record.subQuestions[0].branches[0];
  assert.equal(reproductionFailure(marked), null);
  assert.equal(branchOutcome(marked).ok, true);
  const text = engineReproConciseText(engineReproDigest(record));
  assert.match(text, /被询问「是否使用测试代替怪兽的效果代替破坏？」；这次运行停在这里，没有作答/u);
  assert.doesNotMatch(text, /里侧守备表示|被除外/u, "no card state from the middle of the processing");
  // the same engine result without the mark is an unanswered required decision
  const unmarked = recordOf({ actions, engine: engineResult(actions) });
  assert.equal(reproductionFailure(unmarked.subQuestions[0].branches[0]).reason, "required_decision_pending");
});

test("an answer the decision does not offer is not sent to the engine; the next turn says why", async () => {
  const { modelCalls, replays, record } = await run({ replies: [{ answer: 5 }, { answer: "pass" }, { note: true, drop: [1], answer: 1, last: true }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "step", "step"]);
  assert.equal(replays.length, 2, "only the usable answer cost a replay");
  assert.match(modelCalls[2].input, /上一次的回答没有被采用：这个决定没有编号 5 的选项/u);
  assert.match(modelCalls[3].input, /上一次的回答没有被采用：这个决定必须回答，不能写 pass/u);
  assert.deepEqual(replays[1].answers, [{ decision: 11, choice: [1] }]);
  assert.equal(record.summary.status, "已复现");
  assert.match(engineReproConciseText(engineReproDigest(record)), /这次运行里选了「否」/u);
});

test("the number of answers per question is bounded, and can be switched off", async () => {
  const one = await run({ replies: [{ answer: 5 }, { answer: 0 }], stepper: { enabled: true, maxTurns: 1, maxOutput: 300 } });
  assert.deepEqual(one.modelCalls.map((c) => c.stage), ["plan", "step", "repair"]);
  assert.equal(one.branch.stepStopped, "turn_limit");
  assert.equal(one.modelCalls[1].maxOutputTokens, 300);
  const off = await run({ replies: [{ answer: 0 }], stepper: { enabled: false } });
  assert.deepEqual(off.modelCalls.map((c) => c.stage), ["plan", "repair"]);
  assert.equal(off.record.steps, undefined);
});

test("a reply that is not the expected object ends the answering; the first replay stays and the rewrite is tried", async () => {
  for (const reply of ["好的，我选第一个", "{\"answer\": 0, \"choose\": 1}", "[0]"]) {
    const { modelCalls, replays, branch, record } = await run({ replies: [reply] });
    assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "repair"], reply);
    assert.equal(replays.length, 1);
    assert.equal(branch.stepStopped, "unreadable_reply");
    assert.ok(record.steps[0].problems.length);
  }
});

test("a trouble with the step call leaves the replay that already ran", async () => {
  const { modelCalls, record, branch, replays } = await run({ replies: [{ answer: 0 }],
    failStep: Object.assign(new Error("engine_repro_daily_budget_exceeded"), { code: "engine_repro_daily_budget_exceeded" }) });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "repair"]);
  assert.equal(replays.length, 1);
  assert.equal(branch.stepStopped, "model_error");
  assert.equal(record.steps[0].error, "engine_repro_daily_budget_exceeded");
  assert.equal(record.summary.status, "未复现");
});

test("the model may ask for a rewrite; an engine without the step interface is driven as before", async () => {
  const rebuilt = await run({ replies: [{ rebuild: true }] });
  assert.deepEqual(rebuilt.modelCalls.map((c) => c.stage), ["plan", "step", "repair"]);
  assert.equal(rebuilt.replays.length, 1);
  const old = await run({ replies: [{ answer: 0 }], engineOf: (actions) => { const r = engineResult(actions); delete r.pending; return r; } });
  assert.deepEqual(old.modelCalls.map((c) => c.stage), ["plan", "repair"]);
});

// 2026-12-04 evening (the owner: "最大程度做到我想要的效果…让LLM控制引擎看结果"): until then such a plan was never
// shown to the model again, and the model that controls the engine had not seen what the engine did.
test("a plan that ran through with its check points settled is shown to the model once: it looks at the result", async () => {
  const settled = (actions) => ({ ...engineResult({ ...actions, answers: [{ decision: 11, choice: [0] }] }),
    probes: actions.probes.map((p) => ({ ...probeResult(p, "absent"), interval: { end: "chain_end", completed: true } })) });
  const { modelCalls, record, replays, branch } = await run({ engineOf: settled, replies: [{ done: true }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step"]);
  assert.equal(replays.length, 1, "looking costs no replay");
  const shown = modelCalls[1].input;
  assert.match(shown, /计划的步骤已经跑完。这一次是请你看结果：照说明里“先看结果，再决定做什么”来判断。/u);
  assert.match(shown, /现在的场面（引擎报告的实际状态）：\n {2}第 1 回合，P1 的回合，主要阶段1\n {2}P0（我方）：LP 8000；怪兽区\[0\]：「测试盖放怪兽」（里侧守备）；除外：「测试代替怪兽」/u);
  assert.match(shown, /现在等回答的是第 14 个决定（现在没有处理在进行，引擎在等下一个行动）/u);
  assert.match(STEP_INSTRUCTIONS, /先看结果，再决定做什么。.*题目问的那件事，是不是已经能从过程和“现在的场面”里看到。\n- 都是：写 \{"done": true\}。/su);
  assert.equal(record.summary.status, "已复现");
  assert.equal(record.stepCalled, true);
  assert.deepEqual(record.steps[0].confirm, { look: true });
  assert.deepEqual([branch.stepSeen, branch.stepDone], [true, true]);
  assert.doesNotMatch(engineReproConciseText(engineReproDigest(record)), /没有经过模型/u);
  // the model sees that something the question needs has not happened yet, and goes on from where the engine waits
  const more = await run({ engineOf: settled, replies: [{ answer: 0 }, { done: true }] });
  assert.deepEqual(more.modelCalls.map((c) => c.stage), ["plan", "step", "step"]);
  assert.deepEqual(more.replays[1].answers, [{ decision: 14, choice: [0] }]);
  // the call for the look fails: the replay that ran stays, and the section says nobody looked at it
  const failed = await run({ engineOf: settled, failStep: Object.assign(new Error("timeout"), { code: "model_timeout" }) });
  assert.equal(failed.record.summary.status, "已复现");
  assert.equal(failed.branch.stepSeen, undefined);
  assert.match(engineReproConciseText(engineReproDigest(failed.record)), /这次回放的结果没有经过模型复核/u);
});

test("whether a branch gets an answer is read from the engine's result alone", () => {
  const branch = (engine, more = {}) => ({ actions: { setup: [], probes: [] }, engine, ...more });
  const replayed = (pending, extra = {}) => ({ status: "replayed", failure: null, probes: [], pending,
    decisions: pending ? [{ decision: pending.decision, by: "end" }] : [], ...extra });
  assert.equal(pendingOf({ status: "replayed" }), undefined, "an engine that does not report pending");
  assert.equal(pendingOf({ pending: null }), null);
  assert.equal(atRest(IDLE), true);
  assert.equal(atRest(QUESTION), false);
  assert.equal(atRest({ ...IDLE, chain_links: 1 }), false);
  // the duel is over with nothing due to be shown (see the last test of this file) / no interface: no
  assert.equal(wantsTurn(branch(replayed(null))), false);
  assert.equal(wantsTurn(branch({ status: "replayed", failure: null, probes: [] })), false);
  // a question in the middle of a resolution that nobody answered: yes
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: QUESTION }))), true);
  // the replay ended, as planned, at a check point's own question: complete. Asked only when cards or life
  // points are to be reported as well, which are read after the processing
  const hit = { probes: [{ result: "present", decision_kind: "yesno", windows: [{ decision: 11, contains_target: true }] }] };
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: QUESTION }, hit))), false);
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: QUESTION }, hit), { resultCards: [{ card: SET, controller: 0 }] })), true);
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: QUESTION }, hit), { resultLp: true })), true);
  // a window nobody has to answer: the replay stops there only while the model is driving
  assert.equal(wantsTurn(branch(replayed({ required: false, decision: OFFER }), { stepAsk: true })), true);
  assert.equal(wantsTurn(branch(replayed({ required: false, decision: OFFER }))), false);
  // at rest with everything settled: no; with nothing to look at, or while the model is driving: yes
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: IDLE })), () => true), false);
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: IDLE })), () => false), true);
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: IDLE }), { stepAsk: true }), () => true), true);
  // the engine broke off, or refused the board: for the rewrite
  for (const reason of ["engine_rejected_response", "effect_mismatch", "setup_not_consumed", "time limit"]) {
    assert.equal(wantsTurn(branch({ status: "not_reproduced", failure: { reason }, pending: { required: true, decision: QUESTION } })), false, reason);
  }
  assert.equal(wantsTurn(branch({ status: "invalid_input", pending: { required: true, decision: QUESTION } })), false);
  assert.equal(wantsTurn(branch(replayed({ required: true, decision: QUESTION }), { stepDone: true })), false);
});

test("a reply is parsed as it is written: no repair of its form, no unknown fields", () => {
  assert.deepEqual(parseStepReply("{\"answer\": 1}"), { reply: { answer: 1 } });
  assert.deepEqual(parseStepReply("```json\n{\"done\": true}\n```"), { reply: { done: true } });
  for (const bad of ["", "answer 1", "[1]", "{\"answer\": 1, \"pick\": 2}", "{\"answer\": 1} 然后"]) {
    assert.ok(parseStepReply(bad).problems?.length, bad);
  }
});

test("going back to an earlier decision undoes what came after it; giving up plan steps keeps the check points in step", () => {
  const steps = [0, 1, 2, 3].map((i) => ({ player: 0, decision: "idle", choose: { cmd: "activate", card: SHIELD + i } }));
  const records = [
    { decision: decision(1, "idle"), by: "setup", step: 0, choice: [0] },
    { decision: OFFER, by: "pass", choice: "pass" },
    { decision: decision(9, "idle"), by: "setup", step: 1, choice: [0] },
    { decision: decision(10, "select_card", 0, { options: [{ id: 0, card: SET }, { id: 1, card: SHIELD }], min: 1, max: 1 }), by: "answer", choice: [0] }];
  const make = (failure = { reason: "required_decision_pending", step: 2, step_spec: null, decision: QUESTION }) => ({
    scenario: board(), noted: [{ decision: 10 }], selectProbes: [{ after: 1, player: 0, candidates: [] }, { after: 3, player: 0, candidates: [] }],
    actions: { setup: [...steps], probes: [{ after: 1, player: 0 }, { after: 3, player: 0 }, { after: 4, player: 0 }], answers: [{ decision: 10, choice: [0] }] },
    engine: { status: "not_reproduced", failure, setup_consumed: 2, pending: { required: true, decision: QUESTION }, decisions: records } });
  // answer the waiting decision: the plan's remaining steps stay
  let b = make();
  assert.deepEqual(applyStepReply(b, { answer: 1 }), { problems: [], replay: true });
  assert.equal(b.actions.setup.length, 4);
  assert.deepEqual(b.actions.answers, [{ decision: 10, choice: [0] }, { decision: 11, choice: [1] }]);
  assert.equal(b.actions.ask_optional_from, 12);
  // give up the step that did not fit: later check points move with the steps, the one on that step goes
  b = make({ reason: "not_found", step: 2, step_spec: steps[2], decision: QUESTION });
  applyStepReply(b, { answer: 0, skip_step: true });
  assert.deepEqual(b.actions.setup, [steps[0], steps[1], steps[3]]);
  assert.deepEqual(b.actions.probes.map((p) => p.after), [1, 2, 3]);
  assert.deepEqual(b.selectProbes.map((p) => p.after), [1, 2]);
  // give up everything not yet executed
  b = make();
  applyStepReply(b, { answer: 0, skip_rest: true });
  assert.deepEqual(b.actions.setup, [steps[0], steps[1]]);
  assert.deepEqual(b.actions.probes.map((p) => p.after), [1, 2, 2]);
  assert.deepEqual(b.selectProbes.map((p) => p.after), [1]);
  // go back to the window the replay had passed (decision 8): the step taken after it, the later answer and the
  // later mark are undone
  b = make();
  assert.deepEqual(applyStepReply(b, { at: 8, answer: 0, note: true }), { problems: [], replay: true });
  assert.deepEqual(b.actions.setup, [steps[0]]);
  assert.deepEqual(b.actions.answers, [{ decision: 8, choice: [0] }]);
  assert.deepEqual(b.noted, [{ decision: 8 }]);
  assert.equal(b.actions.ask_optional_from, 9);
  // forms and limits
  b = make();
  assert.match(applyStepReply(b, { at: 99, answer: 0 }).problems[0], /at 应是这局里出现过的决定编号/u);
  assert.match(applyStepReply(make(), { answer: "yes" }).problems[0], /answer 应是/u);
  assert.match(applyStepReply(make(), { answer: 0, drop: [7] }).problems[0], /drop 应是检查点编号的数组（1 到 3）/u);
  b = make();
  const watched = applyStepReply(b, { answer: 0, watch: [SET, 123] }, { knownCodes: new Set([SET, SHIELD]) });
  assert.match(watched.problems[0], /卡号 123 不在这局对局里/u);
  assert.deepEqual(b.resultCards, [{ card: SET, controller: null }]);
  b = make();
  applyStepReply(b, { answer: 0, skip_optional: true });
  assert.equal(b.actions.ask_optional, undefined);
  assert.deepEqual(applyStepReply(make(), { done: true }), { problems: [], done: true });
  assert.deepEqual(applyStepReply(make(), { rebuild: true }), { problems: [], rebuild: true });
});

test("every option of a decision is shown under the id the engine gave it", () => {
  const pick = decision(5, "select_card", 1, { min: 1, max: 2, options: [
    { id: 0, cmd: "card", card: SET, name: "测试盖放怪兽", controller: 0, from: "mzone", seq: 0, position: "facedown_defense" },
    { id: 1, cmd: "card", card: SHIELD, name: "测试代替怪兽", controller: 0, from: "grave", seq: 2 }] });
  const text = decisionWords(pick, NAMES);
  assert.match(text, /P1（对方）：选卡/u);
  assert.match(text, /要求：选 1–2 张/u);
  assert.match(text, /0 = 「测试盖放怪兽」（P0 怪兽区\[0\]，里侧守备）；1 = 「测试代替怪兽」（P0 墓地）/u);
  const act = decision(6, "idle", 0, { options: [{ id: 0, cmd: "spsummon", card: WIPE, name: "测试全破怪兽", controller: 0, from: "extra", seq: 0 },
    { id: 1, cmd: "activate", card: SHIELD, name: "测试代替怪兽", controller: 0, from: "mzone", seq: 5, desc_text: "代替破坏" }, { id: 2, cmd: "to_ep" }] });
  assert.match(decisionWords(act, NAMES), /0 = 特殊召唤「测试全破怪兽」（P0 额外卡组）；1 = 发动「测试代替怪兽」（P0 怪兽区\[5\]，效果：代替破坏）；2 = 结束回合/u);
  assert.match(decisionWords(OFFER, NAMES), /P1（对方）：是否发动「测试全破怪兽」的效果\n  选项：0 = 是；1 = 否\n  也可以不发动：写 "pass"/u);
  const fight = decision(7, "battle", 1, { options: [{ id: 0, cmd: "attack", card: WIPE, name: "测试全破怪兽", controller: 1, from: "mzone", seq: 0 }, { id: 1, cmd: "to_ep" }] });
  assert.match(decisionWords(fight, NAMES), /0 = 以「测试全破怪兽」（P1 怪兽区\[0\]）攻击；1 = 结束回合/u, "the card named is the attacker");
  // the windows the replay passed after the plan's last step are listed for going back to
  const records = [{ decision: decision(1, "idle"), by: "setup", step: 0, choice: [0] }, { decision: OFFER, by: "pass", choice: "pass" },
    { decision: decision(9, "chain", 0, { passable: true }), by: "pass", choice: "pass" }];
  assert.deepEqual(skippedChances({ decisions: records }).map((d) => d.index), [8]);
  const shown = stepFeedback({ question: "测试", names: NAMES, turnsLeft: 3,
    branch: { actions: { setup: [STEP], probes: [] }, engine: { status: "replayed", failure: null, probes: [], decisions: records,
      pending: { required: true, decision: IDLE }, rendered_zh: "局面：\n过程：\n" } } });
  assert.match(shown, /程序替你做的决定（回放没有问任何人；和题目不一致就用 at 写那个决定的编号回去重选）：\n {2}没有发动的效果——[^\n]*\n {4}P1（对方）可以发动「测试全破怪兽」（P1 怪兽区\[0\]），整个过程中没有发动过。没有发动的时点：第 8 个（P1 回合·主要阶段1）/u);
  assert.match(shown, /现在等回答的是第 14 个决定（现在没有处理在进行，引擎在等下一个行动）/u);
  assert.match(shown, /这道题还可以再回答 3 次。\n\n按要求输出 JSON。$/u);
});

test("a marked decision that is not a yes/no question is reported with what the engine offered there", () => {
  const pick = decision(5, "select_card", 0, { in_resolution: true, min: 1, max: 1, options: [
    { id: 0, cmd: "card", card: SET, name: "测试盖放怪兽", controller: 0, from: "deck", seq: 0 },
    { id: 1, cmd: "card", card: SHIELD, name: "测试代替怪兽", controller: 0, from: "deck", seq: 1 }] });
  const engine = { status: "replayed", reason_code: null, failure: null, setup_consumed: 0, probes: [], log: [], state: stateOf(false),
    completion: { kind: "action_window", decision_index: 14 }, pending: { required: true, decision: IDLE },
    decisions: [{ decision: pick, by: "answer", choice: [1], log_pos: 0 }, { decision: IDLE, by: "end", choice: null, log_pos: 1 }] };
  const record = recordOf({ actions: { setup: [], probes: [] }, engine, noted: [{ decision: 5 }] });
  const text = engineReproConciseText(engineReproDigest(record));
  assert.match(text, /我方在对方主要阶段1（连锁 1 处理中）要做的是选择卡，引擎给出的选项是：测试盖放怪兽、测试代替怪兽；这次运行里选了「测试代替怪兽」/u);
});

// 2026-12-04, from answering nine stored production plans by hand as the model would.

test("the model goes on choosing actions until it says an answer was the last one", async () => {
  // no `last`: back at the action choice the model is asked again, and `done` ends it
  const asked = await run({ replies: [{ note: true, drop: [1], answer: 0, watch: [SET, SHIELD] }, { done: true }] });
  assert.deepEqual(asked.modelCalls.map((c) => c.stage), ["plan", "step", "step"]);
  assert.equal(asked.replays[1].ask_optional, true, "while the model drives, the engine stops at windows that offer something");
  assert.equal(asked.replays[1].ask_optional_from, 12);
  assert.match(asked.modelCalls[2].input, /现在等回答的是第 14 个决定（现在没有处理在进行，引擎在等下一个行动）/u);
  assert.match(asked.modelCalls[2].input, /已经做过的决定（at 用这里的编号）：\n {2}第 1 个：P1（对方）选择行动 → .*（计划第 1 步）\n {2}第 11 个：P0（我方）被询问「是否使用测试代替怪兽的效果代替破坏？」 → 是（你的回答）/u);
  assert.equal(asked.record.summary.status, "已复现");
  assert.equal(asked.branch.stepAsk, undefined, "done ends the model's own driving");
  // the turns run out while the model is still driving: where the replay stands is not a result
  const cut = await run({ replies: [{ note: true, drop: [1], answer: 0, watch: [SET, SHIELD] }],
    stepper: { enabled: true, maxTurns: 1, maxOutput: 300 } });
  assert.equal(cut.branch.stepStopped, "turn_limit");
  assert.equal(reproductionFailure(cut.branch).reason, "step_unfinished");
  assert.equal(branchOutcome(cut.branch).ok, false);
  assert.match(engineReproConciseText(engineReproDigest(cut.record)), /复现器在引擎里一步步操作，在允许的回答次数内没有走完/u);
  // the same single turn with `last`: the answer was the end, and the result stands
  const closed = await run({ replies: [{ note: true, drop: [1], answer: 0, watch: [SET, SHIELD], last: true }],
    stepper: { enabled: true, maxTurns: 1, maxOutput: 300 } });
  assert.equal(closed.branch.stepStopped, undefined);
  assert.equal(closed.record.summary.status, "已复现");
  assert.match(closed.modelCalls[1].input, /这是这道题最后一次回答。回答之后就走完了的话，写上 "last": true/u);
  assert.equal(DEFAULT_STEPPER.maxTurns, 20);
});

test("only a number goes back to that decision and stops there, so that its options are shown", async () => {
  // the replay after the rewind: nothing answered, the engine waits at decision 1 again
  const first = decision(1, "idle", 1, { options: [{ id: 0, cmd: "activate", card: WIPE, name: "测试全破怪兽", controller: 1, from: "mzone", seq: 0 },
    { id: 1, cmd: "to_ep" }] });
  const engineOf = (actions) => {
    if (actions.setup.length || (actions.answers || []).length) {
      const result = engineResult(actions.setup.length ? actions : { ...actions, setup: [STEP] });
      return result;
    }
    return { status: "replayed", reason_code: null, failure: null, setup_consumed: 0, completion: { kind: "action_window", decision_index: 1 },
      pending: { required: true, decision: first }, decisions: [{ decision: first, by: "end", choice: null, log_pos: 0 }], log: [],
      state: stateOf(false), probes: [], rendered_zh: "【引擎复现】\n局面：\n过程：\n结束时基本分：P0 8000，P1 8000" };
  };
  const { modelCalls, replays, branch, record } = await run({ engineOf, replies: [{ at: 1 }, { done: true }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "step"], "the model is shown the decision it went back to");
  assert.deepEqual(replays[1].setup, [], "the step that answered decision 1 is undone");
  assert.equal(replays[1].answers, undefined);
  assert.equal(replays[1].ask_optional, true);
  assert.equal(replays[1].ask_optional_from, 1);
  assert.match(modelCalls[2].input, /现在等回答的是第 1 个决定/u);
  assert.match(modelCalls[2].input, /选项：0 = 发动「测试全破怪兽」（P1 怪兽区\[0\]）；1 = 结束回合/u);
  assert.equal(record.steps.length, 2);
  assert.equal(branch.stepDone, true);
  // a number the replay never had is refused, and nothing is replayed
  const actions = { schema: "ocg-repro-actions/v1", setup: [STEP], probes: [] };
  const b = { actions, engine: engineResult(actions) };
  assert.match(applyStepReply(b, { at: 7 }).problems[0], /at 应是“已经做过的决定”或“程序替你做的决定”里的编号/u);
});

test("a board the model calls wrong goes to the rewrite with its reason, and is no result if nothing replaces it", async () => {
  const why = "测试盖放怪兽挡住了这个效果，换一张没有这类效果的怪兽";
  const { modelCalls, branch, record } = await run({ replies: [{ rebuild: true, why }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "repair"]);
  assert.equal(branch.stepWhy, why);
  assert.ok(modelCalls[2].input.includes(`"rebuild_reason":"${why}"`), "the reason is in the failed branch's entry");
  assert.match(modelCalls[2].input, /带 rebuild_reason 的分支：.*照它改局面（换卡、补卡、换一种发动方式），不要只改步骤。/u);
  assert.equal(record.summary.status, "未复现");
  assert.ok(!engineReproConciseText(engineReproDigest(record)).includes(why), "the model's reason is not shown as an engine result");
  // a replay that ran through, on a board the model rejected: not a result either
  const actions = { schema: "ocg-repro-actions/v1", setup: [STEP], probes: [], answers: [{ decision: 11, choice: [0] }] };
  const ran = recordOf({ actions, resultCards: [{ card: SET, controller: null }], engine: engineResult(actions), stepRebuild: true });
  assert.equal(reproductionFailure(ran.subQuestions[0].branches[0]).reason, "board_rejected");
  assert.equal(ran.summary.status, "未复现");
  assert.match(engineReproConciseText(engineReproDigest(ran)), /复现器判断是局面摆得不对，重写局面也没有成功/u);
  // a repair round without such a branch reads as it did
  const plain = buildRepairInput({ plannerInput: "x", previousPlan: {}, failures: [{ sub_question: "q1", branch: "b1" }] });
  assert.ok(!plain.includes("rebuild_reason"));
});

test("the texts of every card on the board are shown, read from the engine's card library when the question did not bring them", async () => {
  const OTHER = 9700004, VANILLA = 9700005;
  const plan = structuredClone(PLAN);
  plan.sub_questions[0].branches[0].scenario.players[1].mzone.push({ seq: 1, code: OTHER, position: "faceup_attack" },
    { seq: 2, code: VANILLA, position: "faceup_attack" });
  const lookups = [];
  const modelCalls = [];
  const engine = async (op, body) => {
    if (op === "cards") {
      lookups.push(body);
      return { cards: body.codes.map((code) => (code === VANILLA
        ? { code, exists: true, name: "测试通常怪兽", types: ["怪兽", "通常"], text: "一段风味文字。", script: null }
        : { code, exists: true, name: NAMES.get(code) || "测试另一张卡", types: ["怪兽", "效果"],
          text: "①：双方不能把场上的其他怪兽作为效果的对象。\r\n②：第二个效果。", script: "stable" })) };
    }
    if (op === "related") return { related: [{ ref: "测试字段", kind: "archetype", total: 2, cards: [{ code: OTHER, name: "测试另一张卡" }, { code: VANILLA, name: "测试通常怪兽" }] }] };
    if (op === "names") return { names: {} };
    return { result: engineResult(body.actions) };
  };
  await runEngineReproduction({ question: "能代替破坏吗",
    identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }],
      unresolved: [], groupMentions: [] },
    cardsById: new Map([["1", { effectText: "可以代替破坏。\n第二行。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]),
    cidMap: { 1: SHIELD, 2: SET, 3: WIPE }, engine,
    modelCall: async (opts) => {
      modelCalls.push(opts);
      return { status: "completed", usage: {}, outputText: opts.stage === "plan" ? JSON.stringify(plan)
        : opts.stage === "step" ? JSON.stringify(modelCalls.filter((c) => c.stage === "step").length === 1 ? { answer: 5 } : { done: true }) : "" };
    } });
  const steps = modelCalls.filter((c) => c.stage === "step");
  assert.equal(steps.length, 2);
  assert.match(steps[0].input, /- 测试另一张卡（卡号 9700004）：①：双方不能把场上的其他怪兽作为效果的对象。 ②：第二个效果。\n/u);
  assert.match(steps[0].input, /- 测试代替怪兽（卡号 9700001）：可以代替破坏。 第二行。\n/u, "one line per card");
  assert.match(steps[0].input, /- 没有效果或没有附卡文的卡：.*测试通常怪兽（9700005）/u);
  assert.ok(!steps[0].input.includes("一段风味文字"));
  const withText = lookups.filter((body) => body.with_text === true && body.codes.includes(OTHER));
  assert.equal(withText.length, 1, "one request for the question, not one per turn");
  assert.deepEqual(withText[0].codes.sort(), [OTHER, VANILLA]);
});

test("a reply can ask for the life points; a selection is shown with what the engine said it is for", () => {
  const pick = decision(35, "select_card", 0, { min: 1, max: 1, hint: { player: 0, hint_type: 3, id: 501, text: "请选择要丢弃的手卡" },
    options: [{ id: 0, card: SET, name: "测试盖放怪兽", controller: 0, from: "hand", seq: 0 }] });
  assert.equal(selectionHint(pick), "请选择要丢弃的手卡");
  assert.equal(selectionHint({ ...pick, hint: { hint_type: 8, text: "准备阶段中" } }), null, "only the selection message");
  assert.equal(selectionHint({ ...pick, kind: "idle" }), null, "a hint before an action choice is from something earlier");
  assert.match(decisionWords(pick, NAMES), /P0（我方）：选卡（引擎的提示：请选择要丢弃的手卡）/u);
  const actions = { schema: "ocg-repro-actions/v1", setup: [STEP], probes: [] };
  const engine = { ...engineResult({ ...actions, answers: [{ decision: 11, choice: [0] }] }), pending: { required: true, decision: pick },
    status: "not_reproduced", failure: { reason: "required_decision_pending", step: 1, step_spec: null, decision: pick } };
  const b = { actions, engine };
  assert.deepEqual(applyStepReply(b, { answer: 0, lp: true, note: true, last: true }).problems, []);
  assert.equal(b.resultLp, true);
  assert.match(stepFeedback({ question: "q", branch: b, cardTexts: [], names: NAMES, turnsLeft: 3 }), /基本分：会报告/u);
  const marked = recordOf({ actions: b.actions, noted: [{ decision: 35 }], engine: { ...engine,
    decisions: [...engine.decisions.filter((r) => r.by !== "end"), { decision: pick, by: "answer", choice: [0], log_pos: 3 },
      { decision: IDLE, by: "end", choice: null, log_pos: 4 }], status: "replayed", failure: null, pending: { required: true, decision: IDLE } } });
  assert.match(engineReproConciseText(engineReproDigest(marked)), /要做的是选择卡（引擎的提示：请选择要丢弃的手卡），引擎给出的选项是：测试盖放怪兽；这次运行里选了「测试盖放怪兽」/u);
});

test("a plan step that listed too few cards is continued by the answer, not dropped", () => {
  const more = decision(3, "select_unselect", 0, { min: 1, max: 1, in_activation: true,
    options: [{ id: 0, card: SET, name: "测试盖放怪兽", controller: 0, from: "mzone", seq: 0 }] });
  const listed = { player: 0, decision: "select_card", choose: { cards: [{ card: SHIELD }] } };
  const actions = { schema: "ocg-repro-actions/v1", setup: [STEP, listed], probes: [] };
  const engine = { status: "not_reproduced", reason_code: "action_mismatch", setup_consumed: 1, completion: null,
    failure: { reason: "not_found", step: 1, step_spec: listed, decision: more, detail: "the engine needs more cards than the step lists" },
    pending: { required: true, decision: more }, probes: [], log: [], rendered_zh: "局面：\n过程：\n结束时基本分",
    decisions: [{ decision: decision(1, "idle", 1), by: "setup", step: 0, choice: [0] },
      { decision: decision(2, "select_unselect", 0, { options: [{ id: 0, card: SHIELD, name: "测试代替怪兽" }] }), by: "setup", step: 1, choice: [0] }] };
  assert.equal(stepBegun(engine, 1), true);
  assert.equal(stepBegun(engine, 2), false);
  const b = { actions, engine };
  const shown = stepFeedback({ question: "q", branch: b, cardTexts: [], names: NAMES, turnsLeft: 3 });
  assert.match(shown, /原计划的这一步已经把它列出的卡选完了，但引擎还要接着选/u);
  assert.match(applyStepReply(b, { answer: 0, skip_step: true }).problems[0], /这一步已经执行了一部分，不能去掉/u);
  const applied = applyStepReply(b, { answer: 0 });
  assert.deepEqual(applied.problems, []);
  assert.deepEqual(b.actions.setup, [STEP, listed], "the step stays; the engine lets the answer continue its selection");
  assert.deepEqual(b.actions.answers, [{ decision: 3, choice: [0] }]);
  // the list of made decisions: what was chosen, by whom; a place the engine took by itself lists its options
  const place = decision(4, "select_place", 0, { options: [{ id: 0, cmd: "place", place: { player: 0, zone: "mzone", seq: 0 } },
    { id: 1, cmd: "place", place: { player: 0, zone: "mzone", seq: 1 } }] });
  const lines = madeDecisions({ decisions: [...engine.decisions, { decision: place, by: "auto", choice: [0] },
    { decision: decision(5, "chain", 1, { passable: true }), by: "pass", choice: "pass" }] }, NAMES);
  assert.equal(lines.length, 3, "passed windows are not decisions made");
  assert.match(lines[2], /第 4 个：P0（我方）选区域 → P0 的怪兽区\[0\]（引擎自动取的第一个；全部选项：0 = P0 的怪兽区\[0\]；1 = P0 的怪兽区\[1\]）/u);
});

test("the answering is on unless switched off, and bounded; the planner is told about it only while it is on", async () => {
  assert.deepEqual(stepperFromEnv({}), { ...DEFAULT_STEPPER });
  // what ends the answering in practice is the time limit of the whole reproduction (one minute); these are a backstop
  assert.deepEqual({ ...DEFAULT_STEPPER }, { enabled: true, maxTurns: 20, maxOutput: 1600, maxMs: 240000, callTimeoutMs: 45000 });
  assert.equal(DEFAULT_TIME_LIMIT_MS, 60_000);
  assert.equal(timeLimitFromEnv({}), 60_000);
  assert.equal(timeLimitFromEnv({ ENGINE_REPRO_TIME_LIMIT_MS: "90000" }), 90_000);
  for (const bad of ["5000", "999999", "x", "60000.5"]) assert.equal(timeLimitFromEnv({ ENGINE_REPRO_TIME_LIMIT_MS: bad }), 60_000, bad);
  for (const off of ["off", "0", "false", "no", "OFF", " off "]) assert.equal(stepperFromEnv({ ENGINE_REPRO_STEPS: off }).enabled, false, off);
  for (const on of ["on", "1", "", "anything"]) assert.equal(stepperFromEnv({ ENGINE_REPRO_STEPS: on }).enabled, true, on);
  assert.equal(stepperFromEnv({ ENGINE_REPRO_STEP_MAX_TURNS: "3" }).maxTurns, 3);
  assert.equal(stepperFromEnv({ ENGINE_REPRO_STEP_MAX_TURNS: "40" }).maxTurns, 40);
  for (const bad of ["0", "41", "x", "2.5", "-1"]) assert.equal(stepperFromEnv({ ENGINE_REPRO_STEP_MAX_TURNS: bad }).maxTurns, 20, bad);
  assert.equal(stepperFromEnv({ ENGINE_REPRO_STEP_MAX_MS: "30000" }).maxMs, 30000);
  for (const bad of ["100", "999999", "x"]) assert.equal(stepperFromEnv({ ENGINE_REPRO_STEP_MAX_MS: bad }).maxMs, 240000, bad);
  // the same model as the planner, no model of its own to configure
  assert.equal(plannerFromEnv({}).model, "gpt-6.1-sol");

  const on = await run({ replies: [{ done: true }] });
  assert.equal(on.modelCalls[0].instructions, plannerInstructions(true).text);
  assert.ok(on.modelCalls[0].instructions.startsWith(PLANNER_INSTRUCTIONS) && on.modelCalls[0].instructions.endsWith(PLANNER_STEP_NOTE));
  assert.match(PLANNER_STEP_NOTE, /漏掉的必答选择，引擎会停下来等你回答；猜错的步骤却可能对上别的决定/u);
  assert.match(PLANNER_STEP_NOTE, /题目需要的发动一定要写成步骤/u);
  assert.equal(on.record.promptVersion, plannerInstructions(true).version);
  assert.notEqual(plannerInstructions(true).version, PROMPT_VERSION);
  const step = on.modelCalls[1];
  assert.deepEqual([step.stage, step.model, step.reasoningEffort, step.maxOutputTokens, step.timeoutMs, step.retryTransient],
    ["step", "gpt-6.1-sol", "low", 1600, 45000, true]);
  // off: the planner's instructions are the text they were before, under the version they had
  const off = await run({ stepper: { enabled: false } });
  assert.equal(off.modelCalls[0].instructions, PLANNER_INSTRUCTIONS);
  assert.equal(off.record.promptVersion, PROMPT_VERSION);
  assert.ok(!PLANNER_INSTRUCTIONS.includes("逐个决定作答"));
  const none = await run({ stepper: { enabled: true, maxTurns: 0 } });
  assert.equal(none.modelCalls[0].instructions, PLANNER_INSTRUCTIONS, "no turns is off");
});

test("the calls of one question share a time allowance (the reproduction's own time limit aside)", async () => {
  // maxMs: the calls' time added up (each call here takes 50 s); the time limit of the reproduction is switched off
  for (const stepper of [{ enabled: true, maxTurns: 8, maxMs: 90_000 }]) {
  let t = 0;
  const replies = [{ note: true, drop: [1], answer: 0, watch: [SET, SHIELD] }, { answer: 5 }, { done: true }];
  const stages = [];
  const record = await runEngineReproduction({ question: "能代替破坏吗", clock: () => t, stepper, timeLimitMs: 0,
    identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }],
      unresolved: [], groupMentions: [] },
    cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]),
    cidMap: { 1: SHIELD, 2: SET, 3: WIPE },
    engine: async (op, body) => (op === "cards" ? { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code), types: ["怪兽", "效果"], text: "", script: "stable" })) }
      : op === "related" ? { related: [] } : op === "names" ? { names: {} } : { result: engineResult(body.actions) }),
    modelCall: async (opts) => {
      stages.push(opts.stage);
      if (opts.stage === "step") t += 50_000;
      return { status: "completed", usage: {}, outputText: opts.stage === "plan" ? JSON.stringify(PLAN) : opts.stage === "step" ? JSON.stringify(replies.shift()) : "" };
    } });
  const branch = record.subQuestions[0].branches[0];
  assert.deepEqual(stages.filter((x) => x === "step").length, 2, "the third answer would start after the allowance is used up");
  assert.equal(record.timings.stepMs, 100_000);
  assert.equal(branch.stepStopped, "time_limit");
  assert.equal(record.summary.status, "未复现", "the model was still driving");
  assert.match(engineReproConciseText(engineReproDigest(record)), /复现器在引擎里一步步操作，在限定的时间内没有走完/u);
  }
});

test("a rewrite that changes the board may restate the plan's assumptions", async () => {
  const plan = { ...PLAN, assumptions: ["场上已有旧卡"] };
  const rewritten = { assumptions: ["场上换成了新卡"], sub_questions: [{ id: "q1", branches: [{ id: "b1", scenario: board(),
    actions: { setup: [STEP], probes: [] }, result_cards: [{ card: SET, controller: 0 }] }] }] };
  const { record, modelCalls } = await run({ plan, fix: JSON.stringify(rewritten),
    replies: [{ rebuild: true, why: "换一张卡" }, { note: true, answer: 0, last: true }] });
  assert.deepEqual(modelCalls.map((c) => c.stage), ["plan", "step", "repair", "step"]);
  assert.match(modelCalls[2].input, /都还成立就不写/u);
  assert.equal(record.summary.status, "已复现");
  assert.deepEqual(record.plan.assumptions, ["场上换成了新卡"]);
  const text = engineReproConciseText(engineReproDigest(record));
  assert.match(text, /假设：场上换成了新卡/u);
  assert.ok(!text.includes("场上已有旧卡"));
  // a rewrite that says nothing about them keeps them; one that is not adopted changes nothing
  const kept = await run({ plan, fix: JSON.stringify({ sub_questions: rewritten.sub_questions }),
    replies: [{ rebuild: true, why: "换一张卡" }, { note: true, answer: 0, last: true }] });
  assert.deepEqual(kept.record.plan.assumptions, ["场上已有旧卡"]);
  const unused = await run({ plan, fix: JSON.stringify({ assumptions: ["x"], sub_questions: [] }), replies: [{ rebuild: true, why: "换一张卡" }] });
  assert.deepEqual(unused.record.plan.assumptions, ["场上已有旧卡"]);
});

test("the decision that waits can be marked without an answer; a refused answer is not sent again", async () => {
  // {"note": true, "done": true}: the question itself is the result, nothing after it is reported
  const marked = await run({ replies: [{ note: true, drop: [1], done: true }] });
  assert.deepEqual(marked.modelCalls.map((c) => c.stage), ["plan", "step"]);
  assert.equal(marked.replays.length, 2, "one replay without the dropped check point, no answer: the engine stops where it did");
  assert.deepEqual(marked.replays[1].probes, []);
  assert.equal(marked.replays[1].answers, undefined);
  assert.deepEqual(marked.branch.noted, [{ decision: 11 }]);
  // nothing dropped: no replay at all
  const kept = await run({ plan: { ...PLAN, sub_questions: [{ ...PLAN.sub_questions[0], branches: [{ ...PLAN.sub_questions[0].branches[0],
    actions: { setup: [STEP], probes: [] } }] }] }, replies: [{ note: true, done: true }] });
  assert.equal(kept.replays.length, 1);
  assert.equal(kept.record.summary.status, "已复现");
  assert.equal(marked.record.summary.status, "已复现");
  assert.match(engineReproConciseText(engineReproDigest(marked.record)), /被询问「是否使用测试代替怪兽的效果代替破坏？」；这次运行停在这里，没有作答/u);
  assert.match(STEP_INSTRUCTIONS, /只记下现在停着的决定、不回答它：\{"note": true, "done": true\}/u);
  // "是" and "否" in the list of made decisions follow the option that was chosen
  const no = madeDecisions({ decisions: [{ decision: QUESTION, by: "answer", choice: [1] }] }, NAMES);
  assert.match(no[0], /→ 否（你的回答）/u);
  // the engine refused an answer (bad_answer): the next turn says so, and the answer is dropped whatever the reply is
  const actions = { schema: "ocg-repro-actions/v1", setup: [STEP, { player: 0, decision: "yesno", choose: { answer: true } }], probes: [],
    answers: [{ decision: 11, choice: [0] }] };
  const refused = { ...engineResult({ setup: [STEP], probes: [] }), failure: { reason: "bad_answer", step: 1, step_spec: null, decision: QUESTION,
    detail: "the answer falls inside a card list a setup step is still choosing" } };
  const b = { actions, engine: refused };
  assert.match(stepFeedback({ question: "q", branch: b, cardTexts: [], names: NAMES, turnsLeft: 3 }),
    /引擎没有接受上一次对这个决定的回答（the answer falls inside a card list a setup step is still choosing），请照下面的选项重新回答。/u);
  assert.deepEqual(applyStepReply(b, { skip_rest: true }).problems, []);
  assert.deepEqual(b.actions.answers, []);
  // at a window nobody has to answer, "no more optional windows" passes this one too
  const window = { actions: { schema: "ocg-repro-actions/v1", setup: [STEP], probes: [], ask_optional: true, ask_optional_from: 5 },
    engine: { status: "replayed", failure: null, setup_consumed: 1, probes: [], pending: { required: false, decision: OFFER },
      decisions: [{ decision: decision(1, "idle", 1), by: "setup", step: 0, choice: [0] }, { decision: OFFER, by: "end", choice: null }] }, stepAsk: true };
  assert.deepEqual(applyStepReply(window, { skip_optional: true }), { problems: [], replay: true });
  assert.deepEqual(window.actions.answers, [{ decision: 8, choice: "pass" }]);
  assert.equal(window.actions.ask_optional, undefined);
  // giving up the rest of the plan with "last" ends the model's driving and the stops at optional windows
  const rest = { actions: { schema: "ocg-repro-actions/v1", setup: [STEP, STEP], probes: [], ask_optional: true, ask_optional_from: 3 },
    engine: { ...engineResult({ setup: [STEP], probes: [] }) }, stepAsk: true };
  assert.deepEqual(applyStepReply(rest, { skip_rest: true, last: true }), { problems: [], replay: true });
  assert.equal(rest.stepAsk, undefined);
  assert.equal(rest.actions.ask_optional, undefined);
});

test("the production session answers single decisions unless ENGINE_REPRO_STEPS=off, and records how many it asked", async () => {
  const runSession = async (env) => {
    const data = new Map(), waiting = [], calls = [];
    const command = async (_env, _fetch, [op, key, value]) => {
      if (op === "SET") { data.set(key, value); return "OK"; }
      return op === "GET" ? data.get(key) ?? null : 1;
    };
    const session = createEngineReproSession({ env, requestStartedAt: 0, auditIdPromise: Promise.resolve("a1"), now: () => 0,
      waitUntil: (p) => waiting.push(p), cidMap: { 1: SHIELD, 2: SET, 3: WIPE }, command,
      engine: async (op, body) => (op === "cards" ? { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code), types: ["怪兽", "效果"], text: "", script: "stable" })) }
        : op === "related" ? { related: [] } : op === "names" ? { names: {} } : op === "setnames" ? { setnames: {} } : { result: engineResult(body.actions) }),
      limits: { admit: async () => {}, reserve: async () => ({}), settle: async () => {} },
      modelCall: async (opts) => {
        calls.push(opts);
        return { status: "completed", usage: {}, costUsd: 0, ms: 0, outputText: opts.stage === "plan" ? JSON.stringify(PLAN)
          : opts.stage === "step" ? JSON.stringify({ note: true, drop: [1], answer: 0, last: true }) : "{}" };
      },
      saveAudit: async (id, patch) => { data.set(`audit:${id}`, patch); } });
    session.onCardTextsReady({ question: "对方全破时，能用测试代替怪兽给盖放的怪兽代替破坏吗",
      cardResolution: { resolvedCards: [["1", "测试代替怪兽"], ["2", "测试盖放怪兽"], ["3", "测试全破怪兽"]]
        .map(([id, input]) => ({ id, input, resolutionSource: "model_canonical_exact" })) },
      cards: [{ id: "1", name: "测试代替怪兽", effectText: "可以代替破坏。" }, { id: "2", name: "测试盖放怪兽", effectText: "" },
        { id: "3", name: "测试全破怪兽", effectText: "全部破坏。" }] });
    await session.promise;
    await Promise.all(waiting);
    return { calls, audit: data.get("audit:a1")?.engineRepro, record: session.state.record };
  };
  const on = await runSession({ ENGINE_REPRO_ENABLED: "true" });
  assert.deepEqual(on.calls.map((c) => c.stage).filter((stage) => stage !== "conclusion"), ["plan", "step"]);
  assert.equal(on.calls[0].instructions, plannerInstructions(true).text);
  assert.equal(on.audit.status, "已复现");
  assert.equal(on.audit.plannerCalls, 1);
  assert.equal(on.audit.stepCalls, 1);
  assert.equal(typeof on.audit.timings.stepMs, "number");
  const off = await runSession({ ENGINE_REPRO_ENABLED: "true", ENGINE_REPRO_STEPS: "off" });
  assert.deepEqual(off.calls.map((c) => c.stage).filter((stage) => stage !== "conclusion"), ["plan", "repair"], "as before: one blind rewrite");
  assert.equal(off.calls[0].instructions, PLANNER_INSTRUCTIONS);
  assert.equal(off.audit.stepCalls, 0);
  // what reaches the stored audit entry: the count when there was one, numbers only
  assert.equal(safeQueryAuditEngineRepro(on.audit).engineRepro.stepCalls, 1);
  assert.equal(safeQueryAuditEngineRepro(on.audit).engineRepro.timings.stepMs, 0);
  assert.ok(!Object.hasOwn(safeQueryAuditEngineRepro(off.audit).engineRepro, "stepCalls"));
  assert.ok(!Object.hasOwn(safeQueryAuditEngineRepro({ ...on.audit, stepCalls: "3" }).engineRepro, "stepCalls"));
});

// 2026-12-04 (later): what had been written down as known shortcomings.

// A replay that ran through its plan and, after the last step, passed a window in which a player could have activated.
const chanceEngine = (actions) => {
  const answers = new Map((actions.answers || []).map((a) => [a.decision, a.choice]));
  const setup = { decision: decision(1, "idle", 1), by: "setup", step: 0, choice: [0], log_pos: 0 };
  const taken = answers.has(8);
  return { status: "replayed", reason_code: null, failure: null, setup_consumed: 1, completion: { kind: "action_window", decision_index: 14 },
    pending: { required: true, decision: IDLE }, log: [], state: stateOf(taken), probes: [],
    decisions: [setup, taken ? { decision: OFFER, by: "answer", choice: answers.get(8), log_pos: 1 } : { decision: OFFER, by: "pass", choice: "pass", log_pos: 1 },
      { decision: IDLE, by: "end", choice: null, log_pos: 2 }],
    rendered_zh: "【引擎复现】\n局面：\n过程：\n  ▶ 步骤1：P1 行动选择 → 通常召唤\n结束时基本分：P0 8000，P1 8000" };
};
const planOf = (branch, more = {}) => ({ ...PLAN, ...more, sub_questions: [{ ...PLAN.sub_questions[0],
  branches: [{ ...PLAN.sub_questions[0].branches[0], actions: { setup: [STEP], probes: [] }, result_cards: [{ card: SET, controller: 0 }], ...branch }] }] });

test("every activation the replay let pass is put before the model, which can go back to any moment it was possible", async () => {
  const left = await run({ engineOf: chanceEngine, plan: planOf({}), replies: [{ done: true }] });
  assert.deepEqual(left.modelCalls.map((c) => c.stage), ["plan", "step"], "one question, no rewrite");
  assert.match(left.modelCalls[1].input, /程序替你做的决定[^\n]*\n {2}没有发动的效果——[^\n]*\n {4}P1（对方）可以发动「测试全破怪兽」（P1 怪兽区\[0\]），整个过程中没有发动过。没有发动的时点：第 8 个（P1 回合·主要阶段1）/u);
  assert.match(STEP_INSTRUCTIONS, /“程序替你做的决定”是回放没有问任何人就定下来的：没有发动的效果（列出了它每一个可以发动的时点），和取了第一个可用格子的位置。.*题目需要其中一个效果在某个时点发动，用 at 写那个时点的编号去发动它/su);
  assert.deepEqual(left.record.steps[0].confirm, { look: true, skipped: true });
  assert.equal(left.replays.length, 1);
  assert.equal(left.record.summary.status, "已复现");
  assert.match(engineReproConciseText(engineReproDigest(left.record)), /我方场上的「测试盖放怪兽」：里侧守备表示/u);
  // the question needed that activation: the model goes back to it, and the result is the one with it
  const used = await run({ engineOf: chanceEngine, plan: planOf({}), replies: [{ at: 8, answer: 0, last: true }] });
  assert.deepEqual(used.replays[1].answers, [{ decision: 8, choice: [0] }]);
  assert.equal(used.record.summary.status, "已复现");
  assert.equal(used.record.steps.length, 1, "asked once");
  // nothing was passed: the model looks at the result all the same, and no such list is shown
  const clean = await run({ engineOf: (actions) => ({ ...chanceEngine(actions), decisions: chanceEngine(actions).decisions.filter((r) => r.by !== "pass") }),
    plan: planOf({}) });
  assert.deepEqual(clean.modelCalls.map((c) => c.stage), ["plan", "step"]);
  assert.deepEqual(clean.record.steps[0].confirm, { look: true });
  assert.ok(!clean.modelCalls[1].input.includes("程序替你做的决定"));
  // an engine without the step interface is never asked
  const old = await run({ plan: planOf({}), engineOf: (actions) => { const { pending, ...rest } = chanceEngine(actions); return rest; } });
  assert.deepEqual(old.modelCalls.map((c) => c.stage), ["plan"]);
  // a branch's own run waits for the model until it has been shown, and not after
  const ranThrough = { actions: { setup: [], probes: [] }, engine: chanceEngine({ setup: [], probes: [] }) };
  assert.equal(wantsTurn({ ...ranThrough, stepConfirm: { look: true } }), true);
  assert.equal(wantsTurn({ ...ranThrough, stepConfirm: { look: true, asked: true } }), false);
  // the passed window is the one a check point of the plan was looking at ("can it be activated here?"): the
  // plan knew of it, so it is not noted as skipped; the model looks at the run as at any other
  const probe = { after: 1, player: 1, decision_kind: "chain", target: { card: WIPE } };
  const watchedEngine = (actions) => ({ ...chanceEngine(actions), probes: actions.probes.map((x, i) => ({ ...x, index: i, result: "present",
    ambiguous: false, windows: [{ decision: 8, kind: "effect_yn", contains_target: true }] })) });
  const watched = await run({ engineOf: watchedEngine, plan: planOf({ actions: { setup: [STEP], probes: [probe] }, result_cards: [] }) });
  assert.deepEqual(watched.modelCalls.map((c) => c.stage), ["plan", "step"]);
  assert.deepEqual(watched.record.steps[0].confirm, { look: true });
  assert.match(watched.modelCalls[1].input, /没有发动的时点：第 8 个（P1 回合·主要阶段1；检查点 1 看的就是这里）/u,
    "the model is told that the plan meant to leave this window");
  assert.equal(watched.record.summary.status, "已复现");
  assert.deepEqual(unwatchedChances(watchedEngine({ setup: [STEP], probes: [probe] })), []);
  assert.equal(unwatchedChances(chanceEngine({ setup: [STEP], probes: [] })).length, 1);
});

test("a card with effects that went into the duel without the planner having seen its text is put before the model with its text", async () => {
  const OTHER = 9700004;
  const plan = planOf({});
  plan.sub_questions[0].branches[0].scenario = structuredClone(plan.sub_questions[0].branches[0].scenario);
  plan.sub_questions[0].branches[0].scenario.players[1].mzone.push({ seq: 1, code: "测试另一张卡", position: "faceup_attack" });
  const quiet = (actions) => ({ ...chanceEngine(actions), decisions: chanceEngine(actions).decisions.filter((r) => r.by !== "pass") });
  const drive = async ({ replies = [], related = [], fix = "", change = null, engineOf = quiet }) => {
    const calls = [];
    const pending = [...replies];
    const written = structuredClone(plan);
    if (change) change(written.sub_questions[0].branches[0]);
    const record = await runEngineReproduction({ question: "能代替破坏吗",
      identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }],
        unresolved: [], groupMentions: [] },
      cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]),
      cidMap: { 1: SHIELD, 2: SET, 3: WIPE },
      engine: async (op, body) => {
        if (op === "cards") return { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code) || "测试另一张卡", types: ["怪兽", "效果"],
          text: code === OTHER ? "①：双方不能把场上的其他怪兽作为效果的对象。" : "", script: "stable" })) };
        if (op === "related") return { related };
        if (op === "names") return { names: Object.fromEntries(body.names.map((name) => [name, name === "测试另一张卡" ? [OTHER] : []])) };
        return { result: engineOf(body.actions) };
      },
      modelCall: async (opts) => {
        calls.push(opts);
        return { status: "completed", usage: {}, outputText: opts.stage === "plan" ? JSON.stringify(written) : opts.stage === "repair" ? fix
          : JSON.stringify(pending.shift() ?? { done: true }) };
      } });
    return { calls, record, branch: record.subQuestions[0].branches[0] };
  };
  // named by the plan itself: its text reached the model only now
  const named = await drive({ replies: [{ done: true }] });
  assert.deepEqual(named.calls.map((c) => c.stage), ["plan", "step"]);
  assert.match(named.calls[1].input, /- 测试另一张卡（卡号 9700004）：①：双方不能把场上的其他怪兽作为效果的对象。/u);
  assert.match(named.calls[1].input, /写计划时没有给你看过卡文的卡：测试另一张卡（卡文在上面“涉及的卡”里）。对照卡文确认：.*不是这样就写 rebuild 和 why。/u);
  assert.deepEqual(named.record.steps[0].confirm, { look: true, unseen: [OTHER] });
  assert.equal(named.record.summary.status, "已复现", "the model saw the text and let the result stand");
  // the model finds the card in the way: the rewrite gets its reason
  const rejected = await drive({ replies: [{ rebuild: true, why: "测试另一张卡让效果不能取对象，换一张" }] });
  assert.deepEqual(rejected.calls.map((c) => c.stage), ["plan", "step", "repair"]);
  assert.match(rejected.calls[2].input, /"rebuild_reason":"测试另一张卡让效果不能取对象，换一张"/u);
  assert.equal(rejected.record.summary.status, "未复现");
  // Only a bystander is noted in the record (`unseen`). The same card in the hand, or one a step of the plan uses,
  // is pointed out with its text in the same way: every branch is shown to the model.
  const inHand = await drive({ change: (b) => { b.scenario.players[1].mzone.pop(); b.scenario.players[1].hand = ["测试另一张卡"]; } });
  assert.deepEqual(inHand.calls.map((c) => c.stage), ["plan", "step"]);
  assert.deepEqual(inHand.branch.stepUnseen, [OTHER]);
  assert.deepEqual(inHand.record.steps[0].confirm, { look: true });
  assert.match(inHand.calls[1].input, /写计划时没有给你看过卡文的卡：测试另一张卡/u);
  const usedByStep = await drive({ change: (b) => { b.actions.setup.push({ player: 1, decision: "select_card", choose: { cards: [{ card: "测试另一张卡", from: "mzone" }] } }); } });
  assert.deepEqual(usedByStep.calls.map((c) => c.stage), ["plan", "step"]);
  assert.deepEqual(usedByStep.record.steps[0].confirm, { look: true });
  // the same in a prompt the branch gets because a question was left unanswered
  const asked = await drive({ engineOf: engineResult, replies: [{ note: true, answer: 0, last: true }],
    change: (b) => { b.scenario.players[1].mzone.pop(); b.scenario.players[1].hand = ["测试另一张卡"]; } });
  assert.deepEqual(asked.calls.map((c) => c.stage), ["plan", "step"]);
  assert.match(asked.calls[1].input, /写计划时没有给你看过卡文的卡：测试另一张卡/u);
  assert.deepEqual(asked.record.steps[0].confirm, { look: true }, "the first showing of the branch; the card is in the hand, not a bystander");
  assert.ok(!asked.calls[1].input.includes("这一次是请你看结果"), "a replay that stopped at an unanswered question is not introduced as finished");
  assert.deepEqual(faceUpFieldCodes({ players: [{ mzone: [{ seq: 0, code: 1, position: "faceup_attack" }, { seq: 1, code: 2, position: "facedown_defense" }],
    szone: [{ seq: 0, code: 3, position: "facedown" }, { seq: 1, code: 4, position: "faceup" }], fzone: { code: 5, position: "faceup" }, pzone: [{ code: 6 }, null],
    hand: [7], grave: [8] }, { fzone: { code: 9, position: "facedown" } }] }), [1, 4, 5, 6]);
  // the same card taken from the related cards, whose texts the planner was sent: nothing to confirm
  const listed = structuredClone(plan);
  listed.sub_questions[0].branches[0].scenario.players[1].mzone[1].code = OTHER;
  const seen = await (async () => {
    const calls = [];
    const record = await runEngineReproduction({ question: "能代替破坏吗",
      identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }],
        unresolved: [], groupMentions: [] },
      cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]),
      cidMap: { 1: SHIELD, 2: SET, 3: WIPE },
      engine: async (op, body) => {
        if (op === "cards") return { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code) || "测试另一张卡", types: ["怪兽", "效果"],
          text: code === OTHER ? "①：这张卡没有妨碍别人的效果。" : "", script: "stable" })) };
        if (op === "related") return { related: [{ ref: "测试字段", kind: "archetype", total: 1, cards: [{ code: OTHER, name: "测试另一张卡", types: "怪兽/效果" }] }] };
        if (op === "names") return { names: {} };
        return { result: { ...chanceEngine(body.actions), decisions: chanceEngine(body.actions).decisions.filter((r) => r.by !== "pass") } };
      },
      modelCall: async (opts) => { calls.push(opts); return { status: "completed", usage: {}, outputText: opts.stage === "plan" ? JSON.stringify(listed) : "{\"done\":true}" }; } });
    return { calls, record };
  })();
  assert.deepEqual(seen.calls.map((c) => c.stage), ["plan", "step"]);
  assert.ok(!seen.calls[1].input.includes("写计划时没有给你看过卡文的卡"), "its text went to the planner: nothing to point out");
  assert.match(seen.calls[0].input, /"code":9700004,"name":"测试另一张卡","types":"怪兽\/效果","text":"①：这张卡没有妨碍别人的效果。"/u);
  assert.deepEqual(seen.record.plannerContext[0].relatedTextCodes, [OTHER]);
});

test("the related cards go to the planner with their texts while an allowance lasts; over the target the texts go before the cards", () => {
  const text = (n) => "效".repeat(n);
  const base = { question: "q", cards: [{ code: 1, engineName: "题目卡", engine: {}, effectText: "卡文", mentionedAs: [] }], toolCards: [], mechanismCards: [] };
  const relatedCards = [
    { ref: "大字段", kind: "archetype", total: 2, cards: [{ code: 11, name: "大一" }, { code: 12, name: "大二" }] },
    { ref: "点名的卡", kind: "card", cards: [{ code: 21, name: "点名卡" }] },
    { ref: "小字段", kind: "archetype", total: 2, cards: [{ code: 31, name: "小一" }, { code: 32, name: "通常怪兽" }] }];
  const relatedTexts = new Map([[11, text(1500)], [12, text(1500)], [21, text(300)], [31, text(900)]]);
  assert.equal(RELATED_TEXT_TOKENS, 4000);
  const all = preparePlannerContext({ ...base, relatedCards, relatedTexts });
  assert.deepEqual(all.context.relatedTextCodes.sort(), [21, 31], "the named card and the short list fit; the long list (3000) does not");
  assert.match(all.input, /"ref":"大字段".*"no_text":true/u);
  assert.match(all.input, new RegExp(`"code":21,"name":"点名卡","text":"${text(300)}"`, "u"));
  assert.ok(all.input.includes("\"code\":32,\"name\":\"通常怪兽\"}"), "a card without text is listed as it was");
  assert.equal(all.context.trimmed, false, "leaving texts out is not trimming");
  const roomy = preparePlannerContext({ ...base, relatedCards, relatedTexts, relatedTextTokens: 10000 });
  assert.deepEqual(roomy.context.relatedTextCodes.sort(), [11, 12, 21, 31]);
  // over the input target: the largest group's texts first, the cards stay
  const tight = preparePlannerContext({ ...base, relatedCards, relatedTexts, relatedTextTokens: 10000, maxInput: roomy.context.inputTokensEstimate - 100 });
  assert.deepEqual(tight.context.relatedTextCodes.sort(), [21, 31]);
  assert.equal(tight.context.trimmed, false);
  assert.ok(tight.input.includes("\"name\":\"大一\""), "the cards are still listed");
  // no texts at all (the library request failed): as before
  const none = preparePlannerContext({ ...base, relatedCards });
  assert.equal(none.context.relatedTextCodes, undefined);
  assert.ok(!none.input.includes("no_text"));
  assert.match(PLANNER_INSTRUCTIONS, /“相关卡”里每张卡的卡文在 text 里.*一组卡太多时这一组不附卡文，标 no_text.*先读卡文，选一张自身效果不会妨碍题目这次处理的/u);
});

test("a change of approach can take back an assumption of the plan and state the new one", async () => {
  const plan = { ...PLAN, assumptions: ["用测试全破怪兽召唤成功时的效果", "对方为回合玩家"] };
  const { record, modelCalls, branch } = await run({ plan,
    replies: [{ note: true, drop: [1], answer: 0, last: true, unassume: [1], assume: "改为从手卡发动测试全破怪兽" }] });
  assert.match(modelCalls[1].input, /计划写的假设（会显示给读者）：1\. 用测试全破怪兽召唤成功时的效果；2\. 对方为回合玩家/u);
  assert.deepEqual(record.plan.assumptions, ["对方为回合玩家"]);
  assert.equal(branch.assumption, "改为从手卡发动测试全破怪兽");
  assert.deepEqual([record.steps[0].unassumed, record.steps[0].assumed], [["用测试全破怪兽召唤成功时的效果"], "改为从手卡发动测试全破怪兽"]);
  const section = engineReproConciseText(engineReproDigest(record));
  assert.match(section, /假设：对方为回合玩家；改为从手卡发动测试全破怪兽。/u);
  assert.ok(!section.includes("召唤成功时的效果"));
  // a number that is not in the list changes nothing and is said back
  const actions = { schema: "ocg-repro-actions/v1", setup: [STEP], probes: [] };
  const b = { actions, engine: engineResult(actions) };
  const bad = applyStepReply(b, { answer: 0, unassume: [3] }, { assumptions: ["一", "二"] });
  assert.match(bad.problems[0], /unassume 应是“计划写的假设”的编号数组（1 到 2）/u);
  assert.equal(bad.unassumed, undefined);
  assert.equal(applyStepReply({ actions, engine: engineResult(actions) }, { answer: 0, assume: "  新的做法  " }).assumed, "新的做法");
});

// 2026-12-04 evening: the model that controls the engine is shown everything the replay settled by itself, and
// what the engine makes of every change it asks for.

test("the choices the replay made without asking are all listed: each effect it let pass with every moment, each zone it took", () => {
  const TRAP = 9700006;
  const names = new Map([...NAMES, [TRAP, "测试陷阱"]]);
  const trap = (id = 0) => ({ id, card: TRAP, name: "测试陷阱", controller: 0, from: "szone", seq: 2, cmd: "chain", index: 0, desc: 0, desc_text: null, forced: false });
  const window = (index, extra = {}) => decision(index, "chain", 0, { passable: true, options: [trap()], ...extra });
  const place = decision(6, "select_place", 1, { card: { card: WIPE, name: "测试全破怪兽" }, options: [
    { id: 0, cmd: "place", place: { player: 1, zone: "mzone", seq: 0 } }, { id: 1, cmd: "place", place: { player: 1, zone: "mzone", seq: 1 } }] });
  const records = [
    { decision: window(1, { phase: "draw", timing: { id: 20, text: "抽卡阶段中", at: null } }), by: "pass", choice: "pass" },
    { decision: window(2, { phase: "standby", timing: { id: 21, text: "准备阶段中", at: null } }), by: "pass", choice: "pass" },
    { decision: decision(3, "chain", 1, { passable: true }), by: "pass", choice: "pass" },                       // nothing offered: not a choice
    { decision: decision(4, "idle", 1, { options: [{ id: 0, cmd: "summon", card: WIPE, name: "测试全破怪兽", controller: 1, from: "hand", seq: 0 }] }), by: "setup", step: 0, choice: [0] },
    { decision: place, by: "auto", choice: [0], note: "计划没有写放在哪个区域，取引擎给出的第一个可用区域" },
    { decision: OFFER, by: "pass", choice: "pass" },                                                              // a yes/no offer the replay declined
    { decision: window(9, { phase: "battle_step", timing: { id: null, text: "攻击宣言时", at: "attack_declaration" }, chain_links: 1 }), by: "setup", step: 1, choice: [0] },
    { decision: IDLE, by: "end", choice: null }];
  const groups = passedChances({ decisions: records });
  assert.deepEqual(groups.map((g) => [g.option.card, g.windows.map((d) => d.index), g.taken]), [[WIPE, [8], []], [TRAP, [1, 2], [9]]],
    "the effect never activated comes first; the one a later step activated says where");
  assert.deepEqual(skippedChances({ decisions: records }), [], "none of them after the plan's last step: the earlier rule saw nothing here");
  const shown = stepFeedback({ question: "测试", names, turnsLeft: 5,
    branch: { actions: { setup: [STEP, STEP], probes: [] }, stepConfirm: { look: true },
      engine: { status: "replayed", failure: null, probes: [], decisions: records, pending: { required: true, decision: IDLE },
        state: stateOf(false), rendered_zh: "局面：\n过程：\n" } } });
  assert.match(shown, /已经做过的决定（at 用这里的编号）：\n {2}第 4 个：[^\n]*（计划第 1 步）\n {2}第 9 个：[^\n]*（计划第 2 步）\n\n程序替你做的决定/u,
    "the zone the replay took is not among the decisions made by a step");
  assert.match(shown, /位置——计划没有写放在哪一格，取了第一个可用的：\n {4}第 6 个：P1（对方）「测试全破怪兽」选区域 → P1 的怪兽区\[0\]（引擎自动取的第一个；全部选项：0 = P1 的怪兽区\[0\]；1 = P1 的怪兽区\[1\]）/u);
  assert.match(shown, /没有发动的效果——下面每个时点都可以发动，回放一律没有发动：\n {4}P1（对方）可以发动「测试全破怪兽」（P1 怪兽区\[0\]），整个过程中没有发动过。没有发动的时点：第 8 个（P1 回合·主要阶段1）\n {4}P0（我方）可以发动「测试陷阱」（P0 魔法与陷阱区\[2\]），后来在第 9 个决定发动了。没有发动的时点：第 1 个（P1 回合·抽卡阶段中）、第 2 个（P1 回合·准备阶段中）/u);
  // going back to a moment the replay passed: the answer is bound to that decision, what came after is undone
  const b = { scenario: board(), actions: { schema: "ocg-repro-actions/v1", setup: [STEP, STEP], probes: [] },
    engine: { status: "replayed", failure: null, setup_consumed: 2, probes: [], decisions: records, pending: { required: true, decision: IDLE } } };
  assert.deepEqual(applyStepReply(b, { at: 2, answer: 0 }), { problems: [], replay: true });
  assert.deepEqual(b.actions.answers, [{ decision: 2, choice: [0] }]);
  assert.deepEqual(b.actions.setup, [], "the plan steps taken after that moment are undone");
  // and to the zone the replay took
  const z = { scenario: board(), actions: { schema: "ocg-repro-actions/v1", setup: [STEP, STEP], probes: [] },
    engine: { status: "replayed", failure: null, setup_consumed: 2, probes: [], decisions: records, pending: { required: true, decision: IDLE } } };
  assert.deepEqual(applyStepReply(z, { at: 6, answer: 1 }), { problems: [], replay: true });
  assert.deepEqual(z.actions.answers, [{ decision: 6, choice: [1] }]);
  assert.deepEqual(z.actions.setup, [STEP], "the step before the placement stays");
});

test("the board is shown as the engine reports it now", () => {
  const state = { turn: 2, turn_player: 0, phase: "battle_step", players: {
    0: { lp: 6500, mzone: [{ card: SHIELD, name: "测试代替怪兽", seq: 5, position: "faceup_attack", attack: 2500, defense: 2000, disabled: true,
      counters: [{ type: 1, count: 2, name: "魔力指示物" }], overlay: [{ card: SET, name: "测试盖放怪兽" }] }, null],
    szone: [{ card: WIPE, name: "测试全破怪兽", seq: 5, position: "faceup", attack: null }, { card: SET, name: "测试盖放怪兽", seq: 1, position: "facedown" }],
    hand: [{ card: SET, name: "测试盖放怪兽", seq: 0, position: "facedown" }], grave: [], removed: [{ card: WIPE, name: "测试全破怪兽", position: "facedown" }],
    extra: [], deck: [{ card: SET }, { card: SET }] },
    1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [{ card: WIPE, name_now: "改过的名字", name: "测试全破怪兽", position: "faceup" }], removed: [], extra: [], deck: [] } } };
  const text = boardText({ state }, NAMES);
  assert.equal(text, [
    "  第 2 回合，P0 的回合，战斗步骤",
    "  P0（我方）：LP 6500；额外怪兽区[5]：「测试代替怪兽」（表侧攻击，攻 2500 / 守 2000，效果被无效，魔力指示物×2，超量素材：测试盖放怪兽）；"
      + "场地区：「测试全破怪兽」（表侧）；魔陷区[1]：「测试盖放怪兽」（里侧）；手卡：「测试盖放怪兽」；除外：「测试全破怪兽」（里侧）；卡组：2 张",
    "  P1（对方）：LP 8000；墓地：「改过的名字」（原卡名「测试全破怪兽」）"].join("\n"));
  assert.equal(boardText({}, NAMES), "", "an engine that reports no state: nothing is shown");
});

test("dropping plan steps without calling it the last answer keeps the model looking at what the engine makes of the rest", () => {
  const listed = { player: 0, decision: "yesno", choose: { answer: true } };
  const make = () => ({ actions: { schema: "ocg-repro-actions/v1", setup: [STEP, listed, STEP], probes: [] },
    engine: { ...engineResult({ setup: [STEP], probes: [] }), failure: { reason: "not_found", step: 1, step_spec: listed, decision: QUESTION, detail: null } } });
  let b = make();
  assert.deepEqual(applyStepReply(b, { skip_step: true }), { problems: [], replay: true });
  assert.equal(b.stepAsk, true, "it is shown the run again");
  assert.equal(b.actions.ask_optional, undefined, "the steps that are left still drive");
  b = make();
  assert.deepEqual(applyStepReply(b, { skip_rest: true }), { problems: [], replay: true });
  assert.deepEqual([b.stepAsk, b.actions.ask_optional, b.actions.ask_optional_from], [true, true, 11], "from where the replay stood, the model chooses");
  b = make();
  applyStepReply(b, { skip_rest: true, last: true });
  assert.deepEqual([b.stepAsk, b.actions.ask_optional], [undefined, undefined]);
});

test("a run in which the duel ended is shown to the model too, although no decision is left to answer", async () => {
  const over = (actions) => ({ ...engineResult({ ...actions, answers: [{ decision: 11, choice: [0] }] }), pending: null, ended: true,
    probes: actions.probes.map((p) => ({ ...probeResult(p, "absent"), interval: { end: "chain_end", completed: true } })) });
  const seen = await run({ engineOf: over, replies: [{ done: true }] });
  assert.deepEqual(seen.modelCalls.map((c) => c.stage), ["plan", "step"]);
  assert.match(seen.modelCalls[1].input, /计划的步骤已经跑完，对局在过程中结束了。这一次是请你看结果/u);
  assert.match(seen.modelCalls[1].input, /对局已经结束（胜负见上面的过程），没有等回答的决定。/u);
  assert.deepEqual([seen.record.steps[0].decision, seen.record.steps[0].kind], [null, "duel_over"]);
  assert.deepEqual([seen.branch.stepSeen, seen.branch.stepDone], [true, true]);
  // an answer has nothing to go to; going back to a decision of the run does
  const b = { scenario: board(), actions: { schema: "ocg-repro-actions/v1", setup: [STEP], probes: [] }, engine: over({ setup: [STEP], probes: [] }) };
  assert.match(applyStepReply(b, { answer: 0 }).problems[0], /对局已经结束，没有等回答的决定：要改前面的选择，用 at 写那个决定的编号/u);
  assert.deepEqual(applyStepReply(b, { at: 11, answer: 1 }), { problems: [], replay: true });
  assert.deepEqual(b.actions.answers, [{ decision: 11, choice: [1] }]);
  // shown once; an engine that does not report the waiting decision at all is never asked
  const ended = { actions: { setup: [], probes: [] }, engine: { status: "replayed", failure: null, probes: [], pending: null, decisions: [] } };
  assert.equal(wantsTurn({ ...ended, stepConfirm: { look: true } }), true);
  assert.equal(wantsTurn({ ...ended, stepConfirm: { look: true, asked: true } }), false);
  assert.equal(wantsTurn({ ...ended, stepConfirm: { look: true, asked: true }, stepAsk: true }), true, "the model's own answer ended the duel: it sees that");
  assert.equal(wantsTurn({ actions: { setup: [], probes: [] }, engine: { status: "replayed", failure: null, probes: [] }, stepConfirm: { look: true } }), false);
});

// 2026-12-04 (night). The owner: "时间限制1分钟，不然我要做这个干嘛，比找证据模拟跑一遍都慢". The whole reproduction is
// scheduled back from one minute: what cannot be back in time is not started, and the section says what was not done.

const SETTLED = (actions) => ({ ...engineResult({ ...actions, answers: [{ decision: 11, choice: [0] }] }),
  probes: actions.probes.map((p) => ({ ...probeResult(p, "absent"), interval: { end: "chain_end", completed: true } })) });
// One reproduction on a clock the calls move: `durations` says how long each kind of call takes (ms). Calls that
// are started at the same moment run side by side (each ends at its own start + duration), as on a real clock.
async function timed({ durations = {}, replies = [], engineOf = SETTLED, plan = PLAN, fix = "", timeLimitMs, conclusion = null,
  failPlan = null, hang = null, stepper = null } = {}) {
  let t = 1000;                                      // the reproduction starts one second into the request
  const calls = [];
  const pending = [...replies];
  const run = runEngineReproduction({ question: "对方全破时，能用测试代替怪兽给盖放的怪兽代替破坏吗", clock: () => t, conclusion,
    ...(timeLimitMs === undefined ? {} : { timeLimitMs }), ...(stepper ? { stepper } : {}),
    identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }],
      unresolved: [], groupMentions: [] },
    cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]),
    cidMap: { 1: SHIELD, 2: SET, 3: WIPE },
    engine: async (op, body) => {
      if (op === "cards") return { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code) || `卡${code}`, types: ["怪兽", "效果"], text: "测试卡文", script: "stable" })) };
      if (op === "related") return { related: [] };
      if (op === "names") return { names: {} };
      if (hang === "engine") return new Promise(() => {});
      t += durations.engine ?? 0;
      return { result: engineOf(body.actions) };
    },
    modelCall: async (opts) => {
      const started = t;
      calls.push({ stage: opts.stage, timeoutMs: opts.timeoutMs, at: t - 1000 });
      if (opts.stage === "plan" && failPlan) throw failPlan;
      await new Promise((resolve) => setImmediate(resolve));          // let the calls of the same moment start
      t = Math.max(t, started + (durations[opts.stage] ?? 0));
      const text = opts.stage === "plan" ? JSON.stringify(plan) : opts.stage === "repair" ? fix
        : opts.stage === "step" ? JSON.stringify(pending.shift() ?? { done: true }) : "{}";
      return { status: "completed", outputText: text, usage: { input_tokens: 10, output_tokens: 5 }, costUsd: 0.001 };
    } });
  const record = await run;
  return { record, calls, branch: record.subQuestions?.[0]?.branches?.[0], section: engineReproConciseText(engineReproDigest(record)),
    elapsed: record.timings.finishedAtMs - record.timings.startedAtMs };
}
const CLOSING = { enabled: true, model: "closing-model", effort: "low", maxOutput: 100, timeoutMs: 20_000 };

test("within the time limit: the plan, its replay, then the model's look and the closing sentence side by side", async () => {
  const usual = await timed({ durations: { plan: 20_000, engine: 1500, step: 6000, conclusion: 5000 }, conclusion: CLOSING });
  // the sentence is started with the look (both need only the replay); the look changed nothing, so it is the one used
  assert.deepEqual(usual.calls.map((c) => [c.stage, c.at]), [["plan", 0], ["conclusion", 21_500], ["step", 21_500]]);
  assert.equal(usual.elapsed, 27_500, "20 + 1.5 + the longer of the two (6), not 20 + 1.5 + 6 + 5");
  assert.equal(usual.record.conclusionEarly, true);
  assert.equal(usual.record.timeLimit, undefined, "nothing was cut");
  // a planning call leaves three seconds for its replay; the others get their own timeout, or what is left
  assert.deepEqual(usual.calls.map((c) => c.timeoutMs), [57_000, 20_000, 38_500]);
  // late in the minute the timeouts are what is left
  const late = await timed({ durations: { plan: 44_000, engine: 1500, step: 6000, conclusion: 5000 }, conclusion: CLOSING });
  assert.deepEqual(late.calls.map((c) => [c.stage, c.timeoutMs]), [["plan", 57_000], ["conclusion", 14_200], ["step", 14_500]]);
  assert.equal(late.elapsed, 51_500);
  // a look that changed what is reported (here: a card to watch) changes the sentence's input: it is written again
  const changed = await timed({ durations: { plan: 20_000, engine: 1500, step: 6000, conclusion: 5000 }, conclusion: CLOSING,
    replies: [{ answer: 0, last: true, watch: [SET] }] });
  assert.deepEqual(changed.calls.map((c) => [c.stage, c.at]), [["plan", 0], ["conclusion", 21_500], ["step", 21_500], ["conclusion", 29_000]]);
  assert.equal(changed.record.conclusionEarly, undefined);
  assert.equal(changed.record.modelUsage.filter((u) => u.stage === "conclusion").length, 2, "the dropped call's cost is on the record too");
  // without the step loop nothing overlaps: the sentence is written at the end, as before
  const plain = await timed({ durations: { plan: 20_000, engine: 1500, conclusion: 5000 }, conclusion: CLOSING, stepper: { enabled: false } });
  assert.deepEqual(plain.calls.map((c) => [c.stage, c.at]), [["plan", 0], ["conclusion", 21_500]]);
  assert.equal(plain.record.conclusionEarly, undefined);
  // the default is one minute; 0 switches it off (a call then keeps its own timeout)
  const free = await timed({ durations: { plan: 200_000, step: 6000 }, timeLimitMs: 0 });
  assert.deepEqual(free.calls.map((c) => [c.stage, c.timeoutMs]), [["plan", undefined], ["step", 45_000]]);
});

test("a look that could not be back before the limit is not started; the run stands and the section says nobody looked", async () => {
  const { calls, record, branch, section, elapsed } = await timed({ durations: { plan: 52_000, engine: 2500, step: 6000, conclusion: 5000 }, conclusion: CLOSING });
  // 54.5 s gone: 5.5 s are left, less than a look takes; the sentence (written from the plan's own run) still fits
  assert.deepEqual(calls.map((c) => c.stage), ["plan", "conclusion"]);
  assert.equal(elapsed, 59_500);
  assert.equal(branch.stepStopped, "time_limit");
  assert.equal(branch.stepSeen, undefined);
  assert.equal(record.summary.status, "已复现");
  assert.deepEqual(record.timeLimit, { ms: 60_000, cut: ["look"] });
  assert.match(section, /这次回放的结果没有经过模型复核/u);
  assert.ok(elapsed <= 60_000);
});

test("while the model is answering, the time runs out: where the replay stands is not a result, and the section says why", async () => {
  // the plan leaves an unanswered question; each answer takes 9 s
  const { calls, record, branch, section, elapsed } = await timed({ engineOf: engineResult,
    durations: { plan: 30_000, engine: 1000, step: 9000 }, replies: [{ answer: 5 }, { note: true, drop: [1], answer: 0 }, { done: true }] });
  // 31 s, 40 s, 50 s (the second answer and its replay): 10 s left, the prompt says how many answers still fit
  assert.deepEqual(calls.map((c) => [c.stage, c.at]), [["plan", 0], ["step", 31_000], ["step", 40_000], ["step", 50_000]]);
  assert.equal(branch.stepDone, true, "the third reply came back at 59 s");
  assert.ok(elapsed <= 60_000);
  // one second less for each call: the third could not be back, and the model was still driving
  const cutOff = await timed({ engineOf: engineResult, durations: { plan: 35_000, engine: 1000, step: 9000 },
    replies: [{ answer: 5 }, { note: true, drop: [1], answer: 0 }, { done: true }] });
  assert.deepEqual(cutOff.calls.map((c) => c.stage), ["plan", "step", "step"]);
  assert.equal(cutOff.branch.stepStopped, "time_limit");
  assert.equal(cutOff.record.summary.status, "未复现");
  // (an unfinished branch would have gone to the rewrite next: there was no time for that either)
  assert.deepEqual(cutOff.record.timeLimit, { ms: 60_000, cut: ["answers", "rewrite"] });
  assert.match(cutOff.section, /复现器在引擎里一步步操作，在限定的时间内没有走完/u);
  assert.match(cutOff.section, /注意：这次复现有 60 秒的时间限制，没有来得及把引擎后面问的决定答完、重写计划再试一次。/u);
  assert.ok(record.steps.length === 3 && cutOff.elapsed <= 60_000);
});

test("the model is told how many answers still fit in the time, and that the next one is the last", async () => {
  const { calls, record } = await timed({ engineOf: engineResult, durations: { plan: 36_000, engine: 1000, step: 7000 },
    replies: [{ answer: 5 }, { note: true, drop: [1], answer: 0, last: true }] });
  assert.deepEqual(calls.map((c) => c.stage), ["plan", "step", "step"]);
  const inputs = [];
  await timed({ engineOf: engineResult, durations: { plan: 36_000, engine: 1000, step: 7000 }, replies: [{ answer: 5 }, { note: true, drop: [1], answer: 0, last: true }],
    plan: PLAN }).then(() => null);
  // read what the two prompts said from a run that keeps them
  let t = 1000;
  await runEngineReproduction({ question: "能代替破坏吗", clock: () => t,
    identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }], unresolved: [], groupMentions: [] },
    cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]), cidMap: { 1: SHIELD, 2: SET, 3: WIPE },
    engine: async (op, body) => (op === "cards" ? { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code), types: ["怪兽", "效果"], text: "", script: "stable" })) }
      : op === "related" ? { related: [] } : op === "names" ? { names: {} } : (t += 1000, { result: engineResult(body.actions) })),
    modelCall: async (opts) => {
      if (opts.stage === "step") inputs.push(opts.input);
      t += opts.stage === "plan" ? 36_000 : 7000;
      return { status: "completed", usage: {}, outputText: opts.stage === "plan" ? JSON.stringify(PLAN)
        : JSON.stringify(inputs.length === 1 ? { answer: 5 } : { note: true, drop: [1], answer: 0, last: true }) };
    } });
  assert.match(inputs[0], /这道题还可以再回答 3 次。\n/u, "23 s left: three calls of six seconds");
  assert.match(inputs[1], /这道题还可以再回答 2 次。\n/u);
  assert.equal(record.summary.status, "已复现");
  // with 8 s left, one call fits: the prompt says this is the last answer
  const last = [];
  let u = 1000;
  await runEngineReproduction({ question: "能代替破坏吗", clock: () => u,
    identity: { resolved: [{ cid: "1", mentionedAs: ["测试代替怪兽"] }, { cid: "2", mentionedAs: ["测试盖放怪兽"] }, { cid: "3", mentionedAs: ["测试全破怪兽"] }], unresolved: [], groupMentions: [] },
    cardsById: new Map([["1", { effectText: "可以代替破坏。" }], ["2", { effectText: "" }], ["3", { effectText: "全部破坏。" }]]), cidMap: { 1: SHIELD, 2: SET, 3: WIPE },
    engine: async (op, body) => (op === "cards" ? { cards: body.codes.map((code) => ({ code, exists: true, name: NAMES.get(code), types: ["怪兽", "效果"], text: "", script: "stable" })) }
      : op === "related" ? { related: [] } : op === "names" ? { names: {} } : (u += 1000, { result: engineResult(body.actions) })),
    modelCall: async (opts) => {
      if (opts.stage === "step") last.push(opts.input);
      u += opts.stage === "plan" ? 51_000 : 5000;
      return { status: "completed", usage: {}, outputText: opts.stage === "plan" ? JSON.stringify(PLAN) : JSON.stringify({ note: true, drop: [1], answer: 0, last: true }) };
    } });
  assert.match(last[0], /这是这道题最后一次回答。回答之后就走完了的话，写上 "last": true/u);
});

test("a rewrite that could not be back before the limit is not started, and the section says so", async () => {
  // the plan's run leaves the question unanswered and the model calls the board wrong at 44 s: a rewrite takes 10–21 s
  const { calls, record, section, elapsed } = await timed({ engineOf: engineResult, durations: { plan: 36_000, engine: 1000, step: 7000 },
    replies: [{ rebuild: true, why: "换一张卡" }], fix: "{}" });
  assert.deepEqual(calls.map((c) => c.stage), ["plan", "step"]);
  assert.equal(record.repairSkipped, "time_limit");
  assert.equal(record.repairCalled, undefined);
  assert.equal(record.summary.status, "未复现");
  assert.deepEqual(record.timeLimit, { ms: 60_000, cut: ["rewrite"] });
  assert.match(section, /注意：这次复现有 60 秒的时间限制，没有来得及重写计划再试一次。/u);
  assert.ok(elapsed <= 60_000);
  // with the time for it, the rewrite is made as before, with what is left as its timeout
  const made = await timed({ engineOf: engineResult, durations: { plan: 20_000, engine: 1000, step: 7000, repair: 15_000 },
    replies: [{ rebuild: true, why: "换一张卡" }], fix: "{}" });
  assert.deepEqual(made.calls.map((c) => [c.stage, c.timeoutMs]), [["plan", 57_000], ["step", 39_000], ["repair", 29_000]]);
});

test("the closing sentence is left out when there is no time for it; nothing is waited for past the limit", async () => {
  const { calls, record, section, elapsed } = await timed({ durations: { plan: 47_000, engine: 1500, step: 8500, conclusion: 3000 }, conclusion: CLOSING,
    replies: [{ answer: 0, last: true, watch: [SET] }] });
  // the look changed what is reported, so the sentence written beside it no longer fits; the answer's replay ended
  // at 58.5 s, and 1.5 s are not enough for another one
  assert.deepEqual(calls.map((c) => c.stage), ["plan", "conclusion", "step"]);
  assert.deepEqual(record.conclusion, { status: "skipped", reason: "time_limit" });
  assert.deepEqual(record.timeLimit, { ms: 60_000, cut: ["closing_sentence"] });
  assert.equal(record.summary.status, "已复现");
  assert.match(section, /注意：这次复现有 60 秒的时间限制，没有来得及写出结论句。/u);
  assert.equal(elapsed, 58_500);
  // a planning call that ran into the limit ends the reproduction with that as its reason
  const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  await assert.rejects(timed({ failPlan: timeout }), (error) => error.code === "engine_repro_time_limit" && error.cause === timeout
    && error.engineReproRecord?.plannerCalled === true);
  // without a limit the same failure is passed on as it is
  await assert.rejects(timed({ failPlan: timeout, timeLimitMs: 0 }), (error) => error === timeout);
  // an engine that does not answer: the wait ends at the limit (80 ms here), not when the engine's own timeout would
  const started = Date.now();
  await assert.rejects(timed({ hang: "engine", timeLimitMs: 80 }), (error) => error.code === "engine_repro_time_limit");
  assert.ok(Date.now() - started < 2000);
});
