import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuestion, renderQuestion } from "../backend/engineRepro/aggregate.mjs";
import { engineReproConciseText, engineReproDigest } from "../backend/engineRepro/concise.mjs";
import { buildConclusionInput } from "../backend/engineRepro/conclusion.mjs";
import { OFFICIAL_RESPONSES_URL, TRANSIENT_HTTP_STATUSES, createOfficialModelCall } from "../backend/engineRepro/modelCalls.mjs";
import { evaluateSelectProbes, normalizeSelectProbes } from "../backend/engineRepro/selectProbes.mjs";

// Fixes found by re-running the sections of the 2026-11-26 audit with hand-written plans (2026-12-02).
// Synthetic cards only; no real card or question is special-cased anywhere.
const MATERIAL = 9500001, HOST = 9500002, HIDDEN = 9500003, OTHER = 9500004;
const cards = [[MATERIAL, "测试素材"], [HOST, "测试超量怪兽"], [HIDDEN, "测试里侧怪兽"], [OTHER, "测试怪兽"]]
  .map(([code, engineName], i) => ({ code, cid: String(i + 1), engineName, mentionedAs: [engineName] }));
const decision = (index, kind, player = 0, extra = {}) => ({ index, kind, player, phase: "main1", turn: 1, turn_player: 0,
  timing: null, chain_links: 0, in_activation: false, in_resolution: false, after_chain_end: false, options: [], ...extra });
const board = () => ({ schema: "ocg-repro-scenario/v1", seed: 2026, first_player: 0,
  players: [{ lp: 8000, draw_count: 0, deck: [] }, { lp: 8000, draw_count: 0, deck: [] }] });

function finished(record) {
  record.summary = aggregateQuestion(record);
  record.rendered = renderQuestion(record, record.summary);
  return record;
}
function section(engine, branch = {}) {
  const record = finished({ cards, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(), engine, ...branch }] }] });
  return engineReproConciseText(engineReproDigest(record));
}
function stoppedAt(state, log = [], probes = []) {
  return { status: "replayed", reason_code: null, failure: null, probes, log, state,
    decisions: [{ decision: decision(9, "idle"), by: "end", choice: null, log_pos: log.length }], rendered_zh: "" };
}

test("result card with copies: the copy the replay moved is reported, the other copies are counted", () => {
  // one copy became an Xyz material, another copy of the same card stayed in the Deck (a filler, say)
  const state = { players: {
    0: { lp: 8000, mzone: [], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] },
    1: { lp: 8000, mzone: [{ card: HOST, name: "测试超量怪兽", seq: 0, position: "faceup_attack", overlay: [{ card: MATERIAL }] }],
      szone: [], hand: [], grave: [], removed: [], extra: [], deck: [{ card: MATERIAL, name: "测试素材", seq: 0 }] } } };
  const log = [{ type: "move", card: MATERIAL, from: { player: 1, location: "mzone", seq: 1 }, to: { player: 1, location: "overlay", seq: 0 },
    reason: ["effect"] }];
  const text = section(stoppedAt(state, log), { resultCards: [{ card: MATERIAL, controller: 1 }] });
  assert.match(text, /对方场上「测试超量怪兽」的超量素材「测试素材」；另有同名卡：对方卡组 1 张/u);
  assert.doesNotMatch(text, /「测试素材」在卡组/u);
  // without a move of the card, the first copy found is reported (field, hand, graveyard, banished, Extra Deck,
  // Deck, then materials), with the others counted
  const unmoved = section(stoppedAt(state), { resultCards: [{ card: MATERIAL, controller: 1 }] });
  assert.match(unmoved, /对方的「测试素材」在卡组.*另有同名卡：对方超量素材 1 张/u);
  // a single copy says nothing about copies
  const single = structuredClone(state);
  single.players[1].deck = [];
  assert.doesNotMatch(section(stoppedAt(single, log), { resultCards: [{ card: MATERIAL, controller: 1 }] }), /另有同名卡/u);
});

test("result card shown to the other player during the replay says so", () => {
  const state = { players: {
    0: { lp: 8000, mzone: [{ card: HIDDEN, name: "测试里侧怪兽", seq: 0, position: "facedown_defense" }],
      szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] },
    1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] } } };
  // ocg-sim-core confirm event: `player` is the player the cards are shown to
  const shown = [{ type: "confirm", player: 1, cards: [{ card: HIDDEN, name: "测试里侧怪兽", player: 0, location: "mzone", seq: 0 }] }];
  assert.match(section(stoppedAt(state, shown), { resultCards: [{ card: HIDDEN, controller: 0 }] }),
    /我方场上的「测试里侧怪兽」：里侧守备表示.*；回放中给对方确认过这张卡/u);
  // shown to its own controller only, or not shown: nothing is said
  const own = [{ ...shown[0], player: 0 }];
  assert.doesNotMatch(section(stoppedAt(state, own), { resultCards: [{ card: HIDDEN, controller: 0 }] }), /确认过/u);
  assert.doesNotMatch(section(stoppedAt(state), { resultCards: [{ card: HIDDEN, controller: 0 }] }), /确认过/u);
});

test("a check point on a phase command (no card) reads as moving on to that phase", () => {
  const idle = decision(2, "idle", 1, { turn_player: 1, options: [{ id: 0, cmd: "to_bp" }, { id: 1, cmd: "to_ep" }] });
  const battle = decision(4, "battle", 1, { turn_player: 1, phase: "battle_step", options: [{ id: 0, cmd: "attack", card: OTHER, controller: 1, from: "mzone", seq: 0 }] });
  const probes = [
    { index: 0, after: 0, player: 1, decision_kind: "idle", target: { cmd: "to_ep" }, result: "present",
      windows: [{ decision: 2, kind: "idle", phase: "main1", timing: null, options: idle.options, contains_target: true }] },
    { index: 1, after: 1, player: 1, decision_kind: "battle", target: { cmd: "to_m2" }, result: "absent",
      windows: [{ decision: 4, kind: "battle", phase: "battle_step", timing: null, options: battle.options, contains_target: false }] },
  ];
  const engine = { ...stoppedAt({ players: { 0: { lp: 8000 }, 1: { lp: 8000 } } }, [], probes),
    decisions: [{ decision: idle, by: "pass", choice: "pass", log_pos: 0 }, { decision: battle, by: "end", choice: null, log_pos: 0 }] };
  const text = section(engine);
  assert.match(text, /对方在主要阶段1可以选择「进入结束阶段」/u);
  assert.match(text, /对方在战斗步骤没有出现「进入主要阶段2」的选项/u);
  assert.doesNotMatch(text, /目标卡/u);
});

test("selection check point: a candidate that entered the zone during the replay is not 'not placed'", () => {
  const select = decision(3, "select_card", 0, { in_resolution: true, min: 1, max: 1,
    options: [{ id: 0, cmd: "card", card: MATERIAL, controller: 1, from: "mzone", seq: 0 }] });
  const probes = normalizeSelectProbes([{ after: 0, player: 0, candidates: [
    { card: MATERIAL, from: "mzone", controller: 1, side: "meets" }, { card: OTHER, from: "mzone", controller: 1, side: "fails" }] }]);
  // OTHER was not on the planned board: it came under the opponent's control (or was summoned) mid-replay
  const log = [{ type: "move", card: OTHER, from: { player: 0, location: "mzone", seq: 0 }, to: { player: 1, location: "mzone", seq: 1 },
    reason: [] }];
  const engine = { status: "replayed", log, decisions: [{ decision: select, by: "setup", step: 0, choice: [0], log_pos: 1 }] };
  const branch = { selectProbes: probes, engine, scenario: { players: [{ mzone: [{ seq: 0, code: OTHER, position: "faceup_attack" }] },
    { mzone: [{ seq: 0, code: MATERIAL, position: "faceup_attack" }] }] } };
  const [result] = evaluateSelectProbes(branch, { facts: new Map() });
  assert.deepEqual(result.candidates.map((item) => [item.card, item.result]), [[MATERIAL, "selectable"], [OTHER, "not_selectable"]]);
  // a card that was never in that zone stays "not placed"
  const [never] = evaluateSelectProbes({ ...branch, engine: { ...engine, log: [] } }, { facts: new Map() });
  assert.equal(never.candidates[1].result, "not_placed");
  // a card drawn into the hand during the replay counts for a hand candidate too
  const handSelect = decision(3, "select_card", 0, { options: [{ id: 0, cmd: "card", card: MATERIAL, controller: 0, from: "hand", seq: 0 }] });
  const drawn = { status: "replayed", log: [{ type: "draw", player: 0, cards: [{ card: OTHER }] }],
    decisions: [{ decision: handSelect, by: "setup", step: 0, choice: [0], log_pos: 1 }] };
  const handProbes = normalizeSelectProbes([{ after: 0, player: 0, candidates: [
    { card: MATERIAL, from: "hand", controller: 0, side: "meets" }, { card: OTHER, from: "hand", controller: 0, side: "fails" }] }]);
  const [inHand] = evaluateSelectProbes({ selectProbes: handProbes, engine: drawn, scenario: { players: [{ hand: [MATERIAL] }, {}] } },
    { facts: new Map() });
  assert.equal(inHand.candidates[1].result, "not_selectable");
  // the pendulum and field zones are tracked through the spell & trap zone sequences the log reports
  const pzoneProbes = normalizeSelectProbes([{ after: 0, player: 0, candidates: [
    { card: MATERIAL, from: "hand", controller: 0, side: "meets" }, { card: OTHER, from: "pzone", controller: 0, side: "fails" }] }]);
  const stayed = { status: "replayed", log: [], decisions: [{ decision: handSelect, by: "setup", step: 0, choice: [0], log_pos: 0 }] };
  const pzoneBoard = { players: [{ hand: [MATERIAL], pzone: [{ code: OTHER }, null] }, {}] };
  const [inPzone] = evaluateSelectProbes({ selectProbes: pzoneProbes, engine: stayed, scenario: pzoneBoard }, { facts: new Map() });
  assert.equal(inPzone.candidates[1].result, "not_selectable");
  const left = { ...stayed, log: [{ type: "move", card: OTHER, from: { player: 0, location: "szone", seq: 0 }, to: { player: 0, location: "extra" } }],
    decisions: [{ decision: handSelect, by: "setup", step: 0, choice: [0], log_pos: 1 }] };
  const [leftPzone] = evaluateSelectProbes({ selectProbes: pzoneProbes, engine: left, scenario: pzoneBoard }, { facts: new Map() });
  assert.equal(leftPzone.candidates[1].result, "left_zone");
});

function providerAnswering(statuses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, OFFICIAL_RESPONSES_URL);
    calls.push(JSON.parse(init.body));
    const status = statuses[Math.min(calls.length, statuses.length) - 1];
    if (status !== 200) return new Response(JSON.stringify({ error: { code: "server_is_overloaded" } }), { status });
    return new Response(JSON.stringify({ id: "resp", status: "completed", usage: { input_tokens: 1000, output_tokens: 100 },
      output: [{ type: "message", content: [{ type: "output_text", text: "{}" }] }] }), { status: 200 });
  };
  const ledger = { reserved: [], settled: [] };
  const limits = { reserve: async (usd) => { ledger.reserved.push(usd); return { usd }; },
    settle: async (reservation, actual) => { ledger.settled.push([reservation.usd, actual]); } };
  const slept = [];
  const modelCall = createOfficialModelCall({ env: { ENGINE_REPRO_OPENAI_API_KEY: "test-key" }, limits, fetchImpl,
    sleep: async (ms) => { slept.push(ms); } });
  return { modelCall, calls, ledger, slept };
}
const CALL = { model: "gpt-6.1-sol", instructions: "i", input: "x", reasoningEffort: "low", maxOutputTokens: 100 };

test("planner call: one retry after a transient provider error, its reservation released", async () => {
  const { modelCall, calls, ledger, slept } = providerAnswering([503, 200]);
  const result = await modelCall({ ...CALL, retryTransient: true });
  assert.equal(result.status, "completed");
  assert.equal(calls.length, 2);
  assert.equal(slept.length, 1);
  assert.equal(ledger.reserved.length, 2);
  assert.equal(ledger.settled[0][1], 0, "the failed attempt generated nothing and is released");
  assert.ok(ledger.settled[1][1] > 0, "the answered attempt is settled at its measured cost");
  for (const status of TRANSIENT_HTTP_STATUSES) {
    const again = providerAnswering([status, 200]);
    assert.equal((await again.modelCall({ ...CALL, retryTransient: true })).status, "completed", String(status));
  }
});

test("planner call: no second retry, no retry for other errors, none without retryTransient", async () => {
  const twice = providerAnswering([503, 503, 200]);
  await assert.rejects(twice.modelCall({ ...CALL, retryTransient: true }), (error) => error.message === "openai_http_503:server_is_overloaded");
  assert.equal(twice.calls.length, 2);
  const bad = providerAnswering([400, 200]);
  await assert.rejects(bad.modelCall({ ...CALL, retryTransient: true }), (error) => error.code === "engine_repro_model_error");
  assert.equal(bad.calls.length, 1);
  assert.deepEqual(bad.ledger.settled, [], "a non-transient error keeps the reservation as before");
  const plain = providerAnswering([503, 200]);
  await assert.rejects(plain.modelCall(CALL));
  assert.equal(plain.calls.length, 1, "the conclusion call (no retryTransient) is not retried");
});

test("a replay that ended the duel says who won and why, before the check points", () => {
  const state = { players: { 0: { lp: 8000 }, 1: { lp: 8000 } } };
  const log = [{ type: "win", winner: 1, win_type: 0x1a, reason: "「魂之接力」特殊胜利" }];
  const engine = { status: "replayed", reason_code: null, failure: null, probes: [], log, state, completion: { kind: "duel_end" },
    decisions: [{ decision: decision(5, "chain"), by: "pass", choice: "pass", log_pos: 1 }], rendered_zh: "" };
  const text = section(engine, { resultCards: [{ card: OTHER, controller: 0 }] });
  assert.match(text, /决斗在这个过程中结束：对方胜利（「魂之接力」特殊胜利）/u);
  // a draw, and an engine before 2026-12-02 without the reason
  assert.match(section({ ...engine, log: [{ type: "win", winner: null, win_type: 0x1 }] }, { resultCards: [{ card: OTHER, controller: 0 }] }),
    /决斗在这个过程中结束：平局(?!（)/u);
  assert.doesNotMatch(section({ ...engine, log: [] }, { resultCards: [{ card: OTHER, controller: 0 }] }), /决斗在这个过程中结束/u);
});

test("result questions list the chains where something answered something, with what was negated", () => {
  const state = { players: { 0: { lp: 8000, mzone: [{ card: HOST, name: "测试超量怪兽", seq: 0, position: "faceup_attack" }] }, 1: { lp: 8000 } } };
  const chain = (...events) => [...events, { type: "chain_end" }];
  const log = [
    ...chain({ type: "chaining", link: 1, player: 0, card: OTHER, name: "测试怪兽" }),            // a lone activation: not listed
    ...chain({ type: "chaining", link: 1, player: 0, card: HOST, name: "测试超量怪兽" },
      { type: "chaining", link: 2, player: 1, card: HIDDEN, name: "测试里侧怪兽" }, { type: "chain_disabled", link: 1 }),
  ];
  const text = section(stoppedAt(state, log), { resultCards: [{ card: HOST, controller: 0 }] });
  assert.match(text, /回放中的连锁：1 我方「测试超量怪兽」 → 2 对方「测试里侧怪兽」；1 的效果被无效/u);
  assert.doesNotMatch(text, /1 我方「测试怪兽」/u);
  const kept = section(stoppedAt(state, chain({ type: "chaining", link: 1, player: 0, card: HOST, name: "测试超量怪兽" },
    { type: "chaining", link: 2, player: 1, card: HIDDEN, name: "测试里侧怪兽" })), { resultCards: [{ card: HOST, controller: 0 }] });
  assert.match(kept, /；没有哪个发动或效果被无效/u);
  // a negated lone activation is listed; a check-point-only branch (no result cards) lists no chain
  const lone = chain({ type: "chaining", link: 1, player: 1, card: HIDDEN, name: "测试里侧怪兽" }, { type: "chain_negated", link: 1 });
  assert.match(section(stoppedAt(state, lone), { resultCards: [{ card: HOST, controller: 0 }] }), /1 的发动被无效/u);
  assert.doesNotMatch(section(stoppedAt(state, lone, [{ index: 0, after: 0, player: 0, decision_kind: "idle", target: { card: HOST },
    result: "absent", windows: [] }])), /回放中的连锁/u);
});

test("a card the question names differently from the ygopro card database is shown with both names", () => {
  const state = { players: {
    0: { lp: 8000, mzone: [{ card: OTHER, name: "测试怪兽", seq: 0, position: "faceup_attack" }],
      szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] },
    1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] } } };
  const named = cards.map((card) => (card.code === OTHER ? { ...card, mentionedAs: ["题目里的叫法"] } : card));
  const record = finished({ cards: named, plan: { applicability: "applicable", assumptions: [], extra_cards: [] },
    subQuestions: [{ id: "q1", unrepresentable: null, branches: [{ id: "b1", assumption: null, scenario: board(),
      engine: stoppedAt(state), resultCards: [{ card: OTHER, controller: 0 }] }] }] });
  const digest = engineReproDigest(record);
  const text = engineReproConciseText(digest);
  assert.match(text, /卡名（题目里的叫法→ygopro 卡库里的名字）：「题目里的叫法」→「测试怪兽」。/u);
  // cards the question calls by their ygopro name are not in the line
  assert.doesNotMatch(text.split("\n").find((line) => line.startsWith("卡名（")), /「测试素材」|「测试超量怪兽」/u);
  assert.match(buildConclusionInput({ question: "题目", digest }), /## 卡名对照[^\n]*\n- 「题目里的叫法」→「测试怪兽」/u);
  assert.doesNotMatch(section(stoppedAt(state), { resultCards: [{ card: OTHER, controller: 0 }] }), /卡名（/u);
});

test("a result card whose name an effect changed says what its name is now", () => {
  const state = { players: {
    0: { lp: 8000, mzone: [{ card: OTHER, name: "测试怪兽", code_now: MATERIAL, name_now: "测试素材", seq: 0, position: "faceup_attack" }],
      szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] },
    1: { lp: 8000, mzone: [], szone: [], hand: [], grave: [], removed: [], extra: [], deck: [] } } };
  assert.match(section(stoppedAt(state), { resultCards: [{ card: OTHER, controller: 0 }] }),
    /我方场上的「测试怪兽」：表侧攻击表示，卡名现在当作「测试素材」/u);
  const plain = { players: { ...state.players, 0: { ...state.players[0], mzone: [{ ...state.players[0].mzone[0], code_now: null, name_now: null }] } } };
  assert.doesNotMatch(section(stoppedAt(plain), { resultCards: [{ card: OTHER, controller: 0 }] }), /卡名现在当作/u);
});
