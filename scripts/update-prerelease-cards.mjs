#!/usr/bin/env node
// Daily data sync step: keep data/engine-repro/prerelease-cards.json (the pre-release cards the main answer
// recognises by name, scripts/lib/prerelease-cards.mjs) in step with the live engine's card pool. It runs after
// the card-number map step (update-cid-passcode-map.mjs), because a card the map reaches is an official card
// and leaves the list.
//
//   ENGINE_REPRO_URL=https://... node scripts/update-prerelease-cards.mjs [--force] [--dry-run]
//
// 1. GET <ENGINE_REPRO_URL>/health (needs no secret): the commits of the card pool the live engine runs, and
//    the commit of the engine repository it was built from.
// 2. Nothing to do when the list was made from that pool and the map reaches the same pre-release numbers as
//    then (--force: always rebuild).
// 3. The engine's card databases are read from the engine repository on GitHub at that commit
//    (scripts/lib/engine-repo-pool.mjs), merged the way the engine build merges them, with the engine's fixes.
//    There is no second source: when GitHub cannot be read, the step fails and the list stays as it is.
// 4. The list is written only when it changed.
//
// Exit 0: up to date, or rebuilt. Exit 1: the step failed and the file is unchanged. Failures are printed as
// GitHub error annotations and in the step summary; the sync workflow runs this with continue-on-error, so a
// failure here never stops the data sync.
//
// Offline inputs (tests, or a manual run): --health-file, --engine-repo-dir (a checkout of the engine
// repository at the build commit), --map, --out.
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { samePool } from "./lib/cid-passcode-map.mjs";
import { readEnginePool } from "./lib/engine-card-pool.mjs";
import { ENGINE_REPO, applyPoolPatch, enginePoolFromRepo } from "./lib/engine-repo-pool.mjs";
import {
  emptyPrereleaseCardsFile, mappedPrereleaseCodes, prereleaseCardsFile, serializePrereleaseCards, validPrereleaseCardsFile,
} from "./lib/prerelease-cards.mjs";

const HERE = resolve(new URL(".", import.meta.url).pathname, "..");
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

async function liveHealth({ engineUrl, healthFile, attempts }) {
  let health;
  if (healthFile) health = JSON.parse(readFileSync(healthFile, "utf8"));
  else {
    const root = String(engineUrl || "").trim().replace(/\/+$/u, "");
    if (!/^https:\/\//u.test(root)) {
      throw new StepError("engine_url_not_configured",
        "ENGINE_REPRO_URL is not set (GitHub: Settings → Secrets and variables → Actions, same value as on Vercel)");
    }
    // Cloud Run may be starting up: a generous timeout, three attempts
    health = await retry("engine_health", attempts, async () => {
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
  return health;
}

// A file of the engine repository at one commit, from GitHub (public, needs no token).
async function fetchEngineRepoFile(commit, path) {
  const response = await fetch(`https://raw.githubusercontent.com/${ENGINE_REPO}/${commit}/${path}`,
    { redirect: "follow", signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return Buffer.from(await response.arrayBuffer());
}

// The cells of the cards' texts the engine's fixes change (db/patch.json), for the column only this list reads.
function applyTextPatch(cards, patch) {
  for (const [code, cells] of Object.entries(patch?.texts || {})) {
    const card = cards.get(Number(code));
    if (card && typeof cells?.desc === "string") card.text = cells.desc;
  }
  return cards;
}

const nonEmpty = (path) => Boolean(path) && existsSync(path) && statSync(path).size > 0;

export async function updatePrereleaseCards(options) {
  const { outPath, mapPath, force = false, dryRun = false, work } = options;
  const attempts = options.attempts ?? 3;
  if (!nonEmpty(mapPath)) throw new StepError("map_missing", `${mapPath} is missing`);
  const mapFile = JSON.parse(readFileSync(mapPath, "utf8"));
  if (mapFile?.schema !== "ocg-repro-cid-passcode/v1" || !mapFile.map) {
    throw new StepError("map_unreadable", `${mapPath} is not an ocg-repro-cid-passcode/v1 file`);
  }
  let before = null;
  if (nonEmpty(outPath)) {
    before = JSON.parse(readFileSync(outPath, "utf8"));
    if (!validPrereleaseCardsFile(before)) throw new StepError("list_unreadable", `${outPath} is not a pre-release card list this step wrote`);
  }

  const health = await liveHealth({ ...options, attempts });
  const versions = health.versions;
  const mapped = mappedPrereleaseCodes(mapFile.map);
  const poolChanged = !before || !samePool(before.checked_against, versions);
  const mapChanged = !before || JSON.stringify(before.mapped_codes) !== JSON.stringify(mapped);
  const report = { recorded: before?.checked_against ?? null, poolChanged, mapChanged, forced: force,
    cardsBefore: before ? before.cards.length : null };
  if (!poolChanged && !mapChanged && !force) return { ...report, result: "up_to_date", cards: before.cards.length };

  let after;
  if (!versions.prerelease) {
    // the live engine's build has no pre-release layer: it runs none of these cards
    after = emptyPrereleaseCardsFile({ map: mapFile.map, versions });
  } else {
    let pool;
    try {
      const read = options.engineRepoRead
        || (options.engineRepoDir ? async (path) => readFileSync(join(options.engineRepoDir, path))
          : (path) => retry("engine_repo_download", attempts, () => fetchEngineRepoFile(health.build.commit, path)));
      pool = await enginePoolFromRepo({ health, read, dir: join(work, `repo-${Date.now()}`) });
    } catch (error) {
      throw new StepError(error.code || "engine_repo_unusable",
        `the engine repository's archives could not be used (${error.message}); the list is unchanged`);
    }
    const engineCards = applyTextPatch(applyPoolPatch(readEnginePool(pool.cdbPath, pool.prereleaseDir, { withText: true }), pool.patch), pool.patch);
    // a truncated or wrong file must not empty the list (the real pool has some 15,000 cards)
    const minPoolCards = options.minPoolCards ?? 10_000;
    if (engineCards.size < minPoolCards) {
      throw new StepError("engine_database_invalid", `the engine database has only ${engineCards.size} cards`);
    }
    after = prereleaseCardsFile({ engineCards, map: mapFile.map, versions });
    Object.assign(report, { poolCards: engineCards.size, engineCommit: pool.commit });
  }
  const names = (file) => new Map((file?.cards || []).map((card) => [card.code, card.name]));
  const old = names(before), now = names(after);
  Object.assign(report, { live: after.checked_against, cards: after.cards.length,
    added: [...now].filter(([code]) => !old.has(code)).map(([, name]) => name),
    removed: [...old].filter(([code]) => !now.has(code)).map(([, name]) => name) });
  const text = serializePrereleaseCards(after);
  if (before && text === serializePrereleaseCards(before)) return { ...report, result: "rebuilt_no_change" };
  if (dryRun) return { ...report, result: "would_write" };
  const tmp = `${outPath}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, outPath);
  return { ...report, result: "written" };
}

export function summaryLines(outcome, error) {
  if (error) {
    return ["### 先行卡名单：自动更新失败", "", `- 原因（${error.code || "error"}）：${error.message}`,
      "- 名单没有改动；数据同步照常进行。", ""];
  }
  const what = {
    up_to_date: "已是最新，不需要重建",
    rebuilt_no_change: "重建后与现有名单相同，没有改动",
    would_write: "（试运行）会写入新的名单",
    written: "已重建并写入，随本次同步提交",
  }[outcome.result];
  const list = (names) => `${names.length} 张${names.length ? `（${names.slice(0, 12).map((name) => `「${name}」`).join("、")}${names.length > 12 ? " 等" : ""}）` : ""}`;
  return ["### 先行卡名单", "", `- ${what}`, `- 名单里现有 ${outcome.cards} 张先行卡`,
    ...(outcome.live ? [`- 线上卡池：${outcome.live}`] : []),
    ...(outcome.engineCommit ? [`- 卡库来源：引擎仓库 ${ENGINE_REPO} 在 GitHub 上的源码包（提交 ${outcome.engineCommit.slice(0, 7)}）`] : []),
    ...(outcome.added ? [`- 新增 ${list(outcome.added)}；移出 ${list(outcome.removed)}`] : []), ""];
}

async function main() {
  const { values: args } = parseArgs({ options: {
    "engine-url": { type: "string" }, "health-file": { type: "string" }, "engine-repo-dir": { type: "string" },
    force: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false },
    map: { type: "string", default: join(HERE, "data", "engine-repro", "cid-passcode-map.json") },
    out: { type: "string", default: join(HERE, "data", "engine-repro", "prerelease-cards.json") },
  } });
  const work = mkdtempSync(join(tmpdir(), "prerelease-cards-"));
  let outcome = null, failure = null;
  try {
    outcome = await updatePrereleaseCards({ outPath: args.out, mapPath: args.map, force: args.force, dryRun: args["dry-run"], work,
      healthFile: args["health-file"], engineUrl: args["engine-url"] ?? process.env.ENGINE_REPRO_URL,
      engineRepoDir: args["engine-repo-dir"] });
    console.log(JSON.stringify(outcome, null, 1));
  } catch (error) {
    failure = error;
    // GitHub shows this as an error annotation on the run; the message never contains the engine address
    console.log(`::error title=pre-release card list::${String(error.message).replace(/\r?\n/gu, " ")}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryLines(outcome, failure).join("\n"));
  process.exitCode = failure ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
