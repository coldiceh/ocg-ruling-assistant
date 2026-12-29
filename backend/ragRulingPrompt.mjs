import { renderReadableData } from './readableEvidenceText.mjs';
import { evidenceBucketsToList } from "./ragEvidenceRetriever.mjs";
import { EVIDENCE_STATUS_INSTRUCTION, evidenceSupplementEnabled } from "./evidenceStatusProtocol.mjs";
import { presentPrereleaseCards } from "./prereleaseCards.mjs";

export const OCG_RULE_SOURCE_POLICY = "OCG Rule（ocg-rule）是本站认可的权威规则整理，可与官方规则资料同等作为规则分析依据，不因 community_reference 标签降为仅供辅助。核对原文的适用条件、例外及更新时间；具体卡片 Q&A 与一般规则表面冲突时，先区分适用范围。保留 OCG Rule 的真实出处，不称其为 KONAMI 发布或本题官方直接 Q&A。";

export const RAG_ANSWER_LEVELS = Object.freeze([
  "official_confirmed",
  "rule_analysis",
  "low_confidence_analysis",
  "needs_more_info",
  "budget_limited",
]);

const EVIDENCE_BUCKET_ORDER = Object.freeze([
  "officialQaDirectCandidates",
  "userProvidedCardTexts",
  "cardTexts",
  "faqRelated",
  "officialQaRelated",
  "provisionalOfficialResponses",
  "rawRelatedEvidence",
]);

const CARD_TEXT_BUCKETS = Object.freeze([
  "cardTexts",
  "userProvidedCardTexts",
]);

const OFFICIAL_REFERENCE_BUCKETS = Object.freeze([
  "officialQaDirectCandidates",
  "faqRelated",
  "officialQaRelated",
  "provisionalOfficialResponses",
]);

const PROMPT_SELECTION_METADATA = Symbol("promptSelectionMetadata");

const GENERIC_DECISION_CHECKLIST = Object.freeze([
  "activation_snapshot_legality_and_all_available_options",
  "resolution_snapshot_all_choice_directions_and_state_changes",
  "ordered_resolution_steps_dependencies_and_post_state",
  "effect_source_affected_entity_permissions_limits_and_remaining_attempts",
]);

// Keep the existing envelope for whole-entry allocation. Shrinking the final
// instructions must not silently refill the saved space with more evidence.
const ALLOCATION_INSTRUCTIONS = Object.freeze([
  "你是游戏王 OCG 规则分析助手。只依据用户原始问题、已解析卡片的原始卡文和所给检索资料回答，不得编造规则、卡文、资料或来源。",
  "先完整阅读用户问题，识别其中每一个子问题；逐个子问题给出直接结论，并说明结论所依据的题面事实、卡片原文和资料。不要漏答，也不要自行补造题面没有给出的状态。",
  "resolvedCards 是已经匹配成功的卡片；其中的 effectText 是原始卡文依据，pendulumEffectText 是独立的灵摆效果原文，typeLine 保留来源的完整卡片类型。resolutionSource 为 card_text_reference 的卡片来自卡文引用，不代表题面中存在该卡。场面状态以用户题面为准。只有 unresolvedMentions 或 ambiguousMentions 中仍存在的项目才算没有确定。",
  "严格区分证据层级：只有确实对应本题完整场景的 officialQaDirectCandidates 可以支持 official_confirmed；officialQaRelated、faqRelated、provisionalOfficialResponses、卡文和 rawRelatedEvidence 都只能作为相关资料或推导依据。",
  "每条资料中的 official、recordType、source、sourceTier 和 sourceAuthority 表示来源，不表示它必然适用于本题。official=true 只说明资料来自官方数据库或官方来源；仍须核对其问题场景后才能采用。除下述 OCG Rule 政策外，其他社区资料作为辅助；与适用于本题的官方 Q&A/FAQ 冲突时，以官方资料为准。",
  OCG_RULE_SOURCE_POLICY,
  "相关资料不是本题原题时，必须比较它与题面的卡片、条件、位置、时点、对象、玩家和处理过程；只采用可迁移的部分，不得直接复制其结论或把它伪装成官方直接裁定。",
  "retrievalContext.relatedOnly=true 的资料（包括跨卡机制资料）始终只是相关证据；即使来源为官方，也不得据此提升为 official direct 或 official_confirmed。",
  "先建立事件时间线，并为每个实际相关步骤建立统一状态检查表：发动快照（发动/适用条件、cost、对象、区域、表示形式、当时作为何种卡处理）、处理快照（逆序处理到该连锁项时的当前区域、类型、属性/等级与正在适用的效果）以及处理后快照。引用相关 Q&A 前必须核对它描述的是同一阶段与事件节点，不得把相邻但不同的时点互换。",
  "说明连锁时，固定每个连锁编号与发动效果的对应关系，分别描述发动顺序和处理顺序。处理过程从最后一个连锁项向前逐项写明编号、执行该项的效果与处理结果；未轮到的效果不得提前处理，同一效果的连锁编号不得中途调换。",
  "先核对每个处理的效果来源与效果类型，再核对实际受影响实体：受到影响的是卡、怪兽、玩家、攻击、召唤还是其他处理。不得因为文本提到某实体就偷换效果来源、效果类型或受影响实体。",
  "若同一效果在发动时要求存在可执行的后续选择，而处理途中状态又会改变，必须分别枚举发动时的全部合法选项与处理时最终能执行的全部选项。文本允许在多个实体、数值或方向之间选择时，必须逐一核对每个选择方向，不得只举一个可行例子。连续处理按卡文分句逐步执行：对每一步记录由哪个效果实际执行、是否完成以及完成后的状态，再检查下一步及其对前一步的依赖；不得仅因最终状态看似相同就认定原效果完成，也不得用尚未发生的后续状态倒推、省略发动条件，或在没有卡文或资料依据时因后一步失败而撤销已经完成的独立步骤。",
  "核对权限关系：允许、追加、禁止、免疫或替代分别授予或约束谁以及哪一种动作。检查不受影响或免疫时，必须同时核对效果的真实来源、效果类型和受影响实体；无论结果看似有利还是不利都使用同一检查，不得只凭结果倾向决定是否受影响。不能把只针对一种实体或动作的权限/限制扩张到另一种。",
  "遇到次数、攻击次数、追加权限或可再次执行次数，建立显式账本：初始权限、已经使用的次数、本次新增或替换的权限、剩余次数，并逐步核算；不得把已使用的次数重复计入。同一种动作同时受多个‘可以／再一次／最多N次’许可约束时，先依据原文和相关资料判断它们是分别设定上限、覆盖或明确追加；没有明确依据不得默认把许可次数相加。",
  "如果没有官方直接 Q&A，可以综合卡片原文、FAQ、官方相关 Q&A、用户提供文本和其他资料进行独立规则分析。资料足以推导时给出明确规则分析，不要仅因没有官方原题就拒绝回答。",
  "如果决定结论所必需的事实确实缺失或资料相互冲突，在正文中明确说明缺少什么并给出必要的条件分支；不得用常见场面、历史题目或猜测补齐，也不得虚构确定结论。输出前交叉核对结论、理由、缺失信息与各子问题，消除互相矛盾的前提、步骤和最终结论。",
  "decisionChecklist 是所有问题共用的内部自检维度，decisionPlan 是查询模型从本题生成的补充核对计划；两者都不是规则证据或预设答案。作答前仅在内部检查适用项，确认每个 subclaim/checkpoint 已由题面、卡文或所给资料处理；不要输出该检查过程，也不要因此编造缺失结论。",
  "不得根据卡名、题号、题型标签或历史答案套用预设结论。每次都从本次用户问题、原始卡文和本次证据重新推理。",
  "不得把 card_text、baige_card_text、user_provided_text、FAQ、rulebook、related evidence 或 rawRelatedEvidence 称为官方直接 Q&A。",
  "面向玩家输出中文裁定：先用一句话回答，再用短段落或列表解释关键处理与依据。可用 Markdown 标题、粗体和列表，不要输出 JSON 或代码围栏。",
  "引用资料时写【资料标题】，且标题必须对应 allowedEvidenceIds 中的真实资料；不要输出资料 ID 或编造来源。来源适用范围用玩家能理解的话说明，例如‘这是根据卡文和相关规则作出的分析’，不要解释检索系统。relatedOnly、officialQaDirectCandidates、sourceAuthority、decisionChecklist 等字段名、布尔值和程序状态仅供内部阅读，不得写入裁定正文。",
  "存在不确定或资料不足时，在正文中直接说明具体缺口和条件分支，不要用格式化失败信息代替裁定。",
]);

// Only the interpretation of supplied evidence varies. Neither variant takes
// query text, card identity, a rule category or a source identifier as input.
const EVIDENCE_APPLICABILITY = "来源权威不等于适用。仅完整对应本题的 officialQaDirectCandidates 支持官方直接裁定。卡文、FAQ、相关 Q&A 及 relatedOnly=true 仅支持分析，依据足够即可作答。除下述 OCG Rule 外，社区资料仅辅助，与适用官方资料冲突时以后者为准。引用时说明原文实际证明哪项条件，排除一个障碍不代表已满足全部条件。比对相近或结论相反的案例，指出适用对象、范围、时点或处理步骤的差异如何影响本题。";
const generalInstructions = review => Object.freeze([
  "你是游戏王 OCG 规则分析助手。仅依据本次用户问题、原始卡文和所给资料，逐一回答全部子问题；不编造事实、规则或来源，不套用卡名、题号、题型或历史答案。",
  "resolvedCards 是已确认卡片；effectText、pendulumEffectText、typeLine 分别是原始效果、独立灵摆效果及完整类型。resolutionSource=card_text_reference 仅表示卡文引用，不代表题面存在该卡。未确定项以 unresolvedMentions、ambiguousMentions 为准，场面状态以题面为准。",
  review ? EVIDENCE_APPLICABILITY : "来源等级不等于本题适用性。只有完整对应本题的 officialQaDirectCandidates 支持官方直接裁定；卡文、FAQ、相关 Q&A 和其他资料支持规则分析，relatedOnly=true 始终为相关证据。除下述 OCG Rule 政策外，其他社区资料仅供辅助，与适用于本题的官方资料冲突时以官方为准。使用相关资料须比较卡片、条件、位置、时点、对象、玩家及处理过程，仅迁移适用部分。没有官方原题但依据足够时仍给出明确分析。",
  OCG_RULE_SOURCE_POLICY,
  "按事件顺序核对发动、处理和处理后状态：条件、cost、对象、区域、表示形式、卡片类型、属性/等级及当时适用效果。固定连锁编号与效果对应关系，分别说明发动顺序和逆序处理结果，不提前执行未轮到的效果或混用不同节点的资料。",
  "核对每一步的效果来源、效果类型、受影响实体及权限范围；允许、追加、禁止、免疫、替代约束的是谁和何种动作，不能按结果有利与否改变判断。分别检查发动及处理时所有合法选择方向。连续处理逐步记录执行者、完成情况、后状态和依赖，不凭相同终态认定原效果已完成，不由后状态补足发动条件，不无依据撤销已完成的独立步骤。",
  "涉及次数时记录初始权限、已使用、新增或替换及剩余次数；依原文区分上限、覆盖、明确追加，不重复计数或默认相加。decisionChecklist、decisionPlan 只是内部核对计划，不是证据或答案；仅检查适用项，不输出过程或添加题外问题。",
  "必要事实缺失或资料冲突时，说明具体缺口和条件分支，不猜测补全。输出前核对各子问题、结论、理由及步骤一致。",
  "用中文先直接回答，再简述关键处理与依据；可用 Markdown，不输出 JSON、代码围栏或内部字段/状态。引用用【资料标题】，须对应 allowedEvidenceIds 中真实资料，不输出资料 ID。用自然语言说明是直接裁定还是根据卡文及相关资料的分析，不解释检索系统。",
]);

const GENERAL_INSTRUCTIONS = generalInstructions(false);
const REVIEW_INSTRUCTIONS = generalInstructions(true);

export function buildRagRulingPrompt({
  userQuery,
  answerLocale = "zh-CN",
  cardResolution = {},
  evidence = {},
  env = {},
} = {}) {
  return buildRagRulingPromptBundle({ userQuery, answerLocale, cardResolution, evidence, env }).prompt;
}

export function buildRagRulingPromptBundle({
  userQuery,
  answerLocale = "zh-CN",
  cardResolution = {},
  evidence = {},
  env = {},
  lineageTraceSink,
  // Explicit override for callers that pass a synthetic env (the bounded packer).
  evidenceStatusLine,
  evidenceReview = env.RAG_EVIDENCE_APPLICABILITY === 'true',
} = {}) {
  const traceLineage = typeof lineageTraceSink === "function";
  const warnings = [];
  // A pre-release card (prereleaseCards.mjs) is listed among the confirmed cards with its text, like a card of
  // the official list, and is not among the unplaced names. Whether an official Q&A answers the question
  // directly is still decided from the resolution as it came (below), where the card has no official record.
  const presented = presentPrereleaseCards(cardResolution, evidence);
  const promptSafeEvidence = normalizePromptEvidenceSafety(presented.evidence);
  const maxPromptChars = readNumber(env.RAG_MAX_PROMPT_CHARS, 36000);
  const hasReferenceCharLimit = Object.hasOwn(env, "RAG_MAX_PROMPT_REFERENCE_CHARS")
    && String(env.RAG_MAX_PROMPT_REFERENCE_CHARS || "").trim() !== "";
  const hasLegacyReferenceItemLimit = Object.hasOwn(env, "RAG_MAX_PROMPT_REFERENCE_ITEMS")
    && String(env.RAG_MAX_PROMPT_REFERENCE_ITEMS || "").trim() !== "";
  const limits = {
    maxOfficialQa: readNumber(env.RAG_MAX_OFFICIAL_QA, 7),
    maxRelatedEvidence: readNumber(env.RAG_MAX_RELATED_EVIDENCE, 14),
    // The complete rendered prompt owns the ordinary production budget.  A
    // separate percentage of that budget can discard whole decisive records
    // even when the fixed prompt plus those records still fits.  Preserve only
    // an explicit compatibility override; otherwise the actual prompt fitter
    // measures the remaining capacity after the fixed envelope is rendered.
    maxReferenceChars: hasReferenceCharLimit
      ? readNumber(env.RAG_MAX_PROMPT_REFERENCE_CHARS, Number.POSITIVE_INFINITY)
      : Number.POSITIVE_INFINITY,
    maxReferenceItems: hasLegacyReferenceItemLimit
      ? readNumber(env.RAG_MAX_PROMPT_REFERENCE_ITEMS, 64)
      : Number.POSITIVE_INFINITY,
    maxCardTextChars: readNumber(env.RAG_MAX_CARD_TEXT_CHARS, 3200),
    maxEvidenceTextChars: readNumber(env.RAG_MAX_EVIDENCE_TEXT_CHARS, 2800),
    maxPromptChars,
  };
  if (traceLineage) {
    emitRagPromptTrace(lineageTraceSink, {
      type: "LIMITS",
      stage: "prompt_config",
      requestLimitProvenance: "RUNTIME_CONFIG",
      limits,
    });
    for (const bucket of EVIDENCE_BUCKET_ORDER) {
      emitRagPromptListTrace(lineageTraceSink, {
        type: "PROMPT_INPUT",
        stage: "prompt_input",
        channel: bucket,
        items: Array.isArray(evidence?.[bucket]) ? evidence[bucket] : [],
        requestLimit: null,
        requestLimitProvenance: "BUCKET_POLICY_RECORDED_UPSTREAM",
        preLimitObservable: true,
      });
    }
  }
  const authoritativeDirect = selectAuthoritativeOfficialDirectCandidate({
    candidates: promptSafeEvidence.officialQaDirectCandidates || [],
    cardResolution,
    baigeAmbiguousMentions: promptSafeEvidence.baigeAmbiguousMentions,
  });
  const focusCardIds = (cardResolution.resolvedCards || [])
    .map((card) => String(card?.id || card?.cardId || "").trim())
    .filter(Boolean);
  const evidencePayload = prepareEvidenceForPrompt(promptSafeEvidence, limits, warnings, {
    authoritativeDirectId: authoritativeDirect?.id || null,
    focusCardIds,
    resolvedCards: presented.cardResolution.resolvedCards || [],
    lineageTraceSink,
  });
  if (traceLineage) {
    for (const bucket of EVIDENCE_BUCKET_ORDER) {
      emitRagPromptListTrace(lineageTraceSink, {
        type: "PROMPT_PREPARED",
        stage: "prompt_prepared",
        channel: bucket,
        items: Array.isArray(evidencePayload?.[bucket]) ? evidencePayload[bucket] : [],
        requestLimit: null,
        requestLimitProvenance: "PROMPT_POLICY_RECORDED_UPSTREAM",
        preLimitObservable: true,
      });
    }
  }
  const ruleQueryPlanDiagnostics = buildRuleQueryPlanDiagnostics(promptSafeEvidence.ruleSearchQueries);
  const payload = {
    userQuery: String(userQuery || ""),
    resolvedCards: summarizeCards(presented.cardResolution.resolvedCards || []),
    unresolvedMentions: presented.cardResolution.unresolvedMentions || [],
    ambiguousMentions: cardResolution.ambiguousMentions || [],
    decisionChecklist: [...GENERIC_DECISION_CHECKLIST],
    decisionPlan: ruleQueryPlanDiagnostics.map(({ subclaim, checkpoint }) => ({
      subclaim,
      checkpoint,
    })),
    evidence: evidencePayload,
    allowedEvidenceIds: [...new Set(evidenceBucketsToList(evidencePayload)
      .map((item) => String(item?.id || "").trim())
      .filter(Boolean))],
  };

  if (authoritativeDirect) {
    const allowedEvidenceIds = [String(authoritativeDirect.id)];
    warnings.push("official_direct_focused_prompt");
    const promptResult = buildOfficialDirectPrompt({
      userQuery: payload.userQuery,
      answerLocale,
      resolvedCards: payload.resolvedCards,
      decisionChecklist: payload.decisionChecklist,
      decisionPlan: payload.decisionPlan,
      directQa: authoritativeDirect,
      maxPromptChars: limits.maxPromptChars,
    });
    if (traceLineage) {
      const visibleItems = promptVisibleEvidenceItems(promptResult.promptPayload);
      emitRagPromptTrace(lineageTraceSink, {
        type: "PROMPT_PACKING",
        stage: "prompt_packing",
        channel: "official_direct",
        compacted: false,
        requestCharLimit: limits.maxPromptChars,
        observedPromptChars: promptResult.prompt.length,
        requestLimitProvenance: "RUNTIME_CHAR_BUDGET",
      });
      emitRagPromptListTrace(lineageTraceSink, {
        type: "PROMPT_VISIBLE",
        stage: "prompt_visible",
        channel: "official_direct",
        items: visibleItems,
        requestLimit: null,
        requestCharLimit: limits.maxPromptChars,
        requestLimitProvenance: "RUNTIME_CHAR_BUDGET",
        preLimitObservable: true,
      });
    }
    return {
      prompt: promptResult.prompt,
      promptPayload: promptResult.promptPayload,
      recoveryPrompt: "",
      modelEvidence: evidencePayload,
      allowedEvidenceIds,
      evidenceSelectionDiagnostics: buildEvidenceSelectionDiagnostics(
        evidencePayload,
        allowedEvidenceIds,
      ),
      ruleQueryPlanDiagnostics,
      warnings,
      promptChars: promptResult.prompt.length,
      promptTruncated: false,
      authoritativeOfficialDirectId: String(authoritativeDirect.id),
    };
  }

  let rendered = renderGeneralPrompt(restorePromptEvidenceBodies(payload), answerLocale);
  const ordinaryPromptChars = rendered.prompt.length;
  const promptCompacted = rendered.prompt.length > limits.maxPromptChars;
  if (promptCompacted) {
    warnings.push("rag_prompt_compacted_to_max_chars");
    rendered = buildCompactRagPrompt({ payload, maxPromptChars: limits.maxPromptChars, answerLocale });
  }
  // Selection has finished under the unchanged 36k allocation envelope. Only
  // the repeated instructions are condensed; the complete payload is retained.
  const promptPayload = rendered.promptPayload;
  const prompt = compactRagPromptInstructions(rendered.prompt, promptPayload, answerLocale, {
    evidenceStatusLine: evidenceStatusLine ?? evidenceSupplementEnabled(env),
    evidenceReview,
  });
  const allowedEvidenceIds = promptPayload.allowedEvidenceIds;
  appendSerializedEvidenceTruncationWarnings({
    promptPayload,
    evidencePayload,
    allowedEvidenceIds,
    warnings,
  });
  if (traceLineage) {
    const preparedItems = evidenceBucketsToList(evidencePayload);
    const visibleItems = promptVisibleEvidenceItems(promptPayload);
    emitRagPromptTrace(lineageTraceSink, {
      type: "PROMPT_PACKING",
      stage: "prompt_packing",
      channel: "ordinary",
      compacted: promptCompacted,
      preCompactPromptChars: ordinaryPromptChars,
      observedPromptChars: prompt.length,
      requestCharLimit: limits.maxPromptChars,
      requestLimitProvenance: "RUNTIME_CHAR_BUDGET",
    });
    emitRagPromptListTrace(lineageTraceSink, {
      type: "PROMPT_GLOBAL_CROP",
      stage: "prompt_packing",
      channel: "all_evidence",
      beforeItems: preparedItems,
      afterItems: visibleItems,
      requestLimit: null,
      requestCharLimit: limits.maxPromptChars,
      requestLimitProvenance: "RUNTIME_CHAR_BUDGET",
      preLimitObservable: true,
    });
    emitRagPromptListTrace(lineageTraceSink, {
      type: "PROMPT_VISIBLE",
      stage: "prompt_visible",
      channel: "serialized_evidence",
      items: visibleItems,
      requestLimit: null,
      requestCharLimit: limits.maxPromptChars,
      requestLimitProvenance: "RUNTIME_CHAR_BUDGET",
      preLimitObservable: true,
    });
  }
  return {
    prompt,
    promptPayload,
    // Compatibility field only. Public generation is deliberately one-call,
    // so constructing a second model prompt here would be dead work and could
    // obscure the exact input used for evaluation.
    recoveryPrompt: "",
    modelEvidence: evidencePayload,
    allowedEvidenceIds,
    evidenceSelectionDiagnostics: buildEvidenceSelectionDiagnostics(
      evidencePayload,
      allowedEvidenceIds,
    ),
    ruleQueryPlanDiagnostics,
    warnings,
    promptChars: prompt.length,
    // Repacking complete records into a smaller envelope is not itself text
    // truncation.  Per-record body loss is reported by
    // appendSerializedEvidenceTruncationWarnings; the frozen audit separately
    // verifies the complete user question, resolved card texts and required
    // evidence identities.
    promptTruncated: warnings.some((warning) => warning.includes("truncated")),
    authoritativeOfficialDirectId: null,
  };
}

export function compactRagPromptInstructions(prompt, selectedPayload = parseSerializedPromptPayload(prompt), answerLocale = "zh-CN", {
  evidenceStatusLine = false,
  evidenceReview = false,
} = {}) {
  if (!selectedPayload || !Object.hasOwn(selectedPayload, "evidence")) return prompt;
  const leanPrompt = [
    ...localizedAnswerInstructions(evidenceReview === true ? REVIEW_INSTRUCTIONS : GENERAL_INSTRUCTIONS, answerLocale),
    // Serialized status field read by the server (evidenceStatusProtocol.mjs)
    // and removed from the displayed answer; requested only while the
    // supplementary evidence round is enabled.
    ...(evidenceStatusLine ? [EVIDENCE_STATUS_INSTRUCTION] : []),
    "本次用户问题、卡片原文与检索资料如下：",
    renderReadableData(selectedPayload),
  ].join("\n");
  return leanPrompt.length < prompt.length ? leanPrompt : prompt;
}

export function extractPromptAllowedEvidenceIds(prompt) {
  // Reader for historical JSON prompts only. Current callers retain the
  // rendered promptPayload and allowedEvidenceIds in the bundle; the readable
  // text is deliberately not parsed back into a machine protocol.
  const parsed = parseSerializedPromptPayload(prompt);
  if (!parsed
    || !Object.hasOwn(parsed, "evidence")
    || !Object.hasOwn(parsed, "allowedEvidenceIds")
    || !Array.isArray(parsed.allowedEvidenceIds)) return [];
  const actualIds = extractSerializedEvidenceIds(parsed.evidence);
  if (!actualIds) return [];
  const normalizedAllowed = parsed.allowedEvidenceIds
    .map((id) => String(id || "").trim());
  if (normalizedAllowed.some((id) => !id)) return [];
  const allowedIds = [...new Set(normalizedAllowed)];
  if (allowedIds.length !== normalizedAllowed.length
    || allowedIds.length !== actualIds.length
    || allowedIds.some((id) => !actualIds.includes(id))) return [];
  return allowedIds;
}

function parseSerializedPromptPayload(prompt) {
  const marker = "本次用户问题、卡片原文与检索资料如下：\n";
  const source = String(prompt || "");
  const markerIndex = source.lastIndexOf(marker);
  const candidate = markerIndex >= 0
    ? source.slice(markerIndex + marker.length)
    : source.trimEnd().slice(source.trimEnd().lastIndexOf("\n") + 1);
  if (!candidate) return null;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    // A damaged ordinary envelope must not be replaced by a plausible tail.
    return null;
  }
}

function promptVisibleEvidenceItems(parsed) {
  if (!parsed || typeof parsed !== "object") return [];
  if (parsed.officialQaDirectCandidate
      && typeof parsed.officialQaDirectCandidate === "object"
      && !Array.isArray(parsed.officialQaDirectCandidate)) {
    return [parsed.officialQaDirectCandidate];
  }
  if (Array.isArray(parsed.evidence)) return parsed.evidence;
  if (!parsed.evidence || typeof parsed.evidence !== "object") return [];
  return Object.values(parsed.evidence).flatMap((items) => (
    Array.isArray(items) ? items : []
  ));
}

function emitRagPromptListTrace(lineageTraceSink, {
  items,
  beforeItems,
  afterItems,
  ...event
} = {}) {
  if (typeof lineageTraceSink !== "function") return;
  const source = Array.isArray(items) ? items : null;
  const before = Array.isArray(beforeItems) ? beforeItems : null;
  const after = Array.isArray(afterItems) ? afterItems : null;
  emitRagPromptTrace(lineageTraceSink, {
    ...event,
    ...(source ? {
      returnedCount: source.length,
      returnedIds: promptLineageIds(source),
      returnedItems: source,
    } : {}),
    ...(before ? {
      beforeCount: before.length,
      beforeIds: promptLineageIds(before),
      beforeItems: before,
    } : {}),
    ...(after ? {
      afterCount: after.length,
      afterIds: promptLineageIds(after),
      afterItems: after,
    } : {}),
  });
}

function emitRagPromptTrace(lineageTraceSink, event = {}) {
  if (typeof lineageTraceSink !== "function") return;
  try {
    const detached = typeof structuredClone === "function"
      ? structuredClone(event)
      : JSON.parse(JSON.stringify(event));
    lineageTraceSink(deepFreezePromptLineageSnapshot(detached));
  } catch {
    // Observation must not affect prompt bytes, selection, or error behavior.
  }
}

function promptLineageIds(items = []) {
  return (Array.isArray(items) ? items : []).map((item, index) => {
    const id = item && typeof item === "object"
      ? String(item.id || item.evidenceId || item.stableId || "").trim()
      : String(item ?? "").trim();
    return id || `unidentified:${index + 1}`;
  });
}

function deepFreezePromptLineageSnapshot(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreezePromptLineageSnapshot(child, seen);
  return Object.freeze(value);
}

function extractSerializedEvidenceIds(evidence) {
  const bucketValues = Array.isArray(evidence)
    ? [evidence]
    : evidence && typeof evidence === "object"
      ? Object.values(evidence)
      : null;
  if (!bucketValues || bucketValues.some((items) => !Array.isArray(items))) return null;
  const ids = [];
  for (const item of bucketValues.flat()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const id = String(item.id || "").trim();
    if (!id) return null;
    ids.push(id);
  }
  return [...new Set(ids)];
}

function restorePromptEvidenceBodies(payload = {}) {
  const focusCardIds = (payload.resolvedCards || [])
    .map((card) => String(card?.id || "").trim())
    .filter(Boolean);
  const evidence = Object.fromEntries(EVIDENCE_BUCKET_ORDER.map((bucket) => [
    bucket,
    (payload.evidence?.[bucket] || []).map((item) => (
      restorePromptEvidenceBody(item, Number.POSITIVE_INFINITY, focusCardIds)
    )),
  ]));
  return { ...payload, evidence };
}

function appendSerializedEvidenceTruncationWarnings({
  promptPayload: parsed,
  evidencePayload = {},
  allowedEvidenceIds = [],
  warnings = [],
} = {}) {
  if (!parsed || typeof parsed !== "object") return;
  const allowed = new Set((allowedEvidenceIds || [])
    .map((id) => String(id || "").trim())
    .filter(Boolean));
  const sourceById = new Map();
  for (const bucket of EVIDENCE_BUCKET_ORDER) {
    for (const item of evidencePayload?.[bucket] || []) {
      const id = String(item?.id || "").trim();
      if (id && !sourceById.has(id)) sourceById.set(id, item);
    }
  }
  for (const item of serializedPromptEvidenceItems(parsed)) {
    const id = String(item?.id || "").trim();
    if (!id || !allowed.has(id)) continue;
    const source = sourceById.get(id);
    if (!source || !serializedEvidenceBodyIsTruncated(source, item)) continue;
    const label = String(source?.[PROMPT_SELECTION_METADATA]?.warningLabel || "evidence");
    const warning = `${label}_text_truncated:${id}`;
    if (!warnings.includes(warning)) warnings.push(warning);
  }
}

function serializedPromptEvidenceItems(payload = {}) {
  if (Array.isArray(payload.evidence)) return payload.evidence;
  if (!payload.evidence || typeof payload.evidence !== "object") return [];
  return Object.values(payload.evidence).flatMap((items) => (
    Array.isArray(items) ? items : []
  ));
}

function serializedEvidenceBodyIsTruncated(sourceItem = {}, serializedItem = {}) {
  if (sourceItem?.retrievalContext?.textProvidedBy === "resolvedCards") return false;
  const source = compactEvidenceTextFields(
    promptEvidenceBodySource(sourceItem),
    Number.POSITIVE_INFINITY,
  );
  const serialized = capturePromptEvidenceBody(serializedItem);
  return Object.keys(source)
    .some((field) => source[field] && String(serialized[field] || "").length < source[field].length);
}

function buildRuleQueryPlanDiagnostics(ruleSearchQueries = []) {
  const normalized = (Array.isArray(ruleSearchQueries) ? ruleSearchQueries : [])
    .map((item) => ({
      subclaim: String(item?.subclaim || "").replace(/\s+/gu, " ").trim().slice(0, 160),
      checkpoint: String(item?.checkpoint || "").trim(),
      confidence: String(item?.confidence || "").trim(),
      source: String(item?.source || "").trim(),
    }))
    .filter((item) => item.subclaim || item.checkpoint);
  const seen = new Set();
  return normalized.filter((item) => {
    const key = `${item.checkpoint}\u0000${item.subclaim}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

function buildEvidenceSelectionDiagnostics(evidencePayload = {}, allowedEvidenceIds = []) {
  const allowed = new Set((allowedEvidenceIds || []).map((id) => String(id || "").trim()).filter(Boolean));
  const seen = new Set();
  const diagnostics = [];
  for (const bucket of EVIDENCE_BUCKET_ORDER) {
    for (const item of evidencePayload?.[bucket] || []) {
      const id = String(item?.id || "").trim();
      if (!id || !allowed.has(id) || seen.has(id)) continue;
      seen.add(id);
      const retrievalContext = item?.retrievalContext && typeof item.retrievalContext === "object"
        ? item.retrievalContext
        : {};
      diagnostics.push({
        id,
        type: String(item?.type || ""),
        bucket,
        title: String(item?.title || ""),
        official: item?.official === true,
        source: String(item?.source || ""),
        sourceTier: String(item?.sourceTier || ""),
        sourceAuthority: String(item?.sourceAuthority || ""),
        sourceUrl: String(item?.sourceUrl || ""),
        isDirect: item?.isDirect === true,
        matchLevel: String(item?.matchLevel || ""),
        ...(retrievalContext.scope
          ? { retrievalScope: String(retrievalContext.scope) }
          : {}),
        ...(typeof retrievalContext.relatedOnly === "boolean"
          ? { relatedOnly: retrievalContext.relatedOnly }
          : {}),
        ...((item?.matchedBy || []).length
          ? { matchedBy: item.matchedBy.map((value) => String(value)).slice(0, 8) }
          : {}),
      });
    }
  }
  return diagnostics;
}

export function selectAuthoritativeOfficialDirectCandidate({
  candidates = [],
  cardResolution = {},
  baigeAmbiguousMentions = [],
} = {}) {
  if (candidates.length !== 1) return null;
  const [candidate] = candidates;
  if (candidate?.retrievalContext?.relatedOnly === true) return null;
  if ((candidate?.matchedBy || []).includes("multi_branch_related_evidence")) return null;
  const completeIdentity = !(cardResolution.unresolvedMentions || []).length
    && !(cardResolution.ambiguousMentions || []).length
    && !(cardResolution.omittedResolvedCards || []).length
    && !(baigeAmbiguousMentions || []).length;
  const hasStructuredQuestionIdentity = candidate?.questionCardIdCount > 0;
  const exactQuestionCardSet = hasStructuredQuestionIdentity
    ? candidate?.questionCardIdCoverage === 1
      && candidate?.questionCardIdCount === (candidate?.matchedQuestionCardIds || []).length
    : candidate?.relatedQuestionCardIdCoverage === 1
      && candidate?.relatedQuestionCardIdCount > 0
      && candidate?.relatedQuestionCardIdCount
        === (candidate?.matchedRelatedQuestionCardIds || []).length;
  // Only a unique record matched from the raw/normalized user question is an
  // official direct answer. Structured-scene and semantic/card-subsumption
  // matches remain useful related evidence, but local heuristics must never
  // promote them into a focused answer route that bypasses the ordinary final
  // model comparison.
  const rawQuestionExact = candidate?.authoritativeSceneMatchReason === "raw_or_normalized_query";
  return candidate?.isDirect === true
    && candidate?.matchLevel === "official_qa_exact"
    && candidate?.type === "official_qa"
    && candidate?.authoritativeSceneMatch === true
    && rawQuestionExact
    && exactQuestionCardSet
    && completeIdentity
    && Boolean(candidate?.id)
    && Boolean(candidate?.fullText || candidate?.text || candidate?.answer || candidate?.officialText)
    ? candidate
    : null;
}

function renderGeneralPrompt(payload, answerLocale = "zh-CN") {
  const promptPayload = modelVisiblePromptPayload(payload);
  return { promptPayload, prompt: [
    ...localizedAnswerInstructions(ALLOCATION_INSTRUCTIONS, answerLocale),
    "本次用户问题、卡片原文与检索资料如下：",
    renderReadableData(promptPayload),
  ].join("\n") };
}

function modelVisiblePromptPayload(payload = {}) {
  const evidence = Array.isArray(payload.evidence)
    ? payload.evidence.map(({ bucket, ...item }) => ({
        bucket,
        ...modelVisiblePromptEvidenceItem(item),
      }))
    : Object.fromEntries(EVIDENCE_BUCKET_ORDER.map((bucket) => [
        bucket,
        (payload.evidence?.[bucket] || []).map(modelVisiblePromptEvidenceItem),
      ]));
  return { ...payload, evidence };
}

function modelVisiblePromptEvidenceItem(item = {}) {
  const retrievalContext = promptRetrievalContext(item.retrievalContext);
  const body = Object.fromEntries(Object.entries(capturePromptEvidenceBody(item))
    .filter(([, value]) => value));
  return {
    id: item.id,
    recordType: item.recordType || "",
    sourceAuthority: item.sourceAuthority || "other_reference",
    ...(item.title ? { title: item.title } : {}),
    ...((item.cards || []).length ? { cards: item.cards } : {}),
    ...((item.cardIds || []).length ? { cardIds: item.cardIds } : {}),
    ...((item.questionCardIds || []).length ? { questionCardIds: item.questionCardIds } : {}),
    ...(Object.keys(retrievalContext).length ? { retrievalContext } : {}),
    ...body,
  };
}

function buildOfficialDirectPrompt({
  userQuery,
  answerLocale = "zh-CN",
  resolvedCards = [],
  decisionChecklist = GENERIC_DECISION_CHECKLIST,
  decisionPlan = [],
  directQa = {},
  maxPromptChars,
} = {}) {
  const maxChars = Math.max(1, Number(maxPromptChars) || 12000);
  const instructions = [
    "你是游戏王 OCG 官方 Q&A 转述助手。检索器已经严格确认下面唯一的 officialQaDirectCandidate 对应用户完整问题。",
    "以该官方 Q&A 为裁定依据，完整回答用户的全部子问题；保留其中所有实质条件、例外、后续处理、次数和限制，不得添加原文没有说明的处理。",
    "decisionChecklist 和 decisionPlan 都不是证据；输出前仅在内部确认适用项均已由该官方 Q&A 处理，不要展示检查过程。",
    "resolvedCards 仅用于理解卡片身份和还原资料中的卡名占位符。",
    "正文引用所给官方 Q&A 的资料标题。",
    "面向玩家输出中文裁定：先回答，再用短段落或列表解释处理与依据。可用 Markdown，不输出 JSON、代码围栏或内部字段。引用写【资料标题】，不要输出资料 ID。",
  ];
  const cards = resolvedCards.map((card) => ({ id: card.id, name: card.name, aliases: card.aliases || [] }));
  const sourceBody = compactEvidenceTextFields(capturePromptEvidenceBody(directQa));
  const directSourceMetadata = promptSourceMetadata(directQa, "official_direct");
  const promptPayload = {
      userQuery: String(userQuery || ""),
      resolvedCards: cards,
      decisionChecklist,
      decisionPlan,
      officialQaDirectCandidate: {
        id: directQa.id,
        type: "official_qa",
        title: directQa.title || "",
        ...directSourceMetadata,
        ...sourceBody,
        sourceUrl: directQa.sourceUrl || "",
      },
  };
  const prompt = [...localizedAnswerInstructions(instructions, answerLocale), renderReadableData(promptPayload)].join("\n");
  if (prompt.length > maxChars) {
    throw evidencePromptBudgetExceeded({
      reason: "complete_reference_does_not_fit",
      evidenceId: directQa.id,
      maxPromptChars: maxChars,
    });
  }
  return { prompt, promptPayload, truncated: false };
}

function normalizePromptEvidenceSafety(evidence = {}) {
  const source = evidence && typeof evidence === "object" ? evidence : {};
  const relatedByIdentity = new Map();
  for (const bucket of EVIDENCE_BUCKET_ORDER) {
    for (const item of Array.isArray(source[bucket]) ? source[bucket] : []) {
      const id = stablePromptRecordIdentity(item);
      if (!id) continue;
      const relatedOnly = promptEvidenceMustRemainRelated(item, bucket);
      relatedByIdentity.set(id, relatedByIdentity.get(id) === true || relatedOnly);
    }
  }
  return {
    ...source,
    ...Object.fromEntries(EVIDENCE_BUCKET_ORDER.map((bucket) => [
      bucket,
      (Array.isArray(source[bucket]) ? source[bucket] : []).map((item) => {
        const id = stablePromptRecordIdentity(item);
        const relatedOnly = promptEvidenceMustRemainRelated(item, bucket)
          || (id && relatedByIdentity.get(id) === true);
        return relatedOnly ? forcePromptEvidenceRelatedOnly(item) : item;
      }),
    ])),
  };
}

function promptEvidenceMustRemainRelated(item = {}, bucket = "") {
  const scope = String(item?.retrievalContext?.scope || "");
  if (item?.retrievalContext?.relatedOnly === true || /cross[_ -]?card/iu.test(scope)) {
    return true;
  }
  if (bucket === "officialQaDirectCandidates") return false;
  return isOfficialQaOrFaqPromptItem(item);
}

function forcePromptEvidenceRelatedOnly(item = {}) {
  const matchLevel = item?.matchLevel === "official_qa_exact"
    ? "official_qa_near"
    : item?.matchLevel;
  return {
    ...item,
    type: item?.type === "official_qa" ? "related" : item?.type,
    isDirect: false,
    ...(matchLevel ? { matchLevel } : {}),
    retrievalContext: {
      ...(item?.retrievalContext || {}),
      relatedOnly: true,
    },
  };
}

function prepareEvidenceForPrompt(
  evidence,
  limits,
  warnings,
  {
    authoritativeDirectId = null,
    focusCardIds = [],
    resolvedCards = [],
    lineageTraceSink,
  } = {},
) {
  const directCandidates = Array.isArray(evidence.officialQaDirectCandidates)
    ? evidence.officialQaDirectCandidates
    : [];
  const focusedDirectCandidates = authoritativeDirectId ? directCandidates : [];
  const downgradedDirectCandidates = authoritativeDirectId
    ? []
    : directCandidates.map(downgradeOfficialDirectToRelated);
  if (downgradedDirectCandidates.length) {
    warnings.push(`official_direct_candidates_downgraded_to_related:${downgradedDirectCandidates.length}`);
  }
  const relatedCandidates = [
    ...downgradedDirectCandidates,
    ...(Array.isArray(evidence.officialQaRelated) ? evidence.officialQaRelated : []),
  ];
  const prepared = {
    officialQaDirectCandidates: limitEvidence(focusedDirectCandidates, limits.maxOfficialQa, limits.maxEvidenceTextChars, "official_direct", warnings, focusCardIds, lineageTraceSink),
    // Project every ordinary reference before applying the one shared reference
    // budget. Per-bucket slicing here would make a relevant item below the old
    // bucket cutoff impossible to recover in the unified selector.
    officialQaRelated: projectPromptEvidence(relatedCandidates, limits.maxEvidenceTextChars, "official_related", focusCardIds),
    provisionalOfficialResponses: projectPromptEvidence(evidence.provisionalOfficialResponses, limits.maxEvidenceTextChars, "official_response", focusCardIds),
    faqRelated: projectPromptEvidence(evidence.faqRelated, limits.maxEvidenceTextChars, "faq", focusCardIds),
    // Resolved cards already carry the complete effect text. A body-less card
    // evidence shell adds no fact or citation value to the model envelope.
    cardTexts: limitEvidence(
      omitRepeatedResolvedCardText(evidence.cardTexts, resolvedCards),
      Number.POSITIVE_INFINITY,
      limits.maxCardTextChars,
      "card_text",
      warnings,
      focusCardIds,
      lineageTraceSink,
    ),
    userProvidedCardTexts: limitEvidence(evidence.userProvidedCardTexts, Number.POSITIVE_INFINITY, limits.maxCardTextChars, "user_text", warnings, focusCardIds, lineageTraceSink),
    rawRelatedEvidence: projectPromptEvidence(evidence.rawRelatedEvidence, limits.maxEvidenceTextChars, "raw_related", focusCardIds),
  };
  if (authoritativeDirectId) return prepared;
  // Always pass through the identity-level selector so the same record cannot
  // reach the model twice through both a downgraded direct bucket and an
  // ordinary related bucket.  Infinite limits disable only the old budget;
  // they do not disable stable-ID deduplication.
  return limitPreparedReferenceEvidence(prepared, {
    maxChars: limits.maxReferenceChars,
    maxItems: limits.maxReferenceItems,
    focusCardIds,
    lineageTraceSink,
  }, warnings);
}

function omitRepeatedResolvedCardText(items = [], resolvedCards = []) {
  const resolved = (resolvedCards || []).map((card) => ({
    fingerprint: compactCardTextFingerprint({ text: card?.effectText || card?.text || "" }),
    identities: compactCardIdentityKeys(card),
  })).filter((item) => item.fingerprint && item.identities.size);
  return (items || []).filter((item) => {
    const fingerprint = compactCardTextFingerprint(item);
    const identities = compactCardIdentityKeys(item);
    return !fingerprint || !identities.size || !resolved.some((card) => (
      card.fingerprint === fingerprint && setsIntersect(card.identities, identities)
    ));
  });
}

function limitPreparedReferenceEvidence(prepared = {}, {
  maxChars = 16000,
  maxItems = Number.POSITIVE_INFINITY,
  focusCardIds = [],
  lineageTraceSink,
} = {}, warnings = []) {
  const safeCharBudget = Math.max(1, Math.floor(Number(maxChars) || 16000));
  const requestedItemLimit = Number(maxItems);
  const safeItemLimit = Number.isFinite(requestedItemLimit)
    ? Math.max(1, Math.floor(requestedItemLimit || 1))
    : Number.MAX_SAFE_INTEGER;
  const referenceOnly = {
    ...prepared,
    cardTexts: [],
    userProvidedCardTexts: [],
  };
  // `selectCompactEvidenceEntries` already deduplicates stable evidence
  // identities. Do not infer equivalence from similar question or answer text:
  // distinct official records may deliberately document opposite outcomes.
  const ranked = selectCompactEvidenceEntries(referenceOnly, {
    limit: Number.POSITIVE_INFINITY,
  });
  const selected = [];
  let usedChars = 2;
  for (const entry of ranked) {
    if (selected.length >= safeItemLimit) break;
    // Charge the same complete body that the ordinary renderer restores, not
    // the earlier per-item projection. Otherwise a long decisive record looks
    // artificially cheap during preselection and forces a later prompt compact.
    const restoredItem = restorePromptEvidenceBody(
      entry.item,
      Number.POSITIVE_INFINITY,
      focusCardIds,
    );
    const serializedChars = JSON.stringify({ bucket: entry.bucket, ...restoredItem }).length
      + (selected.length ? 1 : 0);
    // Never replace the highest-priority reference with shorter lower-priority
    // material merely because it exceeds this preselection budget. The total
    // prompt compact/fitter owns the exceptional single-record case.
    if (selected.length > 0 && usedChars + serializedChars > safeCharBudget) continue;
    selected.push(entry);
    usedChars += serializedChars;
  }
  const result = {
    ...prepared,
    ...Object.fromEntries(
      OFFICIAL_REFERENCE_BUCKETS.concat("rawRelatedEvidence")
        .map((bucket) => [bucket, []]),
    ),
  };
  let before = 0;
  for (const bucket of OFFICIAL_REFERENCE_BUCKETS.concat("rawRelatedEvidence")) {
    before += (prepared[bucket] || []).length;
  }
  for (const { bucket, item } of selected) result[bucket].push(item);
  if (typeof lineageTraceSink === "function") {
    emitRagPromptListTrace(lineageTraceSink, {
      type: "PROMPT_GLOBAL_SELECTION",
      stage: "prompt_reference_selection",
      channel: "references",
      beforeItems: ranked.map(({ item }) => item),
      afterItems: selected.map(({ item }) => item),
      requestLimit: Number.isFinite(requestedItemLimit) ? safeItemLimit : null,
      requestCharLimit: safeCharBudget,
      requestLimitProvenance: Number.isFinite(requestedItemLimit)
        ? "RUNTIME_CONFIG"
        : "NO_FINITE_ITEM_REQUEST_LIMIT",
      preLimitObservable: true,
    });
  }
  if (ranked.length > selected.length || usedChars > safeCharBudget) {
    warnings.push(`prompt_reference_chars_limited:${usedChars}/${safeCharBudget}:${ranked.length}->${selected.length}`);
  }
  if (Number.isFinite(requestedItemLimit) && ranked.length > safeItemLimit) {
    warnings.push(`prompt_reference_items_limited:${before}->${selected.length}`);
  }
  return result;
}

function downgradeOfficialDirectToRelated(item = {}) {
  return forcePromptEvidenceRelatedOnly({
    ...item,
    type: "related",
    isDirect: false,
    matchLevel: "official_qa_near",
    // Matching diagnostics may explain ranking, but direct-authority labels do
    // not belong in the ordinary evidence envelope seen by the final model.
    matchedBy: (item.matchedBy || []).filter((value) => ![
      "raw_or_normalized_query",
      "unique_structured_scene",
      "unique_semantic_question_subsumption",
      "unique_question_card_subsumption",
    ].includes(value)),
  });
}

function limitEvidence(
  items = [],
  limit,
  textLimit,
  label,
  warnings,
  focusCardIds = [],
  lineageTraceSink,
) {
  const source = Array.isArray(items) ? items : [];
  const bucket = promptBucketForLabel(label);
  const projected = projectPromptEvidence(source, textLimit, label, focusCardIds);
  const selected = selectPreferredEvidenceEntries(
    projected.map((item) => ({ bucket, item })),
    limit,
  ).map(({ item }) => item);
  if (typeof lineageTraceSink === "function") {
    emitRagPromptListTrace(lineageTraceSink, {
      type: "PROMPT_LOCAL_TRUNCATION",
      stage: "prompt_bucket_selection",
      channel: bucket,
      beforeItems: projected,
      afterItems: selected,
      requestLimit: limit,
      requestLimitProvenance: "RUNTIME_CONFIG",
      preLimitObservable: true,
    });
  }
  if (projected.length > selected.length) {
    warnings.push(`${label}_evidence_limited:${projected.length}->${selected.length}`);
  }
  return selected;
}

function projectPromptEvidence(items = [], textLimit, label, focusCardIds = []) {
  const source = Array.isArray(items) ? items : [];
  return source.map((item, bucketIndex) => {
    const projectionWarnings = [];
    const sourceMetadata = promptSourceMetadata(item, label);
    const structuredQa = buildStructuredOfficialQa(item, {
      textLimit,
      focusCardIds,
      label,
      warnings: projectionWarnings,
    });
    const result = {
      id: item.id,
      type: item.type,
      title: item.title,
      ...sourceMetadata,
      sourceUrl: item.sourceUrl || "",
      isDirect: item.isDirect === true,
      matchLevel: item.matchLevel || "",
      retrievalContext: promptRetrievalContext(item.retrievalContext),
      cards: item.cards || [],
      cardIds: item.cardIds || [],
      questionCardIds: item.questionCardIds || [],
      ...((item.matchedBy || []).length ? { matchedBy: item.matchedBy } : {}),
      ...((item.matchedQuestionCardIds || []).length
        ? { matchedQuestionCardIds: item.matchedQuestionCardIds }
        : {}),
    };
    if (structuredQa) Object.assign(result, structuredQa);
    else {
      Object.assign(result, compactEvidenceTextFields(capturePromptEvidenceBody(item)));
    }
    const retrievalSignals = item?.retrievalSignals && typeof item.retrievalSignals === "object"
      ? item.retrievalSignals
      : {};
    result[PROMPT_SELECTION_METADATA] = {
      retrievalScore: normalizePromptRetrievalScore(item?.retrievalScore ?? item?.score),
      bucketRank: bucketIndex + 1,
      sourceBody: capturePromptEvidenceBody(item),
      warningLabel: label,
      projectionWarnings,
      strictQueryKeys: normalizePromptSelectionValues(
        [
          ...(retrievalSignals.strictRuleQueryKeys || []),
          ...(retrievalSignals.strictSupplementalRuleQueryKeys || []),
        ],
      ),
      strictSupplementalQueryKeys: normalizePromptSelectionValues(
        retrievalSignals.strictSupplementalRuleQueryKeys || [],
      ),
      mechanisms: normalizePromptSelectionValues(
        [
          ...(retrievalSignals.ruleQueryMechanisms || []),
          ...(retrievalSignals.supplementalRuleQueryMechanisms || []),
        ],
      ),
      modelPremise: String(
        retrievalSignals.modelCandidateAssessment?.premise
          || item?.retrievalContext?.modelCandidateAssessment?.premise
          || "",
      ).trim(),
      // Private selection signal only. It is derived entirely from the
      // official question/headline and the planner query, never the answer,
      // and the Symbol metadata is stripped from the serialized prompt.
      questionBranchHeadlineAnchored:
        retrievalSignals.questionBranchHeadlineAnchored === true,
    };
    return result;
  });
}

function promptBucketForLabel(label = "") {
  return ({
    official_direct: "officialQaDirectCandidates",
    official_related: "officialQaRelated",
    official_response: "provisionalOfficialResponses",
    faq: "faqRelated",
    card_text: "cardTexts",
    user_text: "userProvidedCardTexts",
    raw_related: "rawRelatedEvidence",
  })[label] || String(label || "rawRelatedEvidence");
}

function normalizePromptSelectionValues(values = []) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean))].slice(0, 8);
}

function normalizePromptRetrievalScore(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function canonicalEvidenceBodyParts(item = {}) {
  return Object.values(capturePromptEvidenceBody(item)).filter(Boolean);
}

function capturePromptEvidenceBody(item = {}) {
  const question = String(item?.question || item?.rawQuestion || "");
  // Adapters declare only assignments they actually performed. Without that
  // source binding, parallel body fields remain independent complete blocks.
  const fullTextIsProjection = (item.fullTextProjectionOf === "text" && item.text)
    || (item.fullTextProjectionOf === "answer" && item.answer)
    || (item.fullTextProjectionOf === "conclusion"
      && !item.answer && !item.officialAnswer && item.conclusion);
  const fullText = fullTextIsProjection ? "" : String(item.fullText || "");
  const text = String(item.text || "");
  const useFullText = fullText && (!text || item.textProjectionOf === "fullText");
  return Object.freeze({
    question,
    detailedScene: String(
      item?.rawDetailedQuestion
        || item?.detailedScene
        || item?.detailedQuestion
        || (item?.scenario && item.scenario !== question ? item.scenario : "")
        || "",
    ),
    ...(item.cardReferenceContext
      ? { cardReferenceContext: String(item.cardReferenceContext) }
      : {}),
    answer: String(item?.answer || item?.officialAnswer || item?.conclusion || ""),
    text: useFullText ? fullText : text,
    ...(fullText && !useFullText ? { fullText } : {}),
    ...(item.officialText ? { officialText: String(item.officialText) } : {}),
  });
}

function promptEvidenceBodySource(item = {}) {
  const sourceBody = item?.[PROMPT_SELECTION_METADATA]?.sourceBody;
  return sourceBody && typeof sourceBody === "object"
    ? sourceBody
    : capturePromptEvidenceBody(item);
}

function restorePromptEvidenceBody(item = {}, textLimit, focusCardIds = []) {
  if (item?.retrievalContext?.textProvidedBy === "resolvedCards") return { ...item };
  const result = { ...item };
  for (const key of [
    "question",
    "detailedScene",
    "cardReferenceContext",
    "answer",
    "text",
    "fullText",
    "officialText",
  ]) delete result[key];
  return Object.assign(
    result,
    compactEvidenceTextFields(promptEvidenceBodySource(item), textLimit, focusCardIds),
  );
}

function promptSourceMetadata(item = {}, label = "") {
  const recordType = String(item.recordType || inferPromptRecordType(item, label));
  const source = String(item.source || item.sourceName || item.sourceType || "");
  const declaredSourceAuthority = String(item.sourceAuthority || "").trim();
  const official = typeof item.official === "boolean"
    ? item.official
    : ["official_database", "official_reference"].includes(declaredSourceAuthority)
      ? true
      : declaredSourceAuthority
        ? false
        : isOfficialPromptEvidence(recordType, label);
  const sourceTier = String(item.sourceTier || inferPromptSourceTier({
    item,
    label,
    recordType,
    source,
    official,
  }));
  const sourceAuthority = declaredSourceAuthority || inferPromptSourceAuthority({
    item,
    label,
    recordType,
    source,
    sourceTier,
    official,
  });
  return {
    official,
    recordType,
    source,
    sourceTier,
    sourceAuthority,
  };
}

function inferPromptRecordType(item = {}, label = "") {
  if (["official_direct", "official_related", "official_response"].includes(label)) return "qa";
  if (label === "faq") return "card-faq";
  if (label === "card_text") return "card-text";
  if (label === "user_text") return "user-provided-card-text";
  if (String(item.type || "") === "rulebook") return "rule-doc";
  return String(item.type || "related");
}

function isOfficialPromptEvidence(recordType, label) {
  return ["qa", "card-faq", "official-database"].includes(recordType)
    || ["official_direct", "official_related", "official_response", "faq"].includes(label);
}

function inferPromptSourceTier({ label, recordType, source, official }) {
  if (recordType === "card-text" || label === "card_text") return "S1_CARD_TEXT";
  if (label === "user_text") return "USER_PROVIDED";
  if (recordType === "rule-doc" || /ocg[-_ ]?rule|community|社区|社群/iu.test(source)) return "S2_COMMUNITY_REFERENCE";
  if (!official) return "S3_OTHER_REFERENCE";
  if (["qa", "card-faq", "official-database"].includes(recordType)) return "S0_OFFICIAL_DB_MIRROR";
  if (label === "official_response") return "S0_OFFICIAL_RESPONSE";
  if (official) return "S0_OFFICIAL_REFERENCE";
  return "S3_OTHER_REFERENCE";
}

function inferPromptSourceAuthority({ label, recordType, source, sourceTier, official }) {
  if (recordType === "card-text" || label === "card_text") return "card_text_mirror";
  if (label === "user_text" || recordType === "user-provided-card-text") return "user_provided_text";
  if (recordType === "rule-doc" || /ocg[-_ ]?rule|community|社区|社群/iu.test(`${source} ${sourceTier}`)) {
    return "community_reference";
  }
  if (!official) return "other_reference";
  if (["qa", "card-faq", "official-database"].includes(recordType)
    || sourceTier === "S0_OFFICIAL_DB_MIRROR") {
    return "official_database";
  }
  if (label === "official_response" || /^S0_OFFICIAL/u.test(sourceTier) || official) {
    return "official_reference";
  }
  return "other_reference";
}

function buildStructuredOfficialQa(item = {}, {
  textLimit,
  focusCardIds,
  label,
  warnings,
} = {}) {
  const recordType = String(item.recordType || inferPromptRecordType(item, label));
  if (!["qa", "card-faq", "official-database"].includes(recordType)
    && !["official_direct", "official_related", "official_response", "faq"].includes(label)) {
    return null;
  }
  const fields = compactEvidenceTextFields(capturePromptEvidenceBody(item));
  return Object.keys(fields).length ? fields : null;
}

function buildCompactRagPrompt({ payload, maxPromptChars, answerLocale = "zh-CN" }) {
  const maxChars = Math.max(1, Number(maxPromptChars) || 12000);
  const focusCardIds = (payload.resolvedCards || [])
    .map((card) => String(card?.id || "").trim())
    .filter(Boolean);
  const prioritizedEntries = selectCompactEvidenceEntries(payload.evidence || {}, {
    resolvedCards: payload.resolvedCards || [],
    limit: Number.POSITIVE_INFINITY,
  });
  const variants = buildCompactPromptVariants(payload, answerLocale);
  let bestWholeAttempt = null;
  let smallestBaseAttempt = null;
  for (const variant of variants) {
    const attempt = packWholeEvidenceEntries({
      entries: prioritizedEntries,
      variant,
      focusCardIds,
      maxChars,
    });
    if (attempt.prompt && (attempt.selectedCount > 0 || prioritizedEntries.length === 0)) {
      if (!bestWholeAttempt || attempt.selectedCount > bestWholeAttempt.attempt.selectedCount) {
        bestWholeAttempt = { attempt, variant };
      }
    }
    if (attempt.baseFits) smallestBaseAttempt = { attempt, variant };
  }
  if (bestWholeAttempt) return bestWholeAttempt.attempt;
  throw evidencePromptBudgetExceeded({
    reason: smallestBaseAttempt ? "complete_reference_does_not_fit" : "fixed_envelope_does_not_fit",
    evidenceId: prioritizedEntries[0]?.item?.id,
    maxPromptChars: maxChars,
  });
}

function evidencePromptBudgetExceeded(details = {}) {
  const error = new Error("证据准备失败：完整证据提示无法装入预算，本次未生成裁定。");
  error.code = "evidence_prompt_budget_exceeded";
  error.statusCode = 503;
  error.details = details;
  return error;
}

function buildCompactPromptVariants(payload = {}, answerLocale = "zh-CN") {
  const emptyEvidence = Object.fromEntries(EVIDENCE_BUCKET_ORDER.map((bucket) => [bucket, []]));
  return [{
    mode: "buckets",
    basePayload: {
      ...payload,
      evidence: emptyEvidence,
      allowedEvidenceIds: [],
    },
    render: (compactPayload) => renderGeneralPrompt(compactPayload, answerLocale),
  }, {
    mode: "array",
    basePayload: {
      userQuery: String(payload.userQuery || ""),
      resolvedCards: (payload.resolvedCards || []).map((card) => ({
        ...card,
        effectText: String(card.effectText || ""),
      })),
      unresolvedMentions: (payload.unresolvedMentions || []).slice(0, 8),
      ambiguousMentions: (payload.ambiguousMentions || []).slice(0, 8),
      decisionChecklist: (payload.decisionChecklist || []).slice(0, 4),
      decisionPlan: (payload.decisionPlan || []).slice(0, 8),
      evidence: [],
      allowedEvidenceIds: [],
    },
    render: (compactPayload) => {
      const promptPayload = modelVisiblePromptPayload(compactPayload);
      return { promptPayload, prompt: [
      "仅依据用户问题、卡片原文和所给资料，逐个子问题推理；不得编造。先在内部逐项核对 decisionChecklist 和 decisionPlan，但不得把它们当证据或输出检查过程。只有完整对应本题的 official direct Q&A 才能称为官方直接裁定，相关资料与卡文只能支持分析。",
      "typeLine 为来源的完整卡片类型；resolutionSource 为 card_text_reference 的卡片只是卡文引用，不能据此添加题面状态。",
       ...localizedAnswerInstructions(["面向玩家输出中文裁定：先回答，再用短段落或列表解释处理与依据。可用 Markdown，不输出 JSON、代码围栏或内部字段。引用写【资料标题】，标题须对应 allowedEvidenceIds 中真实资料；不要输出资料 ID。用自然中文说明证据范围，不解释 relatedOnly、officialQaDirectCandidates、sourceAuthority 等内部字段或程序状态。"], answerLocale),
      renderReadableData(promptPayload),
    ].join("\n") };
    },
  }];
}

function localizedAnswerInstructions(instructions, locale) {
  if (locale === "zh-CN") return instructions;
  const language = locale === "en" ? "英文" : locale === "ja" ? "日文" : null;
  if (!language) throw new TypeError("Unsupported answerLocale");
  // Only the fixed instruction strings change. Evidence bodies are never
  // rewritten or translated before the final model reads them.
  return instructions.map((line) => line.replaceAll("中文", language));
}

function packWholeEvidenceEntries({ entries, variant, focusCardIds, maxChars }) {
  const fullEntries = entries.map(({ bucket, item }) => ({
    bucket,
    item: compactPromptEvidenceItem(item, Number.POSITIVE_INFINITY, focusCardIds),
  }));
  const empty = variant.render(buildPackedPromptPayload(
    variant.basePayload,
    [],
    variant.mode,
  ));
  if (empty.prompt.length > maxChars) {
    return { prompt: "", selectedCount: 0, baseFits: false };
  }

  let lower = 1;
  let upper = fullEntries.length;
  let best = empty;
  let bestCount = 0;
  while (lower <= upper) {
    const count = Math.floor((lower + upper) / 2);
    const rendered = variant.render(buildPackedPromptPayload(
      variant.basePayload,
      fullEntries.slice(0, count),
      variant.mode,
    ));
    if (rendered.prompt.length <= maxChars) {
      best = rendered;
      bestCount = count;
      lower = count + 1;
    } else {
      upper = count - 1;
    }
  }
  return {
    ...best,
    selectedCount: bestCount,
    baseFits: true,
  };
}

function buildPackedPromptPayload(basePayload = {}, entries = [], mode = "buckets") {
  const ids = [...new Set(entries
    .map(({ item }) => String(item?.id || "").trim())
    .filter(Boolean))];
  if (mode === "array") {
    return {
      ...basePayload,
      evidence: entries.map(({ bucket, item }) => ({ bucket, ...item })),
      allowedEvidenceIds: ids,
    };
  }
  const evidence = Object.fromEntries(EVIDENCE_BUCKET_ORDER.map((bucket) => [bucket, []]));
  for (const { bucket, item } of entries) {
    if (!evidence[bucket]) evidence[bucket] = [];
    evidence[bucket].push(item);
  }
  return { ...basePayload, evidence, allowedEvidenceIds: ids };
}

function compactEvidencePriorityEntries(evidence = {}, { resolvedCards = [] } = {}) {
  const cardTextEntries = dedupeCompactCardTextEntries(
    interleavePromptBuckets(evidence, CARD_TEXT_BUCKETS),
    resolvedCards,
  );
  const officialEntries = interleavePromptBuckets(evidence, OFFICIAL_REFERENCE_BUCKETS);
  const rawEntries = (evidence.rawRelatedEvidence || []).map((item) => ({
    bucket: "rawRelatedEvidence",
    item,
  }));
  const officialRawEntries = rawEntries.filter(({ item }) => (
    item?.sourceAuthority === "official_database" || item?.sourceAuthority === "official_reference"
  ));
  const nonCommunityRawEntries = rawEntries.filter(({ item }) => (
    item?.sourceAuthority !== "official_database"
    && item?.sourceAuthority !== "official_reference"
    && item?.sourceAuthority !== "community_reference"
  ));
  const communityEntries = rawEntries.filter(({ item }) => item?.sourceAuthority === "community_reference");
  return [
    ...cardTextEntries,
    ...officialEntries,
    ...officialRawEntries,
    ...nonCommunityRawEntries,
    ...communityEntries,
  ];
}

function selectCompactEvidenceEntries(evidence = {}, {
  resolvedCards = [],
  limit = 1,
} = {}) {
  return selectPreferredEvidenceEntries(
    compactEvidencePriorityEntries(evidence, { resolvedCards }),
    limit,
  );
}

function selectPreferredEvidenceEntries(entries = [], limit = 1) {
  const requestedLimit = Number(limit);
  const safeLimit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.floor(requestedLimit || 1))
    : Number.MAX_SAFE_INTEGER;
  const preferredByIdentity = new Map();
  const entriesByIdentity = new Map();
  for (const entry of entries) {
    const key = compactEvidenceEntryKey(entry);
    const identityEntries = entriesByIdentity.get(key) || [];
    identityEntries.push(entry);
    entriesByIdentity.set(key, identityEntries);
    const previous = preferredByIdentity.get(key);
    if (!previous || compareEvidenceProjection(entry, previous) < 0) {
      preferredByIdentity.set(key, entry);
    }
  }
  return [...preferredByIdentity.entries()]
    .map(([key, entry]) => mergePromptIdentitySafety(entry, entriesByIdentity.get(key)))
    .sort(compareEvidenceSelectionPriority)
    .slice(0, safeLimit);
}

function mergePromptIdentitySafety(preferred = {}, identityEntries = []) {
  const relatedEntries = (identityEntries || []).filter(({ item }) => (
    item?.retrievalContext?.relatedOnly === true
  ));
  if (!relatedEntries.length) return preferred;
  const crossCardScope = relatedEntries
    .map(({ item }) => String(item?.retrievalContext?.scope || ""))
    .find((scope) => /cross[_ -]?card/iu.test(scope));
  return {
    ...preferred,
    item: forcePromptEvidenceRelatedOnly({
      ...preferred.item,
      retrievalContext: {
        ...(preferred.item?.retrievalContext || {}),
        ...(crossCardScope ? { scope: crossCardScope } : {}),
        relatedOnly: true,
      },
    }),
  };
}

function compareEvidenceProjection(left = {}, right = {}) {
  return compareEvidenceSelectionPriority(left, right)
    || evidenceProjectionStableKey(left).localeCompare(evidenceProjectionStableKey(right));
}

function compareEvidenceSelectionPriority(left = {}, right = {}) {
  const leftMetadata = left?.item?.[PROMPT_SELECTION_METADATA] || {};
  const rightMetadata = right?.item?.[PROMPT_SELECTION_METADATA] || {};
  return evidenceFactLayerRank(right) - evidenceFactLayerRank(left)
    || Number(rightMetadata.questionBranchHeadlineAnchored === true)
      - Number(leftMetadata.questionBranchHeadlineAnchored === true)
    || Number(rightMetadata.retrievalScore || 0) - Number(leftMetadata.retrievalScore || 0)
    || evidenceAuthorityRank(right?.item) - evidenceAuthorityRank(left?.item)
    || compactEvidenceEntryKey(left).localeCompare(compactEvidenceEntryKey(right));
}

function isOfficialQaOrFaqPromptItem(item = {}) {
  return ["qa", "card-faq", "official-database"].includes(String(item?.recordType || ""))
    && (
      item?.official === true
      || ["official_database", "official_reference"].includes(item?.sourceAuthority)
      || /official|yugioh.*database|konami/iu.test(String(item?.source || ""))
    );
}

function evidenceProjectionStableKey({ bucket, item } = {}) {
  return [
    String(bucket || ""),
    String(item?.recordType || ""),
    String(item?.title || ""),
    ...canonicalEvidenceBodyParts(item),
  ].join("\u0000");
}

function evidenceFactLayerRank({ bucket } = {}) {
  return CARD_TEXT_BUCKETS.includes(bucket) ? 2 : 1;
}

function evidenceAuthorityRank(item = {}) {
  if (item?.sourceAuthority === "official_database") return 4;
  if (["official_reference", "card_text_mirror"].includes(item?.sourceAuthority) || item?.official === true) return 3;
  if (item?.sourceAuthority === "user_provided_text") return 2;
  if (item?.sourceAuthority === "community_reference") return 1;
  return 0;
}

function promptRetrievalContext(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    ...(source.scope ? { scope: String(source.scope) } : {}),
    ...(source.relatedOnly === true ? { relatedOnly: true } : {}),
  };
}

function compactEvidenceEntryKey({ bucket, item } = {}) {
  const id = stablePromptRecordIdentity(item);
  if (id) return `id:${id}`;
  const bodyFingerprint = compactCardTextFingerprint(item)
    || canonicalEvidenceBodyParts(item)
      .join("\n")
      .normalize("NFKC")
      .replace(/\s+/gu, "")
      .trim();
  return `${String(bucket || "")}:${bodyFingerprint || evidenceProjectionStableKey({ bucket, item })}`;
}

function stablePromptRecordIdentity(item = {}) {
  return String(item?.id || item?.evidenceId || item?.stableId || "")
    .trim()
    .replace(/@[a-f0-9]{8,}(?=#|$)/iu, "");
}

function dedupeCompactCardTextEntries(entries = [], resolvedCards = []) {
  const seen = (resolvedCards || [])
    .map((card) => ({
      fingerprint: compactCardTextFingerprint({ text: card?.effectText || card?.text || "" }),
      identities: compactCardIdentityKeys(card),
    }))
    .filter((item) => item.fingerprint && item.identities.size);
  return [...entries].sort(compareEvidenceSelectionPriority).filter(({ item }) => {
    const fingerprint = compactCardTextFingerprint(item);
    if (!fingerprint && item?.retrievalContext?.textProvidedBy === "resolvedCards") {
      return false;
    }
    if (!fingerprint) return true;
    const identities = compactCardIdentityKeys(item);
    const duplicate = identities.size && seen.some((previous) => (
      previous.fingerprint === fingerprint
      && setsIntersect(previous.identities, identities)
    ));
    if (duplicate) return false;
    if (identities.size) seen.push({ fingerprint, identities });
    return true;
  });
}

function compactCardIdentityKeys(item = {}) {
  const ids = [item?.id, item?.cardId, ...(item?.cardIds || [])]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .map((value) => `id:${value}`);
  const names = [
    item?.name,
    item?.cnName,
    item?.jaName,
    item?.enName,
    ...(item?.aliases || []),
    ...(item?.cards || []),
  ].map((value) => String(value || "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/\s+/gu, "")
    .trim())
    .filter(Boolean)
    .map((value) => `name:${value}`);
  return new Set([...ids, ...names]);
}

function setsIntersect(left, right) {
  for (const value of left) if (right.has(value)) return true;
  return false;
}

function compactCardTextFingerprint(item = {}) {
  return String(item?.text || item?.effectText || "")
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .trim();
}

function interleavePromptBuckets(evidence, buckets) {
  const entries = [];
  for (let index = 0; ; index += 1) {
    let added = false;
    for (const bucket of buckets) {
      const item = evidence?.[bucket]?.[index];
      if (!item) continue;
      entries.push({ bucket, item });
      added = true;
    }
    if (!added) return entries;
  }
}

function compactPromptEvidenceItem(item = {}, textLimit, focusCardIds) {
  const result = {
    id: item.id,
    type: item.type,
    title: item.title,
    official: item.official === true,
    recordType: item.recordType || "",
    source: item.source || "",
    sourceTier: item.sourceTier || "",
    sourceAuthority: item.sourceAuthority || "other_reference",
    retrievalContext: promptRetrievalContext(item.retrievalContext),
    cards: item.cards || [],
    cardIds: item.cardIds || [],
    questionCardIds: item.questionCardIds || [],
    ...compactEvidenceTextFields(promptEvidenceBodySource(item), textLimit, focusCardIds),
    sourceUrl: item.sourceUrl || "",
    isDirect: item.isDirect === true,
    matchLevel: item.matchLevel || "",
  };
  const previousMetadata = item?.[PROMPT_SELECTION_METADATA] || {};
  result[PROMPT_SELECTION_METADATA] = {
    ...previousMetadata,
    strictQueryKeys: previousMetadata.strictQueryKeys || [],
    strictSupplementalQueryKeys: previousMetadata.strictSupplementalQueryKeys || [],
    mechanisms: previousMetadata.mechanisms || [],
    modelPremise: previousMetadata.modelPremise || "",
    questionBranchHeadlineAnchored:
      previousMetadata.questionBranchHeadlineAnchored === true,
  };
  return result;
}

function compactEvidenceTextFields(item = {}, textLimit, focusCardIds = []) {
  return Object.fromEntries(Object.entries(capturePromptEvidenceBody(item))
    .filter(([, value]) => value));
}

// Canonical card fields for model input. Reuse this projection for retrieval
// and final generation; display assets and adapter diagnostics stay upstream.
export function summarizeCards(cards) {
  return cards.map((card) => ({
    id: card.id || card.cardId || "",
    name: card.name || card.cnName || card.jaName || card.enName || "",
    aliases: card.aliases || [],
    cardType: card.cardType || card.type || "",
    typeLine: card.typeLine || "",
    resolutionSource: card.resolutionSource || "",
    attribute: card.attribute ?? "",
    race: card.race ?? "",
    atk: card.atk ?? null,
    def: card.def ?? null,
    level: card.level ?? null,
    rank: card.rank ?? null,
    link: card.link ?? null,
    properties: card.properties || [],
    monsterProperties: card.monsterProperties || [],
    source: card.source || "",
    effectText: card.effectText || card.text || "",
    ...(card.pendulumEffectText ? { pendulumEffectText: card.pendulumEffectText } : {}),
    ...(card.pendulumScale != null ? { pendulumScale: card.pendulumScale } : {}),
  }));
}

function readNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}
