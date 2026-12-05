#!/usr/bin/env node
// Rerun real questions with hand-written engine plans (frozen cases), through the production code path
// (backend/engineRepro/reproduce.mjs, concise.mjs) with no model call: the planner's answer is the case's own
// plan, a repair round gets the case's own repair (or nothing), and the conclusion sentence is not written.
// What this shows is whether the program and the engine can reproduce the question, not whether the planner
// model would write such a plan.
//
//   ENGINE_REPRO_SECRET=... node scripts/engine-repro-rerun.mjs --cases CASES.json \
//       --engine-url http://127.0.0.1:8099 [--only id1,id2] [--record FILE] [--out FILE]
//
// The cases hold players' real questions, so they are kept with the engine (ocg-sim-core
// experiments/rerun-2026-12-02/), not in this repository.
// --engine-url  the engine HTTP service: a local `python3 -m ocgrepro serve` in ocg-sim-core, or the deployed one
// --record      also write every engine call and its answer ([op, body] -> response), merged into an existing
//               file (the engine-level regression cases in ocg-sim-core tests/frozen were made from such records)
// --out         write each case's outcome (status, failures, the player-visible section) as JSON
//
// A case: { id, question, cards: [official names the main answer would have resolved] or cids: [their CIDs],
// unresolved: [names it could not place], plan, repair? }. Names are looked up exactly in data/cards.json.
// A stored case replays a production record as it was: { id, question, identity (the record's own), planRaw
// (the record's planner outputs, [{ call: "plan" | "repair", text }]) }; the planner's answers are given back
// in the same order, so only the program and the engine are today's.
// Answers to single decisions (backend/engineRepro/stepLoop.mjs): a case may carry `steps`, the replies given
// in order when the replay stops at a decision and asks ([{ "answer": 0, "note": true }, ...]). When a case has
// none (left), the reply is { "done": true }: nothing further is answered, so a case written before 2026-12-04
// ends as it did. --show-steps prints what the model would be shown at each such stop, and the reply given.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createHttpEngineClient } from "../backend/engineRepro/engineClient.mjs";
import { cardCatalog, runEngineReproduction } from "../backend/engineRepro/reproduce.mjs";
import { branchOutcome, reproductionFailure } from "../backend/engineRepro/aggregate.mjs";
import { engineReproConciseText, engineReproDigest, engineReproShownStatus } from "../backend/engineRepro/concise.mjs";
import { normalizeCardKey } from "../backend/ragCardExtractor.mjs";

const HERE = resolve(new URL(".", import.meta.url).pathname, "..");

export function loadCardData(root = HERE) {
  const records = JSON.parse(readFileSync(join(root, "data", "cards.json"), "utf8")).records;
  const cidMap = JSON.parse(readFileSync(join(root, "data", "engine-repro", "cid-passcode-map.json"), "utf8")).map;
  return { records, cidMap, catalog: cardCatalog(records, normalizeCardKey), byId: new Map(records.map((r) => [String(r.id), r])) };
}

// The identity the main answer's card resolution would hand over for these names.
export function caseIdentity(item, data) {
  if (item.identity) return item.identity;
  const resolved = [];
  for (const cid of item.cids || []) {
    const card = data.byId.get(String(cid));
    if (!card) throw new Error(`${item.id}: no card with CID ${cid}`);
    resolved.push({ cid: String(cid), mentionedAs: [card.name], resolutionSources: ["rerun"] });
  }
  for (const name of item.cards || []) {
    const found = data.catalog.find(name);
    if (found.length !== 1) throw new Error(`${item.id}: card name 「${name}」 matches ${found.length} cards`);
    const entry = resolved.find((r) => r.cid === found[0].cid);
    if (entry) entry.mentionedAs.push(name);
    else resolved.push({ cid: found[0].cid, mentionedAs: [name], resolutionSources: ["rerun"] });
  }
  return { resolved, unresolved: (item.unresolved || []).map((input) => ({ input, reason: null })), groupMentions: [] };
}

const completed = (value) => ({ status: "completed", outputText: typeof value === "string" ? value : JSON.stringify(value),
  usage: {} });

// `onModelCall`: called with the options of every model call the production code makes (what the model would be sent).
export async function rerunCase(item, { data, engine, clock = () => 0, stepper = undefined, onModelCall = null }) {
  const calls = [];
  const asked = [];                 // every stop that asked for an answer: what was shown, what was replied
  const record = await runEngineReproduction({
    question: item.question, identity: caseIdentity(item, data), cardsById: data.byId, cidMap: data.cidMap,
    catalog: data.catalog, engine, clock, ...(stepper ? { stepper } : {}),
    modelCall: async (options) => {
      if (onModelCall) onModelCall(options);
      if (options.stage === "step") {
        const reply = Array.isArray(item.steps) && asked.length < item.steps.length ? item.steps[asked.length] : { done: true };
        asked.push({ input: options.input, reply });
        return completed(reply);
      }
      calls.push(options.stage);
      if (item.planRaw) {
        const stored = item.planRaw.filter((raw) => raw.call === options.stage)[calls.filter((c) => c === options.stage).length - 1];
        return completed(stored?.text ?? "");
      }
      if (options.stage === "plan") return completed(item.plan);
      // no repair written for this case: an empty answer, so the first plan's failures stay as they are
      return completed(item.repair ?? "");
    },
  });
  const digest = engineReproDigest(record);
  const failures = [];
  for (const sq of record.subQuestions || []) {
    if (sq.unrepresentable) failures.push({ sub_question: sq.id, unrepresentable: sq.unrepresentable });
    for (const b of sq.branches || []) {
      const outcome = branchOutcome(b);
      if (!outcome.ok) failures.push({ sub_question: sq.id, branch: b.id, reason: b.engine?.reason_code || b.engine?.status || null,
        failure: reproductionFailure(b) || null, problems: b.planProblems || null });
    }
  }
  return {
    id: item.id, status: record.summary.status, shown: engineReproShownStatus(digest), reasonCodes: record.summary.reasonCodes,
    flags: record.summary.flags, plannerCalls: calls, preStatus: record.preStatus || null, planFailure: record.planFailure || null,
    planProblems: record.planFailures?.flatMap((f) => f.problems || []) || [], failures,
    section: engineReproConciseText(digest),
    // only for a case that brings its own answers, so that the outputs of earlier cases stay as they were
    ...(Array.isArray(item.steps) ? { steps: (record.steps || []).map((step, i) => ({ ...step, reply: asked[i]?.reply ?? null })) } : {}),
    ...(asked.length ? { asked: () => asked } : {}),
    // the record itself, for a script that looks further (a function, so that it is not written to --out)
    record: () => record,
  };
}

function recordingEngine(engine, store) {
  return async (op, body) => {
    const response = await engine(op, body);
    store[JSON.stringify([op, body])] = response;
    return structuredClone(response);
  };
}

async function main() {
  const { values: args } = parseArgs({ options: {
    cases: { type: "string" }, "engine-url": { type: "string" }, only: { type: "string" },
    record: { type: "string" }, out: { type: "string" }, verbose: { type: "boolean", default: false },
    "show-steps": { type: "boolean", default: false },
  } });
  const cases = JSON.parse(readFileSync(resolve(args.cases), "utf8"));
  const only = args.only ? new Set(args.only.split(",").map((s) => s.trim())) : null;
  const data = loadCardData();
  let engine = createHttpEngineClient({ baseUrl: args["engine-url"], secret: process.env.ENGINE_REPRO_SECRET, timeoutMs: 120_000 });
  const store = args.record && existsSync(args.record) ? JSON.parse(readFileSync(args.record, "utf8")) : {};
  if (args.record) engine = recordingEngine(engine, store);
  const results = [];
  for (const item of cases) {
    if (only && !only.has(item.id)) continue;
    let result;
    try {
      result = await rerunCase(item, { data, engine });
    } catch (error) {
      result = { id: item.id, status: "error", error: String(error?.message || error) };
    }
    results.push(result);
    const head = `${result.id}\t${result.status}${result.shown && result.shown !== result.status ? `（显示：${result.shown}）` : ""}`
      + `${result.reasonCodes?.length ? `\t${result.reasonCodes.join("+")}` : ""}${result.error ? `\t${result.error}` : ""}`;
    console.log(head);
    if (args.verbose || result.status !== "已复现") {
      for (const f of result.failures || []) console.log(`  ✗ ${JSON.stringify(f).slice(0, 600)}`);
      if (result.planProblems?.length) console.log(`  ✗ plan: ${result.planProblems.join(" | ").slice(0, 600)}`);
      if (result.preStatus) console.log(`  ✗ pre: ${result.preStatus.detail || result.preStatus.reason}`);
    }
    if (args.verbose && result.section) console.log(result.section.split("\n").map((l) => `  | ${l}`).join("\n"));
    if (args["show-steps"] && typeof result.asked === "function") {
      result.asked().forEach((stop, i) => console.log(`  ── 第 ${i + 1} 次询问 ──\n${stop.input.split("\n").map((l) => `  > ${l}`).join("\n")}`
        + `\n  < ${JSON.stringify(stop.reply)}`));
    }
    delete result.asked;
  }
  if (args.record) writeFileSync(args.record, JSON.stringify(store));
  if (args.out) writeFileSync(args.out, JSON.stringify(results, null, 1));
  const tally = results.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {});
  console.log(JSON.stringify(tally));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
