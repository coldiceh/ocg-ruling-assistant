import test from "node:test";
import assert from "node:assert/strict";
import { aggregateQuestion } from "../backend/engineRepro/aggregate.mjs";
import { engineReproConciseText, engineReproDigest, engineReproShownStatus } from "../backend/engineRepro/concise.mjs";
import { buildConclusionInput, writeConclusion } from "../backend/engineRepro/conclusion.mjs";
import { validMeasure } from "../backend/engineRepro/resultMeasure.mjs";
import { applyStepReply } from "../backend/engineRepro/stepLoop.mjs";
import { runEngineReproduction } from "../backend/engineRepro/reproduce.mjs";

const A = 9055011, B = 9055012, DESC = A * 16;
const self = { player: 1, location: "mzone", seq: 2 };
const activation = { type: "chaining", player: 1, link: 1, card: A, name: "测试甲", desc: DESC,
  desc_text: "等级改变", activated_from: self };
const target = { type: "become_target", cards: [self] };
const chained = { type: "chained", link: 1 };
const solved = { type: "chain_solved", link: 1 };
const end = { type: "chain_end" };
const full = [activation, target, chained, { type: "chain_solving", link: 1 }, solved, end];
const after = { card: A, player: 1, desc: DESC, target: "self" };
const metric = { stat: "level", after };
const monster = { card: A, seq: 2, level: 3, type: 0x21, position: "faceup_attack" };
const run = ({ log = full, measure = metric, cards = [monster], extra = {}, stop = {}, recordExtra = {}, logPos } = {}) => {
  const engine = { status: "replayed", log, probes: [],
    decisions: [{ by: "end", log_pos: logPos ?? log.length, decision: { kind: "idle", index: 7, player: 1, turn_player: 1, phase: "main1", ...stop } }],
    state: { players: { 0: { mzone: [], lp: 8000 }, 1: { mzone: cards, lp: 8000 } } } };
  const branch = { id: "b1", observe: "查看效果结算后的等级", resultCards: [{ card: A, controller: 1, ...(measure && { measure }) }],
    actions: { setup: [], probes: [] }, scenario: { players: [{}, {}] }, engine, ...extra };
  const record = { cards: [{ code: A, engineName: "测试甲", engine: { effect_descs: [{ desc: DESC, text: "等级改变" }] } },
    { code: B, engineName: "测试乙" }], plan: { applicability: "applicable" }, subQuestions: [{ id: "q1", branches: [branch] }], ...recordExtra };
  record.summary = aggregateQuestion(record);
  const digest = engineReproDigest(record);
  return { digest, branch, text: engineReproConciseText(digest), status: engineReproShownStatus(digest) };
};

test("the selected stat, actual effect, exact target and resolved link give one answer without a closing model", async () => {
  const { digest, text, status } = run({ extra: { stepConfirm: {} } });
  assert.equal(status, "已复现");
  assert.match(text, /「等级改变」效果，以自身为对象，这条连锁已结算。此时它的等级为 3 星/u);
  assert.equal((text.match(/3 星/gu) || []).length, 1);
  assert.match(text, /没有经过模型复核/u);
  assert.doesNotMatch(text, /查看效果结算后|①|②|未得出结果/u);
  let calls = 0;
  const closing = await writeConclusion({ digest, modelCall: () => { calls++; } });
  assert.equal(calls, 0);
  assert.equal(closing.reason, "direct_measure");
});

const negatives = {
  "state only": [], "open chain": full.slice(0, -1), "missing resolution": [activation, target, chained, end],
  "another effect": [{ ...activation, desc: DESC + 1 }, ...full.slice(1)],
  "another player": [{ ...activation, player: 0 }, ...full.slice(1)],
  "target not recorded": full.filter((e) => e !== target),
  "target in other slot": [activation, { ...target, cards: [{ ...self, seq: 1 }] }, ...full.slice(2)],
  "target on other side": [activation, { ...target, cards: [{ ...self, player: 0 }] }, ...full.slice(2)],
  "target in other zone": [activation, { ...target, cards: [{ ...self, location: "szone" }] }, ...full.slice(2)],
  "only targeted in resolution": [activation, chained, { type: "chain_solving", link: 1 }, target, solved, end],
  "only later link targeted": [activation, chained, { ...activation, link: 2, card: B }, target, { ...solved, link: 2 }, solved, end],
  "only later link resolved": [activation, target, chained, { ...activation, link: 2, card: B }, { ...solved, link: 2 }, end],
  "number reused by another chain": [activation, target, chained, end, { ...activation, card: B }, solved, end],
  "card replaced in slot": [activation, target, chained, { type: "move", card: A, from: self }, { type: "move", card: A, to: self }, solved, end],
  "later state change": [...full, { type: "move", card: B, from: { ...self, seq: 3 } }],
};
for (const [why, log] of Object.entries(negatives)) test(`a final value cannot certify resolution: ${why}`, () => {
  const { text, status } = run({ log });
  assert.equal(status, "仅确认卡片状态");
  assert.match(text, /等级为 3 星。未确认/u);
  assert.doesNotMatch(text, /这条连锁已结算|查看效果结算后/u);
});

test("negated activation and negated effect, unknown descriptor and stale state never certify an applied effect", () => {
  for (const type of ["chain_disabled", "chain_negated"]) {
    const { text, status } = run({ log: [...full.slice(0, -2), { type, link: 1 }, solved, end] });
    assert.equal(status, "仅确认卡片状态");
    assert.match(text, /3 星。.*被无效/u);
  }
  assert.equal(run({ measure: { stat: "level", after: { ...after, desc: null } } }).status, "仅确认卡片状态");
  assert.equal(run({ logPos: full.length - 1 }).status, "仅确认卡片状态");
});

test("a plain stat needs no activation; zero is a value, a missing or inapplicable stat is not", () => {
  assert.match(run({ log: [], measure: { stat: "attack" }, cards: [{ ...monster, attack: 0 }] }).text, /攻击力为 0/u);
  assert.equal(run({ log: [], measure: { stat: "level" } }).status, "已复现");
  for (const missing of [null, undefined]) {
    const { status, text } = run({ cards: [{ ...monster, level: missing }] });
    assert.equal(status, "未得出结果");
    assert.match(text, /没有读到「测试甲」在场上的等级/u);
  }
  assert.equal(run({ measure: { stat: "rank" } }).status, "未得出结果");
  assert.equal(run({ stop: { kind: "chain", in_resolution: true, passable: true } }).status, "未得出结果");
});

test("same-name copies use the targeted slot; an unidentified copy never supplies an arbitrary value", () => {
  const cards = [{ ...monster, seq: 1, level: 4 }, monster];
  assert.match(run({ cards }).text, /以自身为对象，这条连锁已结算。.*等级为 3 星/u);
  const ambiguous = run({ log: [], cards, measure: { stat: "level" } });
  assert.equal(ambiguous.status, "未得出结果");
  assert.match(ambiguous.text, /场上有多张/u);
  assert.doesNotMatch(ambiguous.text, /[34] 星/u);
});

test("another card may target the measured monster; the readout does not attribute that activation to the monster", () => {
  const desc = B * 16;
  const log = [{ ...activation, card: B, desc, desc_text: "改变数值", activated_from: { ...self, seq: 3 } }, ...full.slice(1)];
  const { status, text } = run({ log, measure: { stat: "level", after: { card: B, desc, player: 1, target: "result" } } });
  assert.equal(status, "已复现");
  assert.match(text, /「测试乙」发动了「改变数值」效果，以「测试甲」为对象/u);
});

test("existing result-card plans send witnessed self-targeting to both reader and writer; purpose stays separate", () => {
  const { digest, text } = run({ measure: null });
  assert.match(text, /以自身为对象，这条连锁已结算。.*3 星/u);
  const input = buildConclusionInput({ question: "q", digest }).split("## 引擎观察值")[1].split("\n\n")[0];
  assert.match(input, /以自身为对象，这条连锁已结算/u);
  assert.doesNotMatch(text, /查看效果结算后的等级——/u);
  assert.doesNotMatch(input, /查看效果结算后的等级/u);
  const snapshot = run({ measure: null, log: [], extra: { stepConfirm: {} } });
  assert.equal(snapshot.status, "仅确认卡片状态");
  assert.match(snapshot.text, /引擎记录到的：[\s\S]*3 星/u);
  assert.doesNotMatch(snapshot.text, /查看效果结算后的等级|这条连锁已结算/u);
});

test("a stale conclusion cannot override a measured result, and an independent LP question stays separate", () => {
  const recordExtra = { conclusion: { status: "done", perQuestion: [{ index: 0, verdict: "not_observable", sentence: "未取得等级", used: [] }] } };
  assert.doesNotMatch(run({ recordExtra }).text, /未取得等级/u);
  const observed = { conclusion: { status: "done", perQuestion: [{ index: 0, verdict: "observed", sentence: "效果处理后是 4 星", used: [] }] } };
  assert.doesNotMatch(run({ log: [], recordExtra: observed }).text, /4 星/u);
  const { digest } = run({ extra: { resultLp: true } });
  assert.ok(!digest.directMeasure);
  assert.ok(digest.observations.some((o) => o.kind === "lp"));
});

test("plan validation and a step that watches the same card retain the requested effect and controller", () => {
  const allowed = new Set([A]);
  assert.equal(validMeasure(metric, allowed), true);
  assert.equal(validMeasure({ stat: "level", after: { ...after, desc: null } }, allowed), true);
  for (const bad of [{ stat: "lp" }, { stat: "level", after: { ...after, card: B } },
    { stat: "level", after: { ...after, desc: B * 16 } }, { stat: "level", after: { ...after, player: 2 } }]) {
    assert.equal(validMeasure(bad, allowed), false);
  }
  const { branch } = run();
  const before = structuredClone(branch.resultCards);
  applyStepReply(branch, { watch: [A], done: true }, { knownCodes: allowed });
  assert.deepEqual(branch.resultCards, before);
});

test("after a failed attempt the repaired board is checked against the same measurement, without a closing call", async () => {
  const makePlan = (result_cards) => ({ applicability: "applicable", assumptions: [], sub_questions: [
    { id: "q1", branches: [{ id: "b1", scenario: { players: [{}, { mzone: [{ code: A, seq: 2, position: "faceup_attack" }] }] },
      actions: { setup: [], probes: [] }, ...(result_cards && { result_cards }) }] }] });
  for (const replacement of [undefined, [{ card: A }]]) {
    const plans = [makePlan([{ card: A, controller: 1, measure: metric }]), makePlan(replacement)];
    const stages = [];
    let replays = 0;
    const record = await runEngineReproduction({ question: "等级是多少？", clock: () => 0,
      identity: { resolved: [{ cid: "1", mentionedAs: ["测试甲"], resolutionSources: [] }], unresolved: [], groupMentions: [] },
      cidMap: { 1: A }, cardsById: new Map([["1", { id: "1", name: "测试甲", effectText: "t" }]]),
      conclusion: { enabled: true }, stepper: { enabled: false },
      engine: async (op, body) => {
        if (op === "cards") return { cards: body.codes.map((code) => ({ code, name: "测试甲", exists: true, types: ["怪兽"], script: "official" })) };
        if (op === "related") return { related: [] };
        assert.equal(op, "reproduce");
        assert.equal(body.actions.measure, undefined);
        return { result: replays++ ? run({ log: [] }).branch.engine : { status: "action_mismatch",
          failure: { reason: "action_mismatch" }, decisions: [], log: [], probes: [] } };
      },
      modelCall: async ({ stage }) => { stages.push(stage); return { status: "completed", outputText: JSON.stringify(plans.shift()) }; } });
    assert.equal(replays, 2);
    assert.deepEqual(stages, ["plan", "repair"]);
    assert.deepEqual(record.subQuestions[0].branches[0].resultCards, [{ card: A, controller: 1, measure: metric }]);
    assert.equal(record.conclusion.reason, "direct_measure");
    assert.equal(engineReproShownStatus(engineReproDigest(record)), "仅确认卡片状态");
  }
});
