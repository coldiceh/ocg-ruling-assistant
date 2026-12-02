#!/usr/bin/env node
// Rebuild data/engine-repro/cid-passcode-map.json (CID -> passcode for the engine reproduction) against
// an engine build's card pool. Rules: scripts/lib/cid-passcode-map.mjs. The daily data sync does this on its
// own (scripts/update-cid-passcode-map.mjs) when the live engine's card pool changes or data/cards.json gains
// cards; run this by hand to check a local engine build.
//
//   curl -fsSL -o cards.zip https://ygocdb.com/api/v0/cards.zip && unzip -o cards.zip cards.json -d ygocdb
//   (yaml-yugi: cards.json of DawnbrandBots/yaml-yugi branch aggregate)
//   node scripts/build-cid-passcode-map.mjs --ygocdb ygocdb/cards.json --yaml-yugi yaml-yugi/cards.json \
//        --engine-out PATH_TO_OCG_SIM_CORE/build/out [--ygocdb-fetched YYYY-MM-DD] [--yaml-yugi-commit SHA]
//
// --engine-out is the engine build output (db/cards.cdb and manifest.json). Reads data/cards.json.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { cidPasscodeFile, serializeCidPasscodeMap } from "./lib/cid-passcode-map.mjs";
import { readEngineCards } from "./lib/engine-card-pool.mjs";

const HERE = resolve(new URL(".", import.meta.url).pathname, "..");
const { values: args } = parseArgs({ options: {
  ygocdb: { type: "string" }, "yaml-yugi": { type: "string" }, "engine-out": { type: "string" },
  "ygocdb-fetched": { type: "string", default: new Date().toISOString().slice(0, 10) },
  "yaml-yugi-commit": { type: "string", default: "420833b8f5b5d0903f457213a566447f79b4ae10" },
  cards: { type: "string", default: join(HERE, "data", "cards.json") },
  out: { type: "string", default: join(HERE, "data", "engine-repro", "cid-passcode-map.json") },
} });
for (const name of ["ygocdb", "yaml-yugi", "engine-out"]) {
  if (!args[name]) throw new Error(`--${name} is required`);
}

const cards = JSON.parse(readFileSync(args.cards, "utf8"));
const records = Array.isArray(cards) ? cards : cards.records;
const out = cidPasscodeFile({
  cids: records.map((r) => r.id),
  ygocdbRaw: readFileSync(args.ygocdb), yamlYugiRaw: readFileSync(args["yaml-yugi"]),
  ygocdbFetched: args["ygocdb-fetched"], yamlYugiCommit: args["yaml-yugi-commit"],
  engineCards: readEngineCards(join(args["engine-out"], "db", "cards.cdb")),
  versions: JSON.parse(readFileSync(join(args["engine-out"], "manifest.json"), "utf8")),
});
writeFileSync(args.out, serializeCidPasscodeMap(out));
console.log(JSON.stringify({ out: args.out, checked_against: out.checked_against, counts: out.counts }, null, 1));
