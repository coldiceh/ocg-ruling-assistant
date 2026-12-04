import assert from "node:assert/strict";
import test from "node:test";
import { aggregateQuestion, branchOutcome, reproductionFailure } from "../backend/engineRepro/aggregate.mjs";
import { engineReproConciseText, engineReproDigest } from "../backend/engineRepro/concise.mjs";

const CARD = 9000001;
const terminal = (kind = "idle") => ({ index: 8, kind, player: 0, turn: 1, turn_player: 0,
  phase: "main1", chain_links: 0, in_activation: false, in_resolution: false, options: [] });
const probe = (result, extra = {}) => ({ index: 0, after: 1, player: 0, decision_kind: "yesno",
  target: { card: CARD, desc: CARD * 16 + 2 }, result, windows: [], ...extra });
const branch = (d = terminal(), probes = []) => ({ id: "b1", actions: { setup: [{}] },
  engine: { status: "replayed", failure: null, reason_code: null, probes,
    decisions: [{ by: "end", decision: d }], state: { players: {} } } });
function recordFor(b) {
  const record = { cards: [{ code: CARD, engineName: "测试卡" }], plan: { applicability: "applicable" },
    subQuestions: [{ id: "q1", quoted_span: "询问是否出现", branches: [b] }] };
  record.summary = aggregateQuestion(record);
  return record;
}

test("steps exhausted at a required choice do not become a completed replay, including legacy responses", () => {
  for (const kind of ["select_place", "select_card", "select_position", "announce_card", "yesno"]) {
    const b = branch(terminal(kind));
    assert.equal(branchOutcome(b).ok, false, kind);
    assert.equal(reproductionFailure(b).reason, "required_decision_pending", kind);
    const record = recordFor(b);
    assert.equal(record.summary.status, "未复现");
    // in players' words since 2026-11-29 (was "计划中的操作已经用完，但…仍需…，相关处理尚未完成")
    assert.match(engineReproConciseText(engineReproDigest(record)),
      /原因：写好的操作步骤都做完了，但引擎还在等我方.+，步骤里没有写这一项，处理停在了半路。$/u);
    assert.equal(engineReproDigest(record).observations.length, 0);
  }
  assert.equal(branchOutcome(branch()).ok, true);
  assert.equal(branchOutcome(branch({ ...terminal(), in_resolution: true })).ok, false);
});

test("an intentional prompt observation must hit the very prompt where execution stops", () => {
  const d = terminal("yesno");
  const hit = { decision: d.index, kind: d.kind, contains_target: true, desc: CARD * 16 + 2 };
  assert.equal(branchOutcome(branch(d, [probe("present", { windows: [hit] })])).ok, true);
  assert.equal(branchOutcome(branch(d, [probe("present", { windows: [{ ...hit, decision: d.index - 1 }] })])).ok, false);
  assert.equal(branchOutcome(branch(d, [probe("absent", { windows: [{ ...hit, contains_target: false }] })])).ok, false);
});

test("automatic chain activation is not evidence of a yes/no prompt", () => {
  const record = recordFor(branch(terminal(), [probe("present_auto")]));
  assert.equal(record.summary.status, "未复现");
  const observations = engineReproDigest(record).observations.map((o) => o.text).join("\n");
  assert.doesNotMatch(observations, /自动发动|出现了.*询问/u);
});

test("absence is a valid observation after the explicitly bounded chain has finished", () => {
  const record = recordFor(branch(terminal(), [probe("absent", {
    interval: { end: "chain_end", completed: true, log_index: 9 },
  })]));
  assert.equal(record.summary.status, "已复现");
  const text = engineReproDigest(record).observations.map((o) => o.text).join("\n");
  assert.match(text, /从观察开始到本次连锁处理完，我方没有被问到所检查的那个关于「测试卡」的询问/u);
  assert.doesNotMatch(text, /不能发动|无法判断|看不出/u);
});

// 2026-12-04 (was: "a prompt hit is retained as partial evidence, but cannot close an unfinished chain interval").
// A check point that waits for the end of its chain needs that end to say the question never came. The question
// itself, once asked, is its result: a plan that asks whether a question comes cannot write the answer to it first.
test("a question that came is a result without the end of its chain; \"never asked\" still needs that end", () => {
  const b = branch(terminal(), [probe("present", { interval: { end: "chain_end", completed: false } })]);
  const record = recordFor(b);
  assert.equal(reproductionFailure(b), null);
  assert.equal(record.summary.status, "已复现");
  assert.doesNotMatch(engineReproDigest(record).observations[0].text, /尚未处理完/u);
  b.engine.probes[0].result = "absent";
  const unfinished = recordFor(b);
  assert.equal(reproductionFailure(b).reason, "probe_interval_incomplete");
  assert.equal(unfinished.summary.status, "未复现");
  assert.doesNotMatch(engineReproDigest(unfinished).observations.map((o) => o.text).join(""), /没有出现所检查/u);
});

// The replay may stop at the question a check point asks about, whichever of the two yes/no forms the engine sent
// it in and whichever the check point named (ocg-sim-core 2026-12-02: a check point of either kind looks at both).
test("the question a check point asks about ends the replay in either prompt form, with or without a chain interval", () => {
  for (const asked of ["yesno", "effect_yn"]) {
    for (const written of ["yesno", "effect_yn"]) {
      for (const interval of [undefined, { end: "chain_end", completed: false }]) {
        const d = { ...terminal(asked), in_resolution: true };
        const hit = { decision: d.index, kind: asked, contains_target: true, desc: 96, desc_text: "是否使用[%ls]的效果代替破坏？",
          card: { card: CARD, name: "测试卡" } };
        const b = branch(d, [probe("present", { decision_kind: written, windows: [hit], ...(interval ? { interval } : {}) })]);
        assert.equal(reproductionFailure(b), null, `${written} check point, ${asked} question`);
        const record = recordFor(b);
        assert.equal(record.summary.status, "已复现");
        assert.match(engineReproDigest(record).observations[0].text, /我方.*被询问「是否使用测试卡的效果代替破坏？」$/u);
      }
    }
  }
  // another check point of the same branch still waits for a question that has not come: not complete
  const d = { ...terminal("effect_yn"), in_resolution: true };
  const hit = { decision: d.index, kind: "effect_yn", contains_target: true };
  const waiting = probe("incomplete", { index: 1, interval: { end: "chain_end", completed: false } });
  assert.equal(reproductionFailure(branch(d, [probe("present", { windows: [hit] }), waiting])).reason, "probe_interval_incomplete");
});

test("new engine pending-choice diagnostics remain actionable without a nonexistent next step_spec", () => {
  const b = branch(terminal("select_place"));
  b.engine.status = "not_reproduced";
  b.engine.reason_code = "action_mismatch";
  b.engine.failure = { reason: "required_decision_pending", step: 1, step_spec: null, decision: terminal("select_place") };
  assert.match(engineReproConciseText(engineReproDigest(recordFor(b))), /引擎还在等我方选择区域/u);
});

test("a later required choice preserves an already completed negative observation without reporting unfinished card state", () => {
  const b = branch(terminal("select_place"), [probe("absent", { interval: { end: "chain_end", completed: true } })]);
  b.engine.status = "not_reproduced";
  b.engine.reason_code = "action_mismatch";
  b.engine.failure = { reason: "required_decision_pending", decision: terminal("select_place") };
  const record = recordFor(b);
  assert.equal(record.summary.status, "部分复现");
  const digest = engineReproDigest(record);
  assert.equal(digest.subQuestions[0].branches[0].end, null);
  const text = engineReproConciseText(digest);
  assert.match(text, /本次连锁处理完，我方没有被问到所检查的那个关于「测试卡」的询问/u);
  assert.match(text, /没能复现的部分：.*引擎还在等我方选择区域/u);
  assert.doesNotMatch(text, /没有出现在引擎运行的局面里/u, "the check point's own card counts as used");
});

// An engine before 2026-12-04 reports such a replay as broken off (required_decision_pending): the question that
// came is still listed, and the reason says where the replay stopped.
test("a seen prompt with a pending answer, as an older engine reports it, retains the observation and the reason", () => {
  const b = branch(terminal("yesno"), [probe("present", { interval: { end: "chain_end", completed: false } })]);
  b.engine.status = "not_reproduced";
  b.engine.reason_code = "action_mismatch";
  b.engine.failure = { reason: "required_decision_pending", decision: terminal("yesno") };
  const record = recordFor(b);
  assert.equal(record.summary.status, "部分复现");
  const text = engineReproConciseText(engineReproDigest(record));
  assert.match(text, /出现了与「测试卡」有关的是\/否询问/u);
  assert.match(text, /处理停在了半路/u);
});

test("a pending yes/no question is quoted as the engine asked it", () => {
  const pendingAt = (d) => {
    const b = branch(d);
    b.engine.status = "not_reproduced";
    b.engine.reason_code = "action_mismatch";
    b.engine.failure = { reason: "required_decision_pending", step: 1, step_spec: null, decision: d };
    return engineReproConciseText(engineReproDigest(recordFor(b)));
  };
  // a card's replacement effect: the engine's generic question with the card's name in it (2026-12-04: this read
  // "引擎还在等我方是否发动效果的询问")
  assert.match(pendingAt({ ...terminal("effect_yn"), desc: 96, desc_text: "是否使用[%ls]的效果代替破坏？",
    card: { card: CARD, name: "测试卡" }, in_resolution: true }),
  /原因：写好的操作步骤都做完了，但引擎还在问我方「是否使用测试卡的效果代替破坏？」，步骤里没有回答这一问，处理停在了半路。$/u);
  assert.match(pendingAt({ ...terminal("yesno"), desc: 30, desc_text: "战斗回卷，是否继续攻击？" }),
    /但引擎还在问我方「战斗回卷，是否继续攻击？」，步骤里没有回答这一问/u);
  // the core's offer to activate has no question of its own to quote
  assert.match(pendingAt({ ...terminal("effect_yn"), desc: 221, desc_text: "是否在[%ls]发动[%ls]的诱发类效果？",
    card: { card: CARD, name: "测试卡" }, in_activation: true }),
  /但引擎还在等我方回答是否发动「测试卡」的效果，步骤里没有写这一项/u);
});
