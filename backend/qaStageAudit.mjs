// Private diagnostic for the FIRST bounded evidence package. No user text,
// prompts, model output or source bodies. A later supplement is not this pack.
const MAX_IDS = 512;
const CATEGORIES = ['packed', 'offeredOnly', 'retrievedOnly'];
const MIRROR = /^qa:qa:ygoresources-qa-([1-9]\d{0,7})$/u;
const qaNumber = key => typeof key === 'string' ? Number(MIRROR.exec(key)?.[1]) : NaN;

// Same allowlist on write and read. Redis Lua can re-encode empty arrays as
// objects, so empty categories are omitted. Incomplete lists never prove absence.
export function safeFirstQaStages(value) {
  if (typeof value?.bundle !== 'string' || !/^[a-f0-9]{64}$/u.test(value.bundle)) return {};
  const clean = { bundle: value.bundle };
  const seen = new Set();
  if (value.partial === true) clean.partial = true;
  for (const key of CATEGORIES) {
    if (!Object.hasOwn(value, key)) continue;
    if (!Array.isArray(value[key])) return {};
    for (const id of value[key]) {
      if (!Number.isSafeInteger(id) || id <= 0 || id > 99999999 || seen.has(id)) return {};
      if (seen.size === MAX_IDS) { clean.partial = true; break; }
      seen.add(id);
      (clean[key] ??= []).push(id);
    }
  }
  return seen.size ? { firstQaStages: clean } : {};
}

export function firstQaStagePatch(continuation, env) {
  if (env?.QUERY_AUDIT_QA_STAGES !== 'true') return {};
  try {
    const reading = continuation?.ruleQueryModel?.bounded?.reading;
    const pack = continuation?.promptBundle;
    if (!Array.isArray(reading?.offered) || !Array.isArray(reading.lanes)
        || !Array.isArray(pack?.allowedEvidenceIds) || !Array.isArray(pack.modelEvidence?.rawRelatedEvidence)) return {};
    const allowed = new Set(pack.allowedEvidenceIds);
    const delivered = new Set(pack.modelEvidence.rawRelatedEvidence
      .filter(row => row.recordType === 'qa' && allowed.has(row.id)).map(row => row.id));
    const seen = new Map();
    let partial = false;
    for (const lane of reading.lanes) {
      for (const hit of lane.hits) {
        const id = qaNumber(hit.unitKey);
        if (id) seen.set(id, 'retrievedOnly');
        else if (hit.unitKey?.startsWith('qa:qa:ygoresources-qa-')) partial = true;
      }
    }
    const bound = new Set();
    for (const group of reading.offered) {
      const id = qaNumber(group.unitKey);
      if (!id) {
        if (group.unitKey?.startsWith('qa:qa:ygoresources-qa-')) partial = true;
        continue;
      }
      const matches = group.atomIds.filter(key => delivered.has(key));
      for (const key of matches) bound.add(key);
      if (matches.length) seen.set(id, 'packed');
      else if (seen.get(id) !== 'packed') seen.set(id, 'offeredOnly');
    }
    if (bound.size !== delivered.size) partial = true;
    const stages = { bundle: continuation.ruleQueryModel.bundleRevision, partial };
    for (const [id, category] of seen) (stages[category] ??= []).push(id);
    return safeFirstQaStages(stages);
  } catch {
    return {}; // Missing or old diagnostics must not affect answering.
  }
}
