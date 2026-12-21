import test from "node:test";
import assert from "node:assert/strict";
import { normalizeQa } from "../scripts/sync-ygoresources.mjs";
import { buildQaIndex } from "../backend/dataIndex.mjs";
import { qaSourceIssue, currentEvidenceRecords } from "../backend/qaSourceStatus.mjs";
import { createQaSnapshot } from "../backend/geminiQaTools.mjs";
import { packGeminiSelection } from "../backend/geminiRuleQaPacking.mjs";
import { retrieveLiveOfficialQa } from "../backend/liveOfficialQaProvider.mjs";
import { retrieveExactOfficialQaDirect } from "../backend/officialQaExactDirect.mjs";

const en = { title: "A translation", question: "Old question?", answer: "Old answer.", translationStatus: "zombie" };
const ja = { question: "発動できますか？", answer: "できます。" };
const normalize = (qaData, id = "101") => normalizeQa({ qaData, cards: [10] }, id, []);

test("sync preserves the historical record, reason and translation state in both representations", () => {
  const old = normalize({ en });
  const [indexed] = buildQaIndex([old], []);
  for (const r of [old, indexed]) {
    assert.equal(r.translationStatus, "zombie");
    assert.equal(r.qaSourceIssue, "zombie");
    assert.equal(r.status, "needs_review");
    assert.equal(r.answer || r.conclusion, en.answer);
  }
  assert.equal(qaSourceIssue(normalize({ en: { ...en, translationStatus: undefined } })), "no_complete_ja");
  assert.equal(qaSourceIssue(normalize({ en, ja: { title: "条件のみ" } })), "zombie");
  assert.equal(qaSourceIssue(normalize({ ja: { ...ja, translationStatus: "unconfirmable" } })), "translation_unverified");
  assert.equal(qaSourceIssue({ recordType: "qa", id: "local", answerLocale: "en" }), "");
});

test("an obsolete translation cannot displace or supply a heading for an existing Japanese original", () => {
  const active = normalize({ en, ja });
  assert.equal(active.status, "confirmed");
  assert.equal(active.rawQuestion, ja.question.normalize("NFKC"));
  assert.equal(active.conclusion, ja.answer);
  assert.equal(active.questionLocales.en, undefined);
  assert.equal(qaSourceIssue(active), "");
  assert.equal(qaSourceIssue(normalize({ ja, en: { ...en, translationStatus: "unconfirmable" } })), "");
});

test("existing bundles skip translated-only QA including a locale-free historical duplicate", () => {
  const legacy = { id: "ygoresources-qa-101", recordType: "qa", status: "confirmed",
    questionLocale: "en", answerLocale: "en", question: en.question, answer: en.answer, cardIds: ["10"] };
  const active = normalize({ ja }, "102");
  const copy = { id: legacy.id + "@00", stableId: legacy.id, recordType: "qa" };
  assert.deepEqual(currentEvidenceRecords([copy], [legacy, active]), [active]);
  const snapshot = createQaSnapshot({ records: [legacy, active], qaRevision: "fixture" });
  const tools = snapshot.createQaTools({ cardIds: ["10"], pageSize: 1 });
  assert.equal(tools.snapshotHandles.length, 2);
  const args = { queries: [en.question] };
  for (const hits of [tools.search(args).items, tools.searchAll(args), [...tools.searchBounded(args)]]) {
    assert.deepEqual(hits.map(item => item.record.id), [active.id]);
  }
  assert.throws(() => packGeminiSelection({
    selection: { selectedRules: [], selectedQa: [{ handle: "old", record: legacy }] },
  }), /qa_source_not_current/u);
});

test("exact retrieval cannot reinstate a known historical hit by fetching it again", async () => {
  const record = normalize({ en });
  let requests = 0;
  const result = await retrieveExactOfficialQaDirect({
    question: record.question, cards: [], qaRecords: [record], candidatePoolComplete: true,
    fetchImpl: async () => { requests++; throw new Error("unexpected fetch"); },
  });
  assert.equal(result.status, "not_matched");
  assert.equal(requests, 0);
});

test("live fallback skips missing, invalid and zombie originals and retains good Japanese text", async () => {
  const rows = [{ en }, { en, ja }, { ja: { ...ja, translationStatus: "zombie" } },
    { ja: { ...ja, answer: "Translation mismatch error" } }, { en: { ...en, translationStatus: null } }];
  const result = await retrieveLiveOfficialQa({
    candidateQaIds: rows.map((_, i) => String(i + 1)),
    fetchImpl: async url => Response.json({ qaData: rows[Number(url.split("/").at(-1)) - 1] }),
  });
  assert.deepEqual(result.records.map(r => r.sourceId), ["2"]);
  assert.equal(result.records[0].answer, ja.answer);
});
