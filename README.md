# 游戏王 OCG / TCG 裁定助手 · Yu-Gi-Oh! Ruling Assistant

[中文](README.md) | [English](README.en.md) | [日本語](README.ja.md)

[试玩 TCG（默认英文）](https://tcg-ruling-assistant.vercel.app/) · [使用 OCG](https://coldiceh.github.io/ocg-ruling-assistant/) · [问题反馈](https://github.com/coldiceh/ocg-ruling-assistant/issues)

作者：B站 [おmaginai](https://space.bilibili.com/398617002)。觉得有用求关注 B 站，也求给项目点个 Star ⭐

输入游戏王裁定问题，助手先查卡文、官方 Q&A 和规则资料，再给出结论、理由和引用来源。不是 KONAMI 官方项目，也不替代现场裁判。

## 怎么用

1. 写清场面、操作顺序和要确认的点。
2. 核对识别出的卡片和卡文；新卡还没收录时，粘贴完整效果文本。
3. 选模型和思考档位，开始分析。只要资料的话，可以只下载整理好的证据，交给别的 AI。

## 怎么工作

先确认问题涉及的卡，再从卡片资料、官方 Q&A、FAQ 和规则资料里找依据，最后由你选的模型结合原题和依据作答，并附上引用来源。

OCG 版的回答后面还有一段「ygopro 引擎复现」（实验性）：把题目的局面放进 YGOPro 引擎实际跑一遍，结果只作参考。用的引擎对照官方问答修过一批 bug，见 [ocg-ruling-engine](https://github.com/coldiceh/ocg-ruling-engine)。

## TCG 公开试用版

[立即试玩](https://tcg-ruling-assistant.vercel.app/)：默认英文，可切换中文或日文。它和 OCG 版是两个独立站点；引用 OCG 先例时会标明，不当作 TCG 官方裁定。公开服务共用每日额度。[介绍与反馈方式（English）](docs/tcg-public-preview.md)

## 公开接口（bot 可直接调用）

QQ 机器人等程序可以直接调用 OCG 版的接口，不需要申请：

```bash
curl -sS --max-time 300 -X POST https://ocg-ruling-assistant.vercel.app/api/answer \
  -H 'Content-Type: application/json' \
  -d '{"question":"青眼暴君龙被战斗破坏并送去墓地后，它的③效果是在墓地发动还是在场上发动？"}'
```

```python
import requests

r = requests.post(
    "https://ocg-ruling-assistant.vercel.app/api/answer",
    json={"question": "青眼暴君龙被战斗破坏并送去墓地后，它的③效果是在墓地发动还是在场上发动？"},
    timeout=300,
)
print(r.json()["shortAnswer"])
```

## OCG 固定 50 题测试

只对应这组 OCG 题目，不代表 TCG 或其他问题的准确率。

| 模型 | 回答方式 | 正确率 | 平均耗时（秒） | 回答中位数（秒） | 回答P95（秒） | 每题平均（USD） |
|---|---|---:|---:|---:|---:|---:|
| Astra low | 证据辅助 | 50/50（100%） | (76.11 + 10.78) | 10.30 | 16.98 | $0.094601 |
| Astra low | 直接作答 | 33/50（66%） | 22.69 | 17.57 | 48.71 | $0.036693 |
| DeepSeek V4.1 Flash max | 证据辅助 | 41/50（82%） | (76.11 + 111.58) | 93.93 | 231.25 | $0.009158 |
| DeepSeek V4.1 Flash max | 直接作答 | 10/50（20%） | 198.54 | 168.71 | 446.76 | $0.015915 |
| GLM 5.3 Flash max | 证据辅助 | 37/50（74%） | (76.11 + 468.29) | 353.75 | 998.49 | $0.013171 |
| GLM 5.3 Flash max | 直接作答 | 3/50（6%） | 1003.99 | 946.43 | 2166.98 | $0.024208 |

[完整题目与答案](https://coldiceh.github.io/ocg-ruling-assistant/assets/benchmarks/ocg-50-20260924.html)

## 数据来源

- [游戏王 OCG 官方卡片数据库与 Q&A](https://www.db.yugioh-card.com/yugiohdb/)
- 公开的卡片文本、FAQ、规则书与规则学习资料

## 许可证

代码可以免费使用、修改，也可以用自己的 API key 自己部署。条件是：用本项目代码（含修改版）做的网站、bot 或服务，必须在界面上和每条回答末尾保留作者署名和本仓库链接，例如“基于 おmaginai 的游戏王裁定助手 https://github.com/coldiceh/ocg-ruling-assistant”，不能删掉、藏起来或改成别人。完整条款见 [LICENSE](LICENSE)。卡片文本、官方 Q&A 和规则资料的权利属于各自的权利人，不在本许可证范围内。

## 免责声明

AI 可能误读规则、遗漏条件或给出错误结论，请结合显示的依据核对。正式比赛、店赛和官方活动请以官方规则、官方数据库、赛事主办方与现场裁判为准。
