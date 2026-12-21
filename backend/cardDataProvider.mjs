import { hasSingleEditDistance, normalizeCardKey } from "./ragCardExtractor.mjs";
import { hasNumberedCardIdentityConflict } from "./numberedCardIdentity.mjs";

const EMPTY_CARDS = Object.freeze([]);
const EMPTY_RECORDS = Object.freeze([]);
const cardCatalogCache = new WeakMap();
const providerCache = new WeakMap();

export function createLocalCardDataProvider(options = {}) {
  const cards = Array.isArray(options.cards) ? options.cards : EMPTY_CARDS;
  const records = Array.isArray(options.records) ? options.records : EMPTY_RECORDS;
  const qaRecords = Array.isArray(options.qaRecords) ? options.qaRecords : EMPTY_RECORDS;
  const cached = getCachedProvider(cards, records, qaRecords);
  if (cached) return cached;

  const { cardById, searchEntries } = getCardCatalog(cards);
  const allRecords = [...records, ...qaRecords];

  const provider = {
    searchCardByName(name, limit = 5) {
      return fuzzyFindCards(searchEntries, name, limit);
    },
    // This only proposes names. The identity selector may decline all of them.
    searchCardNameCandidates(name, limit = 4) {
      return fuzzyFindCards(searchEntries, name, limit, { candidatesOnly: true });
    },
    getCardProfile(cardId) {
      return cardById.get(normalizeCardIdentityId(cardId)) || null;
    },
    getCardText(cardId) {
      const card = cardById.get(normalizeCardIdentityId(cardId));
      return card?.effectText || "";
    },
    getCardImage(cardId) {
      return buildCardImageCandidates(cardId);
    },
    getCardFaq(cardId, limit = 8) {
      const wantedId = normalizeCardIdentityId(cardId);
      if (!wantedId) return [];
      return allRecords
        .filter((record) => (record.cardIds || []).some((id) => normalizeCardIdentityId(id) === wantedId))
        .slice(0, limit);
    },
  };
  setCachedProvider(cards, records, qaRecords, provider);
  return provider;
}

export function buildCardImageCandidates(cardId) {
  const rawId = normalizeCardIdentityId(cardId);
  if (!/^\d+$/u.test(rawId)) return [];
  const normalizedId = rawId.padStart(8, "0");
  const compactId = normalizedId.replace(/^0+/u, "") || normalizedId;
  return [
    `https://cdn.233.momobako.com/ygopro/pics/${compactId}.jpg!half`,
    `https://cdn.233.momobako.com/ygopro/pics/${compactId}.jpg!thumb`,
    `https://cdn.233.momobako.com/ygopro/pics/${compactId}.jpg`,
    `https://cdn.233.momobako.com/ygoimg/ygopro/${compactId}.jpg`,
    `https://cdn.233.momobako.com/ygoimg/ygopro/${compactId}.webp!half`,
    `https://images.ygoprodeck.com/images/cards/${compactId}.jpg`,
    `https://images.ygoprodeck.com/images/cards_cropped/${compactId}.jpg`,
    `https://images.ygoprodeck.com/images/cards_small/${compactId}.jpg`,
  ];
}

function fuzzyFindCards(searchEntries, name, limit, { candidatesOnly = false } = {}) {
  const queryKey = normalizeCardKey(name);
  if (!queryKey) return [];
  const scored = searchEntries
    .map(({ card, aliases }) => {
      const compatibleAliases = candidatesOnly ? aliases
        : aliases.filter(({ alias }) => !hasNumberedCardIdentityConflict(name, alias));
      const best = compatibleAliases
        .map(({ alias, key }) => ({ alias, key, score: scoreAlias(key, queryKey) }))
        .filter(match => !candidatesOnly || match.score > 0)
        .sort((left, right) => right.score - left.score || String(left.alias).localeCompare(String(right.alias), "zh-Hans-CN"))[0];
      if (candidatesOnly && !best) return null;
      const singleEdit = !candidatesOnly && compatibleAliases.find(({ key }) => hasSingleEditDistance(key, queryKey));
      return {
        ...card,
        matchedAlias: best?.alias || compatibleAliases[0]?.alias || card.name,
        confidence: best?.score || 0,
        exactMatch: compatibleAliases.some(({ key }) => key === queryKey),
        singleEditAlias: singleEdit?.alias || "",
      };
    }).filter(Boolean);

  if (!candidatesOnly && !scored.some((card) => card.exactMatch)) {
    const singleEditCards = scored.filter((card) => card.singleEditAlias);
    if (singleEditCards.length === 1) {
      singleEditCards[0].confidence = Math.max(singleEditCards[0].confidence, 0.94);
      singleEditCards[0].matchedAlias = singleEditCards[0].singleEditAlias;
    } else if (singleEditCards.length > 1) {
      for (const card of scored) card.confidence = Math.min(card.confidence, 0.7);
    }
  }

  const ranked = scored
    .filter((card) => candidatesOnly || card.confidence >= 0.42)
    .sort((left, right) => right.confidence - left.confidence || String(left.name).localeCompare(String(right.name), "zh-Hans-CN"))
    .slice(0, limit)
    .map(({ exactMatch, singleEditAlias, ...card }) => card);
  if (candidatesOnly && limit > 0) supplementHanNameCandidate(ranked, searchEntries, queryKey, limit);
  return ranked;
}

// A swap or a missing middle character can destroy every bigram in a short
// name. Offer one more record without displacing a full list with a literal hit.
function supplementHanNameCandidate(ranked, entries, queryKey, limit) {
  if (ranked.length >= limit && ranked.some(card =>
    card.aliases.some(alias => normalizeCardKey(alias).includes(queryKey)))) return;
  const query = queryKey.replace(/[^\p{L}\p{N}]/gu, "");
  if (!/^\p{Script=Han}{2,}$/u.test(query)) return;

  let best;
  for (const { card, aliases } of entries) {
    for (const { alias, characterKey } of aliases) {
      if (!characterKey) continue;
      // Multiset Dice: consume each occurrence once. Use in-order containment
      // and then the stable catalog ID only to break ties.
      let remaining = characterKey, common = 0, cursor = 0;
      for (const ch of query) {
        if (remaining.includes(ch)) {
          common++;
          remaining = remaining.replace(ch, "");
        }
        if (cursor >= 0) {
          const at = characterKey.indexOf(ch, cursor);
          cursor = at < 0 ? -1 : at + ch.length;
        }
      }
      if (common < 2) continue;
      const score = 2 * common / (query.length + characterKey.length);
      const ordered = cursor >= 0;
      if (!best || score > best.score || (score === best.score && (
        ordered !== best.ordered ? ordered : Number(card.id) < Number(best.card.id)
      ))) best = { card, alias, score, ordered };
    }
  }
  if (!best || ranked.some(card => card.id === best.card.id)) return;
  if (ranked.length >= limit) ranked.pop();
  ranked.push({ ...best.card, matchedAlias: best.alias, confidence: best.score });
}

function scoreAlias(aliasKey, queryKey) {
  if (!aliasKey || !queryKey) return 0;
  if (aliasKey === queryKey) return 1;
  if (aliasKey.includes(queryKey)) return queryKey.length >= 4 ? 0.9 : 0.66;
  if (queryKey.includes(aliasKey)) return aliasKey.length >= 5 ? 0.82 : 0.5;
  const grams = tokenOverlap(aliasKey, queryKey);
  const dice = diceCoefficient(aliasKey, queryKey);
  return Math.max(grams, dice);
}

function tokenOverlap(aliasKey, queryKey) {
  const queryTerms = makeBigrams(queryKey);
  if (!queryTerms.length) return 0;
  const aliasTerms = new Set(makeBigrams(aliasKey));
  const hits = queryTerms.filter((term) => aliasTerms.has(term)).length;
  return hits / queryTerms.length;
}

function diceCoefficient(left, right) {
  const leftBigrams = makeBigrams(left);
  const rightBigrams = makeBigrams(right);
  if (!leftBigrams.length || !rightBigrams.length) return 0;
  const counts = new Map();
  for (const gram of leftBigrams) counts.set(gram, (counts.get(gram) || 0) + 1);
  let intersection = 0;
  for (const gram of rightBigrams) {
    const count = counts.get(gram) || 0;
    if (!count) continue;
    counts.set(gram, count - 1);
    intersection += 1;
  }
  return (2 * intersection) / (leftBigrams.length + rightBigrams.length);
}

function makeBigrams(value) {
  const text = String(value || "");
  if (text.length < 2) return text ? [text] : [];
  const grams = [];
  for (let index = 0; index < text.length - 1; index += 1) grams.push(text.slice(index, index + 2));
  return grams;
}

function normalizeProviderCard(card = {}) {
  const id = String(card.id || card.cardId || card.passcode || "");
  const passcode = String(card.passcode || card.password || "");
  return {
    ...card,
    id,
    cardId: String(card.cardId || card.id || card.passcode || ""),
    passcode,
    name: card.name || card.cnName || card.jaName || card.enName || "",
    aliases: [
      card.name,
      card.cnName,
      card.jaName,
      card.enName,
      ...(Array.isArray(card.aliases) ? card.aliases : []),
    ].filter(Boolean),
    imageCandidates: buildCardImageCandidates(passcode),
  };
}

function getCardCatalog(cards) {
  const cached = cardCatalogCache.get(cards);
  if (cached) return cached;
  const normalizedCards = cards.map(normalizeProviderCard).filter((card) => card.name);
  const cardById = new Map(normalizedCards.map((card) => [normalizeCardIdentityId(card.id || card.cardId), card]).filter(([id]) => id));
  const searchEntries = normalizedCards.map((card) => ({
    card,
    aliases: dedupeAliases([card.name, card.cnName, card.jaName, card.enName, ...(card.aliases || [])]),
  }));
  const catalog = { cardById, searchEntries };
  cardCatalogCache.set(cards, catalog);
  return catalog;
}

function dedupeAliases(aliases) {
  const result = [];
  const seen = new Set();
  for (const alias of aliases.filter(Boolean)) {
    const key = normalizeCardKey(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const characterKey = /\p{N}/u.test(key) ? "" : key.replace(/[^\p{L}]/gu, "");
    result.push({ alias, key, characterKey });
  }
  return result;
}

function getCachedProvider(cards, records, qaRecords) {
  return providerCache.get(cards)?.get(records)?.get(qaRecords) || null;
}

function setCachedProvider(cards, records, qaRecords, provider) {
  let recordsCache = providerCache.get(cards);
  if (!recordsCache) {
    recordsCache = new WeakMap();
    providerCache.set(cards, recordsCache);
  }
  let qaCache = recordsCache.get(records);
  if (!qaCache) {
    qaCache = new WeakMap();
    recordsCache.set(records, qaCache);
  }
  qaCache.set(qaRecords, provider);
}

function normalizeCardIdentityId(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return /^\d+$/u.test(text) ? text.replace(/^0+(?=\d)/u, "") : text;
}
