// One engine reproduction for one question: identity -> planner (1 call) -> engine -> answers to the decisions
// the replay stopped at, one small call each (stepLoop.mjs, from 2026-12-04) -> at most one repair call (a full
// rewrite, for a board that cannot work) -> question-level status -> (optional) conclusion sentence
// (conclusion.mjs, 1 call).
// Shared by the production answer path and the batch script.
// The identity of the cards the question names comes from the main answer's own card resolution. Since
// 2026-11-30 the planner is also called when the question names no card (it chooses example cards itself)
// and when a name was not placed (it may name the card it is sure of); a card it refers to by name is looked
// up by that exact name (cardCatalog / the engine's card database), never guessed here.
// Only mechanical checks happen here: field shapes, allowed card codes, exact names, budgets.
import { DEFAULT_DECK, DEFAULT_SEED, FILLER_CARDS, MECHANISM_CARD_CODES, plannerInstructions,
  REASON_CODES, TOOL_CARD_CODES } from "./plannerPrompt.mjs";
import { preparePlannerContext } from "./plannerContext.mjs";
import { STATUS, aggregateQuestion, branchOutcome, renderQuestion, reproductionFailure } from "./aggregate.mjs";
import { branchHasVisibleResult, engineReproDigest } from "./concise.mjs";
import { buildConclusionInput, engineAccounts, writeConclusion } from "./conclusion.mjs";
import { validMeasure } from "./resultMeasure.mjs";
import { estimateTokens } from "./modelCalls.mjs";
import { checkSelectProbes, evaluateSelectProbes, normalizeSelectProbes, selectProbeCodes } from "./selectProbes.mjs";
import { DEFAULT_STEPPER, STEP_INSTRUCTIONS, applyStepReply, parseStepReply, pendingOf, stepFeedback, unwatchedChances,
  wantsTurn } from "./stepLoop.mjs";

// maxInput: the soft target for one planner input (plannerContext.mjs trims optional context above it). 16000
// until 2026-12-04; the instructions have grown by about 1000 tokens since it was set (a question whose
// context had just fit lost its related cards to that growth), so the target went up by as much.
export const DEFAULT_PLANNER = Object.freeze({ model: "gpt-6.1-sol", effort: "low", maxOutput: 1600, maxInput: 17000 });
/**
 * How long one reproduction may take from its start to its result (the owner, 2026-12-04: "时间限制1分钟，不然我要做这个
 * 干嘛，比找证据模拟跑一遍都慢" — the main answer itself took 79 s at the median when it was measured). Everything is
 * scheduled back from it: a call that could not be back in time is not started, a call that runs is given what is
 * left as its timeout, and nothing is waited for past the limit; the section is written from what the engine has
 * given by then, and says what was not done. 0: no limit.
 */
export const DEFAULT_TIME_LIMIT_MS = 60_000;
// What is kept back, and what a call needs at least to be worth starting. Measured 2026-10-16: a planning call
// takes about 2 s + 16 ms per output token (6–23 s), a rewrite 10–21 s, an engine phase 0.7–2.2 s. The calls of
// the step loop and the closing sentence have not been measured; these are estimates from the same rate.
const REPLAY_RESERVE_MS = 3000;       // after a plan or its rewrite: the replay
const STEP_MIN_MS = 6000;             // a look at a run, or an answer to one decision
const REPAIR_MIN_MS = 15000;          // a rewrite of the plan
const CONCLUSION_MIN_MS = 4000;       // the closing sentence; kept for it while single decisions are answered
const isTimeLimit = (error) => error?.code === "engine_repro_time_limit";
// Reason codes of plans written before 2026-11-30 (stored records, the batch script's old plans).
const LEGACY_REASON_CODES = ["archetype_level"];

// The main answer's card resolution -> the identity record used here.
export function identityFromCardResolution(cardResolution = {}, groupMentions = []) {
  const byCid = new Map();
  for (const c of cardResolution.resolvedCards || []) {
    const cid = String(c.id);
    const entry = byCid.get(cid) || { cid, mentionedAs: [], resolutionSources: [] };
    if (c.input && !entry.mentionedAs.includes(c.input)) entry.mentionedAs.push(c.input);
    if (c.resolutionSource) entry.resolutionSources.push(c.resolutionSource);
    byCid.set(cid, entry);
  }
  return {
    resolved: [...byCid.values()],
    // `ambiguous`: the main answer found several cards for the name and bound none of them.
    // `libraryName`: the main answer knows the name as a pre-release card (prereleaseCards.mjs); this is the
    // card's name as MyCard's database writes it, which the engine's library is asked for.
    unresolved: [...(cardResolution.unresolvedMentions || []).map((m) => ({ input: m.input, reason: m.reason || null,
      ...(typeof m.prereleaseCard?.name === "string" && m.prereleaseCard.name ? { libraryName: m.prereleaseCard.name } : {}) })),
      ...(cardResolution.ambiguousMentions || []).map((m) => ({ input: m.input, reason: m.reason || null, ambiguous: true }))],
    groupMentions: Array.isArray(groupMentions) ? groupMentions : [],
  };
}

// Mechanical defaults the prompt tells the planner to omit (schema tags, seed, LP 8000, no draw,
// the five-card filler deck). Explicit values are kept as written.
export function expandPlanDefaults(scenario, actions) {
  const sc = scenario && typeof scenario === "object" && !Array.isArray(scenario) ? { ...scenario } : scenario;
  if (sc && typeof sc === "object") {
    sc.schema ??= "ocg-repro-scenario/v1";
    if (!Number.isSafeInteger(sc.seed)) sc.seed = DEFAULT_SEED;
    if (Array.isArray(sc.players)) {
      sc.players = sc.players.map((p) => {
        if (!p || typeof p !== "object") return p;
        const q = { ...p };
        q.lp ??= 8000;
        q.draw_count ??= 0;
        if (q.deck === undefined) q.deck = [...DEFAULT_DECK];
        return q;
      });
    }
  }
  const ac = actions && typeof actions === "object" && !Array.isArray(actions) ? { ...actions } : actions;
  if (ac && typeof ac === "object") {
    ac.schema ??= "ocg-repro-actions/v1";
    ac.setup ??= [];
    ac.probes ??= [];
  }
  return { scenario: sc, actions: ac };
}

// Tool cards are the same for every question on one engine build: fetch once per engine and process.
const fixedCardCache = new Map();
function fixedCardsFor(engine, kind, codes, shape) {
  const key = engine.cacheKey ? `${engine.cacheKey}|${kind}` : null;
  const load = () => engine("cards", { codes: [...codes], with_text: true }).then((r) => r.cards.map(shape).filter(Boolean));
  if (!key) return load();
  if (!fixedCardCache.has(key)) fixedCardCache.set(key, load().catch((error) => { fixedCardCache.delete(key); throw error; }));
  return fixedCardCache.get(key);
}
const toolCardsFor = (engine) => fixedCardsFor(engine, "tool", TOOL_CARD_CODES,
  (c) => ({ code: c.code, name: c.name, types: c.types.join("/"), text: c.text }));
// A card with engine text for the planner: printed data, text, and the effect numbers when the card has
// several (a card this engine build does not have, or has no script for, is left out).
function cardWithText(c) {
  if (c?.exists !== true || (c.script === null && !needsNoScript(c))) return null;
  const out = { code: c.code, name: c.name, types: c.types.join("/") };
  for (const key of ["level", "rank", "link_rating", "atk", "def", "attribute", "race"]) if (c[key] !== undefined) out[key] = c[key];
  out.text = c.text;
  if (Array.isArray(c.effect_descs) && c.effect_descs.length > 1) out.effect_descs = c.effect_descs;
  return out;
}
const mechanismCardsFor = (engine) => fixedCardsFor(engine, "mechanism", MECHANISM_CARD_CODES, cardWithText);

// ---- cards a plan refers to by name -------------------------------------------------------------------
// Wherever a plan writes a card number it may write the card's name instead (a string). The names are looked
// up once, exactly, and replaced by the engine's card numbers before anything else reads the plan.
const CARD_LIST_KEYS = new Set(["hand", "deck", "extra", "extra_faceup", "grave", "overlay"]);
const CARD_KEYS = new Set(["code", "card"]);
const asWrittenCard = (value) => (typeof value === "string" && /^\d+$/u.test(value.trim()) ? Number(value.trim()) : value);
function walkCardPositions(node, visit) {
  if (Array.isArray(node)) { for (const item of node) walkCardPositions(item, visit); return; }
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (CARD_LIST_KEYS.has(key) && Array.isArray(value)) {
      value.forEach((item, i) => { if (typeof item === "string") value[i] = visit(item); });
    } else if (CARD_KEYS.has(key) && typeof value === "string") node[key] = visit(value);
    else if (key === "choose" && node.decision === "announce_card" && typeof value?.value === "string") value.value = visit(value.value);
    if (value && typeof value === "object") walkCardPositions(value, visit);
  }
}
/** The names a plan uses in card positions (trimmed, in order of first use). */
export function planCardNames(plan) {
  const names = [];
  walkCardPositions(structuredClone(plan?.sub_questions ?? []), (value) => {
    const written = value.trim();
    if (written && !names.includes(written)) names.push(written);
    return value;
  });
  return names;
}
/** A copy of the plan with every looked-up name replaced by its card number (others stay as written). */
export function withCardNumbers(plan, numbers) {
  const copy = structuredClone(plan);
  walkCardPositions(copy?.sub_questions ?? [], (value) => {
    const written = value.trim();
    return numbers.get(written) ?? asWrittenCard(written);
  });
  return copy;
}

/**
 * Exact-name index over the main answer's card list (official names in every language it carries; no
 * nicknames, no partial matches). `find(name)` -> the cards with that name ([{ cid, name }]).
 * `normalize` is the main answer's own name normalization (ragCardExtractor.normalizeCardKey).
 */
const catalogCache = new WeakMap();
export function cardCatalog(cards, normalize = (value) => String(value ?? "").normalize("NFKC").trim().toLowerCase()) {
  if (!Array.isArray(cards)) return null;
  const cached = catalogCache.get(cards);
  if (cached) return cached;
  let index = null;
  const build = () => {
    index = new Map();
    for (const card of cards) {
      const cid = String(card?.id ?? "");
      if (!cid) continue;
      const names = [card.name, card.cnName, card.jaName, card.enName, ...(Array.isArray(card.aliases) ? card.aliases : []),
        ...(Array.isArray(card.chineseNameSources) ? card.chineseNameSources.map((item) => item?.name) : [])];
      for (const name of names) {
        const key = typeof name === "string" ? normalize(name) : "";
        if (!key) continue;
        if (!index.has(key)) index.set(key, new Map());
        index.get(key).set(cid, card.name || name);
      }
    }
  };
  const catalog = { find(name) {
    if (!index) build();
    return [...(index.get(normalize(name)) || [])].map(([cid, cardName]) => ({ cid, name: cardName }));
  } };
  catalogCache.set(cards, catalog);
  return catalog;
}

// Look the names up: the main answer's card list first (any official name -> CID -> card number), then the
// engine's own card database by its exact Chinese name. A name is usable when exactly one card carries it
// and this engine build can run that card. Returns numbers (name -> card number), cards (what was found,
// with engine text, for the repair round) and problems (name -> { text, plain }).
async function lookUpCardNames(names, { catalog, cidMap, engine }) {
  const numbers = new Map();
  const problems = new Map();
  const cards = [];
  if (!names.length) return { numbers, problems, cards };
  const candidates = new Map();            // name -> card numbers
  const missing = [];
  for (const name of names) {
    const found = catalog ? catalog.find(name) : [];
    if (found.length > 1) {
      problems.set(name, { text: `卡名「${name}」对应不止一张卡：${found.slice(0, 4).map((c) => `「${c.name}」`).join("、")}，请写完整的正式卡名`,
        plain: `计划里写的卡名「${name}」对应不止一张卡` });
    } else if (found.length === 1 && cidMap?.[found[0].cid]) candidates.set(name, [cidMap[found[0].cid]]);
    else missing.push(name);
  }
  if (missing.length) {
    const response = await engine("names", { names: missing });
    for (const name of missing) {
      const codes = Array.isArray(response?.names?.[name]) ? response.names[name].filter(Number.isSafeInteger) : [];
      if (codes.length) candidates.set(name, codes);
      else problems.set(name, { text: `卡名「${name}」在卡库里查不到（要写正式卡名；俗称、简称不行）`,
        plain: `计划里写的卡名「${name}」在卡库里查不到` });
    }
  }
  const codes = [...new Set([...candidates.values()].flat())];
  let facts = codes.length ? (await engine("cards", { codes, with_text: true })).cards : [];
  // a released card MyCard has not converted yet runs under its pre-release number (see `twins` below)
  const twinOf = new Map(facts.filter((f) => f?.exists && f.script === null && Number.isSafeInteger(f.twin)).map((f) => [f.code, f.twin]));
  if (twinOf.size) facts = [...facts, ...(await engine("cards", { codes: [...twinOf.values()], with_text: true })).cards];
  const fact = (code) => facts.find((f) => f?.code === (twinOf.get(code) ?? code));
  for (const [name, list] of candidates) {
    // alternate artworks share the name; the card itself is the entry that is not an alias of another
    const own = list.filter((code) => fact(code)?.exists === true && !fact(code).alias_of);
    const unique = [...new Map(own.map((code) => [fact(code).code, fact(code)])).values()];
    if (unique.length > 1) {
      problems.set(name, { text: `卡名「${name}」在引擎卡库里对应不止一张卡`, plain: `计划里写的卡名「${name}」对应不止一张卡` });
    } else if (unique.length && (typeof unique[0].script === "string" || needsNoScript(unique[0]))) {
      numbers.set(name, unique[0].code);
      cards.push({ written: name, ...cardWithText(unique[0]) });
    } else if (unique.length) {
      problems.set(name, { text: `「${name}」在 ygopro 引擎里没有效果脚本，不能使用，请换一张卡`,
        plain: `计划里用到的「${name}」在 ygopro 引擎里没有效果脚本` });
    } else {
      problems.set(name, { text: `「${name}」不在 ygopro 引擎的卡库里，不能使用，请换一张卡`,
        plain: `计划里用到的「${name}」不在 ygopro 引擎的卡库里` });
    }
  }
  return { numbers, problems, cards };
}

function parseJsonObject(text) {
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not a JSON object");
  return value;
}

export function collectCodes(scenario, actions) {
  const codes = [];
  for (const p of scenario?.players || []) {
    for (const key of ["hand", "deck", "extra", "extra_faceup", "grave"]) codes.push(...(p[key] || []));
    for (const r of p.removed || []) codes.push(r?.code);
    for (const m of p.mzone || []) { codes.push(m?.code); codes.push(...(m?.overlay || [])); }
    for (const s of p.szone || []) codes.push(s?.code);
    if (p.fzone) codes.push(p.fzone.code);
    for (const z of p.pzone || []) if (z) codes.push(z.code);
  }
  for (const step of actions?.setup || []) {
    if (step?.choose?.card !== undefined) codes.push(step.choose.card);
    for (const c of step?.choose?.cards || []) codes.push(c?.card);
    // A declared card name is a card number too, checked like every other card in the plan.
    if (step?.decision === "announce_card" && step?.choose?.value !== undefined) codes.push(step.choose.value);
  }
  for (const probe of actions?.probes || []) if (probe?.target?.card !== undefined) codes.push(probe.target.card);
  return codes;
}

// A branch has to point at something: a probe, a selection check point, result cards or the life points.
// Without one the engine's run answers nothing (2026-11-26 audit: 14 sections read 已复现 over a listing of the
// whole field). Such a branch still runs, and the one repair round is asked to add the check point.
export const NO_CHECK_POINT = "这个分支没有观察点：actions.probes / select_probes / result_cards / result_lp 至少写一项，对着题目问的那件事";
export function pointsAtSomething(branch) {
  return (Array.isArray(branch?.actions?.probes) && branch.actions.probes.length > 0)
    || (Array.isArray(branch?.selectProbes) && branch.selectProbes.length > 0)
    || (Array.isArray(branch?.resultCards) && branch.resultCards.length > 0) || branch?.resultLp === true
    // a decision the step driver marked for the result (stepLoop.mjs)
    || (Array.isArray(branch?.noted) && branch.noted.length > 0);
}

// The cards whose state at the end of the replay answers a "what happens" question (plan branch
// result_cards): at most three, each {card, controller?}. The short section reports exactly these.
export const MAX_RESULT_CARDS = 3;
export function normalizeResultCards(value) {
  if (!Array.isArray(value)) return null;
  const cards = value.map((item) => ({ card: Number(item?.card),
    controller: item?.controller === 0 || item?.controller === 1 ? item.controller : null,
    ...(item?.measure ? { measure: item.measure } : {}) }))
    .filter((item) => Number.isSafeInteger(item.card) && item.card > 0).slice(0, MAX_RESULT_CARDS);
  return cards.length ? cards : null;
}

// Besides the problems in the checker's own words (sent back to the planner for the repair and kept in the
// record), `plain` / `branchPlain` say the same thing in players' words for the short section (concise.mjs):
// only what a reader can use (which card was not available), never field names or card numbers of a known card.
// `named`: lookUpCardNames' result for the names this plan wrote in card positions (the plan passed in already
// carries the numbers of the names that were found; a name that was not found is still a string).
async function checkPlan(plan, allowedCodes, engine, named = null) {
  const problems = [];
  const plain = [];
  const branchPlain = new Map();
  if (!["applicable", "not_applicable"].includes(plan.applicability)) problems.push("applicability 取值无效");
  if (plan.applicability === "not_applicable" && ![...REASON_CODES, ...LEGACY_REASON_CODES].includes(plan.reason_code)) {
    problems.push(`not_applicable 需要有效的 reason_code（${REASON_CODES.join(" / ")}）`);
  }
  if (plan.applicability === "applicable" && !(Array.isArray(plan.sub_questions) && plan.sub_questions.length)) {
    problems.push("applicable 时 sub_questions 不能为空");
  }
  for (const field of ["reason_code", "archetype_name"]) {
    if (plan[field] === "null") problems.push(`${field} 写成了字符串 "null"，应为 JSON null`);
  }
  const allowed = new Set(allowedCodes);
  for (const code of named?.numbers.values() ?? []) allowed.add(code);
  // extra_cards ({code, name}, checked letter by letter) is how plans named other cards before 2026-11-30
  const extra = Array.isArray(plan.extra_cards) ? plan.extra_cards : [];
  const extraCodes = extra.map((c) => Number(c?.code)).filter(Number.isSafeInteger);
  const extraInfo = extraCodes.length ? (await engine("cards", { codes: extraCodes })).cards : [];
  for (const [i, c] of extra.entries()) {
    const info = (Array.isArray(extraInfo) ? extraInfo : []).find((x) => x?.code === Number(c?.code));
    const written = typeof c?.name === "string" && c.name.trim() ? `「${c.name.trim()}」` : "一张卡";
    // "not in the card database" only when the engine said so; a card the answer does not cover was not checked
    if (!Number.isSafeInteger(Number(c?.code)) || Number(c?.code) <= 0) {
      problems.push(`extra_cards[${i}] 没有有效的卡号`);
      plain.push(`另外用到的${written}没有写出有效的卡号`);
    } else if (info?.exists === false) {
      problems.push(`extra_cards[${i}] 卡号 ${c?.code} 不在卡库`);
      plain.push(`另外用到的${written}在 ygopro 的卡库里找不到`);
    } else if (info?.exists !== true) {
      problems.push(`extra_cards[${i}] 卡号 ${c?.code} 没有查到：引擎的查卡结果里没有这张卡`);
      plain.push(`另外用到的${written}没能在 ygopro 的卡库里查到（查卡没有返回这张卡）`);
    } else if (info.name !== c?.name) {
      problems.push(`extra_cards[${i}] 卡号 ${c?.code} 在卡库中名为「${info.name}」，与所写「${c?.name}」不一致`);
      plain.push(`另外用到的${written}和 ygopro 卡库里那个卡号的卡「${info.name}」对不上`);
    } else if (info.script === null && !needsNoScript(info)) {
      problems.push(`extra_cards[${i}]「${info.name}」在引擎里没有效果脚本`);
      plain.push(`另外用到的${written}在 ygopro 引擎里没有效果脚本`);
    } else allowed.add(info.code);
  }
  const branchProblems = new Map();
  const unknown = new Map();     // branch key -> card codes outside the allowed list
  for (const sq of plan.sub_questions || []) {
    if (!sq || typeof sq.id !== "string") { problems.push("sub_question 缺少 id"); continue; }
    if (sq.unrepresentable === "null") problems.push(`${sq.id}: unrepresentable 写成了字符串 "null"，应为 JSON null`);
    const branches = Array.isArray(sq.branches) ? sq.branches : [];
    if (!sq.unrepresentable && (branches.length < 1 || branches.length > 2)) problems.push(`${sq.id}: branches 需要 1–2 个`);
    for (const b of branches) {
      if (b?.assumption === "null") problems.push(`${sq.id}/${b?.id}: assumption 写成了字符串 "null"，应为 JSON null`);
      if (!b || typeof b.id !== "string") { problems.push(`${sq.id}: branch 缺少 id`); continue; }
      const bp = [];
      if (!b.scenario || typeof b.scenario !== "object") bp.push("缺少 scenario");
      if (!b.actions || typeof b.actions !== "object") bp.push("缺少 actions");
      const key = `${sq.id}/${b.id}`;
      const notFound = [];     // names this branch wrote that the card library did not give one usable card for
      const nameProblem = (name) => {
        const problem = named?.problems.get(name) || { text: `卡名「${name}」没有查到`, plain: `计划里写的卡名「${name}」没有查到` };
        bp.push(problem.text);
        if (!notFound.includes(problem.plain)) notFound.push(problem.plain);
      };
      for (const code of collectCodes(b.scenario, b.actions)) {
        if (allowed.has(code)) continue;
        if (typeof code === "string") { nameProblem(code); continue; }
        bp.push(`卡号 ${code} 不在允许的卡号列表中（题目中的卡、填充卡、相关卡、通用工具卡、机制示例卡；其他卡写卡名）`);
        if (!unknown.has(key)) unknown.set(key, new Set());
        unknown.get(key).add(code);
      }
      if (b.result_cards !== undefined && b.result_cards !== null) {
        if (!Array.isArray(b.result_cards) || b.result_cards.length > MAX_RESULT_CARDS) {
          bp.push(`result_cards 应为最多 ${MAX_RESULT_CARDS} 项的数组`);
        } else {
          for (const [i, item] of b.result_cards.entries()) {
            const code = Number(item?.card);
            if (typeof item?.card === "string" && !Number.isSafeInteger(code)) nameProblem(item.card);
            else if (!Number.isSafeInteger(code) || !allowed.has(code)) bp.push(`result_cards[${i}] 的卡号 ${item?.card} 不在允许的卡号列表中`);
            if (item?.controller !== undefined && item.controller !== 0 && item.controller !== 1) bp.push(`result_cards[${i}].controller 只能是 0 或 1`);
            if (item?.measure !== undefined && !validMeasure(item.measure, allowed)) {
              bp.push(`result_cards[${i}].measure 需要可读取的 stat。after 需指定卡、发动方，以及可核实的效果描述号或 null`);
            }
          }
        }
      }
      if (b.result_lp !== undefined && b.result_lp !== null && typeof b.result_lp !== "boolean") bp.push("result_lp 只能是 true 或 false");
      // selection check points (selectProbes.mjs): shape, the selection step they point at, candidate cards
      bp.push(...checkSelectProbes(b.select_probes, b.actions?.setup, allowed));
      if (notFound.length) branchPlain.set(key, notFound);
      if (bp.length) branchProblems.set(`${sq.id}/${b.id}`, [...new Set(bp)]);
    }
  }
  // Which cards those were, by the engine's own names (one lookup). What is known about each card after it:
  // its name, that the engine's database has no such card (exists: false), or nothing, because the lookup
  // failed or did not cover it. Only the second is "ygopro 卡库里没有" (2026-11-29 review: a lookup that timed
  // out read as cards the database does not have).
  const unknownCodes = [...new Set([...unknown.values()].flatMap((codes) => [...codes]))]
    .filter((code) => Number.isSafeInteger(code) && code > 0);
  const looked = new Map();
  if (unknownCodes.length) {
    try {
      const response = await engine("cards", { codes: unknownCodes });
      for (const card of Array.isArray(response?.cards) ? response.cards : []) {
        if (Number.isSafeInteger(card?.code) && typeof card.exists === "boolean") looked.set(card.code, card);
      }
    } catch { /* the names are a courtesy; the check result stands without them */ }
  }
  for (const [key, codes] of unknown) branchPlain.set(key, [...(branchPlain.get(key) || []), unregisteredCardsText([...codes], looked)]);
  return { problems, branchProblems, plain: [...new Set(plain)], branchPlain };
}

// "用到了没有登记的卡：「A」、「B」、另外 1 张 ygopro 卡库里没有的卡、1 张没查到卡名的卡". `looked`: code -> the engine's
// answer for that card ({ exists, name }); a code without an entry was not looked up successfully.
export function unregisteredCardsText(codes, looked = new Map()) {
  const named = [];
  let absent = 0;
  let unchecked = 0;
  for (const code of codes) {
    const card = looked.get(code);
    if (card?.exists === true && typeof card.name === "string" && card.name) named.push(`「${card.name}」`);
    else if (card?.exists === false) absent += 1;
    else unchecked += 1;
  }
  const more = named.length > 3 ? `等 ${named.length} 张` : "";
  const parts = [named.length ? `${named.slice(0, 3).join("、")}${more}` : "",
    absent ? `${absent} 张 ygopro 卡库里没有的卡` : "",
    unchecked ? `${unchecked} 张没查到卡名的卡` : ""].filter(Boolean);
  if (parts.length > 1 && named.length) parts[1] = `另外 ${parts[1]}`;
  return `用到了没有登记的卡：${parts.join("、")}`;
}

function compactDecision(d) {
  if (!d || typeof d !== "object") return null;
  // announce_card values are core filter opcodes, not card candidates.
  const declarable = d.kind === "announce_number" ? { values: d.values }
    : d.kind === "announce_race" || d.kind === "announce_attrib" ? { available: d.available, count: d.count } : {};
  return { kind: d.kind, player: d.player, phase: d.phase, timing: d.timing?.at || undefined, turn: d.turn,
    hint: d.hint?.text || null,
    card: d.card || undefined, desc_text: d.desc_text || undefined, ...declarable,
    options: (d.options || []).slice(0, 40).map((o) => ({ cmd: o.cmd, card: o.card, name: o.name, controller: o.controller,
      from: o.from, seq: o.seq, desc: o.desc, desc_text: o.desc_text, forced: o.forced, position: o.position,
      place: o.place, selected: o.selected })) };
}

// Additional context is copied as engine metadata, never interpreted as a default
// answer. Keep the legacy projection above unchanged: it defines the existing
// feedback allowance, which this context must share with the optional replay.
function decisionContext(d) {
  if (!d || typeof d !== "object") return {};
  const context = {};
  for (const key of ["in_activation", "in_resolution"]) {
    if (typeof d[key] === "boolean") context[key] = d[key];
  }
  // desc: the number of a yes/no question (96: 是否使用[卡名]的效果代替破坏？), so that a repaired check point can name it
  for (const key of ["chain_links", "count", "min", "max", "desc"]) {
    if (Number.isSafeInteger(d[key]) && d[key] >= 0) context[key] = d[key];
  }
  if (d.hint && typeof d.hint === "object") {
    for (const key of ["id", "hint_type", "player"]) {
      if (Number.isSafeInteger(d.hint[key]) && d.hint[key] >= 0) {
        context[key === "hint_type" ? key : `hint_${key}`] = d.hint[key];
      }
    }
  }
  return context;
}

// Match buildRepairInput: the diagnostic JSON and replay are sent separately, without
// serializing the replay a second time as an escaped JSON string.
function failureFeedbackTokens(value) {
  const { replay = "", ...diagnostic } = value;
  return estimateTokens(`${JSON.stringify(diagnostic)}\n${replay}`);
}

function fitFailureReplay(diagnostic, replay, budget) {
  if (!replay || failureFeedbackTokens(diagnostic) >= budget) return diagnostic;
  if (failureFeedbackTokens({ ...diagnostic, replay }) <= budget) return { ...diagnostic, replay };
  const chars = Array.from(replay);
  const excerpt = (count) => {
    const head = Math.floor(count * 0.375);
    const tail = count - head;
    return `${chars.slice(0, head).join("")}\n…（回放节选，完整过程保留在引擎记录）…\n${tail ? chars.slice(-tail).join("") : ""}`;
  };
  let low = 0, high = chars.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (failureFeedbackTokens({ ...diagnostic, replay: excerpt(mid) }) <= budget) low = mid;
    else high = mid - 1;
  }
  const fitted = low ? excerpt(low) : "";
  return fitted && failureFeedbackTokens({ ...diagnostic, replay: fitted }) <= budget
    ? { ...diagnostic, replay: fitted } : diagnostic;
}

export function compactFailure(sq, b) {
  const r = b.engine;
  const failure = { sub_question: sq.id, branch: b.id };
  if (b.planProblems) return { ...failure, reason_code: "invalid_input", problems: b.planProblems };
  failure.reason_code = r?.reason_code || r?.status;
  if (r?.errors) failure.problems = r.errors;
  const f = r?.failure;
  if (f) {
    failure.failure = { reason: f.reason, step: f.step, step_spec: f.step_spec, detail: f.detail };
    if (f.decision) failure.decision = compactDecision(f.decision);
  }
  if (r?.probes) failure.probes = r.probes.map((p) => ({ result: p.result, card_level_only: p.card_level_only || undefined }));
  const replay = replayExcerpt(r?.rendered_zh);
  if (replay) failure.replay = replay;
  // The old projection is the per-result envelope. Spend its replay allowance on
  // exact failure/probe identity first, then optional progress; do not append a
  // second copy of the successful setup prefix or the full engine state.
  const budget = failureFeedbackTokens(failure);
  const diagnostic = { ...failure };
  delete diagnostic.replay;
  const actual = reproductionFailure(b);
  let currentDecision = f?.decision;
  if (actual) {
    const rejected = actual.reason === "engine_rejected_response" ? actual.last_decision : null;
    const step = Number.isSafeInteger(actual.step) ? actual.step
      : Number.isSafeInteger(rejected?.step) ? rejected.step : undefined;
    const spec = Object.hasOwn(actual, "step_spec") ? actual.step_spec
      : rejected && step !== undefined ? b.actions?.setup?.[step] : undefined;
    diagnostic.reason_code = r?.reason_code || "action_mismatch";
    diagnostic.failure = { reason: actual.reason, step, step_spec: spec, detail: actual.detail,
      ...(Array.isArray(actual.probes) ? { probes: actual.probes } : {}) };
    currentDecision = actual.decision || rejected?.decision;
    const decision = compactDecision(currentDecision);
    if (decision) diagnostic.decision = decision;
  }
  if (Array.isArray(r?.probes)) diagnostic.probes = r.probes.map((p, index) => ({
    index: Number.isSafeInteger(p?.index) ? p.index : index,
    result: p?.result,
    ...(Number.isSafeInteger(p?.after) ? { after: p.after } : {}),
    ...(p?.player === 0 || p?.player === 1 ? { player: p.player } : {}),
    ...(typeof p?.decision_kind === "string" ? { decision_kind: p.decision_kind } : {}),
    ...(typeof p?.at === "string" ? { at: p.at } : {}),
    ...(p?.target && typeof p.target === "object" ? { target: Object.fromEntries(
      ["card", "cmd", "desc", "controller", "from", "seq"].filter((key) => p.target[key] !== undefined)
        .map((key) => [key, p.target[key]])) } : {}),
    ...(typeof p?.until === "string" ? { until: p.until } : {}),
    ...(p?.interval && typeof p.interval === "object" ? { interval: {
      end: p.interval.end, completed: p.interval.completed,
      ...(Number.isSafeInteger(p.interval.log_index) ? { log_index: p.interval.log_index } : {}),
    } } : {}),
    ...(p?.card_level_only ? { card_level_only: true } : {}),
  }));
  if (diagnostic.decision && currentDecision) {
    const enriched = { ...diagnostic, decision: { ...diagnostic.decision, ...decisionContext(currentDecision) } };
    if (failureFeedbackTokens(enriched) <= budget) diagnostic.decision = enriched.decision;
  }
  const total = b.actions?.setup?.length;
  if (Number.isSafeInteger(r?.setup_consumed) && Number.isSafeInteger(total)
      && r.setup_consumed >= 0 && r.setup_consumed <= total) {
    const progress = { setup_consumed: r.setup_consumed, setup_total: total,
      ...(Number.isSafeInteger(diagnostic.failure?.step) ? { next_step: diagnostic.failure.step } : {}) };
    if (failureFeedbackTokens({ ...diagnostic, progress }) <= budget) diagnostic.progress = progress;
  }
  // Essential diagnostics can exceed a legacy result that supplied neither a
  // decision nor a replay (notably MSG_RETRY). Keep that missing failure scene;
  // optional progress and extra replay never expand the old envelope.
  return fitFailureReplay(diagnostic, replay, budget);
}

// The engine's own Chinese replay of a failed branch for the repair round (plannerPrompt.mjs puts it in
// its own section): which steps matched which decisions and which windows were passed. The header,
// version line and disclaimer are dropped; a long replay keeps its beginning and its end.
const REPLAY_HEAD_CHARS = 1500;
const REPLAY_TAIL_CHARS = 2500;
export function replayExcerpt(rendered) {
  if (typeof rendered !== "string" || !rendered.trim()) return "";
  const text = rendered.replace(/\r\n?/gu, "\n").split("\n")
    .filter((line) => !/^(【引擎复现】|版本：|实验性功能，未经评测)/u.test(line.trim()))
    .join("\n").trim();
  const chars = Array.from(text);
  if (chars.length <= REPLAY_HEAD_CHARS + REPLAY_TAIL_CHARS) return text;
  const omitted = chars.length - REPLAY_HEAD_CHARS - REPLAY_TAIL_CHARS;
  return `${chars.slice(0, REPLAY_HEAD_CHARS).join("")}\n…（中间省略 ${omitted} 字）…\n${chars.slice(-REPLAY_TAIL_CHARS).join("")}`;
}

function summarizeEngine(r) {
  return { status: r.status, reason_code: r.reason_code, failure: r.failure ? { reason: r.failure.reason, step: r.failure.step } : null };
}

/**
 * @param question     the question text (only ever sent to the planner model, never to the engine)
 * @param identity     identityFromCardResolution(...) of the main answer's resolution
 * @param cardsById    Map CID -> card record of the same data snapshot the main answer used
 * @param cidMap       { CID: passcode }
 * @param catalog      cardCatalog(all cards of that snapshot) or null: where a card the plan refers to by name
 *                     is looked up (without it only the engine's own exact Chinese names are)
 * @param engine       async (op, body) -> engine response object for that op
 * @param modelCall    async ({stage, model, instructions, input, reasoningEffort, maxOutputTokens, maxInputTokens})
 *                     -> {status, incomplete, outputText, usage, costUsd, ms, cacheHit}
 * @param clock        () -> ms since the request started (timings are reported on that axis)
 * @param conclusion   null (no conclusion sentence) or { enabled, model, effort, maxOutput, timeoutMs }
 *                     (conclusion.mjs CONCLUSION_MODEL / conclusionConfigFromEnv); the call goes through
 *                     the same modelCall, so it is charged and timed with the reproduction
 */
// A card the engine may run without a script: a vanilla (non-pendulum) monster or a token.
// The cards a scenario places face-up on the field (monsters, Spells and Traps, the Field Zone, the Pendulum Zones).
export function faceUpFieldCodes(scenario) {
  const codes = [];
  for (const player of Array.isArray(scenario?.players) ? scenario.players : []) {
    if (!player || typeof player !== "object") continue;
    for (const zone of ["mzone", "szone"]) {
      for (const slot of Array.isArray(player[zone]) ? player[zone] : []) {
        if (slot && typeof slot.position === "string" && slot.position.startsWith("faceup")) codes.push(slot.code);
      }
    }
    if (player.fzone && player.fzone.position === "faceup") codes.push(player.fzone.code);
    for (const slot of Array.isArray(player.pzone) ? player.pzone : []) if (slot) codes.push(slot.code);
  }
  return codes.filter(Number.isSafeInteger);
}

// A branch the step driver asked to have rebuilt without saying why (stepLoop.mjs "rebuild").
const REBUILD_NO_REASON = "逐步作答时判断：这块局面怎么选都走不到题目说的情况";

function needsNoScript(fact) {
  const types = Array.isArray(fact?.types) ? fact.types : [];
  return types.includes("衍生物") || (types.includes("怪兽") && types.includes("通常") && !types.includes("灵摆"));
}

export async function runEngineReproduction({ question, identity, cardsById, cidMap, catalog = null, engine, modelCall,
  planner = DEFAULT_PLANNER, stepper = DEFAULT_STEPPER, includeOfficialQa = false, clock = () => 0, conclusion = null,
  timeLimitMs = DEFAULT_TIME_LIMIT_MS, record: base = {} }) {
  // single decisions are answered after the plan (stepLoop.mjs) unless that is switched off; the planner is told so
  const stepping = stepper?.enabled !== false && Number(stepper?.maxTurns ?? DEFAULT_STEPPER.maxTurns) > 0;
  const instructions = plannerInstructions(stepping);
  const record = { ...base, text: question, promptVersion: instructions.version, planner, includeOfficialQa,
    plannerCalled: false, identity, plannerContext: [], modelUsage: [],
    timings: { startedAtMs: clock(), plannerMs: 0, repairMs: 0, stepMs: 0, engineMs: 0, conclusionMs: 0 } };
  // The time limit (DEFAULT_TIME_LIMIT_MS), on the caller's clock from the start of this reproduction.
  const limitMs = Number(timeLimitMs) > 0 ? Number(timeLimitMs) : 0;
  const left = () => (limitMs ? limitMs - (clock() - record.timings.startedAtMs) : Infinity);
  const cut = new Set();                // what the limit kept from being done (record.timeLimit.cut)
  const timeLimitError = (cause) => Object.assign(new Error("engine_repro_time_limit"),
    { code: "engine_repro_time_limit", ...(cause ? { cause } : {}) });
  // Wait for a call no longer than the limit allows. The call is not cancelled here (its own timeout ends it);
  // whatever it brings after the limit is dropped.
  const beforeLimit = (promise) => {
    const ms = left();
    if (ms === Infinity) return promise;
    promise.catch(() => null);
    if (ms <= 0) return Promise.reject(timeLimitError());
    let timer;
    const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(timeLimitError()), ms); timer.unref?.(); });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  };
  // the timeout a call is given: its own, or what the limit leaves after `reserve`
  const callTimeout = (own, reserve = 0) => (limitMs ? Math.max(1000, Math.min(own, left() - reserve)) : own);
  // with a limit, a call that timed out ran into it (its timeout was what the limit left)
  const limitFailure = (error) => (limitMs && (isTimeLimit(error) || error?.name === "TimeoutError" || error?.name === "AbortError")
    ? (isTimeLimit(error) ? error : timeLimitError(error)) : error);
  const closing = Boolean(conclusion) && conclusion.enabled !== false;
  // The conclusion sentence (conclusion.mjs) only for a question with engine observations; it never fails
  // the reproduction. Its time and cost are the engine section's own (timings.conclusionMs, modelUsage).
  const addConclusion = async () => {
    const status = record.summary.status;
    if (status !== STATUS.OK && status !== STATUS.PARTIAL) {
      record.conclusion = { status: "skipped", reason: "not_reproduced" };
      return;
    }
    let digest;
    let input;
    try {
      digest = engineReproDigest(record);
      input = early ? buildConclusionInput({ question, digest, accounts: engineAccounts(record, digest) }) : null;
    } catch (error) {
      // a fault while building the sentence's input never fails the reproduction
      record.conclusion = { status: "failed", error: `conclusion_internal_error:${String(error?.message || error).slice(0, 80)}` };
      return;
    }
    if (digest.directMeasure) {
      record.conclusion = { status: "skipped", reason: "direct_measure" };
      return;
    }
    // written while the model was looking at the runs (startEarlyConclusion), from an input the looks left as it was
    if (early && early.input === input) {
      record.conclusion = await early.promise;
      record.conclusionEarly = true;
      return;
    }
    // the sentence is the last thing written: without the time for it, the section lists the engine's observations
    if (closing && left() < CONCLUSION_MIN_MS) {
      record.conclusion = { status: "skipped", reason: "time_limit" };
      cut.add("closing_sentence");
      return;
    }
    record.conclusion = await runConclusion(digest);
  };
  // One call for the sentence; never rejects. Its time and cost are recorded whether or not its result is used.
  const runConclusion = async (digest) => {
    const t0 = clock();
    let result;
    try {
      result = await writeConclusion({ question, digest, accounts: engineAccounts(record, digest), modelCall,
        config: limitMs ? { ...conclusion, timeoutMs: callTimeout(Number(conclusion.timeoutMs) || 20_000, 300) } : conclusion });
    } catch (error) {
      // writeConclusion records every call outcome itself; this only catches a fault while building its input
      result = { status: "failed", error: `conclusion_internal_error:${String(error?.message || error).slice(0, 80)}` };
    } finally {
      record.timings.conclusionMs += clock() - t0;
    }
    if (result.responded) {
      record.modelUsage.push({ stage: "conclusion", inputTokensEstimate: result.inputTokensEstimate ?? null,
        inputTokens: result.usage?.inputTokens ?? null, outputTokens: result.usage?.outputTokens ?? null,
        costUsd: Number.isFinite(result.costUsd) ? result.costUsd : null });
    }
    return result;
  };
  // The sentence and the model's look at the runs need the same thing, the replay; one after the other they cost
  // their seconds twice (the owner, 2026-12-04: one minute for everything). So the sentence is started when the
  // looks are, from the record as it stands. A look that changes nothing (`done`) leaves the sentence's input as
  // it was, and the sentence is ready when the looks end. A look that changed something (an answer, a mark, a
  // rewrite) changes that input: the early sentence is dropped and one is written from what stands then.
  let early = null;                     // { input, promise }
  const startEarlyConclusion = () => {
    if (!closing || left() < CONCLUSION_MIN_MS) return;
    try {
      nameUsedCards();
      record.summary = aggregateQuestion(record);
      if (record.summary.status !== STATUS.OK && record.summary.status !== STATUS.PARTIAL) return;
      const digest = engineReproDigest(record);
      if (digest.directMeasure) return;
      const input = buildConclusionInput({ question, digest, accounts: engineAccounts(record, digest) });
      if (early?.input === input) return;
      early = { input, promise: runConclusion(digest) };
    } catch {
      // nothing is started early; the sentence is written at the end, where a fault is recorded
    }
  };
  // Names of the cards the planner was offered besides the question's own (tool cards, related cards). The
  // record keeps the ones its plan uses, so a check point for a card the engine never listed still has a name.
  let offeredNames = new Map();
  const nameUsedCards = () => {
    const used = new Set();
    for (const sq of record.subQuestions || []) {
      for (const b of sq.branches || []) {
        for (const code of collectCodes(b.scenario, b.actions)) used.add(code);
        for (const card of b.resultCards || []) used.add(card.card);
        for (const probe of b.selectProbes || []) for (const item of probe.candidates || []) used.add(item.card);
      }
    }
    const names = [...used].filter((code) => offeredNames.has(code)).map((code) => [code, offeredNames.get(code)]);
    if (names.length) record.cardNames = Object.fromEntries(names);
  };
  const finish = async () => {
    nameUsedCards();
    record.summary = aggregateQuestion(record);
    if (conclusion) await addConclusion();
    if (cut.size) record.timeLimit = { ms: limitMs, cut: [...cut] };
    record.rendered = renderQuestion(record, record.summary);
    record.timings.finishedAtMs = clock();
    return record;
  };
  // engineMs is wall time spent waiting on the engine (parallel calls in one phase count once).
  const enginePhase = async (fn) => {
    const t0 = clock();
    try { return await fn(); } finally { record.timings.engineMs += clock() - t0; }
  };
  const timedEngine = (op, body) => enginePhase(() => beforeLimit(engine(op, body)));
  // A planning call (the plan, or its rewrite): it has to leave the time for its replay.
  const timedModel = async (opts) => {
    const t0 = clock();
    try {
      if (left() <= REPLAY_RESERVE_MS + 1000) throw timeLimitError();
      const result = await beforeLimit(modelCall(limitMs ? { ...opts, timeoutMs: callTimeout(opts.timeoutMs ?? 120_000, REPLAY_RESERVE_MS) } : opts));
      record.modelUsage.push({ stage: opts.stage, inputTokensEstimate: record.plannerContext.at(-1).inputTokensEstimate,
        inputTokens: result.usage?.input_tokens ?? null, outputTokens: result.usage?.output_tokens ?? null,
        costUsd: Number.isFinite(result.costUsd) ? result.costUsd : null });
      return result;
    } catch (raised) {
      const error = limitFailure(raised);
      if (error && typeof error === "object") error.engineReproRecord = record;
      throw error;
    } finally {
      record.timings[opts.stage === "repair" ? "repairMs" : "plannerMs"] += clock() - t0;
    }
  };
  // the planner's calls are retried once after a transient provider error (modelCalls.mjs retryTransient)
  const modelOpts = (stage, input) => ({ stage, model: planner.model, instructions: instructions.text, input,
    reasoningEffort: planner.effort, maxOutputTokens: planner.maxOutput, maxInputTokens: planner.maxInput, retryTransient: true });

  // A question that names no card (a rule, a mechanism, a whole class of cards) goes to the planner all the
  // same: it chooses example cards itself and says which (2026-11-30; until then such a question ended here as
  // 不适用 / no_card_mentioned). A name the main answer's resolution could not place goes to the planner as it
  // was written: the planner may refer to the card it is sure of by its official name, and says so in its
  // assumptions (until then one such name ended the whole reproduction as 未复现 / identity).
  //
  // Before anything is planned, such a name is first looked up in the engine's own card library by that exact
  // name (2026-12-16), when the main answer's card list has no card of that name at all and the main answer did
  // not find several candidates for it. A name that is exactly one card this engine can run becomes a card of
  // the question like the others: the planner gets its printed data and the engine's text from the start.
  // MyCard's pre-release cards are such cards: the engine carries them, the main answer's list only has released
  // cards. Until then the planner got the bare name, and the card's text only one failed plan later.
  const unplacedNames = [...new Set(identity.unresolved.map((m) => m.input).filter(Boolean))];
  if (unplacedNames.length) record.unresolvedNames = unplacedNames;
  const unmapped = identity.resolved.filter((c) => !cidMap[c.cid]);
  if (unmapped.length) {
    const names = unmapped.map((c) => `CID ${c.cid}（${cardsById.get(c.cid)?.name || "?"}）无卡号`);
    // Structured for the short section: the cards the CID -> passcode map has no entry for (`unmapped`: no
    // ygopro card number is known for them; whether ygopro has the card was not asked).
    record.preStatus = { status: STATUS.FAIL, reason: "identity", detail: `无法确认身份：${names.join("、")}`,
      unresolved: [], unmapped: unmapped.map((c) => cardsById.get(c.cid)?.name || `CID ${c.cid}`) };
    return finish();
  }

  // planner context: engine facts by passcode + the main answer's card text by CID
  const mapped = identity.resolved.map((c) => cidMap[c.cid]);
  // the name asked for -> how the question wrote it. A name the main answer knows as a pre-release card is asked
  // for as MyCard's database writes it (the library only finds a name written exactly its way), then as written.
  const askedNames = new Map();
  for (const m of identity.unresolved) {
    if (!m?.input || m.ambiguous === true || (catalog && catalog.find(m.input).length)) continue;
    for (const name of new Set([m.libraryName, m.input].filter(Boolean))) {
      if (!askedNames.has(name)) askedNames.set(name, new Set());
      askedNames.get(name).add(m.input);
    }
  }
  const libraryCards = [];            // [{ written: [names], code, text }], one entry per card
  const alsoWritten = new Map();      // index in identity.resolved -> names that turned out to be that card
  if (askedNames.size) {
    let found = [];
    try {
      found = (await enginePhase(() => beforeLimit(lookUpCardNames([...askedNames.keys()], { catalog: null, cidMap, engine })))).cards;
    } catch (error) {
      if (isTimeLimit(error)) throw error;
      // the names stay unplaced, as before this lookup
    }
    const placed = new Set();
    for (const card of found) {
      for (const written of askedNames.get(card.written) || []) {
        if (placed.has(written)) continue;   // found under the library's name already
        placed.add(written);
        const known = mapped.indexOf(card.code);
        const same = libraryCards.find((entry) => entry.code === card.code);
        if (known >= 0) alsoWritten.set(known, [...(alsoWritten.get(known) || []), written]);
        else if (same) same.written.push(written);
        else libraryCards.push({ written: [written], code: card.code, text: card.text });
      }
    }
  }
  const placedNames = new Set([...libraryCards.flatMap((card) => card.written), ...[...alsoWritten.values()].flat()]);
  const needsExamples = !identity.resolved.length && !libraryCards.length;
  const unresolvedNames = unplacedNames.filter((name) => !placedNames.has(name));
  if (needsExamples && !unresolvedNames.length) record.cardless = true;
  if (unresolvedNames.length) record.unresolvedNames = unresolvedNames;
  else delete record.unresolvedNames;
  // the cards found in the engine's library by name follow the main answer's cards
  let codes = [...mapped, ...libraryCards.map((card) => card.code)];
  // the example cards go to the planner only when the question itself names no card it can use
  let [factsResponse, relatedResponse, toolCards, mechanismCards] = await enginePhase(() => Promise.all([
    codes.length ? engine("cards", { codes }) : { cards: [] }, codes.length ? engine("related", { codes }) : { related: [] },
    toolCardsFor(engine), needsExamples ? mechanismCardsFor(engine) : []]));
  // A released card MyCard has not converted yet: an official code with no script, and the engine names
  // the pre-release code of the same card that has one (its "twin"). That code is the one that runs.
  const twins = factsResponse.cards.map((f) => (f?.exists && f.script === null && Number.isSafeInteger(f.twin) ? f.twin : null));
  if (twins.some((twin) => twin !== null)) {
    codes = codes.map((code, i) => twins[i] ?? code);
    [factsResponse, relatedResponse] = await enginePhase(() => Promise.all([
      engine("cards", { codes }), engine("related", { codes })]));
  }
  const facts = factsResponse.cards;
  const missing = identity.resolved.map((c, i) => ({ cid: c.cid, code: codes[i] })).filter((_, i) => facts[i]?.exists === false);
  if (missing.length) {
    // the passcode is not in this engine build's card pool (the CID map was made against another build)
    const name = (cid) => cardsById.get(cid)?.name;
    record.preStatus = { status: STATUS.FAIL, reason: "identity",
      detail: `无法确认身份：${missing.map((m) => `CID ${m.cid}（${name(m.cid) || "?"}）的卡号 ${m.code} 不在引擎卡库`).join("、")}`,
      // `notInEngine`: the engine itself said its card database has no card with that number
      unresolved: [], unmapped: [], notInEngine: missing.map((m) => name(m.cid) || `CID ${m.cid}`) };
    return finish();
  }
  // MyCard often lists a released card before it has a script; the engine then reports "script": null. Only a
  // vanilla monster or a token needs no script, any other card would run as a card without effects.
  const unscripted = identity.resolved.map((c, i) => ({ cid: c.cid, code: codes[i], fact: facts[i] }))
    .filter(({ fact }) => fact.script === null && !needsNoScript(fact));
  if (unscripted.length) {
    const name = (m) => m.fact.name || cardsById.get(m.cid)?.name || `CID ${m.cid}`;
    record.preStatus = { status: STATUS.FAIL, reason: "no_script",
      detail: `没有脚本：${unscripted.map((m) => `CID ${m.cid}（${name(m)}）的卡号 ${m.code} 在引擎里没有效果脚本`).join("、")}`,
      noScript: unscripted.map(name) };
    return finish();
  }
  const cards = identity.resolved.map((c, i) => {
    const raw = cardsById.get(c.cid) || {};
    return { code: codes[i], cid: c.cid, engineName: facts[i].name, engine: facts[i],
      mentionedAs: alsoWritten.has(i) ? [...(c.mentionedAs || []), ...alsoWritten.get(i)] : c.mentionedAs,
      effectText: raw.effectText || "", pendulumEffectText: raw.pendulumEffectText || "" };
  });
  // a card from the engine's library has no entry in the main answer's card list: its text is the engine's
  libraryCards.forEach((card, j) => {
    const i = identity.resolved.length + j;
    cards.push({ code: codes[i], cid: null, engineName: facts[i].name, engine: facts[i], mentionedAs: card.written,
      effectText: String(card.text || "").replace(/\s*\r?\n\s*/gu, " ").trim(), pendulumEffectText: "", fromEngineLibrary: true });
  });
  record.cards = cards.map((c, i) => ({ code: c.code, ...(c.fromEngineLibrary ? { fromEngineLibrary: true } : { cid: c.cid }),
    engineName: c.engineName, mentionedAs: c.mentionedAs,
    ...(typeof facts[i].script === "string" ? { script: facts[i].script } : {}),
    ...(twins[i] !== null ? { twinOf: mapped[i] } : {}) }));
  const relatedCards = relatedResponse.related;
  record.relatedRefs = relatedCards.map((e) => ({ ref: e.ref, kind: e.kind, total: e.total ?? e.cards.length, shown: e.cards.length }));
  // The related cards' texts, for the planner to choose among them with (2026-12-04: a card it took from such a
  // list by name alone kept the question's effect from being activated). One card-data request; when it fails
  // the cards are listed without text, as they were.
  const relatedTexts = new Map();
  const relatedCodes = [...new Set(relatedCards.flatMap((e) => e.cards.map((c) => c.code)))].filter(Number.isSafeInteger);
  if (relatedCodes.length) {
    try {
      const response = await timedEngine("cards", { codes: relatedCodes, with_text: true });
      for (const fact of Array.isArray(response?.cards) ? response.cards : []) {
        if (fact?.exists !== true || typeof fact.text !== "string" || needsNoScript(fact)) continue;
        const text = fact.text.replace(/\s*\r?\n\s*/g, " ").trim();
        if (text) relatedTexts.set(fact.code, text);
      }
    } catch {
      relatedTexts.clear();
    }
  }
  offeredNames = new Map([...toolCards, ...mechanismCards, ...relatedCards.flatMap((e) => e.cards)]
    .filter((card) => Number.isSafeInteger(card?.code) && typeof card.name === "string" && card.name)
    .map((card) => [card.code, card.name]));
  const allowed = [...codes, ...FILLER_CARDS.map((c) => c.code), ...TOOL_CARD_CODES, ...mechanismCards.map((c) => c.code),
    ...relatedCards.flatMap((e) => e.cards.map((c) => c.code))];
  const contextOptions = { question, cards, relatedCards, toolCards, mechanismCards, unresolvedNames, includeOfficialQa,
    maxInput: planner.maxInput, instructions: instructions.text, relatedTexts };
  // The cards plans referred to by name and the card library found (first plan and repair): allowed from then
  // on, named in the record, and given to the repair round with their engine text.
  const namedCards = new Map();          // card number -> { written, code, name, ..., text }
  const lookUp = async (written) => {
    const named = await lookUpCardNames(planCardNames(written), { catalog, cidMap, engine: timedEngine });
    for (const card of named.cards) {
      if (!namedCards.has(card.code)) namedCards.set(card.code, card);
      offeredNames.set(card.code, card.name);
    }
    for (const code of namedCards.keys()) named.numbers.set(`#${code}`, code);   // keeps earlier finds allowed
    if (namedCards.size) record.namedCards = [...namedCards.values()].map(({ written: as, code, name }) => ({ written: as, code, name }));
    return named;
  };
  const planned = preparePlannerContext(contextOptions);
  record.plannerContext.push(planned.context);
  // Which cards' texts a planner call was sent: the question's own cards always, and what stayed in its context
  // (related cards with text, example and tool cards). A branch remembers the set of the call that wrote it;
  // a card with effects that it put into its duel without that text is confirmed with the model before the
  // branch's result is used (stepLoop.mjs stepConfirm).
  const seenTexts = new WeakMap();
  const shownOf = (context, more = []) => new Set([...cards.map((c) => c.code), ...(context.relatedTextCodes || []),
    ...(context.textCodes || []), ...more]);
  let currentShown = shownOf(planned.context);

  // All branches in parallel (each is an independent duel on the engine service).
  const runBranches = async (branches = record.subQuestions.flatMap((sq) => sq.branches), repairing = false) => {
    const jobs = branches.filter((b) => !b.planProblems);
    for (const b of branches) if (b.planProblems) b.engine = null;
    if (!jobs.length) return;
    const results = await enginePhase(() => Promise.allSettled(jobs.map((b) =>
      beforeLimit(engine("reproduce", { scenario: b.scenario, actions: b.actions })))));
    jobs.forEach((b, i) => {
      const reply = results[i];
      if (reply.status === "fulfilled") b.engine = reply.value.result;
      else if (repairing) b.engine = { status: "not_reproduced", reason_code: "engine_error" };
      else throw reply.reason;
    });
    await readSelections(jobs);
  };
  // The branches' selection check points (select_probes, never sent to the engine): what the engine offered at
  // the marked selections, read from its decision record, with the printed card data of every card named there
  // (one card-data request for the whole phase; without it the lists still name the cards).
  const readSelections = async (branches) => {
    for (const b of branches) if (!b.selectProbes?.length && b.selectProbeResults) delete b.selectProbeResults;
    const probed = branches.filter((b) => b.selectProbes?.length);
    if (!probed.length) return;
    const codes = selectProbeCodes(probed);
    let facts = new Map();
    let factsUnavailable = false;
    if (codes.length) {
      try {
        const response = await timedEngine("cards", { codes });
        facts = new Map((Array.isArray(response?.cards) ? response.cards : []).map((card) => [Number(card?.code), card]));
      } catch {
        factsUnavailable = true;
      }
    }
    for (const b of probed) b.selectProbeResults = evaluateSelectProbes(b, { facts, factsUnavailable });
  };
  const adoptPlan = async (written) => {
    const named = await lookUp(written);
    const plan = withCardNumbers(written, named.numbers);
    const check = await checkPlan(plan, allowed, timedEngine, named);
    record.plan = plan;
    record.planProblems = check.problems;
    record.subQuestions = (plan.sub_questions || []).map((sq) => ({ id: sq.id, quoted_span: sq.quoted_span,
      unrepresentable: sq.unrepresentable || null,
      branches: (sq.unrepresentable ? [] : (sq.branches || [])).map((b) => {
        const selectProbes = normalizeSelectProbes(b.select_probes);
        return { id: b.id, assumption: b.assumption || null,
          observe: b.observe || null, resultCards: normalizeResultCards(b.result_cards),
          ...(b.result_lp === true ? { resultLp: true } : {}), ...expandPlanDefaults(b.scenario, b.actions),
          ...(selectProbes ? { selectProbes } : {}),
          planProblems: check.branchProblems.get(`${sq.id}/${b.id}`) || null,
          ...(check.branchPlain.get(`${sq.id}/${b.id}`) ? { planProblemsPlain: check.branchPlain.get(`${sq.id}/${b.id}`) } : {}) };
      }) }));
    for (const sq of record.subQuestions) for (const b of sq.branches) seenTexts.set(b, currentShown);
    return check;
  };
  const verifyArchetype = async (plan) => {
    if (plan.reason_code === "archetype_level" && plan.archetype_name) {
      record.archetypeVerified = (await timedEngine("setnames", { names: [plan.archetype_name] })).setnames[plan.archetype_name] === true;
    }
  };

  // Why a planner round gave no usable plan, kept for the short section's reason (concise.mjs):
  // truncated output, output that is not a JSON object, or plan-check problems.
  record.planFailures = [];
  const unparsed = (call, response) => ({ call,
    kind: response?.incomplete?.reason === "max_output_tokens" ? "truncated" : "not_json" });

  // Answers to the decisions a replay stopped at (stepLoop.mjs): for every branch whose engine result leaves a
  // decision to answer, the model is shown that decision and answers it; the replay runs again with the answer.
  // One budget of answers for the whole question. Whether a branch gets one is a mechanical test on the engine's
  // result (wantsTurn); an engine without the step interface (no result.pending) never does.
  let stepsLeft = stepper?.enabled === false ? 0 : Math.max(0, Number(stepper?.maxTurns ?? DEFAULT_STEPPER.maxTurns) || 0);
  const stepMaxMs = Number(stepper?.maxMs ?? DEFAULT_STEPPER.maxMs) || DEFAULT_STEPPER.maxMs;
  // What the time limit leaves for looks and answers. The closing sentence keeps its share, unless it is already
  // being written beside them (startEarlyConclusion): then a look comes before a sentence that may have to be
  // written again.
  const stepTimeLeft = () => left() - (closing && !early ? CONCLUSION_MIN_MS : 0);
  // The cards of a branch's duel with their texts. A card the plan took from a list by its name alone can be
  // what decides which choices the engine offers (a monster that keeps Spell Cards from targeting, a missing
  // activation condition), so the texts the planner was not given are read from the engine's card library:
  // one request per branch, kept for the question. Normal Monsters and tokens are named without text.
  const boardTexts = new Map();
  const cardTextsOf = async (b) => {
    const known = new Map(cards.map((c) => [c.code, { code: c.code, name: c.engineName,
      text: [c.effectText, c.pendulumEffectText ? `灵摆效果：${c.pendulumEffectText}` : ""].filter(Boolean).join(" ") }]));
    for (const card of namedCards.values()) if (!known.has(card.code)) known.set(card.code, { code: card.code, name: card.name, text: card.text || "" });
    // the related cards' texts were read for the planner already
    for (const code of relatedCodes) {
      if (!known.has(code) && offeredNames.has(code)) known.set(code, { code, name: offeredNames.get(code), text: relatedTexts.get(code) || "" });
    }
    const codes = [...new Set([...collectCodes(b.scenario, b.actions), ...(b.resultCards || []).map((c) => c.card)])];
    const missing = codes.filter((code) => !known.has(code) && !boardTexts.has(code));
    if (missing.length) {
      try {
        const response = await timedEngine("cards", { codes: missing, with_text: true });
        for (const fact of Array.isArray(response?.cards) ? response.cards : []) {
          if (!Number.isSafeInteger(fact?.code) || fact.exists !== true || typeof fact.name !== "string") continue;
          boardTexts.set(fact.code, { code: fact.code, name: fact.name,
            text: needsNoScript(fact) || typeof fact.text !== "string" ? "" : fact.text.replace(/\s*\r?\n\s*/g, " ").trim() });
        }
      } catch {
        // without the library the cards are still named (offeredNames)
      }
      for (const code of missing) if (!boardTexts.has(code)) boardTexts.set(code, null);
    }
    return codes.map((code) => known.get(code) || boardTexts.get(code)
      || (offeredNames.has(code) ? { code, name: offeredNames.get(code), text: "" } : null)).filter(Boolean);
  };
  // Every branch's own run is shown to the model once before its result is used (2026-12-04 evening: the model
  // that controls the engine sees what the engine did, always; until then only when one of the two findings
  // below turned up, which left 123 of 170 stored plans unseen). It is shown the engine's account, the board as
  // it stands, the texts of all the cards, and everything the replay settled without asking (stepLoop.mjs
  // stepFeedback), and says that this is what the question asks about, goes on, or goes back.
  // What is noted for the record beside that (read off the records; whether it matters is the model's call):
  //  - `skipped`: an activation the replay passed after the plan's last step, in a window no check point of the
  //    plan was looking at;
  //  - `unseen`: a card with effects that the scenario puts face-up on the field, that no step, check point or
  //    result card of the plan refers to, and whose text the planner was not sent (2026-12-04: a monster put
  //    there to meet a condition kept Spell Cards from targeting, and the question's effect was never offered).
  // The cards whose text the planner had not been sent are pointed out, with their texts, in that first prompt.
  const prepareConfirm = async (b) => {
    if (b.stepConfirm !== undefined || b.stepped || pendingOf(b.engine) === undefined) return;
    const seen = seenTexts.get(b);
    const unseen = seen ? (await cardTextsOf(b)).filter((card) => card.text && !seen.has(card.code)).map((card) => card.code) : [];
    if (unseen.length) b.stepUnseen = unseen;
    const standing = new Set(faceUpFieldCodes(b.scenario));
    const referred = new Set([...collectCodes(null, b.actions), ...(b.resultCards || []).map((c) => c.card),
      ...(b.selectProbes || []).flatMap((probe) => (probe.candidates || []).map((c) => c.card))]);
    const field = unseen.filter((code) => standing.has(code) && !referred.has(code));
    const skipped = unwatchedChances(b.engine).length > 0;
    b.stepConfirm = { look: true, ...(field.length ? { unseen: field } : {}), ...(skipped ? { skipped: true } : {}) };
  };
  const stepBranch = async (sq, b) => {
    let problems = [];
    while (stepsLeft > 0 && wantsTurn(b, pointsAtSomething)) {
      // the answer and the section wait for this: the calls of one question share a time allowance, and a look
      // or an answer that could not be back before the time limit is not started
      if (record.timings.stepMs >= stepMaxMs || stepTimeLeft() < STEP_MIN_MS) {
        b.stepStopped = "time_limit";
        cut.add(b.stepSeen || b.stepped ? "answers" : "look");
        return;
      }
      stepsLeft -= 1;
      const pending = pendingOf(b.engine);
      const cardTexts = await cardTextsOf(b);
      const names = new Map([...offeredNames, ...cardTexts.map((c) => [c.code, c.name])]);
      // the plan's assumptions as they stand (another branch's answer may have dropped one): the reply names them by number
      const assumptions = (Array.isArray(record.plan?.assumptions) ? record.plan.assumptions : [])
        .filter((text) => typeof text === "string" && text.trim());
      // how many more answers there can be: by the count, and by the time (the model is told, and says `last` in time)
      const turnsLeft = Math.max(1, Math.min(stepsLeft + 1, limitMs ? Math.floor(stepTimeLeft() / STEP_MIN_MS) : Infinity));
      const input = stepFeedback({ question, branch: b, cardTexts, names, turnsLeft, problems, assumptions });
      // (a duel that ended during the replay has no decision waiting: the run is shown all the same)
      const entry = { sub_question: sq.id, branch: b.id, decision: pending?.decision?.index ?? null, kind: pending?.decision?.kind ?? "duel_over",
        ...(b.stepConfirm && !b.stepConfirm.asked ? { confirm: { ...b.stepConfirm } } : {}) };
      if (b.stepConfirm) b.stepConfirm.asked = true;
      if (b.stepUnseen) b.stepUnseenShown = true;
      (record.steps ||= []).push(entry);
      const t0 = clock();
      let response;
      try {
        response = await beforeLimit(modelCall({ stage: "step", model: planner.model, instructions: STEP_INSTRUCTIONS, input,
          reasoningEffort: planner.effort, maxOutputTokens: Number(stepper?.maxOutput ?? DEFAULT_STEPPER.maxOutput),
          maxInputTokens: planner.maxInput, retryTransient: true,
          timeoutMs: callTimeout(Number(stepper?.callTimeoutMs ?? DEFAULT_STEPPER.callTimeoutMs), closing && !early ? CONCLUSION_MIN_MS : 0) }));
      } catch (raised) {
        // budget, rate limit, provider trouble or the time limit: the replay that already ran stays as it is
        const error = limitFailure(raised);
        entry.error = String(error?.code || error?.name || "step_failed").slice(0, 100);
        if (error?.message && error.message !== entry.error) entry.errorMessage = String(error.message).slice(0, 200);
        b.stepStopped = isTimeLimit(error) ? "time_limit" : "model_error";
        if (isTimeLimit(error)) cut.add(b.stepSeen || b.stepped ? "answers" : "look");
        return;
      } finally {
        record.timings.stepMs += clock() - t0;
      }
      record.modelUsage.push({ stage: "step", inputTokensEstimate: estimateTokens(`${STEP_INSTRUCTIONS}\n${input}`),
        inputTokens: response.usage?.input_tokens ?? null, outputTokens: response.usage?.output_tokens ?? null,
        costUsd: Number.isFinite(response.costUsd) ? response.costUsd : null });
      entry.text = String(response.outputText ?? "").slice(0, 2000);
      const parsed = parseStepReply(response.outputText);
      if (!parsed.reply) { entry.problems = parsed.problems; b.stepStopped = "unreadable_reply"; return; }
      // the model has seen this branch's run and said something about it
      b.stepSeen = true;
      const applied = applyStepReply(b, parsed.reply, { knownCodes: new Set(collectCodes(b.scenario, b.actions)),
        maxWatch: MAX_RESULT_CARDS, assumptions });
      if (applied.problems.length) entry.problems = applied.problems;
      // the model changed what the plan had assumed: the section shows the assumptions as they now are
      if (applied.unassumed?.length && Array.isArray(record.plan?.assumptions)) {
        record.plan.assumptions = record.plan.assumptions.filter((text) => !applied.unassumed.includes(text));
        entry.unassumed = applied.unassumed;
      }
      if (applied.assumed) {
        b.assumption = [b.assumption, applied.assumed].filter(Boolean).join("；");
        entry.assumed = applied.assumed;
      }
      problems = applied.problems;
      if (applied.rebuild) { b.stepRebuild = true; return; }
      if (applied.done && !applied.replay) { b.stepDone = true; return; }
      if (!applied.replay) continue;                       // an answer that could not be used: say why, ask again
      b.stepped = (b.stepped || 0) + 1;
      try {
        b.engine = (await timedEngine("reproduce", { scenario: b.scenario, actions: b.actions })).result;
      } catch (error) {
        b.engine = { status: "not_reproduced", reason_code: "engine_error" };
        b.stepStopped = isTimeLimit(error) ? "time_limit" : "engine_error";
        if (isTimeLimit(error)) cut.add("answers");
        return;
      }
      await readSelections([b]);
      if (applied.done) { b.stepDone = true; return; }
    }
    if (stepsLeft <= 0 && wantsTurn(b, pointsAtSomething)) b.stepStopped = "turn_limit";
  };
  const stepBranches = async () => {
    if (stepsLeft <= 0) return;
    await Promise.all((record.subQuestions || []).flatMap((sq) => (sq.branches || [])
      .filter((b) => b.engine && !b.planProblems).map(prepareConfirm)));
    const jobs = (record.subQuestions || []).flatMap((sq) => (sq.branches || [])
      .filter((b) => b.engine && !b.planProblems && wantsTurn(b, pointsAtSomething)).map((b) => stepBranch(sq, b)));
    if (!jobs.length) return;
    record.stepCalled = true;
    startEarlyConclusion();
    await Promise.all(jobs);
  };

  // call 1: plan
  record.plannerCalled = true;
  const r1 = await timedModel(modelOpts("plan", planned.input));
  record.planRaw = [{ call: "plan", status: r1.status, incomplete: r1.incomplete, text: r1.outputText }];
  let plan = null;
  let planLevelProblems = [];
  try { plan = parseJsonObject(r1.outputText); } catch (e) {
    planLevelProblems = [`输出不是完整的 JSON 对象（status=${r1.status}${r1.incomplete ? `, ${JSON.stringify(r1.incomplete)}` : ""}）：${e.message}`];
    record.planFailures.push(unparsed("plan", r1));
  }
  if (plan) {
    const firstCheck = await adoptPlan(plan);
    planLevelProblems = firstCheck.problems;
    if (planLevelProblems.length) record.planFailures.push({ call: "plan", kind: "check", problems: planLevelProblems, plain: firstCheck.plain });
    if (!planLevelProblems.length && plan.applicability === "applicable") {
      await runBranches();
      await stepBranches();
    }
  }
  if (plan?.applicability === "not_applicable" && !planLevelProblems.length) {
    await verifyArchetype(plan);
    return finish();
  }

  // call 2: one repair, only if something failed
  const failures = [];
  if (planLevelProblems.length) failures.push({ plan_level: true, problems: planLevelProblems });
  else for (const sq of record.subQuestions) for (const b of sq.branches) {
    if (b.stepRebuild) failures.push({ ...compactFailure(sq, b), rebuild_reason: b.stepWhy || REBUILD_NO_REASON });
    else if (!branchOutcome(b).ok) failures.push(compactFailure(sq, b));
    // ran to the end, but the plan named nothing to look at
    else if (!pointsAtSomething(b)) failures.push({ sub_question: sq.id, branch: b.id, reason_code: "no_check_point", problems: [NO_CHECK_POINT] });
  }
  if (!failures.length) return finish();
  // a rewrite takes 10–21 s (measured) and its replay follows: not started when the time limit leaves less
  if (left() < REPAIR_MIN_MS + REPLAY_RESERVE_MS) {
    record.repairSkipped = "time_limit";
    cut.add("rewrite");
    return finish();
  }
  record.repairCalled = true;
  // A later failure (including admission, name lookup or transport) cannot undo a completed replay.
  try {
    await repair();
  } catch (error) {
    if (!(record.subQuestions || []).some((sq) => sq.branches.some((b) => branchOutcome(b).observed))) throw error;
    record.repairError = String(error?.code || error?.name || "repair_failed").slice(0, 100);
    if (isTimeLimit(error)) cut.add("rewrite");
  }
  // a rewritten plan may stop at a question of its own
  if (!record.repairError) await stepBranches();
  return finish();

  async function repair() {
    const repaired = preparePlannerContext({ ...contextOptions,
      repair: { previousPlan: plan || String(r1.outputText || "").slice(0, 4000), failures, planLevel: planLevelProblems.length > 0,
        namedCards: [...namedCards.values()] } });
    record.plannerContext.push(repaired.context);
    // the rewrite is also sent the texts of the cards the first plan named itself
    currentShown = shownOf(repaired.context, [...namedCards.keys()]);
    const r2 = await timedModel(modelOpts("repair", repaired.input));
    record.planRaw.push({ call: "repair", status: r2.status, incomplete: r2.incomplete, text: r2.outputText });
    let fix = null;
    try { fix = parseJsonObject(r2.outputText); } catch (e) {
      record.repairProblems = [`修复输出不是完整的 JSON：${e.message}`];
      record.planFailures.push(unparsed("repair", r2));
    }
    if (!fix) {
      if (planLevelProblems.length) record.planFailure = "invalid_input";
      return;
    }
    if (planLevelProblems.length) {
      const check = await adoptPlan(fix);
      if (check.problems.length) {
        record.planFailure = "invalid_input"; record.repairProblems = check.problems; record.plan = null;
        record.planFailures.push({ call: "repair", kind: "check", problems: check.problems, plain: check.plain });
      }
      else if (fix.applicability === "applicable") await runBranches();
      else await verifyArchetype(fix);
      return;
    }
    const replacements = new Map();
    // A repaired branch that does not restate its select_probes keeps the first plan's, checked again against
    // the repaired setup (its step numbers may have moved).
    const fixWritten = (Array.isArray(fix.sub_questions) ? fix.sub_questions : []).map((fsq) => {
      if (!fsq || typeof fsq !== "object" || !Array.isArray(fsq.branches)) return fsq;
      const sq = record.subQuestions.find((x) => x.id === fsq.id);
      return { ...fsq, branches: fsq.branches.map((fb) => {
        if (!fb || typeof fb !== "object" || fb.select_probes !== undefined) return fb;
        const previous = sq?.branches.find((x) => x.id === fb.id)?.selectProbes;
        return previous ? { ...fb, select_probes: previous } : fb;
      }) };
    });
    const fixNamed = await lookUp({ sub_questions: fixWritten });
    const fixSubQuestions = withCardNumbers({ sub_questions: fixWritten }, fixNamed.numbers).sub_questions;
    // Repairs often restate only the setup or the watched card. Carry the original
    // measurement through name resolution and validate it along with the new plan.
    for (const sq of fixSubQuestions) for (const fb of Array.isArray(sq?.branches) ? sq.branches : []) {
      if (!fb || typeof fb !== "object") continue;
      const original = record.plan.sub_questions.find((q) => q?.id === sq.id)?.branches?.find((b) => b?.id === fb.id)?.result_cards;
      if (!Array.isArray(original) || !original.some((r) => r?.measure)) continue;
      if (fb.result_cards === undefined) fb.result_cards = original;
      else if (Array.isArray(fb.result_cards)) fb.result_cards = fb.result_cards.map((r) => {
        if (!r || r.measure !== undefined) return r;
        const matching = original.filter((o) => o?.card === r.card && (r.controller == null || o.controller === r.controller));
        return matching.length === 1 && matching[0].measure ? { ...matching[0], ...r } : r;
      });
    }
    const extraCheck = await checkPlan({ ...fix, applicability: "applicable", sub_questions: fixSubQuestions,
      extra_cards: [...(record.plan.extra_cards || []), ...(fix.extra_cards || [])] }, allowed, timedEngine, fixNamed);
    if (extraCheck.problems.length) { record.repairProblems = extraCheck.problems; return; }
    for (const fsq of fixSubQuestions) {
      const sq = record.subQuestions.find((x) => x.id === fsq?.id);
      if (!sq) continue;
      if (fsq.unrepresentable) {
        if (!sq.branches.some((b) => branchOutcome(b).observed)) {
          sq.unrepresentable = fsq.unrepresentable;
          sq.branches = [];
          sq.repaired = true;
        }
        continue;
      }
      for (const fb of fsq.branches || []) {
        const b = sq.branches.find((x) => x.id === fb.id);
        if (!b || (branchOutcome(b).ok && pointsAtSomething(b))) continue;
        const selectProbes = normalizeSelectProbes(fb.select_probes);
        const candidate = { id: b.id, ...expandPlanDefaults(fb.scenario, fb.actions), observe: fb.observe || b.observe,
          resultCards: fb.result_cards !== undefined ? normalizeResultCards(fb.result_cards) : b.resultCards,
          ...(fb.result_lp === true || (fb.result_lp === undefined && b.resultLp) ? { resultLp: true } : {}),
          ...(selectProbes ? { selectProbes } : {}),
          assumption: fb.assumption ?? b.assumption, repaired: true, firstEngine: b.engine ? summarizeEngine(b.engine) : null,
          firstPlanProblems: b.planProblems, planProblems: extraCheck.branchProblems.get(`${sq.id}/${b.id}`) || null,
          ...(extraCheck.branchPlain.get(`${sq.id}/${b.id}`) ? { planProblemsPlain: extraCheck.branchPlain.get(`${sq.id}/${b.id}`) } : {}) };
        if (branchOutcome(b).ok && (!pointsAtSomething(candidate) || candidate.planProblems)) continue;
        seenTexts.set(candidate, currentShown);
        replacements.set(b, { sq, candidate });
      }
    }
    if (fix.extra_cards) record.plan.extra_cards = [...(record.plan.extra_cards || []), ...fix.extra_cards];
    await runBranches([...replacements.values()].map(({ candidate }) => candidate), true);
    let adopted = 0;
    for (const [original, { sq, candidate }] of replacements) {
      const first = branchOutcome(original);
      const next = branchOutcome(candidate);
      if ((first.ok && (!next.ok || !branchHasVisibleResult(candidate))) || (first.observed && !next.observed)) continue;
      sq.branches[sq.branches.indexOf(original)] = candidate;
      adopted += 1;
    }
    // A rewritten board can make some of the first plan's assumptions untrue (another card, another way to
    // activate); the repair then restates the whole list (2026-12-04: the section named the replaced card).
    if (adopted && Array.isArray(fix.assumptions) && fix.assumptions.every((a) => typeof a === "string")) {
      record.plan.assumptions = fix.assumptions.map((a) => a.trim()).filter(Boolean);
    }
  }
}
