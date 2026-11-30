// The engine section after the review of 2026-11-30. Three classes of error, each with a rule of its own:
//   1. "automatic": the section said "必发效果由引擎自动发动" for any activation the engine had not listed in the
//      stretch, also an optional trigger a step of the replay had accepted. It now says so only on the engine's
//      own word that nobody chose the activation; a step's own choice is said as that.
//   2. the first line: one check point with a result and one without, in the same part, read 已复现. It is
//      已复现 only when nothing the plan pointed at is left without a result (engine-repro-coverage.test.mjs has
//      the randomized check for this rule).
//   3. "nothing about this card": the engine had asked about the card, for another of its effects, and the
//      section said no inquiry about the card had appeared. A sentence now says back every condition of the
//      check point, and a sentence that says the target was not there is followed by where else the card was shown.
// The first half runs on real engine results (tests/fixtures/engine-review-2026-11-30.json: the reviewer's
// samples on the engine deployed at that date and on the engine with the replay rules of that review; the
// assistant is deployed first, so both have to read right). The second half takes each sentence that denies or
// attributes something and gives it a record in which that claim would be false if one fact were not looked at.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { aggregateQuestion } from "../backend/engineRepro/aggregate.mjs";
import { CONCISE_RECORDED_LEAD, CONCISE_RESULTS_LEAD, NO_ANSWER_STATUS, engineReproConciseText, engineReproDigest }
  from "../backend/engineRepro/concise.mjs";

const HEAD = "【ygopro 引擎复现（实验性）】";
const fixture = JSON.parse(readFileSync(new URL("./fixtures/engine-review-2026-11-30.json", import.meta.url), "utf8"));

function page(record) {
  record.summary = aggregateQuestion(record);
  const text = engineReproConciseText(engineReproDigest(record));
  const [first, ...rest] = text.split("\n\n");
  const list = rest.find((block) => block.startsWith(CONCISE_RESULTS_LEAD) || block.startsWith(CONCISE_RECORDED_LEAD)) || "";
  return { text, status: first.slice(HEAD.length), lines: list.split("\n").slice(1).map((line) => line.replace(/^- /u, "")),
    reason: (rest.find((block) => block.startsWith("原因：")) || "").replace(/^原因：/u, "") };
}

// One fixture case as the record reproduce.mjs stores: the names are the ones the engine sent.
function real(id, engine) {
  const item = fixture.cases.find((entry) => entry.id === id);
  const result = item[engine];
  const names = new Map();
  for (const entry of result.decisions || []) {
    for (const option of entry.decision.options || []) if (option.card && option.name) names.set(option.card, option.name);
    if (entry.decision.card?.name) names.set(entry.decision.card.card, entry.decision.card.name);
  }
  for (const event of result.log || []) if (event.card && event.name) names.set(event.card, event.name);
  const codes = [...new Set([...(item.actions.probes || []).map((probe) => probe.target.card),
    ...(item.actions.setup || []).map((step) => step.choose.card).filter(Boolean)])];
  return page({ cards: codes.map((code) => ({ code, cid: String(code), engineName: names.get(code) || String(code), mentionedAs: [] })),
    plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", quoted_span: "", unrepresentable: null,
      branches: [{ id: "b1", assumption: null, scenario: null, actions: item.actions, engine: result }] }] });
}

const AUTOMATIC = /必发效果是这样处理的|自动发动。?$|作为必发效果/u;
const UNATTRIBUTED = "进了连锁，而这段过程里引擎没有把它列为可以选择的发动；这份记录分不清它是必发效果，还是此前的操作步骤选的发动";

test("real engine: an optional trigger a step accepted is the step's choice; only an activation nobody chose is the engine's own", () => {
  const knight = real("1-optional", "patched");
  assert.equal(knight.status, "已复现");
  assert.deepEqual(knight.lines, ["「终末之骑士」的效果“从卡组把1只暗属性怪兽送去墓地”进了连锁，是因为复现的操作步骤对引擎“是否发动”的询问回答了发动："
    + "这是步骤的选择，不是引擎自动发动；这一步之后我方的 1 次发动或连锁的机会里没有再列出它"]);
  assert.doesNotMatch(knight.text, AUTOMATIC);
  // the control: a mandatory trigger that is the only candidate
  const witch = real("P03", "patched");
  assert.deepEqual(witch.lines, ["引擎没有询问对方，直接把「黑森林的魔女」的效果“卡组检索”放上了连锁（必发效果是这样处理的）"]);
  // one replay, three activations: picked in the Main Phase (a zone prompt in between), a mandatory effect a
  // step put in order, and the mandatory effect that was left
  assert.deepEqual(real("P19", "patched").lines, [
    "「雷击」的效果进了连锁，是因为复现的操作步骤在主要阶段选择了发动它：这是步骤的选择，不是引擎自动发动；这一步之后我方的 1 次发动或连锁的机会里没有再列出它",
    "「寻你海豚」的效果“卡组送墓”是必须发动的效果：引擎让对方在同时要发动的效果里选处理顺序，复现的操作步骤选了它；这一步之后对方的 1 次发动或连锁的机会里没有再列出它",
    "引擎没有询问对方，直接把「黑森林的魔女」的效果“卡组检索”放上了连锁（必发效果是这样处理的）"]);
});

test("real engine, as deployed: it cannot tell who started an activation, and the section does not guess", () => {
  for (const id of ["1-optional", "P03", "P19"]) {
    const shown = real(id, "deployed");
    assert.ok(shown.lines.length, id);
    for (const line of shown.lines) {
      assert.ok(line.endsWith(UNATTRIBUTED), `${id}: ${line}`);
      assert.doesNotMatch(line, AUTOMATIC, id);
    }
  }
});

test("real engine: one check point with a result and one without, in the same part, is 部分复现 on either engine", () => {
  const undecided = "我方在主要阶段1有过一次「救祓少女圣母悼歌」的发动机会，但引擎没有说明那是这张卡的哪个效果，所以看不出所检查的那个效果能否发动";
  for (const engine of ["deployed", "patched"]) {
    const mixed = real("2-mixed", engine);
    assert.equal(mixed.status, "部分复现", engine);
    assert.deepEqual(mixed.lines, ["我方在主要阶段1可以选择「发动救祓少女圣母悼歌」", undecided], engine);
    const alone = real("2-alone", engine);
    assert.equal(alone.status, NO_ANSWER_STATUS, engine);
    assert.deepEqual(alone.lines, [undecided], engine);
  }
});

test("real engine: the card was asked about, for another effect; the section says so instead of \"no inquiry about this card\"", () => {
  for (const id of ["3-other-lookahead", "3-other-answer"]) {
    const shown = real(id, "patched");
    assert.equal(shown.status, "已复现", id);
    assert.deepEqual(shown.lines, ["我方在主要阶段1没有被问到所检查的那个关于「珠泪哀歌族·梅洛人鱼」的询问"
      + "（同一段过程里，这张卡在别处出现过：引擎问过我方是否发动怪兽区的珠泪哀歌族·梅洛人鱼，问的是它的另一个效果）"], id);
    assert.doesNotMatch(shown.text, /没有出现与「珠泪哀歌族·梅洛人鱼」有关的询问/u, id);
  }
  // the control: the inquiry that was asked for
  assert.deepEqual(real("3-same", "patched").lines, ["我方在主要阶段1可以选择「发动珠泪哀歌族·梅洛人鱼」"]);
});

test("real engine: a number that is not the effect's is not the effect, whether it is 0, 221 or another effect's", () => {
  const offer = "（同一段过程里，这张卡在别处出现过：引擎问过我方是否发动怪兽区的终末之骑士，问的是它的效果“从卡组把1只暗属性怪兽送去墓地”）";
  for (const id of ["5-probe-0", "5-probe-221"]) {
    assert.deepEqual(real(id, "patched").lines, [`我方在主要阶段1没有出现所检查的「终末之骑士」那个效果的发动机会${offer}`], id);
  }
  const label = "（引擎给出的是这张卡的效果：“从卡组把1只暗属性怪兽送去墓地”）";
  assert.deepEqual(real("5-probe-463765296", "patched").lines, [`我方在主要阶段1可以选择「发动终末之骑士」${label}`]);
  // asked for as the yes/no prompt 221 itself: found, and what it was for is said
  assert.deepEqual(real("5-prompt-221", "patched").lines, [`我方在主要阶段1可以选择「发动终末之骑士」${label}`]);
  const tomato = real("P13", "patched").lines[0];
  assert.match(tomato, /没有出现所检查的「杀人番茄」那个效果的发动机会（同一段过程里，这张卡在别处出现过：伤害步骤结束时，引擎问过对方是否发动墓地的杀人番茄，问的是它的效果“特殊召唤”）$/u);
  // the deployed engine cannot say which effect that offer was for: no result, and no claim
  const before = real("P13", "deployed");
  assert.equal(before.status, NO_ANSWER_STATUS);
  assert.match(before.lines[0], /有过一次「杀人番茄」的发动机会，但引擎没有说明那是这张卡的哪个效果/u);
});

test("real engine: a condition the engine cannot be held to is refused, or at least never read as a result", () => {
  const refused = real("4-summon-0", "patched");
  assert.equal(refused.status, "未复现");
  assert.match(refused.reason, /不符合引擎的格式（检查点），引擎没有运行/u);
  // the deployed engine runs it; it marks the answer as card level only, which is not a result here
  const before = real("4-summon-0", "deployed");
  assert.equal(before.status, NO_ANSWER_STATUS);
  // nothing of the kind the check point looks at came up: the reason says where the card was shown instead
  const elsewhere = real("P20", "patched");
  assert.equal(elsewhere.status, "未复现");
  assert.equal(elsewhere.reason, "要看的这段过程里我方一次也没有得到发动或连锁的机会，所以看不出「禁忌的一滴」能否发动"
    + "（同一段过程里，这张卡在别处出现过：我方主要阶段的可选操作里有「盖放手卡的禁忌的一滴」）。");
});

// -----------------------------------------------------------------------------------------------------------
// Every sentence that denies or attributes something, against a record where one more fact makes it false.
// -----------------------------------------------------------------------------------------------------------

const CARD = 9100001, OTHER = 9100002;
const EFFECT = CARD * 16 + 1, OTHER_EFFECT = CARD * 16 + 2;
const cards = [{ code: CARD, cid: "1", engineName: "测试龙", mentionedAs: [],
  engine: { effect_descs: [{ desc: EFFECT, text: "特殊召唤" }, { desc: OTHER_EFFECT, text: "抽1张卡" }] } },
{ code: OTHER, cid: "2", engineName: "测试兵", mentionedAs: [] }];
const yesNoOptions = [{ id: 0, cmd: "yes", answer: true }, { id: 1, cmd: "no", answer: false }];
const window = (decision, kind, options, containsTarget, extra = {}) => ({ decision, kind, phase: "main1", hint: null, options,
  contains_target: containsTarget, ...extra });
const activation = (desc, extra = {}) => ({ id: 0, cmd: "chain", card: CARD, name: "测试龙", controller: 0, from: "mzone", seq: 0, desc,
  ...(desc === EFFECT ? { desc_text: "特殊召唤" } : desc === OTHER_EFFECT ? { desc_text: "抽1张卡" } : {}), ...extra });
const offer = (decision, containsTarget, extra = {}) => window(decision, "effect_yn", yesNoOptions, containsTarget,
  { card: { card: CARD, name: "测试龙", controller: 0, from: "mzone", seq: 0 }, desc: 221, activation_offer: true, ...extra });

// One check point as the engine returns it, on a replay that ran to its end.
function line(probe, { status = "replayed" } = {}) {
  const full = { index: 0, after: 1, player: 0, decision_kind: "chain", windows: [], ambiguous: false, ...probe };
  const decisions = full.windows.map((item) => ({ decision: { index: item.decision, kind: item.kind, player: 0, phase: "main1", turn: 1,
    turn_player: 0, options: item.options }, by: "pass", choice: "pass", log_pos: 0 }));
  const engine = status === "replayed" ? { status, reason_code: null, failure: null, probes: [full], decisions, log: [] }
    : { status: "not_reproduced", reason_code: "action_mismatch", failure: { reason: "probe_not_reached", probes: [0] }, probes: [full], decisions, log: [] };
  const shown = page({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", quoted_span: "", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: null, engine }] }] });
  return { ...shown, line: shown.lines[0] || shown.reason };
}
const ALSO = "（同一段过程里，这张卡在别处出现过：";

test("\"the engine activated it by itself\" needs the engine's word that nobody chose it", () => {
  const auto = (extra) => line({ target: { card: CARD }, result: "present_auto", auto_desc: EFFECT, ...extra }).line;
  assert.equal(auto({ automatic: true }), "引擎没有询问我方，直接把「测试龙」的效果“特殊召唤”放上了连锁（必发效果是这样处理的）");
  // nearly the same record without that word (an engine before 2026-11-30; or an activation it could not attribute)
  assert.equal(auto({}), `「测试龙」的效果“特殊召唤”${UNATTRIBUTED}`);
  // put on the chain by another effect while that effect was resolved: not a mandatory effect
  const during = auto({ automatic: true, during_resolution: true });
  assert.equal(during, "「测试龙」的效果“特殊召唤”是在另一个效果处理的过程中被直接发动的，引擎没有就这次发动询问我方");
  assert.doesNotMatch(during, /必发/u);
  // a step chose it: said as the step's choice, with how it chose
  const chosen = (kind, extra = {}) => line({ target: { card: CARD }, result: "present_chosen", auto_desc: EFFECT,
    chosen: { step: 2, decision: 5, kind, ...extra } }).line;
  assert.equal(chosen("effect_yn"), "「测试龙」的效果“特殊召唤”进了连锁，是因为复现的操作步骤对引擎“是否发动”的询问回答了发动：这是步骤的选择，不是引擎自动发动");
  assert.match(chosen("chain"), /是因为复现的操作步骤在发动或连锁的机会里选了它：这是步骤的选择，不是引擎自动发动$/u);
  assert.match(chosen("idle"), /是因为复现的操作步骤在主要阶段选择了发动它：/u);
  assert.match(chosen("battle"), /是因为复现的操作步骤在战斗阶段选择了发动它：/u);
  // a mandatory effect a step put in order is mandatory, and is not called the step's free choice
  const forced = chosen("chain", { forced: true });
  assert.equal(forced, "「测试龙」的效果“特殊召唤”是必须发动的效果：引擎让我方在同时要发动的效果里选处理顺序，复现的操作步骤选了它");
  assert.doesNotMatch(forced, /步骤的选择，不是/u);
  // "not listed again after that step" only when there was something to be listed in
  const later = line({ target: { card: CARD }, result: "present_chosen", auto_desc: EFFECT, chosen: { step: 2, decision: 5, kind: "effect_yn" },
    windows: [window(7, "chain", [], false), window(8, "chain", [], false)] }).line;
  assert.match(later, /；这一步之后我方的 2 次发动或连锁的机会里没有再列出它$/u);
  // an activation without an effect number, when one effect was asked about: no result, in every form
  for (const result of ["present_auto", "present_chosen"]) {
    const unknown = line({ target: { card: CARD, desc: EFFECT }, result, auto_desc: 0, card_level_only: true, automatic: true,
      chosen: { step: 2, decision: 5, kind: "chain" } });
    assert.equal(unknown.status, NO_ANSWER_STATUS, result);
    assert.match(unknown.line, /但引擎没有说明(发动的)?是哪个效果，所以看不出是不是所检查的那个$/u, result);
  }
  // these results are about activations on the chain: for a yes/no check point they decide nothing
  for (const result of ["present_auto", "present_chosen"]) {
    assert.equal(line({ target: { card: CARD }, decision_kind: "effect_yn", result, auto_desc: EFFECT, automatic: true }, { status: "failed" }).status, "未复现");
  }
});

test("\"not offered\" is said of the target as it was written: the card, where it is, which effect, which command", () => {
  const empty = [window(5, "chain", [], false)];
  const absent = (target, extra = {}) => line({ target, result: "absent", windows: empty, ...extra }).line;
  assert.equal(absent({ card: CARD }), "我方在主要阶段1没有出现「测试龙」的发动机会");
  // the effect: by the text the card's own strings give it, else as "the one that was checked"
  assert.equal(absent({ card: CARD, desc: EFFECT }), "我方在主要阶段1没有出现「测试龙」的效果“特殊召唤”的发动机会");
  assert.equal(absent({ card: CARD, desc: CARD * 16 + 9 }), "我方在主要阶段1没有出现所检查的「测试龙」那个效果的发动机会");
  // 0 names an effect too (the one the script gave no description)
  assert.equal(absent({ card: CARD, desc: 0 }), "我方在主要阶段1没有出现所检查的「测试龙」那个效果的发动机会");
  // the place
  assert.equal(absent({ card: CARD, from: "grave" }), "我方在主要阶段1没有出现墓地的「测试龙」的发动机会");
  assert.equal(absent({ card: CARD, controller: 1, from: "mzone", seq: 2 }), "我方在主要阶段1没有出现对方怪兽区第 3 格的「测试龙」的发动机会");
  assert.equal(absent({ card: CARD, from: "grave", desc: CARD * 16 + 9 }), "我方在主要阶段1没有出现所检查的「测试龙」（墓地的那张）那个效果的发动机会");
  // the menu of the Main Phase is one kind of chance: a sentence about it says so
  const menu = (target, options = []) => line({ target, decision_kind: "idle", result: "absent", windows: [window(5, "idle", options, false)] }).line;
  assert.equal(menu({ card: CARD, cmd: "activate" }), "我方在主要阶段1的可选操作里没有出现「测试龙」的发动机会");
  assert.equal(menu({ card: CARD }), "我方在主要阶段1的可选操作里没有出现「测试龙」");
  assert.equal(menu({ card: CARD, cmd: "summon" }), "我方在主要阶段1没有出现「通常召唤测试龙」的选项");
  assert.equal(menu({ card: CARD, cmd: "attack", from: "mzone" }), "我方在主要阶段1没有出现「以怪兽区的测试龙攻击」的选项");
});

test("a sentence that says the target was not there is followed by where else the card was shown", () => {
  const absent = (probe) => line({ result: "absent", ...probe }).line;
  // (the engine's same_card) another effect in the same chance; the Main Phase menu; the other player; an activation
  const sameCard = [
    { decision: 5, kind: "chain", player: 0, options: [{ cmd: "chain", controller: 0, from: "mzone", seq: 0, desc: OTHER_EFFECT, desc_text: "抽1张卡" }] },
    { decision: 6, kind: "idle", player: 0, options: [{ cmd: "summon", controller: 0, from: "hand", seq: 0 }] },
    { decision: 7, kind: "chain", player: 1, at: "damage_calc", options: [{ cmd: "chain", controller: 1, from: "hand", seq: 0, desc: EFFECT, desc_text: "特殊召唤" }] },
    { event: "chaining", player: 0, desc: OTHER_EFFECT, desc_text: "抽1张卡", from: "mzone", seq: 0, origin: "automatic" },
  ];
  const withAll = absent({ target: { card: CARD, desc: EFFECT }, windows: [window(5, "chain", [activation(OTHER_EFFECT)], false)], same_card: sameCard });
  assert.equal(withAll, `我方在主要阶段1没有出现「测试龙」的效果“特殊召唤”的发动机会${ALSO}`
    + "我方发动或连锁的机会里有「发动怪兽区的测试龙的效果“抽1张卡”」；我方主要阶段的可选操作里有「通常召唤手卡的测试龙」；"
    + "伤害计算时，对方发动或连锁的机会里有「发动手卡的测试龙的效果“特殊召唤”」等）");
  // an engine before same_card: read from the chances that did not list the target
  const derived = absent({ target: { card: CARD, desc: EFFECT }, windows: [window(5, "chain", [activation(OTHER_EFFECT)], false)] });
  assert.equal(derived, `我方在主要阶段1没有出现「测试龙」的效果“特殊召唤”的发动机会${ALSO}我方发动或连锁的机会里有「发动怪兽区的测试龙的效果“抽1张卡”」）`);
  // the engine's yes/no offer that turned out to be for another effect: known from the answer or a second duel
  const offered = { card: CARD, desc: OTHER_EFFECT, desc_text: "抽1张卡", source: "lookahead" };
  const lost = absent({ target: { card: CARD, desc: EFFECT }, windows: [offer(5, false, { offered })] });
  assert.equal(lost, `我方在主要阶段1没有出现「测试龙」的效果“特殊召唤”的发动机会${ALSO}引擎问过我方是否发动怪兽区的测试龙，问的是它的效果“抽1张卡”）`);
  // ... or not known at all (asked about the copy somewhere else, nobody looked it up)
  const unknown = absent({ target: { card: CARD, from: "grave" }, windows: [offer(5, false)] });
  assert.equal(unknown, `我方在主要阶段1没有出现墓地的「测试龙」的发动机会${ALSO}引擎问过我方是否发动怪兽区的测试龙，那次询问没有说明是哪个效果）`);
  // a yes/no check point: the inquiry it named did not come, another one about the card did (the review's case)
  const asked = (probe) => absent({ decision_kind: "effect_yn", ...probe });
  assert.equal(asked({ target: { card: CARD, desc: EFFECT }, windows: [offer(5, false, { offered })] }),
    `我方在主要阶段1没有被问到所检查的那个关于「测试龙」的询问${ALSO}引擎问过我方是否发动怪兽区的测试龙，问的是它的效果“抽1张卡”）`);
  const question = window(5, "effect_yn", yesNoOptions, false, { card: { card: CARD, name: "测试龙", controller: 0, from: "mzone", seq: 0 },
    desc: OTHER_EFFECT, desc_text: "是否把[%ls]特殊召唤？" });
  assert.equal(asked({ target: { card: CARD, desc: EFFECT }, windows: [question] }),
    `我方在主要阶段1没有被问到所检查的那个关于「测试龙」的询问${ALSO}引擎就这张卡问过我方「是否把测试龙特殊召唤？」）`);
  // nothing else of the card: nothing is added, and the sentence still says what it looked for
  assert.equal(asked({ target: { card: CARD }, windows: [window(5, "effect_yn", yesNoOptions, false,
    { card: { card: OTHER, name: "测试兵", controller: 0, from: "mzone", seq: 0 }, desc: 221, activation_offer: true })] }),
  "我方在主要阶段1没有被问到关于「测试龙」的是/否询问");
  assert.equal(asked({ target: { card: CARD, cmd: "activate" }, windows: [question] }),
    `我方在主要阶段1没有被问到关于「测试龙」的发动询问${ALSO}引擎就这张卡问过我方「是否把测试龙特殊召唤？」）`);
  // a check point that was never reached says the same
  const unreached = line({ target: { card: CARD }, decision_kind: "effect_yn", result: "not_reached",
    same_card: [{ decision: 5, kind: "chain", player: 0, options: [{ cmd: "chain", controller: 0, from: "mzone", seq: 0, desc: EFFECT, desc_text: "特殊召唤" }] }] },
  { status: "failed" });
  assert.equal(unreached.reason, `要看的这段过程里我方一次也没有被询问是否发动效果，所以看不出「测试龙」能否发动${ALSO}我方发动或连锁的机会里有「发动怪兽区的测试龙的效果“特殊召唤”」）。`);
  // an effect whose strings the card does not have: "another effect", for an option and for an offer alike
  const plain = (desc) => absent({ target: { card: CARD, desc: EFFECT }, windows: [window(5, "chain", [activation(desc)], false)] });
  assert.match(plain(CARD * 16 + 7), /里有「发动怪兽区的测试龙的另一个效果」）$/u);
  const unlabelled = { card: CARD, desc: CARD * 16 + 7, desc_text: null, source: "answer" };
  assert.match(absent({ target: { card: CARD, desc: EFFECT }, windows: [offer(5, false, { offered: unlabelled })] }),
    /引擎问过我方是否发动怪兽区的测试龙，问的是它的另一个效果）$/u);
  // the offer's effect has no description at all, or the check point named no effect: only "one of its effects"
  assert.match(absent({ target: { card: CARD, from: "grave" }, windows: [offer(5, false, { offered: unlabelled })] }),
    /引擎问过我方是否发动怪兽区的测试龙，问的是它的一个引擎没有给出说明的效果）$/u);
  // a result that is there gets no such tail
  const present = line({ target: { card: CARD }, result: "present", windows: [window(5, "chain", [activation(EFFECT)], true)], same_card: sameCard }).line;
  assert.equal(present, "我方在主要阶段1可以选择「发动测试龙」（引擎给出的是这张卡的效果：“特殊召唤”）");
});

test("a card that could only be summoned or set: said as that, with where else it was shown", () => {
  const summon = { id: 0, cmd: "summon", card: CARD, name: "测试龙", controller: 0, from: "hand", seq: 0 };
  const menu = line({ target: { card: CARD }, decision_kind: "idle", result: "present", windows: [window(5, "idle", [summon], true)],
    same_card: [{ decision: 7, kind: "chain", player: 0, options: [{ cmd: "chain", controller: 0, from: "hand", seq: 0, desc: EFFECT, desc_text: "特殊召唤" }] }] }).line;
  assert.equal(menu, `我方在主要阶段1可以选择「通常召唤测试龙」，没有出现「发动测试龙」的选项${ALSO}我方发动或连锁的机会里有「发动手卡的测试龙的效果“特殊召唤”」）`);
});

test("\"not among the engine's options\" is said only when that is what did not fit", () => {
  // a step the engine could not take: the reason line
  const stopped = (step, decision) => page({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", quoted_span: "", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: null,
      actions: { setup: [step], probes: [] },
      engine: { status: "not_reproduced", reason_code: "action_mismatch", probes: [], decisions: [], log: [],
        failure: { reason: "not_found", step: 0, step_spec: step, decision: { index: 3, player: 0, phase: "main1", ...decision } } } }] }] }).reason;
  const listed = (desc) => ({ kind: "idle", options: [{ id: 0, cmd: "activate", card: CARD, name: "测试龙", controller: 0, from: "mzone", seq: 0, desc }] });
  const activate = { player: 0, decision: "idle", choose: { cmd: "activate", card: CARD, desc: EFFECT } };
  // the card's activation is listed without a description: the engine cannot say it is not the effect the step named
  assert.match(stopped(activate, listed(0)), /这一步时走不下去了：引擎列出了这张卡的发动，但没有说明是哪个效果，没法确认是不是这一步点名的那个（可选：.+）。$/u);
  // listed with another effect's description, or the step named no effect: it is not among the options
  assert.match(stopped(activate, listed(OTHER_EFFECT)), /这一步时走不下去了：引擎给出的选项里没有这一项（可选：.+）。$/u);
  assert.match(stopped({ player: 0, decision: "idle", choose: { cmd: "summon", card: CARD } }, listed(0)), /引擎给出的选项里没有这一项/u);
  // a yes/no always offers yes and no: what did not fit is the question
  const answer = { player: 0, decision: "yesno", choose: { answer: true, card: CARD } };
  const asked = stopped(answer, { kind: "yesno", desc: OTHER * 16 + 1, options: yesNoOptions });
  assert.match(asked, /这一步时走不下去了：引擎这时问的是另一个是\/否问题，和这一步写的卡或询问对不上。$/u);
  assert.doesNotMatch(asked, /选项里没有这一项/u);
  // a zone asked for another card: the zone the step wrote may well be on offer
  const zone = { player: 0, zone: "mzone", seq: 0 };
  const placing = { kind: "select_place", card: { card: OTHER, name: "测试兵" }, options: [{ id: 0, cmd: "place", place: zone }] };
  const placed = stopped({ player: 0, decision: "select_place", choose: { place: zone, card: CARD } }, placing);
  assert.match(placed, /这一步时走不下去了：引擎这时是在为「测试兵」选择区域，不是这一步写的那张卡/u);
  assert.doesNotMatch(placed, /选项里没有这一项/u);
  // the same prompt for the card the step named, with a zone that is not offered: that is "not among the options"
  assert.match(stopped({ player: 0, decision: "select_place", choose: { place: { ...zone, seq: 4 }, card: OTHER } }, placing), /引擎给出的选项里没有这一项/u);
});
