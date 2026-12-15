# 遊戯王 OCG / TCG 裁定アシスタント

[中文](README.md) | [English](README.en.md) | [日本語](README.ja.md)

[TCG を試す（既定は英語）](https://tcg-ruling-assistant.vercel.app/) · [OCG を使う](https://coldiceh.github.io/ocg-ruling-assistant/) · [問題を報告する](https://github.com/coldiceh/ocg-ruling-assistant/issues)

作者：Bilibili の [おmaginai](https://space.bilibili.com/398617002)。役に立ったら Bilibili のフォローとプロジェクトへの Star をお願いします ⭐

遊戯王の裁定について質問すると、カードテキスト、公式 Q&A、ルール資料を先に調べてから、結論・理由・参照元を示します。KONAMI の公式プロジェクトではなく、現地ジャッジの判断に代わるものでもありません。

## 使い方

1. 盤面、操作の順番、確認したい点を書きます。
2. 認識されたカードとカードテキストを確認します。新しいカードが未収録の場合は、効果テキスト全文を貼り付けます。
3. モデルと思考レベルを選んで分析を始めます。資料だけが必要な場合は、整理された証拠だけをダウンロードして別の AI に渡せます。

## 仕組み

質問に含まれるカードを確認し、カード資料、公式 Q&A、FAQ、ルール資料から根拠を探します。そのうえで、選択したモデルが質問と根拠をもとに回答し、参照元を付けます。

OCG 版の回答の末尾には、実験的な「ygopro エンジン再現」の欄があります。質問の盤面を YGOPro エンジンで実際に動かした結果で、参考情報です。このエンジンは公式 Q&A と照らし合わせて不具合を修正したものです：[ocg-ruling-engine](https://github.com/coldiceh/ocg-ruling-engine)。

## TCG 公開試用版

[今すぐ試す](https://tcg-ruling-assistant.vercel.app/)：既定は英語で、日本語・中国語にも切り替えられます。OCG 版とは別のサイトです。OCG の先例を参照する場合は明示し、TCG の公式裁定としては扱いません。公開サービスの1日あたり利用枠は共通です。[紹介とフィードバック方法（英語）](docs/tcg-public-preview.md)

## 公開 API（bot から直接呼び出せます）

bot などのプログラムから OCG 版を直接呼び出せます。申請は不要です：

```bash
curl -sS --max-time 300 -X POST https://ocg-ruling-assistant.vercel.app/api/answer \
  -H 'Content-Type: application/json' \
  -d '{"question":"「ブルーアイズ・タイラント・ドラゴン」が戦闘で破壊され墓地へ送られた場合、③の効果は墓地で発動しますか？"}'
```

```python
import requests

r = requests.post(
    "https://ocg-ruling-assistant.vercel.app/api/answer",
    json={"question": "「ブルーアイズ・タイラント・ドラゴン」が戦闘で破壊され墓地へ送られた場合、③の効果は墓地で発動しますか？"},
    timeout=300,
)
print(r.json()["shortAnswer"])
```

## OCG の固定50問による評価

この OCG 問題セットだけの結果です。TCG や他の問題での正答率を示すものではありません。

| モデル | 回答方式 | 正答率 | 平均所要時間（秒） | 回答時間の中央値（秒） | 回答時間のP95（秒） | 1問あたりの平均（USD） |
|---|---|---:|---:|---:|---:|---:|
| Astra low | 根拠資料を使用 | 50/50 (100%) | (76.11 + 10.78) | 10.30 | 16.98 | $0.094601 |
| Astra low | 直接回答 | 33/50 (66%) | 22.69 | 17.57 | 48.71 | $0.036693 |
| DeepSeek V4.1 Flash max | 根拠資料を使用 | 41/50 (82%) | (76.11 + 111.58) | 93.93 | 231.25 | $0.009158 |
| DeepSeek V4.1 Flash max | 直接回答 | 10/50 (20%) | 198.54 | 168.71 | 446.76 | $0.015915 |
| GLM 5.3 Flash max | 根拠資料を使用 | 37/50 (74%) | (76.11 + 468.29) | 353.75 | 998.49 | $0.013171 |
| GLM 5.3 Flash max | 直接回答 | 3/50 (6%) | 1003.99 | 946.43 | 2166.98 | $0.024208 |

[全問題と回答](https://coldiceh.github.io/ocg-ruling-assistant/assets/benchmarks/ocg-50-20260924.html)

## データの出典

- [遊戯王 OCG 公式カードデータベースとカード Q&A](https://www.db.yugioh-card.com/yugiohdb/)
- 一般公開されているカードテキスト、FAQ、ルールブック、ルール学習資料

## ライセンス

コードは無料で使用・改変でき、自分の API キーで独自にデプロイすることもできます。条件として、本プロジェクトのコード（改変版を含む）を使ったサイト、bot、サービスは、画面上とすべての回答の末尾に作者のクレジットと本リポジトリへのリンクを表示し続ける必要があります。例：「Based on the OCG Ruling Assistant by おmaginai https://github.com/coldiceh/ocg-ruling-assistant」。削除したり、隠したり、他人の名前に変えたりしてはいけません。詳しくは [LICENSE](LICENSE) を参照してください。カードテキスト、公式 Q&A、ルール資料の権利はそれぞれの権利者に帰属し、このライセンスの対象外です。

## 免責事項

AI はルールを誤読したり、条件を見落としたり、誤った結論を出したりすることがあります。表示された根拠を確認してください。大会、店舗イベント、公式イベントでは、公式ルール、公式データベース、イベント主催者、現地ジャッジの判断に従ってください。
