export function buildCardAliasIndex(cards) {
  const records = [];
  for (const card of Array.isArray(cards) ? cards : []) {
    const aliases = [card.name, card.cnName, card.jaName, card.enName, ...(card.aliases || [])].filter(Boolean);
    for (const alias of aliases) {
      records.push({
        alias,
        normalizedAlias: normalizeIndexKey(alias),
        cardId: String(card.id || card.cardId || ""),
        cardName: card.name,
        language: detectAliasLanguage(alias),
      });
    }
  }
  return dedupeBy(records, (record) => `${record.normalizedAlias}:${record.cardId}`);
}

export function buildQaIndex(rulings, cards) {
  // A card's own formal names win over another card's aliases: community
  // names (e.g. Baige) sometimes reuse a different card's official name.
  const aliasToId = new Map();
  const cardList = Array.isArray(cards) ? cards : [];
  const formalNames = (card) => [card.name, card.cnName, card.jaName, card.enName].filter(Boolean);
  for (const card of cardList) {
    for (const alias of [...formalNames(card), ...(card.aliases || [])].filter(Boolean)) {
      aliasToId.set(normalizeIndexKey(alias), String(card.id || card.cardId || ""));
    }
  }
  for (const card of cardList) {
    for (const name of formalNames(card)) {
      aliasToId.set(normalizeIndexKey(name), String(card.id || card.cardId || ""));
    }
  }
  return (Array.isArray(rulings) ? rulings : [])
    .filter((record) => ["qa", "card-faq", "official-database", "official-response"].includes(record.recordType))
    .map((record) => {
      const answer = record.answer || record.officialAnswer || record.conclusion || "";
      const detailedQuestion = record.detailedQuestion || record.rawDetailedQuestion || "";
      const questionLocales = projectQuestionLocales(record.questionLocales);
      const preserveStructuredAnswer = ["qa", "official-database", "official-response"]
        .includes(record.recordType);
      return {
        id: record.id,
        stableId: record.stableId,
        recordType: record.recordType,
        title: record.title || "",
        question: record.question || "",
        rawQuestion: record.rawQuestion || "",
        rawDetailedQuestion: record.rawDetailedQuestion || detailedQuestion,
        ...(preserveStructuredAnswer ? { answer } : {}),
        cards: record.cards || [],
        cardIds: [...new Set([
          ...(record.cardIds || []),
          ...(record.cards || []).map((name) => aliasToId.get(normalizeIndexKey(name))).filter(Boolean),
        ].map(String))],
        questionCardIds: (record.questionCardIds || []).map(String),
        keywords: record.keywords || [],
        text: [
          record.question,
          detailedQuestion && detailedQuestion !== record.question
            ? detailedQuestion
            : "",
          record.title,
          answer,
        ].filter(Boolean).join("\n").trim(),
        sourceId: record.sourceId,
        sourceRecordId: record.sourceRecordId,
        sourceName: record.sourceName,
        sourceUrl: record.sourceUrl,
        ...(record.translationStatus ? { translationStatus: record.translationStatus } : {}),
        ...(record.qaSourceIssue ? { qaSourceIssue: record.qaSourceIssue, status: record.status } : {}),
        questionLocale: record.questionLocale,
        detailedQuestionLocale: record.detailedQuestionLocale,
        answerLocale: record.answerLocale,
        ...(questionLocales
          ? { questionLocales }
          : {}),
      };
    });
}

function projectQuestionLocales(locales) {
  if (!locales || typeof locales !== "object" || Array.isArray(locales)) return null;
  const result = {};
  for (const [locale, value] of Object.entries(locales)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const title = String(value.title || "").trim();
    const question = String(value.question || "").trim();
    if (!title && !question) continue;
    result[locale] = {
      ...(title ? { title } : {}),
      ...(question ? { question } : {}),
    };
  }
  return Object.keys(result).length ? result : null;
}

export function normalizeIndexKey(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[－ー]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim();
}

function detectAliasLanguage(value) {
  const text = String(value || "");
  if (/[\u3040-\u30ff]/u.test(text)) return "ja";
  if (/[A-Za-z]/u.test(text) && !/[\u3400-\u9fff]/u.test(text)) return "en";
  if (/[\u3400-\u9fff]/u.test(text)) return "zh";
  return "unknown";
}

function dedupeBy(items, getKey) {
  const map = new Map();
  for (const item of items) map.set(getKey(item), item);
  return [...map.values()];
}
