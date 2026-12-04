import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuestion, branchOutcome, renderQuestion, reproductionFailure } from "../backend/engineRepro/aggregate.mjs";
import { engineReproConciseText, engineReproDigest, engineReproShownStatus } from "../backend/engineRepro/concise.mjs";
import { CONCLUSION_INSTRUCTIONS } from "../backend/engineRepro/conclusion.mjs";
import { compactFailure } from "../backend/engineRepro/reproduce.mjs";
import { evaluateSelectProbes, normalizeSelectProbes } from "../backend/engineRepro/selectProbes.mjs";

// 2026-12-04: a production section read 未复现 although the engine had put the very question the player asked about
// ("is the replacement effect offered") to the player. Three things stood in the way, none of them about the cards:
//   - a check point that waits for the end of its chain could not end the replay at its own question (ocg-sim-core),
//     and this side asked for the end of the chain as well;
//   - this side refused a stop at a question sent in the other of the two yes/no forms;
//   - a list of cards the engine asks for in several prompts (the Tuner, then the other Synchro materials) was
//     refused at the first prompt (ocg-sim-core), and a selection check point read the first prompt only.
// Synthetic cards only; no real card or question is special-cased anywhere.
const SHIELD = 9600001, SET = 9600002, TUNER = 9600003, OTHER = 9600004, EXTRA = 9600005;
const cards = [[SHIELD, "测试代替怪兽"], [SET, "测试盖放怪兽"], [TUNER, "测试调整"], [OTHER, "测试素材"], [EXTRA, "测试候选"]]
  .map(([code, engineName], i) => ({ code, cid: String(i + 1), engineName, mentionedAs: [engineName] }));
const decision = (index, kind, player = 0, extra = {}) => ({ index, kind, player, phase: "main1", turn: 1, turn_player: 1,
  timing: null, chain_links: 0, in_activation: false, in_resolution: false, after_chain_end: false, options: [], ...extra });
const board = () => ({ schema: "ocg-repro-scenario/v1", seed: 2026, first_player: 1,
  players: [{ lp: 8000, draw_count: 0, deck: [] }, { lp: 8000, draw_count: 0, deck: [] }] });
const QUESTION = { desc: 96, desc_text: "是否使用[%ls]的效果代替破坏？", card: { card: SHIELD, name: "测试代替怪兽", controller: 0, from: "mzone", seq: 5 } };
const YES_NO = [{ id: 0, cmd: "yes", answer: true }, { id: 1, cmd: "no", answer: false }];
const state = () => ({ players: {
  0: { lp: 8000, mzone: [{ card: SHIELD, name: "测试代替怪兽", seq: 5, position: "faceup_attack" },
    { card: SET, name: "测试盖放怪兽", seq: 0, position: "facedown_defense" }], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] },
  1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] } } });

// The engine's answer for a replay that ended at the question a check point asks about (ocg-sim-core 2026-12-04:
// status replayed, completion probe_window), the chain around it unresolved.
function stoppedAtQuestion({ written = "effect_yn", until = true } = {}) {
  const asked = decision(11, "effect_yn", 0, { in_resolution: true, options: YES_NO, ...QUESTION });
  const window = { decision: 11, kind: "effect_yn", phase: "main1", timing: null, options: YES_NO, contains_target: true,
    chain_links: 0, in_activation: false, in_resolution: true, after_chain_end: false, ...QUESTION };
  const probe = { index: 0, after: 1, player: 0, decision_kind: written, target: { card: SHIELD }, result: "present",
    windows: [window], ambiguous: false, ...(until ? { until: "chain_end", interval: { end: "chain_end", completed: false } } : {}) };
  return { status: "replayed", reason_code: null, failure: null, setup_consumed: 1, probes: [probe], log: [], state: state(),
    completion: { kind: "probe_window", decision_index: 11, probe_indices: [0] },
    decisions: [{ decision: asked, by: "end", choice: null, log_pos: 0 }], rendered_zh: "" };
}
function recordOf(engine, branch = {}) {
  const record = { cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", quoted_span: "能代替破坏吗", unrepresentable: null,
      branches: [{ id: "b1", assumption: null, scenario: board(), actions: { setup: [{}] }, engine, ...branch }] }] };
  record.summary = aggregateQuestion(record);
  record.rendered = renderQuestion(record, record.summary);
  return record;
}
const sectionOf = (record) => engineReproConciseText(engineReproDigest(record));

test("the replay may end at the question a check point asks about: 已复现, the question quoted as the engine asked it", () => {
  for (const written of ["effect_yn", "yesno"]) {
    for (const until of [true, false]) {
      const record = recordOf(stoppedAtQuestion({ written, until }));
      const b = record.subQuestions[0].branches[0];
      assert.equal(reproductionFailure(b), null, `${written}, until=${until}`);
      assert.equal(branchOutcome(b).ok, true);
      assert.equal(record.summary.status, "已复现");
      const text = sectionOf(record);
      assert.match(text.split("\n")[0], /已复现$/u);
      assert.match(text, /我方在对方主要阶段1（连锁 1 处理中）被询问「是否使用测试代替怪兽的效果代替破坏？」$/mu);
      assert.doesNotMatch(text, /尚未处理完|没能复现的部分|处理停在了半路/u);
    }
  }
});

test("a replay that stopped at a question reports no card state as the result of the processing", () => {
  // the plan also asked for the state of two cards, and did not answer the question: the destruction the
  // question belongs to has not happened yet, so the cards as they lie are not "after" anything
  const record = recordOf(stoppedAtQuestion(), { resultCards: [{ card: SHIELD, controller: 0 }, { card: SET, controller: 0 }] });
  const digest = engineReproDigest(record);
  const items = digest.observations;
  assert.deepEqual(items.map((o) => o.kind), ["probe", "state"]);
  assert.equal(items[1].undecided, true);
  assert.equal(items[1].empty, true);
  assert.equal(items[1].body,
    "回放停在对方主要阶段1（连锁 1 处理中）引擎等我方作答的地方，之后的处理没有进行，所以没有取「测试代替怪兽」、「测试盖放怪兽」处理后的状态");
  const text = engineReproConciseText(digest);
  assert.equal(engineReproShownStatus(digest), "部分复现", "the check point has its result; what the plan also pointed at has none");
  assert.match(text, /被询问「是否使用测试代替怪兽的效果代替破坏？」/u);
  assert.doesNotMatch(text, /里侧守备表示|表侧攻击表示|效果没有被无效/u, "no state of a card in the middle of the processing");
  // life points asked for: the same
  const lp = engineReproDigest(recordOf(stoppedAtQuestion(), { resultLp: true })).observations;
  assert.deepEqual(lp.map((o) => [o.kind, Boolean(o.undecided)]), [["probe", false], ["lp", true]]);
  assert.match(lp[1].body, /之后的处理没有进行，所以没有取处理后的基本分$/u);
});

test("a replay that ran to an action choice reports the result cards as before", () => {
  const done = stoppedAtQuestion();
  done.probes[0].interval.completed = true;
  done.completion = { kind: "action_window", decision_index: 14 };
  done.decisions = [{ decision: decision(14, "idle", 1), by: "end", choice: null, log_pos: 0 }];
  const after = state();
  after.players[0].mzone = [after.players[0].mzone[1]];
  after.players[0].removed = [{ card: SHIELD, name: "测试代替怪兽", seq: 0, position: "faceup_attack" }];
  done.state = after;
  const record = recordOf(done, { resultCards: [{ card: SHIELD, controller: 0 }, { card: SET, controller: 0 }] });
  const text = sectionOf(record);
  assert.match(text.split("\n")[0], /已复现$/u);
  assert.match(text, /到对方主要阶段1时，我方的「测试代替怪兽」被除外/u);
  assert.match(text, /到对方主要阶段1时，我方场上的「测试盖放怪兽」：里侧守备表示/u);
});

test("the repair round is given the number of a pending yes/no question", () => {
  const asked = decision(11, "effect_yn", 0, { in_resolution: true, options: YES_NO, ...QUESTION });
  const failure = compactFailure({ id: "q1" }, { id: "b1", actions: { setup: [{}] }, engine: { status: "not_reproduced",
    reason_code: "action_mismatch", failure: { reason: "required_decision_pending", step: 1, step_spec: null, decision: asked },
    probes: [], setup_consumed: 1, rendered_zh: `过程：\n${"  一行回放\n".repeat(40)}` } });
  assert.equal(failure.failure.reason, "required_decision_pending");
  assert.equal(failure.decision.desc_text, "是否使用[%ls]的效果代替破坏？");
  assert.equal(failure.decision.card.card, SHIELD);
  assert.equal(failure.decision.desc, 96);
});

test("a selection check point reads every prompt one step answered: the Tuner prompt and the prompt for the rest", () => {
  const pick = (id, card, name, seq) => ({ id, cmd: "card", card, name, controller: 0, from: "mzone", seq });
  const tunerPrompt = decision(2, "select_card", 0, { min: 1, max: 1, options: [pick(0, TUNER, "测试调整", 0)] });
  const restPrompt = decision(3, "select_sum", 0, { min: 1, max: 7, options: [pick(0, OTHER, "测试素材", 1), pick(1, EXTRA, "测试候选", 2)] });
  const engine = { status: "replayed", failure: null, probes: [], log: [], decisions: [
    { by: "setup", step: 0, log_pos: 0, decision: decision(1, "idle") },
    { by: "setup", step: 1, log_pos: 0, decision: tunerPrompt, note: "选卡分几次询问 1/2" },
    { by: "setup", step: 1, log_pos: 0, decision: restPrompt, note: "选卡分几次询问 2/2" },
    { by: "end", log_pos: 0, decision: decision(4, "idle") }] };
  const scenario = { ...board(), players: [{ lp: 8000, draw_count: 0, deck: [], mzone: [
    { seq: 0, code: TUNER, position: "faceup_attack" }, { seq: 1, code: OTHER, position: "faceup_attack" },
    { seq: 2, code: EXTRA, position: "faceup_attack" }] }, { lp: 8000, draw_count: 0, deck: [] }] };
  const selectProbes = normalizeSelectProbes([{ after: 1, player: 0, candidates: [
    { card: TUNER, from: "mzone", side: "meets" }, { card: EXTRA, from: "mzone", side: "fails" }] }]);
  const [result] = evaluateSelectProbes({ selectProbes, engine, scenario });
  assert.equal(result.status, "observed");
  assert.equal(result.decision.index, 2, "the moment is the first prompt");
  assert.deepEqual(result.selectable.map((card) => card.card), [TUNER, OTHER, EXTRA]);
  // until 2026-12-04 only the first prompt was read, and a material offered at the second read "not selectable"
  assert.deepEqual(result.candidates.map((item) => [item.card, item.result]), [[TUNER, "selectable"], [EXTRA, "selectable"]]);
});

test("the conclusion call is told what a question put to the player means", () => {
  assert.match(CONCLUSION_INSTRUCTIONS, /“被询问「…」”就是引擎在那时让那位玩家选要不要那样做/u);
  assert.match(CONCLUSION_INSTRUCTIONS, /“没有被问到…询问”就是引擎没有给这个选择/u);
});
