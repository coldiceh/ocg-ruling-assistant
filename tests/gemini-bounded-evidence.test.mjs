import { displayedPayload } from './helpers/readable-prompt.mjs';
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createGeminiBoundedEvidenceProvider, boundedPlanBody,
  boundedSelectionBody, prepareBoundedEvidenceIndexes } from "../backend/geminiBoundedEvidenceProvider.mjs";
import { buildRuleStructureMapping, makeQaSourceUnits, stableJson } from "../backend/evidenceSourceStructure.mjs";
import { createFocusedQaView } from "../backend/geminiFocusedQaView.mjs";
import { createQaTools } from "../backend/geminiQaTools.mjs";
import { buildRuleContext } from "../backend/geminiRuleContext.mjs";
import { computeGeminiSelectionPackingBudget, withTrapMonsterNegationCheck } from "../backend/geminiRuleQaPacking.mjs";
import { publicAnswerHttpError } from '../backend/publicAnswerService.mjs';
import { CLOUD_BUDGET_RESERVE } from '../backend/cloudRequestBudget.mjs';

const digest = value => createHash("sha256").update(value).digest("hex");
const rule = { id: "rule", recordType: "rule-doc", title: "fixture source",
  text: "paragraph one\n\nparagraph two", sourceAuthority: "official_reference", official: true };
const qa = { id: "qa", recordType: "qa", title: "fixture QA", question: "fixture question",
  answer: "complete fixture answer", official: true };

function schema3Assets(ruleRecords = [rule], qaRecords = [qa]) {
  const qaRevision = digest(stableJson(qaRecords));
  const parentTools = createQaTools({ records: qaRecords, qaRevision });
  const parents = parentTools.readSelected(parentTools.snapshotHandles);
  const focused = createFocusedQaView({ qaRevision, items: parents });
  const focusedByHandle = new Map(focused.items.map(item => [item.handle, item]));
  const qaUnits = makeQaSourceUnits(focused.items).map(unit => ({ ...unit,
    item: focusedByHandle.get(unit.handle) }));
  const base = buildRuleStructureMapping(ruleRecords);
  const { structureMappingRevision: _old, ...mappingBody } = base;
  const structureMapping = { ...mappingBody, qaUnits };
  structureMapping.structureMappingRevision = digest(stableJson(structureMapping));
  const navigationRecords = [
    ...structureMapping.sources.flatMap(source => source.readingUnits), ...qaUnits,
  ].map(unit => ({ unitKey: unit.unitKey, sourceId: unit.sourceId,
    canonicalBodySha256: unit.sourceCanonicalSha256 || unit.canonicalBodySha256,
    contextInputSha256: "c".repeat(64), titlePath: unit.titlePath || [], descriptionZh: "",
    descriptionJa: "", searchQuestions: [], navigationStatus: "not_generated_in_scope",
    contextRefs: unit.contextRefs || [], explicitRefs: unit.explicitRefs || [], generator: null }));
  const createTools = options => createQaTools({ records: qaRecords, qaRevision, ...options });
  return { schemaVersion: 3, manifest: { schemaVersion: 3 }, dataRevision: "d",
    bundleRevision: "b", qaRevision, ruleContentRevision: digest(stableJson(ruleRecords)),
    navigationRevision: "n", structureMappingRevision: structureMapping.structureMappingRevision,
    ruleDenseRevision: "rd", qaDenseRevision: "qd", rulesRecords: ruleRecords,
    structureMapping, navigationRecords, createQaTools: createTools };
}

const input = { userQuery: "original complete question and scene", dataRevision: "d",
  env: { GEMINI_API_KEY: "fixture" },
  cardResolution: { resolvedCards: [], unresolvedMentions: ["unresolved original"] },
  retrievedEvidence: { cardTexts: [{ id: "card-text", text: "complete canonical card text" }],
    userProvidedCardTexts: [{ name: "user fixture", text: "complete user-supplied text" }] } };

const unrestrictedEvidenceEnv = { ...input.env,
  EVIDENCE_GENERATION_OUTPUT_LIMIT: 'provider',
  GEMINI_EVIDENCE_DEADLINE_MS: '0', GEMINI_EVIDENCE_MAX_CNY: '0',
  GEMINI_EVIDENCE_MAX_PROMPT_CHARS: '15000' };

test('local index preload and ordinary retrieval preserve all model requests and delivered evidence', async () => {
  const cold = fixture();
  const baseline = await cold.provider.retrieve(input);
  const assets = schema3Assets();
  const calls = [];
  const loaders = {
    loadDenseSearch: async ({ rules }) => {
      calls.push('rules');
      return { searchAsync: async () => [...rules.units.values()] };
    },
    loadQaSearch: async ({ items }) => {
      calls.push('qa');
      return { searchAsync: async () => items };
    },
  };
  const indexesPromise = prepareBoundedEvidenceIndexes(assets, loaders);
  const again = prepareBoundedEvidenceIndexes(assets, loaders);
  const [prepared, shared] = await Promise.all([indexesPromise, again]);
  assert.deepEqual(calls, ['rules', 'qa']);
  assert.equal(prepared.dense, shared.dense);
  assert.equal(prepared.qaDense, shared.qaDense);
  const warm = fixture({ assets });
  const result = await warm.provider.retrieve({ ...input, assetsPromise: Promise.resolve(assets), indexesPromise });
  assert.deepEqual(warm.requests, cold.requests);
  assert.equal(result.packing.prompt, baseline.packing.prompt);
  assert.deepEqual(result.telemetry.bounded.reading, baseline.telemetry.bounded.reading);
  assert.equal(result.telemetry.indexesPreloaded, true);
  for (const key of ['assetLoadWait', 'indexesWait', 'ruleDenseSearch', 'qaDenseSearch',
    'lexicalSearch', 'navigationSearch', 'candidateAssembly']) {
    assert.ok(Number.isFinite(result.telemetry.timingsMs[key]), key);
  }
});

test('preloaded indexes must belong to the exact assets consumed by retrieval', async () => {
  const assets = schema3Assets();
  const { provider } = fixture({ assets });
  await assert.rejects(provider.retrieve({ ...input, indexesPromise: Promise.resolve({ assets: schema3Assets() }) }),
    /gemini_rule_qa_preload_asset_mismatch/);
});

test('failed shared index initialization is observed, surfaced and can be retried locally', async () => {
  const assets = schema3Assets();
  const failure = new Error('fixture-dense-load-failure');
  let qaLoads = 0;
  const loadQaSearch = async () => { qaLoads++; return { searchAsync: async () => [] }; };
  const failed = prepareBoundedEvidenceIndexes(assets, {
    loadDenseSearch: async () => { throw failure; }, loadQaSearch,
  });
  await assert.rejects(failed, error => error === failure);
  const { provider } = fixture({ assets });
  await assert.rejects(provider.retrieve({ ...input, indexesPromise: failed }), error => error === failure);
  const repaired = await prepareBoundedEvidenceIndexes(assets, {
    loadDenseSearch: async () => ({ searchAsync: async () => [] }), loadQaSearch,
  });
  assert.equal(qaLoads, 1);
  assert.equal(typeof repaired.dense.searchAsync, 'function');
});

test('identical query text shares search work but preserves every independent need lane', async () => {
  const plan = { needs: [{ id: 'first', question: 'first need', ruleQuery: input.userQuery, qaQuery: input.userQuery },
    { id: 'second', question: 'second need', ruleQuery: input.userQuery, qaQuery: input.userQuery }] };
  const assets = schema3Assets();
  let ruleScans = 0, qaScans = 0;
  const indexesPromise = prepareBoundedEvidenceIndexes(assets, {
    loadDenseSearch: async ({ rules }) => ({ searchAsync: async () => { ruleScans++; return [...rules.units.values()]; } }),
    loadQaSearch: async ({ items }) => ({ searchAsync: async () => { qaScans++; return items; } }),
  });
  const { provider } = fixture({ plan, assets });
  const result = await provider.retrieve({ ...input, indexesPromise });
  assert.deepEqual(result.telemetry.searchStats, { uniqueQueries: 1, reusedQueries: 4 });
  assert.equal(ruleScans, 1);
  assert.equal(qaScans, 1);
  const lanes = result.telemetry.bounded.reading.lanes;
  for (const queryVariantId of ['n1.zh', 'n1.ja', 'n2.zh', 'n2.ja']) {
    const actual = lanes.filter(lane => lane.queryVariantId === queryVariantId);
    const original = lanes.filter(lane => lane.queryVariantId === 'original');
    assert.equal(actual.length, original.length);
    assert.deepEqual(actual.map(({ needId, queryVariantId, ...row }) => row),
      original.map(({ needId, queryVariantId, ...row }) => row));
  }
});

test('production request can omit output, single-question cost and deadline limits', async () => {
  const { provider, requests } = fixture({ countTokens: 100000 });
  const result = await provider.retrieve({ ...input, env: unrestrictedEvidenceEnv,
    elapsedBeforeRetrievalMs: 61000 });
  assert.equal(requests.length, 2);
  for (const request of requests) assert.equal(Object.hasOwn(request.generationConfig, 'maxOutputTokens'), false);
  assert.equal(result.telemetry.bounded.deadlineMs, null);
  assert.equal(result.telemetry.bounded.perQuestionMaxUsd, null);
  assert.equal(result.telemetry.bounded.maxPromptChars, 15000);
  assert.ok(result.packing.prompt.length <= 15000);
});

test('removing generation limits still rejects a final evidence prompt over 15000 characters', async () => {
  const oversizedQa = { ...qa, answer: 'complete fixture body '.repeat(900) };
  const { provider } = fixture({ assets: schema3Assets([rule], [oversizedQa]),
    select: delivered => ({ selectedIds: delivered.groups.flatMap(group => group.items || []).map(item => item.handle), unableToSelect: false, note: '' }) });
  await assert.rejects(provider.retrieve({ ...input, env: { ...unrestrictedEvidenceEnv,
    GEMINI_EVIDENCE_READING_TARGET_CHARS: '100000' } }), error => {
    assert.ok(error.boundedRetrieval.packingFailure.actualPromptChars > 15000);
    return true;
  });
});

function fixture({ assets = schema3Assets(), plan, select, countTokens = 500,
  denseRules, denseQa, remainingBudget, onEvent, decisions, reserveRequest, budgetStore } = {}) {
  const requests = [], calls = [];
  const provider = createGeminiBoundedEvidenceProvider({
    loadAssets: async () => assets,
    loadDenseSearch: async ({ rules }) => ({ searchAsync: async () => denseRules || [...rules.units.values()] }),
    loadQaSearch: async ({ items }) => ({ searchAsync: async () => denseQa || items }),
    // reserveRequest: null keeps the production budget routing.
    budgetedRequest: reserveRequest === null ? undefined : reserveRequest || (request => request.invoke()),
    ...(remainingBudget ? { remainingBudget } : {}),
    ...(onEvent ? { onEvent } : {}),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      if (budgetStore && String(url) === budgetStore.url) return budgetStore.respond(body);
      if (url.endsWith(":countTokens")) return Response.json({ totalTokens: typeof countTokens === 'function' ? countTokens(body) : countTokens });
      if (url.endsWith(":embedContent")) return Response.json({ embedding: { values: Array(768).fill(1) },
        usageMetadata: { promptTokenCount: 100 } });
      if (url.endsWith(":batchEmbedContents")) return Response.json({
        embeddings: body.requests.map(() => ({ values: Array(768).fill(1) })),
        usageMetadata: { promptTokenCount: 100 } });
      requests.push(body);
      calls.push({ url: String(url), authorization: init.headers?.authorization, redirect: init.redirect, body });
      if (url === 'https://api.openai.com/v1/decisions') {
        assert.equal(typeof decisions, 'function', 'unexpected Decisions request');
        const answer = decisions(body);
        if (answer instanceof Response) return answer;
        return Response.json({model: 'gpt-6-luna', answers: [{type:'choice',name:body.questions[0].name,choice:answer}],
          usage: {input_tokens: 700}});
      }
      const delivered = JSON.parse(body.contents ? body.contents[0].parts[1].text
        : body.input.find(message => message.role === 'user').content.split('\n').at(-1));
      const output = requests.length === 1
        ? (plan || { needs: [{ id: "source-id", question: "fixture relation",
          ruleQuery: "fixture rule search", qaQuery: "fixture qa search" }] })
        : (typeof select === "function" ? select(delivered) : select || { selectedIds: delivered.groups.flatMap(group => [
          ...(group.units || []).map(row => row[0]), ...(group.items || []).map(item => item.handle),
        ]).slice(0, 2), unableToSelect: false, note: "" });
      if (output instanceof Response) return output;
      if (body.input) return Response.json({ id: 'fixture-response', model: body.model, status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(output) }] }],
        usage: { input_tokens: 500, output_tokens: 100, total_tokens: 600 } });
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }],
        usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 80,
          thoughtsTokenCount: 20, totalTokenCount: 600 } });
    },
  });
  return { provider, requests, calls };
}

const dualStatus = 'このカードは効果モンスターとなる（罠カードとしても扱う）。';
const comparisonQa = { ...qa, id: 'ygoresources-qa-123', cardIds: ['10'], status: 'confirmed',
  questionLocale: 'ja', detailedQuestionLocale: 'ja', answerLocale: 'ja',
  rawQuestion: '「<<10>>」が魔法＆罠ゾーンに戻る場合は？', rawDetailedQuestion: 'モンスター効果が無効化された場合です。',
  conclusion: 'fixture comparison' };

async function compareTraps({ records = [comparisonQa], selected = false, text = dualStatus, other = '効果を無効にする',
  query = '連鎖の処理は？', limit = 15000 } = {}) {
  const assets = schema3Assets([rule], records);
  let event;
  const { provider } = fixture({ assets, onEvent: async e => { if (e.type === 'packed') event = e; },
    select: ({ groups }) => ({ selectedIds: groups.flatMap(g => [
      ...(g.units || []).map(row => row[0]), ...(selected ? (g.items || []).map(item => item.handle) : []),
    ]) }) });
  const result = await provider.retrieve({ ...input, userQuery: query,
    env: { ...input.env, GEMINI_EVIDENCE_MAX_PROMPT_CHARS: String(limit) },
    cardResolution: { resolvedCards: [{ id: '10', name: 'dual', effectText: text },
      { id: '11', name: 'other', effectText: other }] } });
  assert.deepEqual(result.packing.modelEvidence.rawRelatedEvidence, result.evidence.rawRelatedEvidence);
  assert.equal(result.packing.prompt.length, result.packing.promptChars);
  assert.ok(result.packing.promptChars <= limit);
  assert.deepEqual(event.selection.qaHandles, event.selection.selectedQa.map(item => item.handle));
  return { ...result.packing, selected: event.selection, stats: result.telemetry.bounded };
}

test('a unique same-card comparison can fill a selection gap without replacing, duplicating or changing sources', async () => {
  const filled = await compareTraps(), original = await compareTraps({ selected: true });
  assert.equal(filled.selected.selectedQa.length, 1);
  assert.ok(filled.selected.selectedRules.length);
  assert.deepEqual(filled.modelEvidence, original.modelEvidence);
  assert.equal(filled.prompt, original.prompt);
  assert.ok(filled.stats.addedComparison);
  assert.deepEqual(filled.stats.selectedIds, [...filled.stats.modelSelectedIds, filled.stats.addedComparison]);
  assert.deepEqual(filled.stats.selectedCanonicalIds, filled.selectedEntryChars.map(item => item.id));
  assert.equal(original.stats.addedComparison, undefined);
  assert.match(filled.prompt.split('本次用户问题、卡片原文与检索资料如下：')[0], /逐分支比对无效措辞/u);
  assert.doesNotMatch(JSON.stringify(filled.promptPayload), /逐分支比对无效措辞/u);
  assert.equal(withTrapMonsterNegationCheck(filled, 15000), filled);
  const tight = await compareTraps({ limit: filled.promptChars - 1 });
  assert.equal(tight.selected.selectedQa.length, 0);
  assert.deepEqual(tight.selected.selectedRules, filled.selected.selectedRules);
  const full = await compareTraps({ selected: true, limit: filled.promptChars - 1 });
  assert.deepEqual(full.modelEvidence, filled.modelEvidence);
  assert.doesNotMatch(full.prompt, /逐分支比对无效措辞/u);
});

test('only printed dual status plus negation in the query or card text enables comparison', async () => {
  for (const options of [{ text: '罠カードとしては扱わない。' }, { other: '除外する。' }]) {
    const result = await compareTraps(options);
    assert.doesNotMatch(result.prompt, /逐分支比对无效措辞/u);
    assert.equal(result.stats.addedComparison, undefined);
  }
  const zh = await compareTraps({ text: '此卡也当作陷阱卡使用。', other: '', query: '受到无效影响吗？' });
  assert.ok(zh.stats.addedComparison);
});

test('never borrow answers, cross cards, pick ambiguous comparisons or import quarantined sources', async () => {
  const second = { ...comparisonQa, id: 'ygoresources-qa-124' };
  for (const records of [[comparisonQa, second], [{ ...comparisonQa, cardIds: ['11'] }],
    [{ ...comparisonQa, rawQuestion: '「<<11>>」が魔法＆罠ゾーンに戻る場合は？', conclusion: '「<<10>>」' }],
    [{ ...comparisonQa, rawDetailedQuestion: '', conclusion: 'モンスター効果が無効化' }],
    [{ ...comparisonQa, translationStatus: 'outdated' }, qa], [{ ...comparisonQa, status: 'needs_review' }]]) {
    const result = await compareTraps({ records });
    assert.equal(result.selected.selectedQa.length, 0);
    assert.equal(result.stats.addedComparison, undefined);
  }
});

test('historical QA is omitted before card, lexical, dense and navigation lane limits', async () => {
  const archived = Array.from({ length: 34 }, (_, i) => ({ ...qa, id: 'ygoresources-qa-' + (i + 100),
    questionLocale: 'en', answerLocale: 'en', answer: 'obsolete body ' + i, cardIds: ['10'] }));
  const valid = { ...qa, id: 'ygoresources-qa-500', questionLocale: 'ja', answerLocale: 'ja', cardIds: ['10'] };
  const assets = schema3Assets([rule], [...archived, valid]);
  const keep = assets.structureMapping.qaUnits.at(-1).unitKey;
  for (const nav of assets.navigationRecords) {
    if (assets.structureMapping.qaUnits.some(u => u.unitKey === nav.unitKey)) nav.sourceKind = 'qa';
  }
  for (const partition of ['legacy', 'unit-source-kind', 'source-family']) {
    const { provider, requests } = fixture({ assets });
    const result = await provider.retrieve({ ...input, env: { ...input.env, RULE_NAVIGATION_PARTITION: partition },
      cardResolution: { ...input.cardResolution, resolvedCards: [{ id: '10', name: 'card' }] } });
    const lanes = result.telemetry.bounded.reading.lanes.filter(lane => lane.sourceKind === 'qa');
    for (const channel of ['confirmed_card_qa', 'original_lexical', 'original_dense', 'navigation_lexical']) {
      const lane = lanes.find(item => item.channel === channel);
      assert.deepEqual(lane?.hits.map(hit => hit.unitKey), [keep], partition + '/' + channel);
    }
    assert.doesNotMatch(JSON.stringify(requests), /obsolete body/u);
    assert.match(JSON.stringify(requests), /complete fixture answer/u);
  }
});

test('production retrieval enables pure RRF and can restore the unchanged legacy requests', async () => {
  const baseline = fixture(), rollback = fixture(), rrf = fixture();
  const original = await baseline.provider.retrieve(input);
  const restored = await rollback.provider.retrieve({ ...input,
    env: { ...input.env, EVIDENCE_READING_SCHEDULER: 'legacy' } });
  assert.deepEqual(rollback.requests, baseline.requests);
  assert.deepEqual(restored.telemetry.bounded.reading, original.telemetry.bounded.reading);
  const result = await rrf.provider.retrieve({ ...input,
    env: { ...input.env, EVIDENCE_READING_SCHEDULER: 'rrf' } });
  assert.equal(result.telemetry.bounded.schedulerContract, 'rrf-whole-bundle-v1');
  assert.ok(result.telemetry.bounded.reading.offered.length > 0);
  assert.ok(result.telemetry.bounded.reading.offered.every(row => row.admittedBy === 'rrf'));
  assert.equal(rrf.requests.length, baseline.requests.length, 'no added model stage');
  assert.equal(result.telemetry.bounded.readTargetChars, original.telemetry.bounded.readTargetChars);
  assert.equal(result.telemetry.bounded.maxPromptChars, original.telemetry.bounded.maxPromptChars);
  const invalid = fixture();
  await assert.rejects(invalid.provider.retrieve({ ...input,
    env: { ...input.env, EVIDENCE_READING_SCHEDULER: 'rrf_soft' } }), /evidence_reading_scheduler_config_invalid/);
  assert.equal(invalid.requests.length, 0);
});

test('Decisions runs through production retrieval, delivers actual pack and accounts input-only usage', async () => {
  let nominations = 0;
  const events = [];
  const { provider, requests } = fixture({ onEvent: event => events.push(event), decisions: body => {
    const q = body.questions[0];
    if (q.name === 'next_source') return nominations++ ? 'NONE' : q.choices[0].value;
    if (q.name === 'action') return 'KEEP';
    return 'NEEDS_EVIDENCE';
  } });
  const result = await provider.retrieve({ ...input, env: { ...unrestrictedEvidenceEnv,
    EVIDENCE_SELECTOR:'decisions', OPENAI_DECISIONS_API_KEY:'fixture' } });
  assert.equal(result.telemetry.evidenceSelector,'decisions');
  assert.equal(result.telemetry.stageTelemetry.selection.provider,'openai');
  assert.equal(result.telemetry.stageTelemetry.selection.model,'gpt-6-luna');
  // 2026-10-12 规则变更: a lone selected source is not offered for cleanup, so the
  // flow is select, NONE, final status (three Decisions requests).
  assert.equal(requests.filter(body => body.questions).length,3);
  assert.equal(requests.filter(body => body.contents || Array.isArray(body.input)).length,1);
  assert.equal(result.telemetry.bounded.decisions.modelReportedStatus,'NEEDS_EVIDENCE');
  assert.ok(result.packing.promptChars <= 15000);
  assert.ok(result.packing.modelEvidence.rawRelatedEvidence.length > 0);
  assert.equal(result.packing.promptTruncated,false);
  const selectionCalls = result.telemetry.bounded.calls.filter(row => row.operation === 'decisions');
  assert.ok(selectionCalls.every(row => row.billableUsage.inputTokens === 700 && row.billableUsage.billableOutputTokens === 0));
  assert.ok(selectionCalls.every(row => Math.abs(row.accountedUsd - 0.00007) < 1e-12));
  assert.equal(events.find(event => event.type === 'packed').packing.prompt,result.packing.prompt);
});

// 2026-10-12 规则变更: the cleanup pass removed the deciding Q&A, so it is off unless enabled.
test('Decisions cleanup is off by default and DECISIONS_CLEANUP_ENABLED restores it', async () => {
  for (const enabled of [false, true]) {
    let nominations = 0;
    const asked = [];
    const { provider } = fixture({ decisions: body => {
      const q = body.questions[0];
      asked.push(q.name);
      if (q.name === 'next_source') return nominations++ < 2 ? q.choices[0].value : 'NONE';
      if (q.name === 'action') return 'DROP';
      return 'NEEDS_EVIDENCE';
    } });
    const result = await provider.retrieve({ ...input, env: { ...unrestrictedEvidenceEnv,
      EVIDENCE_SELECTOR:'decisions', OPENAI_DECISIONS_API_KEY:'fixture',
      ...(enabled ? { DECISIONS_CLEANUP_ENABLED:'true' } : {}) } });
    const events = result.telemetry.bounded.decisions.events;
    assert.equal(events.filter(event => event.stage === 'select' && /^[AQ]\d+$/u.test(event.answer)).length, 2);
    if (enabled) assert.ok(events.some(event => event.stage === 'clean'));
    else {
      assert.equal(asked.includes('action'), false);
      assert.equal(events.some(event => event.stage === 'clean'), false);
      assert.equal(result.telemetry.bounded.selectedIds.length, 2);
    }
  }
});

test('missing Decisions credential stops before upstream dispatch and Luna remains separately usable', async () => {
  const {provider,requests} = fixture();
  await assert.rejects(provider.retrieve({...input,env:{...unrestrictedEvidenceEnv,EVIDENCE_SELECTOR:'decisions'}}),/decisions_api_key_required/);
  assert.equal(requests.length,0);
  const luna = await provider.retrieve({...input,env:{...unrestrictedEvidenceEnv,EVIDENCE_SELECTOR:'luna'}});
  assert.equal(luna.telemetry.evidenceSelector,'luna');
  assert.equal(requests.length,2);
});

test('Decisions HTTP failure never silently dispatches Luna selection', async () => {
  const {provider,requests} = fixture({decisions:() => new Response('{}',{status:429})});
  await assert.rejects(provider.retrieve({...input,env:{...unrestrictedEvidenceEnv,EVIDENCE_SELECTOR:'decisions',
    OPENAI_DECISIONS_API_KEY:'fixture'}}), /decisions.*429/);
  assert.equal(requests.length,2);
  assert.ok(requests[1].questions);
});

test('a transient Decisions error retries only that step and accounts for the retained unknown reservation', async () => {
  let nominations=0, statusCalls=0;
  const {provider,requests}=fixture({decisions:body=>{
    if(body.questions[0].name==='next_source'){nominations+=1;return 'NONE';}
    return ++statusCalls===1 ? new Response('gateway',{status:504}) : 'NEEDS_EVIDENCE';
  }});
  const result=await provider.retrieve({...input,env:{...unrestrictedEvidenceEnv,EVIDENCE_SELECTOR:'decisions',
    OPENAI_DECISIONS_API_KEY:'fixture'}});
  assert.equal(nominations,1);assert.equal(statusCalls,2);
  assert.equal(requests.filter(request=>request.contents).length,1,'planning is not repeated');
  const decisions=requests.filter(request=>request.questions);
  assert.deepEqual(decisions[1],decisions[2],'only identical failed step is retried');
  const calls=result.telemetry.bounded.calls.filter(row=>row.operation==='decisions');
  assert.equal(calls.length,2);assert.equal(calls[1].attemptCount,2);assert.equal(calls[1].dispatchCount,2);
  assert.equal(result.telemetry.rounds,4,'planning plus three actual Decisions dispatches');
  assert.ok(Math.abs(calls[1].accountedUsd-(calls[1].measurement.estimatedCostUsd+0.00007))<1e-12);
  assert.equal(calls[1].unknownReservedUsd,calls[1].measurement.estimatedCostUsd);
  assert.equal(calls[1].billableCost.amountUsd,0.00007,'observed success usage is not the unknown reservation');
});

test('Decisions budget rejection before dispatch is recorded as zero new spend', async () => {
  const {provider,requests} = fixture({reserveRequest:request => {
    if (request.body.questions) throw new Error('official_daily_budget_exceeded');
    return request.invoke();
  }});
  await assert.rejects(provider.retrieve({...input,env:{...unrestrictedEvidenceEnv,EVIDENCE_SELECTOR:'decisions',
    OPENAI_DECISIONS_API_KEY:'fixture'}}), error => {
    assert.equal(error.message,'official_daily_budget_exceeded');
    assert.equal(error.boundedRetrieval.calls.at(-1).accountedUsd,0);
    assert.equal(error.boundedRetrieval.calls.at(-1).submitted,false);
    return true;
  });
  assert.equal(requests.length,1);
});

test('malformed Decisions answer still records observed input usage before reporting failure', async () => {
  const {provider} = fixture({decisions:() => Response.json({model:'gpt-6-luna',answers:[],usage:{input_tokens:700}})});
  await assert.rejects(provider.retrieve({...input,env:{...unrestrictedEvidenceEnv,EVIDENCE_SELECTOR:'decisions',
    OPENAI_DECISIONS_API_KEY:'fixture'}}), error => {
    assert.equal(error.message,'decisions_answer_count_mismatch');
    assert.ok(Math.abs(error.boundedRetrieval.calls.at(-1).accountedUsd - 0.00007)<1e-12);
    assert.equal(error.boundedRetrieval.calls.at(-1).billableUsage.inputTokens,700);
    return true;
  });
});

test('bounded production packing honors answer locale without rewriting source text', async () => {
  const baseline = await fixture().provider.retrieve(input);
  for (const [answerLocale, instruction] of [['ja', /用日文先直接回答/u], ['en', /用英文先直接回答/u]]) {
    const { provider, requests } = fixture();
    const localized = await provider.retrieve({ ...input, answerLocale });
    assert.match(localized.packing.prompt, instruction);
    assert.deepEqual(localized.packing.modelEvidence, baseline.packing.modelEvidence);
    assert.deepEqual(localized.packing.promptPayload, baseline.packing.promptPayload);
    const delivered = JSON.parse(requests[1].contents[0].parts[1].text);
    const empty = computeGeminiSelectionPackingBudget({ ...input, answerLocale });
    assert.equal(delivered.packingBudget.basePromptChars, empty.basePromptChars);
  }
});

test('private selection checks cannot enter the production evidence package', async () => {
  const select = delivered => ({ selectedIds: delivered.groups.flatMap(group => (group.units || []).map(row => row[0])).slice(0, 2), unableToSelect: false, note: '' });
  const baseline = await fixture({ select }).provider.retrieve(input);
  const withChecks = await fixture({ select: delivered => ({ ...select(delivered),
    checks: [{ issue: 'private diagnostic', evidenceIds: [], boundary: 'PRIVATE_CHECK'.repeat(2000) }],
  }) }).provider.retrieve(input);
  assert.deepEqual(withChecks.packing, baseline.packing);
  assert.deepEqual(withChecks.evidence, baseline.evidence);
});

test("plan-v2 carries the complete question/card projection without a corpus directory", () => {
  const body = boundedPlanBody({ question: "q", confirmedCards: [{ id: "c", text: "full" }],
    cardTexts: [{ text: "card" }], userProvidedCardTexts: [], unresolvedMentions: [], ambiguousMentions: [] });
  const delivered = JSON.parse(body.contents[0].parts[1].text);
  assert.equal(delivered.question, "q");
  assert.equal(delivered.confirmedCards[0].text, "full");
  assert.equal(Object.hasOwn(delivered, "ruleSections"), false);
  assert.equal(Object.hasOwn(delivered, "qaCandidates"), false);
  assert.match(body.contents[0].parts[0].text, /"needs"/u);
});

test("selection-v2 exposes only offered aliases and preserves rule authority and table layout", () => {
  const unit = { id: "A1", text: "full table", ruleUnitIndex: 2, tableLayout: { rowCount: 1,
    columnCount: 1, cells: [{ row: 0, column: 0, tag: "td", rowSpan: 1, columnSpan: 1, start: 0, end: 10 }] },
    recordType: "rule-doc", title: "t", sourceAuthority: "official_reference", official: true,
    parentSourceId: "s", sourceSection: { titlePath: ["root", "leaf"] } };
  const body = boundedSelectionBody({ question: "q" }, { needs: [] },
    [{ groupId: "u", kind: "rule", units: [unit] }], { bundleRevision: "b" });
  const delivered = JSON.parse(body.contents[0].parts[1].text);
  assert.deepEqual(delivered.ruleUnitFields, ["id", "text", "ruleUnitIndex", "sourceRef", "tableLayout"]);
  assert.equal(delivered.groups[0].units[0][0], "A1");
  assert.deepEqual(delivered.groups[0].units[0][4], unit.tableLayout);
  assert.equal(Object.values(delivered.ruleSources)[0].sourceAuthority, "official_reference");
  assert.match(body.contents[0].parts[0].text, /selectedIds/u);
});

test("selection packing budget contains exact serialized costs for offered aliases only", async () => {
  const assets = schema3Assets();
  const { provider, requests } = fixture({ assets });
  await provider.retrieve(input);
  const delivered = JSON.parse(requests[1].contents[0].parts[1].text);
  const offeredRules = delivered.groups.flatMap(group => group.units || []);
  const offeredQa = delivered.groups.flatMap(group => group.items || []);
  const rules = buildRuleContext(assets.rulesRecords, { ruleContentRevision: assets.ruleContentRevision,
    structureMapping: assets.structureMapping });
  const ruleByProjection = new Map([...rules.sourceAtoms.values()]
    .map(atom => [`${atom.ruleUnitIndex}:${atom.text}`, atom]));
  const qaItems = assets.createQaTools().readSelected(assets.createQaTools().snapshotHandles);
  const qaById = new Map(qaItems.map(item => [item.record.id, item]));
  const expected = computeGeminiSelectionPackingBudget({
    rules: offeredRules.map(row => ruleByProjection.get(`${row[2]}:${row[1]}`)),
    qaItems: offeredQa.map(item => qaById.get(item.record.id)),
    userQuery: input.userQuery, cardResolution: input.cardResolution,
    retrievedEvidence: input.retrievedEvidence,
  });
  assert.equal(delivered.packingBudget.limitChars, 14000);
  assert.equal(delivered.packingBudget.basePromptChars, expected.basePromptChars);
  assert.equal(delivered.packingBudget.availableEvidenceChars, expected.availableEvidenceChars);
  assert.deepEqual(Object.keys(delivered.packingBudget.ruleUnitChars).sort(),
    [...new Set(offeredRules.map(row => row[0]))].sort());
  assert.deepEqual(Object.keys(delivered.packingBudget.qaHandleChars).sort(),
    [...new Set(offeredQa.map(item => item.handle))].sort());
  offeredRules.forEach(row => assert.equal(delivered.packingBudget.ruleUnitChars[row[0]],
    expected.ruleUnitChars[ruleByProjection.get(`${row[2]}:${row[1]}`).id]));
  offeredQa.forEach(item => assert.equal(delivered.packingBudget.qaHandleChars[item.handle],
    expected.qaHandleChars[qaById.get(item.record.id).handle]));
});

test("oversized selected evidence preserves the actual prompt diagnostic without another model call", async () => {
  const oversizedQa = { ...qa, answer: "complete fixture body ".repeat(720) };
  const assets = schema3Assets([rule], [oversizedQa]);
  const { provider, requests } = fixture({ assets, select: delivered => ({
    selectedIds: [delivered.groups.flatMap(group => group.items || [])[0].handle],
    unableToSelect: false, note: "",
  }) });
  await assert.rejects(provider.retrieve(input), error => {
    assert.equal(error.message, "gemini_bounded_pack_capacity_exceeded");
    const captured = error.boundedRetrieval.packingFailure;
    assert.equal(captured.prompt, error.packing.prompt);
    assert.equal(captured.actualPromptChars, captured.prompt.length);
    assert.ok(captured.actualPromptChars > 14000);
    assert.deepEqual(captured.allowedEvidenceIds, error.packing.allowedEvidenceIds);
    return true;
  });
  assert.equal(requests.length, 2);
});

test("two-round retrieval keeps the original question and complete independent card texts", async () => {
  const { provider, requests } = fixture();
  const result = await provider.retrieve(input);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    const delivered = JSON.parse(request.contents[0].parts[1].text);
    assert.equal(delivered.question, input.userQuery);
    assert.deepEqual(delivered.cardTexts, input.retrievedEvidence.cardTexts);
    assert.deepEqual(delivered.userProvidedCardTexts, input.retrievedEvidence.userProvidedCardTexts);
    assert.deepEqual(delivered.unresolvedMentions, input.cardResolution.unresolvedMentions);
    assert.equal(Object.hasOwn(request, "cachedContent"), false);
  }
  assert.ok(result.packing.promptChars <= 14000);
  assert.equal(result.telemetry.rounds, 2);
  assert.ok(result.telemetry.bounded.calls.some(call => call.stage === "original_query_embedding"));
  assert.ok(result.telemetry.bounded.calls.some(call => call.stage === "planned_query_embedding"));
});

test("bounded provider uses the lazy QA lexical path without legacy searchAll", async () => {
  const base = schema3Assets();
  let boundedSearches = 0;
  const assets = { ...base, createQaTools: options => {
    const tools = base.createQaTools(options);
    return { ...tools,
      searchAll() { throw new Error("legacy_search_all_called"); },
      *searchBounded(args) {
        boundedSearches += 1;
        yield* tools.searchBounded(args);
      },
    };
  } };
  const { provider } = fixture({ assets });
  await provider.retrieve(input);
  assert.equal(boundedSearches, 3);
});

test("both rounds preserve the complete confirmed-card identity and source projection", async () => {
  const effectText = "complete canonical monster effect\nsecond condition";
  const pendulumEffectText = "independent complete pendulum effect";
  const card = { id: "fixture-card", name: "fixture card", aliases: ["fixture alias"],
    input: "original mention", matchedQuery: "source lookup", cardId: "fixture-card", cid: "88",
    passcode: "12345678", cnName: "测试卡", jaName: "テストカード", enName: "Test Card",
    sourceUrl: "https://example.invalid/card", sourceLabel: "official fixture", official: true,
    sourceAuthority: "official_reference", relatedOnly: false, linkRating: 2, linkArrows: [1, 2],
    cardType: "monster", typeLine: "[monster|pendulum|effect]", effectText, text: effectText,
    pendulumEffectText, pendulumScale: 7, attribute: "dark", race: "Fiend",
    atk: 1500, def: 1000, level: 4, rank: null, link: null,
    properties: ["Pendulum", "Effect"], monsterProperties: ["Pendulum", "Effect"],
    source: "fixture source", resolutionSource: "card_text_reference" };
  const requestInput = { ...input, cardResolution: { ...input.cardResolution, resolvedCards: [card] } };
  const { provider, requests } = fixture();
  const result = await provider.retrieve(requestInput);
  const marker = "本次用户问题、卡片原文与检索资料如下：\n";
  const finalPayload = displayedPayload(result.packing);
  for (const request of requests) {
    const delivered = JSON.parse(request.contents[0].parts[1].text);
    assert.deepEqual(delivered.confirmedCards, [{ ...finalPayload.resolvedCards[0],
      input: card.input, matchedQuery: card.matchedQuery, cardId: card.cardId, cid: card.cid,
      passcode: card.passcode, cnName: card.cnName, jaName: card.jaName, enName: card.enName,
      sourceUrl: card.sourceUrl, sourceLabel: card.sourceLabel, official: card.official,
      sourceAuthority: card.sourceAuthority, relatedOnly: card.relatedOnly,
      linkRating: card.linkRating, linkArrows: card.linkArrows }]);
    assert.equal(delivered.confirmedCards[0].effectText, effectText);
    assert.equal(delivered.confirmedCards[0].pendulumEffectText, pendulumEffectText);
    assert.equal(delivered.confirmedCards[0].pendulumScale, 7);
    assert.equal(delivered.confirmedCards[0].resolutionSource, "card_text_reference");
  }
});

test("original and both planned query variants stay as independent retrieval lanes", async () => {
  const seenRule = [], seenQa = [];
  const assets = schema3Assets();
  const { provider } = fixture({ assets,
    denseRules: undefined, denseQa: undefined });
  const wrapped = createGeminiBoundedEvidenceProvider({
    loadAssets: async () => assets,
    loadDenseSearch: async ({ rules }) => ({ searchAsync: async vector => { seenRule.push(vector); return [...rules.units.values()]; } }),
    loadQaSearch: async ({ items }) => ({ searchAsync: async vector => { seenQa.push(vector); return items; } }),
    budgetedRequest: request => request.invoke(),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      if (url.endsWith(":countTokens")) return Response.json({ totalTokens: 500 });
      if (url.endsWith(":embedContent")) return Response.json({ embedding: { values: Array(768).fill(1) } });
      if (url.endsWith(":batchEmbedContents")) return Response.json({ embeddings: body.requests.map(() => ({ values: Array(768).fill(2) })) });
      const delivered = JSON.parse(body.contents[0].parts[1].text);
      const output = delivered.groups ? { selectedIds: [], unableToSelect: false, note: "" }
        : { needs: [{ question: "need", ruleQuery: "rule variant", qaQuery: "qa variant" }] };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } });
    },
  });
  await wrapped.retrieve({ ...input, retrievedEvidence: {}, cardResolution: { resolvedCards: [] } });
  assert.equal(seenRule.length, 3);
  assert.equal(seenQa.length, 3);
});

test("a selection cannot name an alias that was not actually offered", async () => {
  const { provider } = fixture({ select: { selectedIds: ["A999"], unableToSelect: false, note: "" } });
  await assert.rejects(provider.retrieve(input), /gemini_bounded_selected_identity_not_offered/u);
});

test('selection IDs are usable without a separate model-reported ability verdict', async () => {
  const { provider, requests } = fixture({ select: delivered => ({
    selectedIds: [delivered.groups.flatMap(group => group.units || [])[0][0]],
    note: 'A remaining premise is not specified in the question.',
  }) });
  const result = await provider.retrieve(input);
  assert.equal(requests.length, 2, 'a complete ID selection is not retried for an absent optional verdict');
  assert.equal(result.packing.selectedEntryChars.length, 1);
  assert.deepEqual(result.telemetry.bounded.selectedCanonicalIds, result.packing.selectedEntryChars.map(entry => entry.id));
  assert.ok(requests.every(body => !JSON.stringify(body).includes('selectedCanonicalIds')),
    'canonical selection IDs are output diagnostics only, never new model input');
});

test('an explicit selection failure preserves its cause and reports a known preparation failure', async () => {
  const note = 'The provided material does not resolve the remaining question.';
  const { provider, requests } = fixture({ select: { selectedIds: [], unableToSelect: true, note } });
  await assert.rejects(provider.retrieve(input), error => {
    assert.equal(error.code, 'evidence_model_unable_to_select');
    assert.equal(error.statusCode, 503);
    assert.deepEqual(error.boundedRetrieval.selectionFailure, { selectedIds: [], unableToSelect: true, note });
    assert.equal(publicAnswerHttpError(error).statusCode, 503);
    assert.equal(publicAnswerHttpError(error).payload.code, error.code);
    assert.equal(error.boundedRetrieval.finalModelCalls, 0);
    return true;
  });
  assert.equal(requests.length, 2, 'a model-reported inability does not silently repeat upstream or selection calls');
});

test('unknown selection aliases get one measured reselection using the identical offered material', async () => {
  let attempts = 0;
  const events = [];
  const { provider, requests } = fixture({ onEvent: event => events.push(event),
    select: delivered => ({ selectedIds: ++attempts === 1 ? ['A999']
      : [delivered.groups.flatMap(group => group.units || [])[0][0]],
    unableToSelect: false, note: '' }) });
  const result = await provider.retrieve(input);
  assert.equal(attempts, 2);
  assert.equal(requests.length, 3, 'planning happens only once');
  assert.deepEqual(requests[2].contents[0], requests[1].contents[0]);
  const diagnostic = events.find(event => event.type === 'selection_identity_failure');
  assert.deepEqual(diagnostic.unknownIds, ['A999']);
  const feedback = JSON.parse(requests[2].contents.at(-1).parts[0].text);
  assert.deepEqual(feedback.validSelectedIds, diagnostic.offered.map(entry => entry.alias));
  assert.deepEqual(feedback.previousSelectedIds, ['A999']);
  const selections = result.telemetry.bounded.calls.filter(row => row.stage === 'selection');
  assert.deepEqual(selections.map(row => [row.status, row.retry]), [['failed', false], ['success', true]]);
  assert.ok(selections.every(row => row.accountedUsd > 0), 'both completed model responses are charged');
  assert.notEqual(selections[0].requestSha256, selections[1].requestSha256);
  assert.equal(result.telemetry.estimatedCostUsd.toFixed(12),
    result.telemetry.bounded.calls.reduce((sum, row) => sum + row.accountedUsd, 0).toFixed(12));
  assert.equal(result.telemetry.bounded.calls.filter(row => row.stage === 'planned_query_embedding').length, 1);
  assert.equal(Object.hasOwn(result.telemetry.bounded, 'unknownIds'), false);
});

test('selection retries share the same two attempts across identity, JSON and HTTP errors', async () => {
  for (const sequence of [['http', 'identity'], ['identity', 'http'], ['identity', 'json']]) {
    let attempts = 0;
    const { provider, requests } = fixture({ select: () => {
      const fault = sequence[attempts++];
      if (fault === 'http') return Response.json({}, { status: 503 });
      return fault === 'json' ? {} : { selectedIds: ['A999'], unableToSelect: false, note: '' };
    } });
    await assert.rejects(provider.retrieve(input));
    assert.equal(attempts, 2, sequence.join(' -> '));
    assert.equal(requests.length, 3);
  }
});

test('B.AI Luna reselects from the same input and accepts only the second complete selection', async () => {
  let attempts = 0;
  let expected;
  const events = [];
  const { provider, requests } = fixture({ onEvent: event => events.push(event), select: delivered => {
    const ids = delivered.groups.flatMap(group => (group.units || []).map(row => row[0]));
    expected = ids.at(-1);
    return { selectedIds: ++attempts === 1 ? [ids[0], 'Q999'] : [expected], unableToSelect: false, note: '' };
  } });
  const result = await provider.retrieve({ ...input, env: { ...unrestrictedEvidenceEnv, BAI_API_KEY: 'fixture',
    EVIDENCE_SELECTION_PROFILE: 'bai-gpt-5.6-luna-high-theoretical' } });
  assert.equal(attempts, 2);
  assert.deepEqual(requests[2].input.slice(0, requests[1].input.length), requests[1].input);
  assert.deepEqual(result.telemetry.bounded.selectedIds, [expected]);
  const failure = events.find(event => event.type === 'selection_identity_failure');
  assert.equal(failure.responseId, 'fixture-response');
  assert.equal(failure.model, 'gpt-5.6-luna');
  assert.equal(failure.reasoningEffort, 'high');
  assert.deepEqual(failure.unknownIds, ['Q999']);
  assert.equal(JSON.stringify(result).includes('Q999'), false);
});

test('an unknown alias after an output-contract retry cannot start a third selection', async () => {
  let attempts = 0;
  const { provider, requests } = fixture({ select: () => ++attempts === 1 ? {}
    : { selectedIds: ['A999'], unableToSelect: false, note: '' } });
  await assert.rejects(provider.retrieve(input), /gemini_bounded_selected_identity_not_offered/u);
  assert.equal(attempts, 2);
  assert.equal(requests.length, 3);
});

test('unknown selection aliases still fail after one correction and stay out of public diagnostics', async () => {
  const events = [];
  const { provider, requests } = fixture({ onEvent: event => events.push(event),
    select: { selectedIds: ['A999'], unableToSelect: false, note: '' } });
  await assert.rejects(provider.retrieve(input), error => {
    assert.equal(error.code, 'gemini_bounded_selected_identity_not_offered');
    assert.equal(JSON.stringify(error.boundedRetrieval).includes('A999'), false);
    return true;
  });
  assert.equal(requests.length, 3);
  const failures = events.filter(event => event.type === 'selection_identity_failure');
  assert.deepEqual(failures.map(event => [event.attempt, event.retryAvailable]), [[1, true], [2, false]]);
});

test('identity feedback exceeding model capacity stops without reducing candidates or a second send', async () => {
  const { provider, requests } = fixture({ countTokens: body => body.generateContentRequest?.contents.length > 1 ? 2000000 : 500,
    select: { selectedIds: ['A999'], unableToSelect: false, note: '' } });
  await assert.rejects(provider.retrieve(input), /capacity_exceeded/u);
  assert.equal(requests.length, 2);
});

test('private arbitrary unknown text never enters the actual HTTP error projection', async () => {
  const marker = 'private fixture text\nunknown identifier';
  const { provider, requests } = fixture({ select: { selectedIds: [marker], unableToSelect: false, note: '' } });
  await assert.rejects(provider.retrieve(input), error => {
    const payload = JSON.stringify(publicAnswerHttpError(error));
    assert.equal(payload.includes('private fixture text'), false);
    assert.equal(payload.includes('unknownIds'), false);
    return true;
  });
  assert.equal(requests.length, 3);
});

test('reselection retains the final package limit and cannot trigger a third selection', async () => {
  let attempts = 0;
  const { provider, requests } = fixture({ assets: schema3Assets([rule], [{ ...qa, answer: 'complete fixture body '.repeat(900) }]),
    select: delivered => ({ selectedIds: ++attempts === 1 ? ['Q999']
      : delivered.groups.flatMap(group => group.items || []).map(item => item.handle), unableToSelect: false, note: '' }) });
  await assert.rejects(provider.retrieve({ ...input, env: { ...unrestrictedEvidenceEnv,
    GEMINI_EVIDENCE_READING_TARGET_CHARS: '100000' } }), /pack_capacity_exceeded/u);
  assert.equal(requests.length, 3);
});

test('identity correction respects remaining budget and cancellation without resending the selection', async () => {
  for (const stop of ['budget', 'abort']) {
    const controller = new AbortController();
    let selectionReturned = false;
    const { provider, requests } = fixture({
      remainingBudget: async () => stop === 'budget' && selectionReturned ? 0 : 100,
      select: () => {
        selectionReturned = true;
        if (stop === 'abort') controller.abort(new Error('fixture_abort'));
        return { selectedIds: ['A999'], unableToSelect: false, note: '' };
      },
    });
    await assert.rejects(provider.retrieve({ ...input, signal: controller.signal }),
      stop === 'budget' ? /evidence_request_budget_exceeded/u : /fixture_abort/u);
    assert.equal(requests.length, 2);
  }
});

test('an unavailable private diagnostic sink does not prevent a valid correction', async () => {
  let attempts = 0;
  const { provider } = fixture({ onEvent: async event => {
    if (event.type === 'selection_identity_failure') throw new Error('fixture_log_unavailable');
  }, select: delivered => ({ selectedIds: ++attempts === 1 ? ['A999']
    : [delivered.groups.flatMap(group => group.units || [])[0][0]], unableToSelect: false, note: '' }) });
  await provider.retrieve(input);
  assert.equal(attempts, 2);
});

test("counted planning input over the generation contract stops before generation", async () => {
  const { provider, requests } = fixture({ countTokens: 1_046_529 });
  await assert.rejects(provider.retrieve(input), /provider_shared_context_capacity_exceeded/u);
  assert.equal(requests.length, 0);
});

test("native FAQ units retain complete source excerpts and all units map to their parent handle", async () => {
  const faq = { id: "faq-parent", recordType: "card-faq", title: "fixture FAQ",
    cards: [], cardIds: [], conclusion: "first complete branch\n\nsecond complete branch", official: true };
  const assets = schema3Assets([rule], [faq]);
  const units = assets.structureMapping.qaUnits;
  assert.equal(units.length, 2);
  assert.equal(new Set(units.map(unit => unit.parentHandle)).size, 1);
  assert.equal(units.map(unit => unit.item.record.conclusion).join(""), faq.conclusion);
  assert.ok(units.every(unit => unit.item.record.sourceExcerpt.bodyField === "conclusion"));
  const { provider, requests } = fixture({ assets });
  await provider.retrieve({ ...input, userQuery: "fixture FAQ", retrievedEvidence: {},
    cardResolution: { resolvedCards: [] } });
  const delivered = JSON.parse(requests[1].contents[0].parts[1].text);
  assert.ok(delivered.groups.some(group => group.items?.some(item => item.record.sourceExcerpt)));
});

test("confirmed-card FAQ delivery offers every source-ordered fragment as one reading bundle", async () => {
  const conclusion = Array.from({ length: 40 }, (_, index) => `完整FAQ片段 ${index + 1}`).join("\n\n");
  const faq = { id: "faq-confirmed-7", recordType: "card-faq", title: "fixture FAQ",
    cards: [], cardIds: ["7"], conclusion, official: true };
  const assets = schema3Assets([rule], [faq]);
  const expectedFragments = assets.structureMapping.qaUnits
    .filter(unit => unit.item.record.id.startsWith("faq-confirmed-7-"));
  assert.equal(expectedFragments.length, 40);
  const { provider, requests } = fixture({ assets, select: delivered => ({
    selectedIds: [delivered.groups.flatMap(group => group.items || [])[0].handle],
    unableToSelect: false, note: "",
  }) });
  const resolved = { resolvedCards: [{ id: "7" }], unresolvedMentions: [], ambiguousMentions: [] };
  const result = await provider.retrieve({ ...input, userQuery: "fixture FAQ", retrievedEvidence: {},
    env: { GEMINI_API_KEY: "fixture", GEMINI_EVIDENCE_READING_TARGET_CHARS: "128000" }, cardResolution: resolved });
  const delivered = JSON.parse(requests[1].contents[0].parts[1].text);
  const offered = delivered.groups.flatMap(group => group.items || [])
    .filter(item => item.record?.id?.startsWith("faq-confirmed-7-"));
  const decode = value => {
    if (value && !Array.isArray(value) && typeof value === 'object'
        && Object.keys(value).length === 1 && Array.isArray(value.$lines)) {
      return value.$lines.map(part => typeof part === 'number' ? delivered.qaTextLines[part] : part).join('\n');
    }
    if (Array.isArray(value)) return value.map(decode);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
    return value;
  };
  const restored = offered.map(item => {
    const { qaSourceRef, ...record } = decode(item.record);
    const source = decode(delivered.qaSources[qaSourceRef]);
    return { ...source.record, ...record,
      sourceExcerpt: { ...source.sourceExcerpt, ...record.sourceExcerpt } };
  });
  assert.deepEqual(restored, JSON.parse(JSON.stringify(expectedFragments.map(unit => unit.item.record))));
  assert.equal(result.telemetry.bounded.selectedIds.length, 1);
  assert.equal(result.telemetry.bounded.reading.lanes[0].channel, "confirmed_card_faq");

  const { provider: unmatched } = fixture({ assets });
  const unmatchedResult = await unmatched.retrieve({ ...input, userQuery: "fixture FAQ", retrievedEvidence: {},
    env: { GEMINI_API_KEY: "fixture", GEMINI_EVIDENCE_READING_TARGET_CHARS: "128000" },
    cardResolution: { resolvedCards: [{ id: "unconfirmed-card" }], unresolvedMentions: [], ambiguousMentions: [] } });
  assert.equal(unmatchedResult.telemetry.bounded.reading.lanes.some(lane => lane.channel === "confirmed_card_faq"), false);
});

test("each confirmed card has an independent lane for source-declared QA links", async () => {
  const records = [
    ...Array.from({ length: 40 }, (_, index) => ({ ...qa, id: `qa-a-${String(index).padStart(2, '0')}`,
      title: `fixture A ${index}`, question: `fixture A ${index}`, answer: `complete fixture answer ${index}`,
      cardIds: ['card-a'] })),
    { ...qa, id: 'qa-z-linked-b', title: 'z', question: 'z', answer: 'z', cardIds: ['card-b'], official: false,
      sourceAuthority: 'community_reference' },
  ];
  const assets = schema3Assets([rule], records);
  const createTools = assets.createQaTools;
  assets.createQaTools = options => ({ ...createTools(options), *searchBounded() {} });
  // Like the real search, return every requested partition (rule lanes are per source family).
  assets.navigationSearch = { searchBySourceKind: (_query, { sourceKinds }) =>
    Object.fromEntries(sourceKinds.map(kind => [kind, []])) };
  const { provider, requests } = fixture({ assets, denseQa: [], select: () => ({
    selectedIds: [], unableToSelect: false, note: '',
  }) });
  const result = await provider.retrieve({ ...input,
    cardResolution: { resolvedCards: [{ id: 'card-a' }, { id: 'card-b' }], unresolvedMentions: [], ambiguousMentions: [] },
  });
  const delivered = JSON.parse(requests[1].contents[0].parts[1].text);
  const linked = delivered.groups.flatMap(group => group.items || []).find(item => item.record.id === 'qa-z-linked-b');
  assert.ok(linked);
  assert.equal(linked.record.official, false);
  assert.equal(linked.record.sourceAuthority, 'community_reference');
  assert.deepEqual(linked.record, records.at(-1));
});

 test("configured evidence transport deadline can exceed the 30 second target", async () => {
  const { provider, requests } = fixture();
  const result = await provider.retrieve({ ...input, elapsedBeforeRetrievalMs: 30001,
    env: { ...input.env, GEMINI_EVIDENCE_DEADLINE_MS: "60000" } });
  assert.equal(requests.length, 2);
  assert.equal(result.telemetry.bounded.deadlineMs, 60000);
  assert.ok(result.packing.prompt.length > 0);
 });

test('official Luna channel sends the identical selection to OpenAI and settles it in the official daily ledger', async () => {
  const lunaEnv = { ...unrestrictedEvidenceEnv, EVIDENCE_SELECTION_PROFILE: 'bai-gpt-6-luna-high-theoretical' };
  const official = { ...lunaEnv, RAG_EVIDENCE_LUNA_CHANNEL: 'official', RAG_EVIDENCE_OPENAI_API_KEY: 'official-evidence-key',
    BAI_API_KEY: 'bai-key-stays-on-bai', PUBLIC_OPENAI_BUDGET_RUN_ID: 'public-official',
    UPSTASH_BUDGET_KV_REST_API_URL: 'https://budget.example.invalid', UPSTASH_BUDGET_KV_REST_API_TOKEN: 'budget-token' };
  const order = [], ledgerKeys = [];
  const budgetStore = { url: 'https://budget.example.invalid', respond: command => {
    const reserve = command[1] === CLOUD_BUDGET_RESERVE;
    order.push(reserve ? 'reserve' : 'settle'); ledgerKeys.push(command[3]);
    return Response.json({ result: reserve ? ['reserved', '0', '1'] : ['settled', '0', '1'] });
  } };
  const select = delivered => {
    order.push('selection');
    const ids = delivered.groups.flatMap(group => (group.units || []).map(row => row[0])).slice(0, 1);
    return Response.json({ id: 'official-fixture', model: 'gpt-6-luna-2026-10-01', status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ selectedIds: ids, note: '' }) }] }],
      usage: { input_tokens: 115_378, output_tokens: 3_722, total_tokens: 119_100,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } } });
  };
  const viaOfficial = fixture({ reserveRequest: null, budgetStore, select });
  const result = await viaOfficial.provider.retrieve({ ...input, env: official });
  const sent = viaOfficial.calls.filter(call => call.body.input);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(sent[0].authorization, 'Bearer official-evidence-key');
  assert.equal(sent[0].redirect, 'error');
  assert.deepEqual(sent[0].body.prompt_cache_options, { mode: 'explicit' });
  assert.deepEqual(order, ['reserve', 'selection', 'settle']);
  assert.ok(ledgerKeys.every(key => /^ruling-cloud-budget:v1:public-official:\d{4}-\d{2}-\d{2}$/u.test(key)));
  assert.equal(result.telemetry.stageTelemetry.selection.endpointProvider, 'openai');
  assert.equal(result.telemetry.bounded.calls.find(row => row.stage === 'selection').channel, 'official');

  // The b.ai channel receives the same selection request without the official-only field.
  const viaBai = fixture({ select: delivered => {
    const ids = delivered.groups.flatMap(group => (group.units || []).map(row => row[0])).slice(0, 1);
    return { selectedIds: ids, note: '' };
  } });
  await viaBai.provider.retrieve({ ...input, env: { ...lunaEnv, BAI_API_KEY: 'bai-key' } });
  const baiSent = viaBai.calls.filter(call => call.body.input);
  assert.equal(baiSent[0].url, 'https://api.b.ai/v1/responses');
  const { prompt_cache_options: _field, ...officialRest } = sent[0].body;
  assert.deepEqual(officialRest, baiSent[0].body);
});

test('official Luna channel without its own key stops before planning and never uses the b.ai key', async () => {
  const { provider, calls } = fixture({ reserveRequest: null });
  await assert.rejects(provider.retrieve({ ...input, env: { ...unrestrictedEvidenceEnv,
    EVIDENCE_SELECTION_PROFILE: 'bai-gpt-6-luna-high-theoretical', RAG_EVIDENCE_LUNA_CHANNEL: 'official',
    BAI_API_KEY: 'bai-key', RAG_EVIDENCE_BAI_API_KEY: 'bai-key' } }), /official_evidence_api_key_required/u);
  assert.equal(calls.length, 0);
});
