import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callRagModel, createPublicAnswerModelEnv } from '../backend/ragModelClient.mjs';
import { getPublicRulingModelCapabilities } from '../backend/publicRulingModelConfig.mjs';
import { withPublicGenerationInfo } from '../backend/publicGenerationInfo.mjs';
import { estimateOpenAIModelCost } from '../backend/modelPricing.mjs';

const deployed = JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url))).env;
const server = {...deployed, OCG_FINAL_OPENAI_API_KEY:'synthetic', PUBLIC_OPENAI_BUDGET_RUN_ID:'test-fast',
  PUBLIC_OPENAI_BUDGET_LIMIT_USD:'5',PUBLIC_OPENAI_BUDGET_INITIAL_USD:'0',
  UPSTASH_BUDGET_KV_REST_API_URL:'https://budget.example.invalid',UPSTASH_BUDGET_KV_REST_API_TOKEN:'fake'};
const env = createPublicAnswerModelEnv(server);
const prompt = 'Synthetic test. Keep the original prompt.';
const model = 'gpt-6.3-astra';
const profile = getPublicRulingModelCapabilities(server).rulingModelProfiles.find(p=>p.provider==='openai');
const usage = {prompt_tokens:1000,completion_tokens:300,total_tokens:1300,
  prompt_tokens_details:{cached_tokens:100,cache_write_tokens:100},completion_tokens_details:{reasoning_tokens:200}};

async function run({decline=false,uncertain=false,disconnect=false,tier='fast'}={}) {
  const commands=[],requests=[];
  const fetchImpl = async (url,init)=>{
    const body=JSON.parse(init.body);
    if(String(url)===server.UPSTASH_BUDGET_KV_REST_API_URL){
      commands.push(body);
      const result = body[2]==='3' && decline ? ['cycle_blocked']
        : uncertain ? ['existing'] : body[1].includes('nextCycle') ? ['reserved'] : ['settled'];
      return Response.json({result});
    }
    assert.equal(String(url),'https://api.openai.com/v1/chat/completions');
    assert.equal(init.redirect,'error');
    requests.push(body);
    if(disconnect) throw new Error('disconnect');
    const chunk={model:body.model,service_tier:tier,choices:[{index:0,delta:{content:'OK'},finish_reason:'stop'}]};
    return new Response([chunk,{choices:[],usage}].map(c=>'data: '+JSON.stringify(c)+'\n\n').join('')+'data: [DONE]\n\n',
      {headers:{'content-type':'text/event-stream'}});
  };
  const result=await callRagModel({env,prompt,fetchImpl,outputMode:'plain_text'});
  const receipt=await withPublicGenerationInfo({shortAnswer:'OK',debug:result},profile,server,{readBudget:async()=>null});
  return {commands,requests,result,receipt:receipt.generation};
}

test('deployed final sends one official Fast request while evidence profiles stay independent',async()=>{
  assert.equal(server.PUBLIC_RULING_MODEL_PROFILE,'official-astra-63-low-fast');
  assert.equal(server.PUBLIC_OPENAI_DAILY_LIMIT_USD,'5');
  assert.equal(server.PUBLIC_OPENAI_FAST_MONTHLY_LIMIT_USD,'80');
  assert.equal(server.EVIDENCE_PLANNING_PROFILE,'gemini-3.8-flash-medium-planning-room-theoretical');
  assert.equal(server.EVIDENCE_SELECTOR,'luna');
  assert.equal(profile.available,true);
  assert.equal(profile.model,model);
  const {commands,requests,result,receipt}=await run();
  assert.deepEqual(requests,[{model,service_tier:'fast',messages:[{role:'user',content:prompt}],reasoning_effort:'low',
    max_completion_tokens:4096,prompt_cache_options:{mode:'explicit'},stream:true,stream_options:{include_usage:true}}]);
  assert.equal(commands.length,2);
  assert.equal(commands[0][2],'3');
  assert.equal(commands[0].at(-1),'80000000000');
  assert.equal(commands[1][4],commands[0][5]);
  assert.equal(result.modelUsed,model);
  assert.equal(result.estimatedCostUsd,0.03888);
  assert.equal(receipt.serviceTier,'fast');
  assert.equal(receipt.model,model);
  assert.equal(receipt.fallbackFrom,undefined);
});

test('actual Standard processing settles at Standard, including cached and reasoning tokens once',async()=>{
  const {commands,result,receipt}=await run({tier:'default'});
  assert.equal(result.estimatedCostUsd,0.01944);
  assert.equal(JSON.parse(commands[1].at(-1)).theoreticalNano,19440000);
  assert.equal(receipt.serviceTier,'default');
  assert.match(receipt.label,/Standard/);
  assert.equal(estimateOpenAIModelCost({model,serviceTier:'fast',usage:{input_tokens:300000,output_tokens:1000}}).totalCostUsd,9.72);
});

test('only a declined reservation switches to legacy and preserves its real identity',async()=>{
  const {commands,requests,result,receipt}=await run({decline:true,tier:'default'});
  assert.equal(commands.length,3);
  assert.equal(requests.length,1);
  assert.equal(requests[0].model,'gpt-6-astra');
  assert.equal(requests[0].service_tier,'default');
  assert.equal(requests[0].messages[0].content,prompt);
  assert.equal(result.generationConfig.requestModel,'gpt-6-astra');
  assert.equal(result.estimatedCostUsd,0.02435);
  assert.equal(receipt.profileId,'official-astra-low');
  assert.equal(receipt.fallbackFrom,profile.id);
  assert.doesNotMatch(receipt.label,/6\.3|Fast/);
  const failed=await run({decline:true,disconnect:true});
  assert.equal(failed.result.providerFailure.requestedModel,'gpt-6-astra');
  assert.equal(failed.requests.length,1);
});

test('ambiguous Redis and upstream failures never trigger a second dispatch',async()=>{
  const uncertain=await run({uncertain:true});
  assert.equal(uncertain.commands.length,1);
  assert.equal(uncertain.requests.length,0);
  const dropped=await run({disconnect:true});
  assert.equal(dropped.requests.length,1);
  assert.equal(dropped.commands.length,1);
  assert.ok(dropped.result.providerFailure);
});
