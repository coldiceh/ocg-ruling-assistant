// The first line of the engine section and the lines under it (concise.mjs coverage), after the review of
// 2026-11-29: the header may never say more than the body shows.
//   - deterministic cases: the engine's new probe fields (an option a step declined, what a yes/no offer was
//     for), a check point that asked about one effect and got a card-level answer, two assumptions under one
//     sub-question, a sentence that reports a result from observations that decided nothing;
//   - a randomized check over generated records: the header is recomputed from the printed text alone.
import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuestion } from "../backend/engineRepro/aggregate.mjs";
import { CONCISE_DISCLAIMER, CONCISE_NO_CONCLUSION, CONCISE_RECORDED_LEAD, CONCISE_RESULTS_LEAD, CONCISE_UNANSWERED_LEAD,
  NO_ANSWER_STATUS, SNAPSHOT_STATUS, engineReproConciseText, engineReproDigest, engineReproShownStatus } from "../backend/engineRepro/concise.mjs";
import { parseConclusionOutput } from "../backend/engineRepro/conclusion.mjs";

const KNIGHT = 9000011, OTHER = 9000012, FILLER = 1184620;
const NAMES = new Map([[KNIGHT, "测试骑士"], [OTHER, "测试术士"]]);
const cards = [...NAMES].map(([code, engineName], i) => ({ code, cid: String(i + 1), engineName, mentionedAs: [engineName] }));
const EFFECT_A = KNIGHT * 16, EFFECT_B = KNIGHT * 16 + 1;
const HEAD = "【ygopro 引擎复现（实验性）】";
const UNREPRODUCED_LEAD = "没能复现的部分：";
const UNSUPPORTED_NOTE = "这部分按没有得出结果计";

const board = () => ({ schema: "ocg-repro-scenario/v1", seed: 1, first_player: 0, players: [
  { lp: 8000, draw_count: 0, hand: [KNIGHT], deck: [FILLER, FILLER, FILLER, FILLER, FILLER] },
  { lp: 8000, draw_count: 0, hand: [OTHER], deck: [FILLER, FILLER, FILLER, FILLER, FILLER] }] });
const option = (id, desc, text, seq = id) => ({ id, cmd: "chain", card: KNIGHT, name: "测试骑士", controller: 0, from: "mzone", seq,
  desc, desc_text: text, forced: false });
const chainWindow = (index, options, containsTarget, extra = {}) => ({ decision: index, kind: "chain", phase: "main1", hint: null,
  options, contains_target: containsTarget, ...extra });
// the core's yes/no offer to activate: it names the card and its place, never the effect (desc 221)
const offerWindow = (index, containsTarget, extra = {}) => ({ decision: index, kind: "effect_yn", phase: "main1", hint: null,
  options: [{ id: 0, cmd: "yes", answer: true }, { id: 1, cmd: "no", answer: false }], contains_target: containsTarget,
  card: { card: KNIGHT, name: "测试骑士", controller: 0, from: "mzone", seq: 0 }, desc: 221, desc_text: "是否在[%ls]发动[%ls]的诱发类效果？",
  activation_offer: true, ...extra });
const probe = (target, result, windows, extra = {}) => ({ index: 0, after: 1, player: 0, decision_kind: "chain", target, result,
  windows, ambiguous: false, ...extra });
const decisionsOf = (probes) => [...new Map(probes.flatMap((item) => item.windows).map((window) => [window.decision,
  { decision: { index: window.decision, kind: window.kind, player: 0, phase: "main1", turn: 1, turn_player: 0, passable: true,
    options: window.options }, by: "pass", choice: "pass", log_pos: 0 }])).values()];
const replayed = (probes, state = { players: { 0: { lp: 8000 }, 1: { lp: 8000 } } }) => ({ status: "replayed", reason_code: null,
  failure: null, probes, decisions: decisionsOf(probes), log: [], state });
const notReached = (probes) => ({ status: "not_reproduced", reason_code: "action_mismatch",
  failure: { reason: "probe_not_reached", probes: probes.flatMap((item, i) => (item.result === "not_reached" ? [i] : [])) },
  probes, decisions: decisionsOf(probes), log: [] });
const branch = (engine, extra = {}) => ({ id: "b1", assumption: null, scenario: board(), engine, ...extra });
const question = (branches, span = "") => ({ id: "q", quoted_span: span, unrepresentable: null, branches });

function finished(subQuestions, extra = {}) {
  const record = { cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] }, subQuestions, ...extra };
  record.summary = aggregateQuestion(record);
  return record;
}
function render(record) {
  const digest = engineReproDigest(record);
  const text = engineReproConciseText(digest);
  const [first, ...rest] = text.split("\n\n");
  assert.equal(first, `${HEAD}${engineReproShownStatus(digest)}`, "the first line is the shown status");
  return { digest, text, status: first.slice(HEAD.length), body: rest };
}
// A stored conclusion (conclusion.mjs writeConclusion): entries are [verdict, sentence, cited observation ids].
function conclude(record, entries) {
  const observations = engineReproDigest(record).observations;
  const perQuestion = entries.map(([verdict, sentence, ids], index) => ({ id: `q${index + 1}`, index, verdict, sentence,
    used: observations.filter((item) => ids.includes(item.id)).map(({ id, text }) => ({ id, text })) }));
  const cited = new Set(perQuestion.flatMap((item) => item.used.map((used) => used.id)));
  record.conclusion = { status: "done", perQuestion, text: perQuestion.map((item) => item.sentence).join(" "),
    used: observations.filter((item) => cited.has(item.id)).map(({ id, text }) => ({ id, text })) };
  return record;
}

test("an option a step declined is still an offer the engine made; the sentence says who passed on it", () => {
  const second = { card: KNIGHT, controller: 0, from: "mzone", seq: 1 };
  const window = chainWindow(10, [option(0, EFFECT_A, "送墓"), option(1, EFFECT_A, "送墓")], true, { declined: [1], target_declined: true });
  const { status, body } = render(finished([question([branch(replayed([
    probe(second, "present", [window], { declined_only: true, declined: { step: 5 } })]))])]));
  assert.equal(status, "已复现");
  assert.equal(body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1可以选择「发动我方怪兽区第 2 格的测试骑士」（引擎给出的是这张卡的效果：“送墓”）；复现的操作步骤在这里选择了不发动它"].join("\n"));
});

test("nothing more is offered after a step declined: the result is about that stretch, and says what came before", () => {
  const target = { card: KNIGHT };
  const later = chainWindow(12, [], false);
  const absent = render(finished([question([branch(replayed([probe(target, "absent", [later], { declined: { step: 2 } })]))])]));
  assert.equal(absent.status, "已复现");
  assert.equal(absent.body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1没有再出现「测试骑士」的发动机会（在这之前，操作步骤已经对它选择过不发动）"].join("\n"));
  // the declined offer did not say which effect it was for, and the check point asks about one effect
  const named = render(finished([question([branch(replayed([probe({ card: KNIGHT, desc: EFFECT_B }, "absent", [later],
    { declined: { step: 2, card_level_only: true } })]))])]));
  assert.equal(named.body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1没有出现所检查的「测试骑士」那个效果的发动机会（在这之前，操作步骤拒绝过一次这张卡的发动询问，那次询问不说明是哪个效果）"].join("\n"));
  // no window at all after the decline: nothing is decided (the engine-level status of such a replay is 未复现),
  // and the reader is told about the decline
  const none = render(finished([question([branch(notReached([probe(target, "not_reached", [], { declined: { step: 2 } })]))])]));
  assert.equal(none.status, "未复现");
  assert.deepEqual(none.body, ["原因：要看的这段过程里我方一次也没有得到发动或连锁的机会，所以看不出「测试骑士」能否发动（在这之前，操作步骤已经对它选择过不发动）。"]);
  // next to a part that has a result, the same line is listed as what the engine recorded
  const beside = render(finished([question([branch(notReached([probe(target, "not_reached", [], { declined: { step: 2 } })]))], "之后还能发动吗"),
    question([branch(replayed([probe({ card: OTHER }, "absent", [later])]))], "对方呢")]));
  assert.equal(beside.status, "部分复现");
  assert.equal(beside.body[0], [CONCISE_RESULTS_LEAD,
    "- 子问题 1「之后还能发动吗」：要看的这段过程里我方一次也没有得到发动或连锁的机会，所以看不出「测试骑士」能否发动（在这之前，操作步骤已经对它选择过不发动）",
    "- 子问题 2「对方呢」：我方在主要阶段1没有出现「测试术士」的发动机会"].join("\n"));
  // without the engine's note the sentences are the old ones
  const plain = render(finished([question([branch(replayed([probe(target, "absent", [later])]))])]));
  assert.equal(plain.body[0], [CONCISE_RESULTS_LEAD, "- 我方在主要阶段1没有出现「测试骑士」的发动机会"].join("\n"));
});

test("a check point that asked about one effect: a card-level answer is not a result", () => {
  const named = { card: KNIGHT, desc: EFFECT_B };
  const unsettled = offerWindow(5, true, { card_level_only: true });
  const shown = render(finished([question([branch(replayed([probe(named, "present", [unsettled], { card_level_only: true })]))])]));
  assert.equal(shown.digest.status, "已复现", "the engine ran every step");
  assert.equal(shown.status, NO_ANSWER_STATUS, "but which effect was offered is not known");
  assert.equal(shown.body[0], [CONCISE_RECORDED_LEAD,
    "- 我方在主要阶段1有过一次「测试骑士」的发动机会，但引擎没有说明那是这张卡的哪个效果，所以看不出所检查的那个效果能否发动"].join("\n"));
  assert.deepEqual(shown.digest.observations.map((item) => [item.kind, item.undecided]), [["probe", true]]);
  // the same record with a check point for the card (no effect named): the offer answers it, with the limit said
  const cardOnly = render(finished([question([branch(replayed([probe({ card: KNIGHT }, "present", [unsettled], { card_level_only: true })]))])]));
  assert.equal(cardOnly.status, "已复现");
  assert.equal(cardOnly.body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1可以选择「发动测试骑士」（只能确认到卡，不能确认是哪个效果）"].join("\n"));
  // an automatic activation without an effect number, when one effect was asked about
  const auto = render(finished([question([branch(replayed([probe(named, "present_auto", [], { auto_desc: 0, card_level_only: true })]))])]));
  assert.equal(auto.status, NO_ANSWER_STATUS);
  assert.match(auto.body[0], /「测试骑士」有一个效果没有经过选择就进了连锁，但引擎没有说明是哪个效果，所以看不出是不是所检查的那个$/u);
});

test("what a yes/no offer was for (the engine's `offered`): the effect is named, or the check point loses the window", () => {
  const offered = (desc, text, source) => ({ card: KNIGHT, desc, desc_text: text, source });
  // nobody accepted the offer; the engine looked it up on a second duel: it is the effect asked about
  const same = render(finished([question([branch(replayed([probe({ card: KNIGHT, desc: EFFECT_B }, "present",
    [offerWindow(5, true, { offered: offered(EFFECT_B, "特殊召唤", "lookahead") })])]))])]));
  assert.equal(same.status, "已复现");
  assert.equal(same.body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1可以选择「发动测试骑士」（引擎给出的是这张卡的效果：“特殊召唤”）"].join("\n"));
  // it was for another effect: the engine reports "absent", and the sentence says what the card could do instead
  const other = render(finished([question([branch(replayed([probe({ card: KNIGHT, desc: EFFECT_B }, "absent",
    [offerWindow(5, false, { offered: offered(EFFECT_A, "送墓", "lookahead") })])]))])]));
  assert.equal(other.status, "已复现");
  assert.equal(other.body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1没有出现所检查的「测试骑士」那个效果的发动机会（同一段过程里，这张卡在别处出现过：引擎问过我方是否发动怪兽区的测试骑士，问的是它的效果“送墓”）"].join("\n"));
  // a check point for the card: the offer answers it, and now says which effect it was
  const cardOnly = render(finished([question([branch(replayed([probe({ card: KNIGHT }, "present",
    [offerWindow(5, true, { offered: offered(EFFECT_A, "送墓", "answer") })])]))])]));
  assert.equal(cardOnly.body[0], [CONCISE_RESULTS_LEAD,
    "- 我方在主要阶段1可以选择「发动测试骑士」（引擎给出的是这张卡的效果：“送墓”）"].join("\n"));
  // an offer for a copy somewhere else is not about the card the check point names
  const elsewhere = offerWindow(5, false, { offered: offered(EFFECT_A, "送墓", "lookahead") });
  const grave = render(finished([question([branch(replayed([probe({ card: KNIGHT, desc: EFFECT_B, from: "grave" }, "absent", [elsewhere])]))])]));
  // the sentence is about the copy the check point named; the copy the engine did ask about is said after it
  assert.equal(grave.body[0], [CONCISE_RESULTS_LEAD, "- 我方在主要阶段1没有出现所检查的「测试骑士」（墓地的那张）那个效果的发动机会"
    + "（同一段过程里，这张卡在别处出现过：引擎问过我方是否发动怪兽区的测试骑士，问的是它的效果“送墓”）"].join("\n"));
});

test("two assumptions under one sub-question, no conclusion: 已复现 only when both have a result", () => {
  const present = () => probe({ card: KNIGHT }, "present", [chainWindow(5, [option(0, EFFECT_A, "送墓")], true)]);
  const absent = () => probe({ card: KNIGHT }, "absent", [chainWindow(5, [], false)]);
  const two = (second) => finished([question([branch(replayed([present()]), { id: "b1", assumption: "条件甲" }),
    { ...second, id: "b2", assumption: "条件乙" }])]);
  const both = render(two(branch(replayed([absent()]))));
  assert.equal(both.status, "已复现");
  assert.doesNotMatch(both.text, new RegExp(CONCISE_UNANSWERED_LEAD, "u"));
  // nothing listed for the second assumption
  const silent = render(two(branch(replayed([]))));
  assert.equal(silent.digest.status, "已复现");
  assert.equal(silent.status, "部分复现");
  assert.equal(silent.body[1], `${CONCISE_UNANSWERED_LEAD}假设「条件乙」——引擎跑完了步骤，但没有记录到要看的结果。`);
  // a check point of the second assumption that decided nothing is listed with its reason, and is not a result
  const cardLevel = probe({ card: KNIGHT, desc: EFFECT_B }, "present", [offerWindow(5, true, { card_level_only: true })], { card_level_only: true });
  const undecided = render(two(branch(replayed([cardLevel]))));
  assert.equal(undecided.status, "部分复现");
  assert.match(undecided.body[0], /\n- 假设「条件乙」：我方在主要阶段1有过一次「测试骑士」的发动机会，但引擎没有说明/u);
  assert.doesNotMatch(undecided.text, new RegExp(CONCISE_UNANSWERED_LEAD, "u"), "it is printed, so it is not listed as silent");
});

test("two assumptions under one sub-question, with a sentence: an assumption the sentence leaves out is shown or named", () => {
  const present = () => probe({ card: KNIGHT }, "present", [chainWindow(5, [option(0, EFFECT_A, "送墓")], true)]);
  const absent = () => probe({ card: KNIGHT }, "absent", [chainWindow(5, [], false)]);
  const two = (second) => finished([question([branch(replayed([present()]), { id: "b1", assumption: "条件甲" }),
    { ...second, id: "b2", assumption: "条件乙" }])]);
  const sentence = "引擎里的结果是：条件甲下可以发动。";
  // the second assumption has a result the sentence did not cite: it is printed, and the header stands
  const shown = render(conclude(two(branch(replayed([absent()]))), [["observed", sentence, ["o1"]]]));
  assert.equal(shown.status, "已复现");
  assert.deepEqual(shown.body.slice(0, 3), [`结论：${sentence}`,
    "引擎里的实际情况：\n- 假设「条件甲」：我方在主要阶段1可以选择「发动测试骑士」（引擎给出的是这张卡的效果：“送墓”）",
    `${CONCISE_RECORDED_LEAD}\n- 假设「条件乙」：我方在主要阶段1没有出现「测试骑士」的发动机会`]);
  // cited by the sentence: nothing more to print
  const cited = render(conclude(two(branch(replayed([absent()]))), [["observed", sentence, ["o1", "o2"]]]));
  assert.equal(cited.status, "已复现");
  assert.doesNotMatch(cited.text, new RegExp(CONCISE_RECORDED_LEAD, "u"));
  // the second assumption has nothing to print: the header may not read 已复现, and the body says which part
  const silent = render(conclude(two(branch(replayed([]))), [["observed", sentence, ["o1"]]]));
  assert.equal(silent.status, "部分复现");
  assert.equal(silent.body[2], `${CONCISE_UNANSWERED_LEAD}假设「条件乙」——引擎跑完了步骤，但没有记录到要看的结果。`);
  // its check point decided nothing: that is printed as what the engine recorded
  const undecided = render(conclude(two(branch(notReached([probe({ card: KNIGHT }, "not_reached", [])]))), [["observed", sentence, ["o1"]]]));
  assert.equal(undecided.status, "部分复现");
  assert.equal(undecided.body[2], `${CONCISE_RECORDED_LEAD}\n- 假设「条件乙」：要看的这段过程里我方一次也没有得到发动或连锁的机会，所以看不出「测试骑士」能否发动`);
  // a sub-question without a result has its own sentence; it is not listed a second time
  const open = render(conclude(two(branch(replayed([]))), [["not_observable", "引擎记录里看不出：缺少发动机会的观察。", []]]));
  assert.equal(open.status, NO_ANSWER_STATUS);
  assert.doesNotMatch(open.text, new RegExp(CONCISE_UNANSWERED_LEAD, "u"));
});

test("a sentence that reports a result from observations that decided nothing does not count as one", () => {
  const record = () => finished([question([branch(notReached([probe({ card: KNIGHT }, "not_reached", [])]))], "能发动吗"),
    question([branch(replayed([probe({ card: KNIGHT }, "present", [chainWindow(5, [option(0, EFFECT_A, "送墓")], true)])]))], "之后呢")]);
  // the response check refuses it, so a new answer falls back to the mechanical list
  const observations = engineReproDigest(record()).observations;
  const questions = [{ id: "q1", index: 0 }, { id: "q2", index: 1 }];
  const output = (used) => JSON.stringify({ perQuestion: [
    { id: "q1", verdict: "observed", sentence: "引擎里的结果是：不能发动。", used },
    { id: "q2", verdict: "observed", sentence: "引擎里的结果是：可以发动。", used: ["o2"] }] });
  assert.deepEqual(observations.map((item) => [item.id, Boolean(item.undecided)]), [["o1", true], ["o2", false]]);
  assert.deepEqual(parseConclusionOutput(output(["o1"]), observations, questions), { ok: false, error: "used_undecided:q1" });
  assert.deepEqual(parseConclusionOutput(output(["o1", "o2"]), observations, questions), { ok: false, error: "used_undecided:q1" },
    "the only decided result is from the other question's run");
  const notObservable = JSON.stringify({ perQuestion: [
    { id: "q1", verdict: "not_observable", sentence: "引擎记录里看不出：缺少发动机会的观察。", used: ["o1"] },
    { id: "q2", verdict: "observed", sentence: "引擎里的结果是：可以发动。", used: ["o2"] }] });
  assert.equal(parseConclusionOutput(notObservable, observations, questions).ok, true, "a sentence without a result may cite what it lacks");
  // a record stored before that check: the sub-question counts as having no result, and the section says so
  const stored = render(conclude(record(), [["observed", "引擎里的结果是：不能发动。", ["o1"]], ["observed", "引擎里的结果是：可以发动。", ["o2"]]]));
  assert.equal(stored.status, "部分复现");
  assert.ok(stored.body.includes(`注意：子问题 1「能发动吗」的结论引用的引擎记录都没有给出确定的结果，${UNSUPPORTED_NOTE}。`));
  const cardLevel = probe({ card: KNIGHT, desc: EFFECT_B }, "present", [offerWindow(9, true, { card_level_only: true })], { card_level_only: true });
  const only = render(conclude(finished([question([branch(replayed([cardLevel]))])]), [["observed", "引擎里的结果是：可以发动那个效果。", ["o1"]]]));
  assert.equal(only.digest.status, "已复现");
  assert.equal(only.status, NO_ANSWER_STATUS);
  assert.ok(only.body.includes(`注意：上面的结论引用的引擎记录都没有给出确定的结果，${UNSUPPORTED_NOTE}。`));
});

test("a stored conclusion is read by what it cited, whatever the wording of that observation is today", () => {
  const present = () => probe({ card: KNIGHT }, "present", [chainWindow(5, [option(0, EFFECT_A, "送墓")], true)]);
  const unreached = () => probe({ card: OTHER }, "not_reached", []);
  const record = conclude(finished([question([branch(notReached([unreached(), { ...present(), index: 1 }]))])]),
    [["observed", "引擎里的结果是：可以发动。", ["o2"]]]);
  // the record was stored by a version that worded the observation differently: the id still names it
  record.conclusion.perQuestion[0].used[0].text = "我方在主要阶段1可以选择「发动测试骑士」";
  record.conclusion.used[0].text = "我方在主要阶段1可以选择「发动测试骑士」";
  const stored = render(record);
  assert.equal(stored.status, "部分复现", "the cited observation is a result; the other check point was not reached");
  assert.doesNotMatch(stored.text, new RegExp(UNSUPPORTED_NOTE, "u"));
  assert.equal(stored.body[1], "引擎里的实际情况：\n- 我方在主要阶段1可以选择「发动测试骑士」", "the evidence is printed as it was stored");
  // the check point that decided nothing is printed too, as what the engine recorded
  assert.equal(stored.body[2], `${CONCISE_RECORDED_LEAD}\n- 要看的这段过程里我方一次也没有得到发动或连锁的机会，所以看不出「测试术士」能否发动`);

  // an older record's single sentence (no verdict): the only thing known is what it cited
  const single = (ids) => {
    const old = finished([question([branch(replayed([{ ...probe({ card: KNIGHT, desc: EFFECT_B }, "present",
      [offerWindow(9, true, { card_level_only: true })], { card_level_only: true }) }, { ...present(), index: 1 }]))])]);
    const observations = engineReproDigest(old).observations;
    old.conclusion = { status: "done", text: "引擎里可以发动。", used: observations.filter((item) => ids.includes(item.id)).map(({ id, text }) => ({ id, text })) };
    return render(old);
  };
  // the other check point of that record decided nothing: whatever the sentence cited, the first line is not
  // 已复现, and that check point is printed with its reason (2026-11-30)
  const undecidedLine = "- 我方在主要阶段1有过一次「测试骑士」的发动机会，但引擎没有说明那是这张卡的哪个效果，所以看不出所检查的那个效果能否发动";
  for (const ids of [["o2"], []]) {
    const shown = single(ids);
    assert.equal(shown.status, "部分复现", JSON.stringify(ids));
    assert.ok(shown.body.includes(`${CONCISE_RECORDED_LEAD}\n${undecidedLine}`), shown.text);
  }
  const both = single(["o1", "o2"]);
  assert.equal(both.status, "部分复现");
  assert.ok(both.body.some((block) => block.includes(undecidedLine)), "cited: it is among the evidence");
  const unsupported = single(["o1"]);
  assert.equal(unsupported.status, NO_ANSWER_STATUS, "all it cited is a check point that decided nothing");
  assert.ok(unsupported.body.includes(`注意：上面的结论引用的引擎记录都没有给出确定的结果，${UNSUPPORTED_NOTE}。`));
});

test("a card without a ygopro number is not called missing from ygopro's database", () => {
  const pre = (preStatus) => engineReproConciseText(engineReproDigest({ cards: [], preStatus: { status: "未复现", reason: "identity", ...preStatus },
    summary: { status: "未复现", reasonCodes: ["identity"], flags: [] } }));
  assert.equal(pre({ unresolved: [], unmapped: ["新卡甲"] }),
    `${HEAD}未复现\n\n原因：没法确认题目里的卡：「新卡甲」还对应不到 ygopro 里的卡号。`);
  assert.equal(pre({ unresolved: [], unmapped: [], notInEngine: ["新卡乙"] }),
    `${HEAD}未复现\n\n原因：没法确认题目里的卡：「新卡乙」在 ygopro 的卡库里找不到。`);
});

test("more observations than the list shows: every part keeps its result, and the lines that explain a missing one stay", () => {
  const present = (seq) => probe({ card: KNIGHT, seq }, "present", [chainWindow(5, [option(0, EFFECT_A, "送墓", seq)], true)]);
  const unreached = () => probe({ card: OTHER }, "not_reached", []);
  // first part: nine results; second part: one check point that was not reached, then its only result
  const many = finished([question([branch(replayed(Array.from({ length: 9 }, (_, i) => present(i))))], "第一问"),
    question([branch(notReached([unreached(), present(0)]))], "第二问")]);
  const { status, body, digest } = render(many);
  assert.equal(digest.observations.length, 11);
  const items = body[0].split("\n").slice(1);
  assert.equal(items.length, 9, "eight observations and the count of the rest");
  assert.equal(items.at(-1), "- 另有 3 条没有列出");
  // the second part comes last in the record and would have been cut off: its result and its unreached check point
  assert.deepEqual(items.filter((item) => item.startsWith("- 子问题 2")).map((item) => item.replace(/^- 子问题 2「第二问」：/u, "")), [
    "要看的这段过程里我方一次也没有得到发动或连锁的机会，所以看不出「测试术士」能否发动",
    "我方在主要阶段1可以选择「发动第 1 格的测试骑士」（引擎给出的是这张卡的效果：“送墓”）"]);
  assert.equal(status, "部分复现", "the second part's other check point was not reached, and the page shows it");
  // more such lines than the list holds are all kept
  const unreachedOnly = finished([question([branch(replayed([present(0)]))], "第一问"),
    ...Array.from({ length: 9 }, (_, i) => question([branch(notReached([unreached()]))], `后面第${i + 1}问`))]);
  const kept = render(unreachedOnly).body[0].split("\n").slice(1);
  assert.equal(kept.length, 10);
  assert.ok(!kept.some((item) => item.includes("没有列出")));
});

// ---------------------------------------------------------------------------------------------------------
// Randomized: generated records, with and without sentences. The header is recomputed from the printed text.
// ---------------------------------------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One branch of a random kind. Every kind is a shape the engine and reproduce.mjs really produce.
// "probes" / "selections" / "resultCards" put several things the plan pointed at into one part, each with or
// without a result, in any mix (2026-11-30 review: one check point with a result and one without, in the same
// part, read 已复现; the fixed kinds below never had that mix while the engine itself reported success).
function randomBranch(random, id, assumption) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  // sometimes with the plan's own words for what this part looks at (they lead the part's first line)
  const base = { id, assumption, scenario: board(), ...(random() < 0.25 ? { observe: "之后能否发动" } : {}) };
  const listing = () => chainWindow(5, [option(0, EFFECT_A, "送墓")], true);
  const empty = () => chainWindow(6, [], false);
  const definite = () => pick([
    () => probe({ card: KNIGHT }, "present", [listing()]),
    () => probe({ card: KNIGHT }, "absent", [empty()]),
    () => probe({ card: KNIGHT, seq: 0 }, "present", [chainWindow(7, [option(0, EFFECT_A, "送墓")], true, { declined: [0], target_declined: true })],
      { declined_only: true, declined: { step: 0 } }),
    () => probe({ card: KNIGHT }, "absent", [empty()], { declined: { step: 0 } }),
    () => probe({ card: KNIGHT, desc: EFFECT_B }, "present", [offerWindow(8, true, { offered: { card: KNIGHT, desc: EFFECT_B, desc_text: "特殊召唤", source: "lookahead" } })]),
    () => probe({ card: KNIGHT, desc: EFFECT_B }, "absent", [offerWindow(8, false, { offered: { card: KNIGHT, desc: EFFECT_A, desc_text: "送墓", source: "lookahead" } })]),
    () => probe({ card: KNIGHT }, "present", [offerWindow(9, true, { card_level_only: true })], { card_level_only: true }),
  ])();
  const cardLevel = () => probe({ card: KNIGHT, desc: EFFECT_B }, "present", [offerWindow(9, true, { card_level_only: true })], { card_level_only: true });
  const unreached = () => probe({ card: OTHER }, "not_reached", [], random() < 0.3 ? { declined: { step: 0 } } : {});
  const field = { players: { 0: { lp: 8000, mzone: [{ card: KNIGHT, seq: 0, position: "faceup_attack" }] }, 1: { lp: 7000 + Math.floor(random() * 3) * 500 } } };
  const end = { decision: { index: 20, kind: "idle", player: 0, phase: "main1", turn: 1, turn_player: 0, options: [] }, by: "end", choice: null };
  const stopped = (state) => ({ ...replayed([], state), decisions: [end] });
  // what the engine reports since 2026-11-30 about an activation it had not listed, and about other sightings
  const sighting = { decision: 4, kind: "idle", player: 0, options: [{ cmd: "summon", controller: 0, from: "hand", seq: 0 }] };
  const newer = () => pick([
    () => probe({ card: KNIGHT }, "present_auto", [], { auto_desc: EFFECT_A, automatic: true }),
    () => probe({ card: KNIGHT }, "present_auto", [], { auto_desc: EFFECT_A }),
    () => probe({ card: KNIGHT }, "present_auto", [], { auto_desc: EFFECT_A, automatic: true, during_resolution: true }),
    () => probe({ card: KNIGHT }, "present_chosen", [empty()], { auto_desc: EFFECT_A, chosen: { step: 0, decision: 3, kind: "effect_yn" } }),
    () => probe({ card: KNIGHT }, "present_chosen", [], { auto_desc: EFFECT_A, chosen: { step: 0, decision: 3, kind: "chain", forced: true } }),
    () => probe({ card: KNIGHT, desc: EFFECT_B }, "absent", [empty()], { same_card: [sighting] }),
    () => probe({ card: KNIGHT, desc: 0 }, "absent", [empty()]),
  ])();
  // a check point without a result although the engine finished the part: card level only, in each form
  const noResult = () => pick([
    cardLevel,
    () => probe({ card: KNIGHT, desc: EFFECT_B }, "present_auto", [], { auto_desc: 0, card_level_only: true, automatic: true }),
    () => probe({ card: KNIGHT, desc: EFFECT_B }, "present_chosen", [], { auto_desc: 0, card_level_only: true, chosen: { step: 0, decision: 3, kind: "chain" } }),
    () => probe({ card: KNIGHT, desc: EFFECT_B, cmd: "activate" }, "present", [{ decision: 11, kind: "idle", phase: "main1", hint: null, contains_target: true,
      card_level_only: true, options: [{ id: 0, cmd: "activate", card: KNIGHT, name: "测试骑士", controller: 0, from: "hand", seq: 0, desc: 0 }] }],
    { decision_kind: "idle", card_level_only: true }),
  ])();
  const several = (makers) => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(makers)()).map((item, index) => ({ ...item, index }));
  const observedSelection = () => ({ status: "observed", player: 0, decision: { phase: "main1", turn_player: 0 },
    selectable: [{ card: KNIGHT, name: "测试骑士", controller: 0, from: "deck" }], candidates: [] });
  const missedSelection = () => ({ status: "not_reached", player: 0, selectable: [], candidates: [] });
  switch (pick(["definite", "definite", "two", "cardLevel", "unreached", "mixed", "resultCard", "lostCard", "field", "nothing", "failed",
    "planProblem", "selection", "emptySelection", "refused", "probes", "probes", "probes", "selections", "resultCards"])) {
    case "probes": {
      const probes = several([definite, definite, newer, newer, noResult, unreached]);
      return { ...base, engine: probes.some((item) => item.result === "not_reached") ? notReached(probes) : replayed(probes) };
    }
    case "selections": {
      const results = Array.from({ length: 1 + Math.floor(random() * 2) }, () => pick([observedSelection, observedSelection, missedSelection])());
      return { ...base, engine: stopped(field), selectProbes: results.map((_, index) => ({ step: index + 1, candidates: [] })), selectProbeResults: results };
    }
    case "resultCards": {
      // one card the end state shows, and sometimes one that is in no zone it reports while zones are left out
      const cards = [{ card: KNIGHT, controller: 0 }, ...(random() < 0.6 ? [{ card: OTHER, controller: 0 }] : [])];
      return { ...base, engine: stopped(field), resultCards: cards };
    }
    case "definite": return { ...base, engine: replayed([definite()]) };
    case "two": return { ...base, engine: replayed([definite(), definite()].map((item, index) => ({ ...item, index }))) };
    case "cardLevel": return { ...base, engine: replayed([cardLevel()]) };
    case "unreached": return { ...base, engine: notReached([unreached()]) };
    case "mixed": return { ...base, engine: notReached([unreached(), { ...definite(), index: 1 }]) };
    case "resultCard": return { ...base, engine: stopped(field), resultCards: [{ card: KNIGHT, controller: 0 }] };
    // a result card that is in no zone this state reports, while the state leaves zones out: nothing is decided
    case "lostCard": return { ...base, engine: stopped({ players: { 0: { lp: 8000, mzone: [] }, 1: { lp: 8000 } } }), resultCards: [{ card: OTHER, controller: 0 }] };
    case "field": return { ...base, engine: stopped(field) };
    case "nothing": return { ...base, engine: { ...replayed([]), state: null } };
    case "failed": return { ...base, actions: { setup: [{ player: 0, decision: "idle", choose: { cmd: "summon", card: KNIGHT } }], probes: [] },
      engine: { status: "not_reproduced", reason_code: "action_mismatch", probes: [], decisions: [], log: [],
        failure: { reason: "not_found", step: 0, step_spec: { player: 0, decision: "idle", choose: { cmd: "summon", card: KNIGHT } },
          decision: { index: 1, kind: "idle", player: 0, phase: "main1", options: [] } } } };
    case "planProblem": return { ...base, engine: null, planProblems: ["卡号 1 不在允许的卡号列表中"], planProblemsPlain: ["用到了没有登记的卡：1 张没查到卡名的卡"] };
    case "selection": return { ...base, engine: stopped(field), selectProbes: [{ step: 1, candidates: [] }],
      selectProbeResults: [{ status: "observed", player: 0, decision: { phase: "main1", turn_player: 0 },
        selectable: [{ card: KNIGHT, name: "测试骑士", controller: 0, from: "deck" }], candidates: [] }] };
    case "emptySelection": return { ...base, engine: stopped(field), selectProbes: [{ step: 1, candidates: [] }],
      selectProbeResults: [{ status: "not_reached", player: 0, selectable: [], candidates: [] }] };
    default: return { ...base, engine: { status: "invalid_input", reason_code: "invalid_input",
      errors: ["$.setup[0].choose: answer cannot be used in a step of kind idle (such a step uses: card, cmd, controller, desc, from, seq)"] } };
  }
}

function randomRecord(random) {
  const count = 1 + Math.floor(random() * 3);
  const subQuestions = Array.from({ length: count }, (_, index) => {
    const span = random() < 0.7 ? `第${index + 1}问` : "";
    if (random() < 0.08) return { id: `q${index + 1}`, quoted_span: span, unrepresentable: "本回合已通常召唤", branches: [] };
    const branches = random() < 0.35
      ? [randomBranch(random, "b1", "条件甲"), randomBranch(random, "b2", random() < 0.5 ? "条件乙" : null)]
      : [randomBranch(random, "b1", random() < 0.2 ? "有一个假设" : null)];
    return { id: `q${index + 1}`, quoted_span: span, unrepresentable: null, branches };
  });
  const record = finished(subQuestions);
  if (!["已复现", "部分复现"].includes(record.summary.status)) return record;
  const mode = random();
  if (mode < 0.4) return record;                       // no sentence: the mechanical list
  // sentences with any verdict and any citations: the section has to hold whatever was stored
  const observations = engineReproDigest(record).observations;
  if (mode < 0.48) {
    // a record from before there was one sentence per sub-question: a single sentence and what it cited
    record.conclusion = { status: "done", text: "引擎里的结果是这样。",
      used: observations.filter(() => random() < 0.4).map(({ id, text }) => ({ id, text })) };
    return record;
  }
  const entries = subQuestions.map((_, index) => {
    const own = observations.filter((item) => item.question === index);
    const pool = random() < 0.85 ? own : observations;
    const ids = pool.filter(() => random() < 0.5).map((item) => item.id);
    const verdict = random() < 0.65 ? "observed" : "not_observable";
    return [verdict, verdict === "observed" ? `引擎里的结果是：第 ${index + 1} 问的结果。` : "引擎记录里看不出：缺少要看的观察。",
      verdict === "observed" && !ids.length && pool.length ? [pool[0].id] : ids];
  });
  conclude(record, entries);
  // sometimes the record was stored by a version that worded an observation differently
  if (random() < 0.2) {
    for (const item of [...record.conclusion.used, ...record.conclusion.perQuestion.flatMap((entry) => entry.used)]) item.text = `（旧版措辞）${item.text}`;
  }
  return record;
}

// The header recomputed from what is printed. `decided`: the observation is a result (flags of the digest).
function expectedStatus(record, digest, text) {
  const engineStatus = record.summary.status;
  if (!["已复现", "部分复现"].includes(engineStatus)) return engineStatus === "未进入" ? "不适用" : engineStatus;
  const decided = (item) => !item.empty && !item.undecided;
  // printed as a line of its own part: "- <label>：<what the engine recorded>", or, for the first line of a part
  // whose plan said what it looks at, "- <label>：<the plan's words>——<what the engine recorded>"
  // (a card state is printed in the reader's form, `show` / `plainBody`: concise.mjs cardStatePlain)
  const printed = (item) => text.includes(`- ${item.show || item.text}`)
    || (item.observe && text.includes(`- ${item.label ? `${item.label}：` : ""}${item.observe}——${item.plainBody || item.body}`))
    // evidence is printed as it was stored, which may be an older wording of the same observation
    || (record.conclusion?.used || []).some((used) => used.id === item.id && text.includes(`- ${used.text}`));
  if (record.conclusion?.status === "done" && !Array.isArray(record.conclusion.perQuestion)) {
    // a single sentence has no verdict: all that is known is what it cited, and what the plan pointed at
    const cited = record.conclusion.used.map((used) => digest.observations.find((item) => item.id === used.id)).filter(Boolean);
    if (cited.length && !cited.some(decided)) return NO_ANSWER_STATUS;
    return engineStatus === "已复现" && pointedAt(digest).some((item) => !decided(item)) ? "部分复现" : engineStatus;
  }
  const stored = record.conclusion?.status === "done" ? record.conclusion.perQuestion : null;
  const count = record.subQuestions.length;
  const answered = new Set();
  for (let index = 0; index < count; index += 1) {
    if (stored) {
      const entry = stored.find((item) => item.index === index);
      const cited = (entry?.used || []).map((used) => digest.observations.find((item) => item.id === used.id)).filter(Boolean);
      if (entry?.verdict === "observed" && cited.some((item) => item.question === index && decided(item))) answered.add(index);
    } else if (digest.observations.some((item) => item.question === index && decided(item) && printed(item)
      && ["probe", "select", "state", "lp"].includes(item.kind))) answered.add(index);
  }
  if (!answered.size) {
    const [only] = digest.observations;
    return count === 1 && stored?.[0]?.verdict === "not_observable" && digest.observations.length === 1
      && only.snapshot && decided(only) && printed(only) ? SNAPSHOT_STATUS : NO_ANSWER_STATUS;
  }
  // every part the replay ran for has a result on the page
  const ran = [...new Set(digest.observations.map((item) => item.branch))];
  const covered = ran.every((key) => digest.observations.some((item) => item.branch === key && decided(item) && printed(item)));
  // and nothing the plan pointed at (a check point, a selection, a result card) is left without one
  const open = pointedAt(digest).filter((item) => !decided(item));
  return engineStatus === "已复现" && answered.size === count && covered && !open.length ? "已复现" : "部分复现";
}

// What the plan pointed at: check points, selections, result cards, life points.
const pointedAt = (digest) => digest.observations.filter((item) => ["probe", "select", "state", "lp"].includes(item.kind));

// ENGINE_SECTION_ROUNDS / ENGINE_SECTION_SEED run it longer or from another seed.
const ROUNDS = Number(process.env.ENGINE_SECTION_ROUNDS) || 4000;
const SEED = Number(process.env.ENGINE_SECTION_SEED) || 20261129;

test(`randomized: the first line is what the printed lines support (${ROUNDS} generated records, seed ${SEED})`, () => {
  const random = mulberry32(SEED);
  const seen = new Map();
  for (let round = 0; round < ROUNDS; round += 1) {
    const record = randomRecord(random);
    const digest = engineReproDigest(record);
    const text = engineReproConciseText(digest);
    const status = text.split("\n\n")[0].slice(HEAD.length);
    const context = () => `round ${round}\n${text}\n${JSON.stringify(record.conclusion?.perQuestion?.map((item) => [item.verdict, item.used.map((used) => used.id)]))}`;
    assert.equal(status, engineReproShownStatus(digest), context());
    assert.equal(status, expectedStatus(record, digest, text), context());
    const single = record.conclusion?.status === "done" && !Array.isArray(record.conclusion.perQuestion);
    const sentences = record.conclusion?.status === "done" && !single;
    const mode = single ? "single" : sentences ? "sentences" : "list";
    seen.set(`${status}/${mode}`, (seen.get(`${status}/${mode}`) || 0) + 1);
    const markers = { silent: text.includes(CONCISE_UNANSWERED_LEAD), unreproduced: text.includes(UNREPRODUCED_LEAD),
      nothing: text.includes(CONCISE_NO_CONCLUSION), unsupported: text.includes(UNSUPPORTED_NOTE) };
    if (status === "已复现") {
      // nothing on the page says a part is missing
      assert.deepEqual(markers, { silent: false, unreproduced: false, nothing: false, unsupported: false }, context());
      assert.equal(record.summary.status, "已复现", context());
      if (sentences) assert.ok(record.conclusion.perQuestion.every((item) => item.verdict === "observed"), context());
      else if (!single) assert.ok(text.includes(CONCISE_RESULTS_LEAD), context());
      // nothing the plan pointed at is without a result, printed or not (2026-11-30: an undecided check point
      // next to a result of the same part used to be allowed here)
      assert.deepEqual(pointedAt(digest).filter((item) => item.undecided || item.empty).map((item) => item.body), [], context());
    } else if (status === "部分复现" || status === SNAPSHOT_STATUS || status === NO_ANSWER_STATUS) {
      // whatever the plan pointed at and got no result for is on the page, with its own reason
      // (a 未复现 section is a list of reasons, which may be cut short and then says how many it left out)
      for (const item of pointedAt(digest).filter((observation) => observation.undecided || observation.empty)) {
        assert.ok(text.includes(item.body), `not printed: ${item.body}\n${context()}`);
      }
    }
    if (status === NO_ANSWER_STATUS) {
      assert.ok(!text.includes(CONCISE_RESULTS_LEAD), context());
    }
    if (status === "部分复现") {
      // the page says what is missing: a part without anything, a part that could not be replayed, a sentence
      // without a result, or a printed check point that decided nothing
      const explained = markers.silent || markers.unreproduced || markers.unsupported
        || (sentences && record.conclusion.perQuestion.some((item) => item.verdict === "not_observable"))
        || digest.observations.some((item) => (item.undecided || item.empty) && text.includes(item.body));
      assert.ok(explained, context());
    }
    if (!single && ["已复现", "部分复现", NO_ANSWER_STATUS, SNAPSHOT_STATUS].includes(status)) {
      // every part the replay ran for is on the page by its label, unless its sub-question's own sentence (or
      // the note under an unsupported one) already says there is no result
      const stored = sentences ? record.conclusion.perQuestion : null;
      for (const [sqIndex, sq] of digest.subQuestions.entries()) {
        const entry = stored?.find((item) => item.index === sqIndex);
        const resultIds = new Set(digest.observations.filter((item) => item.question === sqIndex && !item.empty && !item.undecided)
          .map((item) => item.id));
        for (const [branchIndex, part] of sq.branches.entries()) {
          if (!part.label || !digest.observations.some((item) => item.branch === `${sqIndex}/${branchIndex}`)) continue;
          if (stored && !(entry?.verdict === "observed" && entry.used.some((used) => resultIds.has(used.id)))) continue;
          if (!sentences && !text.includes(CONCISE_RESULTS_LEAD) && !text.includes(CONCISE_RECORDED_LEAD)) continue;   // nothing listed at all
          assert.ok(text.includes(part.label), `${part.label} is not on the page\n${context()}`);
        }
      }
    }
    if (["已复现", "部分复现", NO_ANSWER_STATUS, SNAPSHOT_STATUS].includes(status)) assert.ok(text.endsWith(CONCISE_DISCLAIMER), context());
    else assert.ok(text.startsWith(`${HEAD}${status}\n\n原因：`), context());
  }
  // the generator reaches every header in both modes
  for (const key of ["已复现/list", "部分复现/list", `${NO_ANSWER_STATUS}/list`, "已复现/sentences", "部分复现/sentences", `${NO_ANSWER_STATUS}/sentences`, "未复现/list"]) {
    assert.ok((seen.get(key) || 0) >= ROUNDS / 200, `${key}: ${seen.get(key) || 0} of ${ROUNDS}\n${JSON.stringify([...seen])}`);
  }
  for (const key of ["已复现/single", "部分复现/single", `${NO_ANSWER_STATUS}/single`]) {
    assert.ok((seen.get(key) || 0) >= ROUNDS / 1000, `${key}: ${seen.get(key) || 0} of ${ROUNDS}\n${JSON.stringify([...seen])}`);
  }
});
