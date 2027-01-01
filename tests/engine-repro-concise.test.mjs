import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuestion, renderQuestion } from "../backend/engineRepro/aggregate.mjs";
import { ADMISSION_LIMIT_LINES, CONCISE_DISCLAIMER, CONCISE_NO_CONCLUSION, CONCISE_RECORDED_LEAD, CONCISE_RESULTS_LEAD, cardStateText, engineReproConciseText, engineReproDigest, engineReproShownStatus, normalizeCardState, officialQaExactLine, REASON_PLAIN, cardStatePlain } from "../backend/engineRepro/concise.mjs";
import { runEngineReproduction } from "../backend/engineRepro/reproduce.mjs";
import { appendEngineReproSection, engineReproSectionText } from "../backend/engineRepro/session.mjs";
import { finalizePreparedRagRulingQuestion } from "../backend/ragRulingPipeline.mjs";

// Synthetic cards (passcode -> engine name). 1184620 is one of the planner's filler cards.
const SPELL = 9000001, MONSTER_A = 9000002, MONSTER_B = 9000003, FUSION = 9000004, HAND_TRAP = 9000005, FILLER = 1184620;
const cards = [[SPELL, "测试融合魔法"], [MONSTER_A, "测试怪兽A"], [MONSTER_B, "测试怪兽B"], [FUSION, "测试融合怪兽"],
  [HAND_TRAP, "测试手坑"]].map(([code, engineName], i) => ({ code, cid: String(i + 1), engineName, mentionedAs: [engineName] }));

const board = () => ({ schema: "ocg-repro-scenario/v1", seed: 2026, first_player: 0, players: [
  { lp: 8000, draw_count: 0, hand: [SPELL, FILLER], extra: [FUSION], deck: [FILLER, FILLER, FILLER, FILLER, FILLER] },
  { lp: 8000, draw_count: 0, hand: [HAND_TRAP], deck: [FILLER, FILLER, FILLER, FILLER, FILLER],
    mzone: [{ seq: 0, code: MONSTER_A, position: "faceup_attack" }, { seq: 1, code: MONSTER_B, position: "facedown_defense" }] },
] });

// The engine's own Chinese replay carries the debugging detail the short section must leave out.
const DEBUG_REPLAY = ["【引擎复现】", "状态：已按步骤回放完成", "版本：核心 abc1234 · 脚本 def5678 · 卡库 0123456 · Lua 5.4",
  "  · 此时 P1 本可发动：测试手坑（未发动）", "  （另有 3 个响应窗口无可发动效果，已跳过）", "结束时基本分：P0 8000，P1 8000",
  "  窗口（决策#4，主要阶段1，连锁/发动窗口）：无可发动效果【不含目标】"].join("\n");

// A judge EXACT match: a 未复现 / 不适用 / admission-limit section still shows no official-Q&A line.
const EXACT_MATCH = [{ id: "qa-1", title: "测试官方问答" }];

const decision = (index, kind, player, options = [], turnPlayer = 0) => ({ index, kind, player, phase: "main1", turn: 1,
  turn_player: turnPlayer, passable: kind === "chain", options });
const window = (d, containsTarget) => ({ decision: d.index, kind: d.kind, phase: d.phase, hint: null, options: d.options,
  contains_target: containsTarget });

function replayed(probes, decisions) {
  return { status: "replayed", reason_code: null, failure: null, probes,
    decisions: decisions.map((d) => ({ decision: d, by: "pass", choice: "pass", log_pos: 0 })),
    log: [{ type: "chaining", card: MONSTER_B, name: "测试怪兽B", player: 1, link: 1, desc: 0 }],
    state: { players: { 0: { lp: 8000 }, 1: { lp: 8000 } } }, rendered_zh: DEBUG_REPLAY };
}

function finished(record) {
  record.summary = aggregateQuestion(record);
  record.rendered = renderQuestion(record, record.summary);
  return record;
}

// Life points appear only as a change at the end of a replay without check points ("基本分 对方 8000→7200"),
// never as the replay's own "结束时基本分：" line. Replay / log vocabulary stays out of the short section
// (2026-10-30): times are written in players' terms.
const FORBIDDEN = [/本可发动/u, /决策#/u, /版本：/u, /基本分：/u, /个响应窗口/u, /\bLP\b/u, /\[\d\]/u, /卡组：?\s*\d+\s*张/u, /先攻/u,
  /回放/u, /日志/u, /行动选择/u, /窗口/u, /决策/u, /探测/u, /分支/u, /setup/u, /没能生成引擎可以执行的计划/u];
function assertConcise(text) {
  for (const pattern of FORBIDDEN) assert.doesNotMatch(text, pattern);
  // one sentence per Markdown paragraph, or a lead line followed by "- " list items
  for (const block of text.split("\n\n")) {
    const [, ...items] = block.split("\n");
    for (const item of items) assert.match(item, /^- \S/u, `list item: ${item}`);
  }
}
// The fields an engine without the extended state (ocg-sim-core fc0b250: position, ATK, DEF, disabled) leaves
// out of a monster on the field, as the short section names them.
const MONSTER_MISSING = "种类、属性、种族、等级/阶级/连接数、原本攻击力、原本守备力、指示物、超量素材、装备卡、持续对象、持有者未取得";
const results = (...items) => [CONCISE_RESULTS_LEAD, ...items.map((item) => `- ${item}`)].join("\n");

test("已复现: two sub-questions, one core auto-activation; board, assumptions, no debugging detail", () => {
  const idle = decision(3, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" }]);
  const chain = decision(5, "chain", 1, []);
  const record = finished({
    cards,
    plan: { applicability: "applicable", assumptions: ["双方无其他适用效果", "我方有填充卡可供舍弃。"], extra_cards: [] },
    subQuestions: [
      { id: "q1", quoted_span: "能发动吗", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: "idle", target: { card: SPELL }, result: "present",
          windows: [window(idle, true)], ambiguous: false }], [idle]) }] },
      { id: "q2", quoted_span: "会怎样", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([
          { index: 0, after: 1, player: 1, decision_kind: "chain", target: { card: MONSTER_B }, result: "present_auto",
            windows: [], ambiguous: false, auto_desc: 0, automatic: true },
          { index: 1, after: 1, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "absent",
            windows: [window(chain, false)], ambiguous: false },
        ], [chain]) }] },
    ],
  });
  assert.equal(record.summary.status, "已复现");
  assert.match(record.rendered, /本可发动/u, "the full replay keeps the debugging detail");
  const text = engineReproConciseText(engineReproDigest(record));
  assert.deepEqual(text.split("\n\n"), [
    "【ygopro 引擎复现（实验性）】已复现",
    results("子问题 1「能发动吗」：我方在主要阶段1可以选择「发动测试融合魔法」",
      "子问题 2「会怎样」：引擎没有询问对方，直接把「测试怪兽B」的效果放上了连锁（必发效果是这样处理的）",
      "子问题 2「会怎样」：对方在我方主要阶段1没有出现「测试手坑」的发动机会"),
    "局面：我方手卡 测试融合魔法，额外卡组 测试融合怪兽；对方场上 测试怪兽A（表侧攻击）、测试怪兽B（里侧守备），手卡 测试手坑（另有填充卡）。",
    "假设：双方无其他适用效果；我方有填充卡可供舍弃。",
    CONCISE_DISCLAIMER,
  ]);
  assertConcise(text);
});

test("已复现 on a pre-release script: the full replay records it, the short section says nothing about it", () => {
  const idle = decision(3, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" }]);
  const record = finished({
    cards: cards.map((card) => (card.code === SPELL ? { ...card, script: "prerelease", twinOf: 9100001 }
      : card.code === MONSTER_A ? { ...card, script: "stable" } : card)),
    plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", quoted_span: "能发动吗", unrepresentable: null, branches: [{ id: "b1", assumption: null,
      scenario: board(), engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: "idle", target: { card: SPELL },
        result: "present", windows: [window(idle, true)], ambiguous: false }], [idle]) }] }],
  });
  assert.equal(record.summary.status, "已复现");
  assert.match(record.rendered, /先行卡脚本：「测试融合魔法」\(9000001\) 用的是萌卡超先行脚本（正式卡号 9100001 萌卡还没有脚本）。/u);
  assert.deepEqual(engineReproDigest(record).prereleaseCards, ["测试融合魔法"]);
  const paragraphs = engineReproConciseText(engineReproDigest(record)).split("\n\n");
  // 2026-12-15: the sentence "…用的是萌卡超先行（先行卡）脚本，可能和正式版不同。" is gone
  assert.equal(paragraphs.at(-1), CONCISE_DISCLAIMER);
  assert.doesNotMatch(paragraphs.join("\n\n"), /先行|正式版/u);
  assertConcise(paragraphs.join("\n\n"));
});

test("对照分支: one line per assumption; differing boards are labelled the same way", () => {
  const chain = decision(5, "chain", 1, [{ id: 0, cmd: "chain", card: HAND_TRAP, name: "测试手坑", controller: 1, from: "hand" }]);
  const without = board();
  without.players[1].hand = [];
  const record = finished({
    cards,
    plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [
      { id: "b1", assumption: "对方手卡有测试手坑", scenario: board(), engine: replayed([{ index: 0, after: 1, player: 1,
        decision_kind: "chain", target: { card: HAND_TRAP }, result: "present", windows: [window(chain, true)] }], [chain]) },
      { id: "b2", assumption: null, scenario: without, engine: replayed([], []) },
    ] }],
  });
  const lines = engineReproConciseText(engineReproDigest(record),
    { officialQaMatches: [{ id: "qa-1", title: "测试手坑能否在对方回合发动？" }] }).split("\n\n");
  assert.deepEqual(lines, [
    // The second branch has no check point and no result card: nothing of it is listed, and that is said. A
    // sub-question that asked about two assumptions and got a result for one is 部分复现: the first line may
    // not read 已复现 above "没有得出结果的部分" (2026-11-29 review).
    "【ygopro 引擎复现（实验性）】部分复现",
    results("假设「对方手卡有测试手坑」：对方在我方主要阶段1可以选择「发动测试手坑」"),
    "没有得出结果的部分：无额外假设——引擎跑完了步骤，但没有记录到要看的结果。",
    "局面（假设「对方手卡有测试手坑」）：我方手卡 测试融合魔法，额外卡组 测试融合怪兽；对方场上 测试怪兽A（表侧攻击）、测试怪兽B（里侧守备），手卡 测试手坑（另有填充卡）。",
    "局面（无额外假设）：我方手卡 测试融合魔法，额外卡组 测试融合怪兽；对方场上 测试怪兽A（表侧攻击）、测试怪兽B（里侧守备）（另有填充卡）。",
    "判断模型认为官方 Q&A【测试手坑能否在对方回合发动？】与本题条件一致，以该官方 Q&A 为准；ygopro 的结果只作参考。",
    CONCISE_DISCLAIMER,
  ]);
});

test("部分复现: an unreached check point and an unrepresentable sub-question (the planner's own words); more than three assumptions end in 等", () => {
  const idle = decision(3, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand", desc: 0 }]);
  const record = finished({
    cards,
    plan: { applicability: "applicable", assumptions: ["甲", "乙", "丙", "丁"], extra_cards: [] },
    subQuestions: [
      { id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: "idle", target: { card: SPELL, desc: 1 },
          result: "present", windows: [window(idle, true)], card_level_only: true }], [idle]) }] },
      { id: "q2", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: { status: "not_reproduced", reason_code: "action_mismatch", failure: { reason: "probe_not_reached", probes: [0] },
          probes: [{ index: 0, after: 2, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "not_reached", windows: [] }],
          decisions: [], log: [], rendered_zh: DEBUG_REPLAY } }] },
      { id: "q3", unrepresentable: "本回合已通常召唤", branches: [] },
    ],
  });
  assert.equal(record.summary.status, "部分复现");
  const text = engineReproConciseText(engineReproDigest(record));
  assert.deepEqual(text.split("\n\n"), [
    // Sub-question 1 asked about one effect (target.desc) and the engine could only tie the activation to the
    // card; sub-question 2's check point was never reached; sub-question 3 could not be built. Nothing here is
    // a result, so the first line says so and the list is what the engine recorded (2026-11-29 review).
    "【ygopro 引擎复现（实验性）】未得出结果",
    [CONCISE_RECORDED_LEAD,
      "- 子问题 1：我方在主要阶段1有过一次「测试融合魔法」的发动机会，但引擎没有说明那是这张卡的哪个效果，所以看不出所检查的那个效果能否发动",
      "- 子问题 2：要看的这段过程里对方一次也没有得到发动或连锁的机会，所以看不出「测试手坑」能否发动"].join("\n"),
    "局面：我方手卡 测试融合魔法，额外卡组 测试融合怪兽；对方场上 测试怪兽A（表侧攻击）、测试怪兽B（里侧守备），手卡 测试手坑（另有填充卡）。",
    "假设：甲；乙；丙等。",
    "没能复现的部分：子问题 3：搭不出题目说的局面——本回合已通常召唤。",
    CONCISE_DISCLAIMER,
  ]);
  assertConcise(text);
});

test("未复现: only the first line and the reason; a reason code alone reads in plain words", () => {
  const expected = {
    identity: "题目里的卡名没有解析出来",
    unrepresentable: "引擎搭不出题目描述的局面",
    action_mismatch: "有一步操作在引擎里做不到，没能走到题目要看的时点",
    engine_error: "引擎运行出错",
    budget_exceeded: "超出引擎运行限制",
    invalid_input: REASON_PLAIN.invalid_input,
  };
  for (const [code, reason] of Object.entries(expected)) {
    const record = { cards, summary: { status: "未复现", reasonCodes: [code], flags: ["with_assumptions"] },
      plan: { applicability: "applicable", assumptions: ["不应出现的假设"] },
      subQuestions: [{ id: "q1", branches: [{ id: "b1", scenario: board(), engine: { status: "not_reproduced", reason_code: code,
        failure: { reason: "not_found", step: 0 }, rendered_zh: DEBUG_REPLAY } }] }] };
    const text = engineReproConciseText(engineReproDigest(record), { officialQaMatches: EXACT_MATCH });
    assert.equal(text, `【ygopro 引擎复现（实验性）】未复现\n\n原因：${reason}。`, code);
    assertConcise(text);
  }
  // the same through the mechanical aggregation: the only sub-question cannot be built; the planner's own
  // sentence is the reason, as written
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [] },
    subQuestions: [{ id: "q1", unrepresentable: "题目没说是哪张卡让你抽牌，复现器不会自己补卡。", branches: [] }] });
  const text = engineReproConciseText(engineReproDigest(record), { officialQaMatches: EXACT_MATCH });
  assert.equal(text, "【ygopro 引擎复现（实验性）】未复现\n\n原因：搭不出题目说的局面——题目没说是哪张卡让你抽牌，复现器不会自己补卡。");
  assertConcise(text);
});

test("未复现: where the replay stopped, in words, from the engine's failure record", () => {
  // The step the replay could not take (failure.step is 0-based), the decision the engine was at, and for a
  // step that waits for a window the windows of its player the replay passed after the last executed step.
  const executed = (index, kind, player, step) => ({ decision: { ...decision(index, kind, player), turn_player: 0 }, by: "setup", step, log_pos: 0 });
  const passed = (index, kind, player, options = []) => ({ decision: { ...decision(index, kind, player, options), turn_player: 0 },
    by: "pass", choice: "pass", log_pos: 0 });
  const failedRun = (failure, decisions) => ({ status: "not_reproduced", reason_code: "action_mismatch", failure, probes: [],
    decisions, log: [], rendered_zh: DEBUG_REPLAY });
  const idleAt = { kind: "idle", player: 0, phase: "main1", options: [{ id: 0, cmd: "to_bp" }, { id: 1, cmd: "to_ep" }] };
  const handTrapChain = { player: 1, decision: "chain", choose: { card: HAND_TRAP } };
  const text = (engine, assumption = null) => engineReproConciseText(engineReproDigest(finished({ cards,
    plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption, scenario: board(), engine }] }] })));
  const head = "【ygopro 引擎复现（实验性）】未复现\n\n原因：";

  // the question's own action written as a step: the opponent's windows came, none offered the card
  const neverOffered = failedRun({ reason: "not_found", step: 2, step_spec: handTrapChain, decision: idleAt },
    [executed(1, "idle", 0, 0), executed(2, "select_card", 0, 1), passed(3, "chain", 1), passed(4, "chain", 0)]);
  const shown = text(neverOffered);
  assert.equal(shown, `${head}复现到「对方发动「测试手坑」」这一步时走不下去了：之后对方有过发动或连锁的机会，但里面都没有这张卡，接着就到了我方的主要阶段1。`);
  assertConcise(shown);
  // offered, but the step's filter did not match it
  const offered = failedRun({ reason: "not_found", step: 2, step_spec: { ...handTrapChain, choose: { card: HAND_TRAP, from: "grave" } },
    decision: idleAt }, [executed(1, "idle", 0, 0), executed(2, "select_card", 0, 1),
    passed(3, "chain", 1, [{ id: 0, cmd: "chain", card: HAND_TRAP, name: "测试手坑", controller: 1, from: "hand" }])]);
  assert.equal(text(offered), `${head}复现到「对方发动「测试手坑」」这一步时走不下去了：这张卡在之后的发动机会里出现过，但这一步写的时机、区域或效果没有对上，接着就到了我方的主要阶段1。`);
  // no window of that player at all after the last executed step
  const noWindow = failedRun({ reason: "not_found", step: 1, step_spec: handTrapChain, decision: idleAt }, [executed(1, "idle", 0, 0)]);
  assert.equal(text(noWindow), `${head}复现到「对方发动「测试手坑」」这一步时走不下去了：之后对方再也没有发动或连锁的机会，接着就到了我方的主要阶段1。`);
  // A yes/no step (2026-11-29). "Asked" and "never asked again" are what the passed windows show.
  const ask = (index, card, from) => ({ decision: { ...decision(index, "effect_yn", 0), turn_player: 0, passable: true, activation_offer: true,
    desc: 221, card: { card, name: "测试怪兽A", controller: 0, from, seq: 0 } }, by: "pass", choice: "pass", log_pos: 0 });
  const yes = (choose) => ({ player: 0, decision: "effect_yn", choose: { answer: true, ...choose } });
  const stopped = (step, decisions) => text(failedRun({ reason: "not_found", step: 1, step_spec: step, decision: idleAt }, [executed(1, "idle", 0, 0), ...decisions]));
  const yesHead = `${head}复现到「我方在是否发动效果的询问里选“是”」这一步时走不下去了：`;
  // the step gave a place and no card; the question came, for the card somewhere else
  assert.equal(stopped(yes({ from: "grave" }), [passed(2, "chain", 0), ask(3, MONSTER_A, "mzone")]),
    `${yesHead}之后我方被问到过是否发动效果，但和这一步写的条件（时点、位置或效果）对不上，接着就到了我方的主要阶段1。`);
  // the step named a card; the question was about another one
  assert.equal(stopped(yes({ card: MONSTER_B }), [ask(2, MONSTER_A, "mzone")]),
    `${yesHead}之后我方被问到是否发动效果时，问的都不是这张卡，接着就到了我方的主要阶段1。`);
  // ... or about that card somewhere else
  assert.equal(stopped(yes({ card: MONSTER_A, from: "grave" }), [ask(2, MONSTER_A, "mzone")]),
    `${yesHead}这张卡在之后的发动机会里出现过，但这一步写的时机、区域或效果没有对上，接着就到了我方的主要阶段1。`);
  // only windows without a question: nobody was asked
  for (const step of [yes({}), yes({ card: MONSTER_B })]) {
    assert.equal(stopped(step, [passed(2, "chain", 0), passed(3, "chain", 0)]),
      `${yesHead}之后我方再也没有被问到是否发动效果，接着就到了我方的主要阶段1。`);
  }
  // a chain step without a card: windows that offered something did not fit it; windows that offered nothing are no chance
  const anyChain = { player: 1, decision: "chain", choose: { from: "grave" } };
  const chainHead = `${head}复现到「对方的发动或连锁的机会」这一步时走不下去了：`;
  assert.equal(stopped(anyChain, [passed(2, "chain", 1, [{ id: 0, cmd: "chain", card: HAND_TRAP, name: "测试手坑", controller: 1, from: "hand" }])]),
    `${chainHead}之后对方有过发动或连锁的机会，但和这一步写的条件对不上，接着就到了我方的主要阶段1。`);
  assert.equal(stopped(anyChain, [passed(2, "chain", 1)]), `${chainHead}之后对方再也没有发动或连锁的机会，接着就到了我方的主要阶段1。`);
  // a step that lacks what its kind of choice needs (the engine's "bad_step"): nothing is said about the game
  const incomplete = failedRun({ reason: "bad_step", step: 1, step_spec: { player: 0, decision: "effect_yn", choose: { card: MONSTER_A } },
    decision: { ...decision(2, "effect_yn", 0), card: { card: MONSTER_A, name: "测试怪兽A" } }, detail: "effect_yn steps need choose.answer" },
  [executed(1, "idle", 0, 0)]);
  assert.equal(text(incomplete), `${yesHead}这一步写得不完整（缺少这种选择必须写明的内容），引擎没法照着做。`);
  // A mismatched decision does not prove a missing step: the plan may contain an extra or misordered choice.
  const position = failedRun({ reason: "not_found", step: 1, step_spec: { player: 0, decision: "idle", choose: { cmd: "summon", card: MONSTER_A } },
    decision: { kind: "select_position", player: 0, phase: "main1", card: { card: MONSTER_B, name: "测试怪兽B" },
      options: [{ id: 0, cmd: "position", position: "faceup_attack" }, { id: 1, cmd: "position", position: "faceup_defense" }] } },
  [executed(1, "idle", 0, 0)]);
  assert.equal(text(position), `${head}复现到「我方通常召唤「测试怪兽A」」这一步时走不下去了：引擎这时先要我方为「测试怪兽B」选择表示形式（可选：表侧攻击、表侧守备），步骤里没有写这一项。`);
  // the right decision, an option it does not offer; and a step that matches more than one option
  const picked = { player: 0, decision: "select_card", choose: { cards: [{ card: MONSTER_A, controller: 1 }] } };
  const notOffered = failedRun({ reason: "not_found", step: 3, step_spec: picked, decision: { kind: "select_card", player: 0, phase: "main1",
    options: [{ id: 0, cmd: "card", card: MONSTER_B, name: "测试怪兽B" }, { id: 1, cmd: "card", card: FUSION, name: "测试融合怪兽" }] } },
  [executed(1, "idle", 0, 0)]);
  assert.equal(text(notOffered), `${head}复现到「我方选择「测试怪兽A」」这一步时走不下去了：引擎给出的选项里没有这一项（可选：测试怪兽B、测试融合怪兽）。`);
  const twice = failedRun({ reason: "not_unique", step: 3, step_spec: picked, decision: { kind: "select_card", player: 0, phase: "main1",
    options: [] } }, [executed(1, "idle", 0, 0)]);
  assert.equal(text(twice), `${head}复现到「我方选择「测试怪兽A」」这一步时走不下去了：引擎里有不止一个选项都符合这一步，没法确定是哪一个。`);
  for (const engine of [neverOffered, offered, noWindow, position, notOffered, twice]) assertConcise(text(engine));

  // 部分复现: the failed branch's reason is listed under 没能复现的部分
  const ok = replayed([{ index: 0, after: 1, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "absent",
    windows: [window(decision(5, "chain", 1, []), false)] }], [decision(5, "chain", 1, [])]);
  const partial = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: "写成探测", scenario: board(), engine: ok },
      { id: "b2", assumption: "写成步骤", scenario: board(), engine: neverOffered }] }] });
  assert.equal(partial.summary.status, "部分复现");
  const lines = engineReproConciseText(engineReproDigest(partial)).split("\n\n");
  assert.ok(lines.includes("没能复现的部分：假设「写成步骤」：复现到「对方发动「测试手坑」」这一步时走不下去了：之后对方有过发动或连锁的机会，但里面都没有这张卡，接着就到了我方的主要阶段1。"),
    lines.join("\n"));
  assert.equal(lines[1], results("假设「写成探测」：对方在我方主要阶段1没有出现「测试手坑」的发动机会"));
});

test("a check point not reached: its result is told; another check point's result makes it 部分复现, not 未复现", () => {
  // The setup finished but an effect_yn probe saw no prompt at all (the trigger was not triggered), while a
  // chain probe of the same card saw an empty window: the engine reports action_mismatch / probe_not_reached.
  const effectYn = { index: 1, after: 3, player: 0, decision_kind: "effect_yn", target: { card: FUSION }, result: "not_reached", windows: [] };
  const chainWindow = { ...decision(9, "chain", 0, []), chain_links: 0, after_chain_end: true };
  const chain = { index: 0, after: 3, player: 0, decision_kind: "chain", target: { card: FUSION, from: "grave" }, result: "absent",
    windows: [{ ...window(chainWindow, false), chain_links: 0, in_activation: false, in_resolution: false, after_chain_end: true }] };
  const unreached = (probes) => ({ status: "not_reproduced", reason_code: "action_mismatch",
    failure: { reason: "probe_not_reached", probes: probes.map((p) => p.index).filter((_, i) => probes[i].result === "not_reached") },
    probes, decisions: [{ decision: chainWindow, by: "pass", choice: "pass", log_pos: 0 }], log: [], rendered_zh: DEBUG_REPLAY });
  const record = (probes) => finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine: unreached(probes) }] }] });

  const onlyPrompt = record([effectYn]);
  assert.equal(onlyPrompt.summary.status, "未复现", "nothing was decided");
  const failed = engineReproConciseText(engineReproDigest(onlyPrompt));
  assert.equal(failed, "【ygopro 引擎复现（实验性）】未复现\n\n"
    + "原因：要看的这段过程里我方一次也没有被询问是否发动效果，所以看不出「测试融合怪兽」能否发动。");
  assertConcise(failed);

  const both = record([chain, effectYn]);
  assert.equal(both.summary.status, "部分复现", "the chain probe decided");
  const partly = engineReproConciseText(engineReproDigest(both));
  assert.equal(partly.split("\n\n")[1], results("我方在主要阶段1（连锁处理完毕后）没有出现墓地的「测试融合怪兽」的发动机会",
    "要看的这段过程里我方一次也没有被询问是否发动效果，所以看不出「测试融合怪兽」能否发动"));
  assert.doesNotMatch(partly, /没能复现的部分/u, "the unreached check point is already among the results");
  assertConcise(partly);
});

test("the engine refused a response: the step comes from the branch's own setup", () => {
  const setup = [{ player: 0, decision: "idle", choose: { cmd: "activate", card: SPELL } },
    { player: 0, decision: "select_card", choose: { cards: [{ card: MONSTER_A, controller: 1 }, { card: MONSTER_B, controller: 1 }] } }];
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      actions: { schema: "ocg-repro-actions/v1", setup, probes: [] },
      engine: { status: "not_reproduced", reason_code: "action_mismatch", probes: [], log: [], rendered_zh: DEBUG_REPLAY,
        decisions: [{ decision: decision(2, "idle", 0), by: "setup", step: 0, choice: [0], log_pos: 0 }],
        failure: { reason: "engine_rejected_response", message: "MSG_RETRY",
          last_decision: { decision: decision(3, "select_card", 0), by: "setup", step: 1, choice: [0, 1], log_pos: 0 },
          last_response: null } } }] }] });
  assert.equal(engineReproConciseText(engineReproDigest(record)).split("\n\n")[1],
    "原因：复现到「我方选择「测试怪兽A」、「测试怪兽B」」这一步时走不下去了：引擎不接受这个选择（例如选的卡不符合条件或张数不对）。");
});

test("no check point: the whole field is material for the conclusion call; the section lists only life points", () => {
  // A plan with no probe and no result card observes every card on both fields: face-up monsters with ATK
  // (DEF in defense position), face-down ones by name, life points that changed and the cards that left the
  // field (a card that only finished resolving, reason "rule", is not listed). The conclusion call gets all
  // of it; the section itself prints none of the card states (2026-11-29: the 11-26 audit counted them as
  // the part players could not read), only life points that changed.
  const end = replayed([], []);
  end.state = { players: {
    0: { lp: 8000, mzone: [{ card: MONSTER_A, name: "测试怪兽A", seq: 0, position: "faceup_attack", attack: 1600, defense: 1000 }, null] },
    1: { lp: 7200, mzone: [{ card: MONSTER_B, name: "测试怪兽B", seq: 0, position: "faceup_defense", attack: 0, defense: 2000 },
      { card: FUSION, name: "测试融合怪兽", seq: 1, position: "facedown_defense", attack: 3000, defense: 2500 }] } } };
  end.log = [
    { type: "move", card: SPELL, name: "测试融合魔法", from: { player: 0, location: "szone", seq: 0 }, to: { player: 0, location: "grave" }, reason: ["rule"] },
    { type: "move", card: HAND_TRAP, name: "测试手坑", from: { player: 1, location: "mzone", seq: 2 }, to: { player: 1, location: "grave" },
      reason: ["destroy", "battle"] },
  ];
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine: end }] }] });
  const digest = engineReproDigest(record);
  // no card in a spell/trap zone: no monster can carry an equip card; this older engine reports neither
  // `disabled` nor the extended fields, which are named as not obtained
  const missing = "种类、属性、种族、等级/阶级/连接数、原本攻击力、原本守备力、效果是否被无效、指示物、超量素材、持续对象、持有者未取得";
  assert.deepEqual(digest.observations.map((item) => [item.kind, item.body]), [
    ["field", `操作做完后，我方场上的「测试怪兽A」：表侧攻击表示，攻击力 1600，守备力 1000，没有装备卡；${missing}`],
    ["field", `操作做完后，对方场上的「测试怪兽B」：表侧守备表示，攻击力 0，守备力 2000，没有装备卡；${missing}`],
    ["field", `操作做完后，对方场上的「测试融合怪兽」：里侧守备表示，攻击力 3000，守备力 2500，没有装备卡；${missing}`],
    ["lp", "操作做完后，基本分 对方 8000→7200"],
    ["left", "离开过场上的卡：「测试手坑」（破坏、战斗，送去墓地）"]]);
  const text = engineReproConciseText(digest);
  assert.equal(text.split("\n\n")[0], "【ygopro 引擎复现（实验性）】已复现");
  assert.equal(text.split("\n\n")[1], results("操作做完后，基本分 对方 8000→7200"));
  assert.doesNotMatch(text, /攻击力 1600|未取得|离开过场上的卡/u);
  assertConcise(text);
  // the engine reported no zone at all: nothing to list, and the first line does not claim a result
  const empty = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine: replayed([], []) }] }] });
  assert.equal(empty.summary.status, "已复现", "the engine-level status is unchanged");
  assert.deepEqual(engineReproConciseText(engineReproDigest(empty)).split("\n\n"),
    ["【ygopro 引擎复现（实验性）】未得出结果", CONCISE_NO_CONCLUSION, CONCISE_DISCLAIMER]);
  assert.equal(engineReproShownStatus(engineReproDigest(empty)), "未得出结果");
  assert.equal(engineReproDigest(empty).observations[0].empty, true, "nothing to report: no conclusion call is made for it");
});

test("a result question: the plan's result cards at the moment the engine stopped, every reported field, 未取得 for the rest", () => {
  // 虹之衣 pattern (checked on the pinned engine): the attack is cancelled on replay; the replay stops at our
  // battle command; the attacked monster is still negated. The engine state carries `disabled` (2026-10-20).
  const stopAt = { ...decision(31, "battle", 0, [{ id: 0, cmd: "to_m2" }, { id: 1, cmd: "to_ep" }]), phase: "battle_start" };
  const end = replayed([], []);
  end.decisions = [{ decision: stopAt, by: "end", choice: null, log_pos: 0 }];
  end.state = { phase: "battle_start", players: {
    0: { lp: 8000, mzone: [{ card: FILLER, name: "魔物狩人", seq: 0, position: "faceup_attack", attack: 1500, defense: 1200, disabled: false }],
      szone: [{ card: SPELL, name: "测试融合魔法", seq: 0, position: "faceup", disabled: false }], grave: [], hand: [] },
    1: { lp: 8000, mzone: [{ card: MONSTER_B, name: "测试怪兽B", seq: 0, position: "faceup_defense", attack: 3000, defense: 2000, disabled: true },
      { card: MONSTER_A, name: "测试怪兽A", seq: 1, position: "faceup_attack", attack: 100, defense: 2100, disabled: false }],
      grave: [{ card: HAND_TRAP, name: "测试手坑", seq: 0 }] } } };
  const equipped = board();
  equipped.players[0].mzone = [{ seq: 0, code: FILLER, position: "faceup_attack" }];
  equipped.players[0].szone = [{ seq: 0, code: SPELL, position: "faceup", equip_to: { player: 0, zone: "mzone", seq: 0 } }];
  const record = (resultCards, observe = null) => finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: equipped, engine: end,
      resultCards, observe }] }] });

  const focused = engineReproConciseText(engineReproDigest(record([{ card: MONSTER_B, controller: 1 },
    { card: HAND_TRAP, controller: 1 }, { card: FUSION, controller: 0 }], "取消攻击后测试怪兽B是否仍被无效"))).split("\n\n");
  // the moment is the battle command the replay stopped at, in players' terms; ATK and DEF both, never only one
  assert.equal(focused[1], results(
    `到我方战斗阶段时，对方场上的「测试怪兽B」：表侧守备表示，攻 3000 / 守 2000，效果被无效；${MONSTER_MISSING}`,
    "到我方战斗阶段时，对方的「测试手坑」在墓地：种类、属性、种族、等级、攻守等状态未取得",
    // this engine state leaves out our banished cards, Extra Deck and Deck: "it is nowhere" is not known
    // (2026-11-29; the card is in fact in the planned Extra Deck)
    "到我方战斗阶段时，我方的「测试融合怪兽」不在引擎返回的区域里，但除外区、额外卡组、卡组未取得，看不出它在哪里"));
  const kinds = engineReproDigest(record([{ card: FUSION, controller: 0 }])).observations.map((item) => [item.kind, Boolean(item.undecided)]);
  assert.deepEqual(kinds, [["state", true]], "nothing is decided about a card that may be in a zone the engine left out");
  assert.equal(engineReproShownStatus(engineReproDigest(record([{ card: FUSION, controller: 0 }]))), "未得出结果");
  // with every zone reported, a card that is in none of them is nowhere, and that is a result
  const complete = structuredClone(end);
  for (const side of [0, 1]) for (const zone of ["mzone", "szone", "hand", "grave", "removed", "extra", "deck"]) complete.state.players[side][zone] ??= [];
  const nowhere = (controller) => engineReproConciseText(engineReproDigest(finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: equipped, engine: complete,
      resultCards: [{ card: FUSION, controller }] }] }] }))).split("\n\n");
  assert.deepEqual(nowhere(0).slice(0, 2), ["【ygopro 引擎复现（实验性）】已复现",
    results("到我方战斗阶段时，我方的「测试融合怪兽」不在场上，也不在手卡、墓地、除外区、卡组和额外卡组里")]);
  assert.equal(nowhere(null)[1], results("到我方战斗阶段时，「测试融合怪兽」不在双方的场上，也不在双方的手卡、墓地、除外区、卡组和额外卡组里"));
  // the field cards are all on the board line (the attacker is a filler card), an equip card names its monster
  assert.equal(focused[2], "局面：我方场上 魔物狩人（表侧攻击）、测试融合魔法（装备给魔物狩人），手卡 测试融合魔法，额外卡组 测试融合怪兽；"
    + "对方场上 测试怪兽A（表侧攻击）、测试怪兽B（里侧守备），手卡 测试手坑（另有填充卡）。");
  // a focus monster that is not negated says so
  const enabled = engineReproConciseText(engineReproDigest(record([{ card: MONSTER_A, controller: 1 }]))).split("\n\n")[1];
  // (the section prints the reader's form of a card state; `body` below is what the answer-writing model is given)
  assert.equal(enabled, results(`到我方战斗阶段时，对方场上的「测试怪兽A」：表侧攻击表示，攻 100 / 守 2100，效果没有被无效；${MONSTER_MISSING}`));
  // without result cards: every card on both fields, spells and traps too, goes to the conclusion call; the
  // section prints none of them and does not claim a result
  const whole = engineReproDigest(record(null));
  assert.deepEqual(whole.observations.map((item) => [item.kind, item.body]), [
    ["field", `到我方战斗阶段时，我方场上的「魔物狩人」：表侧攻击表示，攻击力 1500，守备力 1200，效果没有被无效；${MONSTER_MISSING}`],
    ["field", "到我方战斗阶段时，我方场上的「测试融合魔法」：表侧表示，效果没有被无效；种类、指示物、装备对象、持续对象、持有者未取得"],
    ["field", `到我方战斗阶段时，对方场上的「测试怪兽B」：表侧守备表示，攻击力 3000，守备力 2000，效果被无效；${MONSTER_MISSING}`],
    ["field", `到我方战斗阶段时，对方场上的「测试怪兽A」：表侧攻击表示，攻击力 100，守备力 2100，效果没有被无效；${MONSTER_MISSING}`]]);
  const all = engineReproConciseText(whole);
  assert.deepEqual(all.split("\n\n"), ["【ygopro 引擎复现（实验性）】未得出结果", CONCISE_NO_CONCLUSION, CONCISE_DISCLAIMER]);
  for (const text of [focused.join("\n\n"), enabled, all]) assertConcise(text);
});

test("不适用: one plain sentence per planner reason; no steps, no assumptions, no Q&A line", () => {
  for (const code of ["pure_rule", "archetype_level", "tournament_policy", "ruleset_version"]) {
    const record = finished({ cards, plan: { applicability: "not_applicable", reason_code: code, archetype_name: null,
      assumptions: ["不应出现"], sub_questions: [] }, subQuestions: [] });
    assert.equal(record.summary.status, "不适用");
    const text = engineReproConciseText(engineReproDigest(record), { officialQaMatches: EXACT_MATCH });
    assert.equal(text, `【ygopro 引擎复现（实验性）】不适用\n\n原因：${REASON_PLAIN[code]}。`, code);
  }
  const noCard = finished({ preStatus: { status: "不适用", reason: "no_card_mentioned", detail: "没有抽取到卡名" } });
  assert.equal(engineReproConciseText(engineReproDigest(noCard)), "【ygopro 引擎复现（实验性）】不适用\n\n原因：题目没有点名具体的卡。");
});

const reproducedRecord = () => {
  const idle = decision(3, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" }]);
  return finished({ cards, plan: { applicability: "applicable", assumptions: [] },
    subQuestions: [{ id: "q1", branches: [{ id: "b1", scenario: board(), engine: replayed([{ index: 0, after: 0, player: 0,
      decision_kind: "idle", target: { card: SPELL }, result: "present", windows: [window(idle, true)], ambiguous: false }], [idle]) }] }] });
};

test("the section names ygopro: header, lead line and disclaimer", () => {
  const record = reproducedRecord();
  const lines = engineReproConciseText(engineReproDigest(record)).split("\n\n");
  assert.equal(lines[0], "【ygopro 引擎复现（实验性）】已复现");
  assert.match(lines[1], /^ygopro（MyCard 版核心）的运行结果：\n- /u);
  assert.equal(lines.at(-1), "ygopro 只显示它运行的结果，卡片脚本可能有 bug，不代表官方裁定。");
  assert.equal(CONCISE_DISCLAIMER, lines.at(-1));
  for (const status of ["未复现", "不适用"]) {
    const failed = { summary: { status, reasonCodes: ["engine_error"] } };
    assert.match(engineReproConciseText(engineReproDigest(failed)), /^【ygopro 引擎复现（实验性）】/u);
  }
});

test("official Q&A line: only for the judge's EXACT matches; wording, two titles at most, brackets, long titles", () => {
  const record = reproducedRecord();
  const digest = engineReproDigest(record);
  const lines = (matches) => engineReproConciseText(digest, { officialQaMatches: matches }).split("\n\n");
  assert.equal(officialQaExactLine([{ title: "题A" }]),
    "判断模型认为官方 Q&A【题A】与本题条件一致，以该官方 Q&A 为准；ygopro 的结果只作参考。");
  assert.equal(lines([{ title: "题A" }]).at(-2), officialQaExactLine([{ title: "题A" }]));
  assert.equal(lines([{ title: "题A" }]).at(-1), CONCISE_DISCLAIMER);
  assert.equal(officialQaExactLine([{ title: "题A" }, { title: "题B" }]),
    "判断模型认为官方 Q&A【题A】【题B】与本题条件一致，以这些官方 Q&A 为准；ygopro 的结果只作参考。");
  assert.equal(officialQaExactLine([{ title: "题A" }, { title: "题B" }, { title: "题C" }, { title: "题A" }]),
    "判断模型认为官方 Q&A【题A】【题B】等 3 条与本题条件一致，以这些官方 Q&A 为准；ygopro 的结果只作参考。");
  assert.equal(officialQaExactLine([{ title: "「卡」的【1】效果\n能否发动？" }]),
    "判断模型认为官方 Q&A【「卡」的［1］效果 能否发动？】与本题条件一致，以该官方 Q&A 为准；ygopro 的结果只作参考。");
  const long = officialQaExactLine([{ title: "长".repeat(200) }]);
  assert.ok(long.includes(`【${"长".repeat(120)}…】`));
  // no EXACT match, no line: the old "not found" sentence is gone in every case
  for (const none of [undefined, null, [], [{ title: "" }], [{}], "EXACT"]) {
    const shown = lines(none);
    assert.equal(shown.at(-1), CONCISE_DISCLAIMER);
    assert.ok(!shown.some((line) => line.includes("官方 Q&A")), String(none));
  }
});

test("the final answer object never carries the judge material from the continuation", async () => {
  const marker = "SYNTHETIC-JUDGE-MATERIAL";
  const answer = await finalizePreparedRagRulingQuestion({
    continuation: { schemaVersion: 1, mode: "rag_baseline", evidence: { officialQaRelated: [] },
      promptBundle: { prompt: "Synthetic saved prompt", modelEvidence: {}, allowedEvidenceIds: [] },
      cardResolution: { resolvedCards: [] },
      officialQaJudgeInput: { schema: "official-qa-judge-input/v1", userQuery: marker, userCards: [],
        candidates: [{ id: "qa-1", rawQuestion: marker }] } },
    env: { RAG_MODEL_PROVIDER: "mock" },
    modelInvoker: async () => "主回答",
    fetchImpl: async () => { throw new Error("network is not allowed in this test"); },
  });
  assert.ok(!JSON.stringify(answer).includes(marker));
});

test("battle timings reported by the engine replace the stale phase in time labels", () => {
  // During the battle and damage steps the engine's decision phase stays at battle_start; newer engine
  // builds add timing.at (ocg-sim-core harness "at"). Windows without it keep the phase label.
  const option = { id: 0, cmd: "chain", card: HAND_TRAP, name: "测试手坑", controller: 1, from: "hand" };
  const at = (d, id, text, value) => ({ ...d, phase: "battle_start", timing: { id, text, at: value } });
  const start = at(decision(9, "chain", 1, [option]), 40, "伤害步骤开始时", "damage_step_start");
  const before = at(decision(12, "chain", 1, [option]), 41, "伤害计算前", "before_damage_calc");
  const own = at(decision(14, "chain", 0, [{ ...option, controller: 0, card: SPELL, name: "测试融合魔法" }]), 41, "伤害计算前",
    "before_damage_calc");
  const stale = { ...decision(16, "chain", 1, []), phase: "battle_start" };
  const win = (d, hit) => ({ ...window(d, hit), timing: d.timing });
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      engine: replayed([
        { index: 0, after: 4, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "present",
          windows: [win(before, true)], ambiguous: false },
        { index: 1, after: 4, player: 0, decision_kind: "chain", target: { card: SPELL }, result: "present",
          windows: [win(own, true)], ambiguous: false },
        { index: 2, after: 3, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "absent",
          windows: [win(stale, false)], ambiguous: false },
      ], [start, before, own, stale]) }] }] });
  const text = engineReproConciseText(engineReproDigest(record));
  assert.ok(text.includes("对方在我方回合的伤害计算前可以选择「发动测试手坑」"), text);
  assert.ok(text.includes("我方在伤害计算前可以选择「发动测试融合魔法」"), text);
  assert.ok(text.includes("对方在我方战斗阶段开始没有出现「测试手坑」的发动机会"), "no timing: the phase label stays");
  assertConcise(text);
});

test("windows at one time are told apart by the chain state; every window that offered the target counts", () => {
  // The Honest pattern: our activation at 伤害计算前 (chain link 1), the opponent's window while it waits on
  // the chain, then the window again after the chain resolved. The chain state is the engine's own
  // (window chain_links / after_chain_end / in_activation / in_resolution, ocg-sim-core 2026-10-18).
  const option = { id: 0, cmd: "chain", card: HAND_TRAP, name: "测试手坑", controller: 1, from: "hand" };
  const at = (d, value) => ({ ...d, phase: "battle_start", timing: { id: 0, text: "", at: value } });
  const win = (d, hit, chain) => ({ ...window(d, hit), timing: d.timing, in_activation: false, in_resolution: false,
    after_chain_end: false, ...chain });
  const start = at(decision(9, "chain", 1, [option]), "damage_step_start");
  const during = at(decision(12, "chain", 1, [option]), "before_damage_calc");
  const after = at(decision(15, "chain", 1, [option]), "before_damage_calc");
  const main = decision(20, "chain", 1, [option]);
  const summonWindow = decision(22, "chain", 1, [option]);
  const resolving = { ...decision(30, "yesno", 1, []), kind: "yesno" };
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      engine: replayed([
        { index: 0, after: 3, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "present", ambiguous: false,
          windows: [win(start, true, { chain_links: 0 }), win(during, true, { chain_links: 1 }),
            win(after, true, { chain_links: 0, after_chain_end: true })] },
        { index: 1, after: 5, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "present", ambiguous: false,
          windows: [win(main, true, { chain_links: 1 }), win(summonWindow, true, { chain_links: 0 })] },
        { index: 2, after: 6, player: 1, decision_kind: "yesno", target: { card: HAND_TRAP }, result: "present", ambiguous: false,
          windows: [win(resolving, true, { chain_links: 0, in_resolution: true })] },
      ], [start, during, after, main, summonWindow, resolving]) }] }] });
  const digest = engineReproDigest(record);
  assert.deepEqual(digest.subQuestions[0].branches[0].probes.map((probe) => probe.when), [
    ["我方回合的伤害步骤开始时", "我方回合的伤害计算前（连锁 1 处理前、连锁处理完毕后）"],
    ["我方主要阶段1（连锁 1 处理前、没有连锁时）"],
    ["我方主要阶段1（连锁 1 处理中）"],
  ]);
  const text = engineReproConciseText(digest);
  assert.ok(text.includes("对方在我方回合的伤害步骤开始时、我方回合的伤害计算前（连锁 1 处理前、连锁处理完毕后）可以选择「发动测试手坑」"), text);
  assertConcise(text);
});

test("yes/no probes: a prompt that names the card is quoted; only the generic offer is called an activation", () => {
  const prompt = (index, kind, extra) => ({ decision: index, kind, phase: "main1", hint: null, options: [], contains_target: true,
    chain_links: 0, in_activation: false, in_resolution: true, after_chain_end: false, ...extra });
  const replacement = prompt(31, "effect_yn", { desc: 96, desc_text: "是否使用[%ls]的效果代替破坏？",
    card: { card: MONSTER_A, name: "测试怪兽A", from: "mzone" } });
  const generic = prompt(32, "effect_yn", { desc: 221, desc_text: "是否发动效果？", in_resolution: false,
    card: { card: MONSTER_B, name: "测试怪兽B", from: "grave" } });
  const opponentAsked = prompt(33, "yesno", { desc: HAND_TRAP * 16 + 1, desc_text: "是否把怪兽从手卡特殊召唤？" });
  const quiet = { ...prompt(34, "yesno", { desc: 30, desc_text: "是否继续攻击？", in_resolution: false }), contains_target: false };
  const d = (index, player) => decision(index, "effect_yn", player);
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      engine: replayed([
        { index: 0, after: 1, player: 0, decision_kind: "effect_yn", target: { card: MONSTER_A }, result: "present", windows: [replacement] },
        { index: 1, after: 1, player: 0, decision_kind: "effect_yn", target: { card: MONSTER_B }, result: "present", windows: [generic],
          card_level_only: true },
        { index: 2, after: 1, player: 1, decision_kind: "yesno", target: { card: HAND_TRAP }, result: "present", windows: [opponentAsked] },
        { index: 3, after: 1, player: 1, decision_kind: "yesno", target: { card: SPELL }, result: "absent", windows: [quiet] },
      ], [d(31, 0), d(32, 0), d(33, 1), d(34, 1)]) }] }] });
  const text = engineReproConciseText(engineReproDigest(record));
  assert.ok(text.includes("我方在主要阶段1（连锁 1 处理中）被询问「是否使用测试怪兽A的效果代替破坏？」"), text);
  assert.ok(text.includes("我方在主要阶段1可以选择「发动测试怪兽B」（只能确认到卡，不能确认是哪个效果）"), text);
  assert.ok(text.includes("对方在我方主要阶段1（连锁 1 处理中）被询问「是否把怪兽从手卡特殊召唤？」"), text);
  assert.ok(text.includes("对方在我方主要阶段1没有被问到关于「测试融合魔法」的是/否询问"), text);
  assert.doesNotMatch(text, /发动测试怪兽A|发动测试手坑/u);
  assertConcise(text);
});

test("older engine results without chain fields read as before (no chain state)", () => {
  const option = { id: 0, cmd: "chain", card: HAND_TRAP, name: "测试手坑", controller: 1, from: "hand" };
  const d = { ...decision(12, "chain", 1, [option]), phase: "battle_start", timing: { id: 41, text: "伤害计算前", at: "before_damage_calc" } };
  const later = { ...d, index: 15 };
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      engine: replayed([{ index: 0, after: 4, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "present",
        windows: [{ ...window(d, true), timing: d.timing }, { ...window(later, true), timing: later.timing, chain_links: "1" }],
        ambiguous: false }], [d, later]) }] }] });
  assert.deepEqual(engineReproDigest(record).subQuestions[0].branches[0].probes[0].when, ["我方回合的伤害计算前"]);
});

test("the reproduction's own daily budget or per-minute limit: one line that names ygopro", () => {
  const refused = (code) => ({ cards, error: { code, message: code }, summary: { status: "未复现", reasonCodes: ["budget_exceeded"], flags: [] },
    plan: { applicability: "applicable", assumptions: ["不应出现"] }, subQuestions: [] });
  for (const code of ["engine_repro_daily_budget_exceeded", "engine_repro_rate_limited"]) {
    const digest = engineReproDigest(refused(code));
    assert.equal(digest.admissionLimit, code);
    const text = engineReproConciseText(digest, { officialQaMatches: EXACT_MATCH });
    assert.equal(text, ADMISSION_LIMIT_LINES[code]);
    assert.doesNotMatch(text, /\n/u, "a single line");
    assert.match(text, /^【ygopro 引擎复现（实验性）】.*ygopro/u);
  }
  assert.equal(ADMISSION_LIMIT_LINES.engine_repro_daily_budget_exceeded, "【ygopro 引擎复现（实验性）】今日额度已用完，本题没有完成 ygopro 复现。");
  assert.equal(ADMISSION_LIMIT_LINES.engine_repro_rate_limited, "【ygopro 引擎复现（实验性）】每分钟次数已达上限，本题没有运行 ygopro 复现。");
  // the engine's own run limit (no admission error code) keeps the status and the plain reason
  const engineLimit = engineReproDigest({ cards, summary: { status: "未复现", reasonCodes: ["budget_exceeded"] } });
  assert.equal(engineLimit.admissionLimit, null);
  assert.equal(engineReproConciseText(engineLimit), `【ygopro 引擎复现（实验性）】未复现\n\n原因：${REASON_PLAIN.budget_exceeded}。`);
});

test("append: the answer text gets the short section only; the full replay stays in engineRepro.rendered", () => {
  const record = reproducedRecord();
  record.conclusion = { status: "done", perQuestion: [
    { index: 0, verdict: "observed", sentence: "可以发动测试融合魔法。", used: [{ id: "o1" }] }] };
  const section = { status: "done", questionStatus: record.summary.status, rendered: record.rendered, digest: engineReproDigest(record) };
  const footer = "\n\n实际最终模型：m；请求推理强度：low";
  const answer = { shortAnswer: `主回答${footer}`, generation: { embeddedInAnswerText: true, answerTextFooter: footer },
    debug: { retrievalCounts: { officialQaDirectCandidates: 1, officialQaRelated: 2 } } };
  const judge = { status: "done", promptVersion: "official-qa-correspondence-v1", model: "gpt-6-luna", effort: "low",
    candidateCount: 2, exact: [{ id: "qa-1", title: "题A", handle: "h1" }], ms: 4000, costUsd: 0.0003,
    assessments: [{ id: "qa-1", verdict: "EXACT", differences: [], reason: "r1" },
      { id: "qa-2", verdict: "PARTIAL", differences: ["时点"], reason: "r2" }] };
  const out = appendEngineReproSection(answer, section, { officialQaJudge: judge });
  const concise = engineReproSectionText(section, { officialQaMatches: judge.exact });
  assert.ok(concise.includes(officialQaExactLine(judge.exact)));
  assert.equal(out.shortAnswer, `主回答\n\n${concise}${footer}`);
  assert.equal(out.engineRepro.concise, concise);
  assert.deepEqual(out.engineRepro.officialQaJudge.verdicts, { EXACT: 1, PARTIAL: 1, NOT: 0 });
  assert.deepEqual(out.engineRepro.officialQaJudge.exact, [{ id: "qa-1", title: "题A" }]);
  assert.equal(Object.hasOwn(out.engineRepro, "officialQaState"), false);
  assert.equal(out.engineRepro.rendered, record.rendered);
  // without a judge result, or with any result that is not "done", there is no line
  for (const other of [null, { status: "failed", error: "output_not_json", exact: [{ id: "qa-1", title: "题A" }] },
    { status: "skipped", reason: "no_candidates" }]) {
    const plain = appendEngineReproSection(answer, section, { officialQaJudge: other });
    assert.ok(!plain.engineRepro.concise.includes("官方 Q&A"), JSON.stringify(other));
  }
  assert.equal(appendEngineReproSection(answer, section).engineRepro.officialQaJudge, null);
  assert.ok(!out.shortAnswer.includes(record.rendered.split("\n")[0]), "the full replay header is not in the answer text");
  assertConcise(out.shortAnswer);

  const timeout = engineReproSectionText({ status: "timeout", elapsedMs: 3000, waitedMs: 1500 });
  assert.equal(timeout, "【ygopro 引擎复现（实验性）】未完成\n\n引擎复现超时，暂时没有结果。");
  assert.equal(appendEngineReproSection({ shortAnswer: "a" }, { status: "done" }).shortAnswer, "a");
});

// ---------------------------------------------------------------------------------------------------
// The full card state (2026-10-30): every field the engine can report, 未取得 for the ones it did not.
// ---------------------------------------------------------------------------------------------------

test("card state: an engine reporting every field (ygopro query values) reads in full; nothing is marked 未取得", () => {
  // Spec fields (docs/ocg-engine-integration.md 引擎状态接口规格): QUERY_TYPE / ATTRIBUTE / RACE bits, rank, current and
  // original ATK/DEF, counters, overlay, equip_target, targets, owner. The equip card sits in our zone, the monster
  // (owned by us, controlled by the opponent) in theirs.
  const monster = { card: MONSTER_B, name: "测试怪兽B", seq: 0, position: "faceup_attack", owner: 0, type: 0x1 | 0x20 | 0x800000,
    attribute: 0x20, race: 0x2, rank: 4, attack: 1900, base_attack: 2500, defense: 2100, base_defense: 2100, disabled: false,
    counters: [{ type: 0x1, name: "魔力指示物", count: 2 }], overlay: [FILLER, { card: MONSTER_A, name: "测试怪兽A" }], targets: [] };
  const equip = { card: SPELL, name: "测试融合魔法", seq: 1, position: "faceup", owner: 0, type: 0x2 | 0x40000, disabled: false,
    counters: [], equip_target: { player: 1, location: "mzone", seq: 0, card: MONSTER_B }, targets: [] };
  const link = { card: FUSION, name: "测试融合怪兽", seq: 5, position: "faceup_attack", owner: 1, type: 0x1 | 0x20 | 0x4000000,
    attribute: 0x10, race: 0x1000000, link: 2, link_marker: 0x1 | 0x4, attack: 1500, base_attack: 1500, defense: null, base_defense: null,
    disabled: true, counters: [], overlay: [], targets: [{ player: 1, location: "mzone", seq: 0 }] };
  const grave = { card: HAND_TRAP, name: "测试手坑", seq: 0, type: 0x1 | 0x20, attribute: 0x1, race: 0x4000, level: 3,
    attack: 0, base_attack: 0, defense: 1800, base_defense: 1800 };
  const stopAt = { ...decision(40, "idle", 1, [], 1), phase: "main2" };
  const end = replayed([], []);
  end.decisions = [{ decision: stopAt, by: "end", choice: null, log_pos: 0 }];
  end.log = [{ type: "move", card: HAND_TRAP, name: "测试手坑", from: { player: 1, location: "hand" }, to: { player: 1, location: "grave" },
    reason: ["discard", "cost"] }];
  end.state = { players: { 0: { lp: 8000, mzone: [], szone: [equip], hand: [], grave: [] },
    1: { lp: 8000, mzone: [monster, link], szone: [], hand: [], grave: [grave] } } };
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine: end,
      resultCards: [{ card: MONSTER_B, controller: 1 }, { card: FUSION, controller: 1 }, { card: HAND_TRAP, controller: 1 }] }] }] });
  const digest = engineReproDigest(record);
  assert.deepEqual(digest.observations.map((item) => item.text), [
    "到对方主要阶段2时，对方场上的「测试怪兽B」：表侧攻击表示，种类 怪兽/效果/超量，属性 暗，种族 魔法师，阶级 4，攻击力 1900（原本 2500），"
      + "守备力 2100（原本 2100），效果没有被无效，指示物 魔力指示物 2 个，超量素材 「魔物狩人」、「测试怪兽A」，装备卡 我方的「测试融合魔法」，"
      + "持有者 我方，没有持续对象",
    "到对方主要阶段2时，对方场上的「测试融合怪兽」：表侧攻击表示，种类 怪兽/效果/连接，属性 光，种族 电子界，连接数 2，连接标记 左下、右下，"
      + "攻击力 1500（原本 1500），效果被无效，以「测试怪兽B」为持续对象，没有指示物、装备卡",
    "到对方主要阶段2时，对方的「测试手坑」在墓地（丢弃、代价，送去墓地）：种类 怪兽/效果，属性 地，种族 兽，等级 3，攻击力 0（原本 0），"
      + "守备力 1800（原本 1800）",
  ]);
  assert.ok(digest.observations.every((item) => !item.text.includes("未取得")));
  const state = digest.subQuestions[0].branches[0].end.focus[0];
  assert.deepEqual({ ...state.values }, { position: "faceup_attack", type: ["怪兽", "效果", "超量"], attribute: ["暗"], race: ["魔法师"],
    rank: 4, attack: 1900, baseAttack: 2500, defense: 2100, baseDefense: 2100, disabled: false, counters: ["魔力指示物 2 个"],
    overlay: ["「魔物狩人」", "「测试怪兽A」"], equippedBy: ["我方的「测试融合魔法」"], targets: [], owner: 0 });
  assert.deepEqual(state.missing, []);
  // the equip card on our side, seen from the field listing
  const spell = normalizeCardState(equip, { side: 0, location: "szone", names: new Map([[MONSTER_B, "测试怪兽B"]]),
    field: [{ player: 1, zone: "mzone", location: "mzone", seq: 0, entry: monster, name: "测试怪兽B" }] });
  assert.equal(cardStateText(spell), "我方场上的「测试融合魔法」：表侧表示，种类 魔法/装备，效果没有被无效，装备给对方的「测试怪兽B」，没有指示物、持续对象");
});

test("card state: an engine reporting only position, ATK/DEF and negation names every other field as 未取得", () => {
  const entry = { card: MONSTER_B, name: "测试怪兽B", seq: 0, position: "faceup_attack", attack: 1900, defense: 1200, disabled: false };
  const state = normalizeCardState(entry, { side: 1, location: "mzone", names: new Map(), field: [] });
  assert.equal(cardStateText(state), "对方场上的「测试怪兽B」：表侧攻击表示，攻击力 1900，守备力 1200，效果没有被无效，没有装备卡；"
    + "种类、属性、种族、等级/阶级/连接数、原本攻击力、原本守备力、指示物、超量素材、持续对象、持有者未取得");
  assert.deepEqual(state.missing, ["种类", "属性", "种族", "等级/阶级/连接数", "原本攻击力", "原本守备力", "指示物", "超量素材", "持续对象", "持有者"]);
  // nothing at all reported but the card itself: every field named, ATK/DEF included
  const bare = normalizeCardState({ card: MONSTER_B, seq: 0 }, { side: 0, location: "mzone", names: new Map([[MONSTER_B, "测试怪兽B"]]) });
  assert.equal(cardStateText(bare), "我方场上的「测试怪兽B」：表示形式、种类、属性、种族、等级/阶级/连接数、攻击力、原本攻击力、守备力、原本守备力、"
    + "效果是否被无效、指示物、超量素材、装备卡、持续对象、持有者未取得");
  // a set spell/trap and a card off the field
  assert.equal(cardStateText(normalizeCardState({ card: SPELL, seq: 2, position: "facedown" }, { side: 0, location: "szone",
    names: new Map([[SPELL, "测试融合魔法"]]) })), "我方场上的「测试融合魔法」：盖放；种类、效果是否被无效、指示物、装备对象、持续对象、持有者未取得");
  assert.equal(cardStateText(normalizeCardState({ card: HAND_TRAP, seq: 0, position: "facedown" }, { side: 1, location: "removed",
    names: new Map([[HAND_TRAP, "测试手坑"]]) })), "对方的「测试手坑」被除外（里侧）：种类、属性、种族、等级、攻守等状态未取得");
  // a reported null does not apply (no DEF line for it) and is not 未取得
  const nulls = normalizeCardState({ ...entry, defense: null, base_defense: null }, { side: 1, location: "mzone", field: [] });
  assert.doesNotMatch(cardStateText(nulls), /守备力/u);
});

test("card state: complete engine null fields stay inapplicable, while a real zero scale is preserved", () => {
  // Card entry from the complete-state engine's recorded HTTP attribute scenario (c5e7b99).
  const entry = { card: 38811586, name: "真炎龙 白界龙", seq: 0, position: "faceup_attack", controller: 0, owner: 0,
    type: 97, attribute: 1, race: 8192, level: 8, rank: null, link: null, link_marker: null,
    attack: 3000, defense: 2500, base_attack: 3000, base_defense: 2500, lscale: null, rscale: null,
    disabled: false, counters: [], overlay: [], equip_target: null, targets: [] };
  const normalize = (extra = {}) => normalizeCardState({ ...entry, ...extra }, { side: 0, location: "mzone", field: [] });
  const full = normalize();
  assert.deepEqual(full.missing, []);
  assert.match(cardStateText(full), /属性 地，种族 龙，等级 8/u);
  assert.doesNotMatch(cardStateText(full), /灵摆刻度|阶级|连接数/u);
  assert.equal(Object.hasOwn(full.values, "scales"), false);

  for (const [type, key, label] of [[33, "level", "等级"], [0x800021, "rank", "阶级"], [0x4000021, "link", "连接数"]]) {
    const state = normalize({ type, [key]: null });
    assert.equal(Object.hasOwn(state.values, key), false);
    assert.equal(state.missing.includes(label), false, "explicit null is not a missing field");
    assert.ok(!state.parts.some((part) => part.startsWith(label)), cardStateText(state));
  }
  const zero = normalize({ type: 0x1000021, lscale: 0, rscale: 0 });
  assert.deepEqual(zero.values.scales, { left: 0, right: 0 });
  assert.match(cardStateText(zero), /灵摆刻度 0/u);
  const oneSide = normalize({ type: 0x1000021, lscale: null, rscale: 4 });
  assert.deepEqual(oneSide.values.scales, { left: null, right: 4 });
  assert.match(cardStateText(oneSide), /灵摆刻度 右 4/u);
  assert.doesNotMatch(cardStateText(oneSide), /左 0|NaN/u);
});

test("card state: legacy counter dictionaries retain their observed counts alongside new counter lists", () => {
  // The older recorded HTTP counter scenario supplies this dictionary instead of a list.
  const entry = { card: 71413901, name: "魔导战士 破坏者", seq: 0, position: "faceup_attack",
    attack: 1900, defense: 1000, disabled: false, counters: { "0x1": 1 } };
  const normalize = (card) => normalizeCardState(card, { side: 0, location: "mzone", field: [] });
  const old = normalize(entry);
  assert.deepEqual(old.values.counters, ["种类 0x1 的指示物 1 个"]);
  assert.equal(old.none.includes("指示物"), false);
  assert.equal(old.missing.includes("指示物"), false);
  const current = normalize({ ...entry, counters: [{ type: 1, count: 1, name: "魔力指示物" }] });
  assert.deepEqual(current.values.counters, ["魔力指示物 1 个"]);
  for (const counters of [{}, []]) assert.equal(normalize({ ...entry, counters }).none.includes("指示物"), true);
  const { counters, ...withoutCounters } = entry;
  assert.equal(normalize(withoutCounters).missing.includes("指示物"), true);
});

// ---------------------------------------------------------------------------------------------------
// Why a part was not reproduced: the specific record, never the old catch-all sentence.
// ---------------------------------------------------------------------------------------------------

const engineFor = ({ reproduce } = {}) => async (op, body) => {
  if (op === "cards") return { cards: (body.codes || []).map((code) => ({ code, exists: true, name: "灰流丽", types: ["怪兽"], text: "t" })) };
  if (op === "related") return { related: [] };
  if (op === "reproduce") return { result: reproduce ? reproduce(body) : { status: "replayed", probes: [], scenario: body.scenario } };
  throw new Error(op);
};
const ashIdentity = { resolved: [{ cid: "12950", mentionedAs: ["灰流丽"], resolutionSources: [] }], unresolved: [], groupMentions: [] };
const ashCards = new Map([["12950", { id: "12950", name: "灰流丽", effectText: "t" }]]);
const reproduceWith = (outputs, { engine = engineFor(), identity = ashIdentity } = {}) => runEngineReproduction({ question: "q",
  identity, cardsById: ashCards, cidMap: { 12950: 14558127 }, engine, clock: () => 0,
  modelCall: async ({ stage }) => outputs[stage] });
const sectionOf = (record) => engineReproConciseText(engineReproDigest(record));
const ashBranch = (id, extra = {}) => ({ id, assumption: null, observe: "x", scenario: { first_player: 0, players: [{ hand: [14558127] }, {}] },
  actions: { setup: [] }, ...extra });
const ashPlan = (subQuestions) => ({ applicability: "applicable", reason_code: null, archetype_name: null, quoted_span: "q",
  what_not_why: false, assumptions: [], extra_cards: [], sub_questions: subQuestions });

test("no plan came out of the planner: each round's own outcome is the reason", async () => {
  const truncated = { status: "incomplete", incomplete: { reason: "max_output_tokens" }, outputText: "{\"applicability\":\"appl" };
  const cut = await reproduceWith({ plan: truncated, repair: truncated });
  assert.equal(cut.summary.status, "未复现");
  assert.deepEqual(cut.planFailures, [{ call: "plan", kind: "truncated" }, { call: "repair", kind: "truncated" }]);
  assert.equal(sectionOf(cut), "【ygopro 引擎复现（实验性）】未复现\n\n原因：规划模型没有写出能交给引擎的局面和操作步骤：第一次输出太长被截断；修复时输出太长被截断。");
  const invalid = { status: "completed", outputText: JSON.stringify({ applicability: "maybe", sub_questions: [] }) };
  const checked = await reproduceWith({ plan: invalid, repair: { status: "completed", outputText: "不是 JSON" } });
  assert.deepEqual([checked.summary.status, checked.summary.reasonCodes], ["未复现", ["invalid_input"]]);
  // the checker's own words ("applicability 取值无效") stay in the record, not in the section
  assert.deepEqual(checked.planFailures[0], { call: "plan", kind: "check", problems: ["applicability 取值无效"], plain: [] });
  assert.equal(sectionOf(checked), "【ygopro 引擎复现（实验性）】未复现\n\n原因：规划模型没有写出能交给引擎的局面和操作步骤：第一次写的没通过格式检查；修复时输出的格式不对。");
  for (const record of [cut, checked]) {
    assertConcise(sectionOf(record));
    assert.doesNotMatch(sectionOf(record), new RegExp(REASON_PLAIN.invalid_input.replace(/[()（）]/gu, "."), "u"));
  }
});

test("a card the plan was not given: what is said about it is what the lookup established", async () => {
  // 2026-11-29 review: the lookup of the card's name timed out, and the section said ygopro's database has no
  // such card. Three things can be known about such a card: its name, that the engine's database has no card
  // with that number (exists: false), or nothing (the lookup failed, or its answer did not cover the card).
  const head = "【ygopro 引擎复现（实验性）】未复现\n\n原因：复现器为这一问写的局面和操作步骤没有通过检查：";
  const planWith = (codes, extra = []) => ({ status: "completed", outputText: JSON.stringify({ ...ashPlan([{ id: "q1", quoted_span: "q",
    unrepresentable: null, branches: [ashBranch("b1", { scenario: { first_player: 0, players: [{ hand: codes }, {}] } })] }]), extra_cards: extra }) });
  const known = (code) => ({ code, exists: true, name: code === 23434538 ? "增殖的G" : "灰流丽", types: ["怪兽"], text: "t" });
  const UNKNOWN = [23434538, 99999999, 88888888];
  const run = async (lookup, codes = UNKNOWN, extra = []) => {
    const engine = async (op, body) => (op === "cards" && (body.codes || []).some((code) => UNKNOWN.includes(code) || code === 77777777)
      ? lookup(body.codes) : engineFor()(op, body));
    const plan = planWith(codes, extra);
    return reproduceWith({ plan, repair: plan }, { engine });
  };
  const plainOf = (record) => record.subQuestions[0].branches[0].planProblemsPlain;

  // the lookup times out: nothing is known about the cards, and nothing is claimed about ygopro's database
  const timedOut = await run(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); }, [23434538]);
  assert.deepEqual(plainOf(timedOut), ["用到了没有登记的卡：1 张没查到卡名的卡"]);
  assert.equal(sectionOf(timedOut), `${head}用到了没有登记的卡：1 张没查到卡名的卡。`);
  assert.doesNotMatch(sectionOf(timedOut), /卡库里没有|卡库里找不到/u);
  // the checker's own words, for the planner and the record, are the same as before
  assert.deepEqual(timedOut.subQuestions[0].branches[0].planProblems,
    ["卡号 23434538 不在允许的卡号列表中（题目中的卡、填充卡、相关卡、通用工具卡、机制示例卡；其他卡写卡名）"]);

  // one named, one the database does not have, one the answer left out
  const mixed = await run(async (codes) => ({ cards: codes.filter((code) => code !== 88888888)
    .map((code) => (code === 99999999 ? { code, exists: false } : known(code))) }));
  assert.deepEqual(plainOf(mixed), ["用到了没有登记的卡：「增殖的G」、另外 1 张 ygopro 卡库里没有的卡、1 张没查到卡名的卡"]);
  // an answer without a yes or no for the card is no answer
  const vague = await run(async (codes) => ({ cards: codes.map((code) => ({ code, name: "?" })) }), [99999999]);
  assert.deepEqual(plainOf(vague), ["用到了没有登记的卡：1 张没查到卡名的卡"]);
  const malformed = await run(async () => ({ cards: null }), [99999999, 88888888]);
  assert.deepEqual(plainOf(malformed), ["用到了没有登记的卡：2 张没查到卡名的卡"]);
  // only the engine's own "no such card" is reported as that
  const absent = await run(async (codes) => ({ cards: codes.map((code) => ({ code, exists: false })) }), [99999999]);
  assert.deepEqual(plainOf(absent), ["用到了没有登记的卡：1 张 ygopro 卡库里没有的卡"]);

  // the plan's own extra_cards: the same three states
  const extra = (lookup) => run(lookup, [14558127], [{ code: 77777777, name: "测试外加卡" }]).then((record) => record.planFailures.at(-1).plain);
  assert.deepEqual(await extra(async (codes) => ({ cards: codes.map((code) => ({ code, exists: false })) })),
    ["另外用到的「测试外加卡」在 ygopro 的卡库里找不到"]);
  assert.deepEqual(await extra(async () => ({ cards: [] })), ["另外用到的「测试外加卡」没能在 ygopro 的卡库里查到（查卡没有返回这张卡）"]);
  assert.deepEqual(await extra(async (codes) => ({ cards: codes.map((code) => ({ code, exists: true, name: "别的名字" })) })),
    ["另外用到的「测试外加卡」和 ygopro 卡库里那个卡号的卡「别的名字」对不上"]);
});

test("a branch the plan check or the engine refused: the reason in players' words, the checker's own text only in the record", async () => {
  // 2026-11-29: the section used to print the checker's and the validator's own lines to players
  // ("卡号 35480699 不在允许的卡号列表中（…extra_cards）", "$.players[0].pzone[0]: does not match any allowed form").
  const head = "【ygopro 引擎复现（实验性）】未复现\n\n原因：";
  const planWith = (codes) => ({ status: "completed", outputText: JSON.stringify(ashPlan([{ id: "q1", quoted_span: "q", unrepresentable: null,
    branches: [ashBranch("b1", { scenario: { first_player: 0, players: [{ hand: codes }, {}] } })] }])) });
  // a card the engine knows (named), and one it does not
  const engine = async (op, body) => (op === "cards" ? { cards: (body.codes || []).map((code) => (code === 99999999
    ? { code, exists: false } : { code, exists: true, name: code === 23434538 ? "增殖的G" : "灰流丽", types: ["怪兽"], text: "t" })) }
    : engineFor()(op, body));
  const notAllowed = planWith([23434538, 99999999]);
  const refused = await reproduceWith({ plan: notAllowed, repair: notAllowed }, { engine });
  const branch = refused.subQuestions[0].branches[0];
  assert.deepEqual(branch.planProblems, [
    "卡号 23434538 不在允许的卡号列表中（题目中的卡、填充卡、相关卡、通用工具卡、机制示例卡；其他卡写卡名）",
    "卡号 99999999 不在允许的卡号列表中（题目中的卡、填充卡、相关卡、通用工具卡、机制示例卡；其他卡写卡名）"]);
  assert.deepEqual(branch.planProblemsPlain, ["用到了没有登记的卡：「增殖的G」、另外 1 张 ygopro 卡库里没有的卡"]);
  assert.equal(sectionOf(refused), `${head}复现器为这一问写的局面和操作步骤没有通过检查：用到了没有登记的卡：「增殖的G」、另外 1 张 ygopro 卡库里没有的卡。`);
  assert.doesNotMatch(sectionOf(refused), /卡号|extra_cards|允许的卡号列表/u);
  // an older record has only the checker's words: a general sentence, never those words
  const older = structuredClone(refused);
  delete older.subQuestions[0].branches[0].planProblemsPlain;
  assert.equal(sectionOf(older), `${head}复现器为这一问写的局面和操作步骤没有通过格式检查，所以没有运行。`);

  // the engine's validator: which part of the board it refused, in words; its message stays in the record
  const plan = { status: "completed", outputText: JSON.stringify(ashPlan([{ id: "q1", quoted_span: "q", unrepresentable: null, branches: [ashBranch("b1")] }])) };
  const engineSaid = (result) => reproduceWith({ plan, repair: plan }, { engine: engineFor({ reproduce: () => result }) });
  const schema = await engineSaid({ status: "invalid_input", reason_code: "invalid_input", errors: ["$.players[0].pzone[0]: does not match any allowed form"] });
  assert.equal(sectionOf(schema), `${head}复现器写的局面或操作步骤不符合引擎的格式（我方灵摆区），引擎没有运行。`);
  assert.match(schema.rendered, /does not match any allowed form/u, "the full record keeps the validator's message");
  const step = await engineSaid({ status: "invalid_input", reason_code: "invalid_input", errors: ["$.setup[3].choose: additional property 'x'"] });
  assert.equal(sectionOf(step), `${head}复现器写的局面或操作步骤不符合引擎的格式（第 4 步操作），引擎没有运行。`);
  const unknownCard = await engineSaid({ status: "not_reproduced", reason_code: "identity", errors: ["players[1].grave[0]: card 99 not in the card database"] });
  assert.equal(sectionOf(unknownCard), `${head}复现器写的局面里有 ygopro 卡库里没有的卡（对方墓地），引擎没有运行。`);
  const cannotBuild = await engineSaid({ status: "not_reproduced", reason_code: "unrepresentable", errors: ["players[0].mzone[0]: link monsters can only be in face-up attack position"] });
  assert.equal(sectionOf(cannotBuild), `${head}复现器写的初始局面 ygopro 摆不出来（我方怪兽区），引擎没有运行。`);
  for (const record of [refused, older, schema, step, unknownCard, cannotBuild]) {
    assertConcise(sectionOf(record));
    assert.doesNotMatch(sectionOf(record), /players\[|\$\.|does not match|not in the card database/u);
  }
});

test("identity and run-time failures: which card, which service", async () => {
  // A record stored before 2026-11-30: one name the main answer could not place ended the reproduction before
  // the planner (since then the name goes to the planner, tests/engine-repro-mechanism.test.mjs).
  const unknown = finished({ preStatus: { status: "未复现", reason: "identity", detail: "无法确认身份：「某张卡」", unresolved: ["某张卡"], unmapped: [] } });
  assert.equal(sectionOf(unknown), "【ygopro 引擎复现（实验性）】未复现\n\n原因：没法确认题目里的卡：「某张卡」没能确定是哪张卡。");
  const failed = (error, reason = "engine_error") => sectionOf({ cards, error, summary: { status: "未复现", reasonCodes: [reason], flags: [] },
    subQuestions: [{ id: "q1", branches: [ashBranch("b1")] }], plan: { applicability: "applicable", assumptions: [] } });
  assert.equal(failed({ code: "engine_unavailable", message: "engine_http_503" }), "【ygopro 引擎复现（实验性）】未复现\n\n原因：引擎服务出错或暂时连不上。");
  assert.equal(failed({ code: null, name: "TimeoutError", message: "The operation was aborted due to timeout" }),
    "【ygopro 引擎复现（实验性）】未复现\n\n原因：等待引擎或规划模型超时。");
  assert.equal(failed({ code: "budget_cap", message: "budget cap" }, "budget_exceeded"), `【ygopro 引擎复现（实验性）】未复现\n\n原因：${REASON_PLAIN.budget_exceeded}。`);
  // two parts that could not be built: one item each
  const both = finished({ cards, plan: { applicability: "applicable", assumptions: [] }, subQuestions: [
    { id: "q1", quoted_span: "先发动的那张", unrepresentable: "题目没说先发动的是哪张卡", branches: [] },
    { id: "q2", quoted_span: "之后还能召唤吗", unrepresentable: "本回合已经通常召唤过这一前提要先打出来，复现器做不到", branches: [] }] });
  assert.equal(sectionOf(both), "【ygopro 引擎复现（实验性）】未复现\n\n原因：\n"
    + "- 子问题 1「先发动的那张」：搭不出题目说的局面——题目没说先发动的是哪张卡\n"
    + "- 子问题 2「之后还能召唤吗」：搭不出题目说的局面——本回合已经通常召唤过这一前提要先打出来，复现器做不到");
  assertConcise(sectionOf(both));
});

// ---- 2026-11-29: what the section adds beside a result so the reader can tell what the engine actually ran ----

test("which effect: an activation the engine listed carries the engine's own label of the offered effect", () => {
  // A check point that names only the card matches any of its effects; "可以发动「X」" alone did not say which
  // one the engine had offered (11-26 audit). The label is the engine's own string for that option.
  const option = (index, text) => ({ id: index, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand",
    desc: SPELL * 16 + index, ...(text ? { desc_text: text } : {}) });
  const line = (options, target = { card: SPELL }, extra = {}) => {
    const idle = decision(3, "idle", 0, options);
    const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
      subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: "idle", target, result: "present",
          windows: [window(idle, true)], ambiguous: false, ...extra }], [idle]) }] }] });
    const text = engineReproConciseText(engineReproDigest(record));
    assertConcise(text);
    return text.split("\n\n")[1].split("\n")[1];
  };
  const base = "- 我方在主要阶段1可以选择「发动测试融合魔法」";
  assert.equal(line([option(0, "融合召唤")]), `${base}（引擎给出的是这张卡的效果：“融合召唤”）`);
  // the check point names only the card and the engine offered two of its effects: both are named
  assert.equal(line([option(0, "融合召唤"), option(1, "从墓地加入手卡")]),
    `${base}（引擎给出的是这张卡的效果：“融合召唤”、“从墓地加入手卡”）`);
  // the check point names one effect: only that one
  assert.equal(line([option(0, "融合召唤"), option(1, "从墓地加入手卡")], { card: SPELL, desc: SPELL * 16 + 1 }),
    `${base}（引擎给出的是这张卡的效果：“从墓地加入手卡”）`);
  // the script gave the option no description: nothing is added
  assert.equal(line([option(0, "")]), base);
  // the engine could only confirm the card: that is said, and no effect is named
  assert.equal(line([option(0, "融合召唤")], { card: SPELL }, { card_level_only: true }), `${base}（只能确认到卡，不能确认是哪个效果）`);
  // another card's option in the same window is not this card's effect
  assert.equal(line([option(0, ""), { id: 9, cmd: "activate", card: MONSTER_A, name: "测试怪兽A", controller: 0, from: "mzone",
    desc: MONSTER_A * 16, desc_text: "别的卡的效果" }]), base);
});

test("a zone the steps did not name: the section says the engine put the card in the first available one", () => {
  // ocg-sim-core answers an unplanned zone choice itself (by "auto") and names the card being placed.
  const idle = decision(4, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" }]);
  const place = { ...decision(2, "select_place", 0, [{ id: 0, location: "mzone", seq: 0 }, { id: 1, location: "mzone", seq: 1 }]),
    card: { card: MONSTER_A, name: "测试怪兽A" } };
  const engine = replayed([{ index: 0, after: 1, player: 0, decision_kind: "idle", target: { card: SPELL }, result: "present",
    windows: [window(idle, true)], ambiguous: false }], [idle]);
  engine.decisions.unshift({ decision: place, by: "auto", choice: [0], note: "计划没有写放在哪个区域，取引擎给出的第一个可用区域", log_pos: 0 });
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: ["双方无其他适用效果"], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine }] }] });
  assert.equal(record.summary.status, "已复现");
  const digest = engineReproDigest(record);
  assert.deepEqual(digest.autoPlaced, ["测试怪兽A"]);
  const blocks = engineReproConciseText(digest).split("\n\n");
  assert.deepEqual(blocks.slice(3), ["假设：双方无其他适用效果。",
    "「测试怪兽A」放在哪个格子，步骤里没有指定，引擎里放在第一个可用的格子。", CONCISE_DISCLAIMER]);
  assertConcise(blocks.join("\n\n"));
  // an engine that does not name the card (or an unknown one): still said, without a made-up name
  place.card = null;
  assert.deepEqual(engineReproDigest(finished(record)).autoPlaced, ["卡"]);
  // every zone the steps wrote: no such line
  engine.decisions.shift();
  assert.deepEqual(engineReproDigest(finished(record)).autoPlaced, []);
  assert.doesNotMatch(engineReproConciseText(engineReproDigest(record)), /第一个可用的格子/u);
});

test("a card the question names that the replay never used: the section says so, by card identity only", () => {
  const idle = decision(3, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" }]);
  const probe = { index: 0, after: 0, player: 0, decision_kind: "idle", target: { card: SPELL }, result: "present",
    windows: [window(idle, true)], ambiguous: false };
  // the planned board: 我方 手卡 SPELL, 额外 FUSION; 对方 手卡 HAND_TRAP, 场上 MONSTER_A / MONSTER_B
  const make = ({ named = cards, scenario = board(), engine = replayed([probe], [idle]), extra = {} } = {}) => finished({ cards: named,
    plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario,
      actions: { schema: "ocg-repro-actions/v1", setup: [], probes: [{ after: 0, player: 0, decision_kind: "idle", target: { card: SPELL } }] },
      engine, ...extra }] }] });
  const NOTE = /注意：题目提到的(.+)没有出现在引擎运行的局面里。/u;
  const all = make();
  assert.deepEqual(engineReproDigest(all).unusedNamedCards, []);
  assert.doesNotMatch(sectionOf(all), NOTE);

  // the question also names a card that is nowhere in the plan
  const OTHER = 9000009;
  const named = [...cards, { code: OTHER, cid: "9", engineName: "测试陷阱", mentionedAs: ["测试陷阱"] }];
  const missing = make({ named });
  assert.deepEqual(engineReproDigest(missing).unusedNamedCards, ["测试陷阱"]);
  const blocks = sectionOf(missing).split("\n\n");
  assert.equal(blocks.at(-2), "注意：题目提到的「测试陷阱」没有出现在引擎运行的局面里。");
  assert.equal(blocks[0], "【ygopro 引擎复现（实验性）】已复现", "the note changes no status");
  assertConcise(blocks.join("\n\n"));

  // used anywhere counts: on the board, in a step, as a check point, a result card or a selection candidate ...
  const withBoard = board();
  withBoard.players[0].grave = [OTHER];
  assert.doesNotMatch(sectionOf(make({ named, scenario: withBoard })), NOTE);
  assert.doesNotMatch(sectionOf(make({ named, extra: { resultCards: [{ card: OTHER, controller: 0 }] } })), NOTE);
  assert.doesNotMatch(sectionOf(make({ named, extra: { selectProbes: [{ after: 0, player: 0, candidates: [{ card: OTHER, side: "in" }] }] } })), NOTE);
  // ... and so does a card the engine itself reports (a token, a card the replay brought out)
  const logged = replayed([probe], [idle]);
  logged.log.push({ type: "move", card: OTHER, name: "测试陷阱", from: { player: 0, location: "deck" }, to: { player: 0, location: "szone", seq: 0 }, reason: ["effect"] });
  assert.doesNotMatch(sectionOf(make({ named, engine: logged })), NOTE);
  const onField = replayed([probe], [idle]);
  onField.state = { players: { 0: { lp: 8000, szone: [{ card: OTHER, name: "测试陷阱", seq: 0, position: "facedown" }] }, 1: { lp: 8000 } } };
  assert.doesNotMatch(sectionOf(make({ named, engine: onField })), NOTE);

  // a part the planner could not build has no board to compare with; a question where nothing ran has no note
  const none = finished({ cards: named, plan: { applicability: "applicable", assumptions: [] },
    subQuestions: [{ id: "q1", quoted_span: "x", unrepresentable: "题目没说是哪张卡", branches: [] }] });
  assert.deepEqual(engineReproDigest(none).unusedNamedCards, []);
});

test("the reader's form of a card state: the same facts as people say them; nothing the engine reported is left out", () => {
  const state = (entry, context) => normalizeCardState(entry, { names: new Map(), field: [], log: [], ...context });
  // a monster on the field whose ATK changed: the original value only where it differs
  const boosted = state({ card: 1, name: "测试怪兽B", seq: 0, position: "faceup_attack", type: 0x800021, attribute: 0x20, race: 0x2, rank: 4,
    attack: 1900, base_attack: 2500, defense: 1200, base_defense: 1200, disabled: false, counters: [], overlay: [{ card: 2, name: "测试手坑" }],
    targets: [], owner: 1 }, { side: 1, location: "mzone" });
  assert.equal(cardStateText(boosted), "对方场上的「测试怪兽B」：表侧攻击表示，种类 怪兽/效果/超量，属性 暗，种族 魔法师，阶级 4，攻击力 1900（原本 2500），"
    + "守备力 1200（原本 1200），效果没有被无效，超量素材 「测试手坑」，没有指示物、装备卡、持续对象");
  assert.equal(cardStatePlain(boosted), "对方场上的「测试怪兽B」：表侧攻击表示（效果·超量怪兽，暗属性·魔法师族·4 阶），攻 1900（原本 2500） / 守 1200，"
    + "效果没有被无效，超量素材「测试手坑」");
  // a Link Monster off the field: no DEF, its markers, how it got there; copies in a Deck are not mentioned
  const gone = state({ card: 3, name: "测试连接怪兽", position: "faceup_attack", type: 0x4000021, attribute: 0x2, race: 0x40, link: 2,
    link_marker: 0x28, attack: 1200, base_attack: 1200 }, { side: 0, location: "removed",
    log: [{ type: "move", card: 3, from: { location: "mzone" }, to: { location: "removed" }, reason: ["cost"] }] });
  gone.otherCopies = [{ side: 0, location: "deck", count: 1 }, { side: 1, location: "grave", count: 2 }];
  assert.match(cardStateText(gone), /连接数 2，连接标记 [^，]+，攻击力 1200（原本 1200）；另有同名卡：我方卡组 1 张、对方墓地 2 张$/u);
  assert.match(cardStatePlain(gone), /^我方的「测试连接怪兽」被除外（表侧，代价，从场上除外）：效果·连接怪兽，水属性·水族·连接 2（标记 [^）]+），攻 1200；另有同名卡：对方墓地 2 张$/u);
  // a Spell on the field; a negated card says so; a card that is nowhere reads as before
  const spell = state({ card: 4, name: "测试永续魔法", seq: 1, position: "faceup", type: 0x20002, disabled: true, counters: [{ type: 1, count: 2, name: "魔力指示物" }],
    targets: [], owner: 0 }, { side: 0, location: "szone" });
  assert.equal(cardStatePlain(spell), "我方场上的「测试永续魔法」：表侧表示（永续魔法），效果被无效，魔力指示物 2 个");
  // a monster with no effect: "效果没有被无效" would say nothing, so it is not printed; negated is always said
  const vanilla = (disabled) => state({ card: 6, name: "测试通常怪兽", seq: 2, position: "facedown_defense", type: 0x11, attribute: 0x4, race: 0x80,
    level: 1, attack: 100, base_attack: 100, defense: 2100, base_defense: 2100, disabled, counters: [], targets: [], owner: 0 }, { side: 0, location: "mzone" });
  assert.equal(cardStatePlain(vanilla(false)), "我方场上的「测试通常怪兽」：里侧守备表示（通常怪兽，炎属性·炎族·1 星），攻 100 / 守 2100");
  assert.match(cardStatePlain(vanilla(true)), /守 2100，效果被无效$/u);
  assert.match(cardStateText(vanilla(false)), /效果没有被无效/u, "the model is still given it");
  // a Spell with no further kind is called a Normal Spell, in the Graveyard as anywhere
  const used = state({ card: 7, name: "测试通常魔法", type: 0x2 }, { side: 0, location: "grave",
    log: [{ type: "move", card: 7, from: { location: "szone" }, to: { location: "grave" }, reason: [] }] });
  assert.match(cardStateText(used), /：种类 魔法$/u);
  assert.match(cardStatePlain(used), /^我方的「测试通常魔法」在墓地（[^）]*）：通常魔法$/u);
  const nowhere = { side: 0, name: "测试怪兽A", code: 5, location: null };
  assert.equal(cardStatePlain(nowhere), cardStateText(nowhere));
  // the digest keeps both: `text` for the model and for what a stored answer cites, `show` for the page
  assert.ok(cardStatePlain(boosted).length < cardStateText(boosted).length);
});

test("a damage question with result cards: life points that changed are listed beside the cards", () => {
  // Before 2026-11-29 a plan that named result cards lost the life-point change (it was only reported with the
  // whole-field listing), and a plan that wrote no life points reported no change at all (8000 is the default).
  const end = replayed([], []);
  end.decisions = [{ decision: { ...decision(9, "battle", 0), phase: "battle" }, by: "end", choice: null, log_pos: 0 }];
  end.state = { players: {
    0: { lp: 8000, mzone: [{ card: MONSTER_A, name: "测试怪兽A", seq: 0, position: "faceup_attack", attack: 2500, defense: 1000 }] },
    1: { lp: 6100, mzone: [] } } };
  const scenario = board();
  for (const player of scenario.players) delete player.lp;
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario, engine: end,
      observe: "战斗伤害是多少", resultCards: [{ card: MONSTER_A, controller: 0 }] }] }] });
  const digest = engineReproDigest(record);
  assert.deepEqual(digest.observations.map((item) => item.kind), ["state", "lp"]);
  assert.equal(digest.observations[1].body, "到我方战斗阶段时，基本分 对方 8000→6100");
  const items = engineReproConciseText(digest).split("\n\n")[1].split("\n");
  assert.equal(items.length, 3);
  assert.match(items[1], /^- 到我方战斗阶段时，我方场上的「测试怪兽A」：表侧攻击表示，攻 2500 \/ 守 1000/u);
  assert.equal(items[2], "- 到我方战斗阶段时，基本分 对方 8000→6100");
  // no change: no life-point item
  end.state.players[1].lp = 8000;
  assert.deepEqual(engineReproDigest(finished(record)).observations.map((item) => item.kind), ["state"]);
});

test("a check point for a tool card the engine never offered: the section still has the card's name", async () => {
  // The plan may use the planner's tool cards and the related cards it was shown. Their names used to come only
  // from engine records that happened to list them; a check point the engine answered "absent" printed 「卡」.
  const TOOL = 83764718;       // one of the planner's tool cards
  const engine = async (op, body) => {
    if (op === "cards") return { cards: (body.codes || []).map((code) => ({ code, exists: true, name: code === TOOL ? "测试工具卡" : "灰流丽",
      types: ["怪兽"], text: "t" })) };
    if (op === "related") return { related: [] };
    if (op === "reproduce") {
      const chain = decision(1, "chain", 1, []);
      return { result: { ...replayed([{ index: 0, after: 0, player: 1, decision_kind: "chain", target: { card: TOOL }, result: "absent",
        windows: [window(chain, false)], ambiguous: false }], [chain]), log: [], scenario: body.scenario } };
    }
    throw new Error(op);
  };
  const plan = { status: "completed", outputText: JSON.stringify(ashPlan([{ id: "q1", quoted_span: "q", unrepresentable: null,
    branches: [ashBranch("b1", { scenario: { first_player: 0, players: [{ hand: [14558127] }, { hand: [TOOL] }] },
      actions: { setup: [], probes: [{ after: 0, player: 1, decision_kind: "chain", target: { card: TOOL } }] } })] }])) };
  const record = await reproduceWith({ plan, repair: plan }, { engine });
  assert.equal(record.summary.status, "已复现");
  assert.deepEqual(record.cardNames, { [TOOL]: "测试工具卡" }, "only the offered cards the plan uses; the question's own cards are in record.cards");
  assert.match(sectionOf(record), /- x——对方在我方主要阶段1没有出现「测试工具卡」的发动机会/u);
  // (the board line names the question's cards only; the rest stays "其他辅助卡", as before)
  assert.match(sectionOf(record), /局面：我方手卡 灰流丽（另有其他辅助卡）。/u);
});

test("a check point that names no command: the sentence says what the engine offered, not 发动 by default", () => {
  // The engine lists the target whatever it offered for the card. On the pinned engine, 死者苏生 in hand with no
  // monster in either Graveyard is offered only as "set"; the section read 可以选择「发动死者苏生」 (found 2026-11-29).
  const option = (cmd, extra = {}) => ({ id: 0, cmd, card: SPELL, name: "测试融合魔法", controller: 0, from: "hand", ...extra });
  const line = (options, { kind = "idle", target = { card: SPELL }, result = "present" } = {}) => {
    const d = decision(3, kind, 0, options);
    const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
      subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: kind, target, result,
          windows: [window(d, result === "present")], ambiguous: false }], [d]) }] }] });
    const text = engineReproConciseText(engineReproDigest(record));
    assertConcise(text);
    return text.split("\n\n")[1].split("\n")[1];
  };
  // only "set" was offered
  assert.equal(line([option("sset")]), "- 我方在主要阶段1可以选择「盖放测试融合魔法」，没有出现「发动测试融合魔法」的选项");
  // several non-activation commands; setting a monster and setting a spell read the same and are said once
  assert.equal(line([option("summon"), option("mset"), option("sset"), option("repos")]),
    "- 我方在主要阶段1可以选择「通常召唤测试融合魔法」、「盖放测试融合魔法」、「改变测试融合魔法的表示形式」，没有出现「发动测试融合魔法」的选项");
  // an activation among them: the old sentence, with the engine's label when there is one
  assert.equal(line([option("sset"), option("activate", { desc: SPELL * 16, desc_text: "融合召唤" })]),
    "- 我方在主要阶段1可以选择「发动测试融合魔法」（引擎给出的是这张卡的效果：“融合召唤”）");
  // Battle Phase: an attack is not an activation either
  assert.equal(line([option("attack", { from: "mzone" })], { kind: "battle" }),
    "- 我方在主要阶段1可以选择「以测试融合魔法攻击」，没有出现「发动测试融合魔法」的选项");
  // the check point named the command: the engine matched that command, nothing is re-derived
  assert.equal(line([option("sset")], { target: { card: SPELL, cmd: "sset" } }), "- 我方在主要阶段1可以选择「盖放测试融合魔法」");
  // an effect was named but the engine could only match the card, and what it matched was "set"
  const loose = (() => {
    const d = decision(3, "idle", 0, [option("sset")]);
    const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
      subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: "idle", target: { card: SPELL, desc: SPELL * 16 + 1 },
          result: "present", card_level_only: true, windows: [window(d, true)], ambiguous: false }], [d]) }] }] });
    return engineReproConciseText(engineReproDigest(record)).split("\n\n")[1].split("\n")[1];
  })();
  assert.equal(loose, "- 我方在主要阶段1可以选择「盖放测试融合魔法」，没有出现「发动测试融合魔法」的选项");
  // a chain window lists activations only: unchanged
  assert.equal(line([option("chain")], { kind: "chain" }), "- 我方在主要阶段1可以选择「发动测试融合魔法」");
  // another card's options in the same window say nothing about this card
  assert.equal(line([option("activate"), { id: 5, cmd: "summon", card: MONSTER_A, name: "测试怪兽A", controller: 0, from: "hand" }]),
    "- 我方在主要阶段1可以选择「发动测试融合魔法」");
});

// ---- 2026-11-29, after the review of the first version of these changes ----

test("no conclusion sentence, several sub-questions: the first line follows each of them", () => {
  // Review case: the conclusion call returned nothing; the first sub-question recorded a life-point change, the
  // second ("还能发动吗") had nothing to look at. The section listed the first one and still read 已复现.
  const ran = (lp, extra = {}) => ({ id: "b1", assumption: null, scenario: { players: [{ lp: 8000 }, { lp: 8000 }] },
    actions: { setup: [], probes: [] },
    engine: { status: "replayed", reason_code: null, failure: null, probes: [], decisions: [], log: [],
      state: { players: { 0: { lp }, 1: { lp: 8000 } } } }, ...extra });
  const make = (...branches) => finished({ cards: [], plan: { applicability: "applicable", assumptions: [] },
    subQuestions: branches.map((branch, index) => ({ id: `q${index + 1}`, quoted_span: ["基本分变成多少？", "还能发动吗？", "之后呢？"][index],
      unrepresentable: null, branches: [branch] })) });
  const head = (record) => sectionOf(record).split("\n\n")[0];

  const reviewed = make(ran(7000), ran(8000));
  assert.equal(reviewed.summary.status, "已复现", "every step ran: the engine-level status");
  assert.deepEqual(sectionOf(reviewed).split("\n\n"), [
    "【ygopro 引擎复现（实验性）】部分复现",
    results("子问题 1「基本分变成多少？」：操作做完后，基本分 我方 8000→7000"),
    "没有得出结果的部分：子问题 2「还能发动吗？」——引擎跑完了步骤，但没有记录到要看的结果。",
    CONCISE_DISCLAIMER]);
  assert.equal(engineReproShownStatus(engineReproDigest(reviewed)), "部分复现");
  assertConcise(sectionOf(reviewed));

  // every sub-question has something direct: 已复现, no such line
  const both = make(ran(7000), ran(6000));
  assert.equal(head(both), "【ygopro 引擎复现（实验性）】已复现");
  assert.doesNotMatch(sectionOf(both), /没有得出结果的部分/u);
  // none has: 未得出结果 (as before)
  assert.equal(head(make(ran(8000), ran(8000))), "【ygopro 引擎复现（实验性）】未得出结果");
  // two of three unanswered: both are named
  assert.match(sectionOf(make(ran(7000), ran(8000), ran(8000))),
    /没有得出结果的部分：子问题 2「还能发动吗？」、子问题 3「之后呢？」——引擎跑完了步骤/u);
  // one sub-question: nothing to compare with
  assert.equal(head(make(ran(7000))), "【ygopro 引擎复现（实验性）】已复现");

  // a selection check point that saw nothing is listed with its own words, and is not a result
  const unseen = ran(8000, { selectProbes: [{ after: 0, player: 0, candidates: [] }],
    selectProbeResults: [{ after: 0, player: 0, status: "not_reached", decision: null, selectable: [], candidates: [] }] });
  const withUnseen = make(ran(7000), unseen);
  assert.equal(withUnseen.summary.status, "已复现");
  assert.equal(head(withUnseen), "【ygopro 引擎复现（实验性）】部分复现");
  assert.equal(sectionOf(withUnseen).split("\n\n")[1].split("\n").length, 3, "both sub-questions have a line of their own");
  assert.doesNotMatch(sectionOf(withUnseen), /没有得出结果的部分/u, "the listed line already says why");

  // with a conclusion the verdicts decide, as before
  const concluded = make(ran(7000), ran(8000));
  concluded.conclusion = { status: "done", used: [{ id: "o1", text: "子问题 1「基本分变成多少？」：操作做完后，基本分 我方 8000→7000" }],
    perQuestion: [{ index: 0, verdict: "observed", sentence: "引擎里的结果是我方基本分变成 7000" },
      { index: 1, verdict: "not_observable", sentence: "引擎记录里看不出：缺少之后能否发动的观察" }] };
  assert.equal(head(concluded), "【ygopro 引擎复现（实验性）】部分复现");
  assert.doesNotMatch(sectionOf(concluded), /没有得出结果的部分/u, "each sub-question has its own sentence");
});

test("the engine's effect_mismatch: the step named an effect and something else was activated", () => {
  // ocg-sim-core (2026-11-29): a chain step with desc, answered at the yes/no activation offer, is checked against
  // the activation the core then reports; a mismatch voids the run with failure.reason "effect_mismatch".
  const offer = { index: 2, kind: "effect_yn", player: 0, phase: "main1", turn: 1, turn_player: 0, passable: true,
    activation_offer: true, desc: 221, card: { card: SPELL, name: "测试融合魔法", controller: 0, from: "szone", seq: 0 }, options: [] };
  const spec = { player: 0, decision: "chain", choose: { card: SPELL, desc: SPELL * 16 + 15 } };
  const text = (activated) => sectionOf(finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      actions: { schema: "ocg-repro-actions/v1", setup: [{ player: 0, decision: "idle", choose: { cmd: "activate", card: SPELL } }, spec], probes: [] },
      engine: { status: "not_reproduced", reason_code: "action_mismatch", probes: [], log: [], rendered_zh: DEBUG_REPLAY,
        decisions: [{ decision: decision(1, "idle", 0), by: "setup", step: 0, choice: [0], log_pos: 0 },
          { decision: offer, by: "setup", step: 1, choice: [0], log_pos: 0 }],
        failure: { reason: "effect_mismatch", step: 1, step_spec: spec, decision: offer,
          detail: { expected_desc: SPELL * 16 + 15, activated } } } }] }] }));
  const head = "【ygopro 引擎复现（实验性）】未复现\n\n原因：复现到「我方发动「测试融合魔法」」这一步时走不下去了：";
  assert.equal(text({ card: SPELL, desc: SPELL * 16 }), `${head}引擎在这里发动的是这张卡的另一个效果，不是这一步点名的那个。`);
  assert.equal(text({ card: SPELL, desc: 0 }), `${head}引擎发动了这张卡的效果，但没有给出是哪一个效果，没法确认是不是这一步点名的那个。`);
  assert.equal(text({ card: MONSTER_A, desc: MONSTER_A * 16 }), `${head}引擎在这里发动的是「测试怪兽A」，不是这一步点名的效果。`);
  assert.equal(text(null), `${head}这一步点名了要发动的效果，但引擎里没有出现这次发动，没法确认。`);
  for (const activated of [{ card: SPELL, desc: SPELL * 16 }, null]) {
    assertConcise(text(activated));
    assert.doesNotMatch(text(activated), /\d{6,}/u, "no effect numbers in the section");
  }
});

test("a step that only declines one card of a window adds a record without an answer; the section is unchanged", () => {
  // ocg-sim-core (2026-11-29): by "setup", choice "decline", and a second record of the same decision that answers it
  const idle = decision(5, "idle", 0, [{ id: 0, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" }]);
  const chain = decision(3, "chain", 0, [{ id: 0, cmd: "chain", card: MONSTER_A, name: "测试怪兽A", controller: 0, from: "mzone", seq: 0 },
    { id: 1, cmd: "chain", card: MONSTER_B, name: "测试怪兽B", controller: 0, from: "mzone", seq: 1 }]);
  const probe = { index: 0, after: 2, player: 0, decision_kind: "idle", target: { card: SPELL }, result: "present",
    windows: [window(idle, true)], ambiguous: false };
  const build = (withDecline) => {
    const engine = replayed([probe], [idle]);
    engine.decisions = [
      ...(withDecline ? [{ decision: chain, by: "setup", step: 0, choice: "decline", declined: chain.options[1], log_pos: 0 }] : []),
      { decision: chain, by: "setup", step: withDecline ? 1 : 0, choice: [0], log_pos: 0 },
      { decision: idle, by: "end", choice: null, log_pos: 0 }];
    return finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
      subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine }] }] });
  };
  assert.equal(build(true).summary.status, "已复现");
  assert.equal(sectionOf(build(true)), sectionOf(build(false)));
  assert.match(sectionOf(build(true)), /我方在主要阶段1可以选择「发动测试融合魔法」/u);
});

test("a check point that named one effect and did not find it: the sentence is about that effect, not the card", () => {
  // "没有出现「X」的发动机会" is wrong at card level when another effect of X was on offer in that very window.
  const option = (index, text, extra = {}) => ({ id: index, cmd: "activate", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand",
    desc: SPELL * 16 + index, ...(text ? { desc_text: text } : {}), ...extra });
  const line = (options, target, kind = "idle") => {
    const d = decision(3, kind, 0, options);
    const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
      subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
        engine: replayed([{ index: 0, after: 0, player: 0, decision_kind: kind, target, result: "absent",
          windows: [window(d, false)], ambiguous: false }], [d]) }] }] });
    const text = engineReproConciseText(engineReproDigest(record));
    assertConcise(text);
    return text.split("\n\n")[1].split("\n")[1];
  };
  const wanted = { card: SPELL, desc: SPELL * 16 + 1 };
  // nothing of the card was on offer
  const head = "- 我方在主要阶段1的可选操作里没有出现所检查的「测试融合魔法」那个效果的发动机会";
  const also = (text) => `（同一段过程里，这张卡在别处出现过：${text}）`;
  assert.equal(line([], wanted), head);
  // another effect of the card was: named by the engine's own label
  assert.equal(line([option(0, "融合召唤")], wanted), `${head}${also("我方主要阶段的可选操作里有「发动手卡的测试融合魔法的效果“融合召唤”」")}`);
  // ... or said without a label when the cards' strings have none for it
  assert.equal(line([option(0, "")], wanted), `${head}${also("我方主要阶段的可选操作里有「发动手卡的测试融合魔法的另一个效果」")}`);
  // (an activation the script gave no description at all is not "absent": the engine reports it present at card level)
  // setting the card is not an effect of it, and is said as what it is; another card's effect says nothing about this card
  assert.equal(line([{ id: 0, cmd: "sset", card: SPELL, name: "测试融合魔法", controller: 0, from: "hand" },
    { id: 1, cmd: "activate", card: MONSTER_A, name: "测试怪兽A", controller: 0, from: "mzone", desc: MONSTER_A * 16, desc_text: "别的卡" }], wanted),
  `${head}${also("我方主要阶段的可选操作里有「盖放手卡的测试融合魔法」")}`);
  // a chain window reads the same way
  assert.equal(line([option(0, "融合召唤", { cmd: "chain" })], wanted, "chain"),
    `- 我方在主要阶段1没有出现所检查的「测试融合魔法」那个效果的发动机会${also("我方发动或连锁的机会里有「发动手卡的测试融合魔法的效果“融合召唤”」")}`);
  // the number 0 names an effect too (the one the script gave no description): it is not "no effect was named"
  assert.equal(line([option(1, "融合召唤")], { card: SPELL, desc: 0 }), `${head}${also("我方主要阶段的可选操作里有「发动手卡的测试融合魔法的效果“融合召唤”」")}`);
  // a check point that named only the card, without a command: nothing of the card was among the choices
  assert.equal(line([], { card: SPELL }), "- 我方在主要阶段1的可选操作里没有出现「测试融合魔法」");
  // ... and one that asked for its activation
  assert.equal(line([], { card: SPELL, cmd: "activate" }), "- 我方在主要阶段1的可选操作里没有出现「测试融合魔法」的发动机会");
});

test("only check points that decided nothing: listed as what was recorded, under a first line that claims no result", () => {
  const chain = decision(5, "chain", 0, []);
  const unreached = { status: "not_reproduced", reason_code: "action_mismatch", failure: { reason: "probe_not_reached", probes: [0] },
    probes: [{ index: 0, after: 1, player: 1, decision_kind: "chain", target: { card: HAND_TRAP }, result: "not_reached", windows: [], ambiguous: false }],
    decisions: [{ decision: chain, by: "pass", choice: "pass", log_pos: 0 }], log: [], state: { players: { 0: { lp: 8000 }, 1: { lp: 8000 } } },
    rendered_zh: DEBUG_REPLAY };
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [
      { id: "b1", assumption: "对方手卡有测试手坑", scenario: board(), engine: unreached },
      { id: "b2", assumption: null, scenario: board(), engine: replayed([], []) }] }] });
  assert.equal(record.summary.status, "部分复现");
  const blocks = sectionOf(record).split("\n\n");
  assert.equal(blocks[0], "【ygopro 引擎复现（实验性）】未得出结果");
  assert.equal(blocks[1], "这个局面里引擎记录到的：\n- 假设「对方手卡有测试手坑」：要看的这段过程里对方一次也没有得到发动或连锁的机会，所以看不出「测试手坑」能否发动");
  assert.equal(blocks[2], "没有得出结果的部分：无额外假设——引擎跑完了步骤，但没有记录到要看的结果。");
  assert.doesNotMatch(sectionOf(record), new RegExp(CONCISE_RESULTS_LEAD, "u"));
  assertConcise(sectionOf(record));
});
