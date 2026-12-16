// The pre-release cards the ruling assistant's main answer can recognise by name
// (data/engine-repro/prerelease-cards.json, read by backend/prereleaseCards.mjs).
//
// The official data (data/cards.json, synchronized from the official database) only has released cards.
// MyCard carries cards before their release, under temporary numbers and with its own Chinese translation,
// and the engine (github.com/coldiceh/ocg-ruling-engine) runs them. This list is taken from the same card
// pool the live engine runs, so that a question naming such a card gets the card's text (marked as
// unofficial) instead of "card not found".
//
// A card of the list: a card of the pool under one of MyCard's temporary numbers (PRERELEASE_MIN_CODE and
// above) that is not another card's alternative artwork, not a token, and that no CID of
// data/engine-repro/cid-passcode-map.json maps to (a card the official data already has is answered from
// the official data).
import { PRERELEASE_MIN_CODE, checkedAgainstText } from "./cid-passcode-map.mjs";

export const PRERELEASE_CARDS_SCHEMA = "ocg-prerelease-cards/v1";
const ARTWORK_OFFSET = 20;   // ygopro-core CARD_ARTWORK_VERSIONS_OFFSET, as in cid-passcode-map.mjs

// The labels the engine service gives the same bits (ocg-ruling-engine ocgrepro/service.py), so that the main
// answer and the engine section describe a card with the same words.
const TYPE_BITS = [[0x1, "怪兽"], [0x2, "魔法"], [0x4, "陷阱"], [0x10, "通常"], [0x20, "效果"], [0x40, "融合"],
  [0x80, "仪式"], [0x200, "灵魂"], [0x400, "同盟"], [0x800, "二重"], [0x1000, "调整"], [0x2000, "同调"],
  [0x4000, "衍生物"], [0x10000, "速攻"], [0x20000, "永续"], [0x40000, "装备"], [0x80000, "场地"],
  [0x100000, "反击"], [0x200000, "反转"], [0x400000, "卡通"], [0x800000, "超量"], [0x1000000, "灵摆"],
  [0x2000000, "特殊召唤"], [0x4000000, "连接"]];
const ATTRIBUTE = new Map([[0x1, "地"], [0x2, "水"], [0x4, "炎"], [0x8, "风"], [0x10, "光"], [0x20, "暗"], [0x40, "神"]]);
const RACE = new Map([[0x1, "战士"], [0x2, "魔法师"], [0x4, "天使"], [0x8, "恶魔"], [0x10, "不死"], [0x20, "机械"],
  [0x40, "水"], [0x80, "炎"], [0x100, "岩石"], [0x200, "鸟兽"], [0x400, "植物"], [0x800, "昆虫"], [0x1000, "雷"],
  [0x2000, "龙"], [0x4000, "兽"], [0x8000, "兽战士"], [0x10000, "恐龙"], [0x20000, "鱼"], [0x40000, "海龙"],
  [0x80000, "爬虫类"], [0x100000, "念动力"], [0x200000, "幻神兽"], [0x400000, "创造神"], [0x800000, "幻龙"],
  [0x1000000, "电子界"], [0x2000000, "幻想魔"]]);
// a Link Monster's markers are the bits of its DEF field (ygopro-core LINK_MARKER_*)
const LINK_MARKERS = [[0x40, "左上"], [0x80, "上"], [0x100, "右上"], [0x8, "左"], [0x20, "右"], [0x1, "左下"], [0x2, "下"], [0x4, "右下"]];
const TYPE_MONSTER = 0x1, TYPE_TOKEN = 0x4000, TYPE_XYZ = 0x800000, TYPE_PENDULUM = 0x1000000, TYPE_LINK = 0x4000000;

const hex = (value) => `0x${(value >>> 0).toString(16)}`;
// ATK and DEF "?" are stored as -2
const points = (value) => (value === -2 ? "?" : value);

/** One card of the list, from its row of the pool: { code, name, types, ...printed data, text }. */
export function prereleaseCard(code, card) {
  const data = card.data;
  const out = { code, name: card.name, types: TYPE_BITS.filter(([bit]) => data.type & bit).map(([, label]) => label) };
  if (data.type & TYPE_MONSTER) {
    out.attribute = ATTRIBUTE.get(data.attribute) ?? hex(data.attribute);
    out.race = RACE.get(data.race) ?? hex(data.race);
    if (data.type & TYPE_LINK) {
      out.link = data.level & 0xff;
      out.markers = LINK_MARKERS.filter(([bit]) => data.def & bit).map(([, label]) => label);
      out.atk = points(data.atk);
    } else {
      out[data.type & TYPE_XYZ ? "rank" : "level"] = data.level & 0xff;
      if (data.type & TYPE_PENDULUM) out.scale = (data.level >>> 24) & 0xff;
      out.atk = points(data.atk);
      out.def = points(data.def);
    }
  }
  out.text = String(card.text ?? "").replace(/\r\n?/gu, "\n").replace(/[ \t]+$/gmu, "").trim();
  return out;
}

/**
 * @param engineCards  Map code -> { name, alias, data, text } of the engine's pool (readEnginePool with withText)
 * @param map          the CID -> passcode map ({ "<cid>": code }) the official cards are found through
 * @returns { cards, mappedCodes }: the list, by card number; and the pre-release numbers the map already reaches
 */
export function buildPrereleaseCards({ engineCards, map }) {
  const mapped = new Set(Object.values(map || {}).map(Number));
  const cards = [];
  for (const [code, card] of engineCards) {
    if (code < PRERELEASE_MIN_CODE || mapped.has(code)) continue;
    const alternative = card.alias && card.alias < code + ARTWORK_OFFSET && code < card.alias + ARTWORK_OFFSET;
    if (alternative || card.data.type & TYPE_TOKEN) continue;
    if (typeof card.name !== "string" || !card.name.trim() || typeof card.text !== "string" || !card.text.trim()) continue;
    cards.push(prereleaseCard(code, card));
  }
  cards.sort((a, b) => a.code - b.code);
  return { cards, mappedCodes: mappedPrereleaseCodes(map) };
}

/** The pre-release numbers a CID -> passcode map reaches (cards the official data already has), sorted. */
export function mappedPrereleaseCodes(map) {
  return [...new Set(Object.values(map || {}).map(Number).filter((code) => Number.isSafeInteger(code) && code >= PRERELEASE_MIN_CODE))]
    .sort((a, b) => a - b);
}

/**
 * The whole file. `versions`: the engine pool's commits (GET /health).
 * checked_against names the pool the list was made from, the way the card-number map names it; mapped_codes are
 * the pre-release numbers the map reached then. Both unchanged: the list is still right and is not rebuilt.
 */
export function prereleaseCardsFile({ engineCards, map, versions }) {
  const built = buildPrereleaseCards({ engineCards, map });
  return { schema: PRERELEASE_CARDS_SCHEMA, checked_against: checkedAgainstText(versions),
    mapped_codes: built.mappedCodes, cards: built.cards };
}

/** The file when the engine carries no pre-release cards at all (its build profile has no pre-release layer). */
export function emptyPrereleaseCardsFile({ map, versions }) {
  return { schema: PRERELEASE_CARDS_SCHEMA, checked_against: checkedAgainstText(versions),
    mapped_codes: mappedPrereleaseCodes(map), cards: [] };
}

// One card per line, so that a day's change reads as the cards that were added, changed or removed.
export function serializePrereleaseCards(file) {
  const { cards, ...head } = file;
  const lines = Object.entries(head).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
  return `{\n${lines.join("\n")}\n "cards": [${cards.length ? `\n${cards.map((card) => `  ${JSON.stringify(card)}`).join(",\n")}\n ` : ""}]\n}\n`;
}

export function validPrereleaseCardsFile(file) {
  return file?.schema === PRERELEASE_CARDS_SCHEMA && typeof file.checked_against === "string"
    && Array.isArray(file.mapped_codes) && Array.isArray(file.cards);
}
