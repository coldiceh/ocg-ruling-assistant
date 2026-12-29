import assert from 'node:assert/strict';
import test from 'node:test';
import { firstQaStagePatch, safeFirstQaStages } from '../backend/qaStageAudit.mjs';
import { updateQueryAudit, listQueryAudits } from '../backend/queryAuditStore.mjs';
import { answerPublicRulingQuestion } from '../backend/publicAnswerService.mjs';
import { finalizePublicAnswer } from '../backend/publicPreparedAnswerService.mjs';

const bundle = 'c'.repeat(64);
const env = { QUERY_AUDIT_QA_STAGES: 'true', MODEL_PROVIDER: 'mock',
  PUBLIC_RULING_MODEL_PROFILE: 'official-astra-low', PUBLIC_OFFTOPIC_RISK_CONTROL_ENABLED: 'false',
  RAG_EVIDENCE_PIPELINE: 'rag_baseline' };
const unit = (n, h) => ({ unitKey: 'qa:qa:ygoresources-qa-' + n, atomIds: [h] });
const offered = [unit(22, 'handle-a'), unit(33, 'handle-b'), unit(44, 'handle-c')];
const reading = { lanes: [{ hits: [unit(11), unit(11), ...offered] }], offered };
const continuation = {
  ruleQueryModel: { bundleRevision: bundle, bounded: { reading, selectedCanonicalIds: ['handle-b'] } },
  promptBundle: { prompt: 'private-prompt', allowedEvidenceIds: ['handle-a','handle-b'],
    modelEvidence: { rawRelatedEvidence: ['handle-a', 'handle-c'].map(id =>
      ({ recordType: 'qa', id, text: 'private-body' })) } },
};
const stages = { bundle, packed: [22], offeredOnly: [33,44], retrievedOnly: [11] };

test('only eligible handles in the actual first package count, independent of selection telemetry', () => {
  assert.deepEqual(firstQaStagePatch(continuation, env), { firstQaStages: stages });
  assert.deepEqual(firstQaStagePatch(continuation, {}), {});
  assert.deepEqual(firstQaStagePatch({}, env), {});
  const broken = structuredClone(continuation);
  broken.ruleQueryModel.bounded.reading.offered = null;
  assert.deepEqual(firstQaStagePatch(broken, env), {});
  const unbound = structuredClone(continuation);
  unbound.ruleQueryModel.bounded.reading.offered.shift();
  assert.equal(firstQaStagePatch(unbound, env).firstQaStages.partial, true);
});

test('cap always prioritizes delivered IDs and signals incomplete coverage', () => {
  const long = { ...stages, retrievedOnly: Array.from({length: 700}, (_, i) => 500+i) };
  const { firstQaStages: result } = safeFirstQaStages(long);
  assert.deepEqual(result.packed, [22]);
  assert.equal(result.partial, true);
  assert.equal(result.retrievedOnly.length, 509);
  for (const invalid of [{bundle:'private-text'}, {packed:['22']}, {packed:[33]}, {packed:[1.5]}]) {
    assert.deepEqual(safeFirstQaStages({...stages, ...invalid}), {});
  }
});

test('private history preserves only typed IDs, never free text from the diagnostic', async () => {
  const redis = { UPSTASH_REDIS_REST_URL: 'https://redis.example.test', UPSTASH_REDIS_REST_TOKEN: 'mock' };
  const row = { id: 'a', question: 'test', createdAt: '2026-12-20T00:00:00.000Z' };
  const patch = { firstQaStages: { ...stages, notes: 'not-for-storage' } };
  const fetchImpl = async (_url, options) => {
    const command = JSON.parse(options.body);
    if (command[0] === 'EVAL') {
      assert.deepEqual(JSON.parse(command[5]), {firstQaStages:stages});
      return Response.json({result: JSON.stringify({...row,...patch})});
    }
    return Response.json({result:[JSON.stringify({...row,...patch})]});
  };
  const update = await updateQueryAudit({id:'a',patch,env:redis,fetchImpl});
  const list = await listQueryAudits({env:redis,fetchImpl});
  for (const actual of [update.entry,list.entries[0]]) assert.deepEqual(actual.firstQaStages, stages);
});

test('single request and prepare/finalize store matching IDs privately with no engine dependency', async () => {
  const profile = {id: 'official-astra-low', provider:'openai', model:'gpt-6-astra', reasoningEffort:'low'};
  const scope = {scope:'in_scope',reasonCode:'ruling_question',confidence:'high'};
  for (const enabled of [true,false]) {
    const config = {...env, QUERY_AUDIT_QA_STAGES:String(enabled)};
    const patches=[];
    const updateAudit=async ({patch})=>{patches.push(patch)};
    const answer=()=>({shortAnswer:'test',rulingVersion:'latest',debug:{dryRun:true}});
    const single=await answerPublicRulingQuestion({
      payload:{question:'Synthetic question',rulingVersion:'latest',mode:'rag',rulingModelProfile:profile.id},
      env:config, classifyScope:async()=>scope, appendAudit:async()=>({entry:{id:'a'}}), updateAudit,
      answerRuling:async opts=>{
        opts.onEvidencePrepared?.({officialQaJudgeInput:null,firstQaStages:stages});
        return answer();
      },
    });
    const split=await finalizePublicAnswer({
      preparation:{auditId:'a',profileId:profile.id,pipeline:'rag_baseline',continuation,rulingVersion:'latest',
        startedAt:10,preparedAt:20,progress:{totalMs:10},requestDiagnostics:{scope}},
      env:config, selectProfile:async()=>({profile}), finalize:async()=>answer(),
      addGeneration:async value=>value,updateAudit,
    });
    const completed=patches.filter(item=>item.status==='completed');
    assert.equal(completed.length,2);
    for (const entry of completed) assert.deepEqual(entry.firstQaStages,enabled?stages:undefined);
    for (const result of [single,split]) assert.doesNotMatch(JSON.stringify(result.answer), /firstQaStages|handle-a|private-body/);
  }
});
