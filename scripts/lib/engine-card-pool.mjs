// The engine's card pool as the CID -> passcode map needs it: code -> { name, alias, data } from a cards.cdb
// (ocg-sim-core build/out/db/cards.cdb, or MyCard's zh-CN cards.cdb at the commit the engine runs).
import { DatabaseSync } from "node:sqlite";

export function readEngineCards(cdbPath) {
  const db = new DatabaseSync(cdbPath, { readOnly: true });
  try {
    return new Map(db.prepare(`select d.id as code, d.alias as alias, t.name as name, d.type as type, d.atk as atk,
        d.def as def, d.level as level, d.race as race, d.attribute as attribute from datas d join texts t on t.id = d.id`)
      .all().map((row) => [Number(row.code), { alias: Number(row.alias) || 0, name: row.name,
        data: Object.fromEntries(["type", "atk", "def", "level", "race", "attribute"].map((key) => [key, Number(row[key])])) }]));
  } finally {
    db.close();
  }
}
