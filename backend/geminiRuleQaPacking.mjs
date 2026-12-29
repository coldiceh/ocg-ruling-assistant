import { mirrorQaId, qaSourceIssue } from './qaSourceStatus.mjs';
import { renderQaProjectedPrompt, renderSectionProjectedPrompt } from './decisionsEvidenceDisplay.mjs';
import { renderReadableData, readableRuleUnit } from './readableEvidenceText.mjs';
import { buildRagRulingPromptBundle } from './ragRulingPrompt.mjs';

// Latest user limit for the complete prompt, in UTF-16 characters, including
// the question, cards, evidence, sources and envelope. This supersedes the
// earlier empirical calibration of 9448 * 1.5; it does not prove sufficiency.
export const GEMINI_EVIDENCE_MAX_PROMPT_CHARS = 14000;

const PROMPT_MARKER = '本次用户问题、卡片原文与检索资料如下：\n';

// Only the printed dual status and the question/card text may trigger this
// comparison. A similar example in the retrieved sources is not a premise.
const ALSO_TRAP = /罠カードとしても扱う|(?:也|仍|同时|同時|亦)(?:当作|當作|视为|視為|作为|作為)陷阱[卡牌]|\b(?:is (?:also )?still|also still|is also treated as) a trap\b/iu;
const NEGATION = /无效|無效|無効|\bnegat(?:e[sd]?|ing|ion)\b/iu;
const TRAP_MONSTER_CHECK = '涉及仍当作陷阱卡的怪兽时，逐分支比对无效措辞。区分仅无效陷阱效果、仅无效怪兽效果、无效整张卡的效果和直接无效某个连锁效果。先核对无效适用时是否覆盖已发动的效果，再核对移区或盖放是否解除该无效。处理时是否要求留场是另一条件。比较裁定的无效范围及处理顺序，不能仅凭回到同一区域就沿用例子的结论。\n';

function dualTrapCards({ resolvedCards, userQuery } = {}) {
  if (!Array.isArray(resolvedCards)) return [];
  const texts = resolvedCards.map(card => String(card?.effectText || '').normalize('NFKC'));
  if (![userQuery, ...texts].some(text => NEGATION.test(text))) return [];
  return resolvedCards.filter((_, i) => ALSO_TRAP.test(texts[i]));
}

// Use only the question side of current, already offered Japanese Q&As.
// A card mentioned only among similar rulings in the answer is not a match.
export function trapMonsterComparison(packing, visibleEntries) {
  const ids = dualTrapCards(packing.promptPayload).map(card => String(card.id)).filter(id => /^\d+$/u.test(id));
  if (!ids.length) return;
  let match;
  for (const entry of visibleEntries.values()) {
    if (entry.kind !== 'qa') continue;
    const record = entry.body.record;
    if (!mirrorQaId(record) || record.status !== 'confirmed' || qaSourceIssue(record)
        || record.questionLocale !== 'ja' || record.answerLocale !== 'ja' || !Array.isArray(record.cardIds)) continue;
    const question = [record.rawQuestion, record.rawDetailedQuestion].join('\n').normalize('NFKC');
    if (!question.includes('モンスター効果') || !question.includes('無効') || !/魔法[&・]罠ゾーン/u.test(question)
        || !ids.some(id => record.cardIds.includes(id) && question.includes('<<' + id + '>>'))) continue;
    if (match) return; // Do not rank ambiguous comparisons.
    match = entry;
  }
  return match;
}

// Apply after selection and packing. Keep both the selector's budget and
// the original sources intact, including at the cap.
export function withTrapMonsterNegationCheck(packing, maxPromptChars) {
  const { prompt, promptPayload } = packing;
  if (typeof prompt !== 'string' || !Number.isSafeInteger(maxPromptChars)
      || prompt.length + TRAP_MONSTER_CHECK.length > maxPromptChars || !dualTrapCards(promptPayload).length) return packing;
  const at = prompt.indexOf(PROMPT_MARKER);
  if (at < 0 || prompt.slice(0, at).endsWith(TRAP_MONSTER_CHECK)) return packing;
  const checked = prompt.slice(0, at) + TRAP_MONSTER_CHECK + prompt.slice(at);
  return { ...packing, prompt: checked, promptChars: checked.length };
}

const RULE_SOURCE_FIELDS = [
  'recordType', 'title', 'sourceUrl', 'source', 'sourceAuthority', 'official',
];
const RULE_SOURCE_INSTRUCTION = 'ruleSources 保存规则的共用来源字段；每段 sourceRef 对应 ruleSources 中同名条目，其来源字段均继承自该条目。结合来源等级阅读原文，引用使用对应来源的 title。';
function renderRuleSources(prefix, marker, payload, fields = RULE_SOURCE_FIELDS) {
  const original = prefix + marker + renderReadableData(payload);
  const ruleSources = {}, sourceRefs = new Map();
  const selectedBodies = payload.evidence.rawRelatedEvidence.map((item) => {
    if (item.recordType !== 'rule-doc') return item;
    const source = Object.fromEntries(fields
      .filter(key => Object.hasOwn(item, key)).map(key => [key, item[key]]));
    // Only identical serialized source fields share an entry. Text, identity,
    // order and authority values are preserved without interpreting meaning.
    const sourceKey = JSON.stringify(source);
    let sourceRef = sourceRefs.get(sourceKey);
    if (!sourceRef) {
      sourceRef = `rs${sourceRefs.size + 1}`;
      sourceRefs.set(sourceKey, sourceRef);
      ruleSources[sourceRef] = source;
    }
    return {
      ...Object.fromEntries(Object.entries(item).filter(([key]) => !fields.includes(key))),
      sourceRef,
    };
  });
  // The copy is model-visible only. Server evidence retains full source fields
  // for citation links and the player's original-evidence display.
  const compactPayload = { ...payload, evidence: { ...payload.evidence, rawRelatedEvidence: selectedBodies }, ruleSources };
  const compactPrefix = prefix + RULE_SOURCE_INSTRUCTION + '\n';
  const compact = compactPrefix + marker + renderReadableData(compactPayload);
  const useRuleSources = sourceRefs.size && compact.length < original.length;
  return useRuleSources ? { prompt: compact, prefix: compactPrefix, payload: compactPayload }
    : { prompt: original, prefix, payload };
}

function renderSelectedPrompt(prefix, marker, payload, compactDisplay = false) {
  if (compactDisplay) return renderSectionProjectedPrompt(prefix, marker, payload,
    (p, m, v) => renderQaProjectedPrompt(p, m, v, renderRuleSources));
  return renderRuleSources(prefix, marker, payload);
}

function readableSelectedPayload(payload, selection) {
  const rows = payload.evidence.rawRelatedEvidence;
  const displayed = selection.selectedRules.map(readableRuleUnit);
  selection.selectedQa.forEach(({ record }, index) => {
    const { text: _canonicalJson, ...metadata } = rows[selection.selectedRules.length + index];
    displayed.push({ ...metadata, sourceRecord: record });
  });
  return { ...payload, evidence: { ...payload.evidence, rawRelatedEvidence: displayed } };
}

function selectedQaSourceUrl(record = {}) {
  const explicit = String(record.sourceUrl || '').trim();
  if (explicit) return explicit;
  const sourceDetail = (Array.isArray(record.sources) ? record.sources : [])
    .map((source) => typeof source?.detail === 'string' ? source.detail.trim() : '')
    .find(Boolean);
  if (sourceDetail) return sourceDetail;
  const qaId = record.recordType === 'qa' && /^ygoresources-qa-(\d+)$/u.exec(String(record.id || ''));
  if (qaId) return `https://db.ygoresources.com/data/qa/${qaId[1]}`;
  const cardIds = Array.isArray(record.cardIds) ? record.cardIds : [];
  if (record.recordType !== 'card-faq' || cardIds.length !== 1 || !/^\d+$/u.test(String(cardIds[0]))) return '';
  return `https://db.ygoresources.com/data/card/${cardIds[0]}`;
}

function references(value, name) {
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list) || list.some(item => typeof item !== 'string')) throw new Error(`gemini_${name}_references_invalid`);
  return [...new Set(list.map(item => item.trim()).filter(Boolean))];
}

export function resolveGeminiSelection({ args, rules, qaTools }) {
  const selectedRules = [], seen = new Set();
  for (const ref of references(args?.ruleUnitIds, 'rule')) {
    let unit = rules.units.get(ref);
    if (!unit) {
      // Documented equivalent wrappers resolve only by exact identity, never text similarity.
      const matches = [...rules.units.values()].filter(item =>
        `${item.parentSourceId}:${item.id}` === ref || `${item.parentSourceId}#${item.id}` === ref);
      if (matches.length !== 1) throw new Error('gemini_rule_reference_binding_invalid');
      [unit] = matches;
    }
    if (!seen.has(unit.id)) { seen.add(unit.id); selectedRules.push(unit); }
  }
  const qaHandles = references(args?.qaHandles, 'qa');
  return { selectedRules, selectedQa: qaTools.readSelected(qaHandles), qaHandles,
    ruleUnitIds: selectedRules.map(item => item.id), ruleRevision: rules.ruleRevision, qaRevision: qaTools.qaRevision };
}

/**
 * Expand selected rule units to the complete canonical source section they
 * already belong to. This is mechanical provenance expansion only: section
 * membership comes from unitSections and sections[*].ruleUnitIds, while text
 * comes from the canonical rules.units map. A bad binding can carry the wrong
 * source, so missing canonical members fail closed through the existing identity
 * structure rather than any semantic judgment.
 */
export function expandGeminiSelectionToSourceSections({ selection, rules }) {
  const selectedRules = [];
  const seen = new Set();
  for (const unit of selection?.selectedRules || []) {
    const sectionId = rules.unitSections.get(unit.id);
    const section = sectionId ? rules.sections.get(sectionId) : null;
    const ids = section?.ruleUnitIds || [unit.id];
    for (const id of ids) {
      if (seen.has(id)) continue;
      const canonical = rules.units.get(id);
      if (!canonical) throw new Error('gemini_rule_section_unit_binding_invalid');
      seen.add(id);
      selectedRules.push(canonical);
    }
  }
  return {
    ...selection,
    selectedRules,
    ruleUnitIds: selectedRules.map(unit => unit.id),
  };
}

function selectedBodiesForSelection(selection) {
  return [...selection.selectedRules, ...selection.selectedQa.map(({ handle, record }) => ({
    id: handle, recordType: record.recordType, title: record.title,
    source: record.sourceName || (record.recordType === 'qa' && /^ygoresources-qa-\d+$/u.test(String(record.id || '')) ? 'YGOResources DB' : ''),
    sourceUrl: selectedQaSourceUrl(record),
    ...Object.fromEntries(['sourceAuthority', 'sourceTier', 'official']
      .filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]])),
    text: JSON.stringify(record),
  }))];
}

export function packGeminiSelection({ selection, userQuery, answerLocale = 'zh-CN', cardResolution, retrievedEvidence = {}, maxPromptChars = GEMINI_EVIDENCE_MAX_PROMPT_CHARS, compactDisplay = false, evidenceStatusLine = false }) {
  if (selection.selectedQa.some(item => qaSourceIssue(item.record))) throw new Error('gemini_qa_source_not_current');
  const selectedBodies = selectedBodiesForSelection(selection);
  const baseEvidence = { userProvidedCardTexts: retrievedEvidence.userProvidedCardTexts || [],
    cardTexts: retrievedEvidence.cardTexts || [] };
  const base = buildRagRulingPromptBundle({ userQuery, answerLocale, cardResolution, evidence: baseEvidence,
    env: { RAG_MAX_PROMPT_CHARS: '100000000', RAG_MAX_CARDS: Math.max(1, cardResolution.resolvedCards.length) },
    evidenceStatusLine: evidenceStatusLine === true });
  const marker = PROMPT_MARKER;
  const at = base.prompt.indexOf(marker);
  if (at < 0) throw new Error('gemini_published_prompt_envelope_absent');
  const payload = structuredClone(base.promptPayload);
  payload.evidence.rawRelatedEvidence = selectedBodies;
  payload.allowedEvidenceIds = [...new Set([
    ...(base.allowedEvidenceIds || []), ...selectedBodies.map(item => item.id),
  ])];
  const rendered = renderSelectedPrompt(base.prompt.slice(0, at), marker, readableSelectedPayload(payload, selection), compactDisplay);
  const { prompt } = rendered;
  const packing = { ...base, prompt, promptPayload: rendered.payload, promptChars: prompt.length, promptTruncated: false,
    modelEvidence: payload.evidence, allowedEvidenceIds: payload.allowedEvidenceIds,
    selectedEntryChars: selectedBodies.map(item => ({ id: item.id, chars: item.text.length })),
    capacityExceeded: prompt.length > maxPromptChars };
  return { packing, evidence: { ...payload.evidence, cardResolution } };
}

/**
 * Estimate only the serialized prompt-character cost of adding each offered
 * source. The estimate is mechanical bookkeeping; it does not assess
 * relevance, completeness, authority, or evidence sufficiency.
 *
 * The canonical uncompressed selected body is an upper bound for the
 * production renderer, whose source-map path only replaces repeated metadata
 * with shorter references. Per-entry readable fields plus their full nesting and separators bound
 * any multi-entry serialization, including shared source metadata.
 */
export function computeGeminiSelectionPackingBudget({
  rules = [], qaItems = [], userQuery, answerLocale = 'zh-CN', cardResolution, retrievedEvidence = {},
  maxPromptChars = GEMINI_EVIDENCE_MAX_PROMPT_CHARS, evidenceStatusLine = false,
} = {}) {
  if (!Array.isArray(rules)) throw new TypeError('gemini_selection_budget_rules_invalid');
  if (!Array.isArray(qaItems)) throw new TypeError('gemini_selection_budget_qa_items_invalid');
  if (!Number.isSafeInteger(maxPromptChars) || maxPromptChars < 0) {
    throw new TypeError('gemini_selection_budget_limit_invalid');
  }

  const common = { userQuery, answerLocale, cardResolution, retrievedEvidence, maxPromptChars, evidenceStatusLine };
  const emptySelection = { selectedRules: [], selectedQa: [] };
  const base = packGeminiSelection({ ...common, selection: emptySelection });
  const basePromptChars = base.packing.promptChars;
  const ruleUnitChars = {};
  const qaHandleChars = {};

  const uniqueRules = new Map();
  for (const rule of rules) {
    if (!rule || typeof rule !== 'object' || typeof rule.id !== 'string') {
      throw new TypeError('gemini_selection_budget_rule_invalid');
    }
    if (!uniqueRules.has(rule.id)) uniqueRules.set(rule.id, rule);
  }
  for (const [id, rule] of uniqueRules) {
    const [body] = selectedBodiesForSelection({ selectedRules: [rule], selectedQa: [] });
    ruleUnitChars[id] = renderReadableData({ evidence: { rawRelatedEvidence: [readableRuleUnit(body)] }, allowedEvidenceIds: [body.id] }).length + 2;
  }

  const uniqueQa = new Map();
  for (const item of qaItems) {
    if (!item || typeof item !== 'object' || typeof item.handle !== 'string' || !item.record
      || typeof item.record !== 'object') {
      throw new TypeError('gemini_selection_budget_qa_item_invalid');
    }
    if (!uniqueQa.has(item.handle)) uniqueQa.set(item.handle, item);
  }
  for (const [handle, item] of uniqueQa) {
    const [body] = selectedBodiesForSelection({ selectedRules: [], selectedQa: [item] });
    const { text: _canonicalJson, ...metadata } = body;
    qaHandleChars[handle] = renderReadableData({ evidence: { rawRelatedEvidence: [{ ...metadata, sourceRecord: item.record }] }, allowedEvidenceIds: [body.id] }).length + 2;
  }

  return {
    limitChars: maxPromptChars,
    basePromptChars,
    availableEvidenceChars: Math.max(0, maxPromptChars - basePromptChars),
    ruleUnitChars,
    qaHandleChars,
  };
}
