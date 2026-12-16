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
// Such a mention stays in cardResolution.unresolvedMentions, marked with `prereleaseCard`: there is no official
// record to bind it to, so every check that needs complete official identities stays as careful as before. Its
// text travels the way a card text the user pasted does (cardResolution.userProvidedCardTexts), with its own
// source, so that the final model and the page say whose text it is: MyCard's unofficial translation, not the
// official text and not something the user wrote. A marked mention is not sent to candidate confirmation or to
// any similar-name search: the list has already said which card it is.
//
// PRERELEASE_CARDS_ENABLED switches this on (vercel.json). Off, or without the list, the pipeline behaves as it
// did before.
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
    return { ...mention, reason: "prerelease_card_not_in_official_data", source: "prerelease_card_list",
      prereleaseCard: { code: card.code, name: card.name } };
  });
  return marked ? { ...cardResolution, unresolvedMentions, userProvidedCardTexts: texts } : cardResolution;
}

export const isPrereleaseMention = (mention) => Boolean(mention?.prereleaseCard);

/**
 * The marked mentions whose text was among the evidence given to the final model: [{ input, name }].
 * `suppliedEvidence`: the evidence items of the final prompt (id, type); a card's text has the id the retriever
 * gives a supplied card text (ragEvidenceRetriever.mjs userProvidedTextEvidence).
 */
export function prereleaseCardsInAnswer(cardResolution = {}, suppliedEvidence = []) {
  const supplied = new Set((Array.isArray(suppliedEvidence) ? suppliedEvidence : [])
    .filter((item) => item?.type === PRERELEASE_EVIDENCE_TYPE).map((item) => String(item.id || "")));
  const seen = new Set();
  const out = [];
  for (const mention of cardResolution.unresolvedMentions || []) {
    const name = String(mention?.prereleaseCard?.name || "").trim();
    const key = normalizeCardKey(name);
    if (!key || seen.has(key) || !supplied.has(`user-card-text-${key}`)) continue;
    seen.add(key);
    out.push({ input: String(mention.input || name).trim(), name });
  }
  return out;
}

/** One sentence for the end of the answer: which cards were answered from MyCard's pre-release text. */
export function prereleaseCardNotice(cards, answerLocale = "zh-CN") {
  if (!cards.length) return "";
  if (answerLocale === "en") {
    return `Pre-release card${cards.length > 1 ? "s" : ""}: ${cards.map((card) => `"${card.name}"`).join(", ")} `
      + `${cards.length > 1 ? "are" : "is"} not in the official database yet. This answer uses MyCard's Chinese text for `
      + `${cards.length > 1 ? "them" : "it"}, which is not official text and may differ from the released card.`;
  }
  if (answerLocale === "ja") {
    return `先行カード：${cards.map((card) => `「${card.name}」`).join("、")}は公式データベースにまだありません。`
      + "今回は MyCard の中国語テキストに基づいて回答しています。公式テキストではなく、発売後のカードと異なる場合があります。";
  }
  return `先行卡：${cards.map((card) => `「${card.name}」`).join("、")}还没有发售，官方数据库里没有这${cards.length > 1 ? "些" : "张"}卡。`
    + "本次按萌卡的中文卡文分析，不是官方文本，正式发售后可能有出入。";
}
