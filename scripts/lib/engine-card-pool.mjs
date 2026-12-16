// The engine's card pool as the CID -> passcode map needs it: code -> { name, alias, data } from a cards.cdb
// (the engine's build/out/db/cards.cdb, or MyCard's zh-CN cards.cdb at the commit the engine runs, plus the
// pre-release databases when the engine carries MyCard's pre-release cards).
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// `withText`: also each card's printed text (texts.desc) as `text`, for the list of pre-release cards
// (scripts/lib/prerelease-cards.mjs); the CID -> passcode map does not read it.
export function readEngineCards(cdbPath, { withText = false } = {}) {
  const db = new DatabaseSync(cdbPath, { readOnly: true });
  try {
    return new Map(db.prepare(`select d.id as code, d.alias as alias, t.name as name, d.type as type, d.atk as atk,
        d.def as def, d.level as level, d.race as race, d.attribute as attribute${withText ? ", t.desc as text" : ""}
        from datas d join texts t on t.id = d.id`)
      .all().map((row) => [Number(row.code), { alias: Number(row.alias) || 0, name: row.name,
        data: Object.fromEntries(["type", "atk", "def", "level", "race", "attribute"].map((key) => [key, Number(row[key])])),
        ...(withText ? { text: typeof row.text === "string" ? row.text : "" } : {}) }]));
  } finally {
    db.close();
  }
}

const byteOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

// Which of the pre-release repository's root .cdb files make the pool, in the order the engine build merges
// them (github.com/coldiceh/ocg-ruling-engine build/layers.py, prerelease_groups): the release files in `ls`
// order, first one wins; then the test-update files (test-update.cdb first), which replace rows. script-fix
// databases are not part of the pool.
export function prereleaseGroups(names) {
  const cdbs = [...names].filter((name) => name.endsWith(".cdb")).sort(byteOrder);
  const release = cdbs.filter((name) => !/test-update.*\.cdb$/u.test(name) && !/script-fix.*\.cdb$/u.test(name));
  const update = cdbs.filter((name) => name.startsWith("test-update"));
  if (update.includes("test-update.cdb")) update.splice(0, update.length, "test-update.cdb", ...update.filter((n) => n !== "test-update.cdb"));
  return { release, update };
}

// The pool the engine runs: MyCard's cards.cdb, then the pre-release rows (insert or replace, group by group).
export function readEnginePool(cdbPath, prereleaseDir, options = {}) {
  const cards = readEngineCards(cdbPath, options);
  if (!prereleaseDir) return cards;
  const { release, update } = prereleaseGroups(readdirSync(prereleaseDir));
  for (const group of [release, update]) {
    const layer = new Map();
    for (const name of group) {
      for (const [code, card] of readEngineCards(join(prereleaseDir, name), options)) if (!layer.has(code)) layer.set(code, card);
    }
    for (const [code, card] of layer) cards.set(code, card);
  }
  return cards;
}
