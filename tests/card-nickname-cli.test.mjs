import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("curated nickname edits rebuild from checked sources and preserve other owners and imports", async t => {
  const root = await mkdtemp(join(tmpdir(), "ocg-nicknames-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const sources = join(root, "data/card-nickname-sources");
  await mkdir(sources, {recursive: true});
  await mkdir(join(root, "scripts/lib"), {recursive: true});
  for (const file of ["scripts/build-rag-card-nickname-data.mjs", "scripts/lib/ragCardNicknameData.mjs"]) {
    await copyFile(new URL("../" + file, import.meta.url), join(root, file));
  }
  const write = (name, data) => writeFile(join(sources, name), JSON.stringify(data));
  const imported = [{name:"第一张卡", nick_name:"共用", nk_type:0}];
  const sha256 = createHash("sha256").update(JSON.stringify(imported)).digest("hex");
  const info = {url:"https://example.com/alias", revision:"test", license:"LicenseRef-Factual-References", licenseFile:"NOTICE"};
  await writeFile(join(root, "NOTICE"), "test");
  await write("sources.v1.json", {nicknameSourceId:"pinned", sources:[{...info,id:"pinned",sha256},{...info,id:"review"}]});
  await write("ocgbot-dcc1a184.nickname.json", imported);
  await write("identity-bridges.v1.json", {schemaVersion:1,sourceId:"pinned",sourceSha256:sha256,entries:[]});
  await write("curated.v1.json", {schemaVersion:1,entries:[]});
  await write("../cards.json", {records:[{id:"11",name:"第一张卡",jaName:"甲"},{id:"22",name:"第二张卡",jaName:"乙"}]});
  const run = (...args) => JSON.parse(execFileSync(process.execPath, ["scripts/build-rag-card-nickname-data.mjs",...args],
    {cwd:root,encoding:"utf8",stdio:"pipe"}));
  const lookup = () => run("--lookup", "共用").matches.map(entry => entry.cardId);
  const initial = run().revision;
  assert.deepEqual(lookup(), ["11"]);
  run("--add", "共用", "22", "review");
  run("--add", "共用", "22", "review");
  assert.deepEqual(lookup(), ["11","22"]);
  const manual = join(sources, "curated.v1.json");
  const saved = await readFile(manual, "utf8");
  assert.deepEqual(JSON.parse(saved).entries, [{alias:"共用",cardId:"22",jaName:"乙",sourceId:"review"}]);
  const revised = run("--check").revision;
  assert.notEqual(initial, revised);
  assert.throws(() => run("--add", "别称", "33", "review"));
  assert.throws(() => run("--add", "别称", "22", "unknown"));
  assert.throws(() => run("--add", "第一张卡", "22", "review"));
  assert.throws(() => run("--remove", "共用", "11", "pinned"));
  assert.throws(() => run("--remove", "共用", "22", "review", "--check"));
  assert.equal(await readFile(manual, "utf8"), saved);
  assert.equal(run("--check").revision, revised);
  run("--remove", "共用", "22", "review");
  assert.deepEqual(lookup(), ["11"]);
  assert.equal(run("--check").revision, initial);
});
