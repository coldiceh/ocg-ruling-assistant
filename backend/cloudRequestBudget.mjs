import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { estimateOpenAIModelCost, estimateRelayModelCost, getModelPricingConfig } from './modelPricing.mjs';
import { publicFinalBudgetEnabled, publicFinalBudgetKeys, publicFinalBudgetCommand, publicFinalPoolStatus } from './cloudFinalBudget.mjs';
import { loopAwareTimeout } from './loopAwareTimeout.mjs';
import {
  assertGenerationCapacity,
  estimateGenerationUpperBoundUsd,
  generationContractSha256,
  normalizeEvidenceGenerationUsage,
  normalizeGeminiGenerationUsage,
} from './evidenceGenerationContract.mjs';

const scope = new AsyncLocalStorage();
const decisionsSequenceScope = new AsyncLocalStorage();
const UNIT = 1_000_000_000;
const GEMINI_INPUT_USD_PER_MTOK = 0.75;
const GEMINI_CACHED_INPUT_USD_PER_MTOK = 0.075;
const GEMINI_OUTPUT_USD_PER_MTOK = 3.75;
const GEMINI_EMBEDDING_INPUT_USD_PER_MTOK = 0.20;
const GEMINI_CACHE_STORAGE_USD_PER_MTOK_HOUR = 0.50;
// Decisions bills input only; these are not the generative Luna rates.
export function decisionsCostUsd(inputTokens) {
  if (!Number.isSafeInteger(inputTokens) || inputTokens < 0) {
    throw new Error('decisions_input_tokens_invalid');
  }
  return inputTokens * 0.10 * (inputTokens > 272000 ? 2 : 1) / 1_000_000;
}

export function measureDecisionsRequest(body) {
  if (body?.model !== 'gpt-6-luna' || typeof body.input !== 'string'
      || !Array.isArray(body.questions) || !body.questions.length
      || body.questions.length > 200
      || Object.keys(body).some(key => !['model', 'input', 'questions'].includes(key))) {
    throw new Error('decisions_request_contract_invalid');
  }
  const wire = JSON.stringify(body);
  const requestBodyBytes = Buffer.byteLength(wire, 'utf8');
  // The entire text-only wire body bounds its encoded text. Reserve additional
  // framing per request and question; this is an allocation, not a token count.
  const inputTokensUpperBound = requestBodyBytes + 4096 + 256 * body.questions.length;
  return Object.freeze({
    requestSha256:createHash('sha256').update(wire, 'utf8').digest('hex'),
    requestBodyBytes, inputTokensUpperBound,
    estimatedCostUsd:decisionsCostUsd(inputTokensUpperBound),
    basis:'utf8_bytes_plus_protocol_overhead', exact:false,
  });
}

function checkedDecisionsMeasurement(body, measurement) {
  const measured = measureDecisionsRequest(body);
  if (measurement !== undefined && Object.keys(measured).some(key => measurement?.[key] !== measured[key])) {
    throw new Error('decisions_measurement_mismatch');
  }
  return measured;
}
// Mechanical invariant: every actual dispatch holds a durable reservation in
// both authorized currencies. Signals are amounts, limits, request IDs and
// provider usage; no evidence or answer meaning is inspected. A conservative
// false positive prevents a call, never replaces its answer. Existing daily
// accounting cannot enforce this cross-provider, cross-day experiment limit.
export const CLOUD_BUDGET_RESERVE = `
local old = redis.call('HGET', KEYS[1], ARGV[1])
if old then return {'existing', old} end
if ARGV[9] == 'official_daily_v1' and redis.call('HEXISTS', KEYS[1], 'theoreticalNano') == 0 then
  local migrated = 0
  local legacy = redis.call('HGETALL', KEYS[2])
  for i = 1, #legacy, 2 do
    if legacy[i] ~= 'actualNano' and legacy[i] ~= 'theoreticalNano' then
      local ok, ticket = pcall(cjson.decode, legacy[i + 1])
      if not ok then return {'migration_invalid'} end
      if ticket.provider == 'openai' and (ticket.status == 'reserved' or ticket.status == 'usage_settled')
          and type(ticket.startedAtUtc) == 'string' and ticket.startedAtUtc >= ARGV[10]
          and ticket.startedAtUtc < ARGV[11] and type(ticket.theoreticalNano) == 'number'
          and ticket.theoreticalNano >= 0 then
        migrated = migrated + ticket.theoreticalNano
        redis.call('HSET', KEYS[1], legacy[i], legacy[i + 1])
      end
    end
  end
  redis.call('HSET', KEYS[1], 'actualNano', '0', 'theoreticalNano', tostring(migrated))
end
local cny = tonumber(redis.call('HGET', KEYS[1], 'actualNano') or ARGV[6])
local usd = tonumber(redis.call('HGET', KEYS[1], 'theoreticalNano') or ARGV[7])
local nextCny = cny + tonumber(ARGV[2])
local nextUsd = usd + tonumber(ARGV[3])
local cappedCny, cappedUsd = nextCny, nextUsd
local unlimited = false
if ARGV[9] == 'public_gemini_uncapped_v1' then
  local incoming = cjson.decode(ARGV[8])
  unlimited = incoming.provider == 'gemini'
  if not unlimited then
    -- Keep every charge and unknown reservation in the ledger. Public Gemini
    -- amounts no longer consume the capped providers' preparation allowance.
    local fields = redis.call('HGETALL', KEYS[1])
    for i = 1, #fields, 2 do
      if fields[i] ~= 'actualNano' and fields[i] ~= 'theoreticalNano' then
        local prior = cjson.decode(fields[i + 1])
        if prior.provider == 'gemini' then
          cappedCny = cappedCny - prior.actualNano
          cappedUsd = cappedUsd - prior.theoreticalNano
        end
      end
    end
  end
end
if not unlimited and (cappedCny > tonumber(ARGV[4]) or cappedUsd > tonumber(ARGV[5])) then
  return {'blocked', tostring(cny), tostring(usd)}
end
-- Only public Fast final calls supply a third key. Check both caps before
-- acquiring either reservation. The cycle total includes unresolved calls.
if KEYS[3] then
  local cycle = tonumber(redis.call('HGET', KEYS[3], 'theoreticalNano') or '0')
  if not cycle or cycle < 0 then return {'cycle_invalid'} end
  local nextCycle = cycle + tonumber(ARGV[3])
  if nextCycle > tonumber(ARGV[12]) then return {'cycle_blocked'} end
  redis.call('HSET', KEYS[3], 'theoreticalNano', tostring(nextCycle))
end
redis.call('HSET', KEYS[1], 'actualNano', tostring(nextCny), 'theoreticalNano', tostring(nextUsd), ARGV[1], ARGV[8])
return {'reserved', tostring(nextCny), tostring(nextUsd)}
`;
export const CLOUD_BUDGET_SETTLE = `
local old = redis.call('HGET', KEYS[1], ARGV[1])
if not old then return {'missing'} end
local ticket = cjson.decode(old)
if ticket.status ~= 'reserved' then return {'settled', old} end
local cny = tonumber(redis.call('HGET', KEYS[1], 'actualNano')) + tonumber(ARGV[2]) - ticket.actualNano
local usd = tonumber(redis.call('HGET', KEYS[1], 'theoreticalNano')) + tonumber(ARGV[3]) - ticket.theoreticalNano
if KEYS[2] then
  if not ticket.reservationMetadata or ticket.reservationMetadata.cycleKey ~= KEYS[2] then return {'cycle_invalid'} end
  local cycle = tonumber(redis.call('HGET', KEYS[2], 'theoreticalNano'))
  if not cycle or cycle < ticket.theoreticalNano then return {'cycle_invalid'} end
  redis.call('HSET', KEYS[2], 'theoreticalNano', tostring(cycle + tonumber(ARGV[3]) - ticket.theoreticalNano))
elseif ticket.reservationMetadata and ticket.reservationMetadata.cycleKey then
  return {'cycle_missing'}
end
redis.call('HSET', KEYS[1], 'actualNano', tostring(cny), 'theoreticalNano', tostring(usd), ARGV[1], ARGV[4])
return {'settled', tostring(cny), tostring(usd)}
`;
// Settlement is committed even when the following reservation is denied. The
// prior request keeps its full durable upper bound until this atomic operation;
// no capacity is released locally or before provider usage has been observed.
export const CLOUD_BUDGET_SETTLE_AND_RESERVE = `
local old = redis.call('HGET', KEYS[1], ARGV[12])
if not old then return {'settlement_missing'} end
local prior = cjson.decode(old)
if prior.provider ~= 'openai' or prior.operation ~= 'decisions' then
  return {'settlement_invalid'}
end
if prior.status == 'reserved' then
  local settled = cjson.decode(ARGV[15])
  if settled.id ~= prior.id or settled.status ~= 'usage_settled'
      or settled.provider ~= prior.provider or settled.operation ~= prior.operation
      or settled.actualNano ~= tonumber(ARGV[13]) or settled.theoreticalNano ~= tonumber(ARGV[14])
      or settled.actualNano < 0 or settled.theoreticalNano < 0
      or settled.actualNano > prior.actualNano or settled.theoreticalNano > prior.theoreticalNano then
    return {'settlement_invalid'}
  end
  local cny = tonumber(redis.call('HGET', KEYS[1], 'actualNano')) + settled.actualNano - prior.actualNano
  local usd = tonumber(redis.call('HGET', KEYS[1], 'theoreticalNano')) + settled.theoreticalNano - prior.theoreticalNano
  redis.call('HSET', KEYS[1], 'actualNano', tostring(cny), 'theoreticalNano', tostring(usd), ARGV[12], ARGV[15])
elseif prior.status ~= 'usage_settled' then
  return {'settlement_invalid'}
end
${CLOUD_BUDGET_RESERVE}
`;
function amount(value, label, allowZero = false) {
  if(value===null || value===undefined || value==='') throw new Error(`cloud_budget_invalid_${label}`);
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || (!allowZero && number === 0)) throw new Error(`cloud_budget_invalid_${label}`);
  return number;
}
function nano(value) { return Math.ceil(value * UNIT); }
function deepSeekBusyRates(env={}) {
  return {
    cacheHitCnyPerMtok:amount(env.DEEPSEEK_CLOUD_BUSY_CACHE_HIT_CNY_PER_MTOK??0.04,'deepseek_cache_hit_rate'),
    cacheMissCnyPerMtok:amount(env.DEEPSEEK_CLOUD_BUSY_CACHE_MISS_CNY_PER_MTOK??2,'deepseek_cache_miss_rate'),
    outputCnyPerMtok:amount(env.DEEPSEEK_CLOUD_BUSY_OUTPUT_CNY_PER_MTOK??8,'deepseek_output_rate'),
  };
}
function deepSeekBusyCost(usage={},env={}) {
  const rates=deepSeekBusyRates(env);
  const prompt=Math.max(0,Number(usage.prompt_tokens??usage.input_tokens??0));
  const hit=Math.min(prompt,Math.max(0,Number(usage.prompt_cache_hit_tokens??usage.cached_input_tokens??0)));
  const explicitMiss=Number(usage.prompt_cache_miss_tokens);
  const miss=Number.isFinite(explicitMiss)?Math.min(prompt,Math.max(0,explicitMiss)):prompt-hit;
  const uncategorized=Math.max(0,prompt-hit-miss);
  const output=Math.max(0,Number(usage.completion_tokens??usage.output_tokens??0));
  return (hit*rates.cacheHitCnyPerMtok+(miss+uncategorized)*rates.cacheMissCnyPerMtok
    +output*rates.outputCnyPerMtok)/1_000_000;
}
function baiDeepSeekBusyCostUsd(usage={}) {
  // B.AI V4 Pro busy-period upper rates, checked 2026-09-14. This is a
  // token-based estimate, never a claim about the account's actual charge.
  const input=Math.max(0,Number(usage.prompt_tokens??usage.input_tokens??0));
  const cached=Math.min(input,Math.max(0,Number(usage.prompt_cache_hit_tokens
    ??usage.cached_input_tokens??usage.prompt_tokens_details?.cached_tokens??0)));
  const output=Math.max(0,Number(usage.completion_tokens??usage.output_tokens??0));
  return ((input-cached)*1.32+cached*0.044+output*3.96)/1e6;
}
function dayKeyAt(now, timezone) {
  const day = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || 'Asia/Shanghai', year:'numeric',month:'2-digit',day:'2-digit',
  }).formatToParts(now).map(part=>[part.type,part.value]));
  return `${day.year}-${day.month}-${day.day}`;
}
function timezoneOffsetMinutes(at,timezone) {
  const value=new Intl.DateTimeFormat('en-US',{timeZone:timezone||'Asia/Shanghai',timeZoneName:'longOffset'})
    .formatToParts(at).find(part=>part.type==='timeZoneName')?.value;
  const match=/^GMT(?:(?<sign>[+-])(?<hours>\d{2}):(?<minutes>\d{2}))?$/u.exec(value||'');
  if(!match) throw new Error('cloud_budget_invalid_timezone');
  if(!match.groups?.sign) return 0;
  const minutes=Number(match.groups.hours)*60+Number(match.groups.minutes);
  return match.groups.sign==='-'?-minutes:minutes;
}
function localMidnightUtc(dayKey,timezone) {
  const [year,month,day]=dayKey.split('-').map(Number);
  const localAsUtc=Date.UTC(year,month-1,day);
  let result=localAsUtc-timezoneOffsetMinutes(new Date(localAsUtc),timezone)*60_000;
  result=localAsUtc-timezoneOffsetMinutes(new Date(result),timezone)*60_000;
  return new Date(result);
}
function utcDayBounds(dayKey,timezone) {
  const start=localMidnightUtc(dayKey,timezone);
  const [year,month,day]=dayKey.split('-').map(Number);
  const nextLocal=new Date(Date.UTC(year,month-1,day+1));
  const nextKey=`${nextLocal.getUTCFullYear()}-${String(nextLocal.getUTCMonth()+1).padStart(2,'0')}-${String(nextLocal.getUTCDate()).padStart(2,'0')}`;
  return {startUtc:start.toISOString(),endUtc:localMidnightUtc(nextKey,timezone).toISOString()};
}
function redisConfig(env) {
  for (const [url, token] of [
    ['UPSTASH_BUDGET_KV_REST_API_URL','UPSTASH_BUDGET_KV_REST_API_TOKEN'],
    ['UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN'],
    ['KV_REST_API_URL','KV_REST_API_TOKEN'],
    ['REDIS_REST_API_URL','REDIS_REST_API_TOKEN'],
  ]) if (env[url] && env[token]) return {url:env[url],token:env[token]};
  throw new Error('cloud_budget_persistent_store_required');
}
// GPT-6 Luna Responses usage at the official list prices per 1M tokens:
// input $0.10, cached input $0.01, cache write $0.125, output $0.50; above
// 272,000 input tokens every input tier doubles and output costs 1.5x. b.ai
// publishes the same theoretical rates. Returns null when usage is missing.
export function gpt6LunaUsageCostUsd(usage) {
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  if (!(Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0)) return null;
  const cached = Math.min(input, Math.max(0, Number(usage?.input_tokens_details?.cached_tokens) || 0));
  const rawWritten = usage.input_tokens_details?.cache_write_tokens
    ?? usage.input_tokens_details?.cache_write_input_tokens
    ?? usage.cache_write_tokens ?? usage.cache_write_input_tokens;
  const written = Math.min(input - cached, Math.max(0, Number(rawWritten) || 0));
  const longContext = input > 272000;
  return (((input - cached - written) * 0.10 + cached * 0.01 + written * 0.125) * (longContext ? 2 : 1)
    + output * 0.50 * (longContext ? 1.5 : 1)) / 1_000_000;
}
function usagePresent(usage) {
  const input = usage?.prompt_tokens ?? usage?.input_tokens;
  const output = usage?.completion_tokens ?? usage?.output_tokens;
  return Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0
    && input + output > 0
    && (usage.total_tokens === undefined || usage.total_tokens === input + output);
}

function geminiTokenCount(value, label, { allowZero = true } = {}) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || (!allowZero && number === 0)) {
    throw new Error(`cloud_budget_invalid_${label}`);
  }
  return number;
}

function geminiGenerateCost(usage = {}) {
  const prompt = geminiTokenCount(usage.promptTokenCount ?? 0, 'gemini_prompt_tokens');
  const cached = Math.min(prompt, geminiTokenCount(
    usage.cachedContentTokenCount ?? 0,
    'gemini_cached_tokens',
  ));
  const candidates = geminiTokenCount(usage.candidatesTokenCount ?? 0, 'gemini_candidate_tokens');
  const thoughts = geminiTokenCount(usage.thoughtsTokenCount ?? 0, 'gemini_thought_tokens');
  const total = geminiTokenCount(
    usage.totalTokenCount ?? prompt + candidates + thoughts,
    'gemini_total_tokens',
  );
  const unclassifiedOutput = Math.max(0, total - prompt - candidates - thoughts);
  return ((prompt - cached) * GEMINI_INPUT_USD_PER_MTOK
    + cached * GEMINI_CACHED_INPUT_USD_PER_MTOK
    + (candidates + thoughts + unclassifiedOutput) * GEMINI_OUTPUT_USD_PER_MTOK) / 1_000_000;
}

function geminiCacheProvisionCost(tokenCount, ttlSeconds) {
  const tokens = geminiTokenCount(tokenCount, 'gemini_cache_tokens', { allowZero: false });
  const ttl = geminiTokenCount(ttlSeconds, 'gemini_cache_ttl_seconds', { allowZero: false });
  return tokens * (GEMINI_INPUT_USD_PER_MTOK
    + GEMINI_CACHE_STORAGE_USD_PER_MTOK_HOUR * ttl / 3600) / 1_000_000;
}

function cloudBudgetScope(env, now) {
  const namespace = String(env.CLOUD_BUDGET_RUN_ID || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/u.test(namespace)) throw new Error('cloud_budget_run_id_required');
  // Production may reuse its daily allowance. Experiment scopes stay cumulative.
  // The observable invariant is the Redis key's configured calendar day; no
  // request content is interpreted and existing run balances are not reset.
  const period = String(env.CLOUD_BUDGET_PERIOD || 'run');
  if (!['run','daily'].includes(period)) throw new Error('cloud_budget_invalid_period');
  const dayKey = period === 'daily' ? dayKeyAt(now, env.API_BUDGET_TIMEZONE) : null;
  const key = `ruling-cloud-budget:v1:${namespace}${dayKey ? `:${dayKey}` : ''}`;
  return {namespace, period, dayKey, key};
}

async function sendRedisCommand({env,fetchImpl}, args) {
  const redis=redisConfig(env);
  const response=await fetchImpl(redis.url,{
    method:'POST',headers:{authorization:`Bearer ${redis.token}`,'content-type':'application/json'},
    body:JSON.stringify(args),signal:loopAwareTimeout(5000),
  });
  if(!response.ok) throw new Error(`cloud_budget_store_http_${response.status}`);
  const payload=await response.json();
  if(payload.error || !Array.isArray(payload.result)) throw new Error('cloud_budget_store_invalid_response');
  return payload.result;
}

function parseHashResult(result) {
  if(!Array.isArray(result) || result.length%2!==0) throw new Error('cloud_budget_store_invalid_response');
  const fields=new Map();
  for(let index=0;index<result.length;index+=2) fields.set(String(result[index]),String(result[index+1]));
  return fields;
}

function officialDailyConfig(env,now) {
  const dailyBudgetAmount=amount(env.PUBLIC_OPENAI_DAILY_LIMIT_USD??5,'official_daily_limit');
  const namespace=String(env.PUBLIC_OPENAI_BUDGET_RUN_ID||'');
  if(!/^[a-zA-Z0-9_-]{1,100}$/u.test(namespace)) throw new Error('cloud_budget_run_id_required');
  const dayKey=dayKeyAt(now,env.API_BUDGET_TIMEZONE);
  return {dailyBudgetAmount,dayKey,legacyKey:`ruling-cloud-budget:v1:${namespace}`,
    dailyKey:`ruling-cloud-budget:v1:${namespace}:${dayKey}`};
}

// A site list-price budget, not the organization's remaining credit balance.
// The configured UTC day must exist in every month. Date.UTC handles January.
function officialFastCycle(env, now) {
  const anchor = /^(0[1-9]|1[0-9]|2[0-8])T([01][0-9]|2[0-3]):([0-5][0-9]):([0-5][0-9])Z$/u
    .exec(env.PUBLIC_OPENAI_FAST_CYCLE_UTC || '');
  if (!anchor) throw new Error('official_fast_cycle_invalid');
  const at = new Date(now);
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), ...anchor.slice(1).map(Number)));
  if (start > at) start.setUTCMonth(start.getUTCMonth() - 1);
  const limit = amount(env.PUBLIC_OPENAI_FAST_MONTHLY_LIMIT_USD, 'fast_monthly_limit', true);
  const key = `${officialDailyConfig(env, at).legacyKey}:fast-cycle:${start.toISOString()}`;
  return {key, limit, startUtc:start.toISOString()};
}

export async function getOfficialFastBudgetStatus({env, now=new Date(), fetchImpl=globalThis.fetch}) {
  const {key,limit,startUtc} = officialFastCycle(env, now);
  const fields = parseHashResult(await sendRedisCommand({env,fetchImpl}, ['HGETALL',key]));
  const nanoUsd = Number(fields.get('theoreticalNano') ?? 0);
  if (!Number.isSafeInteger(nanoUsd) || nanoUsd < 0) throw new Error('official_fast_cycle_invalid');
  return {startUtc, limitUsd:limit, accountedUsd:nanoUsd/UNIT,
    remainingUsd:Math.max(0,nano(limit)-nanoUsd)/UNIT, costBasis:'official_theoretical'};
}

function ticketsForDay(fields,{dayKey,timezone}) {
  const tickets=[];
  for(const [id,value] of fields) {
    if(['actualNano','theoreticalNano'].includes(id)) continue;
    let ticket;
    try { ticket=JSON.parse(value); } catch { throw new Error('cloud_budget_ticket_invalid'); }
    if(ticket.provider!=='openai') continue;
    if(!['reserved','usage_settled'].includes(ticket.status)
        || !Number.isSafeInteger(ticket.theoreticalNano) || ticket.theoreticalNano<0
        || typeof ticket.startedAtUtc!=='string') throw new Error('cloud_budget_ticket_invalid');
    const started=new Date(ticket.startedAtUtc);
    if(Number.isNaN(started.valueOf())) throw new Error('cloud_budget_ticket_invalid');
    if(dayKeyAt(started,timezone)===dayKey) tickets.push([id,value,ticket]);
  }
  return tickets;
}

function officialStatusFromFields(fields,config) {
  let spentNano=0,reservedNano=0;
  for(const [id,value] of fields) {
    if(['actualNano','theoreticalNano'].includes(id)) continue;
    let ticket;
    try { ticket=JSON.parse(value); } catch { throw new Error('cloud_budget_ticket_invalid'); }
    if(ticket.provider!=='openai') continue;
    if(!['reserved','usage_settled'].includes(ticket.status)
        || !Number.isSafeInteger(ticket.theoreticalNano) || ticket.theoreticalNano<0) {
      throw new Error('cloud_budget_ticket_invalid');
    }
    if(ticket.status==='reserved') reservedNano+=ticket.theoreticalNano;
    else spentNano+=ticket.theoreticalNano;
  }
  const spentAmount=spentNano/UNIT;
  const reservedAmount=reservedNano/UNIT;
  const remainingAmount=Math.max(0,config.dailyBudgetAmount-spentAmount-reservedAmount);
  return {currency:'USD',dailyBudgetAmount:config.dailyBudgetAmount,remainingAmount,spentAmount,
    dayKey:config.dayKey,reservedAmount,blocked:remainingAmount<=0};
}

export async function getOfficialOpenAIBudgetStatus({env={},fetchImpl=globalThis.fetch,now=new Date()}={}) {
  let config;
  try { config=officialDailyConfig(env,now); }
  catch {
    const dailyBudgetAmount=Number(env.PUBLIC_OPENAI_DAILY_LIMIT_USD??5);
    return {currency:'USD',dailyBudgetAmount:Number.isFinite(dailyBudgetAmount)?dailyBudgetAmount:5,
      remainingAmount:null,spentAmount:null,dayKey:dayKeyAt(now,env.API_BUDGET_TIMEZONE),
      reservedAmount:null,blocked:true};
  }
  if(typeof fetchImpl!=='function') return {currency:'USD',dailyBudgetAmount:config.dailyBudgetAmount,
    remainingAmount:null,spentAmount:null,dayKey:config.dayKey,reservedAmount:null,blocked:true};
  try {
    const daily=parseHashResult(await sendRedisCommand({env,fetchImpl},['HGETALL',config.dailyKey]));
    if(daily.size>0) return officialStatusFromFields(daily,config);
    const legacy=parseHashResult(await sendRedisCommand({env,fetchImpl},['HGETALL',config.legacyKey]));
    const todaysTickets=ticketsForDay(legacy,{dayKey:config.dayKey,timezone:env.API_BUDGET_TIMEZONE});
    return officialStatusFromFields(new Map(todaysTickets.map(([id,value])=>[id,value])),config);
  } catch {
    return {currency:'USD',dailyBudgetAmount:config.dailyBudgetAmount,remainingAmount:null,
      spentAmount:null,dayKey:config.dayKey,reservedAmount:null,blocked:true};
  }
}

// Read the same durable tickets used by the production dispatcher. Only stored
// provider IDs, statuses and currency amounts are used; no answer text is read.
export async function getCloudEvidenceBudgetStatus({env, fetchImpl = globalThis.fetch, now = new Date()} = {}) {
  const {key} = cloudBudgetScope(env, now);
  const redis = redisConfig(env);
  const [response, finalResult] = await Promise.all([fetchImpl(redis.url, {
    method:'POST', headers:{authorization:`Bearer ${redis.token}`,'content-type':'application/json'},
    body:JSON.stringify(['HGETALL', key]), signal:loopAwareTimeout(5000),
  }), publicFinalBudgetEnabled(env)
    ? sendRedisCommand({env, fetchImpl}, publicFinalBudgetCommand(key, 'status'))
    : null]);
  if (!response.ok) throw new Error(`cloud_budget_store_http_${response.status}`);
  const payload = await response.json();
  if (payload.error || !Array.isArray(payload.result) || payload.result.length % 2 !== 0) {
    throw new Error('cloud_budget_store_invalid_response');
  }
  let spentNano = 0;
  let reservedNano = 0;
  let relaySpentNano = 0;
  let relayReservedNano = 0;
  let baiSpentNano = 0;
  let baiReservedNano = 0;
  let geminiSpentNano = 0;
  let geminiReservedNano = 0;
  const fields=parseHashResult(payload.result);
  for (let index = 0; index < payload.result.length; index += 2) {
    if (['actualNano','theoreticalNano'].includes(payload.result[index])) continue;
    const ticket = JSON.parse(payload.result[index + 1]);
    if (!['reserved','usage_settled'].includes(ticket.status)) throw new Error('cloud_budget_ticket_invalid');
    if (['siliconflow','deepseek'].includes(ticket.provider)) {
      if (!Number.isSafeInteger(ticket.actualNano) || ticket.actualNano < 0) throw new Error('cloud_budget_ticket_invalid');
      spentNano += ticket.actualNano;
      if (ticket.status === 'reserved') reservedNano += ticket.actualNano;
    }
    if (ticket.provider === 'relay') {
      if (!Number.isSafeInteger(ticket.theoreticalNano) || ticket.theoreticalNano < 0) throw new Error('cloud_budget_ticket_invalid');
      if (ticket.status === 'reserved') relayReservedNano += ticket.theoreticalNano;
      else relaySpentNano += ticket.theoreticalNano;
    }
    if (ticket.provider === 'bai') {
      if (!Number.isSafeInteger(ticket.theoreticalNano) || ticket.theoreticalNano < 0) throw new Error('cloud_budget_ticket_invalid');
      if (ticket.status === 'reserved') baiReservedNano += ticket.theoreticalNano;
      else baiSpentNano += ticket.theoreticalNano;
    }
    if (ticket.provider === 'gemini') {
      if (!Number.isSafeInteger(ticket.theoreticalNano) || ticket.theoreticalNano < 0) throw new Error('cloud_budget_ticket_invalid');
      if (ticket.status === 'reserved') geminiReservedNano += ticket.theoreticalNano;
      else geminiSpentNano += ticket.theoreticalNano;
    }
  }
  const actualLimit=amount(env.CLOUD_BUDGET_ACTUAL_LIMIT_CNY,'actual_limit');
  const theoreticalLimit=amount(env.CLOUD_BUDGET_THEORETICAL_LIMIT_USD,'theoretical_limit');
  const accountedActualNano=Number(fields.get('actualNano')??nano(amount(env.CLOUD_BUDGET_INITIAL_ACTUAL_CNY||0,'initial_actual',true)));
  const accountedTheoreticalNano=Number(fields.get('theoreticalNano')??nano(amount(env.CLOUD_BUDGET_INITIAL_THEORETICAL_USD||0,'initial_theoretical',true)));
  if(!Number.isSafeInteger(accountedActualNano)||accountedActualNano<0
      ||!Number.isSafeInteger(accountedTheoreticalNano)||accountedTheoreticalNano<0) throw new Error('cloud_budget_total_invalid');
  const finalPools = finalResult
    ? publicFinalPoolStatus(JSON.parse(finalResult[0]), theoreticalLimit)
    : null;
  return {spentTodayCny:spentNano / UNIT, reservedTodayCny:reservedNano / UNIT,
    dailyBudgetCny:actualLimit,relayPool:{spentUsd:relaySpentNano/UNIT,reservedUsd:relayReservedNano/UNIT,
      theoreticalLimitUsd:theoreticalLimit,accountedUsd:accountedTheoreticalNano/UNIT,
      actualRemainingCny:Math.max(0,actualLimit-accountedActualNano/UNIT)},
    baiPool:{spentUsd:baiSpentNano/UNIT,reservedUsd:baiReservedNano/UNIT,
      theoreticalLimitUsd:theoreticalLimit,accountedUsd:accountedTheoreticalNano/UNIT,
      costBasis:'official_theoretical',actualCostKnown:false,
      actualRemainingCny:Math.max(0,actualLimit-accountedActualNano/UNIT)},
    geminiPool:{spentUsd:geminiSpentNano/UNIT,reservedUsd:geminiReservedNano/UNIT,
      theoreticalLimitUsd:theoreticalLimit,accountedUsd:accountedTheoreticalNano/UNIT,
      costBasis:'google_list_theoretical',actualCostKnown:false,
      actualRemainingCny:Math.max(0,actualLimit-accountedActualNano/UNIT)},
    ...(finalPools || {}),
    // Preserve the original aggregate, including unattributed initial amounts.
    legacyCloudAccountedUsd:accountedTheoreticalNano/UNIT};
}

export async function manageCloudFinalBudget({env, fetchImpl = globalThis.fetch, now = new Date(), action} = {}) {
  if (!['cap', 'reset'].includes(action)) throw new TypeError('cloud_budget_action_invalid');
  const {key} = cloudBudgetScope(env, now);
  await sendRedisCommand({env, fetchImpl}, publicFinalBudgetCommand(key, action));
}

export function createCloudRequestBudget({env, fetchImpl = globalThis.fetch, command, now = new Date(),officialDailyMigration,
  deferDecisionsSettlements = false} = {}) {
  const {namespace, period, dayKey, key} = cloudBudgetScope(env, now);
  const separatePublicFinal = publicFinalBudgetEnabled(env);
  const finalKeys = publicFinalBudgetKeys(key);
  const limits = {
    actualCny:amount(env.CLOUD_BUDGET_ACTUAL_LIMIT_CNY,'actual_limit',true),
    theoreticalUsd:amount(env.CLOUD_BUDGET_THEORETICAL_LIMIT_USD,'theoretical_limit'),
  };
  const initial = {
    actualCny:amount(env.CLOUD_BUDGET_INITIAL_ACTUAL_CNY || 0,'initial_actual',true),
    theoreticalUsd:amount(env.CLOUD_BUDGET_INITIAL_THEORETICAL_USD || 0,'initial_theoretical',true),
  };
  // Reserve against the undiscounted vendor rate; settle against the latest
  // observed token group. The user confirmed one CNY buys one site dollar.
  const relayMultiplierValue = env.RELAY_PRICING_MULTIPLIER;
  const siteDollarCnyValue = env.RELAY_SITE_DOLLAR_CNY;
  const records=[];
  let pendingDecisionsSettlement = null;
  let decisionsBusy = false;
  const redis = command ? null : redisConfig(env);
  const send = command || (async (args, {signal} = {}) => {
    const timeout = loopAwareTimeout(5000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    requestSignal.throwIfAborted();
    const response = await fetchImpl(redis.url, {
      method:'POST',headers:{authorization:`Bearer ${redis.token}`,'content-type':'application/json'},
      body:JSON.stringify(args), signal:requestSignal,
    });
    if (!response.ok) throw new Error(`cloud_budget_store_http_${response.status}`);
    const payload = await response.json();
    if (payload.error || !Array.isArray(payload.result)) throw new Error('cloud_budget_store_invalid_response');
    return payload.result;
  });
  async function reserve({provider,model,operation,actualCny,theoreticalUsd,pricingBasis,
    reservationMetadata,stage='evidence_preparation',signal,fastCycle}) {
    amount(actualCny,'reservation_actual',true);
    amount(theoreticalUsd,'reservation_theoretical',true);
    const ticket={id:randomUUID(),provider,model,operation,stage,status:'reserved',startedAtUtc:new Date().toISOString(),
      ...(pricingBasis?{pricingBasis}:{}),
      ...(reservationMetadata?{reservationMetadata}:{}),
      actualNano:nano(actualCny),theoreticalNano:nano(theoreticalUsd),started:performance.now()};
    const migrationArgs=officialDailyMigration?['official_daily_v1',officialDailyMigration.startUtc,officialDailyMigration.endUtc]
      :separatePublicFinal?['public_gemini_uncapped_v1']:[];
    const splitFinal = separatePublicFinal && stage === 'final_ruling' && ['relay','bai'].includes(provider);
    const pending = provider === 'openai' && operation === 'decisions' ? pendingDecisionsSettlement : null;
    const reserveArgs = [ticket.id,String(ticket.actualNano),String(ticket.theoreticalNano),
      String(nano(limits.actualCny)),String(nano(limits.theoreticalUsd)),String(nano(initial.actualCny)),String(nano(initial.theoreticalUsd)),JSON.stringify(ticket),...migrationArgs];
    if (pending) {
      // Keep the reserve argument positions fixed, including optional migration.
      while (reserveArgs.length < 11) reserveArgs.push('');
      reserveArgs.push(pending.ticket.id, String(pending.settled.actualNano), String(pending.settled.theoreticalNano), JSON.stringify(pending.settled));
    }
    const keys = [key];
    if (officialDailyMigration) keys.push(officialDailyMigration.legacyKey);
    if (fastCycle) {
      if (!officialDailyMigration || pending || splitFinal) throw new Error('official_fast_invalid_scope');
      keys.push(fastCycle.key);
      reserveArgs.push(String(nano(fastCycle.limit)));
    }
    const result=await send(splitFinal
      ? publicFinalBudgetCommand(key, 'reserve', [provider, JSON.stringify(ticket), String(nano(limits.theoreticalUsd))])
      : ['EVAL',pending ? CLOUD_BUDGET_SETTLE_AND_RESERVE : CLOUD_BUDGET_RESERVE,String(keys.length),...keys,...reserveArgs], {signal});
    if (pending && ['reserved','blocked','existing'].includes(result[0])) {
      Object.assign(pending.ticket, pending.settled);
      delete pending.ticket.settlementPending;
      pendingDecisionsSettlement = null;
    }
    if (fastCycle && ['blocked','cycle_blocked'].includes(result[0])) {
      // Only a definite refusal before invoke() authorizes switching models.
      throw Object.assign(new Error('official_fast_reservation_declined'), {code:'official_fast_reservation_declined'});
    }
    if(result[0]!=='reserved') throw new Error(result[0]==='blocked'?'cloud_budget_total_exceeded':'cloud_budget_reservation_uncertain');
    records.push(ticket);
    return ticket;
  }
  function prepareSettlement(ticket,{actualCny,actualUpperCny=actualCny,theoreticalUsd,usage,returnedModel,
    billableUsage,usageNormalization,billableCost}) {
    // Provider usage is observed before persistence; keep it if Redis fails.
    Object.assign(ticket,{usage,returnedModel:returnedModel||null,
      ...(billableUsage?{billableUsage}:{}),
      ...(usageNormalization?{usageNormalization}:{}),
      ...(billableCost?{billableCost}:{}),
      providerResponseReceivedAtUtc:new Date().toISOString()});
    amount(actualCny,'settled_actual',true);
    amount(actualUpperCny,'settled_actual_upper',true);
    amount(theoreticalUsd,'settled_theoretical',true);
    const settled={...ticket,status:'usage_settled',estimatedActualCny:Math.round(actualCny*UNIT)/UNIT,actualNano:nano(actualUpperCny),theoreticalNano:nano(theoreticalUsd),usage,
      returnedModel:returnedModel||null,elapsedMs:performance.now()-ticket.started,completedAtUtc:new Date().toISOString()};
    delete settled.settlementPending;
    return settled;
  }
  async function persistSettlement(ticket, settled) {
    const settlementKey = separatePublicFinal && ticket.stage === 'final_ruling' && ['relay','bai'].includes(ticket.provider)
      ? finalKeys[ticket.provider === 'relay' ? 1 : 2] : key;
    const cycleKey = ticket.reservationMetadata?.cycleKey;
    const keys = cycleKey ? [settlementKey, cycleKey] : [settlementKey];
    const result=await send(['EVAL',CLOUD_BUDGET_SETTLE,String(keys.length),...keys,ticket.id,String(settled.actualNano),String(settled.theoreticalNano),JSON.stringify(settled)]);
    if(result[0]!=='settled') throw new Error('cloud_budget_settlement_uncertain');
    Object.assign(ticket,settled);
    delete ticket.settlementPending;
  }
  async function settle(ticket, usage) {
    await persistSettlement(ticket, prepareSettlement(ticket, usage));
  }
  async function flushDecisionsSettlements() {
    const pending = pendingDecisionsSettlement;
    if (!pending) return;
    try {
      // Do not inherit a cancelled provider signal: this is accounting for an
      // already observed response, bounded by the ledger's own five-second timeout.
      await persistSettlement(pending.ticket, pending.settled);
      pendingDecisionsSettlement = null;
    } catch {
      pending.ticket.uncertainty = 'provider_response_received_settlement_uncertain_reservation_retained';
    }
  }
  async function relay({body,invoke,stage='final_ruling'}) {
    const relayMultiplier = amount(relayMultiplierValue,'relay_multiplier');
    const siteDollarCny = amount(siteDollarCnyValue,'site_dollar_cny');
    const model=body.model;
    const output=body.max_completion_tokens;
    if(!Number.isSafeInteger(output)||output<=0) throw new Error('cloud_budget_explicit_output_limit_required');
    // Whole wire body bytes conservatively include prompt and chat framing.
    const input=Buffer.byteLength(JSON.stringify(body),'utf8');
    const reserveUsage={input_tokens:input,output_tokens:output};
    const officialRates=getModelPricingConfig().models[model];
    if(!officialRates) throw new Error('cloud_budget_model_price_missing');
    const theoreticalUsd=estimateOpenAIModelCost({model,usage:reserveUsage,inputBillingBasis:'all_uncached'}).totalCostUsd
      + input*Math.max(0,officialRates.cacheWriteUsdPerMillion-officialRates.inputUsdPerMillion)/1e6;
    const actualCny=estimateRelayModelCost({model,usage:reserveUsage,pricingMultiplier:1,usdToCnyRate:siteDollarCny,inputBillingBasis:'all_uncached'}).totalCostCny;
    const ticket=await reserve({provider:'relay',model,operation:'chat_completions',stage,actualCny,theoreticalUsd});
    let result;
    try { result=await invoke(); }
    catch(error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    if(usagePresent(result.usage)) {
      try { await settle(ticket,{
        usage:result.usage,returnedModel:result.model,
        actualCny:estimateRelayModelCost({model,usage:result.usage,pricingMultiplier:relayMultiplier,usdToCnyRate:siteDollarCny}).totalCostCny,
        actualUpperCny:estimateRelayModelCost({model,usage:result.usage,pricingMultiplier:1,usdToCnyRate:siteDollarCny,inputBillingBasis:'all_uncached'}).totalCostCny,
        theoreticalUsd:estimateOpenAIModelCost({model,usage:result.usage}).totalCostUsd,
      }); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  async function deepseek({body,invoke,channel='official'}) {
    const model=String(body?.model||'').trim();
    const output=body?.max_tokens;
    if(!model) throw new Error('cloud_budget_model_required');
    if(!Number.isSafeInteger(output)||output<=0) throw new Error('cloud_budget_explicit_output_limit_required');
    if(!['official','bai'].includes(channel)) throw new Error('cloud_budget_deepseek_channel_invalid');
    const bai=channel==='bai';
    if(bai && model!=='deepseek-v4-pro') throw new Error('cloud_budget_model_price_missing');
    const input=Buffer.byteLength(JSON.stringify(body),'utf8');
    const reserveUsage={prompt_tokens:input,prompt_cache_miss_tokens:input,completion_tokens:output};
    const ticket=await reserve({provider:bai?'bai':'deepseek',model,operation:'chat_completions',
      actualCny:bai?0:deepSeekBusyCost(reserveUsage,env),
      theoreticalUsd:bai?baiDeepSeekBusyCostUsd(reserveUsage):0,
      pricingBasis:bai?'bai_deepseek_busy_list_upper_usd':'busy_rate_estimate'});
    let result;
    try { result=await invoke(); }
    catch(error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    if(usagePresent(result.usage)) {
      try { await settle(ticket,{usage:result.usage,returnedModel:result.model,
        actualCny:bai?0:deepSeekBusyCost(result.usage,env),
        actualUpperCny:bai?0:deepSeekBusyCost(result.usage,env),
        theoreticalUsd:bai?baiDeepSeekBusyCostUsd(result.usage):0}); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  async function openai({body,invoke,provider='openai',signal}) {
    const model=body.model;
    const fast = provider === 'openai' && model === 'gpt-6.3-astra';
    if (fast && body.service_tier !== 'fast') throw new Error('official_fast_tier_required');
    const fastCycle = fast ? officialFastCycle(env, now) : null;
    const output=body.max_completion_tokens;
    if(!Number.isSafeInteger(output)||output<=0) throw new Error('cloud_budget_explicit_output_limit_required');
    const input=Buffer.byteLength(JSON.stringify(body),'utf8');
    const reserveUsage={input_tokens:input,output_tokens:output};
    const officialRates=getModelPricingConfig().models[model];
    if(!officialRates) throw new Error('cloud_budget_model_price_missing');
    // Reserve the most expensive possible input tier because cache-write usage
    // is known only after the provider response.
    const theoreticalUsd=estimateOpenAIModelCost({
      model,usage:{...reserveUsage,cache_write_tokens:input},serviceTier:fast?'fast':'default',
    }).totalCostUsd;
    const ticket=await reserve({
      provider,model,operation:'chat_completions',stage:'final_ruling',actualCny:0,theoreticalUsd,signal,fastCycle,
      ...(fastCycle ? {reservationMetadata:{cycleKey:fastCycle.key,serviceTier:'fast'}} : {}),
      ...(provider==='bai'?{pricingBasis:'official_theoretical'}:{}),
    });
    let result;
    try { result=await invoke(); }
    catch(error) {
      ticket.uncertainty='request_or_settlement_failed_reservation_retained';
      throw error;
    }
    if (fast) ticket.serviceTier = result.service_tier === 'default' ? 'default' : 'fast';
    if(usagePresent(result.usage)) {
      try { await settle(ticket,{
        usage:result.usage,returnedModel:result.model,actualCny:0,actualUpperCny:0,
        theoreticalUsd:estimateOpenAIModelCost({model,usage:result.usage,serviceTier:ticket.serviceTier}).totalCostUsd,
      }); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  async function decisions({body, invoke, measurement, signal}) {
    if (deferDecisionsSettlements && decisionsBusy) throw new Error('cloud_budget_decisions_sequence_concurrent');
    decisionsBusy = true;
    try { return await executeDecisions({body, invoke, measurement, signal}); }
    finally { decisionsBusy = false; }
  }
  async function executeDecisions({body, invoke, measurement, signal}) {
    if (typeof invoke !== 'function') throw new Error('cloud_budget_decisions_invoke_required');
    signal?.throwIfAborted();
    const measured = checkedDecisionsMeasurement(body, measurement);
    const ticket = await reserve({provider:'openai', model:body.model, operation:'decisions',
      stage:'evidence_preparation', actualCny:0, theoreticalUsd:measured.estimatedCostUsd,
      pricingBasis:'openai_decisions_input_only_context_tiered_20261008', signal,
      reservationMetadata:measured});
    let result;
    try {
      signal?.throwIfAborted();
      result = await invoke();
    } catch (error) {
      // The durable ticket remains reserved even when dispatch or receipt is
      // uncertain. Never release it based only on a transport error or abort.
      ticket.uncertainty = 'request_or_settlement_failed_reservation_retained';
      throw error;
    }
    const inputTokens = result?.usage?.input_tokens;
    if (Number.isSafeInteger(inputTokens) && inputTokens >= 0) {
      const usageCostUsd = decisionsCostUsd(inputTokens);
      try {
        const settled = prepareSettlement(ticket, {usage:result.usage, returnedModel:result.model || body.model,
          actualCny:0, actualUpperCny:0, theoreticalUsd:usageCostUsd});
        if (deferDecisionsSettlements && settled.theoreticalNano <= ticket.theoreticalNano) {
          pendingDecisionsSettlement = {ticket, settled};
          ticket.settlementPending = true;
        } else await persistSettlement(ticket, settled);
      } catch (error) {
        ticket.uncertainty = 'provider_response_received_settlement_uncertain_reservation_retained';
        // An anomalous charge above the allocation cannot safely be deferred
        // or treated as conservatively accounted after a failed ledger write.
        if (nano(usageCostUsd) > ticket.theoreticalNano) throw error;
      }
    } else ticket.uncertainty = 'provider_usage_missing_reservation_retained';
    return result;
  }
  async function baiGeneration({body, invoke, operation, model, measurement, generationContract, signal}) {
    if (operation !== 'generate_content' || generationContract?.providerId !== 'bai') {
      throw new Error('cloud_budget_bai_generation_contract_required');
    }
    if (model !== generationContract.modelId) throw new Error('cloud_budget_bai_generation_model_mismatch');
    assertGenerationCapacity({body, contract:generationContract, measurement});
    const upper = estimateGenerationUpperBoundUsd({measurement, contract:generationContract});
    const ticket = await reserve({provider:'bai', model, operation, stage:'evidence_preparation', signal,
      actualCny:0, theoreticalUsd:upper.amountUsd,
      pricingBasis:`${upper.basis}:${generationContract.priceVersion}`,
      reservationMetadata:{
        generationContractSha256:generationContractSha256(generationContract),
        requestSha256:measurement.requestSha256,
        requestBodyBytes:measurement.requestBodyBytes,
        inputTokensUpperBound:measurement.inputTokensUpperBound,
        contextInputTokensUpperBound:measurement.contextInputTokensUpperBound,
        countingContractVersion:measurement.countingContractVersion,
        contextCountingContractVersion:measurement.contextCountingContractVersion,
        measurementBasis:measurement.basis,
        measurementExact:measurement.exact,
        maxBillableOutputTokens:generationContract.maxBillableOutputTokens,
      }});
    let result;
    try { result=await invoke(); }
    catch(error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    if (result?.model && result.model !== generationContract.modelId) {
      ticket.uncertainty='provider_model_binding_mismatch_reservation_retained';
      throw new Error('cloud_budget_bai_returned_model_mismatch');
    }
    try {
      const normalized=normalizeEvidenceGenerationUsage(result?.usage, generationContract);
      if (normalized.billableCost.status !== 'known') throw new Error('cloud_budget_bai_usage_missing');
      Object.assign(ticket,{usage:result.usage,rawUsage:normalized.rawUsage,
        billableUsage:normalized.billableUsage,usageNormalization:normalized.usageNormalization,
        billableCost:normalized.billableCost,returnedModel:result?.model||model,
        providerResponseReceivedAtUtc:new Date().toISOString()});
      await settle(ticket,{usage:result.usage,returnedModel:result?.model||model,
        actualCny:0,actualUpperCny:0,theoreticalUsd:normalized.billableCost.amountUsd,
        billableUsage:normalized.billableUsage,usageNormalization:normalized.usageNormalization,
        billableCost:normalized.billableCost});
    } catch {
      ticket.uncertainty='provider_usage_missing_or_settlement_uncertain_reservation_retained';
    }
    return result;
  }
  async function baiCard({body, invoke, signal}) {
    if (body?.model !== 'gpt-6-luna') throw new Error('cloud_budget_model_price_missing');
    if (!Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens < 1) {
      throw new Error('cloud_budget_explicit_output_limit_required');
    }
    // Whole-wire bytes are a theoretical input allocation. Above 272,000
    // input tokens B.AI doubles all input tiers and multiplies output by 1.5.
    const inputBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
    const longInputReservation = inputBytes > 272000;
    const theoreticalUsd = (inputBytes * 0.125 * (longInputReservation ? 2 : 1)
      + body.max_output_tokens * 0.50 * (longInputReservation ? 1.5 : 1)) / 1_000_000;
    const ticket = await reserve({provider:'bai',model:body.model,operation:'responses',stage:'evidence_preparation',
      actualCny:0,theoreticalUsd,pricingBasis:'bai_gpt6_luna_context_tiered_theoretical_20260923',signal,
      reservationMetadata:{requestBodyBytes:inputBytes,maxBillableOutputTokens:body.max_output_tokens}});
    let result;
    try { result = await invoke(); }
    catch (error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    if (result?.model !== body.model) {
      ticket.uncertainty='provider_model_binding_mismatch_reservation_retained';
      throw new Error('cloud_budget_bai_card_returned_model_mismatch');
    }
    const usd = gpt6LunaUsageCostUsd(result?.usage);
    if (usd !== null) {
      try { await settle(ticket,{usage:result.usage,returnedModel:result.model,actualCny:0,actualUpperCny:0,theoreticalUsd:usd}); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  // The same GPT-6 Luna card request served by the official OpenAI API. It is
  // accounted in the official daily ledger (shared with Decisions) at the
  // official list prices, which are the prices baiCard already uses. OpenAI
  // may report a dated snapshot of the requested model; the transport records
  // the returned model, so this ledger does not reject it.
  async function officialLunaCard({body, invoke, signal}) {
    if (body?.model !== 'gpt-6-luna') throw new Error('cloud_budget_model_price_missing');
    if (!Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens < 1) {
      throw new Error('cloud_budget_explicit_output_limit_required');
    }
    const inputBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
    const longInputReservation = inputBytes > 272000;
    const theoreticalUsd = (inputBytes * 0.125 * (longInputReservation ? 2 : 1)
      + body.max_output_tokens * 0.50 * (longInputReservation ? 1.5 : 1)) / 1_000_000;
    const ticket = await reserve({provider:'openai',model:body.model,operation:'responses',stage:'evidence_preparation',
      actualCny:0,theoreticalUsd,pricingBasis:'openai_gpt6_luna_context_tiered_20261014',signal,
      reservationMetadata:{requestBodyBytes:inputBytes,maxBillableOutputTokens:body.max_output_tokens}});
    let result;
    try { result = await invoke(); }
    catch (error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    const usd = gpt6LunaUsageCostUsd(result?.usage);
    if (usd !== null) {
      try { await settle(ticket,{usage:result.usage,returnedModel:result?.model || body.model,actualCny:0,actualUpperCny:0,theoreticalUsd:usd}); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  // A b.ai GPT-6 Luna evidence generation request served by the official
  // OpenAI API (RAG_EVIDENCE_LUNA_CHANNEL=official). It is accounted in the
  // official daily ledger. The reservation keeps the generation contract's
  // conservative upper bound; settlement uses the official list prices of the
  // usage OpenAI reports. OpenAI may report a dated snapshot of the model.
  async function officialLunaGeneration({body, invoke, operation, model, measurement, generationContract, signal}) {
    if (operation !== 'generate_content' || generationContract?.providerId !== 'bai'
        || generationContract?.modelId !== 'gpt-6-luna') {
      throw new Error('cloud_budget_official_luna_generation_contract_required');
    }
    if (model !== generationContract.modelId || body?.model !== model) {
      throw new Error('cloud_budget_official_luna_generation_model_mismatch');
    }
    assertGenerationCapacity({body, contract:generationContract, measurement});
    const upper = estimateGenerationUpperBoundUsd({measurement, contract:generationContract});
    const ticket = await reserve({provider:'openai', model, operation, stage:'evidence_preparation', signal,
      actualCny:0, theoreticalUsd:upper.amountUsd,
      pricingBasis:`${upper.basis}:${generationContract.priceVersion}:official_channel_settles_openai_gpt6_luna_20261027`,
      reservationMetadata:{
        generationContractSha256:generationContractSha256(generationContract),
        requestSha256:measurement.requestSha256,
        requestBodyBytes:measurement.requestBodyBytes,
        inputTokensUpperBound:measurement.inputTokensUpperBound,
        maxBillableOutputTokens:generationContract.maxBillableOutputTokens,
      }});
    let result;
    try { result=await invoke(); }
    catch(error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    const usd = gpt6LunaUsageCostUsd(result?.usage);
    if (usd !== null) {
      try { await settle(ticket,{usage:result.usage,returnedModel:result?.model||model,actualCny:0,actualUpperCny:0,theoreticalUsd:usd}); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  async function sourceTranslation({body, invoke, signal, provider='bai'}) {
    if (body?.model !== 'gpt-6-luna' || body?.reasoning?.effort !== 'low'
        || !Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens < 1
        || body.max_output_tokens > 16384) {
      throw new Error('source_translation_request_contract_invalid');
    }
    if (!['bai','openai'].includes(provider)) throw new Error('source_translation_provider_invalid');
    // Reserve a fixed $0.05 per bounded call, exceeding the byte-based
    // estimate for the accepted payload. This remains theoretical accounting.
    const inputBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
    const upperUsd = Math.max(0.05, (inputBytes * 0.10 + body.max_output_tokens * 0.50) / 1_000_000);
    const ticket = await reserve({provider,model:body.model,operation:'responses',stage:'source_translation',
      actualCny:0,theoreticalUsd:upperUsd,signal,pricingBasis:provider === 'openai'
        ? 'openai_gpt6_luna_standard_byte_upper_20261014' : 'bai_gpt6_luna_standard_byte_upper_20260922',
      reservationMetadata:{requestBodyBytes:inputBytes,maxBillableOutputTokens:body.max_output_tokens}});
    let result;
    try { result = await invoke(); }
    catch (error) { ticket.uncertainty='request_or_settlement_failed_reservation_retained'; throw error; }
    // OpenAI may answer with a dated snapshot of the requested official model.
    const officialSnapshot = provider === 'openai' && typeof result?.model === 'string'
      && result.model.startsWith(`${body.model}-`);
    if (result?.model !== body.model && !officialSnapshot) {
      ticket.uncertainty='provider_model_binding_mismatch_reservation_retained';
      throw new Error('source_translation_model_mismatch');
    }
    const input = result?.usage?.input_tokens;
    const output = result?.usage?.output_tokens;
    if (Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0) {
      const cached = Math.min(input, Math.max(0, Number(result?.usage?.input_tokens_details?.cached_tokens) || 0));
      const written = Math.min(input - cached, Math.max(0, Number(result?.usage?.input_tokens_details?.cache_write_tokens) || 0));
      const usd = ((input - cached - written) * 0.10 + cached * 0.01 + written * 0.125 + output * 0.50) / 1_000_000;
      try { await settle(ticket,{usage:result.usage,returnedModel:result.model,actualCny:0,actualUpperCny:0,theoreticalUsd:usd}); }
      catch { ticket.uncertainty='provider_response_received_settlement_uncertain_reservation_retained'; }
    } else ticket.uncertainty='provider_usage_missing_reservation_retained';
    return result;
  }
  async function gemini({
    body,
    invoke,
    operation,
    model,
    cachedTokenCount = 0,
    cacheTtlSeconds = 180,
    contentTokenEstimate,
    measurement,
    generationContract,
    signal,
  }) {
    if (typeof invoke !== 'function') throw new Error('cloud_budget_gemini_invoke_required');
    const normalizedModel = String(model || '').trim();
    if (!normalizedModel) throw new Error('cloud_budget_model_required');
    if (!['cached_contents_create', 'generate_content', 'embed_content'].includes(operation)) {
      throw new Error('cloud_budget_gemini_operation_invalid');
    }
    const bodyBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
    const measuredGeneration = operation === 'generate_content'
      && (measurement !== undefined || generationContract !== undefined);
    if (measuredGeneration && (!measurement || !generationContract)) {
      throw new Error('cloud_budget_gemini_generation_measurement_contract_required');
    }
    let generationUpperBound = null;
    if (measuredGeneration) {
      if (normalizedModel !== generationContract.modelId) {
        throw new Error('cloud_budget_gemini_generation_model_mismatch');
      }
      if (cachedTokenCount !== 0) {
        throw new Error('cloud_budget_gemini_generation_cache_contract_mismatch');
      }
      assertGenerationCapacity({ body, contract: generationContract, measurement });
      generationUpperBound = estimateGenerationUpperBoundUsd({
        measurement,
        contract: generationContract,
      });
    }
    let reservedTheoreticalUsd;
    let pricingBasis;
    if (operation === 'cached_contents_create') {
      const estimatedTokens = contentTokenEstimate === undefined
        ? Math.max(1, bodyBytes)
        : geminiTokenCount(contentTokenEstimate, 'gemini_cache_token_estimate', { allowZero: false });
      reservedTheoreticalUsd = geminiCacheProvisionCost(estimatedTokens, cacheTtlSeconds);
      pricingBasis = 'google_list_theoretical_cache_create_input_provision_unknown';
    } else if (operation === 'embed_content') {
      const requestCount = Array.isArray(body?.requests) ? body.requests.length : 1;
      if (requestCount < 1) throw new Error('cloud_budget_gemini_embedding_requests_required');
      reservedTheoreticalUsd = requestCount * 8192 * GEMINI_EMBEDDING_INPUT_USD_PER_MTOK / 1_000_000;
      pricingBasis = 'google_list_theoretical_embedding_input_bound';
    } else {
      const output = geminiTokenCount(
        measuredGeneration && generationContract.outputLimitConfig.omitFromRequest
          ? generationContract.maxBillableOutputTokens : body?.generationConfig?.maxOutputTokens,
        'gemini_output_limit',
        { allowZero: false },
      );
      if (measuredGeneration) {
        if (output !== generationContract.maxBillableOutputTokens) {
          throw new Error('cloud_budget_gemini_generation_output_limit_mismatch');
        }
        reservedTheoreticalUsd = generationUpperBound.amountUsd;
        pricingBasis = `${generationUpperBound.basis}:${generationContract.priceVersion}`;
      } else {
        const cached = geminiTokenCount(cachedTokenCount, 'gemini_cached_token_estimate');
        reservedTheoreticalUsd = (bodyBytes * GEMINI_INPUT_USD_PER_MTOK
          + cached * GEMINI_CACHED_INPUT_USD_PER_MTOK
          + output * GEMINI_OUTPUT_USD_PER_MTOK) / 1_000_000;
        pricingBasis = 'google_list_theoretical_legacy_unmeasured';
      }
    }
    const ticket = await reserve({
      provider: 'gemini',
      signal,
      model: normalizedModel,
      operation,
      actualCny: 0,
      theoreticalUsd: reservedTheoreticalUsd,
      pricingBasis,
      ...(measuredGeneration ? { reservationMetadata: {
        generationContractSha256: generationContractSha256(generationContract),
        requestSha256: measurement.requestSha256,
        requestBodyBytes: measurement.requestBodyBytes,
        inputTokensUpperBound: measurement.inputTokensUpperBound,
        contextInputTokensUpperBound: measurement.contextInputTokensUpperBound,
        countingContractVersion: measurement.countingContractVersion,
        contextCountingContractVersion: measurement.contextCountingContractVersion,
        measurementBasis: measurement.basis,
        measurementExact: measurement.exact,
        maxBillableOutputTokens: generationContract.maxBillableOutputTokens,
      } } : {}),
    });
    let result;
    try { result = await invoke(); }
    catch (error) {
      ticket.uncertainty = 'request_or_settlement_failed_reservation_retained';
      throw error;
    }
    const usage = result?.usageMetadata || null;
    const returnedGeminiModel = result?.modelVersion || result?.model || null;
    if (measuredGeneration && returnedGeminiModel
        && String(returnedGeminiModel).replace(/^models\//u, '') !== generationContract.modelId) {
      ticket.uncertainty = 'provider_model_binding_mismatch_reservation_retained';
      throw new Error('cloud_budget_gemini_returned_model_mismatch');
    }
    const cacheTokens = operation === 'cached_contents_create'
      ? usage?.totalTokenCount ?? result?.totalTokenCount
      : null;
    try {
      const normalizedGenerationUsage = measuredGeneration
        ? normalizeGeminiGenerationUsage(usage, generationContract)
        : null;
      if (normalizedGenerationUsage) {
        Object.assign(ticket, {
          usage,
          rawUsage: normalizedGenerationUsage.rawUsage,
          billableUsage: normalizedGenerationUsage.billableUsage,
          usageNormalization: normalizedGenerationUsage.usageNormalization,
          billableCost: normalizedGenerationUsage.billableCost,
          returnedModel: returnedGeminiModel,
          providerResponseReceivedAtUtc: new Date().toISOString(),
        });
      }
      const theoreticalUsd = operation === 'cached_contents_create'
        ? geminiCacheProvisionCost(cacheTokens, cacheTtlSeconds)
        : operation === 'embed_content'
          ? geminiTokenCount(usage?.promptTokenCount ?? 0, 'gemini_prompt_tokens', { allowZero: false })
            * GEMINI_EMBEDDING_INPUT_USD_PER_MTOK / 1_000_000
          : measuredGeneration
            ? normalizedGenerationUsage.billableCost.amountUsd
            : geminiGenerateCost(usage);
      if (operation === 'embed_content'
          && (!usage || geminiTokenCount(usage.promptTokenCount ?? 0, 'gemini_prompt_tokens') === 0)) {
        throw new Error('cloud_budget_gemini_usage_missing');
      }
      if (operation === 'generate_content'
          && (!usage || (measuredGeneration
            ? normalizedGenerationUsage.billableCost.status !== 'known'
            : geminiTokenCount(usage.totalTokenCount ?? 0, 'gemini_total_tokens') === 0))) {
        throw new Error('cloud_budget_gemini_usage_missing');
      }
      await settle(ticket, {
        usage: usage || { totalTokenCount: cacheTokens },
        returnedModel: returnedGeminiModel || normalizedModel,
        actualCny: 0,
        actualUpperCny: 0,
        theoreticalUsd,
        ...(normalizedGenerationUsage ? {
          billableUsage: normalizedGenerationUsage.billableUsage,
          usageNormalization: normalizedGenerationUsage.usageNormalization,
          billableCost: normalizedGenerationUsage.billableCost,
        } : {}),
      });
    } catch {
      ticket.uncertainty = 'provider_usage_missing_or_settlement_uncertain_reservation_retained';
    }
    return result;
  }
  async function beforeSend({operation,model,count}) {
    const rate=operation==='embeddings'?0.07:operation==='rerank'?0.28:null;
    if(rate===null || !Number.isSafeInteger(count) || count<1) throw new Error('cloud_budget_unsupported_sf_request');
    return reserve({provider:'siliconflow',model,operation,actualCny:count*32768*rate/1e6,theoreticalUsd:0});
  }
  async function onResponse(payload,ticket) {
    if(!ticket) throw new Error('cloud_budget_sf_reservation_missing');
    const tokens=payload?.usage?.total_tokens ?? payload?.usage?.prompt_tokens;
    if(!Number.isSafeInteger(tokens)||tokens<1) { ticket.uncertainty='provider_usage_missing_reservation_retained'; return; }
    await settle(ticket,{usage:payload.usage,returnedModel:payload.model,
      actualCny:tokens*(ticket.operation==='embeddings'?0.07:0.28)/1e6,theoreticalUsd:0});
  }
  let preparationSnapshotPromise;
  function readPreparationSnapshot(signal) {
    if (!preparationSnapshotPromise) {
      preparationSnapshotPromise = (async () => {
        const fields = parseHashResult(await send(['HGETALL', key], {signal}));
        const accountedNano = Number(fields.get('theoreticalNano')
          ?? nano(initial.theoreticalUsd));
        if (!Number.isSafeInteger(accountedNano) || accountedNano < 0) {
          throw new Error('cloud_budget_total_invalid');
        }
        let geminiTheoreticalNano = 0;
        if (separatePublicFinal) {
          for (const [id, value] of fields) {
            if (['actualNano', 'theoreticalNano'].includes(id)) continue;
            let prior;
            try { prior = JSON.parse(value); } catch { throw new Error('cloud_budget_ticket_invalid'); }
            if (prior.provider === 'gemini') {
              if (!Number.isSafeInteger(prior.theoreticalNano) || prior.theoreticalNano < 0) {
                throw new Error('cloud_budget_ticket_invalid');
              }
              geminiTheoreticalNano += prior.theoreticalNano;
            }
          }
        }
        return Object.freeze({accountedNano, geminiTheoreticalNano});
      })();
    }
    return preparationSnapshotPromise;
  }
  async function remainingPreparationUsd({provider='gemini',signal}={}) {
    if (!['gemini','bai','relay'].includes(provider)) {
      throw new Error('cloud_budget_usd_preparation_provider_unsupported');
    }
    // This mirrors the amount checked by CLOUD_BUDGET_RESERVE. It is only an
    // assembly hint; the later atomic reservation remains authoritative.
    if (separatePublicFinal && provider === 'gemini') return Number.POSITIVE_INFINITY;
    const snapshot = await readPreparationSnapshot(signal);
    const accountedNano = snapshot.accountedNano
      - (separatePublicFinal ? snapshot.geminiTheoreticalNano : 0);
    return Math.max(0, limits.theoreticalUsd - accountedNano / UNIT);
  }
  function snapshot() {
    const hasRelay=records.some(record=>record.provider==='relay');
    const relayMultiplier=hasRelay?amount(relayMultiplierValue,'relay_multiplier'):null;
    const siteDollarCny=hasRelay?amount(siteDollarCnyValue,'site_dollar_cny'):null;
    return {runId:namespace,period,dayKey,limits,actualCostBasis:'provider_usage',relayMultiplier,siteDollarCny,
      actualCny:records.filter(r=>r.status==='usage_settled').reduce((n,r)=>n+r.estimatedActualCny,0),
      accountedActualUpperCny:records.filter(r=>r.status==='usage_settled').reduce((n,r)=>n+r.actualNano/UNIT,0),
      theoreticalUsd:records.filter(r=>r.status==='usage_settled').reduce((n,r)=>n+r.theoreticalNano/UNIT,0),
      reservedCny:records.filter(r=>r.status==='reserved').reduce((n,r)=>n+r.actualNano/UNIT,0),
      reservedTheoreticalUsd:records.filter(r=>r.status==='reserved').reduce((n,r)=>n+r.theoreticalNano/UNIT,0),
      actualCostKnown:!records.some(record=>['bai','gemini'].includes(record.provider)),
      calls:records.map(({started,...r})=>({...r,
        actualCny:['bai','gemini'].includes(r.provider)?null:r.estimatedActualCny??null,
        accountedActualUpperCny:['bai','gemini'].includes(r.provider)?null:r.actualNano/UNIT,
        theoreticalUsd:r.theoreticalNano/UNIT}))};
  }
  return {relay,deepseek,openai,decisions,baiCard,officialLunaCard,officialLunaGeneration,sourceTranslation,bai:request=>request?.generationContract?.providerId === 'bai'
    ? baiGeneration(request) : openai({...request,provider:'bai'}),gemini,
    beforeSend,onResponse,remainingPreparationUsd,snapshot,flushDecisionsSettlements};
}

export async function runCloudBudgetedQuestion({env,fetchImpl,budget},invoke) {
  if(env.RAG_MODEL_PROVIDER && !['relay','openai','bai','deepseek','glm'].includes(env.RAG_MODEL_PROVIDER)) {
    throw new Error('cloud_budget_provider_not_supported');
  }
  const controller=budget||createCloudRequestBudget({env,fetchImpl});
  return scope.run(controller,async()=>{
    try {
      const result=await invoke();
      if(result===null || result===undefined) return result;
      return {...result,debug:{...result.debug,cloudCosts:controller.snapshot()}};
    } catch(error) { error.cloudCosts=controller.snapshot(); throw error; }
  });
}
export function cloudRequestBudgetActive() {
  return Boolean(scope.getStore());
}
export function runCloudRelayRequest({body,invoke,stage='final_ruling'}) {
  const controller=scope.getStore();
  return controller?controller.relay({body,invoke,stage}):invoke();
}
export function runOfficialOpenAIRequest(request) {
  return runOfficialBudgetRequest(request, 'openai');
}
export function runOfficialDecisionsRequest(request) {
  return runOfficialBudgetRequest(request, 'decisions');
}
export async function runOfficialDecisionsSequence(invoke) {
  if (typeof invoke !== 'function') throw new TypeError('decisions_sequence_callback_required');
  // Each selection owns its accounting scope, even when multiple questions use
  // the same provider instance concurrently. Nested selections own a new scope.
  const sequence = {entries:[], closed:false};
  return decisionsSequenceScope.run(sequence, async () => {
    try { return await invoke(); }
    finally {
      sequence.closed = true;
      await Promise.all(sequence.entries.map(entry => entry.controller.flushDecisionsSettlements()));
    }
  });
}
async function runOfficialBudgetRequest(request, operation) {
  const {env,body,invoke,measurement,signal,fetchImpl=globalThis.fetch,now=new Date()}=request;
  // Generation requests also carry the contract the ledger checks.
  const generation=operation==='officialLunaGeneration'
    ?{operation:request.operation,model:request.model,generationContract:request.generationContract}:{};
  signal?.throwIfAborted();
  const daily=officialDailyConfig(env,now);
  const officialEnv={
    ...env,
    CLOUD_BUDGET_RUN_ID:String(env.PUBLIC_OPENAI_BUDGET_RUN_ID||''),
    CLOUD_BUDGET_PERIOD:'daily',
    CLOUD_BUDGET_ACTUAL_LIMIT_CNY:'0',
    CLOUD_BUDGET_THEORETICAL_LIMIT_USD:String(env.PUBLIC_OPENAI_DAILY_LIMIT_USD??5),
    CLOUD_BUDGET_INITIAL_ACTUAL_CNY:'0',
    // The legacy initial amount has no dated provenance. Only dated tickets are
    // migrated during reservation, preserving history without charging it to today.
    CLOUD_BUDGET_INITIAL_THEORETICAL_USD:'0',
  };
  try {
    const sequence = operation === 'decisions' ? decisionsSequenceScope.getStore() : null;
    if (sequence?.closed) throw new Error('decisions_sequence_closed');
    // Different days, stores, configurations and fetch adapters never share a
    // pending ticket. Old-day entries are still flushed on sequence completion.
    let entry = sequence?.entries.find(value => value.env === env && value.fetchImpl === fetchImpl
      && value.dailyKey === daily.dailyKey && value.limit === daily.dailyBudgetAmount);
    if (!entry) {
      entry = {env,fetchImpl,dailyKey:daily.dailyKey,limit:daily.dailyBudgetAmount,
        controller:createCloudRequestBudget({env:officialEnv,fetchImpl,now,
          deferDecisionsSettlements:Boolean(sequence),
          officialDailyMigration:{legacyKey:daily.legacyKey,...utcDayBounds(daily.dayKey,env.API_BUDGET_TIMEZONE)}})};
      sequence?.entries.push(entry);
    }
    return await entry.controller[operation]({...generation,body,invoke,measurement,signal});
  } catch(error) {
    if(error?.message==='cloud_budget_total_exceeded') {
      const exceeded=new Error('official_daily_budget_exceeded',{cause:error});
      exceeded.code='official_daily_budget_exceeded';
      throw exceeded;
    }
    throw error;
  }
}
export function runCloudBaiRequest(request) {
  const controller=scope.getStore();
  return controller?controller.bai(request):request.invoke();
}
export function runOfficialLunaCardRequest(request) {
  return runOfficialBudgetRequest(request, 'officialLunaCard');
}
export function runOfficialLunaGenerationRequest(request) {
  return runOfficialBudgetRequest(request, 'officialLunaGeneration');
}
export function runCloudBaiCardRequest(request) {
  const controller=scope.getStore();
  return controller?controller.baiCard(request):request.invoke();
}
export function runCloudDeepSeekRequest({body,invoke,channel='official'}) {
  const controller=scope.getStore();
  return controller?controller.deepseek({body,invoke,channel}):invoke();
}
export function currentCloudPreparationRemainingUsd(options) {
  const controller = scope.getStore();
  return controller
    ? controller.remainingPreparationUsd(options)
    : Promise.resolve(Number.POSITIVE_INFINITY);
}
export function runCloudGeminiRequest(request) {
  const controller=scope.getStore();
  return controller?controller.gemini(request):request.invoke();
}
export function cloudSiliconFlowCallbacks() {
  const controller=scope.getStore();
  if(!controller) throw new Error('cloud_budget_request_scope_missing');
  return {beforeSend:controller.beforeSend,onResponse:controller.onResponse};
}
