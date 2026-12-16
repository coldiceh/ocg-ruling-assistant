// 2026-11-30: questions that name no card (a rule, a mechanism, a whole class of cards) are reproduced too.
// The planner chooses example cards itself; a card it refers to by name is looked up by that exact name; a
// name the main answer could not place goes to the planner instead of ending the reproduction; a branch
// that points at nothing is sent to the one repair round.
// The engine answers in tests/fixtures/engine-mechanism-2026-11-30.json were recorded from local ocg-sim-core
// checkouts (the deployed commit, the patched one, and the patched one on MyCard's newer sources); only the
// planner call is replaced by a written plan.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MECHANISM_CARD_CODES, PLANNER_INSTRUCTIONS, REASON_CODES, TOOL_CARD_CODES } from "../backend/engineRepro/plannerPrompt.mjs";
import { NO_CHECK_POINT, cardCatalog, identityFromCardResolution, planCardNames, pointsAtSomething, runEngineReproduction, withCardNumbers } from "../backend/engineRepro/reproduce.mjs";
import { preparePlannerContext } from "../backend/engineRepro/plannerContext.mjs";
import { engineReproConciseText, engineReproDigest } from "../backend/engineRepro/concise.mjs";
import { normalizeCardKey } from "../backend/ragCardExtractor.mjs";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/engine-mechanism-2026-11-30.json", import.meta.url), "utf8"));
const NO_CARDS = { resolved: [], unresolved: [], groupMentions: [] };
const sectionOf = (record) => engineReproConciseText(engineReproDigest(record));
const recorded = (name) => async (op, body) => {
  const response = FIXTURE.calls[name][JSON.stringify([op, body])];
  assert.ok(response, `${name}: no recorded engine answer for ${op} ${JSON.stringify(body).slice(0, 120)}`);
  return structuredClone(response);
};
const completed = (value) => ({ status: "completed", outputText: typeof value === "string" ? value : JSON.stringify(value) });

// What each recorded section has to say (the engine's own result for the mechanism the question asks about).
const SAYS = {
  "miss-timing": [/假设「被解放送去墓地」：解放后有没有发动机会——我方在主要阶段1没有出现「代打蝗虫」的发动机会/u,
    /假设「对照：被「黑洞」破坏送去墓地」：破坏后有没有发动机会——我方在主要阶段1（连锁处理完毕后）可以选择「发动代打蝗虫」/u,
    /子问题 2「“……的场合可以发动”的呢」：解放后有没有发动机会——我方在主要阶段1可以选择「发动触发器冻结妖」/u,
    /假设：用「代打蝗虫」充当“时”的任意诱发效果/u],
  "damage-step": [/我方在伤害步骤开始时没有出现「月之书」的发动机会/u, /我方在伤害步骤开始时可以选择「发动收缩」/u],
  ash: [/子问题 1「对一张只是从墓地特殊召唤怪兽的魔法卡」：对方有没有发动手坑的机会——对方在我方主要阶段1（连锁 1 处理前）没有出现「灰流丽」的发动机会/u,
    /子问题 2「对抽卡的魔法呢」：对方有没有发动手坑的机会——对方在我方主要阶段1（连锁 1 处理前）可以选择「发动灰流丽」/u],
  // the card offered only once the chain had resolved: the earlier chance that listed another card is said too
  counter: [/我方在主要阶段1（连锁处理完毕后）可以选择「发动旋风」（在这之前，我方在主要阶段1（连锁 2 处理前）也有过发动或连锁的机会，当时列出的是「神之宣告」，没有它）/u,
    /我方在主要阶段1（连锁 2 处理前）可以选择「发动神之宣告」/u],
  "by-name": [/对方的「神之宣告」在墓地（破坏，从场上送去墓地）/u, /假设：用「ハーピィの羽根帚」充当全部破坏的魔法/u],
  damage: [/基本分 我方 8000（没有变化），对方 8000→6500/u],
};

test("questions that name no card are reproduced on the deployed, the patched and the upgraded engine", async () => {
  // deployed: the engine in production on 2026-11-30; patched: with the replay fixes of 2026-11-29/30; next: the
  // patched engine on MyCard's sources of 2026-11-30 (the pending daily sync: newer core, scripts and card database)
  assert.deepEqual(Object.keys(FIXTURE.engines), ["deployed", "patched", "next"]);
  for (const name of Object.keys(FIXTURE.engines)) {
    for (const item of FIXTURE.cases) {
      const calls = [];
      const record = await runEngineReproduction({ question: item.question, identity: NO_CARDS, cardsById: new Map(),
        cidMap: FIXTURE.cidMap, catalog: cardCatalog(FIXTURE.catalog, normalizeCardKey), engine: recorded(name), clock: () => 0,
        modelCall: async (options) => { calls.push(options); return completed(item.plan); } });
      const label = `${name}/${item.id}`;
      // the planner is called (until 2026-11-30 such a question ended as 不适用 / no_card_mentioned before it)
      assert.equal(record.preStatus, undefined, label);
      assert.equal(record.cardless, true, label);
      assert.deepEqual(calls.map((call) => call.stage), ["plan"], `${label}: one planner call, no repair`);
      assert.match(calls[0].input, /## 题目中的卡（身份已确认）\n（题目没有点名具体的卡：按“题目没有点名卡时”一节由你选卡）/u, label);
      assert.match(calls[0].input, /## 机制示例卡\n\{"code":78010363,"name":"黑森林的魔女"/u, label);
      assert.equal(record.summary.status, "已复现", label);
      const text = sectionOf(record);
      assert.equal(text, FIXTURE.expected[name][item.id].text, label);
      assert.match(text, /^【ygopro 引擎复现（实验性）】已复现\n/u, label);
      for (const pattern of SAYS[item.id]) assert.match(text, pattern, label);
    }
  }
  // a card written by its Japanese name is the engine's card of that name
  const byName = await runEngineReproduction({ question: "q", identity: NO_CARDS, cardsById: new Map(), cidMap: FIXTURE.cidMap,
    catalog: cardCatalog(FIXTURE.catalog, normalizeCardKey), engine: recorded("patched"), clock: () => 0,
    modelCall: async () => completed(FIXTURE.cases.find((item) => item.id === "by-name").plan) });
  assert.deepEqual(byName.namedCards, [{ written: "ハーピィの羽根帚", code: 18144506, name: "鹰身女妖的羽毛扫" }]);
  assert.deepEqual(byName.subQuestions[0].branches[0].scenario.players[0].hand, [18144506]);
});

test("every example card is in the engine's pool with a script, on every engine version", () => {
  assert.equal(new Set(MECHANISM_CARD_CODES).size, MECHANISM_CARD_CODES.length);
  assert.ok(MECHANISM_CARD_CODES.every((code) => !TOOL_CARD_CODES.includes(code)), "no card is listed twice");
  for (const name of Object.keys(FIXTURE.engines)) {
    const cards = FIXTURE.calls[name][JSON.stringify(["cards", { codes: [...MECHANISM_CARD_CODES], with_text: true }])]?.cards;
    assert.equal(cards?.length, MECHANISM_CARD_CODES.length, `${name}: the recorded list is the current list`);
    for (const card of cards) {
      assert.equal(card.exists, true, `${name}: ${card.code}`);
      const vanilla = card.types.includes("怪兽") && card.types.includes("通常");
      const noEffect = card.types.includes("怪兽") && !card.types.includes("效果");
      assert.ok(card.script !== null || vanilla || noEffect, `${name}: ${card.name} has a script`);
      assert.ok(typeof card.text === "string" && card.text, `${name}: ${card.name} has engine text`);
    }
  }
});

test("planner prompt: no question is turned away for naming no card", () => {
  assert.deepEqual([...REASON_CODES], ["pure_rule", "tournament_policy", "ruleset_version"]);
  assert.match(PLANNER_INSTRUCTIONS, /默认都要复现（applicable）/u);
  assert.match(PLANNER_INSTRUCTIONS, /题目没有点名具体的卡——问的是一条规则或一个机制.*同样要复现：由你选卡/u);
  assert.match(PLANNER_INSTRUCTIONS, /## 题目没有点名卡时（规则题、机制题、问一类卡的题）/u);
  assert.match(PLANNER_INSTRUCTIONS, /题目问一整类或一整个字段的卡时，从这一类里选一张有代表性的卡来演示/u);
  assert.match(PLANNER_INSTRUCTIONS, /选了哪张卡、充当题目里的什么，在 assumptions 里逐张写明/u);
  // the two rules of 2026-10-16 that turned such questions away are gone
  assert.doesNotMatch(PLANNER_INSTRUCTIONS, /archetype_level|不要挑一张卡代表整个字段|只问一条规则或术语，不针对具体卡的具体局面/u);
  // pure_rule is what is left of it: nothing to do and nothing to observe
  assert.match(PLANNER_INSTRUCTIONS, /pure_rule：题目里没有任何能在对局里做出来的动作，也没有能观察的结果/u);
  // other cards are written by name; the planner no longer has to know card numbers
  assert.match(PLANNER_INSTRUCTIONS, /在要写卡号的位置直接写卡名字符串/u);
  assert.doesNotMatch(PLANNER_INSTRUCTIONS, /extra_cards/u);
  // every branch points at something
  assert.match(PLANNER_INSTRUCTIONS, /每个分支至少要有一个观察点：actions\.probes、select_probes、result_cards、result_lp 四者至少写一项/u);
  assert.match(PLANNER_INSTRUCTIONS, /"result_cards":\[\],"result_lp":false,"select_probes":\[\]/u);
});

// ---- unit level (a scripted engine) -------------------------------------------------------------------
const ASH = 14558127;
const ashIdentity = { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }], unresolved: [], groupMentions: [] };
const ashCards = new Map([["12950", { name: "灰流丽", effectText: "①：……" }]]);
const fact = (code, extra = {}) => ({ code, exists: true, name: `卡${code}`, types: ["怪兽", "效果"], script: "stable", text: "文", effect_descs: [], ...extra });
function scripted({ names = {}, cards = {}, reproduce = null, log = [] } = {}) {
  return async (op, body) => {
    log.push({ op, body });
    if (op === "cards") return { cards: body.codes.map((code) => cards[code] || fact(code, code === ASH ? { name: "灰流丽" } : {})) };
    if (op === "related") return { related: [] };
    if (op === "names") return { names: Object.fromEntries(body.names.map((name) => [name, names[name] || []])) };
    if (op === "reproduce") return { result: reproduce ? reproduce(body) : { status: "replayed", probes: [], rendered_zh: "【引擎复现】", scenario: body.scenario } };
    throw new Error(`unexpected engine op ${op}`);
  };
}
const branch = (id, extra = {}) => ({ id, assumption: null, observe: "看结果", scenario: { first_player: 0, players: [{ hand: [ASH] }, {}] },
  actions: { setup: [] }, result_lp: true, ...extra });
const planOf = (branches, extra = {}) => ({ applicability: "applicable", reason_code: null, quoted_span: "q", what_not_why: false, assumptions: [],
  sub_questions: [{ id: "q1", quoted_span: "q", unrepresentable: null, branches }], ...extra });
const run = (outputs, { identity = ashIdentity, engine = scripted(), catalog = null, cidMap = { 12950: ASH }, calls = [] } = {}) =>
  runEngineReproduction({ question: "q", identity, cardsById: ashCards, cidMap, catalog, engine, clock: () => 0,
    modelCall: async (options) => { calls.push(options); return completed(outputs[options.stage]); } });

test("a name the main answer could not place goes to the planner; a card without a card number still ends it", async () => {
  const identity = { ...ashIdentity, unresolved: [{ input: "兔子", reason: "not_found" }, { input: "兔子", reason: "not_found" }] };
  // the planner cannot tell which card it is: only the part that needs it is given up, in the planner's own words
  const calls = [];
  const gaveUp = await run({ plan: planOf([branch("b1")], { sub_questions: [
    { id: "q1", quoted_span: "灰流丽", unrepresentable: null, branches: [branch("b1")] },
    { id: "q2", quoted_span: "兔子", unrepresentable: "题目里的“兔子”没认出是哪张卡", branches: [] }] }) }, { identity, calls });
  assert.deepEqual(gaveUp.unresolvedNames, ["兔子"]);
  assert.match(calls[0].input, /## 没能确认身份的名称\n\["兔子"\]\n/u);
  assert.doesNotMatch(calls[0].input, /## 机制示例卡/u, "the question names a card: the example cards are not offered");
  assert.equal(gaveUp.preStatus, undefined);
  assert.equal(gaveUp.summary.status, "部分复现");
  assert.match(sectionOf(gaveUp), /题目里的“兔子”没认出是哪张卡/u);
  // the planner is sure which card it is: it writes that card's name, and the name is looked up
  const sure = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: [ASH] }, { hand: ["幽鬼兔"] }] } })],
    { assumptions: ["把题面的「兔子」当作「幽鬼兔」"] }) }, { identity, engine: scripted({ names: { 幽鬼兔: [59438930] }, cards: { 59438930: fact(59438930, { name: "幽鬼兔" }) } }) });
  assert.equal(sure.summary.status, "已复现");
  assert.deepEqual(sure.namedCards, [{ written: "幽鬼兔", code: 59438930, name: "幽鬼兔" }]);
  assert.deepEqual(sure.subQuestions[0].branches[0].scenario.players[1].hand, [59438930]);
  assert.deepEqual(sure.plan.assumptions, ["把题面的「兔子」当作「幽鬼兔」"]);
  // only unplaced names and no card: still a question for the planner, with the example cards
  const calls2 = [];
  await run({ plan: planOf([branch("b1")]) }, { identity: { resolved: [], unresolved: [{ input: "兔子" }], groupMentions: [] }, calls: calls2 });
  assert.match(calls2[0].input, /## 没能确认身份的名称\n\["兔子"\]/u);
  assert.doesNotMatch(calls2[0].input, /题目没有点名具体的卡：按/u);
  assert.match(calls2[0].input, /## 机制示例卡/u);
  // a card the main answer placed but ygopro has no number for: the engine cannot run it, no planner call
  const calls3 = [];
  const unmapped = await run({}, { identity, cidMap: {}, calls: calls3 });
  assert.equal(calls3.length, 0);
  assert.deepEqual([unmapped.summary.status, unmapped.summary.reasonCodes], ["未复现", ["identity"]]);
  assert.deepEqual(unmapped.preStatus.unmapped, ["灰流丽"]);
});

test("a name the main answer could not place that is a card of the engine's library is a card of the question", async () => {
  // MyCard's pre-release cards: the engine carries them, the main answer's card list (released cards) does not
  const PRE = 101308014;
  const library = { names: { "皮呐·噗尼克": [PRE], 两张卡同名: [701, 702], 没脚本的卡: [600], 灰流丽的别称: [ASH] },
    cards: { [PRE]: fact(PRE, { name: "皮呐·噗尼克", script: "prerelease", level: 8, atk: 0, def: 3000, attribute: "地", race: "幻想魔",
      text: "这个卡名的①的效果1回合只能使用1次。\r\n①：这张卡在手卡·墓地存在的场合才能发动。" }),
    701: fact(701, { name: "两张卡同名" }), 702: fact(702, { name: "两张卡同名" }), 600: fact(600, { name: "没脚本的卡", script: null }) } };
  const catalog = cardCatalog([{ id: "12950", name: "灰流うらら", cnName: "灰流丽" }, { id: "77", name: "主回答卡表里有的名字" }], normalizeCardKey);
  const unresolved = (...names) => ({ ...ashIdentity, unresolved: names.map((item) => (typeof item === "string" ? { input: item, reason: "not_found" } : item)) });

  const calls = [], log = [];
  const record = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: [ASH, PRE] }, {}] } })]) },
    { identity: unresolved("皮呐·噗尼克", "兔子"), engine: scripted({ ...library, log }), catalog, calls });
  // asked once, before the plan, by the exact name; what the library does not have stays an unplaced name
  assert.deepEqual(log[0], { op: "names", body: { names: ["皮呐·噗尼克", "兔子"] } });
  assert.deepEqual(record.unresolvedNames, ["兔子"]);
  assert.deepEqual(record.cards, [{ code: ASH, cid: "12950", engineName: "灰流丽", mentionedAs: ["灰流丽"], script: "stable" },
    { code: PRE, fromEngineLibrary: true, engineName: "皮呐·噗尼克", mentionedAs: ["皮呐·噗尼克"], script: "prerelease" }]);
  // the planner has the card with its printed data and the engine's text from the first plan on
  const section = calls[0].input.slice(calls[0].input.indexOf("## 题目中的卡（身份已确认）"), calls[0].input.indexOf("## 没能确认身份的名称"));
  assert.match(section, /\{"code":101308014,"name":"皮呐·噗尼克","mentioned_as":\["皮呐·噗尼克"\],"types":\["怪兽","效果"\],"level":8,"atk":0,"def":3000,"attribute":"地","race":"幻想魔","card_text":"这个卡名的①的效果1回合只能使用1次。 ①：这张卡在手卡·墓地存在的场合才能发动。"\}/u);
  assert.match(calls[0].input, /## 没能确认身份的名称\n\["兔子"\]\n/u);
  assert.equal(record.summary.status, "已复现");
  assert.deepEqual(record.subQuestions[0].branches[0].scenario.players[0].hand, [ASH, PRE], "its card number is allowed in the plan");
  assert.doesNotMatch(sectionOf(record), /先行|正式版/u, "the section adds no sentence about the pre-release script");
  // the related cards of its text are asked for together with the other cards'
  assert.deepEqual(log.find((call) => call.op === "related").body.codes, [ASH, PRE]);

  // only that card in the question: it is a question with a card, the example cards are not offered
  const alone = [];
  const only = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: [PRE] }, {}] } })]) },
    { identity: { resolved: [], unresolved: [{ input: "皮呐·噗尼克" }], groupMentions: [] }, engine: scripted(library), catalog, cidMap: {}, calls: alone });
  assert.equal(only.unresolvedNames, undefined);
  assert.equal(only.cardless, undefined);
  assert.doesNotMatch(alone[0].input, /## 机制示例卡|## 没能确认身份的名称/u);

  // names that are left as they were: several cards for the main answer, a name its card list has, two library
  // cards of that name, a card without a script
  const kept = [];
  const untouched = await run({ plan: planOf([branch("b1")]) }, { identity: unresolved({ input: "皮呐·噗尼克", reason: "several", ambiguous: true },
    "主回答卡表里有的名字", "两张卡同名", "没脚本的卡"), engine: scripted({ ...library, log: kept }), catalog });
  assert.deepEqual(kept[0], { op: "names", body: { names: ["两张卡同名", "没脚本的卡"] } }, "the first two names are not asked of the library");
  assert.deepEqual(untouched.unresolvedNames, ["皮呐·噗尼克", "主回答卡表里有的名字", "两张卡同名", "没脚本的卡"]);
  assert.equal(untouched.cards.length, 1);

  // a name that is one of the main answer's own cards in the library is that card, not a second one
  const twice = [];
  const same = await run({ plan: planOf([branch("b1")]) }, { identity: unresolved("灰流丽的别称"), engine: scripted(library), catalog, calls: twice });
  assert.deepEqual(same.cards, [{ code: ASH, cid: "12950", engineName: "灰流丽", mentionedAs: ["灰流丽", "灰流丽的别称"], script: "stable" }]);
  assert.equal(same.unresolvedNames, undefined);
  assert.match(twice[0].input, /"mentioned_as":\["灰流丽","灰流丽的别称"\]/u);

  // a name the main answer knows as a pre-release card: the library is asked for the card's own name first (it
  // only finds a name written exactly its way), and the card is shown under what the question wrote
  const spaced = { names: { "羊魔 颂神羔羊": [PRE] }, cards: { [PRE]: fact(PRE, { name: "羊魔 颂神羔羊", script: "prerelease", text: "①：效果。" }) } };
  const identity = identityFromCardResolution({ resolvedCards: [], ambiguousMentions: [{ input: "两个候选" }],
    unresolvedMentions: [{ input: "羊魔颂神羔羊", reason: "prerelease_card_not_in_official_data", prereleaseCard: { code: PRE, name: "羊魔 颂神羔羊" } },
      { input: "别的名字", reason: "model_candidate_not_found" }] });
  assert.deepEqual(identity.unresolved, [{ input: "羊魔颂神羔羊", reason: "prerelease_card_not_in_official_data", libraryName: "羊魔 颂神羔羊" },
    { input: "别的名字", reason: "model_candidate_not_found" }, { input: "两个候选", reason: null, ambiguous: true }]);
  const asked = [], listed = [];
  const fromList = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: [PRE] }, {}] } })]) },
    { identity, engine: scripted({ ...spaced, log: asked }), catalog, cidMap: {}, calls: listed });
  assert.deepEqual(asked[0], { op: "names", body: { names: ["羊魔 颂神羔羊", "羊魔颂神羔羊", "别的名字"] } });
  assert.deepEqual(fromList.cards, [{ code: PRE, fromEngineLibrary: true, engineName: "羊魔 颂神羔羊", mentionedAs: ["羊魔颂神羔羊"], script: "prerelease" }]);
  assert.deepEqual(fromList.unresolvedNames, ["别的名字", "两个候选"]);
  assert.match(listed[0].input, /"name":"羊魔 颂神羔羊","mentioned_as":\["羊魔颂神羔羊"\]/u);

  // the library does not answer: the names stay unplaced and the reproduction goes on as before
  let failed = false;
  const down = scripted(library);
  const flaky = async (op, body) => { if (op === "names" && !failed) { failed = true; throw new Error("engine_http_503"); } return down(op, body); };
  const after = await run({ plan: planOf([branch("b1")]) }, { identity: unresolved("皮呐·噗尼克"), engine: flaky, catalog });
  assert.deepEqual(after.unresolvedNames, ["皮呐·噗尼克"]);
  assert.equal(after.summary.status, "已复现");
});

test("cards written by name: every card position, looked up exactly, never guessed", async () => {
  const written = planOf([{ id: "b1", scenario: { first_player: 0, players: [
    { hand: ["甲", 1, "12"], deck: ["乙"], extra: ["丙"], grave: ["甲"], removed: [{ code: "丁", position: "faceup" }],
      mzone: [{ seq: 0, code: "戊", position: "faceup_attack", overlay: ["己"] }], szone: [{ seq: 0, code: "庚" }], fzone: { code: "辛" }, pzone: [{ code: "壬" }, null] }, {}] },
  actions: { setup: [{ player: 0, decision: "idle", choose: { cmd: "activate", card: "甲", from: "hand" } },
    { player: 0, decision: "select_card", choose: { cards: [{ card: "乙", from: "deck" }] } },
    { player: 0, decision: "announce_card", choose: { value: "癸" } }, { player: 0, decision: "announce_number", choose: { value: "4" } }],
  probes: [{ after: 1, player: 0, decision_kind: "chain", target: { card: " 甲 " } }] },
  result_cards: [{ card: "子", controller: 0 }], select_probes: [{ after: 1, player: 0, candidates: [{ card: "丑", from: "deck", side: "meets" }] }] }]);
  assert.deepEqual(planCardNames(written), ["甲", "12", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸", "子", "丑"]);
  const numbers = new Map(planCardNames(written).filter((name) => name !== "12").map((name, i) => [name, 100 + i]));
  const b = withCardNumbers(written, numbers).sub_questions[0].branches[0];
  assert.deepEqual(b.scenario.players[0].hand, [100, 1, 12], "a number written as a string is a number, not a name");
  assert.deepEqual([b.scenario.players[0].deck, b.scenario.players[0].extra, b.scenario.players[0].grave], [[101], [102], [100]]);
  assert.deepEqual([b.scenario.players[0].removed[0].code, b.scenario.players[0].mzone[0].code, b.scenario.players[0].mzone[0].overlay,
    b.scenario.players[0].szone[0].code, b.scenario.players[0].fzone.code, b.scenario.players[0].pzone[0].code], [103, 104, [105], 106, 107, 108]);
  assert.deepEqual([b.actions.setup[0].choose.card, b.actions.setup[1].choose.cards[0].card, b.actions.setup[2].choose.value, b.actions.setup[3].choose.value,
    b.actions.probes[0].target.card, b.result_cards[0].card, b.select_probes[0].candidates[0].card], [100, 101, 109, "4", 100, 110, 111]);
  assert.equal(written.sub_questions[0].branches[0].scenario.players[0].hand[0], "甲", "the written plan is not changed");

  // the main answer's card list first: any official name of a card, by the main answer's own normalization
  const catalog = cardCatalog([{ id: "7", name: "神鹰羽毛扫", cnName: "神鹰羽毛扫", jaName: "ハーピィの羽根帚", enName: "Harpie's Feather Duster", aliases: [] },
    { id: "8", name: "同名卡甲" }, { id: "9", name: "同名卡乙", aliases: ["同名卡甲"] }], normalizeCardKey);
  assert.deepEqual(catalog.find("harpie's feather duster"), [{ cid: "7", name: "神鹰羽毛扫" }]);
  assert.deepEqual(catalog.find("没有的卡"), []);
  const log = [];
  const engine = scripted({ log, names: { 只在引擎里的卡: [555, 556], 没脚本的卡: [600] }, cards: { 18144507: fact(18144507, { name: "鹰身女妖的羽毛扫" }),
    555: fact(555, { name: "只在引擎里的卡" }), 556: fact(556, { name: "只在引擎里的卡", alias_of: 555 }), 600: fact(600, { name: "没脚本的卡", script: null }) } });
  const usable = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: ["Harpie's Feather Duster", "只在引擎里的卡"] }, {}] } })]) },
    { engine, catalog, cidMap: { 12950: ASH, 7: 18144507 } });
  assert.equal(usable.summary.status, "已复现");
  assert.deepEqual(usable.subQuestions[0].branches[0].scenario.players[0].hand, [18144507, 555], "the card itself, not its alternate artwork");
  assert.deepEqual(log.filter((call) => call.op === "names").map((call) => call.body.names), [["只在引擎里的卡"]], "only a name the card list does not have is asked of the engine");

  // not found, more than one card, no script: the branch is not run, the repair round is told, players get one plain line
  const calls = [];
  const refused = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: ["兔子", "同名卡甲", "没脚本的卡"] }, {}] } })]),
    repair: "不是 JSON" }, { engine, catalog, calls });
  assert.deepEqual(refused.subQuestions[0].branches[0].planProblems, ["卡名「兔子」在卡库里查不到（要写正式卡名；俗称、简称不行）",
    "卡名「同名卡甲」对应不止一张卡：「同名卡甲」、「同名卡乙」，请写完整的正式卡名", "「没脚本的卡」在 ygopro 引擎里没有效果脚本，不能使用，请换一张卡"]);
  assert.equal(refused.subQuestions[0].branches[0].engine, null, "the engine was not asked to run it");
  assert.match(calls[1].input, /卡名「兔子」在卡库里查不到/u);
  assert.deepEqual([refused.summary.status, refused.summary.reasonCodes], ["未复现", ["invalid_input"]]);
  assert.match(sectionOf(refused), /计划里写的卡名「兔子」在卡库里查不到/u);
  // the repair round is given the engine text of the cards the first plan named
  const calls2 = [];
  await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: ["只在引擎里的卡", "兔子"] }, {}] } })]),
    repair: { sub_questions: [{ id: "q1", branches: [branch("b1", { scenario: { first_player: 0, players: [{ hand: [555] }, {}] } })] }] } }, { engine, catalog, calls: calls2 });
  assert.match(calls2[1].input, /## 上一次用卡名引用的卡（卡库里查到的卡，附引擎卡文；这次可以直接写它们的卡号）\n\{"written":"只在引擎里的卡","code":555,"name":"只在引擎里的卡","types":"怪兽\/效果","text":"文"\}/u);
});

test("a branch that points at nothing runs, and the one repair round is asked for the check point", async () => {
  assert.equal(pointsAtSomething({ actions: { probes: [] } }), false);
  for (const pointed of [{ actions: { probes: [{}] } }, { selectProbes: [{}] }, { resultCards: [{}] }, { resultLp: true }]) assert.equal(pointsAtSomething(pointed), true);
  const bare = branch("b1", { result_lp: undefined });
  // the repair adds one
  const calls = [];
  const log = [];
  const fixed = await run({ plan: planOf([bare]), repair: { sub_questions: [{ id: "q1", branches: [{ ...bare, result_cards: [{ card: ASH, controller: 0 }] }] }] } },
    { calls, engine: scripted({ log, reproduce: () => ({ status: "replayed", probes: [],
      state: { players: { 0: { hand: [{ card: ASH, name: "灰流丽" }] }, 1: {} } } }) }) });
  assert.deepEqual(calls.map((call) => call.stage), ["plan", "repair"]);
  assert.ok(calls[1].input.includes(JSON.stringify({ sub_question: "q1", branch: "b1", reason_code: "no_check_point", problems: [NO_CHECK_POINT] })));
  assert.equal(log.filter((call) => call.op === "reproduce").length, 2, "it ran as written, and again as repaired");
  assert.deepEqual(fixed.subQuestions[0].branches[0].resultCards, [{ card: ASH, controller: 0 }]);
  assert.equal(fixed.subQuestions[0].branches[0].repaired, true);
  // the repair gives nothing usable: the branch stays as it ran (not a failure of the engine run)
  const kept = await run({ plan: planOf([bare]), repair: "不是 JSON" });
  assert.equal(kept.summary.status, "已复现", "the engine-level status: the replay ran to its end");
  assert.equal(kept.subQuestions[0].branches[0].engine.status, "replayed");
  // a branch with a check point: no repair call
  const calls2 = [];
  await run({ plan: planOf([branch("b1")]) }, { calls: calls2 });
  assert.deepEqual(calls2.map((call) => call.stage), ["plan"]);
});

test("an exact name shared by distinct cards stays ambiguous when just one has a script", async () => {
  const record = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: ["同名"] }, {}] } })]), repair: {} },
    { engine: scripted({ names: { 同名: [111, 888] }, cards: { 111: fact(111), 888: fact(888, { script: null }) } }) });
  assert.equal(record.summary.status, "未复现");
  assert.match(sectionOf(record), /对应不止一张卡/u);
});

test("a numeric printed name resolves as a name; a quoted passcode still works", async () => {
  const plan = planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: ["7", String(ASH)] }, {}] } })]);
  const record = await run({ plan }, { engine: scripted({ names: { 7: [67048711] }, cards: { 67048711: fact(67048711, { name: "7" }) } }) });
  assert.deepEqual(record.subQuestions[0].branches[0].scenario.players[0].hand, [67048711, ASH]);
  assert.equal(record.summary.status, "已复现");
});

test("life points the plan asks for are reported next to its check points, changed or not", async () => {
  const item = FIXTURE.cases.find((entry) => entry.id === "damage-step");
  const plan = structuredClone(item.plan);
  plan.sub_questions[0].branches[0].result_lp = true;      // not sent to the engine: the recorded answer is the same
  const record = await runEngineReproduction({ question: item.question, identity: NO_CARDS, cardsById: new Map(), cidMap: {}, engine: recorded("patched"),
    clock: () => 0, modelCall: async () => completed(plan) });
  const text = sectionOf(record);
  assert.match(text, /我方在伤害步骤开始时可以选择「发动收缩」/u);
  assert.match(text, /基本分 我方 8000（没有变化），对方 8000→7400/u);
  assert.doesNotMatch(sectionOf(await runEngineReproduction({ question: item.question, identity: NO_CARDS, cardsById: new Map(), cidMap: {},
    engine: recorded("patched"), clock: () => 0, modelCall: async () => completed(item.plan) })), /基本分/u, "not asked for: only changes after a result question are listed");
});

test("an unsuccessful optional repair preserves the original replay and its completed sibling", async () => {
  const bare = branch("b1", { result_lp: undefined });
  const plan = planOf([bare, branch("b2")]);
  const candidate = branch("b1", { scenario: { first_player: 1, players: [{}, {}] } });
  const replay = { status: "replayed", probes: [], state: { players: { 0: { lp: 8000 }, 1: { lp: 6500 } } } };
  for (const mode of ["invalid branch", "failed replay", "no observation", "missing end state", "unrepresentable", "model unavailable", "engine unavailable", "invalid shape"]) {
    const engine = scripted({ reproduce: (body) => {
      if (body.scenario.first_player === 0) return structuredClone(replay);
      if (mode === "engine unavailable") throw new Error("engine_unavailable");
      if (mode === "missing end state") return { status: "replayed", probes: [] };
      return { status: "not_reproduced", reason_code: "action_mismatch", probes: [] };
    } });
    const fix = mode === "unrepresentable" ? { unrepresentable: "搭不出这个局面", branches: [] }
      : { branches: [mode === "invalid branch" ? { id: "b1" } : mode === "invalid shape" ? null
        : mode === "no observation" ? { ...bare, observe: "改了文字" } : candidate] };
    const record = await runEngineReproduction({ question: "q", identity: ashIdentity, cardsById: ashCards,
      cidMap: { 12950: ASH }, engine, modelCall: async ({ stage }) => {
        if (stage === "plan") return completed(plan);
        if (mode === "model unavailable") throw Object.assign(new Error("budget"), { code: "engine_repro_budget" });
        return completed({ sub_questions: [{ id: "q1", ...fix }] });
      } });
    assert.equal(record.subQuestions[0].branches.length, 2, mode);
    for (const b of record.subQuestions[0].branches) assert.deepEqual(b.engine, replay, mode);
    assert.equal(record.subQuestions[0].branches[0].observe, bare.observe, mode);
    assert.match(sectionOf(record), /6500/u, mode);
  }
});

test("one branch can request an activation, a result card and both life points together", async () => {
  const item = FIXTURE.cases.find((entry) => entry.id === "damage-step");
  const plan = structuredClone(item.plan);
  const b = plan.sub_questions[0].branches[0];
  b.result_cards = [{ card: 14087893, controller: 0 }];
  b.result_lp = true;
  const record = await runEngineReproduction({ question: item.question, identity: NO_CARDS, cardsById: new Map(),
    cidMap: FIXTURE.cidMap, engine: recorded("next"), modelCall: async () => completed(plan) });
  const observations = () => engineReproDigest(record).observations.filter((o) => o.branch === "0/0");
  assert.ok(observations().some((o) => o.kind === "probe" && !o.undecided));
  assert.ok(observations().some((o) => o.kind === "state" && o.body.includes("月之书")));
  assert.ok(observations().some((o) => o.kind === "lp" && o.body.includes("7400")));
  const raw = record.subQuestions[0].branches[0].engine;
  delete raw.state.players[1].lp;
  assert.match(sectionOf(record).split("\n")[0], /部分复现/u);
  assert.ok(observations().some((o) => o.undecided && o.body.includes("对方") && o.body.includes("基本分")));
});

test("plans stored before 2026-11-30 still read: archetype_level, extra_cards", async () => {
  const old = await run({ plan: { applicability: "not_applicable", reason_code: "archetype_level", archetype_name: "斩机", quoted_span: "q", sub_questions: [] } },
    { engine: async (op, body) => (op === "setnames" ? { setnames: { 斩机: true } } : scripted()(op, body)) });
  assert.deepEqual([old.summary.status, old.summary.reasonCodes], ["不适用", ["archetype_level"]]);
  const extra = await run({ plan: planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: [777] }, {}] } })], { extra_cards: [{ code: 777, name: "卡777" }] }) });
  assert.equal(extra.summary.status, "已复现");
});

test("a repair that does not fit keeps the example cards its plan used before dropping the rest", () => {
  const mechanismCards = Array.from({ length: 40 }, (_, i) => ({ code: 9000 + i, name: `示例${i}`, types: "魔法", text: "文".repeat(300) }));
  const base = { question: "q", cards: [], toolCards: [{ code: 1, name: "工具", types: "魔法", text: "文" }], mechanismCards };
  const plan = preparePlannerContext({ ...base, maxInput: 30000 });
  assert.equal(plan.context.trimmed, false);
  assert.match(plan.input, /## 机制示例卡/u);
  // a budget the repair input fits only without the unused example cards (the planner instructions grew on
  // 2026-12-02 and again on 2026-12-04)
  const repair = preparePlannerContext({ ...base, maxInput: 10600, repair: { previousPlan: { hand: [9003, 9007] }, failures: [] } });
  assert.deepEqual(repair.context.removed.map((item) => item.kind), ["mechanism_cards_unused"]);
  assert.match(repair.input, /"code":9003/u);
  assert.match(repair.input, /"code":9007/u);
  assert.doesNotMatch(repair.input, /"code":9004/u);
  assert.match(repair.input, /"name":"工具"/u, "the tool cards stay");
});

test("the production session: a question without cards starts a reproduction, names are looked up in the answer's card list", async () => {
  const { createEngineReproSession } = await import("../backend/engineRepro/session.mjs");
  const pending = [];
  const calls = [];
  const allCards = [{ id: "7", name: "神鹰羽毛扫", jaName: "ハーピィの羽根帚", aliases: [] }];
  const session = createEngineReproSession({ env: { ENGINE_REPRO_ENABLED: "1" }, requestStartedAt: 0, auditIdPromise: Promise.resolve(null),
    now: () => 0, waitUntil: (promise) => pending.push(promise), cidMap: { 7: 18144506 }, conclusion: null,
    engine: scripted({ cards: { 18144506: fact(18144506, { name: "鹰身女妖的羽毛扫", types: ["魔法"] }) } }),
    limits: { admit: async () => {}, reserve: async () => ({}), settle: async () => {} },
    modelCall: async (options) => {
      calls.push(options);
      return completed(planOf([branch("b1", { scenario: { first_player: 0, players: [{ hand: ["ハーピィの羽根帚"] }, {}] } })]));
    },
    command: async () => null });
  session.onCardTextsReady({ question: "没有点名卡的题", cardResolution: { resolvedCards: [], unresolvedMentions: [], ambiguousMentions: [] }, cards: allCards });
  const [record] = await Promise.all(pending);
  assert.equal(calls.filter((call) => call.stage === "plan").length, 1, "the planner was called");
  assert.equal(record.summary.status, "已复现");
  assert.deepEqual(record.subQuestions[0].branches[0].scenario.players[0].hand, [18144506]);
});

test("a question that named no card shows more of the planner's assumptions: they say which cards were chosen", async () => {
  const assumptions = ["用「甲」充当一", "用「乙」充当二", "用「丙」充当三", "用「丁」充当四", "用「戊」充当五", "用「己」充当六", "第七条"];
  const reproduce = (body) => ({ status: "replayed", probes: [], rendered_zh: "【引擎复现】", scenario: body.scenario,
    state: { players: { 0: { lp: 8000, mzone: [], szone: [] }, 1: { lp: 7000, mzone: [], szone: [] } } } });
  const withCards = await run({ plan: planOf([branch("b1")], { assumptions }) }, { engine: scripted({ reproduce }) });
  assert.match(sectionOf(withCards), /假设：用「甲」充当一；用「乙」充当二；用「丙」充当三等。/u);
  const cardless = await run({ plan: planOf([branch("b1")], { assumptions }) }, { identity: NO_CARDS, engine: scripted({ reproduce }) });
  assert.match(sectionOf(cardless), /假设：用「甲」充当一；用「乙」充当二；用「丙」充当三；用「丁」充当四；用「戊」充当五；用「己」充当六等。/u);
});

test("the record marks what the planner was left to decide", async () => {
  const cardless = await run({ plan: planOf([branch("b1")]) }, { identity: NO_CARDS });
  assert.ok(cardless.summary.flags.includes("self_chosen_cards"));
  assert.match(cardless.rendered, /标记：.*卡由复现器自选/u);
  const unplaced = await run({ plan: planOf([branch("b1")]) }, { identity: { ...ashIdentity, unresolved: [{ input: "兔子" }] } });
  assert.deepEqual(unplaced.summary.flags.filter((flag) => flag === "self_chosen_cards" || flag === "unplaced_names"), ["unplaced_names"]);
  const named = await run({ plan: planOf([branch("b1")]) });
  assert.deepEqual(named.summary.flags, []);
  const neverRan = await run({ plan: { applicability: "not_applicable", reason_code: "tournament_policy", sub_questions: [] } },
    { identity: NO_CARDS });
  assert.ok(!neverRan.summary.flags.includes("self_chosen_cards"));
});
