// Source eligibility and the underlying ruling's validity are different questions.
// A missing search-index entry alone is never a retirement signal.
export function mirrorQaId(record) {
  if (record?.recordType !== "qa") return "";
  const id = String(record.stableId || record.id || "").match(/^ygoresources-qa-(\d+)(?:@|$)/u)?.[1];
  if (id) return id;
  return record.sourceName === "YGOResources DB" && /^\d+$/u.test(record.sourceId)
    ? String(record.sourceId) : "";
}

export function translationIssue(value) {
  const status = String(value || "").trim().toLowerCase();
  if (status === "zombie") return "zombie";
  if (["outdated", "unconfirmable", "stale"].includes(status)) return "translation_unverified";
  return "";
}

export function qaSourceIssue(record) {
  if (!mirrorQaId(record)) return "";
  const issue = record.qaSourceIssue || translationIssue(record.translationStatus);
  if (issue) return issue;
  // Existing releases predate translationStatus. Only gate explicit locale data,
  // never infer language from text, linked card names or missing search hits.
  const locales = [record.questionLocale, record.detailedQuestionLocale, record.answerLocale];
  return locales.some(locale => locale && locale !== "ja") ? "no_complete_ja" : "";
}

export function markQaSource(record) {
  const issue = qaSourceIssue(record);
  return issue ? { ...record, status: "needs_review", qaSourceIssue: issue } : record;
}

// The version history in older RAG bundles can have a copy with no locale.
// Apply the decision from the current QA index to that copy as well.
export function currentEvidenceRecords(records, qaRecords) {
  const blocked = new Set(qaRecords.filter(record => qaSourceIssue(record)).map(mirrorQaId));
  return [...records, ...qaRecords].filter(record => !qaSourceIssue(record) && !blocked.has(mirrorQaId(record)));
}
