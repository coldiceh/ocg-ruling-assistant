// The live engine's card databases, taken from the engine repository on GitHub instead of MyCard's server.
//
// github.com/coldiceh/ocg-ruling-engine keeps every source the engine is built from as archives in
// build/vendor (build/profiles/archives.json names them and their sha256; build/profiles/<profile>/profile.json
// lists the layers of one build, later layers replacing files of earlier ones; build/versions.json has the
// MyCard commits they were made from). The engine's GET /health reports the commit it was built from
// (build.commit) and its profile, so the same files the live engine runs can be read from that commit:
//   db/cards.cdb          MyCard's zh-CN cards.cdb at versions.database
//   db/prerelease/*.cdb   the pre-release repository's root databases at versions.prerelease (when carried)
//   db/patch.json         cells of cards.cdb the engine's fixes change (applied by the engine build)
// code.moenext.com refuses GitHub's runners on some days (HTTP 403 on 2026-12-12 and 12-14, for the engine
// repository's own sync and for this map alike); GitHub serving GitHub does not depend on it.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

export const ENGINE_REPO = "coldiceh/ocg-ruling-engine";
const FULL_COMMIT = /^[0-9a-f]{40}$/u;
const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const LAYER_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/u;
const PRERELEASE_CDB = /^db\/prerelease\/([^/]+\.cdb)$/u;
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// The regular files of a .tar.gz as name -> Buffer (ustar, with pax and GNU long names).
export function readTarGz(buffer) {
  const tar = gunzipSync(buffer);
  const files = new Map();
  let longName = null;
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, length) => {
      const raw = header.subarray(start, start + length);
      const end = raw.indexOf(0);
      return raw.subarray(0, end < 0 ? length : end).toString("utf8");
    };
    const size = Number.parseInt(field(124, 12).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + 512 + size > tar.length) throw new Error("not a tar archive this reader understands");
    const type = header[156] ? String.fromCharCode(header[156]) : "0";
    const body = tar.subarray(offset + 512, offset + 512 + size);
    if (type === "x") {
      longName = /(?:^|\n)\d+ path=([^\n]*)\n/u.exec(body.toString("utf8"))?.[1] ?? null;
    } else if (type === "L") {
      longName = body.toString("utf8").replace(/\0+$/u, "");
    } else {
      const prefix = field(345, 155);
      const name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
      longName = null;
      if (type === "0" || type === "7") files.set(name, Buffer.from(body));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

// Writes the card databases of the engine build `health` describes into `dir` and returns
//   { cdbPath, prereleaseDir, patch, commit }
// `read(path)` returns the bytes of a file of the engine repository at health.build.commit.
// Every mismatch throws: the caller then takes the databases from MyCard's repositories instead.
export async function enginePoolFromRepo({ health, read, dir }) {
  const versions = health?.versions || {};
  const commit = String(health?.build?.commit || "");
  if (!FULL_COMMIT.test(commit)) throw new Error("the engine's /health names no build commit");
  const profile = String(versions.profile || "");
  if (!PROFILE_NAME.test(profile)) throw new Error("the engine's /health names no build profile");
  const json = async (path) => JSON.parse((await read(path)).toString("utf8"));

  // the repository at that commit must pin the card pool the live engine reports
  const pinned = await json("build/versions.json");
  for (const key of ["database", ...(versions.prerelease ? ["prerelease"] : [])]) {
    if (pinned?.[key]?.commit !== versions[key]) {
      throw new Error(`build/versions.json at ${commit.slice(0, 7)} pins ${key} ${String(pinned?.[key]?.commit).slice(0, 7)}, the live engine runs ${String(versions[key]).slice(0, 7)}`);
    }
  }
  const config = await json(`build/profiles/${profile}/profile.json`);
  const archives = await json("build/profiles/archives.json");
  if (!Array.isArray(config?.layers) || !config.layers.length) throw new Error(`profile ${profile} lists no layers`);

  // the build's files: each layer in order, later ones replacing earlier ones, then the removals
  const files = new Map();
  for (const layer of config.layers) {
    const spec = archives?.[layer];
    if (!spec || !LAYER_FILE.test(String(spec.file || "")) || !/^[0-9a-f]{64}$/u.test(String(spec.sha256 || ""))) {
      throw new Error(`build/profiles/archives.json has no usable entry for layer ${layer}`);
    }
    const data = await read(`build/vendor/${spec.file}`);
    if (sha256(data) !== spec.sha256) throw new Error(`build/vendor/${spec.file} is not the file archives.json records`);
    for (const [name, body] of readTarGz(data)) if (name.startsWith("db/")) files.set(name, body);
  }
  for (const name of config.remove || []) files.delete(name);

  const cards = files.get("db/cards.cdb");
  if (!cards) throw new Error(`profile ${profile} has no db/cards.cdb`);
  const recorded = pinned?.database?.sha256?.["locales/zh-CN/cards.cdb"];
  if (recorded && sha256(cards) !== recorded) throw new Error("db/cards.cdb is not the file build/versions.json records");
  mkdirSync(dir, { recursive: true });
  const cdbPath = join(dir, "cards.cdb");
  writeFileSync(cdbPath, cards);

  let prereleaseDir = null;
  if (versions.prerelease) {
    prereleaseDir = join(dir, "pre");
    mkdirSync(prereleaseDir, { recursive: true });
    let count = 0;
    for (const [name, body] of files) {
      const file = PRERELEASE_CDB.exec(name)?.[1];
      if (!file) continue;
      writeFileSync(join(prereleaseDir, file), body);
      count += 1;
    }
    if (!count) throw new Error(`profile ${profile} carries no pre-release databases`);
  }
  const patch = files.has("db/patch.json") ? JSON.parse(files.get("db/patch.json").toString("utf8")) : null;
  return { cdbPath, prereleaseDir, patch, commit };
}

// The cells of cards.cdb the engine's fixes change (db/patch.json: { datas | texts: { "<id>": { column: value } } }),
// for the columns the map reads. A row the pool does not have is left alone, as the engine build would refuse it.
export function applyPoolPatch(cards, patch) {
  for (const [code, cells] of Object.entries(patch?.texts || {})) {
    const card = cards.get(Number(code));
    if (card && typeof cells?.name === "string") card.name = cells.name;
  }
  for (const [code, cells] of Object.entries(patch?.datas || {})) {
    const card = cards.get(Number(code));
    if (!card || !cells) continue;
    if (typeof cells.alias === "number") card.alias = cells.alias;
    for (const key of ["type", "atk", "def", "level", "race", "attribute"]) {
      if (typeof cells[key] === "number") card.data[key] = cells[key];
    }
  }
  return cards;
}
