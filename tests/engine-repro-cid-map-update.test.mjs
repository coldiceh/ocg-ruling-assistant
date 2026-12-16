import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  checkedAgainstText, cidMapContent, compareCidMaps, parseCheckedAgainst, samePool, serializeCidPasscodeMap, unseenCids,
} from "../scripts/lib/cid-passcode-map.mjs";
import { prereleaseGroups } from "../scripts/lib/engine-card-pool.mjs";
import { ENGINE_REPO, applyPoolPatch, readTarGz } from "../scripts/lib/engine-repo-pool.mjs";
import { summaryLines, updateCidPasscodeMap } from "../scripts/update-cid-passcode-map.mjs";

const readWorkflow = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
const LIVE = { core: "ba5fb41c07d1141d610e2f852d634a9cd45303ca", scripts: "d9b3e876f8d38cd3793c8e9f2eacf17329fe6470",
  database: "91d921597cbef26a8acccc6e07921989b3829b6d", lua: "5.4.8", sha256: { "cards.cdb": "x" } };
const OLD = { core: "3209cd8b57", scripts: "b83db1c0aa", database: "02e589f0bb" };
const YAML_COMMIT = "420833b8f5b5d0903f457213a566447f79b4ae10";
const monster = { type: 0x21, atk: 1800, def: 1600, level: 4, race: 0x1, attribute: 0x1 };

test("the version a map was checked against: written and read back the same way", () => {
  const text = checkedAgainstText(LIVE);
  assert.equal(text, "ocg-ruling-engine card pool (core ba5fb41 scripts d9b3e87 database 91d9215)");
  assert.deepEqual(parseCheckedAgainst(text), { core: "ba5fb41", scripts: "d9b3e87", database: "91d9215" });
  assert.equal(samePool(text, LIVE), true);
  // a file written while the engine service lived in ocg-sim-core names the same pool
  assert.equal(samePool("ocg-sim-core card pool (core ba5fb41 scripts d9b3e87 database 91d9215)", LIVE), true);
  assert.equal(samePool(text, { ...LIVE, database: "02e589f0bb" }), false, "another database commit");
  assert.equal(samePool(text, { ...LIVE, prerelease: "16afb08aaa" }), false, "a pre-release layer is another pool");
  assert.equal(samePool("ocg-sim-core card pool (core ba5fb41 scripts d9b3e87 database 91d9215 prerelease 16afb08)", LIVE), false);
  for (const bad of ["", "something else", "ocg-sim-core card pool ()", "ocg-ruling-engine card pool (core)",
    "ocg-ruling-engine card pool (core ba5fb41 core ba5fb41)", "ocg-sim-core card pool (lua 5.4.8)",
    "another-engine card pool (core ba5fb41)"]) {
    assert.equal(parseCheckedAgainst(bad), null, bad);
    assert.equal(samePool(bad, LIVE), false, bad);
  }
});

test("the real map file: its layout round-trips byte for byte and it names the pool it was built against", () => {
  const raw = readFileSync(new URL("../data/engine-repro/cid-passcode-map.json", import.meta.url), "utf8");
  const file = JSON.parse(raw);
  assert.equal(serializeCidPasscodeMap(file), raw);
  assert.ok(parseCheckedAgainst(file.checked_against), file.checked_against);
});

test("unseen CIDs and the entry comparison", () => {
  const file = { map: { 1: 11, 2: 22 }, unmapped: { no_source: [3], conflict: [[4, 44, 45]], not_in_cdb: [[5, 0]] } };
  assert.deepEqual(unseenCids(["1", 2, 3, 4, 5, 6, "7", -8, "x"], file), [6, 7]);
  assert.deepEqual(compareCidMaps({ 1: 11, 2: 22, 3: 33 }, { 1: 11, 2: 23, 4: 44 }),
    { added: [[4, 44]], changed: [[2, 22, 23]], removed: [[3, 33]] });
});

// A small world: an engine card pool (a real SQLite cards.cdb), ygocdb and yaml-yugi files, data/cards.json
// and a map built against it. Returns paths and a function to run the step with offline inputs.
function world({ cids = [1, 2], ygocdb, yamlYugi, pool, map, checkedAgainst = checkedAgainstText(LIVE) }) {
  const dir = mkdtempSync(join(tmpdir(), "cid-map-test-"));
  const cdb = join(dir, "cards.cdb");
  const db = new DatabaseSync(cdb);
  db.exec("create table datas (id integer primary key, alias integer, type integer, atk integer, def integer, level integer, race integer, attribute integer)");
  db.exec("create table texts (id integer primary key, name text)");
  for (const [code, name, data = monster] of pool) {
    db.prepare("insert into datas values (?, 0, ?, ?, ?, ?, ?, ?)").run(code, data.type, data.atk, data.def, data.level, data.race, data.attribute);
    db.prepare("insert into texts values (?, ?)").run(code, name);
  }
  db.close();
  const write = (name, value) => { const path = join(dir, name); writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value)); return path; };
  const ygocdbPath = write("ygocdb.json", ygocdb);
  const yamlPath = write("yaml-yugi.json", yamlYugi);
  const yamlSha = createHash("sha256").update(readFileSync(yamlPath)).digest("hex");
  const mapFile = { schema: "ocg-repro-cid-passcode/v1",
    sources: { ygocdb: { url: "https://ygocdb.com/api/v0/cards.zip", fetched: "2026-11-30", cards_json_sha256: "old" },
      yaml_yugi: { repo: "DawnbrandBots/yaml-yugi", commit: YAML_COMMIT, file: "cards.json", sha256: yamlSha } },
    checked_against: checkedAgainst, ...map };
  const mapPath = write("map.json", serializeCidPasscodeMap(mapFile));
  const cardsPath = write("cards.json", { records: cids.map((id) => ({ id: String(id) })) });
  const run = (health = { ok: true, versions: LIVE }, extra = {}) => updateCidPasscodeMap({ mapPath, cardsPath, work: dir,
    today: "2026-12-02", healthFile: write("health.json", health), ygocdbPath, yamlYugiPath: yamlPath, engineCdbPath: cdb,
    yamlYugiCommit: YAML_COMMIT, minPoolCards: 1, ...extra });
  return { dir, mapPath, run, read: () => readFileSync(mapPath, "utf8") };
}

const base = {
  ygocdb: { a: { cid: 1, id: 1001, cn_name: "甲", data: monster }, b: { cid: 2, id: 1002, cn_name: "乙", data: monster },
    c: { cid: 3, id: 1003, cn_name: "丙", data: monster } },
  yamlYugi: [{ konami_id: 1, password: 1001 }],
  pool: [[1001, "甲"], [1002, "乙"]],
  map: { counts: { ruling_assistant_cids: 2, mapped: 2, both: 1, ygocdb_only: 1, yaml_yugi_only: 0, no_source: 0, conflict: 0,
    not_in_cdb: 0, by_name: 0 }, unmapped: { no_source: [], conflict: [], not_in_cdb: [] }, by_name: [], map: { 1: 1001, 2: 1002 } },
};

test("the same pool and no new cards: nothing is fetched or written", async () => {
  const w = world({ ...base });
  const before = w.read();
  const out = await w.run(undefined, { ygocdbPath: "/nonexistent", yamlYugiPath: "/nonexistent", engineCdbPath: "/nonexistent" });
  assert.equal(out.result, "up_to_date");
  assert.equal(w.read(), before);
});

test("forced against the same pool and inputs: rebuilt, identical, the file is not touched", async () => {
  const w = world({ ...base });
  const before = w.read();
  const out = await w.run(undefined, { force: true });
  assert.equal(out.result, "rebuilt_no_change");
  assert.equal(w.read(), before);
});

test("the recorded pool is older than the live one: rebuilt against the live pool, existing entries kept", async () => {
  const w = world({ ...base, checkedAgainst: checkedAgainstText(OLD) });
  const out = await w.run();
  assert.equal(out.result, "written");
  assert.deepEqual([out.poolChanged, out.added, out.changed, out.removed], [true, 0, 0, 0]);
  const after = JSON.parse(w.read());
  assert.equal(after.checked_against, checkedAgainstText(LIVE));
  assert.deepEqual(after.map, base.map.map);
  assert.equal(after.sources.ygocdb.fetched, "2026-12-02", "a different ygocdb file gets today's date");
  // running again is a no-op
  assert.equal((await w.run()).result, "up_to_date");
});

test("data/cards.json gains a card the live pool has: rebuilt with the new entry", async () => {
  const w = world({ ...base, cids: [1, 2, 3], pool: [...base.pool, [1003, "丙"]] });
  const out = await w.run();
  assert.equal(out.result, "written");
  assert.deepEqual([out.poolChanged, out.unseenCids, out.added], [false, 1, 1]);
  assert.deepEqual(out.addedEntries, [[3, 1003]]);
  assert.equal(JSON.parse(w.read()).map["3"], 1003);
});

test("a new card the pool does not have yet is listed as unmapped, so the next day does not rebuild again", async () => {
  const w = world({ ...base, cids: [1, 2, 3] });
  const out = await w.run();
  assert.equal(out.result, "written");
  assert.deepEqual(JSON.parse(w.read()).unmapped.not_in_cdb, [[3, 1003]]);
  assert.equal((await w.run()).result, "up_to_date");
});

test("a rebuild that would change or drop an existing entry writes nothing and fails", async () => {
  const changed = world({ ...base, checkedAgainst: checkedAgainstText(OLD),
    ygocdb: { ...base.ygocdb, b: { cid: 2, id: 2002, cn_name: "乙", data: monster } }, pool: [...base.pool, [2002, "乙二"]] });
  const before = changed.read();
  await assert.rejects(changed.run(), (error) => error.code === "existing_entries_would_change"
    && /change 1 and drop 0/u.test(error.message) && /2→1002→2002/u.test(error.message));
  assert.equal(changed.read(), before);
  const dropped = world({ ...base, checkedAgainst: checkedAgainstText(OLD), pool: [[1001, "甲"]] });
  await assert.rejects(dropped.run(), (error) => error.code === "existing_entries_would_change" && /drop 1/u.test(error.message));
});

test("failures that leave the map unchanged: no engine address, a bad health answer", async () => {
  const w = world({ ...base, checkedAgainst: checkedAgainstText(OLD) });
  const before = w.read();
  await assert.rejects(w.run(undefined, { healthFile: undefined, engineUrl: "" }), { code: "engine_url_not_configured" });
  await assert.rejects(w.run({ ok: false }), { code: "engine_health_invalid" });
  await assert.rejects(w.run({ ok: true, versions: { ...LIVE, database: "91d9215" } }), { code: "engine_health_invalid" });
  await assert.rejects(w.run({ ok: true, versions: { ...LIVE, prerelease: "16afb08" } }), { code: "engine_health_invalid" });
  assert.equal(w.read(), before);
});

// a pre-release database as the pre-release repository has them: datas and texts with these rows
function preCdb(dir, name, rows) {
  const db = new DatabaseSync(join(dir, name));
  db.exec("create table datas (id integer primary key, alias integer, type integer, atk integer, def integer, level integer, race integer, attribute integer)");
  db.exec("create table texts (id integer primary key, name text)");
  for (const [code, cardName, data = monster] of rows) {
    db.prepare("insert into datas values (?, 0, ?, ?, ?, ?, ?, ?)").run(code, data.type, data.atk, data.def, data.level, data.race, data.attribute);
    db.prepare("insert into texts values (?, ?)").run(code, cardName);
  }
  db.close();
}

test("pre-release databases: the release files first one wins, test-update files last, script-fix files left out", () => {
  assert.deepEqual(prereleaseGroups(["test-update-fusion.cdb", "b.cdb", "script-fix.cdb", "test-update.cdb", "A.cdb", "x.conf"]),
    { release: ["A.cdb", "b.cdb"], update: ["test-update.cdb", "test-update-fusion.cdb"] });
});

test("a pool with MyCard's pre-release cards: a released card MyCard has only as a pre-release card is mapped by name", async () => {
  const PRE = "73b04c7999386dd8f833e2302c7f2df074752670";
  const w = world({ ...base, cids: [1, 2, 3], checkedAgainst: checkedAgainstText(OLD) });
  const pre = mkdtempSync(join(tmpdir(), "cid-map-pre-"));
  preCdb(pre, "PACK.cdb", [[100000003, "丙"]]);
  preCdb(pre, "script-fix.cdb", [[100000003, "丁"]]);   // not part of the pool: the name stays 丙
  const out = await w.run({ ok: true, versions: { ...LIVE, prerelease: PRE } }, { prereleaseDir: pre });
  assert.equal(out.result, "written");
  const after = JSON.parse(w.read());
  assert.equal(after.map["3"], 100000003);
  assert.equal(after.checked_against, checkedAgainstText({ ...LIVE, prerelease: PRE }));
  assert.equal((await w.run({ ok: true, versions: { ...LIVE, prerelease: PRE } }, { prereleaseDir: pre })).result, "up_to_date");
});

test("the map's yaml-yugi commit must still be the file the map recorded", async () => {
  const w = world({ ...base, checkedAgainst: checkedAgainstText(OLD) });
  const file = JSON.parse(w.read());
  file.sources.yaml_yugi.sha256 = "0".repeat(64);
  writeFileSync(w.mapPath, serializeCidPasscodeMap(file));
  await assert.rejects(w.run(), { code: "yaml_yugi_checksum_mismatch" });
});

test("a database that is too small to be the engine's pool is refused", async () => {
  const w = world({ ...base, checkedAgainst: checkedAgainstText(OLD) });
  await assert.rejects(w.run(undefined, { minPoolCards: 3 }), { code: "engine_database_invalid" });
});

test("only the download metadata differing is not a change", () => {
  const a = { schema: "s", sources: { ygocdb: { fetched: "2026-11-30" } }, checked_against: "c", counts: {}, unmapped: {}, by_name: [], map: { 1: 2 } };
  assert.equal(cidMapContent(a), cidMapContent({ ...a, sources: { ygocdb: { fetched: "2026-12-02" } } }));
  assert.notEqual(cidMapContent(a), cidMapContent({ ...a, checked_against: "d" }));
});

test("the daily sync rebuilds the map after the card sync, tolerates its failure, and commits it with the data", () => {
  const workflow = readWorkflow("sync-data.yml");
  const step = (name) => workflow.match(new RegExp(`- name: ${name}[\\s\\S]*?(?=\\n\\s+- name:)`, "u"))?.[0] || "";
  const mapStep = step("Rebuild the engine card-number map when the live engine's card pool changed");
  assert.ok(mapStep, "map step present");
  assert.ok(workflow.indexOf(step("Sync YGOResources snapshot")) < workflow.indexOf(mapStep), "after data/cards.json is synced");
  assert.ok(workflow.indexOf(mapStep) < workflow.indexOf(step("Commit snapshot changes")), "before the snapshot commit");
  assert.match(mapStep, /continue-on-error: true/u);
  assert.match(mapStep, /if: steps\.restore\.outputs\.resumed != 'true'/u);
  assert.match(mapStep, /ENGINE_REPRO_URL: \$\{\{ secrets\.ENGINE_REPRO_URL \}\}/u);
  assert.match(mapStep, /BAIGE_CARDS_JSON: \$\{\{ steps\.baige\.outputs\.path \|\| '' \}\}/u);
  assert.match(mapStep, /node scripts\/update-cid-passcode-map\.mjs --ygocdb "\$BAIGE_CARDS_JSON"/u);
  const publication = readFileSync(new URL("../scripts/publish-synced-snapshot.sh", import.meta.url), "utf8");
  assert.match(publication, /^git add -u -- data$/mu, "a modified data/engine-repro/cid-passcode-map.json is committed");
});

// ---- the live engine's databases from the engine repository on GitHub ----

// a .tar.gz as the engine repository's build/vendor has them: [[name, Buffer, type?], ...]
function tarGz(entries) {
  const blocks = [];
  for (const [name, body, type = "0"] of entries) {
    const header = Buffer.alloc(512);
    const cut = name.length > 100 ? name.lastIndexOf("/", 155) : -1;   // a long name goes into prefix + name
    header.write(cut < 0 ? name : name.slice(cut + 1), 0, 100, "utf8");
    if (cut >= 0) header.write(name.slice(0, cut), 345, 155, "utf8");
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write(type, 156);
    header.write("ustar\u000000", 257);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

test("a source archive is read file by file, with pax and prefixed names", () => {
  const pax = Buffer.from("30 path=db/prerelease/LONG.cdb\n");
  const deep = `${"d".repeat(60)}/${"e".repeat(60)}/file.cdb`;
  const files = readTarGz(tarGz([["db/cards.cdb", Buffer.from("cards")], ["x", pax, "x"], ["short", Buffer.from("long")],
    ["script/c1.lua", Buffer.alloc(600, 97)], ["dir/", Buffer.alloc(0), "5"], [deep, Buffer.from("deep")]]));
  assert.deepEqual([...files.keys()], ["db/cards.cdb", "db/prerelease/LONG.cdb", "script/c1.lua", deep]);
  assert.equal(files.get("db/cards.cdb").toString(), "cards");
  assert.equal(files.get("db/prerelease/LONG.cdb").toString(), "long");
  assert.equal(files.get("script/c1.lua").length, 600);
  assert.equal(files.get(deep).toString(), "deep");
  assert.throws(() => readTarGz(gzipSync(Buffer.concat([Buffer.alloc(124, 65), Buffer.from("77777777777\0"), Buffer.alloc(376, 1)]))));
});

test("the fixes' cells of cards.cdb are applied to the columns the map reads", () => {
  const cards = new Map([[1, { alias: 0, name: "旧名", data: { ...monster } }], [2, { alias: 0, name: "乙", data: { ...monster } }]]);
  applyPoolPatch(cards, { texts: { 1: { name: "新名", str1: "x" }, 9: { name: "不在卡池" } }, datas: { 2: { alias: 1, atk: 2000 } } });
  assert.equal(cards.get(1).name, "新名");
  assert.deepEqual([cards.get(2).alias, cards.get(2).data.atk, cards.get(2).data.def], [1, 2000, 1600]);
  assert.equal(cards.has(9), false);
  assert.equal(applyPoolPatch(cards, null), cards);
});

const BUILD = "005053528908d74617edf714961aa85fb59b51b6";
const PRE = "fa71558ed4b84dce62a5b6e76214f8c05bed1663";
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

// The engine repository at the build commit: versions.json, the profile, archives.json and the archives.
//   cdb  the stable cards.cdb file; pre  { "PACK.cdb": rows }; changes  what to break
function engineRepo(cdb, pre, { pinnedDatabase = LIVE.database, corrupt = false, patch = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cid-map-repo-"));
  for (const [name, rows] of Object.entries(pre)) preCdb(dir, name, rows);
  const cards = readFileSync(cdb);
  const layers = {
    "stable-base-x": tarGz([["db/cards.cdb", cards], ["db/strings.conf", Buffer.from("!setname 1 x")], ["script/c1001.lua", Buffer.from("--")]]),
    "prerelease-x": tarGz([...Object.keys(pre).map((name) => [`db/prerelease/${name}`, readFileSync(join(dir, name))]),
      ["db/prerelease/layers.json", Buffer.from("{}")], ["script/c100000003.lua", Buffer.from("--")]]),
    "fixes-x": tarGz([["script/c1001.lua", Buffer.from("-- fixed")], ...(patch ? [["db/patch.json", Buffer.from(JSON.stringify(patch))]] : [])]),
  };
  const files = new Map([
    ["build/versions.json", Buffer.from(JSON.stringify({ database: { commit: pinnedDatabase, sha256: { "locales/zh-CN/cards.cdb": sha(cards) } },
      prerelease: { commit: PRE } }))],
    ["build/profiles/prerelease/profile.json", Buffer.from(JSON.stringify({ layers: Object.keys(layers), remove: [] }))],
    ["build/profiles/archives.json", Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(layers).map(([name, data]) =>
      [name, { file: `${name}.tar.gz`, sha256: sha(data) }]))))],
    ...Object.entries(layers).map(([name, data]) => [`build/vendor/${name}.tar.gz`, corrupt ? Buffer.concat([data, Buffer.from("x")]) : data]),
  ]);
  const asked = [];
  return { asked, read: async (path) => { asked.push(path); if (!files.has(path)) throw new Error(`HTTP 404 for ${path}`); return files.get(path); } };
}
const liveHealth = { ok: true, build: { commit: BUILD }, versions: { ...LIVE, prerelease: PRE, profile: "prerelease" } };
const noMycard = { database: () => { throw new Error("MyCard's server was asked"); }, prerelease: () => { throw new Error("MyCard's server was asked"); } };

test("the databases come from the engine repository at the commit the live engine was built from", async () => {
  const w = world({ ...base, cids: [1, 2, 3], checkedAgainst: checkedAgainstText(OLD) });
  const repo = engineRepo(join(w.dir, "cards.cdb"), { "PACK.cdb": [[100000003, "丙"]], "script-fix.cdb": [[100000003, "丁"]] });
  const out = await w.run(liveHealth, { engineCdbPath: undefined, engineRepoRead: repo.read, mycardFetch: noMycard, attempts: 1 });
  assert.equal(out.result, "written");
  assert.deepEqual(out.poolSource, { from: "engine_repo", repo: ENGINE_REPO, commit: BUILD });
  const after = JSON.parse(w.read());
  assert.equal(after.map["3"], 100000003, "the pre-release card is in the pool");
  assert.deepEqual([after.map["1"], after.map["2"]], [1001, 1002]);
  assert.equal(after.checked_against, checkedAgainstText(liveHealth.versions));
  assert.deepEqual(repo.asked.slice(0, 3), ["build/versions.json", "build/profiles/prerelease/profile.json", "build/profiles/archives.json"]);
  assert.match(summaryLines(out).join("\n"), /卡库来源：引擎仓库 coldiceh\/ocg-ruling-engine 在 GitHub 上的源码包（提交 0050535）/u);
  assert.equal((await w.run(liveHealth, { engineCdbPath: undefined, engineRepoRead: repo.read, mycardFetch: noMycard, attempts: 1 })).result, "up_to_date");
});

test("when the engine repository cannot be used, MyCard's repositories are, and the reason is reported", async () => {
  const cases = [
    ["no build commit", { ...liveHealth, build: undefined }, {}, /names no build commit/u],
    ["another pool pinned at that commit", liveHealth, { pinnedDatabase: "0".repeat(40) }, /pins database 0000000, the live engine runs 91d9215/u],
    ["an archive that is not the recorded file", liveHealth, { corrupt: true }, /stable-base-x\.tar\.gz is not the file archives\.json records/u],
  ];
  for (const [label, health, broken, reason] of cases) {
    const w = world({ ...base, cids: [1, 2, 3], checkedAgainst: checkedAgainstText(OLD) });
    const cdb = join(w.dir, "cards.cdb");
    const pre = mkdtempSync(join(tmpdir(), "cid-map-pre-"));
    preCdb(pre, "PACK.cdb", [[100000003, "丙"]]);
    const repo = engineRepo(cdb, { "PACK.cdb": [[100000003, "丙"]] }, broken);
    const fetched = [];
    const mycardFetch = { database: (commit, dir) => { fetched.push(["database", commit]); copyFileSync(cdb, `${dir}.cdb`); return `${dir}.cdb`; },
      prerelease: (commit) => { fetched.push(["prerelease", commit]); return pre; } };
    const out = await w.run(health, { engineCdbPath: undefined, engineRepoRead: repo.read, mycardFetch, attempts: 1 });
    assert.equal(out.result, "written", label);
    assert.equal(out.poolSource.from, "mycard", label);
    assert.match(out.poolSource.fallbackReason, reason, label);
    assert.deepEqual(fetched, [["database", LIVE.database], ["prerelease", PRE]], label);
    assert.equal(JSON.parse(w.read()).map["3"], 100000003, label);
    assert.match(summaryLines(out).join("\n"), /卡库来源：萌卡仓库 code\.moenext\.com（引擎仓库的源码包没用上：/u, label);
  }
});

test("neither source answers: the step fails with both reasons and the map is unchanged", async () => {
  const w = world({ ...base, cids: [1, 2, 3], checkedAgainst: checkedAgainstText(OLD) });
  const before = w.read();
  const refused = () => { throw new Error("The requested URL returned error: 403"); };
  await assert.rejects(w.run(liveHealth, { engineCdbPath: undefined, engineRepoRead: async (path) => { throw new Error(`HTTP 500 for ${path}`); },
    mycardFetch: { database: refused, prerelease: refused }, attempts: 1 }),
  (error) => error.code === "engine_database_fetch_failed" && /returned error: 403/u.test(error.message)
    && /engine repository's archives could not be used: HTTP 500 for build\/versions\.json/u.test(error.message));
  assert.equal(w.read(), before);
  assert.match(summaryLines(null, Object.assign(new Error("x"), { code: "engine_database_fetch_failed" })).join("\n"), /自动重建失败/u);
});
