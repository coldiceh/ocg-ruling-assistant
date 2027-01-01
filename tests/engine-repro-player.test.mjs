import assert from "node:assert/strict";
import test from "node:test";
import { appendEngineReproSection } from "../backend/engineRepro/session.mjs";
import { presentPublicAnswer } from "../backend/publicAnswerPresentation.mjs";
import { publicAnswerShareRecord } from "../backend/publicAnswerPreparationStore.mjs";
import { CONCISE_DISCLAIMER, CONCISE_HEADER, engineReproDigest, playerEngineSection } from "../backend/engineRepro/concise.mjs";
import { writeConclusion } from "../backend/engineRepro/conclusion.mjs";

const footer = "\n\n实际最终模型：test";
const answer = { shortAnswer: "资料分析。" + footer, generation: { embeddedInAnswerText: true, answerTextFooter: footer } };
const probe = "我方可以选择「发动反击陷阱」";
const chain = "回放中的连锁：1 对方怪兽 → 2 手卡怪兽 → 3 反击陷阱";
const state = "我方怪兽在卡组，攻 1600 / 守 1000";
const first = "可以连锁自己的怪兽效果发动。";
const second = "发动被无效，怪兽回到卡组。此时手卡已空，没有怪兽送墓。";
const hidden = /完整回放|回放中的连锁|攻 1600|子问题|引擎里的实际情况|操作日志|局面：|卡名（|我方可以选择|复现用填充卡/u;

function record() {
  const subQuestions = ["能否连锁？", "如何处理？"].map((quotedSpan, index) => ({
    quotedSpan, label: `子问题 ${index + 1}「${quotedSpan}」`, branches: [{ ok: true, label: "", board: [] }],
  }));
  const observations = [probe, chain, state, chain].map((body, index) => {
    const question = index < 2 ? 0 : 1;
    return { id: `o${index + 1}`, text: `${subQuestions[question].label}：${body}`, body,
      kind: ["probe", "chain", "state", "chain"][index], question, branch: `${question}/0` };
  });
  return { status: "done", questionStatus: "已复现", shownStatus: "已复现", rendered: "完整回放\n操作日志",
    digest: { status: "已复现", subQuestions, observations, assumptions: ["手卡只有该怪兽", "复现用填充卡"],
      conclusion: { used: observations, evidence: observations.map((o) => o.text), assumptions: ["手卡只有该怪兽"],
        perQuestion: [first, second].map((sentence, index) => ({ index, sentence,
          verdict: "observed", used: observations.filter((o) => o.question === index) })) } } };
}

test("web, external shortAnswer and answer links share one player summary, without changing the source", () => {
  const section = record();
  const original = appendEngineReproSection(answer, section);
  const before = structuredClone(original);
  const web = presentPublicAnswer(original, { channel: "web" });
  const qq = presentPublicAnswer(original, { channel: "external_api", env: {} });
  const link = publicAnswerShareRecord({ question: "测试", answer: original });
  const history = presentPublicAnswer(link.answer, { channel: "web" });
  assert.deepEqual(original, before);
  assert.equal(section.rendered, "完整回放\n操作日志");
  assert.equal(web.engineRepro.shownStatus, "已复现");
  const summary = web.engineRepro.concise;
  assert.ok(summary.indexOf(first) >= 0 && summary.indexOf(first) < summary.indexOf(second));
  assert.equal(summary.split("手卡只有该怪兽").length, 2);
  assert.equal(web.shortAnswer, "资料分析。\n\n" + summary);
  assert.ok(qq.shortAnswer.startsWith(web.shortAnswer + "\n\n"));
  assert.ok(qq.shortAnswer.endsWith(footer));
  assert.equal(history.shortAnswer, web.shortAnswer);
  for (const value of [web, qq, history, link.answer]) {
    assert.equal(value.engineRepro.concise, summary);
    assert.equal(value.shortAnswer.split(CONCISE_DISCLAIMER).length, 2);
    assert.doesNotMatch(value.shortAnswer, hidden);
    assert.ok(!("digest" in value.engineRepro));
  }
  assert.doesNotMatch(JSON.stringify(qq), hidden);
  for (const value of [web, history, link.answer]) {
    assert.equal(value.engineRepro.rendered, section.rendered);
    assert.ok(value.engineRepro.details.includes(chain) && value.engineRepro.details.includes(state));
    assert.ok(!value.engineRepro.details.includes(first));
  }
  assert.deepEqual(history.engineRepro, web.engineRepro);
  assert.doesNotMatch(JSON.stringify(presentPublicAnswer(link.answer, { channel: "external_api" })), hidden);
});

test("a stored section is replaced literally while preserving other text and official Q&A precedence", () => {
  const section = record();
  section.digest.conclusion.perQuestion[0].sentence = "测试 $& $1。";
  const old = "【ygopro 引擎复现（实验性）】已复现\n\n引擎里的实际情况：\n- " + chain + "\n\n" + CONCISE_DISCLAIMER;
  const stored = { shortAnswer: "主回答。\n\n" + old + "\n\n补充说明。",
    engineRepro: { ...section, concise: old, officialQaJudge: { status: "done", exact: [{ title: "测试裁定" }] } } };
  const web = presentPublicAnswer(stored, { channel: "web" });
  assert.equal(web.shortAnswer, "主回答。\n\n" + web.engineRepro.concise + "\n\n补充说明。");
  assert.ok(web.shortAnswer.includes("测试 $& $1。") && web.shortAnswer.includes("测试裁定"));
  assert.doesNotMatch(web.shortAnswer, hidden);
  assert.equal(web.engineRepro.rendered, section.rendered);
  assert.ok(web.engineRepro.details.includes(probe));
  assert.deepEqual(presentPublicAnswer(web, { channel: "web" }), web);
});

test("a missing conclusion leaves the record in details only, and a timeout carries no stale replay", () => {
  const section = record();
  section.digest.conclusion = null;
  const view = (item) => presentPublicAnswer(appendEngineReproSection(answer, item), { channel: "web" });
  const web = view(section);
  assert.equal(web.engineRepro.shownStatus, "未得出结果");
  assert.ok(web.shortAnswer.includes(CONCISE_HEADER + "未得出结果"));
  assert.doesNotMatch(web.shortAnswer, hidden);
  assert.ok(web.engineRepro.details.includes(probe));
  assert.doesNotMatch(web.shortAnswer, /已复现|手卡只有该怪兽/u);
  const late = view({ status: "timeout", elapsedMs: 14000, waitedMs: 500, rendered: "旧回放", details: "旧记录" });
  assert.match(late.shortAnswer, /未完成/u);
  assert.doesNotMatch(late.shortAnswer, /秒|历史记录/u);
  assert.ok(!("rendered" in late.engineRepro) && !("details" in late.engineRepro));
});

test("partial answers keep limitations and suppress unsupported assertions, direct measures keep the value", () => {
  const section = record();
  const view = () => presentPublicAnswer(appendEngineReproSection(answer, section), { channel: "web" });
  section.digest.conclusion.perQuestion[1] = { index: 1, verdict: "not_observable", sentence: "没有走到处理时点。", used: [] };
  assert.match(view().shortAnswer, /部分复现[\s\S]*可以连锁[\s\S]*没有走到处理时点/u);
  section.digest.conclusion.perQuestion[1] = { index: 1, verdict: "observed", sentence: "不能据此断言。", used: [] };
  assert.doesNotMatch(view().shortAnswer, /不能据此断言/u);
  section.digest = { status: "已复现", directMeasure: { body: "攻击力为 0。", hasValue: true } };
  assert.match(view().shortAnswer, /已复现[\s\S]*攻击力为 0。/u);
  section.digest.directMeasure.undecided = true;
  assert.match(view().shortAnswer, /仅确认卡片状态[\s\S]*攻击力为 0。/u);
});

test("the existing conclusion call can only select actual premises, independently of observation ids", async () => {
  for (const [assumptionIds, expected] of [
    [["a1", "a1"], ["手卡只有该怪兽"]],
    [[], []],
    [undefined, ["手卡只有该怪兽", "复现用填充卡"]],
    [["a5", "虚构的假设"], ["手卡只有该怪兽", "复现用填充卡"]],
  ]) {
    const section = record();
    const digest = section.digest;
    let calls = 0;
    const conclusion = await writeConclusion({ digest, question: "能否连锁？如何处理？",
      modelCall: async ({ stage, input }) => {
        calls++;
        assert.equal(stage, "conclusion");
        assert.ok(input.includes("[a1] 手卡只有该怪兽") && input.includes("[a2] 复现用填充卡"));
        const perQuestion = [first, second].map((sentence, index) => ({
          id: "q" + (index + 1), sentence, verdict: "observed", used: [index ? "o3" : "o1"],
        }));
        return { status: "completed", outputText: JSON.stringify({ perQuestion, assumptionIds }) };
      } });
    assert.equal(calls, 1);
    assert.equal(conclusion.status, "done");
    const stored = engineReproDigest({ conclusion }).conclusion;
    assert.deepEqual(stored.assumptions, expected);
    const shown = playerEngineSection({ ...section, digest: { ...digest, conclusion: stored } }).concise;
    assert.doesNotMatch(shown, /虚构的假设|\[a[12]\]/u);
    assert.equal(shown.includes("假设："), expected.length !== 0);
    assert.equal(shown.includes("复现用填充卡"), expected.length > 1);
    assert.ok(shown.includes(first) && shown.includes(second));
  }
});
