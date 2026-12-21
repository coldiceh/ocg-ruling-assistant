// Pre-release cards in the main answer (backend/prereleaseCards.mjs): a card MyCard carries before its release is
// recognised by its exact name, reaches the final model as a confirmed card with its text like any other card,
// and its name is not sent to candidate confirmation or to any similar-name search. No model or network is used.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearBaigeSearchCache } from "../backend/baigeCardProvider.mjs";
import {
  PRERELEASE_EVIDENCE_TYPE, PRERELEASE_TEXT_SOURCE, applyPrereleaseCards, findPrereleaseCard, isPrereleaseMention,
  loadPrereleaseCards, prereleaseCardKind, prereleaseCardText, prereleaseCardsEnabled, prereleaseDisplayCards,
  presentPrereleaseCards,
} from "../backend/prereleaseCards.mjs";
import { buildRagRulingPromptBundle } from "../backend/ragRulingPrompt.mjs";
import { answerRagRulingQuestion, finalizePreparedRagRulingQuestion, startCardNameExtraction } from "../backend/ragRulingPipeline.mjs";

// A small list: invented cards, in the shape scripts/lib/prerelease-cards.mjs writes.
const ALPHA = { code: 100000001, name: "未发售·甲 龙", types: ["怪兽", "效果"], attribute: "地", race: "幻想魔", level: 8, atk: 0, def: 3000,
  text: "这个卡名的①的效果1回合只能使用1次。\n①：这张卡在手卡存在的场合才能发动。这张卡特殊召唤。" };
const ZERO = { code: 100000002, name: "正式卡·零", types: ["怪兽", "效果", "调整"], attribute: "暗", race: "恶魔", level: 2, atk: "?", def: 0,
  text: "①：自己手卡是0张的场合才能发动。" };
const LINK = { code: 100000003, name: "未发售连接", types: ["怪兽", "效果", "连接"], attribute: "光", race: "魔法师", link: 3,
  markers: ["左下", "下", "右下"], atk: 2500, text: "魔法师族怪兽2只以上" };
const QUICK = { code: 100000004, name: "未发售速攻", types: ["魔法", "速攻"], text: "①：自己抽2张。" };
const TRAP = { code: 100000005, name: "未发售陷阱", types: ["陷阱"], text: "①：对方场上1只怪兽破坏。" };
const TWIN_A = { code: 100000006, name: "同名先行卡", types: ["魔法"], text: "甲" };
const TWIN_B = { code: 100000007, name: "同名先行卡", types: ["陷阱"], text: "乙" };
const SHADOWED = { code: 100000008, name: "正式卡的别名", types: ["魔法"], text: "不该被用到" };
const LIST = [ALPHA, ZERO, LINK, QUICK, TRAP, TWIN_A, TWIN_B, SHADOWED];

// The official card list of these tests: one card whose name is the beginning of a pre-release card's name, and
// one whose alias is exactly a pre-release card's name.
const OFFICIAL = { id: "980001", cid: 980001, name: "正式卡", cnName: "正式卡", enName: "Official Card", cardType: "monster",
  effectText: "①：自己的怪兽向守备表示怪兽攻击的场合，给予对方贯通伤害。", aliases: ["正式卡"] };
const ALIASED = { id: "980002", cid: 980002, name: "另一张正式卡", cnName: "另一张正式卡", enName: "Another Official Card",
  cardType: "spell", effectText: "①：抽1张。", aliases: ["另一张正式卡", "正式卡的别名"] };
const CATALOG = [OFFICIAL, ALIASED];

test("a name is one card of the list only when it is exactly that card's name", () => {
  assert.equal(findPrereleaseCard("未发售·甲 龙", LIST), ALPHA);
  // written without the separator or the space, or with other punctuation: the same name
  assert.equal(findPrereleaseCard("未发售甲龙", LIST), ALPHA);
  assert.equal(findPrereleaseCard("「未发售・甲　龙」", LIST), ALPHA);
  // a part of a name, a longer name, two cards of the same name, an empty list
  for (const name of ["未发售", "未发售·甲 龙 改", "同名先行卡", "", null]) assert.equal(findPrereleaseCard(name, LIST), null, String(name));
  assert.equal(findPrereleaseCard("未发售·甲 龙", []), null);
  assert.equal(findPrereleaseCard("未发售·甲 龙", null), null);
});

test("the card text for the search-planning steps and the page starts with the card's printed data", () => {
  assert.equal(prereleaseCardText(ALPHA), `卡片资料：效果怪兽，地属性，幻想魔族，等级8，攻击力0，守备力3000\n${ALPHA.text}`);
  assert.equal(prereleaseCardText(ZERO).split("\n")[0], "卡片资料：效果/调整怪兽，暗属性，恶魔族，等级2，攻击力?，守备力0");
  assert.equal(prereleaseCardText(LINK).split("\n")[0], "卡片资料：效果/连接怪兽，光属性，魔法师族，连接3（连接标记：左下、下、右下），攻击力2500");
  assert.equal(prereleaseCardText({ ...ALPHA, types: ["怪兽", "效果", "超量"], level: undefined, rank: 4 }).split("\n")[0],
    "卡片资料：效果/超量怪兽，地属性，幻想魔族，阶级4，攻击力0，守备力3000");
  assert.equal(prereleaseCardText({ ...ALPHA, types: ["怪兽", "效果", "灵摆"], scale: 9 }).split("\n")[0],
    "卡片资料：效果/灵摆怪兽，地属性，幻想魔族，等级8，灵摆刻度9，攻击力0，守备力3000");
  assert.deepEqual([QUICK, TRAP, { types: ["魔法"] }, { types: ["陷阱", "反击"] }, { types: ["怪兽", "通常"] }].map(prereleaseCardKind),
    ["速攻魔法", "通常陷阱", "通常魔法", "反击陷阱", "通常怪兽"]);
  assert.equal(prereleaseCardText(QUICK), "卡片资料：速攻魔法\n①：自己抽2张。");
});

const mention = (input, extra = {}) => ({ input, reason: "model_candidate_not_found", source: "model_card_name_extractor",
  searchTexts: [], canonicalNames: [input], ...extra });

test("marking: an unplaced name that is a pre-release card and no official card", () => {
  const resolution = { resolvedCards: [], ambiguousMentions: [{ input: "未发售连接", reason: "several" }], userProvidedCardTexts: [],
    unresolvedMentions: [mention("未发售甲龙"), mention("查不到的名字"), mention("同名先行卡"), mention("正式卡的别名"),
      mention("未发售速攻", { groupMentionProposal: true }), mention("未发售陷阱", { describedCard: { cardKind: "trap" } })] };
  const marked = applyPrereleaseCards(resolution, { prereleaseCards: LIST, catalogCards: CATALOG });
  // the mark is the card's record from the list
  assert.deepEqual(marked.unresolvedMentions[0], { ...mention("未发售甲龙"), reason: "prerelease_card_not_in_official_data",
    source: "prerelease_card_list", prereleaseCard: ALPHA });
  assert.notEqual(marked.unresolvedMentions[0].prereleaseCard, ALPHA, "a copy");
  // not on the list; two cards of that name; a name an official card has; a group; a described card: untouched
  assert.deepEqual(marked.unresolvedMentions.slice(1), resolution.unresolvedMentions.slice(1));
  // a name the main answer found several official cards for is not looked up
  assert.deepEqual(marked.ambiguousMentions, resolution.ambiguousMentions);
  assert.deepEqual(marked.userProvidedCardTexts, [{ name: ALPHA.name, text: prereleaseCardText(ALPHA), source: PRERELEASE_TEXT_SOURCE,
    official: false, code: ALPHA.code }]);
  // a second pass (a frozen resolution's own mentions) marks again without a second text
  const again = applyPrereleaseCards({ ...marked, unresolvedMentions: [mention("未发售·甲 龙")] }, { prereleaseCards: LIST, catalogCards: CATALOG });
  assert.deepEqual(again.unresolvedMentions[0].prereleaseCard, ALPHA);
  assert.equal(again.userProvidedCardTexts.length, 1);
  assert.equal(applyPrereleaseCards(marked, { prereleaseCards: LIST, catalogCards: CATALOG }), marked, "nothing new: the same object");
});

test("marking leaves the resolution alone without a list, without unplaced names, and when the user gave the text", () => {
  const resolution = { resolvedCards: [], unresolvedMentions: [mention("未发售·甲 龙")], userProvidedCardTexts: [] };
  assert.equal(applyPrereleaseCards(resolution, { prereleaseCards: [], catalogCards: CATALOG }), resolution);
  assert.equal(applyPrereleaseCards(resolution, { catalogCards: CATALOG }), resolution);
  const none = { resolvedCards: [], unresolvedMentions: [] };
  assert.equal(applyPrereleaseCards(none, { prereleaseCards: LIST, catalogCards: CATALOG }), none);
  // the text the user pasted for that name is what they asked about
  const own = { ...resolution, userProvidedCardTexts: [{ name: "未发售甲龙", text: "①：用户自己贴的文本。", source: "user_provided_text", official: false }] };
  assert.equal(applyPrereleaseCards(own, { prereleaseCards: LIST, catalogCards: CATALOG }), own);
});

test("the switch and the real list", () => {
  assert.deepEqual(["true", "1", "on", "yes", "", "false", "off", undefined].map((value) => prereleaseCardsEnabled({ PRERELEASE_CARDS_ENABLED: value })),
    [true, true, true, true, false, false, false, false]);
  const list = loadPrereleaseCards();
  assert.equal(loadPrereleaseCards(), list, "read once");
  for (const card of list) {
    assert.ok(Number.isSafeInteger(card.code) && card.name && card.text, `card ${card.code}`);
    assert.match(prereleaseCardText(card), /^卡片资料：[^\n]+\n/u);
  }
});

test("to the final model a pre-release card is a confirmed card with its text, like a card of the official list", () => {
  const marked = (card, input = card.name) => ({ input, reason: "prerelease_card_not_in_official_data", source: "prerelease_card_list",
    prereleaseCard: { ...card } });
  const official = { id: "980001", name: "正式卡", effectText: "①：贯通。" };
  const text = (card) => ({ id: `user-card-text-${card.code}`, type: PRERELEASE_EVIDENCE_TYPE, title: `${card.name} 的卡片文本`,
    cards: [card.name], text: prereleaseCardText(card) });
  const pasted = { id: "user-card-text-x", type: "user_provided_text", title: "别的卡 的用户提供文本", cards: ["别的卡"], text: "①：用户贴的。" };
  const resolution = { resolvedCards: [official], ambiguousMentions: [],
    unresolvedMentions: [marked(ALPHA, "未发售甲龙"), { input: "查不到的名字", reason: "model_candidate_not_found" }, marked(LINK),
      marked(ALPHA, "未发售·甲 龙"), { input: "旧记录", prereleaseCard: { code: 1, name: "没有卡文的标记" } }] };
  const evidence = { cardTexts: [], userProvidedCardTexts: [text(ALPHA), pasted, text(LINK)] };
  const shown = presentPrereleaseCards(resolution, evidence);
  // each card once, after the official cards; a mark without the card's text is not one
  assert.deepEqual(shown.cardResolution.resolvedCards, [official,
    { id: "", name: ALPHA.name, cnName: ALPHA.name, aliases: [ALPHA.name], input: "未发售甲龙", cardType: "monster", typeLine: "效果怪兽",
      resolutionSource: "query", attribute: "地", race: "幻想魔", atk: 0, def: 3000, level: 8, rank: null, link: null, effectText: ALPHA.text },
    { id: "", name: LINK.name, cnName: LINK.name, aliases: [LINK.name], input: LINK.name, cardType: "monster",
      typeLine: "效果/连接怪兽（连接标记：左下、下、右下）", resolutionSource: "query", attribute: "光", race: "魔法师", atk: 2500, def: null,
      level: null, rank: null, link: 3, effectText: LINK.text }]);
  assert.deepEqual(shown.cardResolution.unresolvedMentions.map((item) => item.input), ["查不到的名字", "旧记录"]);
  // the copy of the text among the supplied card texts is left out; what the user pasted stays
  assert.deepEqual(shown.evidence.userProvidedCardTexts, [pasted]);
  assert.deepEqual([isPrereleaseMention(marked(ALPHA)), isPrereleaseMention({ input: "旧记录", prereleaseCard: { code: 1, name: "x" } }),
    isPrereleaseMention({ input: "x" }), isPrereleaseMention(null)], [true, false, false, false]);
  // a spell, a Pendulum scale
  const more = presentPrereleaseCards({ unresolvedMentions: [marked(QUICK), marked({ ...ALPHA, name: "灵摆", types: ["怪兽", "效果", "灵摆"], scale: 9 })] }, {});
  assert.deepEqual(more.cardResolution.resolvedCards.map((card) => [card.cardType, card.typeLine, card.pendulumScale]),
    [["spell", "速攻魔法", undefined], ["monster", "效果/灵摆怪兽", 9]]);
  // nothing marked: the same objects
  const plain = { resolvedCards: [official], unresolvedMentions: [{ input: "查不到的名字" }] };
  const same = presentPrereleaseCards(plain, evidence);
  assert.equal(same.cardResolution, plain);
  assert.equal(same.evidence, evidence);

  // the final prompt: among resolvedCards with its text, not among unresolvedMentions, and nothing calls it unofficial
  const bundle = buildRagRulingPromptBundle({ userQuery: "未发售甲龙和正式卡的效果怎么处理？", evidence, env: {},
    cardResolution: { ...resolution, unresolvedMentions: resolution.unresolvedMentions.slice(0, 4) } });
  const payload = bundle.promptPayload;
  assert.deepEqual(payload.resolvedCards.map((card) => [card.name, card.resolutionSource, card.effectText]),
    [["正式卡", "", "①：贯通。"], [ALPHA.name, "query", ALPHA.text], [LINK.name, "query", LINK.text]]);
  assert.deepEqual(payload.unresolvedMentions.map((item) => item.input), ["查不到的名字"]);
  assert.deepEqual(payload.evidence.userProvidedCardTexts.map((item) => item.id), ["user-card-text-x"]);
  assert.deepEqual(bundle.allowedEvidenceIds, ["user-card-text-x"]);
  const data = bundle.prompt.slice(bundle.prompt.indexOf("本次用户问题、卡片原文与检索资料如下"));
  assert.doesNotMatch(data, /非官方|先行|prerelease|mycard/iu);
});

test("the page's card list shows a pre-release card after the official cards", () => {
  const resolution = { unresolvedMentions: [{ input: "未发售甲龙", prereleaseCard: { ...ALPHA } }, { input: "未发售·甲 龙", prereleaseCard: { ...ALPHA } },
    { input: "别的名字" }] };
  assert.deepEqual(prereleaseDisplayCards(resolution), [{ id: "", cardId: "", name: ALPHA.name, cnName: ALPHA.name, jaName: "", enName: "",
    cardType: "先行卡", effectText: prereleaseCardText(ALPHA), source: PRERELEASE_TEXT_SOURCE, sourceLabel: "萌卡先行卡", aliases: [ALPHA.name] }]);
  assert.deepEqual(prereleaseDisplayCards({}), []);
});

// ---- the model-owned mention set, as in production: card-name model -> marking -> candidate confirmation ----

const modelEnv = { RAG_CARD_MODEL_PROVIDER: "bai", BAI_CARD_ENABLED: "true", BAI_CARD_API_KEY: "fixture",
  RAG_LIVE_OFFICIAL_QA: "false", API_BUDGET_MODE: "off" };
const named = (name, originalText = name) => ({ name, enName: "", originalText });

// `prereleaseCards`: the list of these tests unless the caller names another one (undefined: none is passed on)
async function extract({ question, mentions, env = modelEnv, catalog = CATALOG, select = null, ...rest }) {
  const prereleaseCards = Object.hasOwn(rest, "prereleaseCards") ? rest.prereleaseCards : LIST;
  clearBaigeSearchCache();
  const tasks = [], requests = [];
  const result = await startCardNameExtraction({ question, cards: catalog, env, prereleaseCards,
    cardModelInvoker: async (request) => {
      tasks.push(request);
      return request.task === "card_name_extraction" ? { cardNames: mentions, groupMentions: [] }
        : { selections: select ? [{ mentionId: "M1", candidateId: select }] : [] };
    },
    fetchImpl: async (url) => {
      requests.push(decodeURIComponent(String(url)));
      return new Response(JSON.stringify({ result: [], next: 0 }), { headers: { "content-type": "application/json" } });
    } });
  return { result, tasks, requests };
}

test("a pre-release card the model named is marked: no candidate search and no selection call for it", async () => {
  const { result, tasks, requests } = await extract({ question: "未发售甲龙的①效果能在对方回合发动吗？", mentions: [named("未发售甲龙")] });
  assert.deepEqual(tasks.map((item) => item.task), ["card_name_extraction"]);
  assert.deepEqual(requests, []);
  assert.equal(result.candidateConfirmation.modelCallCount, 0);
  assert.deepEqual(result.cardResolution.resolvedCards, []);
  const [pending] = result.cardResolution.unresolvedMentions;
  assert.deepEqual([pending.input, pending.reason, pending.source, pending.prereleaseCard],
    ["未发售甲龙", "prerelease_card_not_in_official_data", "prerelease_card_list", ALPHA]);
  assert.equal(pending.identitySelectionOwner, undefined, "candidate confirmation does not own it");
  assert.deepEqual(result.cardResolution.userProvidedCardTexts.map((item) => [item.name, item.source]), [[ALPHA.name, PRERELEASE_TEXT_SOURCE]]);
});

test("the model's own guess at an official card for that wording does not replace the pre-release card", async () => {
  // the player wrote the pre-release card's name; the model offered the official card whose name it starts with
  const { result, tasks, requests } = await extract({ question: "正式卡·零的①效果可以在对方回合发动吗？",
    mentions: [named("正式卡", "正式卡·零")] });
  assert.deepEqual(tasks.map((item) => item.task), ["card_name_extraction"], "the guess is not put to the selector");
  assert.deepEqual(requests, []);
  assert.deepEqual(result.cardResolution.resolvedCards, []);
  assert.deepEqual(result.cardResolution.unresolvedMentions.map((item) => [item.input, item.prereleaseCard?.code, item.proposedCardIds]),
    [["正式卡·零", ZERO.code, ["980001"]]]);
  // without the list the wording goes to the selector with official candidates, as before, and whichever it
  // picks is bound to the pre-release card's name
  const before = await extract({ question: "正式卡·零的①效果可以在对方回合发动吗？", mentions: [named("正式卡", "正式卡·零")],
    prereleaseCards: undefined, select: "C1" });
  assert.deepEqual(before.tasks.map((item) => item.task), ["card_name_extraction", "card_identity_selection"]);
  assert.ok(before.result.candidateConfirmation.candidateSets[0].candidates.some((card) => card.cid === "980001"), "the guess is a candidate");
  assert.deepEqual(before.result.cardResolution.resolvedCards.map((card) => [card.input, card.resolutionSource]),
    [["正式卡·零", "model_candidate_selection"]]);
});

test("other unplaced names still go to candidate confirmation, without the pre-release card among them", async () => {
  const { result, tasks, requests } = await extract({ question: "未发售甲龙和匿名简称的效果怎么处理？",
    catalog: [...CATALOG, { id: "980003", name: "匿名简称候选", effectText: "候选正文" }],
    mentions: [named("未发售甲龙"), named("匿名简称")], select: "C1" });
  // the one search request and the one selection call are for the other name only
  assert.equal(requests.length, 1);
  assert.match(requests[0], /匿名简称/u);
  assert.deepEqual(tasks.map((item) => item.task), ["card_name_extraction", "card_identity_selection"]);
  assert.deepEqual(result.candidateConfirmation.candidateSets.map((set) => set.surface), ["匿名简称"]);
  assert.deepEqual(result.candidateConfirmation.candidateSets[0].candidates.map(card => card.cid), ["980003"]);
  assert.doesNotMatch(JSON.stringify(result.candidateConfirmation.candidateSets), /未发售/u);
  assert.deepEqual(result.cardResolution.unresolvedMentions.map((item) => [item.input, item.prereleaseCard?.code, item.identitySelectionOwner]),
    [["未发售甲龙", ALPHA.code, undefined]]);
  assert.deepEqual(result.cardResolution.resolvedCards.map((card) => [card.input, card.resolutionSource]), [["匿名简称", "model_candidate_selection"]]);
});

test("a name an official card has is that official card; without the list everything is as before", async () => {
  const exact = await extract({ question: "正式卡的别名可以发动吗？", mentions: [named("正式卡的别名")] });
  assert.deepEqual(exact.result.cardResolution.resolvedCards.map((card) => card.id), ["980002"]);
  assert.deepEqual(exact.result.cardResolution.unresolvedMentions, []);
  assert.deepEqual(exact.result.cardResolution.userProvidedCardTexts, []);

  for (const off of [{ prereleaseCards: undefined }, { prereleaseCards: undefined, env: { ...modelEnv, PRERELEASE_CARDS_ENABLED: "false" } }, { prereleaseCards: [] }]) {
    const { result, requests } = await extract({ question: "未发售甲龙的①效果能在对方回合发动吗？", mentions: [named("未发售甲龙")], ...off });
    assert.equal(requests.length, 1, "the name is searched for, as before");
    assert.deepEqual(result.cardResolution.unresolvedMentions.map((item) => [item.input, item.prereleaseCard, item.identitySelectionOwner]),
      [["未发售甲龙", undefined, "model_candidate_confirmation"]]);
    assert.deepEqual(result.cardResolution.userProvidedCardTexts, []);
  }
});

test("PRERELEASE_CARDS_ENABLED uses the list of the data folder", async (t) => {
  const [card] = loadPrereleaseCards();
  if (!card) return t.skip("the list of the data folder is empty today");
  const { result, tasks, requests } = await extract({ question: `${card.name}的效果怎么处理？`, mentions: [named(card.name)],
    prereleaseCards: undefined, env: { ...modelEnv, PRERELEASE_CARDS_ENABLED: "true" }, catalog: [OFFICIAL] });
  assert.deepEqual([tasks.length, requests.length], [1, 0]);
  assert.deepEqual(result.cardResolution.unresolvedMentions[0].prereleaseCard, card);
  assert.equal(result.cardResolution.userProvidedCardTexts[0].text, prereleaseCardText(card));
});

// ---- through the production retriever and the final answer ----

const cloudEnv = { ...modelEnv, RAG_EVIDENCE_PIPELINE: "cloud_evidence_v1", GEMINI_RULE_QA_ENABLED: "true" };

test("production path: the final model gets the card as a confirmed card, and the answer adds nothing about it", async () => {
  const { result } = await extract({ question: "正式卡·零和正式卡同时在场，未发售甲龙的①效果还能发动吗？",
    mentions: [named("正式卡·零"), named("正式卡"), named("未发售甲龙")] });
  // the evidence a provider hands back: with the supplied card texts as it got them, or (as the production packer
  // does) the evidence of the prompt it built
  for (const returns of ["as received", "as packed"]) {
    let seen = null;
    const prepared = await answerRagRulingQuestion({ question: result.query, preloadedAssets: { data: result.data }, env: cloudEnv,
      preloadedCardNameExtraction: result, prepareForContinuation: true, prereleaseCards: LIST,
      cardModelInvoker: () => { throw new Error("must reuse the preloaded extraction"); },
      fetchImpl: () => { throw new Error("no name may be searched for"); },
      geminiEvidenceProvider: { async retrieve({ cardResolution, retrievedEvidence, packEvidence }) {
        seen = { cardResolution, retrievedEvidence };
        const evidence = { cardTexts: retrievedEvidence.cardTexts, userProvidedCardTexts: retrievedEvidence.userProvidedCardTexts };
        const packing = packEvidence(evidence);
        return { evidence: { ...(returns === "as packed" ? packing.modelEvidence : evidence), cardResolution }, packing, telemetry: {} };
      } },
      cloudBudget: { snapshot: () => ({ calls: [] }) } });
    assert.equal(prepared.status, "evidence_prepared", returns);
    // inside the pipeline: the official card whose name the pre-release card's name starts with is itself and does
    // not swallow the mention; the steps that plan the search get the card's text, titled as a card text
    assert.deepEqual(seen.cardResolution.resolvedCards.map((card) => card.id), ["980001"]);
    assert.deepEqual(seen.cardResolution.unresolvedMentions.map((item) => [item.input, item.prereleaseCard.code]),
      [["正式卡·零", ZERO.code], ["未发售甲龙", ALPHA.code]]);
    assert.deepEqual(seen.retrievedEvidence.userProvidedCardTexts.map((item) => ({ id: item.id, type: item.type, title: item.title,
      source: item.source, recordType: item.recordType, sourceTier: item.sourceTier, sourceAuthority: item.sourceAuthority, text: item.text })), [
      { id: "user-card-text-正式卡零", type: PRERELEASE_EVIDENCE_TYPE, title: "正式卡·零 的卡片文本", source: PRERELEASE_TEXT_SOURCE,
        recordType: "card-text", sourceTier: "S1_CARD_TEXT", sourceAuthority: "card_text_mirror", text: prereleaseCardText(ZERO) },
      { id: "user-card-text-未发售甲龙", type: PRERELEASE_EVIDENCE_TYPE, title: "未发售·甲 龙 的卡片文本", source: PRERELEASE_TEXT_SOURCE,
        recordType: "card-text", sourceTier: "S1_CARD_TEXT", sourceAuthority: "card_text_mirror", text: prereleaseCardText(ALPHA) }]);
    assert.deepEqual(seen.retrievedEvidence.retrievalWarnings.filter((warning) => /prerelease|user_provided/u.test(warning)), []);

    // the final prompt: three confirmed cards with their texts, no unplaced name, no supplied-text entry
    const payload = prepared.continuation.promptBundle.promptPayload;
    assert.deepEqual(payload.resolvedCards.map((card) => [card.name, card.effectText]),
      [["正式卡", OFFICIAL.effectText], [ZERO.name, ZERO.text], [ALPHA.name, ALPHA.text]]);
    assert.deepEqual(payload.unresolvedMentions, []);
    assert.deepEqual(payload.evidence.userProvidedCardTexts, []);
    const data = prepared.continuation.promptBundle.prompt.slice(prepared.continuation.promptBundle.prompt.indexOf("本次用户问题、卡片原文与检索资料如下"));
    assert.match(data, /这个卡名的①的效果1回合只能使用1次。/u);
    assert.doesNotMatch(data, /非官方|先行|prerelease|mycard|用户提供文本/iu);

    const answer = await finalizePreparedRagRulingQuestion({ continuation: JSON.parse(JSON.stringify(prepared.continuation)),
      env: { RAG_MODEL_PROVIDER: "mock" }, modelInvoker: async () => "模型写的裁定。",
      fetchImpl: async () => { throw new Error("network is not allowed in this test"); } });
    // the answer is the model's text and nothing else: no note about the card, no request for its name
    assert.equal(answer.shortAnswer, "模型写的裁定。", returns);
    assert.deepEqual(answer.missingInfo || [], []);
    assert.deepEqual(answer.resolvedCards.map((card) => [card.name, card.source || "", card.cardType, card.sourceLabel || ""]), [
      ["正式卡", "", "monster", ""],
      ["正式卡·零", PRERELEASE_TEXT_SOURCE, "先行卡", "萌卡先行卡"],
      ["未发售·甲 龙", PRERELEASE_TEXT_SOURCE, "先行卡", "萌卡先行卡"]], returns);
    assert.deepEqual(answer.usedEvidence.filter((item) => item.type === PRERELEASE_EVIDENCE_TYPE), []);
    // the record of the request still says which names were pre-release cards
    assert.deepEqual(answer.debug.unresolvedMentions.map((item) => [item.source, item.prereleaseCard.name]),
      [["prerelease_card_list", ZERO.name], ["prerelease_card_list", ALPHA.name]]);
  }
});

test("a mark without the card's text (a request prepared before this version) is still a name to ask about", async () => {
  const finalize = (mention) => finalizePreparedRagRulingQuestion({
    continuation: { schemaVersion: 1, mode: "rag_baseline", evidence: { userProvidedCardTexts: [] },
      promptBundle: { prompt: "saved prompt", modelEvidence: {}, allowedEvidenceIds: [] },
      cardResolution: { resolvedCards: [], unresolvedMentions: [mention] } },
    env: { RAG_MODEL_PROVIDER: "mock" }, modelInvoker: async () => "模型写的裁定。",
    fetchImpl: async () => { throw new Error("network is not allowed in this test"); } });
  const old = await finalize({ input: "未发售甲龙", prereleaseCard: { code: ALPHA.code, name: ALPHA.name } });
  assert.match(old.shortAnswer, /卡片身份待确认：\n- 「未发售甲龙」尚未确认。/u);
  assert.equal((await finalize({ input: "未发售甲龙", prereleaseCard: { ...ALPHA } })).shortAnswer, "模型写的裁定。");
});

// ---- without a card-name model: the question's own quoted names ----

test("without the card-name model a quoted pre-release name is recognised the same way, and nothing is searched for", async () => {
  const fetched = [];
  let prompt = "";
  const run = (extra) => answerRagRulingQuestion({ question: "「未发售·甲 龙」的①效果特殊召唤后，被「正式卡」攻击会怎样？",
    cards: CATALOG, records: [], qaRecords: [], env: { RAG_LIVE_OFFICIAL_QA: "false" },
    fetchImpl: async (url) => { fetched.push(decodeURIComponent(String(url))); throw new Error("network is off"); },
    modelInvoker: async (input) => { prompt = input.prompt; return "模型写的裁定。"; }, ...extra });
  const answer = await run({ prereleaseCards: LIST });
  assert.deepEqual(fetched.filter((url) => url.includes("未发售")), []);
  assert.equal(answer.shortAnswer, "模型写的裁定。");
  const data = prompt.slice(prompt.indexOf("本次用户问题、卡片原文与检索资料如下"));
  assert.match(data, /name: 未发售·甲 龙[\s\S]*effectText: 这个卡名的①的效果1回合只能使用1次。/u);
  assert.match(data, /unresolvedMentions: \[\]/u);
  assert.doesNotMatch(data, /非官方|先行|prerelease|mycard|用户提供文本/iu);
  assert.deepEqual(answer.resolvedCards.map((card) => [card.name, card.source || ""]), [["正式卡", ""], [ALPHA.name, PRERELEASE_TEXT_SOURCE]]);
  assert.equal(answer.resolvedCards[1].effectText, prereleaseCardText(ALPHA));
  assert.deepEqual(answer.debug.retrievalWarnings.filter((warning) => /prerelease|user_provided/u.test(warning)), []);

  // the list off: the name is searched for and stays a name to ask about, as before
  fetched.length = 0;
  const before = await run({});
  assert.ok(fetched.some((url) => url.includes("未发售")));
  assert.match(before.shortAnswer, /「未发售·甲 龙」尚未确认。/u);
});

// ---- the page ----

test("the page shows a pre-release card from the answer's own text and looks no card up by its name", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  // the same source and type the backend writes
  assert.ok(app.includes(`card.source === "user_provided_text" || card.source === "${PRERELEASE_TEXT_SOURCE}"`), "no card lookup for it");
  assert.ok(app.includes(`if (type === "${PRERELEASE_EVIDENCE_TYPE}") return "卡片文本";`));
  assert.ok(app.includes(`card.source === "${PRERELEASE_TEXT_SOURCE}" ? "萌卡先行卡"`));
  for (const label of ["先行卡", "萌卡先行卡"]) {
    assert.equal(app.split(`"${label}": "`).length - 1, 2, `${label}: an English and a Japanese wording`);
  }
  // nothing on the page calls the card's text unofficial
  assert.doesNotMatch(app, /先行卡[^"\n]*非官方|prerelease_card_text_not_official/u);
});
