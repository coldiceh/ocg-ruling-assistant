#!/usr/bin/env node
// Daily data sync step: keep data/engine-repro/cid-passcode-map.json in step with the live engine's card pool,
// so new cards do not stop at "没有卡号" until someone rebuilds the map by hand.
//
//   ENGINE_REPRO_URL=https://... node scripts/update-cid-passcode-map.mjs [--ygocdb PATH] [--force] [--dry-run]
//
// 1. GET <ENGINE_REPRO_URL>/health (needs no secret): the commits of the card pool the live engine runs.
// 2. Rebuild only when that pool is not the one the file was checked against, or data/cards.json has CIDs the
//    file has not looked at yet (--force: always).
// 3. Inputs: ygocdb cards.json (--ygocdb: the sync's Baige download; downloaded here when it is missing),
//    yaml-yugi cards.json at the commit the file already records, and MyCard's zh-CN cards.cdb at the live
//    engine's database commit, fetched with git from code.moenext.com like the engine build does.
//    When the live engine carries MyCard's pre-release cards (versions.prerelease), their databases are fetched
//    at that commit too and merged the way the engine build merges them (scripts/lib/engine-card-pool.mjs).
// 4. The rebuilt map may only add entries. An existing CID whose passcode would change, or that would no longer
//    be mapped, stops the step without writing (a person decides). The file is written only when something
//    other than the download metadata (dates, checksums) changed.
//
// Exit 0: up to date, or rebuilt. Exit 1: the step failed and the file is unchanged. Failures are printed as
// GitHub error annotations and in the step summary; the sync workflow runs this with continue-on-error, so a
// failure here never stops the data sync.
//
// Offline inputs (tests, or a manual run): --health-file, --engine-cdb, --prerelease-dir, --yaml-yugi, --today.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  YAML_YUGI_REPO, YGOCDB_URL, checkedAgainstText, cidMapContent, cidPasscodeFile, compareCidMaps,
  samePool, serializeCidPasscodeMap, unseenCids,
} from "./lib/cid-passcode-map.mjs";
import { readEnginePool } from "./lib/engine-card-pool.mjs";

const HERE = resolve(new URL(".", import.meta.url).pathname, "..");
export const DATABASE_REPO = "https://code.moenext.com/mycard/ygopro-database";
export const DATABASE_FILE = "locales/zh-CN/cards.cdb";
export const PRERELEASE_REPO = "https://code.moenext.com/mycard/pre-release-database-cdb";
const FULL_COMMIT = /^[0-9a-f]{40}$/u;
class StepError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

async function retry(what, attempts, fn) {
  for (let n = 1; ; n += 1) {
    try {
      return await fn();
    } catch (error) {
      if (n >= attempts) throw new StepError(`${what}_failed`, `${what}: ${error.message}`);
      console.error(`${what} failed (${error.message}); retrying in ${n === 1 ? 10 : 30} s`);
      await new Promise((r) => setTimeout(r, n === 1 ? 10_000 : 30_000));
    }
  }
}

async function liveVersions({ engineUrl, healthFile }) {
  let health;
  if (healthFile) health = JSON.parse(readFileSync(healthFile, "utf8"));
  else {
    const root = String(engineUrl || "").trim().replace(/\/+$/u, "");
    if (!/^https:\/\//u.test(root)) {
      throw new StepError("engine_url_not_configured",
        "ENGINE_REPRO_URL is not set (GitHub: Settings → Secrets and variables → Actions, same value as on Vercel)");
    }
    // Cloud Run may be starting up: a generous timeout, three attempts
    health = await retry("engine_health", 3, async () => {
      const response = await fetch(`${root}/health`, { redirect: "error", signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });
  }
  const versions = health?.versions;
  if (health?.ok !== true || !versions || typeof versions !== "object") {
    throw new StepError("engine_health_invalid", "the engine's /health did not report ok with versions");
  }
  for (const key of ["core", "scripts", "database", ...(versions.prerelease ? ["prerelease"] : [])]) {
    if (!FULL_COMMIT.test(String(versions[key] || ""))) {
      throw new StepError("engine_health_invalid", `the engine's /health has no full commit for ${key}`);
    }
  }
  return versions;
}

function fetchDatabase(commit, dir) {
  // the engine build fetches the same file the same way (ocg-sim-core build/build.sh, fetch_sparse); a plain
  // HTTP download of the raw file is refused by the server
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 });
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  git("remote", "add", "origin", DATABASE_REPO);
  git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", commit);
  const got = git("rev-parse", "FETCH_HEAD").toString().trim();
  if (got !== commit) throw new Error(`fetched ${got}, expected ${commit}`);
  const file = join(dir, "cards.cdb");
  writeFileSync(file, git("cat-file", "blob", `${commit}:${DATABASE_FILE}`));
  return file;
}

function fetchPrerelease(commit, dir) {
  // the pre-release repository's root .cdb files at the commit the engine runs (the engine build takes the same)
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20 });
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  git("remote", "add", "origin", PRERELEASE_REPO);
  git("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", commit);
  const got = git("rev-parse", "FETCH_HEAD").toString().trim();
  if (got !== commit) throw new Error(`fetched ${got}, expected ${commit}`);
  const out = join(dir, "pre");
  mkdirSync(out, { recursive: true });
  const names = git("ls-tree", "--name-only", commit).toString().split("\n").filter((name) => name.endsWith(".cdb"));
  if (!names.length) throw new Error(`no .cdb files at ${commit}`);
  for (const name of names) writeFileSync(join(out, name), git("cat-file", "blob", `${commit}:${name}`));
  return out;
}

async function download(url, file) {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const nonEmpty = (path) => Boolean(path) && existsSync(path) && statSync(path).size > 0;

export async function updateCidPasscodeMap(options) {
  const { mapPath, cardsPath, force = false, dryRun = false, work } = options;
  const today = options.today || new Date().toISOString().slice(0, 10);
  if (!nonEmpty(mapPath)) throw new StepError("map_missing", `${mapPath} is missing; rebuild it by hand first`);
  const before = JSON.parse(readFileSync(mapPath, "utf8"));
  if (before?.schema !== "ocg-repro-cid-passcode/v1" || !before.map || !before.unmapped) {
    throw new StepError("map_unreadable", `${mapPath} is not an ocg-repro-cid-passcode/v1 file`);
  }
  const cardsFile = JSON.parse(readFileSync(cardsPath, "utf8"));
  const cids = (Array.isArray(cardsFile) ? cardsFile : cardsFile.records).map((r) => r.id);

  const versions = await liveVersions(options);
  const poolChanged = !samePool(before.checked_against, versions);
  const unseen = unseenCids(cids, before);
  const report = { live: checkedAgainstText(versions), recorded: before.checked_against, poolChanged,
    unseenCids: unseen.length, forced: force };
  if (!poolChanged && !unseen.length && !force) return { ...report, result: "up_to_date" };

  // inputs
  const ygocdbPath = nonEmpty(options.ygocdbPath) ? options.ygocdbPath : await retry("ygocdb_download", 3, async () => {
    const zip = await download(YGOCDB_URL, join(work, "ygocdb.zip"));
    execFileSync("unzip", ["-o", "-q", zip, "cards.json", "-d", join(work, "ygocdb")]);
    return join(work, "ygocdb", "cards.json");
  });
  const yamlYugiCommit = options.yamlYugiCommit || before.sources?.yaml_yugi?.commit;
  if (!FULL_COMMIT.test(String(yamlYugiCommit || ""))) {
    throw new StepError("yaml_yugi_commit_unknown", "no yaml-yugi commit recorded in the map");
  }
  const yamlYugiPath = nonEmpty(options.yamlYugiPath) ? options.yamlYugiPath : await retry("yaml_yugi_download", 3,
    () => download(`https://raw.githubusercontent.com/${YAML_YUGI_REPO}/${yamlYugiCommit}/cards.json`, join(work, "yaml-yugi.json")));
  // the same commit must be the same file the map was built from
  const recordedYaml = before.sources?.yaml_yugi;
  if (recordedYaml?.commit === yamlYugiCommit && recordedYaml.sha256
      && sha256(readFileSync(yamlYugiPath)) !== recordedYaml.sha256) {
    throw new StepError("yaml_yugi_checksum_mismatch", `yaml-yugi cards.json at ${yamlYugiCommit.slice(0, 7)} is not the file the map recorded`);
  }
  const cdbPath = nonEmpty(options.engineCdbPath) ? options.engineCdbPath
    : await retry("engine_database_fetch", 3, async () => fetchDatabase(versions.database, join(work, `db-${Date.now()}`)));
  const prereleaseDir = !versions.prerelease ? null : options.prereleaseDir
    || await retry("prerelease_database_fetch", 3, async () => fetchPrerelease(versions.prerelease, join(work, `pre-${Date.now()}`)));
  const engineCards = readEnginePool(cdbPath, prereleaseDir);
  // a truncated or wrong file must not shrink the map (the real pool has some 15,000 cards)
  const minPoolCards = options.minPoolCards ?? 10_000;
  if (engineCards.size < minPoolCards) {
    throw new StepError("engine_database_invalid", `the engine database has only ${engineCards.size} cards`);
  }

  const after = cidPasscodeFile({ cids, ygocdbRaw: readFileSync(ygocdbPath), yamlYugiRaw: readFileSync(yamlYugiPath),
    ygocdbFetched: today, yamlYugiCommit, engineCards, versions });
  // the same ygocdb file as last time keeps the date it was first fetched on
  const recordedYgocdb = before.sources?.ygocdb;
  if (recordedYgocdb?.fetched && recordedYgocdb.cards_json_sha256 === after.sources.ygocdb.cards_json_sha256) {
    after.sources.ygocdb.fetched = recordedYgocdb.fetched;
  }
  const diff = compareCidMaps(before.map, after.map);
  Object.assign(report, { added: diff.added.length, changed: diff.changed.length, removed: diff.removed.length,
    counts: after.counts });
  if (diff.changed.length || diff.removed.length) {
    const show = (list) => list.slice(0, 20).map((row) => row.join("→")).join(", ");
    throw Object.assign(new StepError("existing_entries_would_change",
      `the rebuild would change ${diff.changed.length} and drop ${diff.removed.length} existing entries`
      + `${diff.changed.length ? `; changed (cid→old→new): ${show(diff.changed)}` : ""}`
      + `${diff.removed.length ? `; dropped (cid→old): ${show(diff.removed)}` : ""}; the file is unchanged`), { report });
  }
  if (cidMapContent(after) === cidMapContent(before)) return { ...report, result: "rebuilt_no_change" };
  if (dryRun) return { ...report, result: "would_write", addedEntries: diff.added };
  const tmp = `${mapPath}.tmp-${process.pid}`;
  writeFileSync(tmp, serializeCidPasscodeMap(after));
  renameSync(tmp, mapPath);
  return { ...report, result: "written", addedEntries: diff.added };
}

function summaryLines(outcome, error) {
  if (error) {
    return ["### 引擎卡号对照表：自动重建失败", "", `- 原因（${error.code || "error"}）：${error.message}`,
      "- 对照表没有改动；数据同步照常进行。", ...(error.report ? [`- 线上卡池：${error.report.live}`] : []), ""];
  }
  const what = {
    up_to_date: "已是最新，不需要重建",
    rebuilt_no_change: "重建后与现有对照表相同，没有改动",
    would_write: "（试运行）会写入新的对照表",
    written: "已重建并写入，随本次同步提交",
  }[outcome.result];
  return ["### 引擎卡号对照表", "", `- ${what}`, `- 线上卡池：${outcome.live}`, `- 表里记的：${outcome.recorded}`,
    ...(outcome.unseenCids ? [`- data/cards.json 里对照表还没见过的卡片编号：${outcome.unseenCids} 个`] : []),
    ...(outcome.added !== undefined ? [`- 新增条目 ${outcome.added} 个；原有条目改动 0、删除 0`] : []), ""];
}

async function main() {
  const { values: args } = parseArgs({ options: {
    ygocdb: { type: "string" }, "engine-url": { type: "string" }, "health-file": { type: "string" },
    "engine-cdb": { type: "string" }, "prerelease-dir": { type: "string" }, "yaml-yugi": { type: "string" }, "yaml-yugi-commit": { type: "string" },
    today: { type: "string" }, force: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false },
    cards: { type: "string", default: join(HERE, "data", "cards.json") },
    map: { type: "string", default: join(HERE, "data", "engine-repro", "cid-passcode-map.json") },
  } });
  const work = mkdtempSync(join(tmpdir(), "cid-map-"));
  let outcome = null, failure = null;
  try {
    outcome = await updateCidPasscodeMap({ mapPath: args.map, cardsPath: args.cards, force: args.force,
      dryRun: args["dry-run"], work, today: args.today, ygocdbPath: args.ygocdb, healthFile: args["health-file"],
      engineUrl: args["engine-url"] ?? process.env.ENGINE_REPRO_URL, engineCdbPath: args["engine-cdb"], prereleaseDir: args["prerelease-dir"],
      yamlYugiPath: args["yaml-yugi"], yamlYugiCommit: args["yaml-yugi-commit"] });
    console.log(JSON.stringify(outcome, null, 1));
  } catch (error) {
    failure = error;
    // GitHub shows this as an error annotation on the run; the message never contains the engine address
    console.log(`::error title=engine card-number map::${String(error.message).replace(/\r?\n/gu, " ")}`);
    if (error.report) console.log(JSON.stringify(error.report, null, 1));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryLines(outcome, failure).join("\n"));
  process.exitCode = failure ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
