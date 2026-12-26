import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import test from "node:test";
import { matchedFiles } from "./helpers/deployment-glob.mjs";

import {
  clearGeminiRuleQaAssetsCacheForTests,
  getLoadedGeminiEvidenceReleaseInfo,
  loadGeminiRuleQaAssets,
} from "../backend/geminiRuleQaAssets.mjs";
import { buildGeminiRuleQaAssets } from "../scripts/build-gemini-rule-qa-assets.mjs";
import { buildRuleContext } from "../backend/geminiRuleContext.mjs";
import { ruleEmbeddingText } from "../backend/geminiRuleDenseSearch.mjs";
import { createNavigationSearch } from "../backend/evidenceNavigationSearch.mjs";
import { qaSourceIssue } from "../backend/qaSourceStatus.mjs";

const DATA_REVISION = "d".repeat(64);
const ungzip = promisify(gunzip);

function stableJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}

function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

async function fixture() {
  const dataDir = await mkdtemp(join(tmpdir(), "gemini-rule-qa-"));
  const rulings = {
    schemaVersion: 1,
    records: [
      { id: "qa-1", recordType: "qa", cardIds: ["17"], text: "alpha", official: true },
      { id: "faq-1", recordType: "card-faq", cardIds: ["29"], conclusion: "first\n\nsecond", sourceTier: "S0" },
      { id: "other-1", recordType: "rule-doc", text: "not a QA" },
    ],
  };
  const qaIndex = {
    schemaVersion: 1,
    records: [
      { id: "qa-history", recordType: "qa", cardIds: ["31"], text: "historical alpha", sourceName: "YGOResources DB" },
      rulings.records[1],
    ],
  };
  const rules = {
    schemaVersion: 1,
    records: [
      { id: "rule-1", recordType: "rule-doc", text: "rule body", sourceAuthority: "community_reference" },
    ],
  };
  await Promise.all([
    writeFile(join(dataDir, "rulings.json"), JSON.stringify(rulings)),
    writeFile(join(dataDir, "qa-index.json"), JSON.stringify(qaIndex)),
    writeFile(join(dataDir, "ocg-rule-corpus.json"), JSON.stringify(rules)),
    writeFile(join(dataDir, "rag-data-revision-manifest.json"), JSON.stringify({ revision: DATA_REVISION })),
    writeFile(join(dataDir, "cards.json"), JSON.stringify({ records: [
      { id: "17", cnName: "测试卡甲", jaName: "テストカード甲", enName: "Fixture card A",
        sourceUrl: "https://example.test/card/17" },
      { id: "29", cnName: "测试卡乙", jaName: "テストカード乙", enName: "Fixture card B",
        sourceUrl: "https://example.test/card/29" },
    ] })),
  ]);
  for (const directory of ["rule-embedding-v1", "qa-embedding-v1"]) {
    await mkdir(join(dataDir, directory));
    await writeFile(join(dataDir, directory, "evidence-vector-index.json"), JSON.stringify({
      schemaVersion: 1, dataRevision: `${directory}-${DATA_REVISION}`,
    }));
  }
  return dataDir;
}

async function buildAll(dataDir) {
  await buildGeminiRuleQaAssets({ dataDir, stage: "canonical" });
  const hash = value => createHash("sha256").update(value).digest("hex");
  const rules = JSON.parse(await readFile(join(dataDir, "ocg-rule-corpus.json"), "utf8")).records;
  const ruleHashes = [...new Set([...buildRuleContext(rules).units.values()].map(unit => hash(ruleEmbeddingText(unit))))];
  const qaIndex = JSON.parse(await readFile(join(dataDir, "qa-index.json"), "utf8")).records;
  const rulings = JSON.parse(await readFile(join(dataDir, "rulings.json"), "utf8")).records;
  const byId = new Map(qaIndex.filter(record => ["qa", "card-faq"].includes(record.recordType)).map(record => [record.id, record]));
  for (const record of rulings.filter(record => ["qa", "card-faq"].includes(record.recordType))) byId.set(record.id, record);
  const qaHashes = [...new Set([...byId.values()].filter(record => record.recordType === "qa")
    .map(record => hash(ruleEmbeddingText({ title: record.title, text: JSON.stringify(record) }))))];
  for (const [directory, hashes] of [["rule-embedding-v1", ruleHashes], ["qa-embedding-v1", qaHashes]]) {
    const manifestPath = join(dataDir, directory, "evidence-vector-index.json");
    const current = JSON.parse(await readFile(manifestPath, "utf8"));
    current.orderedContentHashes = hashes;
    current.entries = hashes.map((textSha256, rowIndex) => ({ textSha256, shardIndex: 0, rowIndex }));
    await writeFile(manifestPath, JSON.stringify(current));
  }
  return buildGeminiRuleQaAssets({ dataDir, stage: "release" });
}

test("builder emits compressed byte-bound assets and loader reuses one immutable process snapshot", async () => {
  clearGeminiRuleQaAssetsCacheForTests();
  const dataDir = await fixture();
  const firstBuild = await buildAll(dataDir);
  for (const descriptor of Object.values(firstBuild.manifest.assets)) {
    if (descriptor.encoding !== "gzip") continue;
    const compressed = await readFile(join(dataDir, "gemini-rule-qa-v1", descriptor.file));
    assert.equal(compressed[9], 255, `${descriptor.file} must use the portable gzip OS header`);
  }
  const firstManifest = JSON.stringify(firstBuild.manifest);
  const canonicalMappingPath = join(dataDir, "gemini-rule-qa-v1", "structure-mapping.json.gz");
  const canonicalMappingBeforeReplay = await readFile(canonicalMappingPath);
  const secondBuild = await buildGeminiRuleQaAssets({ dataDir, stage: "release" });
  const canonicalMappingAfterReplay = await readFile(canonicalMappingPath);
  const [first, second] = await Promise.all([
    loadGeminiRuleQaAssets({ dataDir }),
    loadGeminiRuleQaAssets({ dataDir }),
  ]);

  assert.equal(firstBuild.indexSource, "canonical_stage");
  assert.equal(secondBuild.indexSource, "canonical_stage");
  assert.equal(JSON.stringify(secondBuild.manifest), firstManifest);
  assert.deepEqual(canonicalMappingAfterReplay, canonicalMappingBeforeReplay);
  assert.equal(secondBuild.manifest.assets.structureMapping.file, "structure-mapping.release.json.gz");
  assert.strictEqual(first, second);
  assert.equal(first.dataRevision, DATA_REVISION);
  assert.equal(first.qaRecords.length, 3);
  assert.deepEqual(new Set(first.qaRecords.map((record) => record.id)),
    new Set(["qa-history", "faq-1", "qa-1"]));
  assert.equal(first.rulesRecords.length, 1);
  assert.strictEqual(first.rulesRecords, first.ruleRecords);
  assert.ok(Object.isFrozen(first.qaRecords[0]));
  assert.ok(Object.isFrozen(first.rulesRecords[0]));
  const linked = first.createQaTools({ cardIds: ["29"], pageSize: 1 }).search({ queries: ["alpha"] });
  assert.equal(linked.items[0].record.id, "faq-1");
  assert.equal(linked.items[0].sourceTier, "S0");
  assert.equal(first.manifest.schemaVersion, 3);
  assert.equal(first.manifest.assets.navigationLexicalIndex.file, "navigation-lexical-index.bm25.gz");
  const fallbackNavigation = createNavigationSearch(first.navigationRecords, {
    navigationRevision: first.navigationRevision,
  });
  assert.deepEqual(first.navigationSearch.search("alpha"), fallbackNavigation.search("alpha"));
  assert.deepEqual(first.navigationSearch.searchBySourceKind("alpha"),
    fallbackNavigation.searchBySourceKind("alpha"));
  assert.equal(first.navigationRecords.every(record => record.navigationStatus === "not_generated_in_scope"), true);
  assert.notStrictEqual(first.qaUnits, first.structureMapping.qaUnits);
  assert.equal(Object.hasOwn(first.structureMapping.qaUnits[0], "item"), false);
  assert.equal(first.structureMapping.structureMappingRevision, first.structureMappingRevision);
  assert.equal(first.handleUnitKeys.get(linked.items[0].handle).length, 2);
  assert.ok(first.handleUnitKeys.get(linked.items[0].handle)
    .every(unitKey => first.qaUnitsByKey.get(unitKey).item.record.sourceExcerpt.parentHandle === linked.items[0].handle));
  const releaseInfo = getLoadedGeminiEvidenceReleaseInfo();
  assert.equal(releaseInfo.bundleRevision, first.bundleRevision);
  const loadedDescriptors = ["qaRecords", "ruleRecords", "qaLexicalIndex", "structureMapping",
    "navigationRecords", "navigationLexicalIndex"].map(key => first.manifest.assets[key]);
  assert.equal(releaseInfo.compressedBytes,
    loadedDescriptors.reduce((sum, descriptor) => sum + descriptor.bytes, 0));
  assert.equal(releaseInfo.canonicalBytes,
    loadedDescriptors.reduce((sum, descriptor) => sum + descriptor.canonicalBytes, 0));

  const navigationInputs = JSON.parse((await ungzip(await readFile(join(dataDir,
    "gemini-rule-qa-v1", "navigation-inputs.json.gz")))).toString("utf8"));
  const ruleNavigation = navigationInputs.find(row => row.input.sourceKind === "rule");
  assert.equal(ruleNavigation.input.unitStructure.structureStatus, "unavailable");
  assert.deepEqual(ruleNavigation.input.unitStructure.blocks,
    [{ kind: "opaque", start: 0, end: "rule body".length }]);

  const manifestText = await readFile(join(dataDir, "gemini-rule-qa-v1", "manifest.json"), "utf8");
  assert.match(manifestText, /"encoding": "gzip"/u);
  assert.doesNotMatch(manifestText, /evidence-vectors|\.f32/u);
});

test("navigation-index stage adds only the bound navigation index and manifest update", async () => {
  clearGeminiRuleQaAssetsCacheForTests();
  const dataDir = await fixture();
  await buildAll(dataDir);
  const assetDir = join(dataDir, "gemini-rule-qa-v1");
  const manifestPath = join(assetDir, "manifest.json");
  const current = JSON.parse(await readFile(manifestPath, "utf8"));
  const { navigationLexicalIndex: removed, ...oldAssets } = current.assets;
  assert.ok(removed);
  const { bundleRevision: _oldRevision, ...oldBody } = { ...current, assets: oldAssets };
  const oldManifest = { ...oldBody, bundleRevision: sha256(stableJson(oldBody)) };
  await Promise.all([
    writeFile(manifestPath, `${JSON.stringify(oldManifest, null, 2)}\n`),
    rm(join(assetDir, removed.file)),
  ]);
  const before = new Map(await Promise.all((await readdir(assetDir)).filter(file => file !== "manifest.json")
    .map(async file => [file, sha256(await readFile(join(assetDir, file)))])));

  const result = await buildGeminiRuleQaAssets({ dataDir, stage: "navigation-index" });
  const after = new Map(await Promise.all((await readdir(assetDir))
    .filter(file => !["manifest.json", "navigation-lexical-index.bm25.gz"].includes(file))
    .map(async file => [file, sha256(await readFile(join(assetDir, file)))])));

  assert.equal(result.stage, "navigation-index");
  assert.equal(result.indexSource, "navigation_records");
  assert.deepEqual(after, before);
  assert.equal(result.manifest.assets.navigationLexicalIndex.file, "navigation-lexical-index.bm25.gz");
  assert.notEqual(result.manifest.bundleRevision, oldManifest.bundleRevision);
  clearGeminiRuleQaAssetsCacheForTests();
  const loaded = await loadGeminiRuleQaAssets({ dataDir });
  const fallback = createNavigationSearch(loaded.navigationRecords, {
    navigationRevision: loaded.navigationRevision,
  });
  assert.deepEqual(loaded.navigationSearch.search("alpha"), fallback.search("alpha"));
  assert.deepEqual(loaded.navigationSearch.searchBySourceKind("alpha"),
    fallback.searchBySourceKind("alpha"));
});

test("navigation receives exact card reference names without changing canonical or dense QA text", async () => {
  const dataDir = await fixture();
  const rulings = JSON.parse(await readFile(join(dataDir, "rulings.json"), "utf8"));
  rulings.records[0].text = "<<17>> alpha";
  rulings.records[0].cardIds = ["17", "999"];
  await writeFile(join(dataDir, "rulings.json"), JSON.stringify(rulings));
  const first = await buildGeminiRuleQaAssets({ dataDir, stage: "canonical" });
  const readAsset = async name => JSON.parse((await ungzip(await readFile(join(dataDir,
    "gemini-rule-qa-v1", name)))).toString("utf8"));
  const navigation = await readAsset("navigation-inputs.json.gz");
  const row = navigation.find(value => value.unitKey === "qa:qa:qa-1");
  assert.deepEqual(row.input.referenceCards, [{ cardId: "17", cnName: "测试卡甲",
    jaName: "テストカード甲", enName: "Fixture card A", sourceUrl: "https://example.test/card/17" }]);
  assert.deepEqual(row.input.unresolvedReferenceCardIds, ["999"]);
  assert.equal(row.input.unitText, JSON.stringify(rulings.records[0]));
  const denseBefore = (await readAsset("dense-inputs.json.gz")).qa;
  assert.equal(denseBefore.find(value => value.sourceId === "qa:qa-1").embeddingInput,
    ruleEmbeddingText({ title: rulings.records[0].title, text: JSON.stringify(rulings.records[0]) }));
  const cardsPath = join(dataDir, "cards.json");
  const cards = JSON.parse(await readFile(cardsPath, "utf8"));
  cards.records[0].jaName = "テストカード甲改訂";
  await writeFile(cardsPath, JSON.stringify(cards));
  const second = await buildGeminiRuleQaAssets({ dataDir, stage: "canonical" });
  const changed = (await readAsset("navigation-inputs.json.gz")).find(value => value.unitKey === row.unitKey);
  assert.notEqual(changed.contextInputSha256, row.contextInputSha256);
  assert.notEqual(first.manifest.sources.cards.sha256, second.manifest.sources.cards.sha256);
  assert.equal(changed.input.unitText, row.input.unitText);
  assert.deepEqual((await readAsset("dense-inputs.json.gz")).qa, denseBefore);
});

test("missing optional reference-card names survive canonical release verify roundtrip", async () => {
  clearGeminiRuleQaAssetsCacheForTests();
  const dataDir = await fixture();
  const cardsPath = join(dataDir, "cards.json");
  const cards = JSON.parse(await readFile(cardsPath, "utf8"));
  delete cards.records[0].cnName;
  await writeFile(cardsPath, JSON.stringify(cards));

  await buildAll(dataDir);
  const verified = await buildGeminiRuleQaAssets({ dataDir, stage: "verify" });
  const navigationInputs = JSON.parse((await ungzip(await readFile(join(dataDir,
    "gemini-rule-qa-v1", "navigation-inputs.json.gz")))).toString("utf8"));
  const row = navigationInputs.find(value => value.unitKey === "qa:qa:qa-1");

  assert.equal(verified.indexSource, "verified");
  assert.deepEqual(row.input.referenceCards, [{ cardId: "17", cnName: "",
    jaName: "テストカード甲", enName: "Fixture card A", sourceUrl: "https://example.test/card/17" }]);
});

test("runtime loader does not require canonical-stage navigation or dense inputs", async () => {
  clearGeminiRuleQaAssetsCacheForTests();
  const dataDir = await fixture();
  const release = await buildAll(dataDir);
  const assetDir = join(dataDir, "gemini-rule-qa-v1");
  await Promise.all(["navigation-inputs.json.gz", "dense-inputs.json.gz", "structure-mapping.json.gz"]
    .map(file => rm(join(assetDir, file))));
  const assets = await loadGeminiRuleQaAssets({ dataDir });
  assert.equal(assets.bundleRevision, release.manifest.bundleRevision);
  assert.equal(assets.structureMappingRevision, release.manifest.structureMappingRevision);
});

for (const assetFile of ["qa-records.json.gz", "navigation-lexical-index.bm25.gz"]) {
test(`loader rejects a mechanically changed compressed asset: ${assetFile}`, async () => {
  clearGeminiRuleQaAssetsCacheForTests();
  const dataDir = await fixture();
  await buildAll(dataDir);
  const file = join(dataDir, "gemini-rule-qa-v1", assetFile);
  const bytes = await readFile(file);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(file, bytes);
  await assert.rejects(
    loadGeminiRuleQaAssets({ dataDir }),
    /asset_compressed_binding_invalid/u,
  );
});
}

function assertQaCoverage(index, rulings, published) {
  // Check the raw sources independently of the builder. The first current
  // detail for an ID takes precedence over its index projection.
  const sources = new Map();
  for (const record of [...rulings, ...index]) {
    if (!["qa", "card-faq"].includes(record.recordType) || sources.has(record.id)) continue;
    sources.set(record.id, record);
  }
  const ids = new Set(published.map(record => record.id));
  assert.equal(ids.size, published.length, "duplicate published QA or FAQ id");
  for (const record of published) {
    assert.equal(qaSourceIssue(record), "", `ineligible published record ${record.id}`);
  }
  for (const [id, record] of sources) {
    const issue = qaSourceIssue(record);
    if (issue) assert.ok(!ids.has(id), `published quarantined source ${id} (${issue})`);
    else assert.ok(ids.delete(id), `missing formal source id ${id}`);
  }
  assert.equal(ids.size, 0, `unexpected published source id ${ids.values().next().value}`);
}

test("QA coverage excludes quarantined mirrors and still detects missing or substituted sources", async t => {
  const dataDir = await fixture();
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const indexPath = join(dataDir, "qa-index.json");
  const rulingsPath = join(dataDir, "rulings.json");
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  const rulings = JSON.parse(await readFile(rulingsPath, "utf8"));
  const mirror = { recordType: "qa", id: "ygoresources-qa-1", text: "translation" };
  index.records.push(mirror, { ...mirror, id: "ygoresources-qa-2", answerLocale: "en" });
  rulings.records.push({ ...mirror, translationStatus: "zombie" });
  await writeFile(indexPath, JSON.stringify(index));
  await writeFile(rulingsPath, JSON.stringify(rulings));
  await buildGeminiRuleQaAssets({ dataDir, stage: "canonical" });
  const records = JSON.parse(await ungzip(await readFile(join(dataDir, "gemini-rule-qa-v1", "qa-records.json.gz"))));
  const check = rows => assertQaCoverage(index.records, rulings.records, rows);
  assert.deepEqual(records.map(r => r.id).sort(), ["faq-1", "qa-1", "qa-history"]);
  check(records);
  assert.throws(() => check(records.slice(1)), /missing formal source id/u);
  assert.throws(() => check([...records, mirror]), /published quarantined source/u);
  assert.throws(() => check([...records, index.records.at(-1)]), /ineligible published record/u);
  assert.throws(() => check([...records, { ...records[0], id: "unknown" }]), /unexpected published/u);
  assert.throws(() => check([...records, records[0]]), /duplicate published/u);
  assert.throws(() => check([...records.slice(1), { ...records[0], id: "unknown" }]), /missing formal source id/u);
});

test("built production asset contains exactly the eligible QA and FAQ source ids", async () => {
  clearGeminiRuleQaAssetsCacheForTests();
  const dataDir = new URL("../data/", import.meta.url);
  const [qaIndex, rulings, assets] = await Promise.all([
    readFile(new URL("qa-index.json", dataDir), "utf8").then(JSON.parse),
    readFile(new URL("rulings.json", dataDir), "utf8").then(JSON.parse),
    loadGeminiRuleQaAssets({ dataDir: fileURLToPath(dataDir) }),
  ]);
  assertQaCoverage(qaIndex.records, rulings.records, assets.qaRecords);
});

test("release build and sync workflow verify and include only the same-version runtime assets", async () => {
  const [workflow, vercel, packageJson] = await Promise.all([
    readFile(new URL("../.github/workflows/sync-data.yml", import.meta.url), "utf8"),
    readFile(new URL("../vercel.json", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);
  const syncSource = await readFile(new URL("../scripts/sync-bounded-evidence-assets.mjs", import.meta.url), "utf8");
  const canonical = syncSource.indexOf('stage: "canonical"');
  const release = syncSource.indexOf('stage: "release"');
  const verify = syncSource.indexOf('stage: "verify"');
  assert.ok(canonical >= 0 && canonical < release && release < verify,
    "bounded data sync must build canonical, release, and verify stages in order");
  const releaseStep = syncSource.slice(release, verify);
  assert.match(releaseStep, /navigationPath/u);
  assert.match(releaseStep, /ruleDenseDir: join\(normalized\.outDir, "rule-embedding-v1"\)/u);
  assert.match(releaseStep, /qaDenseDir: join\(normalized\.outDir, "qa-embedding-v1"\)/u);
  const refresh = workflow.indexOf('node scripts/sync-bounded-evidence-assets.mjs');
  const promote = workflow.indexOf('bounded_sync_not_publishable');
  const verifyPromoted = workflow.indexOf('--stage verify', promote);
  assert.ok(refresh >= 0 && refresh < promote && promote < verifyPromoted,
    "workflow must use the bounded builder, gate promotion, then verify promoted assets");
  assert.match(syncSource, /report\.publishable = true/u);
  assert.match(workflow, /tests\/gemini-rule-qa-assets\.test\.mjs/u);
  assert.match(vercel, /pnpm run build:vercel/u);
  const answerFiles = JSON.parse(vercel).functions["api/answer.js"];
  const runtimeFiles = [
    "manifest.json", "navigation-lexical-index.bm25.gz", "navigation-records.json.gz",
    "qa-lexical-index.bm25.gz", "qa-records.json.gz", "rule-records.json.gz",
    "structure-mapping.release.json.gz",
  ].map((file) => `data/gemini-rule-qa-v1/${file}`).sort();
  const buildOnlyFiles = [
    "canonical-manifest.json", "navigation-inputs.json.gz", "dense-inputs.json.gz", "structure-mapping.json.gz",
  ].map((file) => `data/gemini-rule-qa-v1/${file}`);
  assert.deepEqual(
    matchedFiles([...runtimeFiles, ...buildOnlyFiles], answerFiles.includeFiles, answerFiles.excludeFiles),
    runtimeFiles,
    "the answer function must package runtime assets and exclude build-only inputs",
  );
  assert.match(vercel, /canonical-manifest\.json/u);
  assert.match(vercel, /navigation-inputs\.json\.gz/u);
  assert.match(vercel, /dense-inputs\.json\.gz/u);
  assert.match(vercel, /structure-mapping\.json\.gz/u);
  assert.equal(JSON.parse(packageJson).scripts["build:gemini-rule-qa"],
    "node scripts/build-gemini-rule-qa-assets.mjs");
});
