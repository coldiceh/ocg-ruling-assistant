import { PLANNER_INSTRUCTIONS, buildPlannerInput, buildRepairInput } from "./plannerPrompt.mjs";
import { estimateTokens } from "./modelCalls.mjs";

// The related cards' texts may take this many tokens of the planner's input (2026-12-04; the median question
// has about 2100 tokens of them, one in ten about 5900 or more).
export const RELATED_TEXT_TOKENS = 4000;

// Which related cards are listed with their text. The planner picks among these cards, and a card picked by its
// name alone can carry an effect that gets in the way of the question. A group gets the texts of all its cards
// or of none (the planner is told which: no_text), the cards a text names one by one first, then the archetype
// lists from the shortest, while the allowance lasts.
function relatedWithTexts(related, texts, allowance, skip = new Set()) {
  if (!(texts instanceof Map) || !texts.size) return { related, shown: [] };
  const cost = (entry) => estimateTokens(entry.cards.map((card) => texts.get(card.code) || "").join("\n"));
  const order = related.map((entry, index) => ({ index, entry, cost: cost(entry) }))
    .filter((item) => item.cost > 0 && !skip.has(item.index))
    .sort((a, b) => (a.entry.kind === "card" ? 0 : 1) - (b.entry.kind === "card" ? 0 : 1) || a.cost - b.cost || a.index - b.index);
  const granted = new Set();
  let left = allowance;
  for (const item of order) if (item.cost <= left) { granted.add(item.index); left -= item.cost; }
  const shown = [];
  const out = related.map((entry, index) => {
    if (granted.has(index)) {
      return { ...entry, cards: entry.cards.map((card) => {
        const text = texts.get(card.code);
        if (text) shown.push(card.code);
        return text ? { ...card, text } : card;
      }) };
    }
    // a group whose cards have texts that are not given
    return entry.cards.some((card) => texts.get(card.code)) ? { ...entry, no_text: true } : entry;
  });
  return { related: out, shown, granted };
}

// This is a soft context target, separate from the hard monetary reservation.
// Never shorten the question, its resolved cards, or a repair's failure details.
// `relatedTexts`: Map of card number -> text for the related cards (reproduce.mjs reads them from the engine's
// card library); `context.relatedTextCodes` are the cards whose text the planner was actually sent.
export function preparePlannerContext({ question, cards, relatedCards = [], toolCards = [], mechanismCards = [],
  unresolvedNames = [], includeOfficialQa = false, maxInput = 17000, repair = null, instructions = PLANNER_INSTRUCTIONS,
  relatedTexts = null, relatedTextTokens = RELATED_TEXT_TOKENS }) {
  const limit = Number.isSafeInteger(maxInput) && maxInput > 0 ? maxInput : 17000;
  let withTexts = relatedWithTexts(relatedCards, relatedTexts, relatedTextTokens);
  let related = withTexts.related, tools = toolCards, examples = mechanismCards;
  const build = () => {
    const plannerInput = buildPlannerInput({ question, cards, relatedCards: related, toolCards: tools,
      mechanismCards: examples, unresolvedNames, includeOfficialQa });
    return repair ? buildRepairInput({ ...repair, plannerInput }) : plannerInput;
  };
  const count = (input) => estimateTokens(`${instructions}\n${input}`);
  let input = build();
  const initialTokensEstimate = count(input);
  const removed = [];
  // Over the target: the related cards' texts go first, the largest group first; the cards stay listed.
  const dropped = new Set();
  while (count(input) > limit && withTexts.granted?.size) {
    const sizes = [...withTexts.granted].map((index) => ({ index,
      size: estimateTokens(relatedCards[index].cards.map((card) => relatedTexts.get(card.code) || "").join("\n")) }));
    dropped.add(sizes.sort((a, b) => b.size - a.size || a.index - b.index)[0].index);
    for (let index = 0; index < relatedCards.length; index += 1) if (!withTexts.granted.has(index)) dropped.add(index);
    withTexts = relatedWithTexts(relatedCards, relatedTexts, relatedTextTokens, dropped);
    related = withTexts.related;
    input = build();
  }
  if (count(input) > limit && related.length) {
    removed.push({ kind: "related_cards", refs: related.map((entry) => ({ ref: entry.ref, kind: entry.kind,
      cards: entry.cards.map((card) => ({ code: card.code, name: card.name })) })) });
    related = [];
    withTexts = { related, shown: [] };
    input = build();
  }
  // The example cards for a question that names no card: a repair first keeps the ones its plan used.
  if (count(input) > limit && examples.length && repair) {
    const written = typeof repair.previousPlan === "string" ? repair.previousPlan : JSON.stringify(repair.previousPlan ?? "");
    const used = examples.filter((card) => written.includes(String(card.code)));
    if (used.length < examples.length) {
      removed.push({ kind: "mechanism_cards_unused", cards: examples.filter((card) => !used.includes(card))
        .map((card) => ({ code: card.code, name: card.name })) });
      examples = used;
      input = build();
    }
  }
  if (count(input) > limit && examples.length) {
    removed.push({ kind: "mechanism_cards", cards: examples.map((card) => ({ code: card.code, name: card.name })) });
    examples = [];
    input = build();
  }
  if (count(input) > limit && tools.length) {
    removed.push({ kind: "tool_cards", cards: tools.map((card) => ({ code: card.code, name: card.name })) });
    tools = [];
    input = build();
  }
  const inputTokensEstimate = count(input);
  return { input, context: { stage: repair ? "repair" : "plan", maxInputTokens: limit,
    initialTokensEstimate, inputTokensEstimate, trimmed: removed.length > 0, removed,
    overLimitAfterTrim: inputTokensEstimate > limit,
    // the related cards sent with their text; leaving texts out is not counted as trimming (the cards are listed)
    ...(relatedTexts instanceof Map && relatedTexts.size ? { relatedTextCodes: withTexts.shown } : {}),
    // what else the planner was sent with its text: the example cards and the tool cards that stayed in
    textCodes: [...examples, ...tools].map((card) => card.code).filter(Number.isSafeInteger) } };
}
