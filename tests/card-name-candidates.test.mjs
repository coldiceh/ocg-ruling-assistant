import test from "node:test";
import assert from "node:assert/strict";
import { createLocalCardDataProvider } from "../backend/cardDataProvider.mjs";

const provider = (...names) => createLocalCardDataProvider({ cards: names.map((name, i) => ({
  id: String(i + 1), name, effectText: "body " + i,
})) });

test("candidate search does not pad an empty or short result with unrelated names", () => {
  const catalog = provider("白银骑士", "星界使者", "火焰之龙");
  assert.deepEqual(catalog.searchCardNameCandidates("龘靐齉"), []);
  assert.deepEqual(catalog.searchCardNameCandidates("白银").map(c => c.id), ["1"]);
  assert.deepEqual(catalog.searchCardNameCandidates("白银", 0), []);
});

test("a lost middle character or swapped pair can recover a card without a shared bigram", () => {
  const catalog = provider("天地玄黄", "宇宙洪荒", "灰流丽", "墓穴指名者");
  for (const [q, target] of [["灰留丽", "3"], ["灰丽流", "3"], ["灰丽", "3"], ["墓指", "4"]]) {
    const [hit] = catalog.searchCardNameCandidates(q);
    assert.equal(hit?.id, target, q);
    assert.ok(hit.confidence > 0);
    assert.equal(hit.effectText, catalog.getCardText(target));
  }
  assert.deepEqual(catalog.searchCardByName("灰留丽"), [], "independent lookup is unchanged");
});

test("score the best stored translation once per card, count matching occurrences only once", () => {
  const catalog = createLocalCardDataProvider({cards: [
    {id: "21", name: "星空", aliases: ["蓝色星空", "蓝色星空"]},
    {id: "20", name: "空蓝色星"},
  ]});
  const [hit] = catalog.searchCardNameCandidates("蓝空");
  assert.equal(hit.id, "21", "ordered subsequence wins a tie over a lower CID");
  assert.equal(hit.matchedAlias, "蓝色星空");
  assert.deepEqual(catalog.searchCardNameCandidates("蓝蓝"), []);
});

test("the extra result is optional, bounded and cannot displace continuous matches", () => {
  const catalog = provider("青白甲", "青白乙", "青白丙", "青白丁", "青眼白龙");
  const reordered = catalog.searchCardNameCandidates("青白眼龙");
  assert.equal(reordered.length, 4);
  assert.equal(reordered.at(-1).id, "5");
  assert.equal(new Set(reordered.map(c => c.id)).size, 4);
  assert.deepEqual(new Set(catalog.searchCardNameCandidates("青白").map(c => c.id)), new Set(["1","2","3","4"]));
  assert.equal(catalog.searchCardNameCandidates("青眼白龙", 1)[0].id, "5");
});

test("no extra character match for Latin codes, numeric names or inputs with only one shared character", () => {
  const catalog = provider("ABC", "红蓝39龙", "白羽");
  for (const q of ["ACB", "红龙", "红3龙", "白甲", "12345678"]) {
    assert.deepEqual(catalog.searchCardNameCandidates(q), [], q);
  }
});
