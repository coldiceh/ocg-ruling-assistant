import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { checkedAgainstText, parseCheckedAgainst } from "../scripts/lib/cid-passcode-map.mjs";
import {
  buildPrereleaseCards, mappedPrereleaseCodes, prereleaseCard, serializePrereleaseCards, validPrereleaseCardsFile,
} from "../scripts/lib/prerelease-cards.mjs";
import { summaryLines, updatePrereleaseCards } from "../scripts/update-prerelease-cards.mjs";

const BUILD = "005053528908d74617edf714961aa85fb59b51b6";
const PRE = "fa71558ed4b84dce62a5b6e76214f8c05bed1663";
const VERSIONS = { core: "ba5fb41c07d1141d610e2f852d634a9cd45303ca", scripts: "d9b3e876f8d38cd3793c8e9f2eacf17329fe6470",
  database: "ef50f8297cbef26a8acccc6e07921989b3829b6d", prerelease: PRE, profile: "prerelease" };
const HEALTH = { ok: true, build: { commit: BUILD }, versions: VERSIONS };
const monster = { type: 0x21, atk: 0, def: 3000, level: 8, race: 0x2000000, attribute: 0x1 };
const card = (name, text, data = monster, alias = 0) => ({ name, alias, data, text });

test("a card of the list: the printed data in the words the engine uses, and the text", () => {
  assert.deepEqual(prereleaseCard(101308014, card("皮呐·噗尼克", "①：一。  \r\n②：二。\r\n")),
    { code: 101308014, name: "皮呐·噗尼克", types: ["怪兽", "效果"], attribute: "地", race: "幻想魔", level: 8, atk: 0, def: 3000,
      text: "①：一。\n②：二。" });
  // Link: the rating, the markers (the bits of the DEF field), no DEF
  assert.deepEqual(prereleaseCard(100276004, card("连接怪兽", "文", { type: 0x4000021, atk: 1500, def: 0x44, level: 2, race: 0x100, attribute: 0x1 })),
    { code: 100276004, name: "连接怪兽", types: ["怪兽", "效果", "连接"], attribute: "地", race: "岩石", link: 2, markers: ["左上", "右下"], atk: 1500, text: "文" });
  // Xyz: a rank; Pendulum: the scale is the top byte of the level field; ATK "?" is -2
  assert.deepEqual(prereleaseCard(101308040, card("超量怪兽", "文", { type: 0x800021, atk: -2, def: 0, level: 8, race: 0x2000, attribute: 0x10 })),
    { code: 101308040, name: "超量怪兽", types: ["怪兽", "效果", "超量"], attribute: "光", race: "龙", rank: 8, atk: "?", def: 0, text: "文" });
  assert.deepEqual(prereleaseCard(101308039, card("灵摆怪兽", "文", { type: 0x1002021, atk: 2800, def: 0, level: 0x9090008, race: 0x2000000, attribute: 0x20 })),
    { code: 101308039, name: "灵摆怪兽", types: ["怪兽", "效果", "同调", "灵摆"], attribute: "暗", race: "幻想魔", level: 8, scale: 9, atk: 2800, def: 0, text: "文" });
  assert.deepEqual(prereleaseCard(100264005, card("速攻魔法", "文", { type: 0x10002, atk: 0, def: 0, level: 0, race: 0, attribute: 0 })),
    { code: 100264005, name: "速攻魔法", types: ["魔法", "速攻"], text: "文" });
  // a bit the tables do not name is kept as it is
  assert.equal(prereleaseCard(100000001, card("新种族", "文", { ...monster, race: 0x4000000 })).race, "0x4000000");
});

test("which cards of the pool are on the list", () => {
  const engineCards = new Map([
    [70095154, card("电子龙", "官方卡")],
    [100000002, card("已有官方资料的先行卡", "文")],
    [100000001, card("先行卡甲", "甲的文本")],
    [100000003, card("先行卡甲", "另一个卡图", monster, 100000001)],
    [100000050, card("当作别的卡使用", "文", monster, 100000001)],
    [101308115, card("某衍生物", "由效果特殊召唤。", { ...monster, type: 0x4011 })],
    [100000004, card("没有文本", "  ")],
    [100000005, card("先行魔法", "乙的文本", { type: 0x2, atk: 0, def: 0, level: 0, race: 0, attribute: 0 })],
  ]);
  const built = buildPrereleaseCards({ engineCards, map: { 4007: 70095154, 24072: 100000002 } });
  // an official number, a card the map reaches, an alternative artwork, a token and a card without text are left out;
  // a card "always treated as" another one (alias further than 20 away) is its own card
  assert.deepEqual(built.cards.map((item) => [item.code, item.name]),
    [[100000001, "先行卡甲"], [100000005, "先行魔法"], [100000050, "当作别的卡使用"]]);
  assert.deepEqual(built.mappedCodes, [100000002]);
  assert.deepEqual(mappedPrereleaseCodes({ 1: 5, 2: 100000009, 3: 100000002, 4: 100000009 }), [100000002, 100000009]);
});

test("the file's layout: one card per line, and it reads back the same", () => {
  const file = { schema: "ocg-prerelease-cards/v1", checked_against: checkedAgainstText(VERSIONS), mapped_codes: [100000002],
    cards: [prereleaseCard(100000001, card("甲", "一\n二")), prereleaseCard(100000005, card("乙", "三"))] };
  const text = serializePrereleaseCards(file);
  assert.deepEqual(JSON.parse(text), file);
  assert.equal(text.split("\n").filter((line) => line.startsWith("  {\"code\":")).length, 2);
  assert.equal(serializePrereleaseCards({ ...file, cards: [] }).endsWith(" \"cards\": []\n}\n"), true);
  assert.deepEqual(JSON.parse(serializePrereleaseCards({ ...file, cards: [] })).cards, []);
});

test("the real list: its layout round-trips byte for byte, it names its pool, and every card has a name and a text", () => {
  const raw = readFileSync(new URL("../data/engine-repro/prerelease-cards.json", import.meta.url), "utf8");
  const file = JSON.parse(raw);
  assert.equal(validPrereleaseCardsFile(file), true);
  assert.equal(serializePrereleaseCards(file), raw);
  assert.ok(parseCheckedAgainst(file.checked_against), file.checked_against);
  const map = JSON.parse(readFileSync(new URL("../data/engine-repro/cid-passcode-map.json", import.meta.url), "utf8")).map;
  const official = new Set(Object.values(map));
  for (const item of file.cards) {
    assert.ok(Number.isSafeInteger(item.code) && item.code >= 100_000_000, `card number ${item.code}`);
    assert.ok(item.name && item.text && Array.isArray(item.types) && item.types.length, `card ${item.code}`);
    assert.equal(official.has(item.code), false, `${item.name} is a card the official data has`);
  }
  assert.deepEqual(file.cards.map((item) => item.code), file.cards.map((item) => item.code).sort((a, b) => a - b));
});

// ---- the daily step, against a small engine repository ----

function cdb(path, rows) {
  const db = new DatabaseSync(path);
  db.exec("create table datas (id integer primary key, alias integer, type integer, atk integer, def integer, level integer, race integer, attribute integer)");
  db.exec("create table texts (id integer primary key, name text, desc text)");
  for (const [code, name, text, data = monster, alias = 0] of rows) {
    db.prepare("insert into datas values (?, ?, ?, ?, ?, ?, ?, ?)").run(code, alias, data.type, data.atk, data.def, data.level, data.race, data.attribute);
    db.prepare("insert into texts values (?, ?, ?)").run(code, name, text);
  }
  db.close();
  return readFileSync(path);
}

// a .tar.gz as the engine repository's build/vendor has them: [[name, Buffer], ...]
function tarGz(entries) {
  const blocks = [];
  for (const [name, body] of entries) {
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, "utf8");
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write("0", 156);
    header.write("ustar\u000000", 257);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

// The engine repository at the build commit and a card-number map; `run` runs the step offline.
function world({ stable, pre, patch = null, map = { 1: 1001 }, corrupt = false }) {
  const dir = mkdtempSync(join(tmpdir(), "prerelease-cards-test-"));
  const cards = cdb(join(dir, "cards.cdb"), stable);
  const layers = {
    "stable-base-x": tarGz([["db/cards.cdb", cards]]),
    "prerelease-x": tarGz(Object.entries(pre).map(([name, rows]) => [`db/prerelease/${name}`, cdb(join(dir, name), rows)])),
    "fixes-x": tarGz(patch ? [["db/patch.json", Buffer.from(JSON.stringify(patch))]] : [["script/c1.lua", Buffer.from("--")]]),
  };
  const files = new Map([
    ["build/versions.json", Buffer.from(JSON.stringify({ database: { commit: VERSIONS.database, sha256: { "locales/zh-CN/cards.cdb": sha(cards) } },
      prerelease: { commit: PRE } }))],
    ["build/profiles/prerelease/profile.json", Buffer.from(JSON.stringify({ layers: Object.keys(layers), remove: [] }))],
    ["build/profiles/archives.json", Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(layers).map(([name, data]) =>
      [name, { file: `${name}.tar.gz`, sha256: sha(data) }]))))],
    ...Object.entries(layers).map(([name, data]) => [`build/vendor/${name}.tar.gz`, corrupt ? Buffer.concat([data, Buffer.from("x")]) : data]),
  ]);
  const asked = [];
  const read = async (path) => { asked.push(path); if (!files.has(path)) throw new Error(`HTTP 404 for ${path}`); return files.get(path); };
  const mapPath = join(dir, "map.json");
  const writeMap = (value) => writeFileSync(mapPath, JSON.stringify({ schema: "ocg-repro-cid-passcode/v1", map: value }));
  writeMap(map);
  const outPath = join(dir, "prerelease-cards.json");
  const healthPath = join(dir, "health.json");
  const run = (extra = {}, health = HEALTH) => {
    writeFileSync(healthPath, JSON.stringify(health));
    return updatePrereleaseCards({ outPath, mapPath, work: dir, healthFile: healthPath, engineRepoRead: read, minPoolCards: 1, attempts: 1, ...extra });
  };
  return { asked, run, writeMap, outPath, read: () => readFileSync(outPath, "utf8") };
}

const small = {
  stable: [[1001, "官方卡", "官方卡的文本"]],
  pre: { "PACK.cdb": [[100000001, "先行卡甲", "①：甲。\r\n②：乙。"], [100000002, "先行卡乙", "乙的文本"]],
    "test-update.cdb": [[100000002, "先行卡乙", "乙的新文本"]],
    "script-fix.cdb": [[100000001, "不算数", "不属于卡池"]] },
};

test("the list is made from the engine repository at the commit the live engine was built from", async () => {
  const w = world(small);
  const out = await w.run();
  assert.equal(out.result, "written");
  assert.deepEqual([out.cards, out.added, out.removed, out.engineCommit], [2, ["先行卡甲", "先行卡乙"], [], BUILD]);
  const file = JSON.parse(w.read());
  assert.equal(file.checked_against, checkedAgainstText(VERSIONS));
  // merged like the engine build: the test-update row replaces the release row, script-fix files are not the pool
  assert.deepEqual(file.cards.map((item) => [item.code, item.name, item.text]),
    [[100000001, "先行卡甲", "①：甲。\n②：乙。"], [100000002, "先行卡乙", "乙的新文本"]]);
  assert.match(summaryLines(out).join("\n"), /名单里现有 2 张先行卡[\s\S]*卡库来源：引擎仓库 coldiceh\/ocg-ruling-engine 在 GitHub 上的源码包（提交 0050535）[\s\S]*新增 2 张（「先行卡甲」、「先行卡乙」）；移出 0 张/u);

  // the same pool and the same map: nothing is downloaded or written
  const before = w.read();
  w.asked.length = 0;
  const again = await w.run();
  assert.deepEqual([again.result, again.cards, w.asked.length], ["up_to_date", 2, 0]);
  assert.equal(w.read(), before);
  assert.equal((await w.run({ force: true })).result, "rebuilt_no_change");
  assert.equal(w.read(), before);
});

test("a card the official data gets leaves the list the next day", async () => {
  const w = world(small);
  await w.run();
  w.writeMap({ 1: 1001, 24072: 100000002 });
  const out = await w.run();
  assert.deepEqual([out.result, out.poolChanged, out.mapChanged, out.removed], ["written", false, true, ["先行卡乙"]]);
  const file = JSON.parse(w.read());
  assert.deepEqual([file.cards.map((item) => item.code), file.mapped_codes], [[100000001], [100000002]]);
  // a dry run reports and leaves the file
  w.writeMap({ 1: 1001 });
  const before = w.read();
  assert.equal((await w.run({ dryRun: true })).result, "would_write");
  assert.equal(w.read(), before);
});

test("another pool is another list; the engine's fixes to a text are applied", async () => {
  const w = world({ ...small, patch: { texts: { 100000001: { name: "先行卡甲（改）", desc: "改过的文本" } } } });
  await w.run();
  assert.deepEqual(JSON.parse(w.read()).cards[0], { code: 100000001, name: "先行卡甲（改）", types: ["怪兽", "效果"], attribute: "地",
    race: "幻想魔", level: 8, atk: 0, def: 3000, text: "改过的文本" });
  const other = { ...HEALTH, versions: { ...VERSIONS, scripts: "1".repeat(40) } };
  assert.deepEqual([(await w.run({}, other)).poolChanged, JSON.parse(w.read()).checked_against], [true, checkedAgainstText(other.versions)]);
});

test("an engine without pre-release cards: the list is empty and nothing is downloaded", async () => {
  const w = world(small);
  await w.run();
  w.asked.length = 0;
  const { prerelease: _unused, ...stable } = VERSIONS;
  const out = await w.run({}, { ...HEALTH, versions: { ...stable, profile: "stable" } });
  assert.deepEqual([out.result, out.cards, out.removed, w.asked.length], ["written", 0, ["先行卡甲", "先行卡乙"], 0]);
  assert.deepEqual(JSON.parse(w.read()).cards, []);
});

test("failures leave the list as it is", async () => {
  const w = world(small);
  await w.run();
  const before = w.read();
  const other = { ...HEALTH, versions: { ...VERSIONS, scripts: "1".repeat(40) } };
  // the archive is not the one archives.json records; the repository pins another pool; too few cards; a bad /health
  await assert.rejects(world({ ...small, corrupt: true }).run(), { code: "engine_repo_unusable" });
  await assert.rejects(w.run({}, { ...other, versions: { ...other.versions, database: "2".repeat(40) } }),
    (error) => error.code === "engine_repo_unusable" && /build\/versions\.json at 0050535 pins database/u.test(error.message));
  await assert.rejects(w.run({ minPoolCards: 10_000 }, other), { code: "engine_database_invalid" });
  await assert.rejects(w.run({}, { ok: true, versions: { ...VERSIONS, prerelease: "fa71558" } }), { code: "engine_health_invalid" });
  await assert.rejects(w.run({ engineUrl: "", healthFile: undefined }), { code: "engine_url_not_configured" });
  assert.equal(w.read(), before);
  assert.match(summaryLines(null, Object.assign(new Error("x"), { code: "engine_repo_unusable" })).join("\n"), /先行卡名单：自动更新失败[\s\S]*名单没有改动/u);
});

test("the daily sync updates the list after the card-number map, tolerates its failure, and commits it with the data", () => {
  const workflow = readFileSync(new URL("../.github/workflows/sync-data.yml", import.meta.url), "utf8");
  const step = (name) => workflow.match(new RegExp(`- name: ${name}[\\s\\S]*?(?=\\n\\s+- name:)`, "u"))?.[0] || "";
  const listStep = step("Update the list of pre-release cards the main answer recognises");
  assert.ok(listStep, "list step present");
  assert.ok(workflow.indexOf(step("Rebuild the engine card-number map when the live engine's card pool changed")) < workflow.indexOf(listStep),
    "after the card-number map");
  assert.ok(workflow.indexOf(listStep) < workflow.indexOf(step("Commit snapshot changes")), "before the snapshot commit");
  assert.match(listStep, /continue-on-error: true/u);
  assert.match(listStep, /if: steps\.restore\.outputs\.resumed != 'true'/u);
  assert.match(listStep, /ENGINE_REPRO_URL: \$\{\{ secrets\.ENGINE_REPRO_URL \}\}/u);
  assert.match(listStep, /node scripts\/update-prerelease-cards\.mjs/u);
  const publication = readFileSync(new URL("../scripts/publish-synced-snapshot.sh", import.meta.url), "utf8");
  assert.match(publication, /^git add -u -- data$/mu, "a modified data/engine-repro/prerelease-cards.json is committed");
});
