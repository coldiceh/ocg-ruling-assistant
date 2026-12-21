# Card nickname inputs

`../card-nicknames.v1.json` is a generated, literal nickname-to-CID candidate list.
It does not decide which cards a question mentions. Multiple entries for one
nickname are intentional and must stay available to the card-name model.

The ocgbot file is pinned to commit
`dcc1a184e254f97bb31ff265b6e9c8ac309902ee` with its MIT license. Only `nk_type: 0`
single-card rows are eligible. `nk_type: 1` substitution rules are never run or
imported. No fuzzy matching, punctuation folding or regular expression
expansion is used to bind an input target name.

An input target must exactly match a current card name/declared alias, or a
frozen Baige name bridge. A bridge is accepted only when its CID exists in the
current cards and its Japanese name is exactly equal. If the target resolves
to multiple CIDs, it is rejected. If any target of a shared nickname cannot be
resolved, that entire nickname is withheld rather than presenting a partial
candidate set. `小蓝`, for example, retains both CID 14759 and CID 12106.

`identity-bridges.v1.json` contains only the names needed by the pinned
dictionary. Its Baige input hash and download date are in `sources.v1.json`.
The complete downloaded Baige database stays outside the publication tree.
`curated.v1.json` records the separately checked Phoenix and 龟G aliases and
their Japanese identity assertions. It does not copy card effects or articles.

Rebuild offline:

```text
node scripts/build-rag-card-nickname-data.mjs
node scripts/build-rag-card-nickname-data.mjs --check
```

### 维护人工别名

在仓库根目录运行。先用 `--lookup` 查这个称呼现有的所有 CID、日文名和来源。
增加或删除时，用词条原文、官方 CID 和 `sources.v1.json` 中已核对的来源 ID
指定一条关系。下面用已收录的“龟G”演示参数顺序，重复添加同一条不会产生副本。

```sh
node scripts/build-rag-card-nickname-data.mjs --lookup 小米
node scripts/build-rag-card-nickname-data.mjs --add 龟G 23548 mycard-mcpro-20260924
node scripts/build-rag-card-nickname-data.mjs --check
```

删除一条人工关系使用 `--remove 别名 CID 来源ID`。其他卡的同名关系、同一张卡的
其他来源和上游固定词典都会保留。新来源先在 `sources.v1.json` 登记可核对的出处、
版本和许可信息。不要把新称呼归给未收录它的旧来源。

写入前脚本从卡库取得日文名，检查来源、CID 和名称冲突，再重建词典。用
`git diff` 核对 `curated.v1.json` 和 `../card-nicknames.v1.json`，两份一起提交。
这些命令只维护仓库中的资料，部署后才会改变线上词典。

To also verify the frozen bridges against the pinned private Baige input:

```text
node scripts/build-rag-card-nickname-data.mjs --check --baige-json <path-to-pinned-cards.json>
```

`--private-report <path>` writes detailed rejected rows outside the publication
tree. The command otherwise prints counts only. Rebuilding never modifies
`data/cards.json`, the compressed runtime corpus or its revision manifest.

Maintainer updates require a new source revision/hash and a new review of the
identity facts. Source metadata is not evidence that any nickname is globally
unambiguous; all entries remain model reference candidates.
