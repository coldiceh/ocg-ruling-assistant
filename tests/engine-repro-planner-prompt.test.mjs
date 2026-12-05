import test from "node:test";
import assert from "node:assert/strict";
import { ATTRIBUTE_BITS, PLANNER_INSTRUCTIONS, RACE_BITS } from "../backend/engineRepro/plannerPrompt.mjs";
import { collectCodes } from "../backend/engineRepro/reproduce.mjs";

// The engine harness accepts these four declaration decisions with choose.value
// (ocg-sim-core ocgrepro/harness.py, docs/ENGINE_INTERFACE.md); the planner must be told about them,
// otherwise a question that needs a declaration (e.g. naming a card) is reported as unrepresentable.
test("planner prompt documents the declaration steps and their values", () => {
  for (const kind of ["announce_card", "announce_number", "announce_attrib", "announce_race"]) {
    assert.ok(PLANNER_INSTRUCTIONS.includes(kind), kind);
  }
  assert.match(PLANNER_INSTRUCTIONS, /announce_card（宣言卡名）：\{"value":卡号\}/u);
  assert.match(PLANNER_INSTRUCTIONS, /需要宣言不是搭不出局面的理由/u);
  // decision order measured on the pinned engine (core 3209cd8, scripts b83db1c, database 09bf7de), 2026-10-18
  assert.match(PLANNER_INSTRUCTIONS, /抹杀之指名者）：idle activate → select_place\(自己 szone 空位\) → announce_card → 双方连锁窗口/u);
  assert.match(PLANNER_INSTRUCTIONS, /必需选择仍待作答就未完成/u, "a mandatory declaration cannot be declined");
  assert.match(PLANNER_INSTRUCTIONS, /属性：地1 水2 炎4 风8 光16 暗32 神64。/u);
  assert.match(PLANNER_INSTRUCTIONS, /种族：战士1 魔法师2 .* 电子界16777216 幻想魔33554432。/u);
});

// ocg-sim-core "at" (harness step / probe filter, schema enum; frozen test P08). Needs an engine
// build with battle timings: this prompt must not ship before that engine is deployed.
test("planner prompt documents battle timings for steps and probes", () => {
  for (const at of ["attack_declaration", "damage_step_start", "before_damage_calc", "damage_calc", "after_damage_calc",
    "damage_step_end"]) assert.ok(PLANNER_INSTRUCTIONS.includes(at), at);
  assert.match(PLANNER_INSTRUCTIONS, /"at":"可选：战斗时点","note"/u);
  assert.match(PLANNER_INSTRUCTIONS, /"target":\{"card":卡号,"cmd":"可选","desc":可选\},"at":"可选：战斗时点"\}/u);
  assert.match(PLANNER_INSTRUCTIONS, /不写 at 就在第一个出现它的窗口匹配/u);
  // the attack declaration window itself (MSG_ATTACK, before HINT_EVENT 24) is attack_declaration (engine P09)
  assert.match(PLANNER_INSTRUCTIONS, /attack_declaration（攻击宣言时：攻击宣言之后、进入伤害步骤之前的窗口/u);
  assert.doesNotMatch(PLANNER_INSTRUCTIONS, /前置状态搭不出来（处于伤害步骤中/u);
});

test("declaration bit values are the engine's ATTRIBUTE / RACE flags", () => {
  // Copied from ocg-sim-core ocgrepro/service.py (ATTRIBUTE, RACE).
  const attribute = { 0x1: "地", 0x2: "水", 0x4: "炎", 0x8: "风", 0x10: "光", 0x20: "暗", 0x40: "神" };
  const race = { 0x1: "战士", 0x2: "魔法师", 0x4: "天使", 0x8: "恶魔", 0x10: "不死", 0x20: "机械", 0x40: "水", 0x80: "炎",
    0x100: "岩石", 0x200: "鸟兽", 0x400: "植物", 0x800: "昆虫", 0x1000: "雷", 0x2000: "龙", 0x4000: "兽",
    0x8000: "兽战士", 0x10000: "恐龙", 0x20000: "鱼", 0x40000: "海龙", 0x80000: "爬虫类", 0x100000: "念动力",
    0x200000: "幻神兽", 0x400000: "创造神", 0x800000: "幻龙", 0x1000000: "电子界", 0x2000000: "幻想魔" };
  assert.deepEqual(Object.fromEntries(ATTRIBUTE_BITS.map(([name, bit]) => [bit, name])), attribute);
  assert.deepEqual(Object.fromEntries(RACE_BITS.map(([name, bit]) => [bit, name])), race);
});

test("a declared card is checked like every other card number; declared numbers and bits are not cards", () => {
  const actions = { setup: [
    { player: 0, decision: "idle", choose: { cmd: "activate", card: 65681983, from: "hand" } },
    { player: 0, decision: "announce_card", choose: { value: 22702055 } },
    { player: 0, decision: "announce_number", choose: { value: 4 } },
    { player: 0, decision: "announce_race", choose: { value: 0x2000 } },
    { player: 0, decision: "announce_attrib", choose: { value: 0x10 } },
  ] };
  assert.deepEqual(collectCodes({ players: [] }, actions), [65681983, 22702055]);
});

test("the repair round sees the battle timing and the engine's detail of a failed decision", async () => {
  const { runEngineReproduction } = await import("../backend/engineRepro/reproduce.mjs");
  const plan = { applicability: "applicable", reason_code: null, archetype_name: null, quoted_span: "q", what_not_why: false,
    assumptions: [], extra_cards: [], sub_questions: [{ id: "q1", quoted_span: "q", unrepresentable: null, branches: [{
      id: "b1", assumption: null, observe: "x", scenario: { first_player: 0, players: [{ hand: [14558127] }, {}] },
      actions: { setup: [{ player: 0, decision: "chain", choose: { card: 14558127 }, at: "damage_calc" }] } }] }] };
  const detail = "step restricted to at=damage_calc; battle timings of the decisions seen while it was pending: damage_step_start";
  const engine = async (op, body) => {
    if (op === "cards") return { cards: (body.codes || []).map((code) => ({ code, exists: true, name: "灰流丽", types: ["怪兽"] })) };
    if (op === "related") return { related: [] };
    if (op === "reproduce") return { result: { status: "not_reproduced", reason_code: "action_mismatch", scenario: body.scenario,
      failure: { reason: "not_found", step: 0, step_spec: body.actions.setup[0], detail,
        decision: { kind: "battle", player: 0, phase: "battle_start", timing: null, turn: 1, options: [] } },
      decisions: [{ decision: { kind: "chain", player: 0, phase: "battle_start", timing: { id: 40, at: "damage_step_start" } } }] } };
    throw new Error(op);
  };
  const inputs = [];
  const modelCall = async ({ input }) => { inputs.push(input); return { status: "completed", outputText: JSON.stringify(plan), usage: {} }; };
  await runEngineReproduction({ question: "q", identity: { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }],
    unresolved: [], groupMentions: [] }, cardsById: new Map([["12950", { id: "12950", name: "灰流丽", effectText: "t" }]]),
    cidMap: { 12950: 14558127 }, engine, modelCall, clock: () => 0 });
  assert.ok(inputs.length >= 2, "a repair round ran");
  assert.ok(inputs[1].includes(detail), "the engine's detail reaches the repair round");
  // a failed decision with a battle timing carries it; this one (the battle command) has none
  const engineWithTiming = async (op, body) => {
    const result = await engine(op, body);
    if (op === "reproduce") result.result.failure.decision.timing = { id: 41, text: "伤害计算前", at: "before_damage_calc" };
    return result;
  };
  const withTiming = [];
  await runEngineReproduction({ question: "q", identity: { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }],
    unresolved: [], groupMentions: [] }, cardsById: new Map([["12950", { id: "12950", name: "灰流丽", effectText: "t" }]]),
    cidMap: { 12950: 14558127 }, engine: engineWithTiming, clock: () => 0,
    modelCall: async ({ input }) => { withTiming.push(input); return { status: "completed", outputText: JSON.stringify(plan), usage: {} }; } });
  assert.match(withTiming[1], /"timing":"before_damage_calc"/u);
  assert.doesNotMatch(inputs[1], /"timing":/u);
  // a failed declaration carries what could be declared
  const declaring = (decision) => async (op, body) => {
    const result = await engine(op, body);
    if (op === "reproduce") result.result.failure.decision = decision;
    return result;
  };
  const repairInputs = async (decision) => {
    const seen = [];
    await runEngineReproduction({ question: "q", identity: { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }],
      unresolved: [], groupMentions: [] }, cardsById: new Map([["12950", { id: "12950", name: "灰流丽", effectText: "t" }]]),
      cidMap: { 12950: 14558127 }, engine: declaring(decision), clock: () => 0,
      modelCall: async ({ input }) => { seen.push(input); return { status: "completed", outputText: JSON.stringify(plan), usage: {} }; } });
    return seen[1];
  };
  assert.match(await repairInputs({ kind: "announce_number", player: 0, phase: "main1", turn: 1, options: [], values: [3, 2, 1] }),
    /"values":\[3,2,1\]/u);
  const race = await repairInputs({ kind: "announce_race", player: 0, phase: "main1", turn: 1, options: [], available: 0x3, count: 1 });
  assert.match(race, /"available":3,"count":1/u);
  assert.doesNotMatch(await repairInputs({ kind: "announce_card", player: 0, phase: "main1", turn: 1, options: [], values: [1073741826] }),
    /"values":/u, "announce_card values are filter opcodes, not candidates");
});

test("planner prompt: the asked action is probed, not a step; responses come before resolution prompts", () => {
  assert.match(PLANNER_INSTRUCTIONS, /题目问的动作（能不能发动 \/ 攻击 \/ 选择，还能做几次）用探测观察，不要写成步骤/u);
  assert.match(PLANNER_INSTRUCTIONS, /不确定能不能做的那一次只用探测/u);
  assert.match(PLANNER_INSTRUCTIONS, /- 连锁：一张卡发动后，先轮流出现双方的连锁窗口，要回应它的卡就在这时发动（步骤紧接在那次发动之后）/u);
  assert.match(PLANNER_INSTRUCTIONS, /处理时出现的询问和选择（是否改变效果、是否适用、选卡等）都排在所有连锁窗口之后/u);
  // checked on the pinned engine (苦纹样的土像: select_place, then select_position for the trap monster)
  assert.match(PLANNER_INSTRUCTIONS, /卡文没有指定表示形式时（例如陷阱卡发动后变成效果怪兽特殊召唤），select_place 之后还有 select_position/u);
  // checked on the pinned engine: a lone optional trigger with no chain is asked by effect_yn; a chain step
  // does not match the prompt, which is then passed (苦纹样的土像 ③; ocg-sim-core frozen probe P02)
  assert.match(PLANNER_INSTRUCTIONS, /只有它一个触发、且当时没有连锁时，引擎用 effect_yn 询问是否发动/u);
  // worded so that it holds for the engine before and after 2026-11-30 (a chain step that names the card
  // answers the inquiry on the newer engine; a chain step without a card never does)
  assert.match(PLANNER_INSTRUCTIONS, /这种询问不要写成没有卡号的 chain 步骤：那样对不上这个询问，询问会被自动放弃（不发动）/u);
  // "can it be activated" probes use chain (it also counts the core's activation prompt); an effect_yn probe
  // of a trigger that did not trigger is never reached (赐炎之咎姬 ③, checked on the pinned engine)
  assert.match(PLANNER_INSTRUCTIONS, /问一个效果（包括诱发效果）能不能发动时，decision_kind 用 chain/u);
  assert.match(PLANNER_INSTRUCTIONS, /"until":"chain_end"/u);
  // 2026-12-04: the question such a check point asks about needs no answer step (whether it comes is what the
  // question asks; ocg-sim-core ends the replay at it). "Never asked" still needs the chain to end.
  assert.match(PLANNER_INSTRUCTIONS, /探测要找的那个询问不用写回答步骤：它一出现，探测就有结果，回放停在那里/u);
  assert.match(PLANNER_INSTRUCTIONS, /它没有出现时，要等连锁处理完才算“未出现”.+没走完则未完成/u);
  assert.doesNotMatch(PLANNER_INSTRUCTIONS, /setup 必须包含处理所需选择/u);
  // a yes/no check point names the card only: the engine's generic questions (代替破坏, 96) carry no number of the
  // card's own, and a number taken from effect_descs made the check point miss the question it was about
  assert.match(PLANNER_INSTRUCTIONS, /用 yesno 探测（引擎用两种问法里的哪一种发都看得到；写 effect_yn 还会把“是否发动”的询问也算进来），target 只写 card。这种探测不要写 desc/u);
  assert.doesNotMatch(PLANNER_INSTRUCTIONS, /按 effect_descs 指定 desc/u);
  // checked on the pinned engine (ocg-sim-core frozen probes P22 / P22b / P22c): a replacement effect is a yes/no
  // question while the destroying effect resolves, never an option of a chain window
  assert.match(PLANNER_INSTRUCTIONS, /“可以作为代替”的效果.+不发动、不进连锁：处理到那一步时，引擎用是\/否询问那张卡的控制者/u);
  // checked on the pinned engine (R26): the Tuner is asked for on its own, then the other materials; one step lists them all
  assert.match(PLANNER_INSTRUCTIONS, /都在一个 select_card 步骤里列全：引擎分几次询问时（同调先单独问调整、再问其余素材；连接、融合逐张问）程序按你列出的顺序依次作答/u);
  // checked on the pinned engine (R27 / R28): a yes/no step of either kind answers the question in either form
  assert.match(PLANNER_INSTRUCTIONS, /- effect_yn \/ yesno：\{"answer":true或false\}（两种写法回答同一类是\/否询问，写哪种都行/u);
  // a question about the processing result: the short section shows the board when the replay ends
  assert.match(PLANNER_INSTRUCTIONS, /题目问“处理结果如何”时用 result_cards/u);
  assert.doesNotMatch(PLANNER_INSTRUCTIONS, /setup 用完则回放正常结束/u);
  assert.match(PLANNER_INSTRUCTIONS, /branches\[\]\.result_cards：题目问处理结果/u);
  assert.match(PLANNER_INSTRUCTIONS, /"result_cards":\[\]/u, "the output example carries the field");
});

test("the repair round reads the engine's replay of the failed branch in its own section", async () => {
  const { runEngineReproduction, replayExcerpt } = await import("../backend/engineRepro/reproduce.mjs");
  const plan = { applicability: "applicable", reason_code: null, archetype_name: null, quoted_span: "q", what_not_why: false,
    assumptions: [], extra_cards: [], sub_questions: [{ id: "q1", quoted_span: "q", unrepresentable: null, branches: [{
      id: "b1", assumption: null, observe: "x", scenario: { first_player: 1, players: [{ hand: [14558127] }, {}] },
      actions: { setup: [{ player: 0, decision: "chain", choose: { card: 14558127 } }] } }] }] };
  const rendered = ["【引擎复现】", "状态：未复现（action_mismatch：该步骤在当前合法选项中找不到）",
    "版本：核心 3209cd8 · 脚本 b83db1c · 卡库 09bf7de · Lua 5.4.8", "过程：", "  P1 发动 测试魔法（连锁1，从魔法与陷阱区）",
    "    · 此时 P0 本可发动：发动灰流丽（未发动）", "    连锁1 开始处理", "    ▶ 步骤3：P0 询问「是否改变效果？」 → 是",
    "中止位置：P1 的行动选择（主要阶段1）", "实验性功能，未经评测。引擎局面可能与题意有偏差。"].join("\n");
  const engine = async (op, body) => {
    if (op === "cards") return { cards: (body.codes || []).map((code) => ({ code, exists: true, name: "灰流丽", types: ["怪兽"] })) };
    if (op === "related") return { related: [] };
    if (op === "reproduce") return { result: { status: "not_reproduced", reason_code: "action_mismatch", scenario: body.scenario,
      failure: { reason: "not_found", step: 3, step_spec: body.actions.setup[0],
        decision: { kind: "idle", player: 1, phase: "main1", timing: null, turn: 1, options: [] } },
      decisions: [], rendered_zh: rendered } };
    throw new Error(op);
  };
  const inputs = [];
  await runEngineReproduction({ question: "q", identity: { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }],
    unresolved: [], groupMentions: [] }, cardsById: new Map([["12950", { id: "12950", name: "灰流丽", effectText: "t" }]]),
    cidMap: { 12950: 14558127 }, engine, clock: () => 0,
    modelCall: async ({ input }) => { inputs.push(input); return { status: "completed", outputText: JSON.stringify(plan), usage: {} }; } });
  const repair = inputs[1];
  assert.ok(repair, "a repair round ran");
  const section = repair.slice(repair.indexOf("## 引擎实际过程"));
  assert.ok(section.startsWith("## 引擎实际过程"), "the replay has its own section");
  assert.match(section, /### q1\/b1\n状态：未复现/u);
  assert.match(section, /此时 P0 本可发动：发动灰流丽（未发动）/u);
  assert.match(section, /▶ 步骤3：P0 询问「是否改变效果？」 → 是/u);
  assert.doesNotMatch(section, /版本：|实验性功能/u);
  const failureLine = repair.split("\n").find((line) => line.startsWith("{\"sub_question\":\"q1\""));
  assert.ok(failureLine && !failureLine.includes("\"replay\""), "the failure JSON does not repeat the replay");
  assert.match(repair, /错过发动窗口应调整步骤位置/u);

  // a long replay keeps its beginning and its end
  const long = ["过程：", ...Array.from({ length: 1200 }, (_, i) => `  第${i}行`)].join("\n");
  const excerpt = replayExcerpt(long);
  assert.ok(excerpt.startsWith("过程：\n  第0行"));
  assert.ok(excerpt.endsWith("第1199行"));
  assert.ok(Array.from(excerpt).length < 4100);
  assert.match(excerpt, /…（中间省略 \d+ 字）…/u);
  assert.equal(replayExcerpt(""), "");
});

test("result_cards: checked like every other card number and carried into the record", async () => {
  const { runEngineReproduction } = await import("../backend/engineRepro/reproduce.mjs");
  const branch = (id, resultCards) => ({ id, assumption: null, observe: "x", result_cards: resultCards,
    scenario: { first_player: 0, players: [{ hand: [14558127] }, {}] }, actions: { setup: [] } });
  const plan = { applicability: "applicable", reason_code: null, archetype_name: null, quoted_span: "q", what_not_why: false,
    assumptions: [], extra_cards: [], sub_questions: [
      { id: "q1", quoted_span: "q", unrepresentable: null, branches: [branch("b1", [{ card: 14558127, controller: 1 }])] },
      { id: "q2", quoted_span: "q", unrepresentable: null, branches: [branch("b1", [{ card: 99999999 }])] },
      { id: "q3", quoted_span: "q", unrepresentable: null, branches: [branch("b1", [{ card: 14558127, controller: 2 }])] }] };
  const engine = async (op, body) => {
    if (op === "cards") return { cards: (body.codes || []).map((code) => ({ code, exists: true, name: "灰流丽", types: ["怪兽"] })) };
    if (op === "related") return { related: [] };
    if (op === "reproduce") return { result: { status: "replayed", reason_code: null, scenario: body.scenario, failure: null,
      decisions: [], probes: [], log: [], state: { players: { 0: { lp: 8000 }, 1: { lp: 8000 } } }, rendered_zh: "" } };
    throw new Error(op);
  };
  const record = await runEngineReproduction({ question: "q", identity: { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }],
    unresolved: [], groupMentions: [] }, cardsById: new Map([["12950", { id: "12950", name: "灰流丽", effectText: "t" }]]),
    cidMap: { 12950: 14558127 }, engine, clock: () => 0,
    modelCall: async () => ({ status: "completed", outputText: JSON.stringify(plan), usage: {} }) });
  const [q1, q2, q3] = record.subQuestions;
  assert.deepEqual(q1.branches[0].resultCards, [{ card: 14558127, controller: 1 }]);
  assert.match(q2.branches[0].firstPlanProblems?.join("；") || q2.branches[0].planProblems?.join("；") || "", /result_cards\[0\] 的卡号 99999999 不在允许的卡号列表中/u);
  assert.match(q3.branches[0].firstPlanProblems?.join("；") || q3.branches[0].planProblems?.join("；") || "", /result_cards\[0\]\.controller 只能是 0 或 1/u);
});
