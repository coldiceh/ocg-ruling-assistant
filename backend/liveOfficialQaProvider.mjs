import { translationIssue } from "./qaSourceStatus.mjs";
import { detectTranslationPlaceholder } from "./rulingDataQuality.mjs";

const DEFAULT_BASE_URL = "https://db.ygoresources.com";
const DEFAULT_TIMEOUT_MS = 1800;
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const NON_RACE_PROPERTIES = new Set([
  "effect",
  "normal",
  "flip",
  "union",
  "fusion",
  "pendulum",
  "xyz",
  "synchro",
  "tuner",
  "link",
  "spirit",
  "ritual",
  "gemini",
  "toon",
  "special summon monster",
]);

const cacheByFetchImpl = new WeakMap();

export async function retrieveLiveOfficialQa({
  resolvedCards = [],
  candidateQaIds = [],
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  maxCandidates = 8,
  maxConcurrentQaFetches = 6,
  signal,
} = {}) {
  throwIfAborted(signal);
  const cards = dedupeCardsById(resolvedCards);
  const preferredCandidateQaIds = uniqueNumericIds(candidateQaIds);
  if ((!cards.length && !preferredCandidateQaIds.length) || typeof fetchImpl !== "function") {
    return emptyResult("live_qa_requires_resolved_cards_or_local_candidates");
  }

  const warnings = [];
  const [cardPayloadResults, propertyMetadataResult] = await Promise.all([
    Promise.all(cards.map(async (card) => {
      try {
        const payload = await fetchJsonResilient(fetchImpl, `${baseUrl}/data/card/${encodeURIComponent(card.id)}`, {
          timeoutMs,
          cacheTtlMs,
          signal,
        });
        return { card, payload };
      } catch (error) {
        throwIfAborted(signal);
        warnings.push(`live_card_qa_index_failed:${card.id}:${errorCode(error)}`);
        return null;
      }
    })),
    cards.length
      ? fetchJsonResilient(fetchImpl, `${baseUrl}/data/meta/mprop`, { timeoutMs, cacheTtlMs, signal })
        .catch((error) => {
          throwIfAborted(signal);
          warnings.push(`live_monster_property_metadata_failed:${errorCode(error)}`);
          return [];
        })
      : Promise.resolve([]),
  ]);
  const cardPayloads = cardPayloadResults.filter(Boolean);
  if (cards.length && !cardPayloads.length && !preferredCandidateQaIds.length) {
    return { ...emptyResult("live_card_qa_index_incomplete"), warnings };
  }
  const allCardIndexesAvailable = cardPayloads.length === cards.length;
  if (!allCardIndexesAvailable) warnings.push("live_card_qa_index_partial");

  const propertyMetadata = propertyMetadataResult;
  const cardMetadata = cardPayloads.map(({ card, payload }) => normalizeCardMetadata(card, payload, propertyMetadata));
  const indexedSelection = selectRelevantQaIds(cardPayloads.map(({ card, payload }) => ({
    cardId: card.id,
    qaIds: collectQaIds(payload?.qaIndex),
  })), maxCandidates);
  indexedSelection.uniqueExactCardIntersection = allCardIndexesAvailable && indexedSelection.uniqueExactCardIntersection;
  const qaSelection = {
    ...indexedSelection,
    ids: uniqueNumericIds([...indexedSelection.ids, ...preferredCandidateQaIds])
      .slice(0, positiveInteger(maxCandidates, 8)),
    candidateQaIds: preferredCandidateQaIds,
  };
  qaSelection.uniqueExactQaId = qaSelection.uniqueExactCardIntersection
    ? qaSelection.uniqueExactQaId : null;
  if (!qaSelection.ids.length) {
    return {
      records: [],
      cardMetadata,
      warnings: [...warnings, "live_shared_qa_not_found"],
      debug: qaSelection,
    };
  }

  const cardNameById = new Map(cards.map((card) => [String(card.id), displayCardName(card)]));
  const qaFetchConcurrency = Math.min(
    qaSelection.ids.length || 1,
    positiveInteger(maxConcurrentQaFetches, 6),
  );
  const fetchedRecords = (await mapWithConcurrency(qaSelection.ids, qaFetchConcurrency, async (qaId) => {
    try {
      const payload = await fetchJsonResilient(fetchImpl, `${baseUrl}/data/qa/${encodeURIComponent(qaId)}`, {
        timeoutMs,
        cacheTtlMs,
        signal,
      });
      return normalizeQaRecord(qaId, payload, cardNameById, qaSelection);
    } catch (error) {
      throwIfAborted(signal);
      warnings.push(`live_qa_fetch_failed:${qaId}:${errorCode(error)}`);
      return null;
    }
  })).filter(Boolean);
  const fetchedRecordIds = new Set(fetchedRecords.map((record) => String(record.sourceId || "")));
  const candidatePoolComplete = allCardIndexesAvailable
    && indexedSelection.candidatePoolSize <= positiveInteger(maxCandidates, 8)
    && indexedSelection.ids.every((id) => fetchedRecordIds.has(String(id)));
  const intersectionCandidatePoolComplete = allCardIndexesAvailable
    && Number(indexedSelection.intersectionCandidatePoolSize || 0) > 0
    && Number(indexedSelection.intersectionCandidatePoolSize || 0) <= positiveInteger(maxCandidates, 8)
    && (indexedSelection.intersectionQaIds || []).length
      === Number(indexedSelection.intersectionCandidatePoolSize || 0)
    && (indexedSelection.intersectionQaIds || []).every((id) => fetchedRecordIds.has(String(id)));
  const records = fetchedRecords.map((record) => ({
    ...record,
    retrievalContext: {
      ...(record.retrievalContext || {}),
      candidatePoolComplete: candidatePoolComplete
        || (record.retrievalContext?.uniqueExactCardIntersection === true
          && intersectionCandidatePoolComplete),
      fullDiscoveryCandidatePoolComplete: candidatePoolComplete,
      intersectionCandidatePoolComplete,
      fetchedCandidateCount: fetchedRecords.length,
      selectedCandidateCount: qaSelection.ids.length,
      allCardIndexesAvailable,
    },
  }));

  return {
    records,
    cardMetadata,
    warnings,
    debug: {
      ...qaSelection,
      fetchedQaCount: records.length,
      cardCount: cards.length,
      availableCardIndexCount: cardPayloads.length,
      qaFetchConcurrency,
    },
  };
}

// Cloud evidence preparation returns before the full live-QA path. Reuse the
// same source card endpoint and cache to hydrate only confirmed cards whose
// explicit subtype metadata is absent; no Q&A discovery or model call is
// needed for this mechanical projection.
export async function retrieveCardMetadata({
  resolvedCards = [],
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  signal,
} = {}) {
  const startedAt = performance.now();
  const cards = dedupeCardsById(resolvedCards)
    .filter((card) => !hasExplicitSubtypeMetadata(card));
  let httpRequestCount = 0;
  if (!cards.length) {
    return {
      cardMetadata: [],
      warnings: [],
      debug: {
        requestedCardCount: 0,
        fetchedCardCount: 0,
        httpRequestCount: 0,
        elapsedMs: performance.now() - startedAt,
      },
    };
  }
  if (typeof fetchImpl !== "function") {
    return {
      cardMetadata: [],
      warnings: ["card_metadata_fetch_unavailable"],
      debug: {
        requestedCardCount: cards.length,
        fetchedCardCount: 0,
        httpRequestCount: 0,
        elapsedMs: performance.now() - startedAt,
      },
    };
  }

  const warnings = [];
  const metadata = (await Promise.all(cards.map(async (card) => {
    try {
      const payload = await fetchJsonResilient(
        fetchImpl,
        `${baseUrl}/data/card/${encodeURIComponent(card.id)}`,
        {
          timeoutMs,
          cacheTtlMs,
          signal,
          onRequest: () => { httpRequestCount += 1; },
        },
      );
      return normalizeCardMetadata(card, payload, []);
    } catch (error) {
      throwIfAborted(signal);
      warnings.push(`card_metadata_fetch_failed:${card.id}:${errorCode(error)}`);
      return null;
    }
  }))).filter(Boolean);
  return {
    cardMetadata: metadata,
    warnings,
    debug: {
      requestedCardCount: cards.length,
      fetchedCardCount: metadata.length,
      httpRequestCount,
      elapsedMs: performance.now() - startedAt,
    },
  };
}

export function selectRelevantQaIds(cardQaEntries = [], maxCandidates = 8) {
  const safeLimit = positiveInteger(maxCandidates, 8);
  const entries = (cardQaEntries || [])
    .map((entry) => ({
      cardId: String(entry.cardId || ""),
      qaIds: uniqueNumericIds(entry.qaIds),
    }))
    .filter((entry) => entry.cardId && entry.qaIds.length);
  if (!entries.length) return { ids: [], strategy: "no_card_qa_indexes", candidatePoolSize: 0 };
  if (entries.length === 1) {
    const candidateIds = entries[0].qaIds;
    const ids = candidateIds.slice(0, safeLimit);
    return {
      ids,
      strategy: "bounded_single_card_qa_index",
      candidatePoolSize: candidateIds.length,
      candidatePoolTruncated: candidateIds.length > ids.length,
      intersectionCandidatePoolSize: candidateIds.length,
      intersectionQaIds: ids,
      uniqueExactCardIntersection: candidateIds.length === 1,
      uniqueExactQaId: candidateIds.length === 1 ? String(candidateIds[0]) : null,
      resolvedCardIds: [entries[0].cardId],
      supportingCardIdsByQaId: Object.fromEntries(ids.map((id) => [String(id), [entries[0].cardId]])),
    };
  }

  const counts = new Map();
  const supportingCardIds = new Map();
  const firstSeen = new Map();
  let cursor = 0;
  for (const entry of entries) {
    for (const qaId of entry.qaIds) {
      counts.set(qaId, (counts.get(qaId) || 0) + 1);
      if (!supportingCardIds.has(qaId)) supportingCardIds.set(qaId, []);
      supportingCardIds.get(qaId).push(entry.cardId);
      if (!firstSeen.has(qaId)) firstSeen.set(qaId, cursor++);
    }
  }
  const allCardMatches = [...counts.entries()]
    .filter(([, count]) => count === entries.length)
    .sort((left, right) => firstSeen.get(left[0]) - firstSeen.get(right[0]));
  // Shared entries are valuable discovery candidates, but card-index overlap
  // alone does not prove that they answer every branch of the user's question.
  // Keep a bounded shared head while reserving room for at least one exclusive
  // candidate per indexed card whenever the budget permits. This prevents a
  // popular pair (or even an unrelated all-card entry) from crowding out the
  // decisive single-card Q&A of another branch.
  const sharedMatches = [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((left, right) => right[1] - left[1] || firstSeen.get(left[0]) - firstSeen.get(right[0]));
  const allSharedIds = new Set(sharedMatches.map(([id]) => id));
  const perCardReserve = Math.min(entries.length, safeLimit);
  const sharedHeadLimit = sharedMatches.length
    ? Math.max(1, safeLimit - perCardReserve)
    : 0;
  const selectedIds = sharedMatches
    .slice(0, Math.min(sharedMatches.length, sharedHeadLimit))
    .map(([id]) => id);
  const selectedSet = new Set(selectedIds);

  const exclusiveReserve = roundRobinQaIds(
    entries,
    Math.min(perCardReserve, safeLimit - selectedIds.length),
    allSharedIds,
  );
  for (const id of exclusiveReserve) {
    if (selectedIds.length >= safeLimit || selectedSet.has(id)) continue;
    selectedIds.push(id);
    selectedSet.add(id);
  }
  for (const [id] of sharedMatches) {
    if (selectedIds.length >= safeLimit) break;
    if (selectedSet.has(id)) continue;
    selectedIds.push(id);
    selectedSet.add(id);
  }
  const unionFill = roundRobinQaIds(entries, safeLimit - selectedIds.length, selectedSet);
  for (const id of unionFill) {
    if (selectedIds.length >= safeLimit || selectedSet.has(id)) continue;
    selectedIds.push(id);
    selectedSet.add(id);
  }
  const allCardIdSet = new Set(allCardMatches.map(([id]) => id));
  const usedBranchUnion = selectedIds.some((id) => !allCardIdSet.has(id));
  return {
    ids: selectedIds,
    strategy: allCardMatches.length
      ? usedBranchUnion
        ? "all_card_intersection_then_bounded_round_robin_union"
        : "all_resolved_card_intersection"
      : sharedMatches.length
        ? "shared_coverage_then_bounded_round_robin_union"
        : "bounded_round_robin_card_union",
    candidatePoolSize: counts.size,
    candidatePoolTruncated: counts.size > selectedIds.length,
    intersectionCandidatePoolSize: allCardMatches.length,
    intersectionQaIds: allCardMatches.map(([id]) => id).filter((id) => selectedSet.has(id)),
    uniqueExactCardIntersection: allCardMatches.length === 1,
    uniqueExactQaId: allCardMatches.length === 1 ? String(allCardMatches[0][0]) : null,
    resolvedCardIds: entries.map((entry) => entry.cardId),
    supportingCardIdsByQaId: Object.fromEntries(selectedIds.map((id) => [
      String(id),
      [...(supportingCardIds.get(id) || [])],
    ])),
  };
}

export function normalizeCardMetadata(card, payload, propertyMetadata) {
  const localized = preferredCardLocale(payload?.cardData);
  const propertyIds = uniqueNumericIds(localized?.properties);
  const propertyLabels = propertyIds
    .map((id) => propertyMetadata?.[Number(id)]?.en || "")
    .filter(Boolean);
  const property = String(localized?.property || "").trim();
  const properties = [...new Set([
    ...propertyLabels,
    ...(property ? [property] : []),
  ])];
  const race = propertyLabels.find((label) => !NON_RACE_PROPERTIES.has(String(label).toLowerCase())) || "";
  const type = String(localized?.cardType || "").trim();
  const attack = optionalNumber(localized?.atk);
  const defense = optionalNumber(localized?.def);
  const level = optionalNumber(localized?.level);
  const rank = optionalNumber(localized?.rank);
  const link = optionalNumber(localized?.linkRating);
  const linkArrows = String(localized?.linkArrows || "").trim();
  return {
    id: String(card.id),
    ...(type ? { type, cardType: type } : {}),
    ...(race ? { race } : {}),
    ...(propertyIds.length ? { monsterPropertyIds: propertyIds } : {}),
    ...(propertyLabels.length ? { monsterProperties: propertyLabels } : {}),
    ...(propertyIds.length ? { propertyIds } : {}),
    ...(property ? { property } : {}),
    ...(properties.length ? { properties } : {}),
    ...(attack !== null ? { attack, atk: attack } : {}),
    ...(defense !== null ? { defense, def: defense } : {}),
    ...(level !== null ? { level } : {}),
    ...(rank !== null ? { rank } : {}),
    ...(link !== null ? { link, linkRating: link } : {}),
    ...(linkArrows ? { linkArrows } : {}),
    ...(localized?.attribute ? { attribute: localized.attribute } : {}),
  };
}

function roundRobinQaIds(entries, limit, initiallySeen = new Set()) {
  const selected = [];
  const seen = new Set(initiallySeen || []);
  const states = (entries || []).map((entry) => ({
    qaIds: entry.qaIds || [],
    cursor: 0,
  }));
  let progressed = true;
  while (progressed && selected.length < limit) {
    progressed = false;
    for (const state of states) {
      while (state.cursor < state.qaIds.length && seen.has(state.qaIds[state.cursor])) {
        state.cursor += 1;
      }
      const id = state.qaIds[state.cursor];
      if (!id) continue;
      state.cursor += 1;
      seen.add(id);
      selected.push(id);
      progressed = true;
      if (selected.length >= limit) break;
    }
  }
  return selected;
}

function optionalNumber(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeQaRecord(qaId, payload, cardNameById, selection) {
  const localized = payload?.qaData?.ja;
  if (!localized || translationIssue(localized.translationStatus)) return null;
  if ([localized.title, localized.question, localized.answer].some(detectTranslationPlaceholder)) return null;
  const cardIds = uniqueNumericIds(payload?.cards);
  const rawQuestion = localized.title || localized.question;
  const rawDetailedQuestion = localized.question || localized.title;
  const rawAnswer = localized.answer;
  const replaceCards = (value) => String(value || "").replace(/<<\s*(\d{1,10})\s*>>/gu, (_match, id) => (
    cardNameById.has(String(id)) ? cardNameById.get(String(id)) : `卡片#${id}`
  ));
  const question = replaceCards(localized.title || localized.question);
  const detailedQuestion = replaceCards(localized.question || localized.title);
  const answer = replaceCards(localized.answer);
  const title = replaceCards(localized.title || localized.question || `Official Q&A ${qaId}`);
  if (!question || !answer) return null;
  const supportingCardIds = selection.supportingCardIdsByQaId?.[String(qaId)] || [];
  return {
    id: `ygoresources-qa-${qaId}`,
    stableId: `ygoresources-qa-${qaId}`,
    sourceId: String(qaId),
    sourceRecordId: String(qaId),
    recordType: "qa",
    status: "confirmed",
    title,
    question,
    rawQuestion,
    rawDetailedQuestion,
    rawAnswer,
    answer,
    conclusion: answer,
    text: [question, detailedQuestion !== question ? detailedQuestion : "", answer].filter(Boolean).join("\n"),
    cards: cardIds.map((id) => cardNameById.get(String(id)) || `卡片#${id}`),
    cardIds,
    questionCardIds: extractQuestionIdentityCardIds(rawQuestion, rawDetailedQuestion),
    source: "Konami Official Card Database via YGOResources",
    sourceUrl: `https://www.db.yugioh-card.com/yugiohdb/faq_search.action?fid=${encodeURIComponent(qaId)}&ope=5&request_locale=ja`,
    mirrorUrl: `${DEFAULT_BASE_URL}/data/qa/${encodeURIComponent(qaId)}`,
    retrievalContext: {
      strategy: selection.strategy,
      candidatePoolSize: selection.candidatePoolSize,
      intersectionCandidatePoolSize: selection.intersectionCandidatePoolSize,
      uniqueExactCardIntersection: selection.uniqueExactCardIntersection
        && String(selection.uniqueExactQaId || "") === String(qaId),
      resolvedCardIds: selection.resolvedCardIds,
      supportingCardIds,
    },
  };
}

function preferredCardLocale(cardData = {}) {
  return cardData.en || cardData.cn || cardData.ja || firstObjectValue(cardData) || {};
}

function firstObjectValue(value) {
  return Object.values(value || {}).find((item) => item && typeof item === "object") || null;
}

function collectQaIds(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (item && typeof item === "object") return [item.id || item.qaId || item.qid];
    return [item];
  });
}

async function fetchJsonCached(fetchImpl, url, { timeoutMs, cacheTtlMs, signal, onRequest }) {
  throwIfAborted(signal);
  let cache = cacheByFetchImpl.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    cacheByFetchImpl.set(fetchImpl, cache);
  }
  const cached = cache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const controller = new AbortController();
  const timeoutError = new Error("live_qa_timeout");
  timeoutError.name = "TimeoutError";
  timeoutError.code = "live_qa_timeout";
  const forwardAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) forwardAbort();
  else signal?.addEventListener?.("abort", forwardAbort, { once: true });
  const timer = setTimeout(
    () => controller.abort(timeoutError),
    positiveInteger(timeoutMs, DEFAULT_TIMEOUT_MS),
  );
  timer.unref?.();
  try {
    onRequest?.(url);
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (!response?.ok) throw new Error(`http_${response?.status || "unknown"}`);
    const value = await response.json();
    cache.set(url, { value, expiresAt: Date.now() + positiveInteger(cacheTtlMs, DEFAULT_CACHE_TTL_MS) });
    return value;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", forwardAbort);
  }
}

function extractInlineCardIds(value) {
  return uniqueNumericIds([...String(value || "").matchAll(/<<\s*(\d{1,10})\s*>>/gu)].map((match) => match[1]));
}

function extractQuestionIdentityCardIds(rawTitle, rawDetailedQuestion) {
  const scenarioText = String(rawDetailedQuestion || "")
    .replace(/『[\s\S]*?』/gu, " ")
    .replace(/“[\s\S]*?”/gu, " ");
  return uniqueNumericIds([
    ...extractInlineCardIds(rawTitle),
    ...extractInlineCardIds(scenarioText),
  ]);
}

async function fetchJsonResilient(fetchImpl, url, options) {
  try {
    return await fetchJsonCached(fetchImpl, url, options);
  } catch {
    throwIfAborted(options?.signal);
    return fetchJsonCached(fetchImpl, url, options);
  }
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const values = Array.from(items || []);
  if (!values.length) return [];
  const results = new Array(values.length);
  let cursor = 0;
  const workerCount = Math.min(values.length, Math.max(1, Number(concurrency) || 1));
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index], index);
    }
  }));
  return results;
}

function dedupeCardsById(cards) {
  const seen = new Set();
  return (cards || []).flatMap((card) => {
    const id = normalizeNumericId(card.id || card.cardId);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{ ...card, id }];
  });
}

function hasExplicitSubtypeMetadata(card = {}) {
  if (String(card.typeLine || "").trim() || String(card.property || "").trim()) return true;
  return Array.isArray(card.properties)
    && card.properties.some((value) => String(value || "").trim());
}

function uniqueNumericIds(values) {
  return [...new Set((values || []).map(normalizeNumericId).filter(Boolean))];
}

function normalizeNumericId(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/u.test(text)) return "";
  return text.replace(/^0+(?=\d)/u, "");
}

function displayCardName(card = {}) {
  return String(card.cnName || card.name || card.jaName || card.enName || `卡片#${card.id}`);
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function errorCode(error) {
  return String(error?.name || error?.code || error?.message || "unknown").replace(/\s+/gu, "_").slice(0, 80);
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  const error = new Error("request_aborted");
  error.name = "AbortError";
  error.code = "request_aborted";
  throw error;
}

function emptyResult(reason) {
  return { records: [], cardMetadata: [], warnings: [reason], debug: { strategy: reason, ids: [] } };
}
