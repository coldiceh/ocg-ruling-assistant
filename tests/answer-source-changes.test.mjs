import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createPublicAnswerHandler } from "../api/answer.js";
import { answerSourceChanges, buildSourceIndex } from "../backend/answerSourceChanges.mjs";
import { selectedPromptEvidenceRefs } from "../backend/ragRulingPipeline.mjs";
import { publicAnswerShareRecord } from "../backend/publicAnswerPreparationStore.mjs";

const qa = { id: "ygoresources-qa-19", recordType: "qa", question: "問", rawDetailedQuestion: "条件", answer: "答",
  questionLocale: "ja", answerLocale: "ja", updatedAt: "2021-01-01" };
const faq = { id: "card-faq-123-pendulum-2.5", recordType: "card-faq", conclusion: "全文\n■説明", updatedAt: "2021-01-01" };
const excerpt = { ...faq, id: faq.id + "-0-3", conclusion: "全文\n", sourceExcerpt: {
  parentRecordId: faq.id, bodyField: "conclusion", bodySha256: createHash("sha256").update(faq.conclusion).digest("hex"),
  start: 0, end: 3, qaRevision: "old",
} };
function evidence(records) {
  const rows = records.map((r, i) => ({ id: "handle-" + i, recordType: r.recordType, title: "original", text: JSON.stringify(r) }));
  return selectedPromptEvidenceRefs({ rawRelatedEvidence: rows }, rows.map(r => r.id));
}
const compare = records => answerSourceChanges(evidence([qa, excerpt]), async () => buildSourceIndex(records));

test("share checks only the source body, including the parent for an excerpt", async () => {
  assert.deepEqual(await compare([{ ...qa, updatedAt: "2030", title: "renamed", cardIds: ["1"], answer: undefined, conclusion: qa.answer },
    { ...faq, updatedAt: "2030", cards: ["new label"] }]), []);
  assert.deepEqual(await compare([{ ...qa, rawDetailedQuestion: "別の条件" }, { ...faq, conclusion: "全文\n■修正" }]),
    [{ index: 0, state: "changed" }, { index: 1, state: "changed" }]);
  assert.deepEqual(await compare([{ ...qa, answer: "修正" }, faq]), [{ index: 0, state: "changed" }]);
  assert.deepEqual(await compare([{ ...qa, answerLocale: "en" }]), [{ index: 0, state: "unavailable" }, { index: 1, state: "unavailable" }]);
});

test("incomplete old links and unsupported evidence never trigger false warnings or a release load", async () => {
  const result = await answerSourceChanges([{ type: "qa", text: "bad JSON" }, ...evidence([
    { ...qa, answer: "" }, { ...excerpt, sourceExcerpt: {} }, { ...qa, recordType: "rule-doc" },
  ])], () => assert.fail("not comparable"));
  assert.deepEqual(result, []);
});

test("opening a saved link compares without changing the original answer, and a failed check leaves it readable", async () => {
  const record = publicAnswerShareRecord({ question: "Q", answer: { shortAnswer: "original", usedEvidence: evidence([qa, excerpt]) } });
  const before = structuredClone(record);
  const open = async compareSources => {
    const handler = createPublicAnswerHandler({
      createStore: () => ({ readAnswerShare: async () => record }), compareSources,
      answer: () => assert.fail("no model calls"),
    });
    const res = { setHeader() {}, status(code) { assert.equal(code, 200); return this; }, json(payload) { this.data = payload; } };
    await handler({ method: "GET", query: { share: "0123456789abcdef" } }, res);
    return res.data.share.answer;
  };
  const shown = await open(rows => answerSourceChanges(rows, async () => buildSourceIndex([qa, { ...faq, conclusion: "new" }])));
  assert.deepEqual(shown.sourceChanges, [{ index: 1, state: "changed" }]);
  assert.deepEqual(shown.usedEvidence, before.answer.usedEvidence);
  assert.equal(shown.shortAnswer, "original");
  const failed = await open(async () => { throw new Error("bad release"); });
  assert.equal(failed.shortAnswer, "original");
  assert.equal(failed.sourceChanges, undefined);
  assert.deepEqual(record, before);
});

test("only changed or unverified entries get a localized source label and a warning", async () => {
  const app = await readFile(new URL("../src/app.js", import.meta.url), "utf8");
  const code = app.slice(app.indexOf("function sourceChangeWarnings"), app.indexOf("function renderPreparedEvidence"));
  for (const [i, marker] of ["已更新", "Updated", "更新あり"].entries()) {
    const ui = new Function("lt", "tr", "ragEvidenceLabel", code + "\nreturn { sourceChangeWarnings, ragEvidenceSources };")(
      (...args) => args[i], x => x, x => x);
    const changes = [{ index: 1, state: "changed" }];
    const sources = ui.ragEvidenceSources(evidence([qa, excerpt]), changes);
    assert.equal(sources[0].label, "qa");
    assert.equal(sources[0].changeLabel, "");
    assert.equal(sources[1].changeLabel, marker);
    assert.equal(ui.sourceChangeWarnings(changes).length, 1);
    assert.deepEqual(ui.sourceChangeWarnings([]), []);
  }
});
