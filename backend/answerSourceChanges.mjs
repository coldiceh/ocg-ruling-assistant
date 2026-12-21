import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readReleasedQaRecords } from "./geminiRuleQaAssets.mjs";
import { mirrorQaId, qaSourceIssue } from "./qaSourceStatus.mjs";

const dataDir = fileURLToPath(new URL("../data/", import.meta.url));
const hash = text => createHash("sha256").update(text).digest("hex");
const field = value => typeof value === "string" ? value.replace(/\r\n?/gu, "\n").trim() : "";

function identify(record) {
  const qaId = mirrorQaId(record);
  if (qaId) {
    const question = field(record.rawQuestion) || field(record.question);
    const detail = field(record.rawDetailedQuestion) || question;
    const answer = field(record.answer) || field(record.conclusion);
    if (!question || !answer) return null;
    return { id: "qa:" + qaId, digest: hash(JSON.stringify([question, detail, answer])),
      review: Boolean(qaSourceIssue(record)) };
  }
  if (record?.recordType !== "card-faq") return null;
  const excerpt = record.sourceExcerpt;
  const id = excerpt ? excerpt.parentRecordId : record.id;
  if (!/^card-faq-\d+-.+$/u.test(id)) return null;
  // A saved excerpt carries the hash of the complete parent. Never compare its
  // text, offsets, handle or bundle revision with the entire updated entry.
  if (excerpt) {
    return excerpt.bodyField === "conclusion" && /^[a-f0-9]{64}$/u.test(excerpt.bodySha256)
      ? { id, digest: excerpt.bodySha256 } : null;
  }
  return field(record.conclusion) ? { id, digest: hash(record.conclusion) } : null;
}

export function buildSourceIndex(records) {
  const index = new Map();
  for (const record of records) {
    const entry = identify(record);
    if (entry) index.set(entry.id, entry.review ? null : entry.digest);
  }
  return index;
}

export const SOURCE_INDEX_FILE = "public-release-qa.json";

async function readReleaseIndex() {
  const manifest = JSON.parse(await readFile(join(dataDir, "gemini-rule-qa-v1", "manifest.json"), "utf8"));
  try {
    const data = JSON.parse(await readFile(join(dataDir, SOURCE_INDEX_FILE), "utf8"));
    if (data.version === 1 && data.bundleRevision === manifest.bundleRevision && Array.isArray(data.entries)
        && data.entries.length === manifest.counts.qaRecords) return new Map(data.entries);
  } catch { /* A local source checkout may not have run the release build yet. */ }
  return buildSourceIndex(await readReleasedQaRecords(dataDir));
}

let cachedIndex;
function releaseIndex() {
  // Each deployment's packaged release is immutable. Do not cache read failures.
  cachedIndex ??= readReleaseIndex().catch(error => { cachedIndex = undefined; throw error; });
  return cachedIndex;
}

function savedSource(source) {
  if (!["qa", "card-faq"].includes(source?.type)) return null;
  if (typeof source.text !== "string") return null;
  try {
    const record = JSON.parse(source.text);
    return record?.recordType === source.type ? identify(record) : null;
  } catch { return null; }
}

// Version-one links already include the final prompt's original records.
// Skip evidence without a comparable body. Do not infer change from dates.
export async function answerSourceChanges(evidence, loadIndex = releaseIndex) {
  if (!Array.isArray(evidence)) return [];
  const saved = evidence.map(savedSource);
  if (!saved.some(Boolean)) return [];
  const current = await loadIndex();
  return saved.flatMap((old, index) => {
    if (!old) return [];
    const digest = current.get(old.id);
    const state = !digest ? "unavailable"
      : digest !== old.digest || old.review ? "changed" : "";
    return state ? [{ index, state }] : [];
  });
}
