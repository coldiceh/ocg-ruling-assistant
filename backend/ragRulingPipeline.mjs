import { createHash } from "node:crypto";
import { withQaSourceDisplayTitles } from './qaSourceDisplayRuntime.mjs';
import { extractRagCards, findCatalogNameContainmentCandidates, normalizeCardKey } from "./ragCardExtractor.mjs";
import { buildCardNicknameReferences, applyCardNicknameResolution } from './ragCardNicknames.mjs';
import { loadCardNicknameData } from './ragCardNicknameData.mjs';
import {CARD_CANDIDATE_CONFIRMATION_LIMITS, confirmPendingCardCandidates} from './ragCardCandidateConfirmation.mjs';
import {findDescribedCardCandidates} from './ragDescribedCardCandidates.mjs';
import { PRERELEASE_EVIDENCE_TYPE, PRERELEASE_TEXT_SOURCE, applyPrereleaseCards, loadPrereleaseCards,
  prereleaseCardNotice, prereleaseCardsEnabled, prereleaseCardsInAnswer } from './prereleaseCards.mjs';
import {
  loadRagData,
  loadPreparedRagCardData,
  retrieveRagEvidence,
} from "./ragEvidenceRetriever.mjs";
import {
  callCardNameExtractionModel,
  callCardIdentitySelectionModel,
  callRagModel,
  callRuleQueryExtractionModel,
  isServerOwnedPrivateEvaluationEnv,
} from "./ragModelClient.mjs";
import { buildRagRulingPromptBundle } from "./ragRulingPrompt.mjs";
import { buildOfficialQaJudgeInput } from "./officialQaCorrespondence.mjs";
import { createCloudEvidenceProvider } from './cloudEvidenceProvider.mjs';
import { generateCloudEvidencePlan } from './cloudEvidencePlan.mjs';
import { createGeminiBoundedEvidenceProvider as createGeminiRuleQaEvidenceProvider,
  prepareBoundedEvidenceIndexes } from './geminiBoundedEvidenceProvider.mjs';
import { loadGeminiRuleQaAssets } from './geminiRuleQaAssets.mjs';
import { fileURLToPath } from 'node:url';
import { runCloudBudgetedQuestion, cloudSiliconFlowCallbacks } from './cloudRequestBudget.mjs';
import { hasNumberedCardIdentityConflict } from "./numberedCardIdentity.mjs";
import { retrieveExactOfficialQaDirect } from "./officialQaExactDirect.mjs";
import { resolveRagDataRevision } from "./ragDataRevisionManifest.mjs";
import { safeQueryAuditRetrievalTimings } from './queryAuditStore.mjs';
import { decideEvidenceSupplement, evidenceSupplementTelemetry,
  runEvidenceSupplementRound } from './evidenceSupplementRound.mjs';
import {
  beginPrivateEvaluationStage,
  createPrivateEvaluationDiagnostics,
} from "./privateEvaluationDiagnostics.mjs";
import {
  attestTrustedFrozenResolvedCard,
  hasTrustedFrozenCardResolutionAttestation,
} from "../scripts/lib/retrieval-evidence-lineage.mjs";

const defaultSnapshotRevisionCache = new WeakMap();

// Set once a preload has finished building the card snapshot and evidence
// indexes in this process. Before that, the preload runs synchronous parsing and
// index construction on the main loop for several seconds (cold start). Callers
// use this mechanical fact to avoid running that work concurrently with a
// latency-bounded model call, whose reply could not be processed in time.
let requestAssetsResident = false;

export function ragRequestAssetsResident() {
  return requestAssetsResident;
}

// This only starts local, version-bound snapshot work. No network cache or
// model request is created until the ordinary retrieval stage consumes it.
export function preloadRagRequestAssets({
  env = {},
  dataDir,
  loadData = loadRagData,
  loadPreparedData = loadPreparedRagCardData,
  loadGeminiAssets = loadGeminiRuleQaAssets,
  prepareGeminiIndexes = prepareBoundedEvidenceIndexes,
  officialQaExactAlreadyChecked = false,
} = {}) {
  if (env.RAG_EVIDENCE_PIPELINE !== 'cloud_evidence_v1'
      || !/^(?:1|true|yes|on)$/iu.test(String(env.GEMINI_RULE_QA_ENABLED || '').trim())) return undefined;
  const observe = (promise) => {
    // An early scope rejection may never consume the preload. The same
    // rejection remains available to the normal pipeline when it does proceed.
    promise.catch(() => {});
    return promise;
  };
  const data = observe((officialQaExactAlreadyChecked ? loadPreparedData : loadData)(dataDir));
  const geminiAssets = observe(loadGeminiAssets({
    dataDir: env.GEMINI_RULE_QA_DATA_DIR || fileURLToPath(new URL('../data', import.meta.url)),
  }));
  const geminiIndexes = observe(Promise.all([data, geminiAssets]).then(async ([, assets]) => {
    // Yield once after card data becomes ready. This is early local work, not
    // a worker thread: synchronous index construction still uses the main loop.
    await new Promise(resolve => setImmediate(resolve));
    const indexes = await prepareGeminiIndexes(assets);
    requestAssetsResident = true;
    return indexes;
  }));
  return {
    data, geminiAssets, geminiIndexes,
  };
}
/**
 * Card-name extraction only needs the question and the card snapshot, so the
 * public entry can start it while the scope classifier is still running. The
 * pipeline consumes the result when it reaches the extraction stage and only
 * reuses it when the snapshot identity and data revision match its own.
 */
export function startCardNameExtraction({
  question,
  env = globalThis.process?.env || {},
  preloadedAssets,
  dataDir,
  cards,
  cardModelInvoker,
  fetchImpl,
  dryRun,
  now,
  signal,
  loadPreparedData = loadPreparedRagCardData,
  prereleaseCards,
} = {}) {
  const startedAt = Date.now();
  const query = String(question || "").trim();
  const work = (async () => {
    const data = cards
      ? { cards }
      : await (preloadedAssets?.data || loadPreparedData(dataDir));
    const dataRevision = buildRagDataRevision(data, env, { cacheByIdentity: !cards });
    const dataLoadMs = elapsedMs(startedAt);
    signal?.throwIfAborted?.();
    const prepared = prepareCardNameExtractionInput(query, data);
    const modelStartedAt = Date.now();
    let cardNameModel = await callCardNameExtractionModel({
      userQuery: query,
      cardNicknameReferences: prepared.cardNicknameReferences,
      cardNameReferences: prepared.cardNameReferences,
      dataRevision,
      env,
      modelInvoker: cardModelInvoker,
      fetchImpl,
      dryRun,
      now,
      signal,
    });
    const extractionMs = elapsedMs(modelStartedAt);
    const confirmed = await resolveExtractedCardNames({query, data, cardNameModel, ...prepared,
      dataRevision, env, modelInvoker: cardModelInvoker, fetchImpl, dryRun, now, signal, prereleaseCards});
    cardNameModel = mergeCardNameSelectionTelemetry(cardNameModel, confirmed.selectionModel);
    return {
      data, dataRevision, query,
      localCardResolution: prepared.localCardResolution,
      cardNicknameReferences: prepared.cardNicknameReferences,
      cardNameModel,
      cardResolution: confirmed.cardResolution,
      candidateConfirmation: confirmed.candidateConfirmation,
      timingsMs: { dataLoad: dataLoadMs, deterministicPreflight: prepared.preflightMs,
        initialCardNameExtraction: extractionMs,
        candidateConfirmation: confirmed.candidateConfirmation.timingsMs.total,
        auxiliaryExtractionModels: elapsedMs(modelStartedAt), total: elapsedMs(startedAt) },
      startedAt,
    };
  })();
  // The pipeline awaits this later; an early rejection must not surface as an
  // unhandled rejection when the request is denied before extraction.
  work.catch(() => {});
  return work;
}

function prepareCardNameExtractionInput(query, data) {
  const preflightStartedAt = Date.now();
  const localCardResolution = extractRagCards(query, { cards: data.cards || [] });
  const cardNicknameReferences = buildCardNicknameReferences(query, data.cards || [], loadCardNicknameData());
  const cardNameReferences = buildCardNameReferences(localCardResolution, data.cards || []);
  return { localCardResolution, cardNicknameReferences, cardNameReferences, preflightMs: elapsedMs(preflightStartedAt) };
}

function buildCardNameReferences(localCardResolution, cards = []) {
  return (localCardResolution?.resolvedCards || []).flatMap((match) => {
    // This explicit provenance tag identifies a card-text expansion, not
    // a query match. Omitting its name hint does not remove any evidence
    // or override the model; the existing tag is the direct observation.
    if (match.resolutionSource === "card_text_reference") return [];
    const card = cards.find((item) => String(item.id) === String(match.id));
    if (!card) return [];
    // Read names from the canonical record: resolved aliases can include
    // a query fragment inferred by local matching.
    return [{ input: match.input, name: card.name || "", cnName: card.cnName || "",
      jaName: card.jaName || "", enName: card.enName || "", aliases: card.aliases || [] }];
  });
}

async function resolveExtractedCardNames({query, data, cardNameModel, localCardResolution,
  cardNicknameReferences, prereleaseCards, ...options}) {
  const base = cardNameModel.typedMentionSetProvided === true || (cardNameModel.candidates || []).length
    ? extractRagCards(query, {cards: data.cards || [], modelCardNameCandidates: cardNameModel.candidates || [],
      ...(cardNameModel.typedMentionSetProvided === true ? {mentionSetSource: 'typed_model'} : {})})
    : localCardResolution;
  const described = addDescribedCardProposals(applyCardNicknameResolution(base, {
    query, cards: data.cards || [], references: cardNicknameReferences,
  }), cardNameModel.describedCards, data.cards || []);
  // A pending name that is a pre-release card is marked here and gets its text from the list; candidate
  // confirmation below leaves a marked mention alone.
  const cardResolution = withPrereleaseCards(addUnreferencedGroupMentionProposals(described, {
    query, cards: data.cards || [],
    groupMentions: cardNameModel.typedMentionSetProvided === true ? cardNameModel.groupMentions : [],
    referencedInputs: [...buildCardNameReferences(localCardResolution, data.cards || []),
      ...(cardNicknameReferences || [])].map(reference => reference.input),
  }), {cards: data.cards || [], env: options.env, prereleaseCards});
  return withdrawUnselectedGroupMentionProposals(
    await confirmPendingCardCandidates({userQuery: query, cardResolution, cards: data.cards || [], ...options}));
}

// Pre-release cards (prereleaseCards.mjs): cards MyCard carries before their release, which the official card
// list does not have. On with PRERELEASE_CARDS_ENABLED; a caller's own list is used as given.
function withPrereleaseCards(cardResolution, {cards = [], env = {}, prereleaseCards} = {}) {
  const list = Array.isArray(prereleaseCards) ? prereleaseCards
    : prereleaseCardsEnabled(env) ? loadPrereleaseCards() : null;
  return list?.length ? applyPrereleaseCards(cardResolution, {prereleaseCards: list, catalogCards: cards}) : cardResolution;
}

// The extractor classifies each surface as a card or a group, and only sees the
// local catalog through the references above. A group surface for which it was
// shown no reference was classified without that evidence; when the surface
// is contained in the stored names of a few catalog records (e.g. a name
// written without its prefix or suffix), those records become proposals for the
// existing confirmation step, which reads the question and full card texts and
// may select one or none. This never binds by itself, and a surface the
// extractor saw a reference for keeps its group classification.
function addUnreferencedGroupMentionProposals(cardResolution, {query, cards = [], groupMentions = [],
  referencedInputs = []} = {}) {
  if (!Array.isArray(groupMentions) || !groupMentions.length) return cardResolution;
  const text = String(query || '').normalize('NFKC');
  const referencedKeys = new Set(referencedInputs.map(normalizeCardKey).filter(Boolean));
  const resolvedCards = cardResolution.resolvedCards || [];
  const resolvedIds = new Set(resolvedCards.map(card => String(card.cid || card.id || card.cardId || '')));
  const unresolvedMentions = [...(cardResolution.unresolvedMentions || [])];
  const mentionKeys = [...resolvedCards, ...unresolvedMentions, ...(cardResolution.ambiguousMentions || [])]
    .map(mention => normalizeCardKey(mention.input)).filter(Boolean);
  let added = false;
  for (const surface of groupMentions) {
    const input = String(surface || '').trim(), key = normalizeCardKey(input);
    // Only the player's own wording can become a mention, once, and not as a
    // part of another mention's wording.
    if (!key || !text.includes(input.normalize('NFKC')) || referencedKeys.has(key)
      || mentionKeys.some(other => other.includes(key))) continue;
    const ids = findCatalogNameContainmentCandidates(cards, input,
      {limit: CARD_CANDIDATE_CONFIRMATION_LIMITS.candidatesPerMention}).filter(id => !resolvedIds.has(id));
    if (!ids.length) continue;
    unresolvedMentions.push({input, reason: 'model_group_mention_catalog_name', source: 'model_card_name_extractor',
      confidence: 'low', searchTexts: [], canonicalNames: [], proposedCardIds: ids, groupMentionProposal: true});
    mentionKeys.push(key);
    added = true;
  }
  return added ? {...cardResolution, unresolvedMentions} : cardResolution;
}

// A group surface the selector did not select (null, failed call, or beyond the
// per-question mention limit) returns to the extractor's group classification.
function withdrawUnselectedGroupMentionProposals(confirmed) {
  const unresolved = confirmed.cardResolution.unresolvedMentions || [];
  if (!unresolved.some(mention => mention.groupMentionProposal === true)) return confirmed;
  return {...confirmed, cardResolution: {...confirmed.cardResolution,
    unresolvedMentions: unresolved.filter(mention => mention.groupMentionProposal !== true)}};
}

// A "series + card kind" description names no card. Catalog records whose
// English name contains the model-reported series name and whose stored kind
// matches become proposals for confirmation; they never bind by themselves.
function addDescribedCardProposals(cardResolution, describedCards = [], cards = []) {
  if (!Array.isArray(describedCards) || !describedCards.length) return cardResolution;
  const resolvedKeys = new Set((cardResolution.resolvedCards || []).map(card => normalizeCardKey(card.input)));
  const unresolvedMentions = [...(cardResolution.unresolvedMentions || [])];
  const ambiguousMentions = [...(cardResolution.ambiguousMentions || [])];
  for (const item of describedCards) {
    const key = normalizeCardKey(item.originalText);
    if (!key || resolvedKeys.has(key)) continue;
    const ids = findDescribedCardCandidates(cards, item);
    if (!ids.length) continue;
    const describedCard = {archetypeEnName: item.archetypeEnName, cardKind: item.cardKind};
    const pendingIndex = unresolvedMentions.findIndex(mention => normalizeCardKey(mention.input) === key);
    const ambiguousIndex = ambiguousMentions.findIndex(mention => normalizeCardKey(mention.input) === key);
    const merge = mention => ({...mention, describedCard,
      proposedCardIds: [...new Set([...(mention.proposedCardIds || []), ...ids])]});
    if (pendingIndex >= 0) unresolvedMentions[pendingIndex] = merge(unresolvedMentions[pendingIndex]);
    else if (ambiguousIndex >= 0) ambiguousMentions[ambiguousIndex] = merge(ambiguousMentions[ambiguousIndex]);
    else unresolvedMentions.push({input: item.originalText, reason: 'model_described_card',
      source: 'model_card_name_extractor', confidence: 'low', searchTexts: [], canonicalNames: [],
      describedCard, proposedCardIds: ids});
  }
  return {...cardResolution, unresolvedMentions, ambiguousMentions};
}

function mergeCardNameSelectionTelemetry(cardNameModel, selectionModel) {
  if (!selectionModel) return cardNameModel;
  return {...cardNameModel,
    dryRun: cardNameModel.dryRun === true && selectionModel.dryRun === true,
    tokenUsage: sumUsageTelemetry([cardNameModel.tokenUsage, selectionModel.tokenUsage]),
    estimatedCostCny: (cardNameModel.estimatedCostCny || 0) + (selectionModel.estimatedCostCny || 0),
    estimatedCostUsd: (cardNameModel.estimatedCostUsd || 0) + (selectionModel.estimatedCostUsd || 0),
    warnings: [...(cardNameModel.warnings || []), ...(selectionModel.warnings || [])],
    cacheHit: cardNameModel.cacheHit === true && selectionModel.cacheHit === true,
    singleflightHit: cardNameModel.singleflightHit === true && selectionModel.singleflightHit === true,
    budgetStatus: selectionModel.budgetStatus || cardNameModel.budgetStatus};
}

const TRUSTED_FROZEN_IDENTITY_RESOLUTION_SOURCES = new Set([
  "query",
  "external_identity_verification",
]);
const TRUSTED_FROZEN_IDENTITY_VERIFICATION_STATUSES = new Set([
  "verified_same_identity",
  "verified_external_replacement",
  "verified_external_resolution",
]);

const DISABLED_ENGINE = Object.freeze({
  requested: false,
  status: "disabled",
  scenarioSource: "disabled",
  bestEffort: false,
  planningWarnings: ["pure_llm_pipeline"],
  planSummary: null,
});

const DISABLED_FORMAL_ENGINE = Object.freeze({
  mode: "off",
  enabled: false,
  requested: false,
  status: "disabled",
});

const DISABLED_LEGACY_LUA = Object.freeze({
  requested: false,
  status: "disabled",
  authority: "DISABLED",
  resourceCount: 0,
  effectCandidateCount: 0,
  activationLegalityCheckCount: 0,
  predicateApis: [],
  atomicOperations: [],
  unknownReasonCodes: [],
  canConfirmOfficialRuling: false,
});

const DISABLED_AUXILIARY_STAGE = Object.freeze({
  status: "disabled",
  modelUsed: "none",
  providerUsed: "none",
  dryRun: true,
  warnings: ["pure_llm_pipeline"],
  tokenUsage: {},
  estimatedCostCny: 0,
  estimatedCostUsd: 0,
  budgetStatus: null,
  cacheHit: false,
  singleflightHit: false,
});

export async function answerRagRulingQuestion(options = {}) {
  const activeEnv=options.env || globalThis.process?.env || {};
  if(activeEnv.RAG_EVIDENCE_PIPELINE==='cloud_evidence_v1') {
    if(options.dryRun===true || /^(1|true|yes|on)$/iu.test(String(activeEnv.RAG_DRY_RUN||''))) {
      throw Object.assign(new Error('cloud_evidence_dry_run_not_supported'),{code:'cloud_evidence_dry_run_not_supported'});
    }
    return runCloudBudgetedQuestion({env:activeEnv,fetchImpl:options.fetchImpl,budget:options.cloudBudget},
      ()=>answerRagRulingQuestionWithDiagnostics(options));
  }
  return answerRagRulingQuestionWithDiagnostics(options);
}

/**
 * Complete a previously prepared public RAG request. The continuation owns
 * the exact prompt and evidence envelope, so this operation only performs the
 * final model call and shapes the existing public answer.
 */
export async function finalizePreparedRagRulingQuestion(options = {}) {
  const activeEnv = options.env || globalThis.process?.env || {};
  const cloudEvidence = activeEnv.RAG_EVIDENCE_PIPELINE === "cloud_evidence_v1";
  // Start of the serverless invocation that owns this final call: the public
  // request on the single-request path, otherwise this finalize request.
  const invocationStartedAt = Number.isFinite(Number(options.invocationStartedAt))
    ? Number(options.invocationStartedAt) : Date.now();
  if (cloudEvidence && (options.dryRun === true
      || /^(1|true|yes|on)$/iu.test(String(activeEnv.RAG_DRY_RUN || "")))) {
    const error = new Error("cloud_evidence_dry_run_not_supported");
    error.code = "cloud_evidence_dry_run_not_supported";
    throw error;
  }
  if (cloudEvidence && options.cloudBudgetScopeActive !== true) {
    return runCloudBudgetedQuestion(
      { env: activeEnv, fetchImpl: options.fetchImpl, budget: options.cloudBudget },
      () => finalizePreparedRagRulingQuestion({
        ...options,
        invocationStartedAt,
        cloudBudgetScopeActive: true,
      }),
    );
  }

  let diagnostics = options.privateEvaluationDiagnostics;
  let ownsDiagnostics = false;
  if (!diagnostics) {
    diagnostics = createPrivateEvaluationDiagnostics({
      env: activeEnv,
      traceId: options.privateEvaluationTraceId,
      write: options.privateEvaluationDiagnosticWrite,
    });
    ownsDiagnostics = true;
  }
  const totalStage = ownsDiagnostics
    ? beginPrivateEvaluationStage(diagnostics, "total")
    : null;
  try {
    const answer = await finalizePreparedRagRulingQuestionCore({
      ...options,
      env: activeEnv,
      invocationStartedAt,
      privateEvaluationDiagnostics: diagnostics,
    });
    totalStage?.end();
    return answer;
  } catch (error) {
    totalStage?.fail(error);
    throw error;
  }
}

async function finalizePreparedRagRulingQuestionCore({
  continuation,
  env = globalThis.process?.env || {},
  signal,
  progress,
  modelInvoker,
  dryRun,
  fetchImpl,
  now,
  thinkingMode,
  reasoningEffort,
  privateEvaluationDiagnostics,
  pipelineStartedAt,
  skipProgressTransition = false,
  invocationStartedAt,
  invocationShape = "prepared_finalize",
  evidenceSupplementProvider,
  returnSupplementedEvidencePackage = false,
} = {}) {
  if (!continuation || typeof continuation !== "object" || Array.isArray(continuation)
      || continuation.schemaVersion !== 1
      || !continuation.promptBundle
      || typeof continuation.promptBundle.prompt !== "string"
      || !continuation.evidence
      || !continuation.cardResolution) {
    throw new Error("prepared_rag_continuation_invalid");
  }
  if (!skipProgressTransition) progress?.transition?.("generate_ruling");

  const preparedPromptBundle = continuation.promptBundle;
  const preparedEvidence = continuation.evidence;
  const effectiveCardResolution = continuation.cardResolution;
  const cardNameModel = continuation.cardNameModel || DISABLED_AUXILIARY_STAGE;
  const ruleQueryModel = continuation.ruleQueryModel || DISABLED_AUXILIARY_STAGE;
  const cloudEvidence = continuation.mode === "cloud_evidence_v1";
  const preparedTimingsMs = continuation.timingsMs && typeof continuation.timingsMs === "object"
    ? { ...continuation.timingsMs }
    : {};
  const timingsMs = { ...preparedTimingsMs };

  const finalModelStartedAt = Date.now();
  const firstModelResult = await callRagModel({
    // This is intentionally the saved string. Do not rebuild the prompt from
    // evidence on the continuation path.
    prompt: preparedPromptBundle.prompt,
    recoveryPrompt: "",
    evidence: preparedEvidence,
    cardResolution: effectiveCardResolution,
    env,
    modelInvoker,
    dryRun,
    fetchImpl,
    now,
    thinkingMode,
    reasoningEffort,
    outputMode: "plain_text",
    signal,
    privateEvaluationDiagnostics,
  });
  timingsMs.finalModel = elapsedMs(finalModelStartedAt);

  // At most one supplementary round, decided only from the model's explicit
  // evidence-status field and mechanical identity and time facts. Any
  // failure keeps the first answer.
  const supplementDecision = decideEvidenceSupplement({
    env, continuation, firstModelResult, invocationStartedAt, invocationShape,
    requestCancelled: signal?.aborted === true,
  });
  const supplementOutcome = supplementDecision.attempt
    ? await runEvidenceSupplementRound({
      decision: supplementDecision, continuation, env, signal, progress,
      provider: evidenceSupplementProvider, modelInvoker, dryRun, fetchImpl, now,
      thinkingMode, reasoningEffort, privateEvaluationDiagnostics,
    })
    : null;
  const supplementApplied = supplementOutcome?.status === "applied";
  const modelResult = supplementApplied ? supplementOutcome.modelResult : firstModelResult;
  const promptBundle = supplementApplied ? supplementOutcome.promptBundle : preparedPromptBundle;
  const evidence = supplementApplied ? supplementOutcome.evidence : preparedEvidence;
  // Incurred usage and cost of a supplementary final call, also when its
  // answer was not used, failed or threw.
  const supplementModelCall = supplementOutcome?.finalModelCall || null;
  const supplementRetrievalCostCny = Number(supplementOutcome?.retrieval?.estimatedCostCny) || 0;
  const supplementRetrievalCostUsd = Number(supplementOutcome?.retrieval?.estimatedCostUsd) || 0;
  if (supplementOutcome) {
    timingsMs.evidenceSupplement = supplementOutcome.timingsMs.total;
    timingsMs.evidenceSupplementRetrieval = supplementOutcome.timingsMs.retrieval ?? 0;
    timingsMs.evidenceSupplementFinalModel = supplementOutcome.timingsMs.finalModel ?? 0;
  }
  timingsMs.total = Number.isFinite(Number(pipelineStartedAt))
    ? elapsedMs(pipelineStartedAt)
    : (Number(preparedTimingsMs.total) || 0) + timingsMs.finalModel + (timingsMs.evidenceSupplement || 0);

  const publicProviderFailure = sanitizePublicProviderFailure(modelResult.providerFailure);
  const publicGenerationAttempts = sanitizePublicGenerationAttempts(modelResult.generationAttempts);
  // The model's complete plain-text ruling is transported in shortAnswer for
  // the existing web/API response shape. No JSON schema or ruling validator is
  // applied to the model-authored text.
  const normalized = modelResult.answer;
  // This is the evidence envelope actually supplied to the final model. Do
  // not rebuild display sources from the broader retriever result because it
  // can contain items the prompt deliberately downgraded or omitted.
  const displayedEvidence = selectedPromptEvidenceRefs(
    promptBundle.modelEvidence,
    promptBundle.allowedEvidenceIds,
    promptBundle.qaSourceDisplayTitles,
  );
  const authoritativeOfficialDirectId = String(
    promptBundle.authoritativeOfficialDirectId || "",
  ).trim();
  const authoritativeOfficialDirectCompleted = Boolean(
    authoritativeOfficialDirectId
      && normalized.answerLevel === "rule_analysis"
      && String(normalized.shortAnswer || "").trim()
      && !publicProviderFailure
      && !normalized.riskFlags?.includes("model_output_not_displayable")
      && promptBundle.allowedEvidenceIds?.includes(authoritativeOfficialDirectId)
      && promptBundle.modelEvidence?.officialQaDirectCandidates?.some((item) => (
        String(item?.id || "") === authoritativeOfficialDirectId
          && String(item?.type || "") === "official_qa"
      ))
      && displayedEvidence.some((item) => (
        item.id === authoritativeOfficialDirectId && item.type === "official_qa"
      )),
  );
  const answerLevel = authoritativeOfficialDirectCompleted
    ? "official_confirmed"
    : normalized.answerLevel === "official_confirmed"
      ? "rule_analysis"
      : normalized.answerLevel;
  const auxiliaryTokenUsage = sumUsageTelemetry([
    cardNameModel.tokenUsage,
    ruleQueryModel.tokenUsage,
  ]);
  const auxiliaryEstimatedCostCny =
    (cardNameModel.estimatedCostCny || 0)
    + (ruleQueryModel.estimatedCostCny || 0);
  const auxiliaryEstimatedCostUsd =
    (cardNameModel.estimatedCostUsd || 0)
    + (ruleQueryModel.estimatedCostUsd || 0);
  const displayCards = Array.isArray(continuation.displayCards)
    ? continuation.displayCards
    : dedupeCards([
      ...(effectiveCardResolution.resolvedCards || []),
      ...userProvidedCards(evidence.userProvidedCardTexts || []),
    ]);
  const frozenCardResolutionRejections = Array.isArray(continuation.frozenCardResolutionRejections)
    ? continuation.frozenCardResolutionRejections
    : [];
  const dataRevision = continuation.dataRevision;
  // After a supplementary round the answer was generated from the new package.
  const evidenceFingerprint = supplementApplied ? sha256Json(evidence) : continuation.evidenceFingerprint;
  const finalPromptSha256 = supplementApplied ? sha256Text(promptBundle.prompt) : continuation.finalPromptSha256;
  const finalModelTokenUsage = supplementModelCall
    ? sumUsageTelemetry([firstModelResult.tokenUsage, supplementModelCall.tokenUsage])
    : firstModelResult.tokenUsage || {};
  const finalModelCostCny = (firstModelResult.estimatedCostCny || 0) + (supplementModelCall?.estimatedCostCny || 0)
    + supplementRetrievalCostCny;
  const finalModelCostUsd = (firstModelResult.estimatedCostUsd || 0) + (supplementModelCall?.estimatedCostUsd || 0)
    + supplementRetrievalCostUsd;
  // A pre-release card whose text the final model was given is not a name to ask the player about: the answer
  // says instead whose text it was answered from.
  const answeredPrereleaseCards = prereleaseCardsInAnswer(effectiveCardResolution, displayedEvidence);
  const identityClarifications = pendingCardIdentityLines(effectiveCardResolution, continuation.answerLocale,
    answeredPrereleaseCards);
  const interpretedCards = confirmedCardIdentityLine(effectiveCardResolution, continuation.answerLocale);
  const displayedAnswer = [normalized.shortAnswer, interpretedCards,
    prereleaseCardNotice(answeredPrereleaseCards, continuation.answerLocale)].filter(Boolean).join("\n\n");

  return {
    mode: continuation.mode || (cloudEvidence ? "cloud_evidence_v1" : "rag_baseline"),
    answerLocale: continuation.answerLocale || "zh-CN",
    // Authority is server-owned. A model cannot promote ordinary evidence to
    // an official ruling, while a completed answer from the already-certified
    // unique direct-Q&A route must not be downgraded by the plain-text adapter.
    answerLevel,
    shortAnswer: identityClarifications.length
      ? `${displayedAnswer}\n\n${continuation.answerLocale === "en" ? "Card identity needs confirmation" : continuation.answerLocale === "ja" ? "カードの特定が必要" : "卡片身份待确认"}：\n${identityClarifications.map(line => `- ${line}`).join("\n")}`
      : displayedAnswer,
    reasoning: normalized.reasoning,
    usedEvidence: displayedEvidence,
    resolvedCards: displayCards,
    missingInfo: identityClarifications.length
      ? [...new Set([...(normalized.missingInfo || []), ...identityClarifications])]
      : normalized.missingInfo,
    riskFlags: normalized.riskFlags,
    confidenceSelfEstimate: authoritativeOfficialDirectCompleted
      ? "high"
      : normalized.confidenceSelfEstimate,
    formalQueryResults: [],
    engine: { ...DISABLED_ENGINE },
    engineSimulation: null,
    formalEngine: { ...DISABLED_FORMAL_ENGINE },
    legacyLua: { ...DISABLED_LEGACY_LUA },
    debug: {
      ...safeQueryAuditRetrievalTimings(ruleQueryModel.timingsMs),
      cloudEvidence: evidence.debug?.cloudEvidence || null,
      ...(cloudEvidence && env.VERCEL_ENV === "preview" ? {
        cloudEvidenceCapture: {
          actualPrompt: promptBundle.prompt,
          informationNeeds: ruleQueryModel.informationNeeds || [],
          queryTexts: ruleQueryModel.queryTexts || [],
        },
      } : {}),
      mode: "rag_baseline",
      engineStatus: "disabled",
      engineTraceSha256: null,
      retrievalCounts: {
        cardTexts: evidence.cardTexts?.length || 0,
        userProvidedCardTexts: evidence.userProvidedCardTexts?.length || 0,
        officialQaDirectCandidates: evidence.officialQaDirectCandidates?.length || 0,
        officialQaRelated: evidence.officialQaRelated?.length || 0,
        provisionalOfficialResponses: evidence.provisionalOfficialResponses?.length || 0,
        faqRelated: evidence.faqRelated?.length || 0,
        rawRelatedEvidence: evidence.rawRelatedEvidence?.length || 0,
        rulebookCandidates: evidence.rulebookCandidates?.length || 0,
        operationLegalityChecks: 0,
        unresolvedOperationConstraints: 0,
        legacyLuaEffectCandidates: 0,
        legacyLuaUnknownReasons: 0,
      },
      unresolvedMentions: effectiveCardResolution.unresolvedMentions,
      frozenCardResolutionRejections,
      ambiguousMentions: [
        ...(effectiveCardResolution.ambiguousMentions || []),
        ...(evidence.baigeAmbiguousMentions || []),
      ],
      modelCardNameCandidates: effectiveCardResolution.modelCardNameCandidates || [],
      cardNameModelUsed: cardNameModel.modelUsed,
      cardNameProviderUsed: cardNameModel.providerUsed,
      cardNameModelDryRun: cardNameModel.dryRun,
      cardNameModelTokenUsage: cardNameModel.tokenUsage || {},
      cardNameModelCostCny: cardNameModel.estimatedCostCny || 0,
      cardNameWarnings: cardNameModel.warnings || [],
      modelRuleSearchQueries: ruleQueryModel.queries || [],
      modelRuleCandidateAssessments: ruleQueryModel.candidateAssessments || [],
      ruleQueryModelUsed: ruleQueryModel.modelUsed,
      ruleQueryProviderUsed: ruleQueryModel.providerUsed,
      ruleQueryModelDryRun: ruleQueryModel.dryRun,
      ruleQueryModelTokenUsage: ruleQueryModel.tokenUsage || {},
      ruleQueryModelCostCny: ruleQueryModel.estimatedCostCny || 0,
      ruleQueryWarnings: ruleQueryModel.warnings || [],
      rulebookGroundingModelUsed: DISABLED_AUXILIARY_STAGE.modelUsed,
      rulebookGroundingProviderUsed: DISABLED_AUXILIARY_STAGE.providerUsed,
      rulebookGroundingDryRun: true,
      rulebookGroundingWarnings: DISABLED_AUXILIARY_STAGE.warnings,
      rulebookGroundingTokenUsage: {},
      rulebookGroundingCostCny: 0,
      officialQaApplicabilityStatus: DISABLED_AUXILIARY_STAGE.status,
      officialQaApplicabilityModelUsed: DISABLED_AUXILIARY_STAGE.modelUsed,
      officialQaApplicabilityProviderUsed: DISABLED_AUXILIARY_STAGE.providerUsed,
      officialQaApplicabilityRequestedModel: null,
      officialQaApplicabilityReturnedModel: null,
      officialQaApplicabilityWarnings: DISABLED_AUXILIARY_STAGE.warnings,
      officialQaApplicabilityTokenUsage: {},
      officialQaApplicabilityCostCny: 0,
      officialQaApplicabilityCostUsd: 0,
      officialQaApplicabilityBudgetStatus: null,
      officialQaApplicabilityRejectedCount: 0,
      extractionCacheHits: {
        cardNameModel: cardNameModel.cacheHit === true,
        ruleQueryModel: ruleQueryModel.cacheHit === true,
        rulebookGroundingModel: false,
        officialQaApplicabilityModel: false,
      },
      extractionSingleflightHits: {
        cardNameModel: cardNameModel.singleflightHit === true,
        ruleQueryModel: ruleQueryModel.singleflightHit === true,
        rulebookGroundingModel: false,
        officialQaApplicabilityModel: false,
      },
      auxiliaryCacheHit: cardNameModel.cacheHit === true || ruleQueryModel.cacheHit === true,
      auxiliaryTokenUsage,
      auxiliaryEstimatedCostCny,
      auxiliaryEstimatedCostUsd,
      retrievalWarnings: [...new Set([
        ...(evidence.retrievalWarnings || []),
        ...(promptBundle.warnings || []),
      ])],
      baigeSearchCount: evidence.debug?.baigeSearchCount || 0,
      baigeCacheHitCount: evidence.debug?.baigeCacheHitCount || 0,
      baigeWarnings: evidence.debug?.baigeWarnings || [],
      retrievalStageTimingsMs: evidence.debug?.timingsMs || {},
      providerUsed: modelResult.providerUsed || modelResult.provider,
      modelUsed: modelResult.modelUsed,
      modelName: modelResult.modelName,
      requestedModel: String(
        modelResult.generationConfig?.requestModel || modelResult.modelName || "",
      ) || null,
      returnedModel: firstReturnedModel(publicGenerationAttempts),
      dryRun: modelResult.dryRun,
      tokenUsage: finalModelTokenUsage,
      estimatedCostCny: auxiliaryEstimatedCostCny + finalModelCostCny,
      estimatedCostUsd: auxiliaryEstimatedCostUsd + finalModelCostUsd,
      budgetStatus: modelResult.budgetStatus || null,
      generationConfig: modelResult.generationConfig || null,
      generationAttempts: publicGenerationAttempts,
      providerFailure: publicProviderFailure,
      publicFinalValidation: modelResult.publicFinalValidation || null,
      promptChars: promptBundle.promptChars,
      dataRevision,
      evidenceFingerprint,
      finalPromptSha256,
      promptTruncated: promptBundle.promptTruncated,
      selectedEvidenceDiagnostics: promptBundle.evidenceSelectionDiagnostics || [],
      ruleQueryPlanDiagnostics: promptBundle.ruleQueryPlanDiagnostics || [],
      ...(privateEvaluationDiagnostics?.enabled === true
        && isServerOwnedPrivateEvaluationEnv(env) ? {
        retrievalCandidateStages: evidence.debug?.candidateStages || {},
      } : {}),
      semanticStateTransition: null,
      semanticStateTransitionDiagnostic: null,
      deterministicDecision: null,
      evidenceSupplement: evidenceSupplementTelemetry({
        decision: supplementDecision, outcome: supplementOutcome, firstModelResult,
        firstModelMs: timingsMs.finalModel, continuation,
      }),
      timingsMs,
    },
    // Only the web page's finalize request asks for the replacement download.
    ...(supplementApplied && returnSupplementedEvidencePackage === true ? {
      evidencePackage: { text: promptBundle.prompt, filename: "ocg-evidence.txt", supplemented: true },
    } : {}),
  };
}

function confirmedCardIdentityLine(cardResolution = {}, answerLocale = "zh-CN") {
  // Display only: list cards whose player wording is not one of the card's own
  // formal names, i.e. where a nickname, abbreviation or model selection was
  // interpreted. A card typed by its formal name needs no restatement.
  const labels = (cardResolution.resolvedCards || [])
    .filter(card => card.resolutionSource !== 'card_text_reference')
    .filter(card => {
      const inputKey = normalizeCardKey(card.input || '');
      return Boolean(inputKey) && ![card.name, card.cnName, card.jaName, card.enName]
        .some(formal => formal && normalizeCardKey(formal) === inputKey);
    })
    .map(card => {
      const name = card.cnName || card.name || card.enName || card.jaName || '';
      const english = card.enName && card.enName !== name ? `（${card.enName}）` : '';
      const input = String(card.input || '').trim();
      return `${input && input !== name && input !== card.enName ? `${input} → ` : ''}${name}${english}`;
    }).filter(Boolean);
  if (!labels.length) return '';
  const prefix = answerLocale === 'en' ? 'Cards interpreted in this answer' : answerLocale === 'ja' ? '今回のカード名の解釈' : '本次按以下卡片理解';
  return `${prefix}：${[...new Set(labels)].join('、')}。`;
}

function pendingCardIdentityLines(cardResolution, answerLocale = "zh-CN", answeredPrereleaseCards = []) {
  // Render the final identity owner's pending records. Exact duplicates are
  // combined for display only; candidates never become confirmed identities.
  const answered = new Set(answeredPrereleaseCards.map((card) => normalizeCardKey(card.name)));
  const pending = new Map();
  for (const mention of [
    ...(cardResolution.unresolvedMentions || []),
    ...(cardResolution.ambiguousMentions || []),
  ]) {
    const input = String(mention?.input || mention?.originalText || "").trim();
    if (!input) continue;
    if (mention.prereleaseCard && answered.has(normalizeCardKey(mention.prereleaseCard.name))) continue;
    const candidates = pending.get(input) || new Set();
    for (const candidate of mention.candidateCards || []) {
      const name = String(candidate?.name || "").trim();
      if (name) candidates.add(name);
    }
    pending.set(input, candidates);
  }
  return [...pending].map(([input, candidates]) => {
    if (answerLocale === "en") return `“${input}” is not confirmed. ${candidates.size
      ? `Possible cards (unconfirmed): ${[...candidates].join(", ")}. ` : ""}Please provide the full card name, card number, or original card text.`;
    if (answerLocale === "ja") return `「${input}」は未確定です。${candidates.size
      ? `候補（未確認）：${[...candidates].join("、")}。` : ""}カードの正式名、カード番号、または原文を入力してください。`;
    const choices = candidates.size
      ? `现有候选（未确认）：${[...candidates].join("、")}。`
      : "";
    return `「${input}」尚未确认。${choices}请补充完整卡名、卡号或卡片原文。`;
  });
}

function buildPreparedContinuation({
  mode,
  answerLocale = "zh-CN",
  dataRevision,
  evidenceFingerprint,
  finalPromptSha256,
  promptBundle,
  evidence,
  cardResolution,
  displayCards,
  frozenCardResolutionRejections,
  cardNameModel,
  ruleQueryModel,
  timingsMs,
  officialQaJudgeInput = null,
  jsonSafe = false,
} = {}) {
  const continuation = {
    schemaVersion: 1,
    mode,
    answerLocale,
    dataRevision,
    evidenceFingerprint,
    finalPromptSha256,
    promptBundle,
    evidence,
    cardResolution,
    displayCards,
    frozenCardResolutionRejections,
    cardNameModel: continuationModelTelemetry(cardNameModel),
    ruleQueryModel: continuationModelTelemetry(ruleQueryModel, [
      "informationNeeds",
      "queryTexts",
      "queries",
      "candidateAssessments",
      "generationProfileHash", "generationContracts", "strategy", "dataRevision",
      "evidenceSelector", "stageTelemetry",
      "bundleRevision", "ruleRevision", "qaRevision", "navigationRevision",
      "structureMappingRevision", "ruleDenseRevision", "qaDenseRevision",
      "assetsCacheHit", "rounds", "actualCostKnown", "costBasis", "cacheProvisionUsd",
      "elapsedBeforeRetrievalMs", "elapsedMs", "timingsMs", "queryPlan", "bounded",
    ]),
    timingsMs: { ...(timingsMs || {}) },
    // Material for the experimental official-Q&A line of the engine-reproduction section
    // (engineRepro/officialQaJudge.mjs). Never part of the final prompt.
    ...(officialQaJudgeInput ? { officialQaJudgeInput } : {}),
  };
  if (!jsonSafe) return continuation;
  try {
    return JSON.parse(JSON.stringify(continuation));
  } catch (error) {
    throw Object.assign(new Error("prepared_rag_continuation_not_serializable"), {
      code: "prepared_rag_continuation_not_serializable",
      cause: error,
    });
  }
}

function continuationModelTelemetry(value = {}, extraKeys = []) {
  const keys = [
    "modelUsed",
    "providerUsed",
    "dryRun",
    "warnings",
    "tokenUsage",
    "estimatedCostCny",
    "estimatedCostUsd",
    "budgetStatus",
    "cacheHit",
    "singleflightHit",
    ...extraKeys,
  ];
  return Object.fromEntries(keys
    .filter((key) => value && Object.prototype.hasOwnProperty.call(value, key))
    .map((key) => [key, value[key]]));
}

async function answerRagRulingQuestionWithDiagnostics(options) {
  const diagnostics = createPrivateEvaluationDiagnostics({
    env: options.env || globalThis.process?.env || {},
    traceId: options.privateEvaluationTraceId,
    write: options.privateEvaluationDiagnosticWrite,
  });
  const totalStage = beginPrivateEvaluationStage(diagnostics, "total");
  try {
    const answer = await answerRagRulingQuestionInternal({
      ...options,
      privateEvaluationDiagnostics: diagnostics,
    });
    totalStage.end();
    return answer;
  } catch (error) {
    totalStage.fail(error);
    throw error;
  }
}

async function answerRagRulingQuestionInternal({
  question,
  userQuery,
  dataDir,
  cards,
  records,
  qaRecords,
  modelInvoker,
  cardModelInvoker,
  ruleModelInvoker,
  dryRun,
  fetchImpl,
  now,
  env = globalThis.process?.env || {},
  thinkingMode,
  reasoningEffort,
  signal,
  privateEvaluationDiagnostics,
  officialQaDiscovery,
  officialQaExactCandidatePoolComplete = false,
  officialQaExactOnly = false,
  officialQaExactAlreadyChecked = false,
  evidenceSelectionProvider,
  geminiEvidenceProvider,
  evidenceSupplementProvider,
  onEvidenceEvent,
  frozenCardResolution,
  captureEvidenceOnly = false,
  prepareForContinuation = false,
  answerLocale = "zh-CN",
  preloadedAssets,
  preloadedCardNameExtraction,
  nonCardElapsedBeforePipelineMs = 0,
  progress,
  onCardTextsReady,
  onEvidencePrepared,
  prereleaseCards,
} = {}) {
  const pipelineStartedAt = Date.now();
  const timingsMs = {};
  const query = String(question || userQuery || "").trim();
  if (!query) return buildEmptyQuestionAnswer();
  const cloudEvidence = env.RAG_EVIDENCE_PIPELINE === 'cloud_evidence_v1';
  const geminiRuleQaEnabled = cloudEvidence
    && /^(?:1|true|yes|on)$/iu.test(String(env.GEMINI_RULE_QA_ENABLED || '').trim());
  const usePreparedCardSnapshot = geminiRuleQaEnabled && officialQaExactAlreadyChecked;
  if (cloudEvidence && (dryRun === true
      || ['1', 'true', 'yes', 'on'].includes(String(env.RAG_DRY_RUN || '').toLowerCase()))) {
    const error = new Error('cloud_evidence_dry_run_not_supported');
    error.code = 'cloud_evidence_dry_run_not_supported';
    throw error;
  }
  // Trial packing and the final model must see the same size contract.
  const promptEnv = cloudEvidence ? {...env, RAG_MAX_PROMPT_CHARS: '36000'} : env;

  const dataStartedAt = Date.now();
  const dataStage = beginPrivateEvaluationStage(privateEvaluationDiagnostics, "data_load");
  const usesCompleteDefaultSnapshot = !(cards || records || qaRecords);
  let data;
  let dataRevision;
  try {
    data = await Promise.resolve(!usesCompleteDefaultSnapshot
      ? { cards: cards || [], records: records || [], qaRecords: qaRecords || [] }
      : preloadedAssets?.data || (usePreparedCardSnapshot
        ? loadPreparedRagCardData(dataDir)
        : loadRagData(dataDir)));
    if (data?.completeEvidenceCorpus === false && !usePreparedCardSnapshot) {
      throw new Error('prepared_card_snapshot_outside_prepared_route');
    }
    dataRevision = buildRagDataRevision(data, env, {
      cacheByIdentity: usesCompleteDefaultSnapshot,
    });
    dataStage.end();
  } catch (error) {
    dataStage.fail(error);
    throw error;
  }
  timingsMs.dataLoad = elapsedMs(dataStartedAt);

  if (!officialQaExactAlreadyChecked) {
    const exactStartedAt = Date.now();
    const exactMatch = await retrieveExactOfficialQaDirect({
      question: query,
      cards: data.cards || [],
      qaRecords: data.qaRecords || [],
      qaDiscovery: officialQaDiscovery,
      dataDir,
      candidatePoolComplete: officialQaExactCandidatePoolComplete,
      fetchImpl,
      env,
      signal,
    });
    timingsMs.officialQaExact = elapsedMs(exactStartedAt);
    if (exactMatch.status === "matched") {
      timingsMs.total = elapsedMs(pipelineStartedAt);
      return buildOfficialQaExactDirectAnswer(exactMatch, timingsMs, dataRevision);
    }
  }
  if (officialQaExactOnly) return null;

  progress?.transition?.("extract_card_names");
  const extractionStartedAt = Date.now();
  const extractionStage = beginPrivateEvaluationStage(privateEvaluationDiagnostics, "extraction");
  const preflightStartedAt = Date.now();
  let cardNameModel;
  let ruleQueryModel = {...DISABLED_AUXILIARY_STAGE, queries:[], candidateAssessments:[]};
  let cardResolution;
  let frozenCardResolutionRejections = [];
  let earlyCardNameExtraction = null;
  let candidateConfirmation = null;
  let identitySelectionUsed = false;
  try {
    // A preloaded extraction is reused only when it was computed on this exact
    // snapshot object and data revision; anything else runs the ordinary path.
    const early = preloadedCardNameExtraction
      ? await Promise.resolve(preloadedCardNameExtraction).catch(() => null)
      : null;
    const earlyUsable = Boolean(early)
      && early.query === query
      && early.data === data
      && String(early.dataRevision || "") === String(dataRevision || "")
      && early.cardNameModel && typeof early.cardNameModel === "object";
    // Snapshot invalidation cannot reset requests already used by this query.
    const priorConfirmation = early?.query === query ? early.candidateConfirmation : null;
    const confirmationAlreadyAttempted = Number(priorConfirmation?.modelCallCount || 0) > 0
      || Number(priorConfirmation?.searchRequestCount || 0) > 0;
    identitySelectionUsed = Number(priorConfirmation?.modelCallCount || 0) > 0;
    const prepared = earlyUsable
      ? { localCardResolution: early.localCardResolution, cardNicknameReferences: early.cardNicknameReferences }
      : prepareCardNameExtractionInput(query, data);
    const localCardResolution = prepared.localCardResolution;
    const cardNicknameReferences = prepared.cardNicknameReferences;
    timingsMs.deterministicPreflight = elapsedMs(preflightStartedAt);

    const auxiliaryExtractionStartedAt = Date.now();
    if (earlyUsable) {
      cardNameModel = early.cardNameModel;
      earlyCardNameExtraction = {
        reused: true,
        startedBeforePipelineMs: Math.max(0, pipelineStartedAt - Number(early.startedAt || pipelineStartedAt)),
        timingsMs: early.timingsMs || {},
      };
    } else {
      if (preloadedCardNameExtraction) earlyCardNameExtraction = { reused: false };
      cardNameModel = await callCardNameExtractionModel({
        userQuery: query,
        cardNicknameReferences,
        cardNameReferences: prepared.cardNameReferences,
        dataRevision,
        env,
        modelInvoker: cardModelInvoker,
        fetchImpl,
        dryRun,
        now,
        signal,
      });
    }
    const confirmed = earlyUsable && early.cardResolution && early.candidateConfirmation
      ? {cardResolution: early.cardResolution, candidateConfirmation: early.candidateConfirmation}
      : await resolveExtractedCardNames({query, data, cardNameModel, localCardResolution, cardNicknameReferences,
        dataRevision, env, modelInvoker: cardModelInvoker, fetchImpl, dryRun, now, signal, confirmationAlreadyAttempted,
        prereleaseCards});
    cardNameModel = mergeCardNameSelectionTelemetry(cardNameModel, confirmed.selectionModel);
    candidateConfirmation = confirmed.candidateConfirmation;
    identitySelectionUsed = identitySelectionUsed || candidateConfirmation.modelCallCount > 0;
    timingsMs.candidateConfirmation = candidateConfirmation.timingsMs.total;
    const extractedCardResolution = confirmed.cardResolution;
    const trustedFrozenCardResolution = normalizeFrozenCardResolution(frozenCardResolution, {
      questionSha256: sha256Text(query),
      dataRevision,
      currentCardResolution: extractedCardResolution,
      canonicalCards: data.cards || [],
    });
    frozenCardResolutionRejections = trustedFrozenCardResolution?.rejectedResolvedCards || [];
    cardResolution = trustedFrozenCardResolution
      // the frozen mentions are another run's: a pre-release card among them is marked again
      ? withPrereleaseCards({
          ...extractedCardResolution,
          resolvedCards: trustedFrozenCardResolution.resolvedCards,
          unresolvedMentions: trustedFrozenCardResolution.unresolvedMentions,
          ambiguousMentions: trustedFrozenCardResolution.ambiguousMentions,
        }, {cards: data.cards || [], env, prereleaseCards})
      : extractedCardResolution;
    timingsMs.auxiliaryExtractionModels = elapsedMs(auxiliaryExtractionStartedAt);
    if (earlyCardNameExtraction?.reused) {
      // The stage above only waited for an extraction that started before the
      // pipeline; record the overlapped model time and its head start too.
      timingsMs.earlyCardNameExtraction = Number(earlyCardNameExtraction.timingsMs.auxiliaryExtractionModels || 0);
      timingsMs.earlyCardNameHeadStart = earlyCardNameExtraction.startedBeforePipelineMs;
    }
    extractionStage.end();
  } catch (error) {
    extractionStage.fail(error);
    throw error;
  }
  timingsMs.dataAndQueryExtraction = elapsedMs(extractionStartedAt);

  progress?.transition?.("retrieve_card_texts");
  const retrievalStartedAt = Date.now();
  // Optional observer (experimental engine reproduction): called once, as soon as the card
  // resolution and card texts are ready, with the same resolution and data snapshot this answer
  // uses. It must not block or change anything on the answer path.
  let cardTextsReadyNotified = false;
  const notifyCardTextsReady = (readyResolution) => {
    if (cardTextsReadyNotified || typeof onCardTextsReady !== "function") return;
    cardTextsReadyNotified = true;
    try {
      onCardTextsReady({ question: query, cardResolution: readyResolution,
        groupMentions: cardNameModel?.groupMentions || [], cards: data.cards || [] });
    } catch { /* an observer failure never affects the answer */ }
  };
  const retrievalStage = beginPrivateEvaluationStage(privateEvaluationDiagnostics, "retrieval");
  let retrievedEvidence;
  let preparedPromptBundle = null;
  // Gemini builds the final prompt inside the retrieval provider, so pending
  // typed-interface gaps must already be part of the card-resolution envelope
  // it receives. Other retrieval paths retain their existing ordering.
  const retrievalCardResolution = geminiRuleQaEnabled
    ? appendTypedCardInterfaceGaps(cardResolution, cardNameModel.invalidTypedMentions)
    : cardResolution;
  try {
    const geminiProvider = geminiRuleQaEnabled
      ? geminiEvidenceProvider || createGeminiRuleQaEvidenceProvider({
        fetchImpl: fetchImpl || globalThis.fetch,
        onEvent: onEvidenceEvent,
      })
      : null;
    const cloudProvider = cloudEvidence && !geminiProvider ? createCloudEvidenceProvider({
      ...cloudSiliconFlowCallbacks(),
      fetchImpl: fetchImpl || globalThis.fetch,
      generatePlan: async ({question,cardTexts,signal:planSignal}) => {
        const plan = await generateCloudEvidencePlan({
          question,cardTexts,signal:planSignal,env,fetchImpl:fetchImpl||globalThis.fetch,
        });
        ruleQueryModel = {...plan.telemetry, queries:[], candidateAssessments:[],
          informationNeeds:plan.informationNeeds, queryTexts:plan.queryTexts};
        timingsMs.ruleQueryExtraction = plan.telemetry.elapsedMs;
        timingsMs.auxiliaryExtractionModels += plan.telemetry.elapsedMs;
        return plan;
      },
    }) : null;
    retrievedEvidence = await retrieveRagEvidence({
      userQuery: query,
      cardResolution: retrievalCardResolution,
      dataDir,
      cards: data.cards,
      records: data.records,
      qaRecords: data.qaRecords,
      enableLiveOfficialQa: true,
      subsumptionCandidatePoolComplete: usesCompleteDefaultSnapshot && data?.completeEvidenceCorpus !== false,
      cardIdentitySelectionProvider: async ({ candidateSets }) => {
        if (identitySelectionUsed) return [];
        identitySelectionUsed = true;
        const selectionModel = await callCardIdentitySelectionModel({
          userQuery: query, candidateSets, dataRevision, env,
          modelInvoker: cardModelInvoker, fetchImpl, dryRun, now, signal,
        });
        cardNameModel = mergeCardNameSelectionTelemetry(cardNameModel, selectionModel);
        return selectionModel.selections;
      },
      preparedEvidenceProvider: geminiProvider
        ? async (preparedEvidence) => {
          notifyCardTextsReady(preparedEvidence.cardResolution);
          const cardStages = preparedEvidence.debug?.timingsMs || {};
          timingsMs.cardPreparation = timingsMs.dataAndQueryExtraction
            + (cardStages.cardResolution || 0) + (cardStages.cardTextPreparation || 0);
          const elapsedBeforeRetrievalMs = Math.max(0, nonCardElapsedBeforePipelineMs
            + elapsedMs(pipelineStartedAt) - timingsMs.cardPreparation);
          const result = assertPreparedEvidenceResult(await geminiProvider.retrieve({
            userQuery: query,
            answerLocale,
            dataRevision,
            cardResolution: preparedEvidence.cardResolution,
            retrievedEvidence: preparedEvidence,
            env,
            signal,
            assetsPromise: preloadedAssets?.geminiAssets,
            indexesPromise: preloadedAssets?.geminiIndexes,
            elapsedBeforeRetrievalMs,
            packEvidence: (selectedEvidence) => buildRagRulingPromptBundle({
              userQuery: query,
              answerLocale,
              cardResolution: preparedEvidence.cardResolution,
              evidence: selectedEvidence,
              env: promptEnv,
            }),
          }));
          preparedPromptBundle = result.packing;
          if (result.telemetry && typeof result.telemetry === 'object') {
            ruleQueryModel = { ...DISABLED_AUXILIARY_STAGE, ...result.telemetry };
          }
          return { ...result.evidence,
            retrievalWarnings: preparedEvidence.retrievalWarnings || [],
            debug: { ...preparedEvidence.debug, ...result.evidence.debug } };
        }
        : cloudProvider ? async (preparedEvidence) => (notifyCardTextsReady(preparedEvidence.cardResolution), cloudProvider.retrieve({
          userQuery:query, dataRevision, cardResolution:preparedEvidence.cardResolution,
          retrievedEvidence:preparedEvidence, env, signal,
          packEvidence:(selectedEvidence)=>buildRagRulingPromptBundle({
            userQuery:query,answerLocale,cardResolution:preparedEvidence.cardResolution,
            evidence:selectedEvidence,env:promptEnv,
          }),
        })) : undefined,
      ruleSearchQueryProvider: async ({
        resolvedCards,
        userProvidedCardTexts,
        candidateQuestions,
      }) => {
        const ruleQueryStartedAt = Date.now();
        ruleQueryModel = await callRuleQueryExtractionModel({
          userQuery: query,
          resolvedCards,
          userProvidedCardTexts,
          candidateQuestions,
          dataRevision,
          env,
          modelInvoker: ruleModelInvoker,
          fetchImpl,
          dryRun,
          now,
          signal,
        });
        timingsMs.ruleQueryExtraction = elapsedMs(ruleQueryStartedAt);
        timingsMs.auxiliaryExtractionModels += timingsMs.ruleQueryExtraction;
        assertRelayRuleQueryPlanAvailable(ruleQueryModel, { dryRun, env });
        return {
          queries: ruleQueryModel.queries || [],
          candidateAssessments: ruleQueryModel.candidateAssessments || [],
        };
      },
      env,
      fetchImpl,
      signal,
      onProgressStage: (stageId) => progress?.transition?.(stageId),
    });
    retrievalStage.end();
  } catch (error) {
    retrievalStage.fail(error);
    throw error;
  }
  timingsMs.retrieval = elapsedMs(retrievalStartedAt);
  // Paths without a prepared-evidence provider learn the card resolution only here.
  notifyCardTextsReady(reconcileCardResolution(cardResolution, retrievedEvidence));

  const effectiveCardResolution = geminiRuleQaEnabled
    ? reconcileCardResolution(cardResolution, retrievedEvidence)
    : appendTypedCardInterfaceGaps(
      reconcileCardResolution(cardResolution, retrievedEvidence),
      cardNameModel.invalidTypedMentions,
    );

  // Without an explicitly injected provider, the public pure-LLM path ends
  // evidence preparation here and passes the retriever result through exactly.
  // The optional seam is reserved for callers that deliberately own a bounded
  // evidence-selection step; it is not enabled by runtime configuration.
  let evidence = retrievedEvidence;
  if (typeof evidenceSelectionProvider === "function") {
    evidence = await evidenceSelectionProvider({
      userQuery: query,
      dataRevision,
      sourceData: data,
      cardResolution: effectiveCardResolution,
      retrievedEvidence,
      env,
      signal,
      packEvidence: (selectedEvidence) => buildRagRulingPromptBundle({
        userQuery: query,
        answerLocale,
        cardResolution: effectiveCardResolution,
        evidence: selectedEvidence,
        env: promptEnv,
      }),
    });
    preparedPromptBundle = null;
  }
  if (prepareForContinuation !== true) {
    // Preserve the legacy single request and server capture stage sequence;
    // the continuation request transitions in the finalizer.
    progress?.transition?.("generate_ruling");
  }
  const promptStage = beginPrivateEvaluationStage(privateEvaluationDiagnostics, "prompt_build");
  let promptBundle;
  let evidenceFingerprint;
  let finalPromptSha256;
  let displayCards;
  try {
    promptBundle = preparedPromptBundle || buildRagRulingPromptBundle({
      userQuery: query,
      answerLocale,
      cardResolution: effectiveCardResolution,
      evidence,
      env: promptEnv,
    });
    evidenceFingerprint = sha256Json(evidence);
    finalPromptSha256 = sha256Text(promptBundle.prompt);
    displayCards = dedupeCards([
      ...(effectiveCardResolution.resolvedCards || []),
      ...userProvidedCards(evidence.userProvidedCardTexts || []),
    ]);
    promptStage.end();
  } catch (error) {
    promptStage.fail(error);
    throw error;
  }
  // The official Q&A among the evidence the final model is given, with their question fields and
  // card names (the card data is loaded only here). Mechanical; it never affects the answer.
  let officialQaJudgeInput = null;
  try {
    officialQaJudgeInput = buildOfficialQaJudgeInput({
      userQuery: query,
      evidenceItems: selectedPromptEvidenceRefs(promptBundle.modelEvidence, promptBundle.allowedEvidenceIds),
      cards: data.cards || [],
      resolvedCards: effectiveCardResolution.resolvedCards || [],
    });
  } catch {
    officialQaJudgeInput = null;
  }

  // Server-owned admin capture exits at the exact final-model boundary.
  // Public request payloads never forward this option.
  if (captureEvidenceOnly === true) {
    timingsMs.finalModel = 0;
    timingsMs.total = elapsedMs(pipelineStartedAt);
    return {
      status: 'evidence_captured',
      mode: cloudEvidence ? 'cloud_evidence_v1' : 'rag_baseline',
      capture: {
        dataRevision, evidenceFingerprint, finalPromptSha256,
        promptBundle, evidence, cardResolution: effectiveCardResolution,
        cardNameModel, ruleQueryModel,
      },
      debug: { timingsMs },
    };
  }
  if (prepareForContinuation === true) {
    timingsMs.finalModel = 0;
    timingsMs.total = elapsedMs(pipelineStartedAt);
  }
  const continuation = buildPreparedContinuation({
    mode: cloudEvidence ? "cloud_evidence_v1" : "rag_baseline",
    answerLocale,
    dataRevision,
    evidenceFingerprint,
    finalPromptSha256,
    promptBundle,
    evidence,
    cardResolution: effectiveCardResolution,
    displayCards,
    frozenCardResolutionRejections,
    cardNameModel,
    ruleQueryModel,
    timingsMs,
    officialQaJudgeInput,
    jsonSafe: prepareForContinuation === true,
  });
  if (prepareForContinuation === true) {
    // Include continuation serialization in server timing. Client transport and
    // storage completion remain separately measured at the public boundary.
    continuation.timingsMs.total = elapsedMs(pipelineStartedAt);
    continuation.timingsMs.nonCardPreparation = Math.max(0, nonCardElapsedBeforePipelineMs
      + continuation.timingsMs.total - (timingsMs.cardPreparation || 0));
    // Keep the progress stream in retrieve_rulings. The caller's second
    // request invokes the finalizer, which owns generate_ruling.
    return { status: "evidence_prepared", continuation };
  }
  // Optional observer (experimental engine reproduction): the single-request shape starts the
  // official-Q&A judge here, alongside the final model call. It must not block or change the answer.
  if (typeof onEvidencePrepared === "function") {
    try {
      onEvidencePrepared({ officialQaJudgeInput: continuation.officialQaJudgeInput || null });
    } catch { /* an observer failure never affects the answer */ }
  }
  return finalizePreparedRagRulingQuestion({
    continuation,
    env,
    signal,
    progress,
    modelInvoker,
    dryRun,
    fetchImpl,
    now,
    thinkingMode,
    reasoningEffort,
    privateEvaluationDiagnostics,
    cloudBudgetScopeActive: true,
    pipelineStartedAt,
    skipProgressTransition: true,
    // One invocation answers the whole request (external API/Bot, or the
    // page's single-request stream); its time started before the pipeline.
    invocationStartedAt: pipelineStartedAt - Math.max(0, Number(nonCardElapsedBeforePipelineMs) || 0),
    invocationShape: "single_request",
    evidenceSupplementProvider,
  });
}

function reconcileCardResolution(cardResolution = {}, evidence = {}) {
  // Retrieval owns the final identity decision. In particular, an approximate
  // extraction candidate may be rejected after external verification; merging
  // the pre-retrieval candidate back here would silently resurrect it.
  if (evidence.cardResolution && typeof evidence.cardResolution === "object") {
    const extractedCards = cardResolution.resolvedCards || [];
    const resolvedCards = (evidence.cardResolution.resolvedCards || []).map((retrievedCard) => {
      const extractedCard = extractedCards.find((candidate) => sameCanonicalCardId(candidate, retrievedCard));
      if (!extractedCard) return retrievedCard;
      return {
        ...extractedCard,
        ...retrievedCard,
        effectText: retrievedCard.effectText || extractedCard.effectText || "",
        aliases: [...new Set([
          ...(extractedCard.aliases || []),
          ...(retrievedCard.aliases || []),
        ].filter(Boolean))],
      };
    });
    return {
      ...evidence.cardResolution,
      resolvedCards,
    };
  }
  const resolvedCards = dedupeCards([
    ...(evidence.retrievedCards || []),
    ...(cardResolution.resolvedCards || []),
  ]);
  const remainingUnresolved = Array.isArray(evidence.remainingUnresolvedMentions)
    ? evidence.remainingUnresolvedMentions
    : (cardResolution.unresolvedMentions || [])
        .filter((mention) => !cardMatchesMention(mention, resolvedCards));
  const ambiguousMentions = (cardResolution.ambiguousMentions || [])
    .filter((mention) => !cardMatchesMention(mention, resolvedCards));
  return {
    ...cardResolution,
    resolvedCards,
    unresolvedMentions: remainingUnresolved,
    ambiguousMentions,
  };
}

function appendTypedCardInterfaceGaps(cardResolution = {}, invalidTypedMentions = []) {
  const gaps = Array.isArray(invalidTypedMentions)
    ? invalidTypedMentions.filter((item) => (
      item && typeof item === "object"
        && String(item.input || "").trim()
        && item.reason === "typed_card_mention_missing_original_text"
    )).map((item) => ({
      input: String(item.input).trim(),
      reason: item.reason,
      source: "card_name_model_interface",
    }))
    : [];
  if (!gaps.length) return cardResolution;
  const unresolvedMentions = [...(cardResolution.unresolvedMentions || [])];
  const seen = new Set(unresolvedMentions.map((item) => (
    `${String(item?.input || "").trim()}\u0000${String(item?.reason || "")}`
  )));
  for (const gap of gaps) {
    const key = `${gap.input}\u0000${gap.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unresolvedMentions.push(gap);
  }
  return { ...cardResolution, unresolvedMentions };
}

function cardMatchesMention(mention, cards) {
  // a pre-release card is no official card, whatever official name its own name contains
  if (mention?.prereleaseCard) return false;
  const mentionKey = normalizeCardKey(mention?.input);
  if (!mentionKey) return false;
  return (cards || []).some((card) => {
    const identityText = [
      card.name,
      card.cnName,
      card.jaName,
      card.jpName,
      card.enName,
      ...(card.aliases || []),
    ].filter(Boolean).join(" ");
    if (hasNumberedCardIdentityConflict(mention?.input, identityText)) return false;
    const inputKey = normalizeCardKey(card.input || card.matchedQuery);
    if (inputKey && inputKey === mentionKey) return true;
    const names = [
      card.name,
      card.cnName,
      card.jaName,
      card.jpName,
      card.enName,
      ...(card.aliases || []),
    ].map(normalizeCardKey).filter(Boolean);
    return names.some((name) => (
      name === mentionKey
      || (mentionKey.length >= 3 && (name.includes(mentionKey) || mentionKey.includes(name)))
    ));
  });
}

function frozenCardMatchesPendingMention(mention, card = {}) {
  const mentionKey = normalizeCardKey(mention?.input);
  if (!mentionKey) return false;
  const originKeys = [card?.input, card?.matchedQuery]
    .map(normalizeCardKey)
    .filter(Boolean);
  if (originKeys.length > 0) return originKeys.includes(mentionKey);
  const identityText = [
    card?.name,
    card?.cnName,
    card?.jaName,
    card?.jpName,
    card?.enName,
    ...(card?.aliases || []),
  ].filter(Boolean).join(" ");
  if (hasNumberedCardIdentityConflict(mention?.input, identityText)) return false;
  return [
    card?.name,
    card?.cnName,
    card?.jaName,
    card?.jpName,
    card?.enName,
    ...(card?.aliases || []),
  ].map(normalizeCardKey).filter(Boolean).includes(mentionKey);
}

function buildEmptyQuestionAnswer() {
  return {
    mode: "rag_baseline",
    answerLevel: "needs_more_info",
    shortAnswer: "请输入需要分析的裁定问题。",
    reasoning: [],
    usedEvidence: [],
    resolvedCards: [],
    missingInfo: ["需要输入问题。"],
    riskFlags: ["empty_question"],
    confidenceSelfEstimate: "low",
    formalQueryResults: [],
    engine: { ...DISABLED_ENGINE },
    engineSimulation: null,
    formalEngine: { ...DISABLED_FORMAL_ENGINE },
    legacyLua: { ...DISABLED_LEGACY_LUA },
    debug: {
      retrievalCounts: {},
      providerUsed: "none",
      modelUsed: "none",
      dryRun: true,
      tokenUsage: {},
      estimatedCostCny: 0,
      estimatedCostUsd: 0,
      budgetStatus: null,
      semanticStateTransition: null,
      semanticStateTransitionDiagnostic: null,
    },
  };
}

function buildOfficialQaExactDirectAnswer(match, timingsMs, dataRevision) {
  return {
    mode: "rag_baseline",
    answerLevel: "official_confirmed",
    shortAnswer: match.officialAnswerJapanese,
    reasoning: ["以下内容为当前官方数据库的完整日文回答，未经裁定模型改写。"],
    usedEvidence: [{
      id: match.recordId,
      type: "official_qa",
      title: match.title,
      sourceUrl: match.sourceUrl,
    }],
    resolvedCards: match.resolvedCards || [],
    missingInfo: [],
    riskFlags: [],
    confidenceSelfEstimate: "high",
    officialQuestionJapanese: match.officialQuestionJapanese,
    officialAnswerJapanese: match.officialAnswerJapanese,
    officialQaId: match.qaId,
    formalQueryResults: [],
    engine: { ...DISABLED_ENGINE },
    engineSimulation: null,
    formalEngine: { ...DISABLED_FORMAL_ENGINE },
    legacyLua: { ...DISABLED_LEGACY_LUA },
    debug: {
      mode: "official_qa_exact_direct",
      route: "official_qa_exact_direct",
      providerUsed: "none",
      modelUsed: "none",
      dryRun: true,
      tokenUsage: {},
      estimatedCostCny: 0,
      estimatedCostUsd: 0,
      budgetStatus: null,
      retrievalCounts: { officialQaDirectCandidates: 1 },
      candidatePoolComplete: match.candidatePoolComplete,
      candidateQaIds: match.candidateQaIds,
      queryHash: match.queryHash,
      dataRevision,
      timingsMs,
      semanticStateTransition: null,
      semanticStateTransitionDiagnostic: null,
    },
  };
}

function readNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function elapsedMs(startedAt) {
  return Math.max(0, Date.now() - Number(startedAt || Date.now()));
}

function dedupeCards(cards) {
  const map = new Map();
  for (const card of cards || []) {
    const key = String(card.id || card.cardId || card.name || card.input || "").trim();
    if (!key || map.has(key)) continue;
    map.set(key, card);
  }
  return [...map.values()];
}

function userProvidedCards(items) {
  return (items || []).map((item) => ({
    id: item.id || "",
    cardId: "",
    name: (item.cards || [])[0] || item.name || "",
    cnName: (item.cards || [])[0] || item.name || "",
    jaName: "",
    enName: "",
    // a pre-release card from the list (prereleaseCards.mjs) is shown with its own source, not as the user's text
    cardType: item.type === PRERELEASE_EVIDENCE_TYPE ? "先行卡" : "用户提供文本",
    effectText: item.text || "",
    source: item.type === PRERELEASE_EVIDENCE_TYPE ? PRERELEASE_TEXT_SOURCE : "user_provided_text",
    sourceLabel: item.type === PRERELEASE_EVIDENCE_TYPE ? "萌卡先行卡资料（非官方）" : "用户提供文本",
    official: false,
    aliases: (item.cards || []).filter(Boolean),
  })).filter((card) => card.name && card.effectText);
}

function sanitizePublicProviderFailure(value) {
  const kind = normalizePublicProviderFailureKind(value?.kind);
  if (!kind) return null;
  const status = Number(value?.status);
  return {
    schemaVersion: 1,
    kind,
    provider: publicMachineIdentifier(value?.provider, 64),
    code: kind === "access_denied"
      ? "model_provider_access_denied"
      : kind === "timeout"
        ? "model_provider_timeout"
        : "model_provider_error",
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    requestedModel: publicMachineIdentifier(value?.requestedModel, 256),
    reportedModel: publicMachineIdentifier(value?.reportedModel, 256),
    finishReason: publicFinishReason(value?.finishReason),
  };
}

function sanitizePublicGenerationAttempts(values = []) {
  return (Array.isArray(values) ? values : []).slice(0, 8).map((value) => ({
    attempt: publicMachineIdentifier(value?.attempt, 64),
    publicAttemptKind: publicMachineIdentifier(value?.publicAttemptKind, 64),
    requestModel: publicMachineIdentifier(value?.requestModel, 256),
    responseModel: publicMachineIdentifier(value?.responseModel, 256),
    systemFingerprint: publicMachineIdentifier(value?.systemFingerprint, 256),
    thinkingMode: publicMachineIdentifier(value?.thinkingMode, 64),
    reasoningEffort: value?.reasoningEffort == null
      ? null
      : publicMachineIdentifier(value.reasoningEffort, 64),
    maxOutputTokens: publicNonNegativeNumber(value?.maxOutputTokens),
    responseFormat: publicMachineIdentifier(value?.responseFormat, 64),
    finishReason: publicFinishReason(value?.finishReason),
    contentChars: publicNonNegativeNumber(value?.contentChars) || 0,
    reasoningContentPresent: value?.reasoningContentPresent === true,
    reasoningContentChars: publicNonNegativeNumber(value?.reasoningContentChars) || 0,
    usage: publicNumericRecord(value?.usage),
    providerFailure: sanitizePublicProviderFailure(value?.providerFailure),
    streamMetrics: sanitizePublicStreamMetrics(value?.streamMetrics),
  }));
}

function sanitizePublicStreamMetrics(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    schemaVersion: 1,
    transport: "sse",
    requestToResponseHeadersMs: publicNonNegativeNumber(value.requestToResponseHeadersMs),
    requestToFirstByteMs: publicNonNegativeNumber(value.requestToFirstByteMs),
    requestToFirstEventMs: publicNonNegativeNumber(value.requestToFirstEventMs),
    requestToFirstContentMs: publicNonNegativeNumber(value.requestToFirstContentMs),
    requestToDoneMs: publicNonNegativeNumber(value.requestToDoneMs),
    requestToCompleteMs: publicNonNegativeNumber(value.requestToCompleteMs),
    responseBodyReadMs: publicNonNegativeNumber(value.responseBodyReadMs),
    networkChunkCount: publicNonNegativeNumber(value.networkChunkCount) || 0,
    sseEventCount: publicNonNegativeNumber(value.sseEventCount) || 0,
    visibleContentChunkCount: publicNonNegativeNumber(value.visibleContentChunkCount) || 0,
    responseBytes: publicNonNegativeNumber(value.responseBytes) || 0,
    visibleContentBytes: publicNonNegativeNumber(value.visibleContentBytes) || 0,
    finishReason: publicFinishReason(value.finishReason) || null,
  };
}

function normalizePublicProviderFailureKind(value) {
  const kind = String(value || "").trim();
  return ["access_denied", "timeout", "provider_failure"].includes(kind) ? kind : "";
}

function publicFinishReason(value) {
  const reason = String(value || "").trim().toLowerCase();
  return [
    "stop",
    "length",
    "max_tokens",
    "token_limit",
    "content_filter",
    "tool_calls",
    "function_call",
    "timeout",
    "cancelled",
    "canceled",
    "incomplete",
    "error",
  ].includes(reason) ? reason : "";
}

function publicMachineIdentifier(value, maxLength) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength || !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u.test(text)) return "";
  return text;
}

function publicNonNegativeNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function publicNumericRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => /^[A-Za-z0-9_]+$/u.test(key) && Number.isFinite(Number(item)))
    .slice(0, 32)
    .map(([key, item]) => [key, Number(item)]));
}

function buildRagDataRevision(data = {}, env = {}, { cacheByIdentity = false } = {}) {
  if (cacheByIdentity && data && typeof data === "object") {
    const cached = defaultSnapshotRevisionCache.get(data);
    if (cached) return cached;
  }
  const revision = resolveRagDataRevision(data, env.RAG_DATA_REVISION);
  if (cacheByIdentity && data && typeof data === "object") {
    defaultSnapshotRevisionCache.set(data, revision);
  }
  return revision;
}

function assertPreparedEvidenceResult(value) {
  // Mechanical invariant review: the provider must return the evidence object
  // together with the exact prompt packing produced from that selection. The
  // signal is only the presence and types of those fields. A false rejection
  // stops before final generation, and this direct check is needed because
  // rebuilding from evidence can reorder or re-project selected source rows.
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || !value.evidence || typeof value.evidence !== 'object' || Array.isArray(value.evidence)
      || !value.packing || typeof value.packing !== 'object' || Array.isArray(value.packing)
      || typeof value.packing.prompt !== 'string' || !value.packing.prompt
      || !value.packing.modelEvidence || typeof value.packing.modelEvidence !== 'object'
      || !Array.isArray(value.packing.allowedEvidenceIds)) {
    const error = new Error('gemini_rule_qa_prepared_result_invalid');
    error.code = 'gemini_rule_qa_prepared_result_invalid';
    throw error;
  }
  return value;
}

function sha256Json(value) {
  return sha256Text(stableDiagnosticJson(value));
}

function sha256Text(value) {
  return createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

function stableDiagnosticJson(value, seen = new WeakSet()) {
  if (value === undefined) return '"[undefined]"';
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (seen.has(value)) return '"[circular]"';
  seen.add(value);
  const serialized = Array.isArray(value)
    ? `[${value.map((item) => stableDiagnosticJson(item, seen)).join(",")}]`
    : `{${Object.keys(value).sort().map((key) => (
        `${JSON.stringify(key)}:${stableDiagnosticJson(value[key], seen)}`
      )).join(",")}}`;
  seen.delete(value);
  return serialized;
}

function sumUsageTelemetry(items = []) {
  const total = {};
  for (const item of items || []) {
    for (const [key, value] of Object.entries(item || {})) {
      const number = Number(value);
      if (!Number.isFinite(number)) continue;
      total[key] = (total[key] || 0) + number;
    }
  }
  return total;
}

function firstReturnedModel(attempts = []) {
  const model = (attempts || [])
    .map((attempt) => String(attempt?.responseModel || "").trim())
    .find(Boolean);
  return model || null;
}

function normalizeFrozenCardResolution(value, {
  questionSha256,
  dataRevision,
  currentCardResolution,
  canonicalCards = [],
} = {}) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)
      || String(value.questionSha256 || "") !== String(questionSha256 || "")
      || String(value.dataRevision || "") !== String(dataRevision || "")
      || !Array.isArray(value.resolvedCards)
      || !Array.isArray(value.unresolvedMentions)
      || !Array.isArray(value.ambiguousMentions)) {
    throw new Error("frozen_card_resolution_binding_invalid");
  }
  const pendingMentions = [
    ...value.unresolvedMentions,
    ...value.ambiguousMentions,
  ];
  const currentCards = Array.isArray(currentCardResolution?.resolvedCards)
    ? currentCardResolution.resolvedCards
    : [];
  const trustedReplayAttestation = hasTrustedFrozenCardResolutionAttestation(value);
  const rejectedResolvedCards = [];
  const resolvedCards = value.resolvedCards.flatMap((card) => {
    const ids = [card?.id, card?.cardId, card?.cid, card?.passcode]
      .map((id) => String(id || "").trim())
      .filter(Boolean);
    const verification = String(card?.identityVerificationStatus || "");
    const verificationAllowed = TRUSTED_FROZEN_IDENTITY_VERIFICATION_STATUSES.has(
      verification,
    );
    const currentMatches = currentCards.filter((candidate) => (
      frozenCardIdentityKeys(candidate).some((key) => frozenCardIdentityKeys(card).includes(key))
    ));
    const currentMatch = currentMatches.length === 1 ? currentMatches[0] : null;
    const currentMatchSource = String(currentMatch?.resolutionSource || "");
    const currentMatchNeedsVerification = currentMatch?.requiresExternalIdentityVerification === true
      || currentMatch?.identityMatchKind === "edit_distance"
      || currentMatch?.retrievalIdentityMatchKind === "local_fuzzy";
    const blockedByPendingIdentity = pendingMentions.some(
      (mention) => frozenCardMatchesPendingMention(mention, card),
    );
    const legacyNonIdentityReference = !String(card?.resolutionSource || "").trim()
      && !String(card?.source || "").trim()
      && !verification
      && ids.length > 0
      && currentMatches.length === 1
      && currentMatchSource === "card_text_reference"
      && currentMatch?.identityCanonicalizationConflict !== true
      && !currentMatchNeedsVerification
      && card?.identityCanonicalizationConflict !== true
      && !blockedByPendingIdentity;
    if (legacyNonIdentityReference) {
      rejectedResolvedCards.push(Object.freeze({
        id: String(card?.id || card?.cardId || card?.cid || card?.passcode),
        resolutionSource: currentMatchSource,
        reason: "legacy_frozen_non_identity_reference",
      }));
      return [];
    }
    const confirmedByCurrentResolution = Boolean(currentMatch)
      && TRUSTED_FROZEN_IDENTITY_RESOLUTION_SOURCES.has(currentMatchSource)
      && currentMatch?.identityCanonicalizationConflict !== true
      && (!currentMatchNeedsVerification
        || TRUSTED_FROZEN_IDENTITY_VERIFICATION_STATUSES.has(
          String(currentMatch?.identityVerificationStatus || ""),
        ));
    let resolutionSource = String(card?.resolutionSource || "");
    if (!resolutionSource && confirmedByCurrentResolution) {
      resolutionSource = currentMatchSource;
    }
    // Older frozen manual-review traces retained the external provider and its
    // explicit verification verdict, but their sanitizer omitted
    // resolutionSource. This is the only safe legacy migration: an external
    // identity remains external and still needs a verified_* verdict.
    if (!resolutionSource
        && String(card?.source || "") === "baige"
        && trustedReplayAttestation
        && verificationAllowed) {
      resolutionSource = "external_identity_verification";
    }
    const canonicalFrozenMatches = canonicalCards.filter((candidate) => (
      frozenCardIdentityKeys(candidate).some((key) => frozenCardIdentityKeys(card).includes(key))
    ));
    const confirmedByFrozenVerification = trustedReplayAttestation
      && resolutionSource === "external_identity_verification"
      && verificationAllowed
      && canonicalFrozenMatches.length === 1;
    const externalIdentityVerified = resolutionSource !== "external_identity_verification"
      || confirmedByFrozenVerification;
    const confirmedIdentity = confirmedByFrozenVerification || confirmedByCurrentResolution;
    if (!card || typeof card !== "object" || Array.isArray(card)
        || ids.length === 0
        || card.identityCanonicalizationConflict === true
        || !confirmedIdentity
        || !TRUSTED_FROZEN_IDENTITY_RESOLUTION_SOURCES.has(resolutionSource)
        || !externalIdentityVerified
        || blockedByPendingIdentity) {
      throw new Error("frozen_card_resolution_untrusted");
    }
    return [confirmedByFrozenVerification
      ? attestTrustedFrozenResolvedCard(value, card, {
          canonicalCard: canonicalFrozenMatches[0],
          resolutionSource,
        })
      : resolutionSource === card.resolutionSource
        ? card
        : { ...card, resolutionSource }];
  });
  if (rejectedResolvedCards.length > 0 && resolvedCards.length === 0) {
    throw new Error("frozen_card_resolution_untrusted");
  }
  return {
    resolvedCards,
    unresolvedMentions: value.unresolvedMentions,
    ambiguousMentions: value.ambiguousMentions,
    rejectedResolvedCards,
  };
}

function frozenCardIdentityKeys(card = {}) {
  return [...new Set([
    card?.id,
    card?.cardId,
    card?.cid,
    card?.passcode,
  ].map((value) => String(value || "").trim()).filter(Boolean))];
}

function sameCanonicalCardId(left = {}, right = {}) {
  const values = (card) => new Set([
    card.id,
    card.cardId,
    card.cid,
  ].map((value) => String(value ?? "").trim()).filter(Boolean));
  const leftIds = values(left);
  return [...values(right)].some((id) => leftIds.has(id));
}

export function selectedPromptEvidenceRefs(evidence = {}, allowedEvidenceIds = [], displayTitles = []) {
  const allowed = new Set((allowedEvidenceIds || [])
    .map((id) => String(id || "").trim())
    .filter(Boolean));
  if (!allowed.size) return [];
  const buckets = [
    "officialQaDirectCandidates",
    "officialQaRelated",
    "faqRelated",
    "provisionalOfficialResponses",
    "cardTexts",
    "userProvidedCardTexts",
    "rawRelatedEvidence",
  ];
  const byId = new Map();
  for (const bucket of buckets) {
    for (const item of Array.isArray(evidence?.[bucket]) ? evidence[bucket] : []) {
      const id = String(item?.id || "").trim();
      if (!id || !allowed.has(id) || byId.has(id)) continue;
      byId.set(id, {
        id,
        type: String(item?.type || item?.recordType || "related"),
        title: String(item?.title || id),
        sourceUrl: String(item?.sourceUrl || item?.url || ""),
        sourceName: String(item?.sourceName || item?.source || ""),
        sourceType: String(item?.sourceType || item?.recordType || ""),
        ruleSystem: ["OCG", "TCG"].includes(item?.ruleSystem) ? item.ruleSystem : "",
        sourceLanguage: ["zh-CN", "en", "ja"].includes(item?.sourceLanguage || item?.language || item?.locale)
          ? (item.sourceLanguage || item.language || item.locale) : "",
        sourceVersion: String(item?.sourceVersion || item?.version || ""),
        sourceDate: String(item?.sourceDate || item?.publishedAt || ""),
        // Project the source fields from the actual saved prompt, without
        // rereading a newer corpus or regenerating evidence for display.
        ...Object.fromEntries(['question', 'rawQuestion', 'rawDetailedQuestion', 'detailedScene', 'answer', 'officialAnswer', 'conclusion', 'text', 'fullText', 'officialText', 'cardText', 'ruleText', 'body', 'content', 'paragraph', 'description', 'explanation']
          .filter(key => typeof item?.[key] === 'string').map(key => [key, item[key]])),
      });
    }
  }
  return withQaSourceDisplayTitles([...allowed].map((id) => byId.get(id)).filter(Boolean).map((source) => ({
    ...source,
    sourceHash: createHash("sha256").update(JSON.stringify(source)).digest("hex"),
  })), displayTitles);
}

function assertRelayRuleQueryPlanAvailable(result = {}, { dryRun = false, env = {} } = {}) {
  const forcedDryRun = /^(?:1|true|yes|on)$/iu.test(String(env.RAG_DRY_RUN || "").trim());
  const relayRequired = result.relayRequired === true || result.providerUsed === "relay";
  if (dryRun === true || forcedDryRun || !relayRequired) return;
  if (result.responseStatus === "valid") return;

  const warnings = Array.isArray(result.warnings) ? result.warnings.map(String) : [];
  const providerFailure = result?.providerFailure && typeof result.providerFailure === "object"
    ? result.providerFailure
    : null;
  const timedOut = providerFailure?.kind === "timeout"
    || warnings.some((warning) => /timeout|timed out|超时/iu.test(warning));
  const unavailable = result.providerUsed !== "relay";
  const error = new Error(unavailable
    ? "Relay 证据准备模型不可用，本次未生成裁定，请联系管理员检查配置。"
    : timedOut
      ? "证据准备模型超时，本次未生成裁定，请稍后重试。"
      : "证据准备模型未返回有效检索问题，本次未生成裁定，请稍后重试。");
  error.code = unavailable
    ? "rule_query_model_unavailable"
    : timedOut
      ? "rule_query_model_timeout"
      : "rule_query_model_empty";
  error.statusCode = 503;
  error.responseReason = String(result.responseReason || "").trim() || null;
  if (providerFailure) {
    error.providerFailure = providerFailure;
    error.outcomeKnown = providerFailure.outcomeKnown ?? null;
    error.budgetReservationMayExist = providerFailure.budgetReservationMayExist ?? null;
  }
  throw error;
}
