# Yu-Gi-Oh! OCG / TCG Ruling Assistant

[中文](README.md) | [English](README.en.md) | [日本語](README.ja.md)

[Try TCG — English by default](https://tcg-ruling-assistant.vercel.app/) · [Use OCG](https://coldiceh.github.io/ocg-ruling-assistant/) · [Report an issue](https://github.com/coldiceh/ocg-ruling-assistant/issues)

Author: [おmaginai on Bilibili](https://space.bilibili.com/398617002). If it helps, please follow on Bilibili and star the project ⭐

Ask a Yu-Gi-Oh! ruling question. The assistant looks up card text, official Q&A and rule materials first, then gives a conclusion, its reasoning and the sources it cites. It is not an official KONAMI project and does not replace an event judge.

## How to use it

1. Describe the game state, the sequence of actions and the point you want confirmed.
2. Check the identified cards and card text. If a new card is not in the database yet, paste its full effect text.
3. Choose a model and reasoning level, then start. Only need the materials? Download the collected evidence and take it to another AI.

## How it works

It confirms the cards involved, finds evidence in card data, official Q&A, FAQs and rule materials, and then the model you chose answers from your question and that evidence, with citations.

OCG answers end with an experimental "ygopro engine reproduction" section: the situation is actually run in a YGOPro engine, and the result is for reference only. That engine has a batch of bugs fixed against official Q&A; see [ocg-ruling-engine](https://github.com/coldiceh/ocg-ruling-engine).

## TCG public preview

[Try it now](https://tcg-ruling-assistant.vercel.app/): English by default, with Chinese and Japanese available. It is a separate site from the OCG assistant; OCG precedents are labeled as such and are not presented as official TCG rulings. The hosted service shares a daily usage limit. [Overview and feedback guide](docs/tcg-public-preview.md)

## Public API (for bots)

Bots and other programs can call the OCG assistant directly; no sign-up is needed:

```bash
curl -sS --max-time 300 -X POST https://ocg-ruling-assistant.vercel.app/api/answer \
  -H 'Content-Type: application/json' \
  -d '{"question":"When Blue-Eyes Tyrant Dragon is destroyed by battle and sent to the GY, does its third effect activate in the GY?"}'
```

```python
import requests

r = requests.post(
    "https://ocg-ruling-assistant.vercel.app/api/answer",
    json={"question": "When Blue-Eyes Tyrant Dragon is destroyed by battle and sent to the GY, does its third effect activate in the GY?"},
    timeout=300,
)
print(r.json()["shortAnswer"])
```

## OCG evaluation: a fixed set of 50 questions

These results apply only to this OCG question set, not to TCG or to other questions.

| Model | Answer mode | Accuracy | Mean time (s) | Median answer time (s) | P95 answer time (s) | Average per question (USD) |
|---|---|---:|---:|---:|---:|---:|
| Astra low | Evidence-assisted | 50/50 (100%) | (76.11 + 10.78) | 10.30 | 16.98 | $0.094601 |
| Astra low | Direct answer | 33/50 (66%) | 22.69 | 17.57 | 48.71 | $0.036693 |
| DeepSeek V4.1 Flash max | Evidence-assisted | 41/50 (82%) | (76.11 + 111.58) | 93.93 | 231.25 | $0.009158 |
| DeepSeek V4.1 Flash max | Direct answer | 10/50 (20%) | 198.54 | 168.71 | 446.76 | $0.015915 |
| GLM 5.3 Flash max | Evidence-assisted | 37/50 (74%) | (76.11 + 468.29) | 353.75 | 998.49 | $0.013171 |
| GLM 5.3 Flash max | Direct answer | 3/50 (6%) | 1003.99 | 946.43 | 2166.98 | $0.024208 |

[Full questions and answers](https://coldiceh.github.io/ocg-ruling-assistant/assets/benchmarks/ocg-50-20260924.html)

## Data sources

- [Official Yu-Gi-Oh! OCG Card Database and Q&A](https://www.db.yugioh-card.com/yugiohdb/)
- Publicly accessible card text, FAQs, rulebooks, and rule-learning materials

## License

You may use and modify the code for free, and run your own deployment with your own API keys. The condition: any website, bot, or service built with this code (including modified versions) must keep the author credit and a link to this repository visible in its interface and at the end of every answer, for example "Based on the OCG Ruling Assistant by おmaginai https://github.com/coldiceh/ocg-ruling-assistant". It must not be removed, hidden, or changed to credit someone else. See [LICENSE](LICENSE) for the full terms. Card text, official Q&A, and rule documents belong to their respective rights holders and are not covered by this license.

## Disclaimer

AI can misread rules, miss conditions, or reach a wrong conclusion, so check the evidence shown. For tournaments, local events and official events, follow the official rules, the official database, the event organizer and the judges on site.
