// Pre-release cards in the main answer (2026-12-16).
//
// The official card list (data/cards.json, synchronized from the official database) only has released cards.
// MyCard carries a card before its release, under a temporary number and with its own Chinese translation, and
// the engine (github.com/coldiceh/ocg-ruling-engine) runs it. data/engine-repro/prerelease-cards.json lists
// those cards with their printed data and text; the daily data sync writes it from the live engine's card pool
// (scripts/update-prerelease-cards.mjs).
//
// A card name of the question that stayed unplaced, that no official card has, and that is the name of exactly
// one card of this list is that card. Nothing else is tried: the names are compared the way the rest of the
// pipeline compares card names (normalizeCardKey), there is no partial or similar-name match, and a name the
// official list has is never looked up here.
//
// Inside the pipeline such a mention stays in cardResolution.unresolvedMentions, marked with `prereleaseCard`
// (the card's record from the list): there is no official record to bind it to, so every check that needs
// complete official identities stays as careful as before, and the mention is not sent to candidate
// confirmation or to any similar-name search (the list has already said which card it is). Until the final
// prompt is built its text travels the way a card text the user pasted does
// (cardResolution.userProvidedCardTexts), which is where the steps that plan the search for rules read it.
//
// To the final model and to the reader it is a card of the question like any other (the owner, 2026-12-15: the
// text is the card's official text; no "unofficial" wording and no note at the end of the answer): the final
// prompt lists it among the confirmed cards with its text (presentPrereleaseCards), the answer does not ask
// about its name, and the page shows it with the other cards.
//
// PRERELEASE_CARDS_ENABLED switches all of this on (vercel.json). Off, or without the list, the pipeline behaves
// as it did before.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildAliasIndex, normalizeCardKey } from "./ragCardExtractor.mjs";

export const PRERELEASE_TEXT_SOURCE = "mycard_prerelease";
export const PRERELEASE_EVIDENCE_TYPE = "prerelease_card_text";
const SCHEMA = "ocg-prerelease-cards/v1";
const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "engine-repro");

export function prereleaseCardsEnabled(env = {}) {
  return /^(?:1|true|yes|on)$/iu.test(String(env?.PRERELEASE_CARDS_ENABLED || "").trim());
}

let listCache = null;
/**
 * The list as the data sync wrote it, without the cards the card-number map reaches by now (the official data
 * has those). A missing or unreadable file is an empty list: the pipeline then behaves as it did before.
 */
export function loadPrereleaseCards() {
  if (listCache) return listCache;
  let cards = [];
  try {
    const file = JSON.parse(readFileSync(join(DATA_DIR, "prerelease-cards.json"), "utf8"));
    if (file?.schema === SCHEMA && Array.isArray(file.cards)) cards = file.cards;
    const official = new Set(Object.values(JSON.parse(readFileSync(join(DATA_DIR, "cid-passcode-map.json"), "utf8")).map || {}));
    cards = cards.filter((card) => !official.has(card?.code));
  } catch {
    cards = [];
  }
  listCache = Object.freeze(cards.filter((card) => Number.isSafeInteger(card?.code)
    && typeof card.name === "string" && card.name.trim() && typeof card.text === "string" && card.text.trim()));
  return listCache;
}

const indexCache = new WeakMap();
/** name (as normalizeCardKey compares names) -> the cards of the list with that name */
function prereleaseIndex(cards) {
  let index = indexCache.get(cards);
  if (index) return index;
  index = new Map();
  for (const card of cards) {
    const key = normalizeCardKey(card.name);
    if (!key) continue;
    index.set(key, [...(index.get(key) || []), card]);
  }
  indexCache.set(cards, index);
  return index;
}

/** The one card of the list with this name; null when there is none or more than one. */
export function findPrereleaseCard(name, cards) {
  if (!Array.isArray(cards) || !cards.length) return null;
  const hits = prereleaseIndex(cards).get(normalizeCardKey(name)) || [];
  return hits.length === 1 ? hits[0] : null;
}

const points = (value) => (value === "?" || Number.isFinite(value) ? String(value) : "");

/** 效果怪兽 / 速攻魔法 / 通常陷阱 ... from the list's type labels */
export function prereleaseCardKind(card) {
  const types = Array.isArray(card?.types) ? card.types : [];
  for (const base of ["怪兽", "魔法", "陷阱"]) {
    if (!types.includes(base)) continue;
    const rest = types.filter((label) => label !== base);
    return rest.length ? `${rest.join("/")}${base}` : base === "怪兽" ? base : `通常${base}`;
  }
  return types.join("/");
}

/**
 * The text given to the final model for one card: a first line with the printed data the official card records
 * carry as separate fields (kind, attribute, type, level, ATK/DEF), then the card's text.
 */
export function prereleaseCardText(card) {
  const facts = [prereleaseCardKind(card)];
  if ((card.types || []).includes("怪兽")) {
    if (card.attribute) facts.push(`${card.attribute}属性`);
    if (card.race) facts.push(`${card.race}族`);
    if (Number.isFinite(card.link)) {
      facts.push(`连接${card.link}${Array.isArray(card.markers) && card.markers.length ? `（连接标记：${card.markers.join("、")}）` : ""}`);
    } else if (Number.isFinite(card.rank)) facts.push(`阶级${card.rank}`);
    else if (Number.isFinite(card.level)) facts.push(`等级${card.level}`);
    if (Number.isFinite(card.scale)) facts.push(`灵摆刻度${card.scale}`);
    if (points(card.atk)) facts.push(`攻击力${points(card.atk)}`);
    if (points(card.def)) facts.push(`守备力${points(card.def)}`);
  }
  return `卡片资料：${facts.filter(Boolean).join("，")}\n${String(card.text).trim()}`;
}

/**
 * Mark the unplaced mentions that are pre-release cards and add their texts.
 *
 * @param cardResolution   the card resolution before candidate confirmation and retrieval
 * @param prereleaseCards  the list (loadPrereleaseCards), or a test's own
 * @param catalogCards     the official card list this answer uses (data.cards)
 * Returns the same object when nothing is marked.
 */
export function applyPrereleaseCards(cardResolution, { prereleaseCards, catalogCards } = {}) {
  const unresolved = cardResolution?.unresolvedMentions;
  if (!Array.isArray(unresolved) || !unresolved.length || !Array.isArray(prereleaseCards) || !prereleaseCards.length) return cardResolution;
  const texts = [...(cardResolution.userProvidedCardTexts || [])];
  const keysOf = (items) => new Set(items.map((item) => normalizeCardKey(item?.name)).filter(Boolean));
  const userText = keysOf(texts.filter((item) => item?.source !== PRERELEASE_TEXT_SOURCE));
  const listText = keysOf(texts.filter((item) => item?.source === PRERELEASE_TEXT_SOURCE));
  // the names the official card list has, as the extraction itself looks them up (built once per card list)
  let official = null;
  let marked = false;
  const unresolvedMentions = unresolved.map((mention) => {
    // a group or a described card is not a card name; a mention that is already marked keeps its mark
    if (!mention || mention.prereleaseCard || mention.groupMentionProposal === true || mention.describedCard) return mention;
    const key = normalizeCardKey(mention.input);
    // the user's own text for that name is what they asked about
    if (!key || userText.has(key)) return mention;
    const card = findPrereleaseCard(mention.input, prereleaseCards);
    if (!card) return mention;
    official ||= buildAliasIndex(catalogCards || []);
    if ((official.get(key) || []).length) return mention;
    marked = true;
    // (the text is already there when the same name was marked on an earlier pass)
    if (!listText.has(key)) {
      listText.add(key);
      texts.push({ name: card.name, text: prereleaseCardText(card), source: PRERELEASE_TEXT_SOURCE, official: false, code: card.code });
    }
    return { ...mention, reason: "prerelease_card_not_in_official_data", source: "prerelease_card_list", prereleaseCard: { ...card } };
  });
  return marked ? { ...cardResolution, unresolvedMentions, userProvidedCardTexts: texts } : cardResolution;
}

/** A mention marked as a pre-release card, with the card's record (name and text) on it. */
export function isPrereleaseMention(mention) {
  const card = mention?.prereleaseCard;
  return Boolean(card) && typeof card.name === "string" && Boolean(card.name.trim())
    && typeof card.text === "string" && Boolean(card.text.trim());
}

// The marked mentions of a resolution, one per card: [{ mention, card }]
function markedCards(cardResolution = {}) {
  const seen = new Set();
  const out = [];
  for (const mention of cardResolution.unresolvedMentions || []) {
    if (!isPrereleaseMention(mention)) continue;
    const key = normalizeCardKey(mention.prereleaseCard.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ mention, card: mention.prereleaseCard });
  }
  return out;
}

// The card as the final prompt lists a confirmed card (ragRulingPrompt.mjs summarizeCards reads these fields).
function confirmedCardRecord({ mention, card }) {
  const types = Array.isArray(card.types) ? card.types : [];
  const markers = Array.isArray(card.markers) && card.markers.length ? `（连接标记：${card.markers.join("、")}）` : "";
  return {
    id: "", name: card.name, cnName: card.name, aliases: [card.name], input: String(mention.input || card.name),
    cardType: types.includes("怪兽") ? "monster" : types.includes("魔法") ? "spell" : types.includes("陷阱") ? "trap" : "",
    typeLine: `${prereleaseCardKind(card)}${markers}`,
    resolutionSource: "query",
    attribute: card.attribute ?? "", race: card.race ?? "",
    atk: card.atk ?? null, def: card.def ?? null,
    level: card.level ?? null, rank: card.rank ?? null, link: card.link ?? null,
    ...(Number.isFinite(card.scale) ? { pendulumScale: card.scale } : {}),
    effectText: String(card.text).trim(),
  };
}

/**
 * What the final prompt is built from: every marked mention becomes a confirmed card with its text, and is no
 * longer among the unplaced names; the copy of its text among the supplied card texts is left out.
 * Returns the same objects when no mention is marked.
 */
export function presentPrereleaseCards(cardResolution = {}, evidence = {}) {
  const marked = markedCards(cardResolution);
  if (!marked.length) return { cardResolution, evidence };
  const supplied = Array.isArray(evidence?.userProvidedCardTexts) ? evidence.userProvidedCardTexts : null;
  return {
    cardResolution: { ...cardResolution,
      resolvedCards: [...(cardResolution.resolvedCards || []), ...marked.map(confirmedCardRecord)],
      unresolvedMentions: (cardResolution.unresolvedMentions || []).filter((mention) => !isPrereleaseMention(mention)) },
    evidence: supplied ? { ...evidence, userProvidedCardTexts: supplied.filter((item) => item?.type !== PRERELEASE_EVIDENCE_TYPE) } : evidence,
  };
}

/** The cards as the page's card list shows them, after the cards of the official list. */
export function prereleaseDisplayCards(cardResolution = {}) {
  return markedCards(cardResolution).map(({ card }) => ({
    id: "", cardId: "", name: card.name, cnName: card.name, jaName: "", enName: "",
    cardType: "先行卡", effectText: prereleaseCardText(card),
    source: PRERELEASE_TEXT_SOURCE, sourceLabel: "萌卡先行卡", aliases: [card.name],
  }));
}
