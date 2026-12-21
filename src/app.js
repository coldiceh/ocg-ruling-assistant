"use strict";

// Card identities and aliases must come from the synchronized, versioned data set.
// Keeping an empty offline index prevents the browser fallback from silently
// treating a handful of historical examples as authoritative card knowledge.
const baseCardIndex = [];
const PAGE_TITLE = document.title;
const localeStorageKey = "ocg-ui-locale:v1";
const supportedLocales = ["zh-CN", "en", "ja"];
const localeNames = { "zh-CN": "中文", en: "English", ja: "日本語" };
const visibleSourceTranslations = new Map();
const pendingSourceTranslations = new Map();
const uiTranslations = {
  en: {
    "觉得好用？求关注作者 B 站、求给项目点个 Star，也欢迎分享给朋友。": "Finding it useful? Please follow the author on Bilibili, star the project on GitHub, and share it with friends.",
    "B 站关注 おmaginai": "Follow おmaginai on Bilibili",
    "给项目 Star": "Star on GitHub",
    "觉得有用求关注作者 B 站": "Found it useful? Please follow the author on Bilibili",
    "，也求给项目点个 Star：": "and star the project:",
    "输入问题": "Ask a question", "输入卡片、场面、连锁和需要判断的处理节点。": "Describe the cards, game state, Chain, and decision point.",
    "裁定模型": "Ruling model", "裁定流程": "Ruling process", "准备就绪": "Ready", "仅准备证据包": "Prepare evidence only", "仅引擎复现": "Engine replay only",
    "准备证据": "Evidence preparation", "Luna（默认）": "Luna (default)",
    "查询": "Ask", "查询中…": "Working…", "证据包已准备": "Evidence prepared", "下载证据包": "Download evidence", "下载诊断": "Download diagnostics",
    "裁定结论": "Ruling", "未分析": "Not analyzed", "理由": "Reasoning", "相关卡片": "Related cards",
    "资料来源": "Sources", "风险提示": "Cautions", "最终裁定今日额度": "Today's ruling allowance",
    "每日北京时间 0 点更新。": "Resets daily at midnight Beijing time.", "免责声明": "Disclaimer",
    "白天模式": "Light mode", "黑夜模式": "Dark mode", "分析中": "Analyzing", "正在分析": "Analyzing",
    "分析完成": "Analysis complete", "资料来源": "Sources", "查看本次引用原文": "Read cited source",
    "问题": "Question", "回答": "Answer", "详细情境": "Detailed situation", "正文": "Text", "卡片文本": "Card text",
    "来源语言": "Source language", "机器译文": "Machine translation", "查看原文": "Show original", "查看译文": "Show translation",
    "翻译": "Translate", "翻译中…": "Translating…", "翻译暂不可用，显示原文。": "Translation unavailable. Showing the original.",
    "打开出处": "Open source", "回答语言": "Answer language", "规则分析": "Rule analysis", "裁定分析": "Ruling analysis",
    "官方依据": "Official source", "官方直接裁定": "Official ruling", "需要核对": "Needs review", "条件性规则分析": "Conditional analysis",
    "需要补充": "More information needed", "需要补充信息": "More information needed", "预算限制": "Budget limit",
    "今日预算已用完": "Today's budget is exhausted", "风控提醒": "Access notice", "公开问答暂时受限": "Public answers temporarily limited",
    "模型服务暂不可用": "Model service unavailable", "裁定生成异常": "Answer generation failed",
    "试用版 · 复杂裁定请核对依据": "Trial version · Check sources for complex rulings",
    "未配置模型能力接口；默认 GPT-6 Astra low 尚未确认可用。": "Model availability is not configured; the default GPT-6 Astra low has not been verified.",
    "模型能力接口不可用；默认 GPT-6 Astra low 尚未确认可用。": "Model availability could not be checked; the default GPT-6 Astra low has not been verified.",
  },
  ja: {
    "觉得好用？求关注作者 B 站、求给项目点个 Star，也欢迎分享给朋友。": "役に立ったら、作者の Bilibili のフォローと GitHub での Star をお願いします。友達へのシェアも歓迎です。",
    "B 站关注 おmaginai": "Bilibili で おmaginai をフォロー",
    "给项目 Star": "GitHub で Star",
    "觉得有用求关注作者 B 站": "役に立ったら作者の Bilibili をフォロー",
    "，也求给项目点个 Star：": "、プロジェクトに Star をお願いします：",
    "输入问题": "質問を入力", "输入卡片、场面、连锁和需要判断的处理节点。": "カード、盤面、チェーン、判断したい処理を入力してください。",
    "裁定模型": "裁定モデル", "裁定流程": "裁定の進行", "准备就绪": "準備完了", "仅准备证据包": "根拠資料のみ準備", "仅引擎复现": "エンジン再現のみ",
    "准备证据": "根拠資料の準備", "Luna（默认）": "Luna（既定）",
    "查询": "質問する", "查询中…": "処理中…", "证据包已准备": "根拠資料の準備完了", "下载证据包": "根拠資料をダウンロード", "下载诊断": "診断情報をダウンロード",
    "裁定结论": "裁定結果", "未分析": "未分析", "理由": "理由", "相关卡片": "関連カード",
    "资料来源": "参照資料", "风险提示": "注意事項", "最终裁定今日额度": "本日の裁定枠",
    "每日北京时间 0 点更新。": "北京時間の毎日0時に更新されます。", "免责声明": "免責事項",
    "白天模式": "ライトモード", "黑夜模式": "ダークモード", "分析中": "分析中", "正在分析": "分析中",
    "分析完成": "分析完了", "查看本次引用原文": "引用した原文を読む",
    "问题": "質問", "回答": "回答", "详细情境": "詳しい状況", "正文": "本文", "卡片文本": "カードテキスト",
    "来源语言": "原文の言語", "机器译文": "機械翻訳", "查看原文": "原文を表示", "查看译文": "翻訳を表示",
    "翻译": "翻訳", "翻译中…": "翻訳中…", "翻译暂不可用，显示原文。": "翻訳できません。原文を表示しています。",
    "打开出处": "出典を開く", "回答语言": "回答の言語", "规则分析": "ルール分析", "裁定分析": "裁定分析",
    "官方依据": "公式資料", "官方直接裁定": "公式裁定", "需要核对": "確認が必要", "条件性规则分析": "条件付き分析",
    "需要补充": "情報が必要", "需要补充信息": "情報が必要", "预算限制": "利用枠の制限",
    "今日预算已用完": "本日の利用枠を使い切りました", "风控提醒": "利用上の注意", "公开问答暂时受限": "公開質問を一時制限中",
    "模型服务暂不可用": "モデルサービスを利用できません", "裁定生成异常": "回答の生成に失敗しました",
  },
};
Object.assign(uiTranslations.en, {
  "游戏王 OCG AI裁定": "Yu-Gi-Oh! OCG Ruling Assistant", "清空": "Clear", "调试": "Debug",
  "证据包已生成": "Evidence package ready", "准备完成": "Preparation complete", "尚未请求最终裁定": "Final ruling has not been requested",
  "可下载本题提交给最终裁定模型的实际材料。": "Download the exact materials sent to the final ruling model.",
  "本题未取得可下载的证据包。": "No downloadable evidence package is available for this question.",
  "本次只准备材料，未调用最终裁定模型。": "Only evidence was prepared; the final model was not called.",
  "理解问题": "Understand question", "提取卡名": "Identify cards", "检索卡片文本": "Retrieve card text",
  "检索规则资料": "Retrieve rules", "生成裁定": "Generate ruling",
  "正在判断是否为裁定相关问题，并检查当前服务状态。": "Checking the question and service status.",
  "正在识别卡名候选，并准备查询卡片资料。": "Identifying card names and preparing card lookup.",
  "正在匹配本地资料、百鸽卡片资料和用户提供文本。": "Matching local data, card data, and supplied text.",
  "正在补充检索线索、查找相关 Q&A、FAQ 和规则资料，并整理证据。": "Finding relevant Q&A, FAQ, and rule sources.",
  "正在根据已准备的资料生成裁定分析。": "Generating an analysis from the prepared evidence.",
  "本次回答：最新版": "Answer version: latest", "处理结果": "Result", "资料服务": "Source service",
  "资料库准备中": "Preparing source data", "平均出答案时间暂不可用。": "Average answer time unavailable.",
  "暂无该模型的成功回答耗时样本。": "No successful timing samples for this model yet.",
  "平均出答案时间统计已关闭。": "Answer-time statistics are disabled.",
  "平均出答案时间暂不可用（未配置统计存储）。": "Answer-time statistics are not configured.",
  "平均出答案时间暂时读取失败。": "Answer-time statistics could not be loaded.",
  "GPT最终裁定": "GPT final ruling", "官方 GPT（本站每日额度）": "Official GPT (this site's daily allowance)",
  "未读取": "Unavailable", "暂不可用": "Unavailable",
  "在 GitHub 反馈这个回答": "Report this answer on GitHub", "暂无卡图": "No card image",
  "用户提供文本": "User-provided text", "本地数据库": "Local database",
  "先行卡": "Pre-release card", "萌卡先行卡": "MyCard pre-release card",
  "暂未读取到效果文本。": "Card text is unavailable.", "卡片文本 / FAQ / 相关资料": "Card text / FAQ / related sources",
  "已有资料可供分析，但部分条件仍需核对": "Available sources support analysis, but some conditions need review",
  "缺少作出判断所需的场景或卡片资料": "The scenario or card information is incomplete",
  "API 预算守卫": "API budget limit", "非规则问题风控": "Question access control",
  "服务范围": "Service scope", "本题不在服务范围": "Question outside service scope", "仅支持游戏王规则与裁定": "Yu-Gi-Oh! rules and rulings only",
  "卡片 FAQ": "Card FAQ", "规则资料": "Rule source", "官方 Q&A": "Official Q&A", "百鸽卡片文本": "Baige card text",
  "规则书资料": "Rulebook", "逐步证据判读": "Evidence analysis", "形式规则验证": "Formal rule check", "相关资料": "Related source",
});
Object.assign(uiTranslations.ja, {
  "游戏王 OCG AI裁定": "遊戯王 OCG 裁定アシスタント", "清空": "消去", "调试": "デバッグ",
  "证据包已生成": "根拠資料を準備しました", "准备完成": "準備完了", "尚未请求最终裁定": "最終裁定はまだ依頼していません",
  "可下载本题提交给最终裁定模型的实际材料。": "最終裁定モデルに送る資料をダウンロードできます。",
  "本题未取得可下载的证据包。": "ダウンロード可能な根拠資料がありません。",
  "本次只准备材料，未调用最终裁定模型。": "資料のみ準備し、最終モデルは呼び出していません。",
  "理解问题": "質問を確認", "提取卡名": "カード名を特定", "检索卡片文本": "カードテキストを検索",
  "检索规则资料": "ルール資料を検索", "生成裁定": "裁定を生成",
  "正在判断是否为裁定相关问题，并检查当前服务状态。": "質問とサービスの状態を確認しています。",
  "正在识别卡名候选，并准备查询卡片资料。": "カード名の候補を確認しています。",
  "正在匹配本地资料、百鸽卡片资料和用户提供文本。": "カード資料と入力されたテキストを照合しています。",
  "正在补充检索线索、查找相关 Q&A、FAQ 和规则资料，并整理证据。": "関連する Q&A、FAQ、ルール資料を探しています。",
  "正在根据已准备的资料生成裁定分析。": "準備した資料をもとに裁定を生成しています。",
  "本次回答：最新版": "回答バージョン：最新版", "处理结果": "結果", "资料服务": "資料サービス",
  "资料库准备中": "資料を準備中", "平均出答案时间暂不可用。": "平均回答時間を取得できません。",
  "暂无该模型的成功回答耗时样本。": "このモデルの回答時間データはまだありません。",
  "平均出答案时间统计已关闭。": "回答時間の集計は無効です。",
  "平均出答案时间暂不可用（未配置统计存储）。": "回答時間の集計は設定されていません。",
  "平均出答案时间暂时读取失败。": "回答時間を読み込めませんでした。",
  "GPT最终裁定": "GPT 最終裁定", "官方 GPT（本站每日额度）": "公式 GPT（本サイトの1日あたり利用枠）",
  "未读取": "取得不可", "暂不可用": "利用できません",
  "在 GitHub 反馈这个回答": "この回答を GitHub で報告", "暂无卡图": "カード画像なし",
  "用户提供文本": "ユーザー提供のテキスト", "本地数据库": "ローカルデータベース",
  "先行卡": "先行カード", "萌卡先行卡": "MyCard 先行カード",
  "暂未读取到效果文本。": "カードテキストを取得できません。", "卡片文本 / FAQ / 相关资料": "カードテキスト / FAQ / 関連資料",
  "已有资料可供分析，但部分条件仍需核对": "資料に基づいて分析できますが、一部の条件は確認が必要です",
  "缺少作出判断所需的场景或卡片资料": "判断に必要な状況またはカード資料が不足しています",
  "API 预算守卫": "API 利用枠", "非规则问题风控": "質問の利用制限",
  "服务范围": "対応範囲", "本题不在服务范围": "この質問は対応範囲外です", "仅支持游戏王规则与裁定": "遊戯王のルール・裁定に対応",
  "卡片 FAQ": "カード FAQ", "规则资料": "ルール資料", "官方 Q&A": "公式 Q&A", "百鸽卡片文本": "百鴿カードテキスト",
  "试用版 · 复杂裁定请核对依据": "試用版 · 複雑な裁定は根拠を確認してください",
  "未配置模型能力接口；默认 GPT-6 Astra low 尚未确认可用。": "モデルの利用状況を取得する設定がありません。既定の GPT-6 Astra low は利用可能か確認できていません。",
  "模型能力接口不可用；默认 GPT-6 Astra low 尚未确认可用。": "モデルの利用状況を確認できません。既定の GPT-6 Astra low は利用可能か確認できていません。",
  "规则书资料": "ルールブック", "逐步证据判读": "根拠の分析", "形式规则验证": "形式ルールの確認", "相关资料": "関連資料",
});
// Page layout of 2026-12-16 (index.html, layout.js): header, the result rows and the 详情 toggles.
// The engine statuses are the section's own first line (backend/engineRepro/concise.mjs); the section's
// text itself is Chinese and is shown as it is.
Object.assign(uiTranslations.en, {
  "游戏王 OCG": "Yu-Gi-Oh! OCG", "AI 裁定": "AI Rulings", "卡片文本 / Q&A / FAQ": "Card text / Q&A / FAQ",
  "bilibili：关注 おmaginai": "bilibili: follow おmaginai", "Star：给项目点个 Star": "Star: star the project on GitHub",
  "白天": "Light mode", "黑夜": "Dark mode", "切换到白天模式": "Switch to light mode", "切换到黑夜模式": "Switch to dark mode",
  "生成答案": "Generate the answer", "资料分析": "Analysis", "引擎复现": "Engine replay", "详情": "Details",
  "理由与引用": "Reasoning & citations", "引擎实际情况": "Engine details", "引擎里的实际情况": "Engine details",
  "收起": "Collapse", "依据": "Based on", "用时": "Time taken",
  "已复现": "Reproduced", "部分复现": "Partly reproduced", "未得出结果": "No result", "未复现": "Not reproduced",
  "不适用": "Not applicable", "仅确认卡片状态": "Card state only", "未完成": "Not finished",
  "ygopro（MyCard 版核心），实验性功能。": "ygopro (MyCard core), experimental.",
  "ygopro 只显示它运行的结果，卡片脚本可能有 bug，不代表官方裁定。": "ygopro only shows what it ran; card scripts may have bugs, and this is not an official ruling.",
});
Object.assign(uiTranslations.ja, {
  "游戏王 OCG": "遊戯王 OCG", "AI 裁定": "AI 裁定", "卡片文本 / Q&A / FAQ": "カードテキスト / Q&A / FAQ",
  "bilibili：关注 おmaginai": "bilibili：おmaginai をフォロー", "Star：给项目点个 Star": "Star：GitHub でプロジェクトに Star",
  "白天": "ライトモード", "黑夜": "ダークモード", "切换到白天模式": "ライトモードに切り替え", "切换到黑夜模式": "ダークモードに切り替え",
  "生成答案": "回答を生成", "资料分析": "資料分析", "引擎复现": "エンジン再現", "详情": "詳細",
  "理由与引用": "理由と引用", "引擎实际情况": "エンジンの詳細", "引擎里的实际情况": "エンジンの詳細",
  "收起": "閉じる", "依据": "根拠", "用时": "所要時間",
  "已复现": "再現済み", "部分复现": "一部再現", "未得出结果": "結果なし", "未复现": "未再現",
  "不适用": "対象外", "仅确认卡片状态": "カード状態のみ", "未完成": "未完了",
  "ygopro（MyCard 版核心），实验性功能。": "ygopro（MyCard 版コア）、実験的機能。",
  "ygopro 只显示它运行的结果，卡片脚本可能有 bug，不代表官方裁定。": "ygopro は実行結果を示すだけで、カードスクリプトに不具合がある可能性があり、公式裁定ではありません。",
});
let selectedUiLocale = "zh-CN";
let lastModelStatusText = "准备就绪";
let lastPublicBudgetStatus = null;
function tr(value) { return uiTranslations[selectedUiLocale]?.[value] || value; }
function lt(zh, en, ja) { return selectedUiLocale === "en" ? en : selectedUiLocale === "ja" ? ja : zh; }
function readInitialLocale() {
  try { const value = localStorage.getItem(localeStorageKey); if (supportedLocales.includes(value)) return value; } catch { /* Optional preference. */ }
  return "zh-CN";
}
function applyUiLocale(locale) {
  selectedUiLocale = supportedLocales.includes(locale) ? locale : "zh-CN";
  document.documentElement.lang = selectedUiLocale;
  // The three language buttons are written in their own language, so a reader who cannot read the
  // current page language still finds theirs; the current one is marked pressed.
  for (const button of ui.localeButtons || []) {
    button.setAttribute("aria-pressed", String(button.dataset.locale === selectedUiLocale));
  }
  const staticLabels = {
    "#brandGame": "游戏王 OCG", "#brandTitle": "AI 裁定", "#brandTag": "卡片文本 / Q&A / FAQ",
    "#answerSupportFollow": "觉得有用求关注作者 B 站",
    "#answerSupportStar": "，也求给项目点个 Star：",
    "#askTitle": "问题", "#askHint": "输入卡片、场面、连锁和需要判断的处理节点。", "#clearButton": "清空",
    "#rulingModelLabel": "裁定模型", "#flowLabel": "裁定流程",
    "#evidenceSelectorLabel": "准备证据", "#evidenceSelectorDefault": "Luna（默认）",
    "#prepareEvidenceButton": "仅准备证据包", "#engineOnlyButton": "仅引擎复现", "#evidencePackageTitle": "证据包已准备",
    "#evidencePackageDownload": "下载证据包", "#evidenceDiagnosticsDownload": "下载诊断",
    "#ragLabel": "资料分析", "#engineLabel": "引擎复现", "#questionsTitle": "风险提示", "#moreLabel": "详情",
    "#reasonSummaryText": "理由与引用", "#reasonOpenTitle": "理由与引用",
    "#engineSummaryText": "引擎实际情况", "#engineOpenTitle": "引擎里的实际情况",
    "#cardSummaryText": "相关卡片", "#cardOpenTitle": "相关卡片", "#cardsTitle": "相关卡片",
    "#sourceSummaryText": "资料来源", "#sourceOpenTitle": "资料来源", "#sourcesTitle": "资料来源",
    "#basisLabel": "依据", "#timingTitle": "用时",
    "#budgetTitle": "最终裁定今日额度", "#disclaimerTitle": "免责声明",
    "#simulationTitle": "模拟器验证", "#cardImagePlaceholder": "暂无卡图",
  };
  for (const [selector, original] of Object.entries(staticLabels)) {
    const node = document.querySelector(selector); if (node) node.textContent = tr(original);
  }
  for (const node of document.querySelectorAll(".collapse-text")) node.textContent = tr("收起");
  for (const [selector, original] of [["#bilibiliLink", "bilibili：关注 おmaginai"], ["#starLink", "Star：给项目点个 Star"]]) {
    const link = document.querySelector(selector);
    if (link) { link.title = tr(original); link.setAttribute("aria-label", tr(original)); }
  }
  if (ui.questionInput) ui.questionInput.placeholder = selectedUiLocale === "en"
    ? "Enter an OCG ruling question…" : selectedUiLocale === "ja"
      ? "OCGの裁定に関する質問を入力…" : "输入需要分析的 OCG 裁定问题...";
  if (ui.themeToggle) applyTheme(document.body.classList.contains("theme-night") ? "night" : "day");
  if (ui.clearButton) {
    ui.clearButton.title = tr("清空");
    ui.clearButton.setAttribute("aria-label", tr("清空"));
  }
  const disclaimer = document.querySelector(".disclaimer-panel p");
  if (disclaimer) disclaimer.textContent = lt(
    "本项目不是 KONAMI 官方项目，分析结果不代表官方裁定。AI 生成内容和规则检索可能存在错误；正式比赛请以官方规则、官方数据库和现场裁判判断为准。",
    "This is not an official KONAMI project. Its analysis is not an official ruling. AI answers and retrieved rules may contain errors. For tournaments, follow official rules, the official database, and the judge on site.",
    "本プロジェクトは KONAMI の公式サービスではなく、分析結果は公式裁定ではありません。AI の回答やルール検索には誤りがあり得ます。大会では公式ルール、公式データベース、現地のジャッジの判断を優先してください。",
  );
  if (ui.analyzeButtonText) ui.analyzeButtonText.textContent = tr(ui.analyzeButton?.getAttribute("aria-busy") === "true" ? "查询中…"
    : preparedOnlyResult ? "生成答案" : "查询");
  if (ui.stepsTitle) ui.stepsTitle.textContent = tr("理由");
  if (ui.budgetHint) ui.budgetHint.textContent = tr("每日北京时间 0 点更新。");
  if (ui.deploymentLabel) ui.deploymentLabel.textContent = tr(appConfig.deploymentLabel);
  document.title = appConfig.deploymentLabel ? `${tr(PAGE_TITLE)} · ${tr(appConfig.deploymentLabel)}` : tr(PAGE_TITLE);
  updateModelStatus(lastModelStatusText);
  renderRulingModelOptions();
  if (lastPublicBudgetStatus) renderBudgetStatus(lastPublicBudgetStatus);
  if (activeAnalysisPhase) {
    if (ui.confidenceText) ui.confidenceText.textContent = tr("分析中");
    if (ui.verdictTitle) ui.verdictTitle.textContent = tr("正在分析");
    if (ui.verdictBody) ui.verdictBody.textContent = tr(getPendingStages()[Math.max(0, pendingStageIndex)]?.body || pendingStages[0].body);
    if (ui.stepsTitle) ui.stepsTitle.textContent = tr("裁定流程");
    renderPendingStages(getPendingStages());
  }
  if (lastRenderedBackendAnswer && !activeAnalysisPhase) renderBackendAnswer(lastRenderedBackendAnswer);
}
const DEFAULT_RULING_MODEL_PROFILE = "bai-astra-low";
const publicAnswerPreparationStorageKey = "ocg-public-answer-preparation-id";
const FALLBACK_RULING_MODEL_PROFILE = Object.freeze({
  id: DEFAULT_RULING_MODEL_PROFILE,
  label: "GPT-6 Astra · 思考 low（可用性未确认）",
  provider: "bai",
  model: "gpt-6-astra",
  reasoningEffort: "low",
  available: false,
  answerLatency: null,
});
const ui = {
  deploymentLabel: document.querySelector("#deploymentLabel"),
  answerSupport: document.querySelector("#answerSupport"),
  questionInput: document.querySelector("#questionInput"),
  analyzeButton: document.querySelector("#analyzeButton"),
  analyzeButtonText: document.querySelector("#analyzeButtonText"),
  prepareEvidenceButton: document.querySelector("#prepareEvidenceButton"),
  engineOnlyButton: document.querySelector("#engineOnlyButton"),
  evidencePackagePanel: document.querySelector("#evidencePackagePanel"),
  evidencePackageStatus: document.querySelector("#evidencePackageStatus"),
  evidencePackageDownload: document.querySelector("#evidencePackageDownload"),
  evidenceDiagnosticsDownload: document.querySelector("#evidenceDiagnosticsDownload"),
  rulingModelSelect: document.querySelector("#rulingModelSelect"),
  evidenceSelector: document.querySelector("#evidenceSelector"),
  rulingModelStatus: document.querySelector("#rulingModelStatus"),
  rulingModelLatency: document.querySelector("#rulingModelLatency"),
  clearButton: document.querySelector("#clearButton"),
  resultGrid: document.querySelector("#resultGrid"),
  confidenceText: document.querySelector("#confidenceText"),
  verdictBlock: document.querySelector(".verdict-block"),
  verdictTitle: document.querySelector("#verdictTitle"),
  answerLocaleStatus: document.querySelector("#answerLocaleStatus"),
  rulingBasisText: document.querySelector("#rulingBasisText"),
  verdictBody: document.querySelector("#verdictBody"),
  subAnswersPanel: document.querySelector("#subAnswersPanel"),
  parserDebugPanel: document.querySelector("#parserDebugPanel"),
  parserDebugOutput: document.querySelector("#parserDebugOutput"),
  pipelineDebugToggle: document.querySelector("#pipelineDebugToggle"),
  modelStatusText: document.querySelector("#modelStatusText"),
  stepsTitle: document.querySelector("#stepsTitle"),
  stepsList: document.querySelector("#stepsList"),
  pipelineTimingPanel: document.querySelector("#pipelineTimingPanel"),
  pipelineStageList: document.querySelector("#pipelineStageList"),
  pipelineElapsedText: document.querySelector("#pipelineElapsedText"),
  reasonBlock: document.querySelector(".reason-block"),
  questionsList: document.querySelector("#questionsList"),
  riskBlock: document.querySelector(".risk-block"),
  sourcesList: document.querySelector("#sourcesList"),
  sourcesTitle: document.querySelector("#sourcesTitle"),
  sourceTrace: document.querySelector(".source-trace"),
  simulationPanel: document.querySelector("#simulationPanel"),
  simulationStatus: document.querySelector("#simulationStatus"),
  simulationSummary: document.querySelector("#simulationSummary"),
  simulationDetails: document.querySelector("#simulationDetails"),
  sourceStatus: document.querySelector("#sourceStatus"),
  statusDot: document.querySelector(".status-dot"),
  syncInfo: document.querySelector("#syncInfo"),
  cardPanel: document.querySelector("#cardPanel"),
  cardTabs: document.querySelector("#cardTabs"),
  cardStatus: document.querySelector("#cardStatus"),
  cardPreview: document.querySelector("#cardPreview"),
  cardImage: document.querySelector("#cardImage"),
  cardImagePlaceholder: document.querySelector("#cardImagePlaceholder"),
  cardName: document.querySelector("#cardName"),
  cardMeta: document.querySelector("#cardMeta"),
  cardEffect: document.querySelector("#cardEffect"),
  cardSourceLink: document.querySelector("#cardSourceLink"),
  themeToggle: document.querySelector("#themeToggle"),
  localeButtons: [...document.querySelectorAll(".locale-button[data-locale]")],
  budgetPanel: document.querySelector("#budgetPanel"),
  budgetHint: document.querySelector("#budgetHint"),
  budgetBucketList: document.querySelector("#budgetBucketList"),
  budgetCapButton: document.querySelector("#budgetCapButton"),
  budgetResetButton: document.querySelector("#budgetResetButton"),
  adminLabPanel: document.querySelector("#adminLabPanel"),
  adminLabWorkspace: document.querySelector("#adminLabWorkspace"),
  adminLoginForm: document.querySelector("#adminLoginForm"),
  adminPasswordInput: document.querySelector("#adminPasswordInput"),
  adminLoginButton: document.querySelector("#adminLoginButton"),
  adminLoginStatus: document.querySelector("#adminLoginStatus"),
  adminSessionBadge: document.querySelector("#adminSessionBadge"),
  adminLogoutButton: document.querySelector("#adminLogoutButton"),
  adminRiskControlStatus: document.querySelector("#adminRiskControlStatus"),
  adminRiskControlState: document.querySelector("#adminRiskControlState"),
  adminRiskControlDetails: document.querySelector("#adminRiskControlDetails"),
  adminRiskControlActionStatus: document.querySelector("#adminRiskControlActionStatus"),
  adminRiskControlUnlockButton: document.querySelector("#adminRiskControlUnlockButton"),
  adminBudgetPools: document.querySelector("#adminBudgetPools"),
  adminBudgetActionStatus: document.querySelector("#adminBudgetActionStatus"),
  adminHistoryRefreshButton: document.querySelector("#adminHistoryRefreshButton"),
  adminHistoryStatus: document.querySelector("#adminHistoryStatus"),
  adminHistoryList: document.querySelector("#adminHistoryList"),
  adminQuestionHistoryRefreshButton: document.querySelector("#adminQuestionHistoryRefreshButton"),
  adminQuestionHistoryStatus: document.querySelector("#adminQuestionHistoryStatus"),
  adminQuestionHistoryList: document.querySelector("#adminQuestionHistoryList"),
  adminQuestionHistoryOlderButton: document.querySelector("#adminQuestionHistoryOlderButton"),
  adminEvaluationRefreshButton: document.querySelector("#adminEvaluationRefreshButton"),
  adminEvaluationStatus: document.querySelector("#adminEvaluationStatus"),
  adminEvaluationSelect: document.querySelector("#adminEvaluationSelect"),
  adminEvaluationLoadButton: document.querySelector("#adminEvaluationLoadButton"),
};

let appConfig = {
  deploymentLabel: "",
  adminPageUrl: "",
  answerApiUrl: "",
  modelLabel: "",
  budgetApiUrl: "",
  engineEnabled: false,
  rulingVersionIds: ["latest"],
  defaultRulingModelProfile: DEFAULT_RULING_MODEL_PROFILE,
  rulingModelProfiles: fallbackRulingModelProfiles(),
};
let syncedCards = [];
let sourceMeta = null;
let sourceLoadError = "";
let analysisRequestId = 0;
let analysisTimer = 0;
let activeAnalysisAbortController = null;
let activeAnalysisPhase = null;
const cardDetailsCache = new Map();
let visibleCards = [];
let selectedCardIndex = 0;
let lastRenderedBackendAnswer = null;
let lastSubmittedQuestion = "";
let debugUiEnabled = false;
let adminUiEnabled = false;
let adminSession = {
  authenticated: false,
  csrfToken: "",
  expiresAt: "",
};
let adminCapabilityState = null;
let adminRiskControlState = null;
let adminCurrentRun = null;
let adminCurrentRunId = "";
let adminAfterSequence = 0;
let adminFollowGeneration = 0;
let adminStreamAbortController = null;
let adminClientStartedAt = 0;
let adminElapsedTimer = 0;
let adminEvaluationCases = [];
let adminComparisonRunning = false;
let adminComparisonOptions = [];
const adminQuestionHistoryShownIds = new Set();
let adminQuestionHistoryNextOffset = null;
const adminExecuteAttemptedRunIds = new Set();
const adminStageStates = new Map();
const adminCurrentRunStorageKey = "ocg-admin-current-run:v1";
const themeStorageKey = "ocg-ruling-theme:v1";
let selectedRulingModelProfile = DEFAULT_RULING_MODEL_PROFILE;
let rulingModelCapabilitiesAvailable = false;
let rulingModelSelectionWasManual = false;
let preparedEvidencePackage = null;
let preparedEvidenceDiagnostics = null;
// A prepare-only result the page can still finalize ({ preparationId, question, requestedRulingVersion, progress }).
let preparedOnlyResult = null;
let selectedRulingVersion = "latest";
const pendingStages = [
  { id: "understand", label: "理解问题", body: "正在判断是否为裁定相关问题，并检查当前服务状态。" },
  { id: "extract_card_names", label: "提取卡名", body: "正在识别卡名候选，并准备查询卡片资料。" },
  { id: "retrieve_card_texts", label: "检索卡片文本", body: "正在匹配本地资料、百鸽卡片资料和用户提供文本。" },
  { id: "retrieve_rulings", label: "检索规则资料", body: "正在补充检索线索、查找相关 Q&A、FAQ 和规则资料，并整理证据。" },
  { id: "generate_ruling", label: "生成裁定", body: "正在根据已准备的资料生成裁定分析。" },
];
let pendingStageIndex = -1;
let pendingBrowserElapsedTimer = 0;
let pendingStageStates = [];
let pendingPipelineStartedAt = null;
let pendingPipelineBrowserTotalMs = null;
let pendingPipelineTotalMs = null;
let pendingPipelineServerElapsedMs = null;
let pendingPipelineUsesServerTiming = false;
let pendingPipelineStatus = "idle";
let pendingPipelinePhase = "";

function normalizeText(value) {
  return String(value || "")
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[－ー]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function getPendingStages() {
  return pendingStages;
}

function allCards() {
  const merged = new Map();
  for (const card of [...syncedCards, ...baseCardIndex]) {
    const existing = merged.get(card.name);
    if (!existing) {
      merged.set(card.name, { ...card, aliases: [...new Set(card.aliases || [card.name])] });
    } else {
      existing.aliases = [...new Set([...(existing.aliases || []), ...(card.aliases || [])])];
      existing.note = existing.note || card.note;
      existing.vague = existing.vague || card.vague;
      existing.id = existing.id || card.id;
      existing.passcode = existing.passcode || card.passcode;
      existing.effectText = existing.effectText || card.effectText;
      existing.cardType = existing.cardType || card.cardType;
    }
  }
  return [...merged.values()];
}

async function loadSyncedData() {
  try {
    const cardsUrl = appConfig.answerApiUrl ? "data/cards-lite.json" : "data/cards.json";
    const [cardsPayload, metaPayload] = await Promise.all([
      readJson(cardsUrl).catch(() => ({ records: [] })),
      readJson("data/snapshot-meta.json"),
    ]);

    syncedCards = normalizeCardRecords(cardsPayload);
    sourceMeta = normalizeSourceMeta(metaPayload);
  } catch (error) {
    sourceLoadError = error instanceof Error ? error.message : String(error);
    syncedCards = [];
    sourceMeta = {
      status: "unavailable",
      generatedAt: null,
      freshnessDays: 0,
      sources: [],
    };
  }
}

async function loadAppConfig() {
  const payload = (await readOptionalJson("config.json")) || {};
  appConfig = {
    deploymentLabel: String(payload.deploymentLabel || "").trim(),
    adminPageUrl: String(payload.adminPageUrl || "").trim(),
    answerApiUrl: String(payload.answerApiUrl || "").trim(),
    budgetApiUrl: String(payload.budgetApiUrl || "").trim(),
    modelLabel: "",
    engineEnabled: false,
    rulingVersionIds: ["latest"],
    defaultRulingModelProfile: DEFAULT_RULING_MODEL_PROFILE,
    rulingModelProfiles: fallbackRulingModelProfiles(),
  };
  // Resolve deployment-local routes for the existing absolute-URL consumers.
  for (const key of ["answerApiUrl", "budgetApiUrl", "adminPageUrl"]) {
    if (appConfig[key].startsWith("/")) appConfig[key] = new URL(appConfig[key], window.location.href).href;
  }
  if (!appConfig.budgetApiUrl) appConfig.budgetApiUrl = getBudgetApiUrl();
  if (ui.deploymentLabel) {
    ui.deploymentLabel.textContent = tr(appConfig.deploymentLabel);
    ui.deploymentLabel.hidden = !appConfig.deploymentLabel;
  }
  document.body.classList.toggle("has-deployment-label", Boolean(appConfig.deploymentLabel));
  document.title = appConfig.deploymentLabel ? `${tr(PAGE_TITLE)} · ${tr(appConfig.deploymentLabel)}` : tr(PAGE_TITLE);
}

async function loadBackendModelInfo() {
  if (!appConfig.answerApiUrl) {
    setRulingModelCapabilitiesUnavailable("未配置模型能力接口；默认 GPT-6 Astra low 尚未确认可用。");
    return;
  }
  try {
    const response = await fetch(appConfig.answerApiUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`model info ${response.status}`);
    const info = await response.json();
    const modelCapabilities = normalizeRulingModelCapabilities(info);
    appConfig.modelLabel = formatModelInfo(info);
    appConfig.engineEnabled = info?.engineEnabled === true;
    appConfig.rulingVersionIds = normalizeRulingVersionCapabilities(info?.rulingVersions);
    appConfig.defaultRulingModelProfile = modelCapabilities.defaultProfile;
    appConfig.rulingModelProfiles = modelCapabilities.profiles;
    const manualProfile = modelCapabilities.profiles.find((profile) => (
      profile.id === selectedRulingModelProfile && profile.available !== false
    ));
    if (!rulingModelSelectionWasManual || !manualProfile) {
      selectedRulingModelProfile = modelCapabilities.defaultProfile;
      rulingModelSelectionWasManual = false;
    }
    rulingModelCapabilitiesAvailable = true;
    renderRulingModelOptions();
    syncRulingVersionButtons();
  } catch {
    appConfig.modelLabel = "后端自动选择";
    appConfig.engineEnabled = false;
    appConfig.rulingVersionIds = ["latest"];
    setRulingModelCapabilitiesUnavailable("模型能力接口不可用；默认 GPT-6 Astra low 尚未确认可用。");
    syncRulingVersionButtons();
  }
}

function normalizeRulingModelCapabilities(info = {}) {
  const defaultProfile = normalizeRulingModelProfileId(info?.defaultRulingModelProfile);
  if (!defaultProfile) throw new TypeError("invalid default ruling model profile");
  const rawProfiles = Array.isArray(info?.rulingModelProfiles)
    ? info.rulingModelProfiles
    : info?.rulingModelProfiles && typeof info.rulingModelProfiles === "object"
      ? Object.entries(info.rulingModelProfiles).map(([id, descriptor]) => (
          descriptor && typeof descriptor === "object" ? { id, ...descriptor } : { id }
        ))
      : [];
  const profiles = rawProfiles.map((item) => normalizeRulingModelDescriptor(item)).filter(Boolean);
  if (!profiles.some((profile) => profile.id === defaultProfile && profile.available !== false)) {
    throw new TypeError("default ruling model profile is missing from capabilities");
  }
  return {
    defaultProfile,
    profiles,
  };
}

function normalizeRulingModelDescriptor(item) {
  const source = typeof item === "string" ? { id: item } : item;
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const id = normalizeRulingModelProfileId(source.id);
  if (!id) return null;
  const label = String(source.label || id).trim().slice(0, 120) || id;
  return {
    id,
    label,
    provider: String(source.provider || "").trim().slice(0, 40),
    model: String(source.model || "").trim().slice(0, 100),
    reasoningEffort: String(source.reasoningEffort || "").trim().slice(0, 40),
    thinkingMode: String(source.thinkingMode || "").trim().slice(0, 40),
    available: source.available !== false,
    answerLatency: normalizePublicAnswerLatency(source.answerLatency, id),
  };
}

function normalizePublicAnswerLatency(value, profileId) {
  const source = value && typeof value === "object" ? value : {};
  const status = ["available", "no_samples", "unavailable"].includes(String(source.status || ""))
    ? String(source.status)
    : "unavailable";
  const averageMs = Number(source.averageMs);
  const sampleCount = Number(source.sampleCount);
  const windowSize = Number(source.windowSize);
  const available = status === "available"
    && Number.isFinite(averageMs)
    && averageMs >= 0
    && Number.isInteger(sampleCount)
    && sampleCount > 0
    && sampleCount <= 20;
  return {
    profileId,
    status: available ? "available" : status === "no_samples" ? "no_samples" : "unavailable",
    averageMs: available ? Math.round(averageMs) : null,
    sampleCount: available ? sampleCount : 0,
    windowSize: Number.isInteger(windowSize) && windowSize > 0 && windowSize <= 20 ? windowSize : 20,
    storage: String(source.storage || "unavailable").slice(0, 32),
    reason: String(source.reason || "").slice(0, 64),
  };
}

function normalizeRulingModelProfileId(value) {
  const id = String(value || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._:-]{0,79}$/u.test(id) ? id : "";
}

function fallbackRulingModelProfiles() {
  return [{ ...FALLBACK_RULING_MODEL_PROFILE }];
}

function setRulingModelCapabilitiesUnavailable(message) {
  if (!rulingModelSelectionWasManual) {
    selectedRulingModelProfile = DEFAULT_RULING_MODEL_PROFILE;
  }
  rulingModelCapabilitiesAvailable = false;
  appConfig.defaultRulingModelProfile = DEFAULT_RULING_MODEL_PROFILE;
  appConfig.rulingModelProfiles = fallbackRulingModelProfiles();
  renderRulingModelOptions(message);
}

function renderRulingModelOptions(message = "") {
  if (!ui.rulingModelSelect) return;
  ui.rulingModelSelect.replaceChildren();
  for (const profile of appConfig.rulingModelProfiles || []) {
    const option = document.createElement("option");
    option.value = profile.id;
    const label = localizedRulingModelLabel(profile);
    option.textContent = profile.available === false ? `${label}${lt("（不可用）", " (unavailable)", "（利用不可）")}` : label;
    option.disabled = profile.available === false;
    ui.rulingModelSelect.appendChild(option);
  }
  ui.rulingModelSelect.value = selectedRulingModelProfile;
  updateRulingModelSelectionStatus(message);
  syncRulingModelSelect();
}

function localizedRulingModelLabel(profile) {
  const label = String(profile?.label || "");
  if (selectedUiLocale === "zh-CN") return label;
  return label
    .replace(/^官方 /u, lt("官方 ", "Official ", "公式 "))
    .replace(/ · 思考 /gu, lt(" · 思考 ", " · reasoning ", " · 推論 "))
    .replace(/（可用性未确认）/gu, lt("（可用性未确认）", " (availability unverified)", "（利用可否未確認）"))
    .replace(/ 测试版/gu, lt(" 测试版", " preview", " プレビュー版"));
}

function updateRulingModelSelectionStatus(message = "") {
  if (!ui.rulingModelStatus) return;
  const selected = (appConfig.rulingModelProfiles || [])
    .find((profile) => profile.id === selectedRulingModelProfile);
  const isUnavailable = selected?.available === false;
  const status = message ? tr(message) : (isUnavailable
    ? lt(`${selected.label} 当前不可用；请选择可用模型，系统不会自动改用其他模型。`,
      `${localizedRulingModelLabel(selected)} is unavailable. Choose an available model; it will not switch automatically.`,
      `${localizedRulingModelLabel(selected)} は利用できません。利用可能なモデルを選択してください。自動では切り替わりません。`)
    : selected?.benchmarkSummary || "");
  ui.rulingModelStatus.textContent = status;
  ui.rulingModelStatus.hidden = !status;
  ui.rulingModelSelect?.setAttribute("aria-invalid", String(Boolean(message) || isUnavailable));
  renderSelectedRulingModelLatency(selected);
}

function renderSelectedRulingModelLatency(selected) {
  if (!ui.rulingModelLatency) return;
  const latency = selected?.answerLatency;
  let message = "平均出答案时间暂不可用。";
  if (latency?.status === "available") {
    // The window size ("up to N answers") is not printed (2026-12-16). Each half keeps its spaces unbreakable,
    // and styles.css sets word-break: keep-all here, so a narrow column wraps only after the colon.
    const keep = (text) => text.replace(/ /gu, " ");
    const average = keep(formatPublicAnswerLatency(latency.averageMs));
    message = lt(
      `${keep(`最近 ${latency.sampleCount} 次成功回答`)}：平均 ${average}。`,
      `${keep(`Last ${latency.sampleCount} successful answers:`)} ${average} on average.`,
      `${keep(`直近 ${latency.sampleCount} 件の成功回答`)}：平均 ${average}。`,
    );
  } else if (latency?.status === "no_samples") {
    message = "暂无该模型的成功回答耗时样本。";
  } else if (latency?.reason === "disabled" || latency?.storage === "disabled") {
    message = "平均出答案时间统计已关闭。";
  } else if (latency?.reason === "unconfigured" || latency?.storage === "unconfigured") {
    message = "平均出答案时间暂不可用（未配置统计存储）。";
  } else if (latency?.reason === "storage_error") {
    message = "平均出答案时间暂时读取失败。";
  }
  ui.rulingModelLatency.textContent = tr(message);
}

function formatPublicAnswerLatency(durationMs) {
  const milliseconds = Number(durationMs);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return lt("未知", "Unknown", "不明");
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ${lt("毫秒", "ms", "ミリ秒")}`;
  const totalSeconds = Math.round(milliseconds / 1000);
  if (totalSeconds < 60) return `${totalSeconds} ${lt("秒", "s", "秒")}`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes} ${lt("分", "min", "分")} ${seconds} ${lt("秒", "s", "秒")}`
    : `${minutes} ${lt("分钟", "min", "分")}`;
}

function syncRulingModelSelect(isPending = false) {
  if (!ui.rulingModelSelect) return;
  const hasAvailableProfile = (appConfig.rulingModelProfiles || []).some((profile) => profile.available !== false);
  const disabled = Boolean(isPending) || !rulingModelCapabilitiesAvailable || !hasAvailableProfile;
  ui.rulingModelSelect.disabled = disabled;
  ui.rulingModelSelect.setAttribute("aria-disabled", String(disabled));
}

function selectedRulingModelIsAvailable() {
  return rulingModelCapabilitiesAvailable && (appConfig.rulingModelProfiles || [])
    .some((profile) => profile.id === selectedRulingModelProfile && profile.available !== false);
}

function selectRulingModelProfile(value) {
  const nextProfile = normalizeRulingModelProfileId(value);
  if (!nextProfile) return;
  const descriptor = (appConfig.rulingModelProfiles || []).find((profile) => profile.id === nextProfile);
  if (!descriptor || descriptor.available === false) {
    ui.rulingModelSelect.value = selectedRulingModelProfile;
    updateRulingModelSelectionStatus();
    return;
  }
  selectedRulingModelProfile = nextProfile;
  rulingModelSelectionWasManual = true;
  ui.rulingModelSelect.value = nextProfile;
  updateRulingModelSelectionStatus();
  if (lastPublicBudgetStatus) renderBudgetBucketViews(lastPublicBudgetStatus);
  setQueryPending(false);
}

function normalizeRulingVersionCapabilities(versions) {
  const ids = Array.isArray(versions)
    ? versions
      .map((item) => normalizeRulingVersion(typeof item === "string" ? item : item?.id))
      .filter(Boolean)
    : [];
  return [...new Set(["latest", ...ids])];
}

function formatModelInfo(info) {
  if (!debugUiEnabled) return "裁定分析";
  if (!info?.enabled) return "RAG · Mock";
  const provider = modelProviderLabel(info.provider);
  return `RAG · ${provider}`;
}

async function readJson(url) {
  const response = await fetch(`${url}?v=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url} ${response.status}`);
  return response.json();
}

async function readOptionalJson(url) {
  try {
    return await readJson(url);
  } catch {
    return null;
  }
}

function normalizeCardRecords(payload) {
  const records = payload?.records || payload?.cards || [];
  return records
    .map((record) => ({
      id: record.id || record.passcode || "",
      passcode: record.passcode || "",
      name: record.name || record.primaryName || record.cnName || record.jaName || record.enName,
      cnName: record.cnName || "",
      jaName: record.jaName || "",
      enName: record.enName || "",
      aliases: [
        record.name,
        record.primaryName,
        record.cnName,
        record.jaName,
        record.enName,
        ...(record.aliases || []),
      ].filter(Boolean),
      note: record.note || "",
      vague: Boolean(record.vague),
      cardType: record.cardType || "",
      effectText: record.effectText || "",
      sourceUrl: record.sourceUrl || "",
    }))
    .filter((record) => record.name);
}

function normalizeSourceMeta(payload) {
  return {
    status: payload?.status || "seed",
    generatedAt: payload?.generatedAt || null,
    freshnessDays: Number(payload?.freshnessDays || 7),
    sourceRevision: payload?.sourceRevision || null,
    sources: payload?.sources || [],
    warnings: payload?.warnings || [],
  };
}

function updateSourceStatus() {
  const freshness = getFreshness();
  if (ui.statusDot) ui.statusDot.className = `status-dot ${freshness.className}`.trim();
  if (ui.sourceStatus) {
    if (appConfig.answerApiUrl && sourceMeta?.generatedAt) {
      ui.sourceStatus.textContent = `页面资料快照 · ${formatDateTime(sourceMeta.generatedAt)}`;
    } else if (appConfig.answerApiUrl) {
      ui.sourceStatus.textContent = "资料服务";
    } else if (sourceMeta?.generatedAt) {
      ui.sourceStatus.textContent = `资料库已同步 · ${formatDateTime(sourceMeta.generatedAt)}`;
    } else {
      ui.sourceStatus.textContent = "资料库准备中";
    }
  }
  renderSyncInfo(freshness);
}

function getFreshness() {
  if (sourceLoadError) {
    return {
      label: "读取失败",
      className: "is-error",
      detail: "没有读取到同步快照，当前只使用保守模板。",
    };
  }

  if (!sourceMeta?.generatedAt) {
    return {
      label: "种子资料",
      className: "is-stale",
      detail: "还没有自动同步时间戳。上线后请启用 GitHub Actions 定时同步。",
    };
  }

  const generatedAt = new Date(sourceMeta.generatedAt);
  const ageMs = Date.now() - generatedAt.getTime();
  const freshnessMs = sourceMeta.freshnessDays * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(generatedAt.getTime())) {
    return {
      label: "时间异常",
      className: "is-error",
      detail: "快照时间戳无法解析，不能视作新资料。",
    };
  }

  if (ageMs > freshnessMs) {
    return {
      label: "已过期",
      className: "is-stale",
      detail: `快照超过 ${sourceMeta.freshnessDays} 天未更新，高风险裁定需要重新查官方资料。`,
    };
  }

  return {
    label: "已同步",
    className: "is-fresh",
    detail: `快照生成于 ${formatDateTime(sourceMeta.generatedAt)}。`,
  };
}

function renderSyncInfo(freshness) {
  if (!ui.syncInfo) return;
  clearElement(ui.syncInfo);
  ui.syncInfo.className = "sync-info";

  const summary = document.createElement("div");
  summary.className = "sync-card";
  appendText(summary, "strong", freshness.label);
  appendText(summary, "p", freshness.detail);
  if (sourceMeta?.sourceRevision) appendText(summary, "p", `来源 revision：${sourceMeta.sourceRevision}`);
  if (sourceLoadError) appendText(summary, "p", sourceLoadError);
  ui.syncInfo.appendChild(summary);

  for (const source of sourceMeta?.sources || []) {
    const node = document.createElement("div");
    node.className = "sync-card";
    appendText(node, "strong", source.name || source.id || "资料来源");
    if (source.url) {
      const link = document.createElement("a");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = source.url;
      node.appendChild(link);
    }
    if (source.role) appendText(node, "p", source.role);
    ui.syncInfo.appendChild(node);
  }

  for (const warning of sourceMeta?.warnings || []) {
    const node = document.createElement("div");
    node.className = "sync-card";
    appendText(node, "strong", "提醒");
    appendText(node, "p", warning);
    ui.syncInfo.appendChild(node);
  }
}

function formatDateTime(value) {
  if (!value) return "未知时间";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "未知时间";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function getDetectedCards(text) {
  const normalized = normalizeText(text).toLowerCase();
  return allCards()
    .map((card) => {
      const alias = card.aliases
        .slice()
        .sort((a, b) => b.length - a.length)
        .find((item) => normalized.includes(normalizeText(item).toLowerCase()));
      return alias ? { ...card, matched: alias } : null;
    })
    .filter(Boolean);
}

async function analyzeQuestion({ prepareOnly = false, engineOnly = false } = {}) {
  lastSubmittedQuestion = ui.questionInput.value;
  const text = ui.questionInput.value.trim();
  const answerLocale = selectedUiLocale;
  cancelActiveAnalysisRequest();
  clearStoredPublicAnswerPreparationId();
  syncAnswerLink("");
  const requestId = ++analysisRequestId;
  clearPreparedEvidencePackage();
  preparedOnlyResult = null;
  if (!text) {
    resetAnalysis();
    return;
  }

  if (appConfig.answerApiUrl) {
    const requestedRulingVersion = selectedRulingVersion;
    const abortController = new AbortController();
    activeAnalysisAbortController = abortController;
    activeAnalysisPhase = "prepare";
    setQueryPending(true);
    renderPending();
    try {
      const answer = await requestBackendAnswer(text, requestedRulingVersion, {
        answerLocale,
        evidenceSelector: ui.evidenceSelector?.value || "luna",
        signal: abortController.signal,
        requestId,
        prepareOnly,
        engineOnly: prepareOnly && engineOnly,
        onEvidencePrepared: (prepared) => {
          if (requestId === analysisRequestId) renderPreparedEvidence(prepared?.evidencePreview);
        },
      });
      if (requestId !== analysisRequestId) return;
      if (answer?.kind === "prepared") {
        // The package stays downloadable with its button; a mistaken prepare-only click is continued
        // with 生成答案 (the final model only, on the same preparation).
        if (engineOnly) renderEngineOnly(answer, { question: text, requestedRulingVersion });
        else renderPreparedOnly(answer, { question: text, requestedRulingVersion });
        return;
      }
      renderBackendAnswer(answer);
      return;
    } catch (error) {
      if (requestId !== analysisRequestId) return;
      console.error("Backend answer or ruling-version verification failed.", error);
      renderBackendVersionError(error, requestedRulingVersion);
      return;
    } finally {
      if (activeAnalysisAbortController === abortController) {
        activeAnalysisAbortController = null;
        activeAnalysisPhase = null;
      }
      if (requestId === analysisRequestId) setQueryPending(false);
    }
  }

  renderBackendUnavailable(getDetectedCards(text));
}

async function requestBackendAnswer(text, requestedRulingVersion, {
  answerLocale = "zh-CN",
  evidenceSelector = "luna",
  signal,
  requestId = null,
  prepareOnly = false,
  engineOnly = false,
  onEvidencePrepared = null,
} = {}) {
  const backendMode = "rag";
  // Capture the model choice once so the first wire payload remains stable
  // while the preparation stream is active.
  const firstRequestModelProfile = selectedRulingModelProfile;
  const prepareResult = await postPublicAnswerProgressRequest({
    body: {
      question: text,
      mode: backendMode,
      rulingModelProfile: firstRequestModelProfile,
      evidenceSelector,
      rulingVersion: requestedRulingVersion,
      answerLocale,
      action: "prepare",
      // 仅引擎复现: the same request waits for the engine reproduction after preparing (no final model)
      ...(engineOnly ? { engineOnly: true } : {}),
    },
    signal,
    requestedRulingVersion,
    requestId,
    phase: "prepare",
  });

  // Older deployments can still return one complete answer. Keep that path
  // compatible and apply version validation only to an actual answer.
  if (prepareResult?.kind !== "prepared") {
    return validatePublicAnswerRulingVersion(prepareResult, requestedRulingVersion);
  }
  storePublicAnswerPreparationId(prepareResult.preparationId);
  setPreparedEvidencePackage(prepareResult.evidencePackage);

  if (prepareOnly) {
    activeAnalysisPhase = null;
    return prepareResult;
  }

  if (signal?.aborted) {
    throw createBackendRequestError({
      code: "answer_request_aborted",
      cause: signal.reason,
    });
  }
  if (requestId !== null && requestId !== analysisRequestId) {
    throw createBackendRequestError({ code: "answer_request_stale" });
  }
  // The evidence is final once preparation ends; the caller can show it while the final model writes.
  if (typeof onEvidencePrepared === "function") {
    try {
      onEvidencePrepared(prepareResult);
    } catch (error) {
      console.error("Showing the prepared evidence failed.", error);
    }
  }

  return requestPreparedAnswer(prepareResult.preparationId, requestedRulingVersion, { signal, requestId });
}

// The final model's answer for a preparation (the evidence is not gathered again).
async function requestPreparedAnswer(preparationId, requestedRulingVersion, { signal, requestId = null } = {}) {
  activeAnalysisPhase = "finalize";
  const finalResult = await postPublicAnswerProgressRequest({
    body: {
      action: "finalize",
      preparationId,
    },
    signal,
    requestedRulingVersion,
    requestId,
    phase: "finalize",
  });
  if (finalResult?.kind === "prepared") {
    throw createRulingVersionError({
      code: "ruling_progress_prepared_unexpected",
      requestedVersion: requestedRulingVersion,
    });
  }
  const answer = validatePublicAnswerRulingVersion(finalResult, requestedRulingVersion);
  clearStoredPublicAnswerPreparationId(preparationId);
  // After a supplementary search the final model read a new package; the download offers that one.
  const supplementedPackage = normalizePreparedEvidencePackage(answer?.evidencePackage);
  if (supplementedPackage) setPreparedEvidencePackage(supplementedPackage, {
    stage: answer.evidencePackage.supplemented === true ? "supplemented_finalize" : "finalize",
  });
  return answer;
}

function normalizePublicAnswerPreparationId(value) {
  const preparationId = String(value || "");
  return /^[0-9a-f]{64}$/u.test(preparationId) ? preparationId : "";
}

function storePublicAnswerPreparationId(value) {
  const preparationId = normalizePublicAnswerPreparationId(value);
  if (!preparationId) return;
  try {
    sessionStorage.setItem(publicAnswerPreparationStorageKey, preparationId);
  } catch {
    // Recovery remains best-effort when browser storage is unavailable.
  }
}

function readStoredPublicAnswerPreparationId() {
  try {
    return normalizePublicAnswerPreparationId(sessionStorage.getItem(publicAnswerPreparationStorageKey));
  } catch {
    return "";
  }
}

function clearStoredPublicAnswerPreparationId(expectedId = "") {
  try {
    const current = readStoredPublicAnswerPreparationId();
    if (expectedId && current && current !== expectedId) return;
    sessionStorage.removeItem(publicAnswerPreparationStorageKey);
  } catch {
    // A failed cleanup cannot change the server-side one-request invariant.
  }
}

// Answer links: the address carries the shown answer's own id (?a=<id>), so a refresh or a shared link
// shows the same question and answer again (GET <answer api>?share=<id>; no model is called). The id
// comes with each final answer; the address drops it as soon as the page no longer shows that answer.
const answerLinkParam = "a";

function normalizeAnswerShareId(value) {
  const shareId = String(value || "");
  return /^[A-Za-z0-9_-]{16}$/u.test(shareId) ? shareId : "";
}

// The raw ?a= value (null when the address has none): a cut-off link still gets an explanation.
function readAnswerLinkFromAddress() {
  try {
    return new URLSearchParams(window.location.search).get(answerLinkParam);
  } catch {
    return null;
  }
}

function syncAnswerLink(shareId = "") {
  try {
    const url = new URL(window.location.href);
    const id = normalizeAnswerShareId(shareId);
    if ((url.searchParams.get(answerLinkParam) || "") === id) return;
    if (id) url.searchParams.set(answerLinkParam, id);
    else url.searchParams.delete(answerLinkParam);
    window.history.replaceState(window.history.state, "", url.toString());
  } catch {
    // The answer stays on the page; only the address is not updated.
  }
}

async function loadAnswerFromLink(shareId) {
  const requestId = ++analysisRequestId;
  let statusCode = 0;
  let payload = null;
  try {
    const url = new URL(appConfig.answerApiUrl, window.location.href);
    url.searchParams.set("share", shareId);
    const response = await fetch(url.toString());
    statusCode = response.status;
    payload = await response.json().catch(() => null);
  } catch {
    statusCode = 0;
  }
  // Typing or asking while the link loads wins.
  if (requestId !== analysisRequestId) return;
  const share = payload?.share;
  const answer = share?.answer;
  if (statusCode !== 200 || !answer || typeof answer !== "object" || Array.isArray(answer)) {
    renderAnswerLinkUnavailable(statusCode);
    return;
  }
  ui.questionInput.value = typeof share.question === "string" ? share.question : "";
  lastSubmittedQuestion = ui.questionInput.value;
  showStoredAnswerTimings(share.progress);
  renderBackendAnswer({ ...answer, shareId });
}

// A stored answer shows the server's own stage times; nobody waited in this browser.
function showStoredAnswerTimings(progress) {
  pendingStageStates = getPendingStages().map(() => ({ status: "waiting", durationMs: null, activeElapsedMs: null }));
  pendingPipelineStartedAt = null;
  if (progress && typeof progress === "object") applyPreparedProgress(progress);
}

function renderAnswerLinkUnavailable(statusCode) {
  const gone = statusCode === 400 || statusCode === 410;
  lastRenderedBackendAnswer = null;
  ui.resultGrid.hidden = false;
  renderAnswerVersion(null);
  renderCards([]);
  renderEngineSimulation(null, null);
  renderParserDebug(null);
  renderFeedbackPanel(null);
  ui.verdictBlock.className = "result-block verdict-block is-risky";
  ui.confidenceText.textContent = gone
    ? lt("链接失效", "Link no longer works", "リンク切れ")
    : lt("暂时打不开", "Can't open now", "今は開けません");
  ui.verdictTitle.textContent = "";
  ui.rulingBasisText.textContent = "";
  ui.verdictBody.textContent = gone
    ? lt("这个回答的链接已经失效：可能过了保存期，也可能链接没有复制完整。可以在上面重新提问。",
      "This answer link no longer works: it may have expired, or the link may be incomplete. You can ask the question again above.",
      "この回答のリンクは無効です。保存期間が過ぎたか、リンクが途中で切れている可能性があります。上で質問し直せます。")
    : lt("暂时打不开这个回答，请稍后刷新页面再试。",
      "This answer can't be opened right now. Refresh the page to try again.",
      "この回答を今は開けません。しばらくしてからページを再読み込みしてください。");
  renderSubAnswers([]);
  renderList(ui.stepsList, []);
  renderList(ui.questionsList, []);
  renderSources([]);
}

async function recoverStoredPublicAnswer({
  maxAttempts = 73,
  pollIntervalMs = 5_000,
  wait = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds)),
} = {}) {
  const preparationId = readStoredPublicAnswerPreparationId();
  if (!preparationId || !appConfig.answerApiUrl) return null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (readStoredPublicAnswerPreparationId() !== preparationId) return null;
    let response;
    try {
      response = await fetch(appConfig.answerApiUrl, {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "status", preparationId }),
      });
    } catch {
      return null;
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      if (["answer_preparation_expired", "answer_preparation_deployment_changed"].includes(payload?.code)) {
        clearStoredPublicAnswerPreparationId(preparationId);
      }
      return null;
    }
    if (payload?.status === "failed") {
      clearStoredPublicAnswerPreparationId(preparationId);
      return null;
    }
    if (payload?.status === "completed") {
      const answer = payload.result?.answer;
      if (!answer || typeof answer !== "object" || Array.isArray(answer)) return null;
      if (payload.result?.progress) applyPreparedProgress(payload.result.progress);
      let validatedAnswer;
      try {
        validatedAnswer = validatePublicAnswerRulingVersion(answer, selectedRulingVersion);
      } catch {
        return null;
      }
      const supplementedPackage = normalizePreparedEvidencePackage(validatedAnswer?.evidencePackage);
      if (supplementedPackage) setPreparedEvidencePackage(supplementedPackage, {
        stage: validatedAnswer.evidencePackage.supplemented === true ? "supplemented_finalize" : "finalize",
      });
      clearStoredPublicAnswerPreparationId(preparationId);
      return validatedAnswer;
    }
    if (!["ready", "running"].includes(payload?.status) || attempt + 1 >= maxAttempts) return null;
    await wait(pollIntervalMs);
  }
  return null;
}

async function postPublicAnswerProgressRequest({
  body,
  signal,
  requestedRulingVersion,
  requestId = null,
  phase,
}) {
  let response;
  try {
    response = await fetch(buildPublicAnswerProgressUrl(appConfig.answerApiUrl), {
      method: "POST",
      cache: "no-store",
      signal,
      headers: {
        accept: "text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw createBackendRequestError({
      code: "answer_network_error",
      cause: error,
    });
  }
  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // A proxy or interrupted service can return non-JSON errors.
    }
    throw createBackendRequestError({
      code: typeof payload?.code === "string" ? payload.code : "answer_http_error",
      status: response.status,
      publicMessage: typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.message === "string" ? payload.message : "",
      retryAfterSeconds: payload?.retryAfterSeconds,
      scopeFailure: payload?.scopeFailure,
    });
  }
  const contentType = String(response.headers?.get?.("content-type") || "").toLowerCase();
  if (!contentType.includes("text/event-stream")) {
    throw createRulingVersionError({
      code: "ruling_progress_stream_unavailable",
      requestedVersion: requestedRulingVersion,
      status: response.status,
    });
  }
  return readPublicAnswerProgressStream(response, requestedRulingVersion, {
    requestId,
    phase,
  });
}

function validatePublicAnswerRulingVersion(answer, requestedRulingVersion) {
  const rawEffectiveVersion = String(answer?.effectiveRulingVersion || "").trim();
  const rawRulingVersion = String(answer?.rulingVersion || "").trim();
  const reportedEffectiveVersion = normalizeRulingVersion(answer?.effectiveRulingVersion);
  const reportedRulingVersion = normalizeRulingVersion(answer?.rulingVersion);
  if (
    (rawEffectiveVersion && !reportedEffectiveVersion)
    || (rawRulingVersion && !reportedRulingVersion)
  ) {
    throw createRulingVersionError({
      code: "ruling_version_response_invalid",
      requestedVersion: requestedRulingVersion,
    });
  }
  if (
    reportedEffectiveVersion
    && reportedRulingVersion
    && reportedEffectiveVersion !== reportedRulingVersion
  ) {
    throw createRulingVersionError({
      code: "ruling_version_response_conflict",
      requestedVersion: requestedRulingVersion,
      effectiveVersion: reportedEffectiveVersion,
    });
  }
  let effectiveRulingVersion = reportedEffectiveVersion || reportedRulingVersion;
  let rulingVersionCompatibility = "";
  if (!effectiveRulingVersion) {
    if (requestedRulingVersion === "latest") {
      effectiveRulingVersion = "latest";
      rulingVersionCompatibility = "legacy_unversioned_latest";
    } else {
      throw createRulingVersionError({
        code: "ruling_version_unconfirmed",
        requestedVersion: requestedRulingVersion,
      });
    }
  }
  if (effectiveRulingVersion !== requestedRulingVersion) {
    throw createRulingVersionError({
      code: "ruling_version_mismatch",
      requestedVersion: requestedRulingVersion,
      effectiveVersion: effectiveRulingVersion,
    });
  }
  return {
    ...answer,
    requestedRulingVersion,
    effectiveRulingVersion,
    rulingVersionCompatibility,
  };
}

function buildPublicAnswerProgressUrl(value) {
  const input = String(value || "");
  const hashAt = input.indexOf("#");
  const base = hashAt === -1 ? input : input.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : input.slice(hashAt);
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}progress=1${hash}`;
}

async function readPublicAnswerProgressStream(response, requestedRulingVersion, {
  requestId = null,
  phase = "finalize",
} = {}) {
  if (!response.body || typeof response.body.getReader !== "function") {
    throw createRulingVersionError({
      code: "ruling_progress_stream_unavailable",
      requestedVersion: requestedRulingVersion,
      status: response.status,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = null;
  let prepared = null;
  let terminalKind = "";
  let receivedEnd = false;
  let protocolSucceeded = false;
  try {
    while (!receivedEnd) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/u);
      buffer = blocks.pop() || "";
      if (done && buffer.trim()) {
        blocks.push(buffer);
        buffer = "";
      }
      for (const block of blocks) {
        const event = parsePublicAnswerSseBlock(block);
        if (!event) continue;
        if (receivedEnd) {
          throw createRulingVersionError({
            code: "ruling_progress_event_after_end",
            requestedVersion: requestedRulingVersion,
            status: response.status,
          });
        }
        if (event.invalid) {
          throw createRulingVersionError({
            code: "ruling_progress_event_invalid",
            requestedVersion: requestedRulingVersion,
            status: response.status,
          });
        }
        if (event.type === "answer") {
          if (phase === "prepare" && prepared) {
            throw createRulingVersionError({
              code: "ruling_progress_answer_mixed_with_prepared",
              requestedVersion: requestedRulingVersion,
              status: response.status,
            });
          }
          if (answer) {
            throw createRulingVersionError({
              code: "ruling_progress_answer_duplicate",
              requestedVersion: requestedRulingVersion,
              status: response.status,
            });
          }
          const candidate = publicAnswerFromSseEvent(event);
          if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
            throw createRulingVersionError({
              code: "ruling_progress_answer_invalid",
              requestedVersion: requestedRulingVersion,
              status: response.status,
            });
          }
          answer = candidate;
          terminalKind = "answer";
          continue;
        }
        if (event.type === "prepared") {
          if (phase !== "prepare") {
            throw createRulingVersionError({
              code: "ruling_progress_prepared_unexpected",
              requestedVersion: requestedRulingVersion,
              status: response.status,
            });
          }
          if (prepared || answer) {
            throw createRulingVersionError({
              code: answer
                ? "ruling_progress_prepared_mixed_with_answer"
                : "ruling_progress_prepared_duplicate",
              requestedVersion: requestedRulingVersion,
              status: response.status,
            });
          }
          const candidate = publicPreparationFromSseEvent(event);
          if (!candidate) {
            throw createRulingVersionError({
              code: "ruling_progress_prepared_invalid",
              requestedVersion: requestedRulingVersion,
              status: response.status,
            });
          }
          prepared = candidate;
          terminalKind = "prepared";
          if (requestId === null || requestId === analysisRequestId) {
            applyPreparedProgress(candidate.progress);
          }
          continue;
        }
        if (terminalKind && event.type !== "end") {
          throw createRulingVersionError({
            code: "ruling_progress_event_after_terminal",
            requestedVersion: requestedRulingVersion,
            status: response.status,
          });
        }
        if (event.type === "error") {
          const payload = event.data || {};
          const reportedStatusCode = Number(payload.statusCode);
          const code = String(payload.code || payload.error || "ruling_progress_stream_failed");
          const status = Number.isInteger(reportedStatusCode) && reportedStatusCode >= 400
            ? reportedStatusCode
            : response.status;
          const message = String(payload.message || payload.error || code);
          const isProtocolError = code.startsWith("ruling_version_") || code.startsWith("ruling_progress_");
          const error = isProtocolError
            ? createRulingVersionError({
              code,
              requestedVersion: requestedRulingVersion,
              status,
            })
            : createBackendRequestError({
              code,
              status,
              publicMessage: message,
              retryAfterSeconds: payload.retryAfterSeconds,
              scopeFailure: payload.scopeFailure,
            });
          error.message = message;
          if (requestId === null || requestId === analysisRequestId) {
            applyPendingStageProgressEvent(event);
          }
          throw error;
        }
        if (event.type === "end" && !terminalKind) {
          throw createRulingVersionError({
            code: "ruling_progress_end_before_answer",
            requestedVersion: requestedRulingVersion,
            status: response.status,
          });
        }
        if (requestId === null || requestId === analysisRequestId) {
          applyPendingStageProgressEvent(event);
        }
        if (event.type === "end") receivedEnd = true;
      }
      if (done) break;
    }

    if (!receivedEnd) {
      throw createRulingVersionError({
        code: "ruling_progress_end_missing",
        requestedVersion: requestedRulingVersion,
        status: response.status,
      });
    }
    if (phase === "prepare" && prepared) {
      protocolSucceeded = true;
      return prepared;
    }
    if (!answer) {
      throw createRulingVersionError({
        code: "ruling_progress_answer_missing",
        requestedVersion: requestedRulingVersion,
        status: response.status,
      });
    }
    protocolSucceeded = true;
    return answer;
  } catch (error) {
    if (error?.code) throw error;
    throw createBackendRequestError({ code: "answer_network_error", cause: error });
  } finally {
    if (!protocolSucceeded) {
      try {
        await reader.cancel();
      } catch {
        // Closing a damaged stream is best effort; the original protocol error wins.
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // The stream may already have released its reader after an upstream failure.
    }
  }
}

function parsePublicAnswerSseBlock(block) {
  let type = "message";
  const dataLines = [];
  for (const line of String(block || "").split(/\r?\n/u)) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) type = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (!type && !dataLines.length) return null;
  const rawData = dataLines.join("\n");
  let data = {};
  if (rawData) {
    try {
      data = JSON.parse(rawData);
    } catch {
      return { type, data: null, invalid: true };
    }
  }
  return {
    type: String(data?.type || type || "message"),
    data,
  };
}

function publicAnswerFromSseEvent(event) {
  const payload = event?.data;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (!payload.answer || typeof payload.answer !== "object" || Array.isArray(payload.answer)) return null;
  return payload.answer;
}

function publicPreparationFromSseEvent(event) {
  const payload = event?.data;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (Object.hasOwn(payload, "answer")) return null;
  const preparationId = String(payload.preparationId || "");
  if (!/^[0-9a-f]{64}$/u.test(preparationId)) return null;
  const progress = payload.progress;
  if (!progress || typeof progress !== "object" || Array.isArray(progress)) return null;
  const totalMs = readFiniteDuration(progress.totalMs);
  const stageDurationsMs = progress.stageDurationsMs;
  if (
    totalMs === null
    || !stageDurationsMs
    || typeof stageDurationsMs !== "object"
    || Array.isArray(stageDurationsMs)
  ) return null;
  return {
    kind: "prepared",
    preparationId,
    evidencePackage: normalizePreparedEvidencePackage(payload.evidencePackage),
    evidencePreview: normalizePreparedEvidencePreview(payload.evidencePreview),
    engineRepro: normalizeEngineOnlyResult(payload.engineRepro),
    progress: {
      totalMs,
      stageDurationsMs,
    },
  };
}

// The engine section a 仅引擎复现 request returns with its preparation (api/answer.js engineOnlySection):
// the short section text and the engine's full replay. null when the request did not ask for it.
function normalizeEngineOnlyResult(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const status = typeof value.status === "string" ? value.status : "";
  return {
    status,
    concise: typeof value.concise === "string" ? value.concise : "",
    rendered: typeof value.rendered === "string" ? value.rendered : "",
  };
}

// The evidence the final model will be given (server: selectedPromptEvidenceRefs over the prepared
// prompt, the same list the answer's usedEvidence carries). Plain objects with an id only.
function normalizePreparedEvidencePreview(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === "object" && !Array.isArray(item) && typeof item.id === "string" && item.id)
    .slice(0, 60);
}

function normalizePreparedEvidencePackage(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const text = typeof value.text === "string" ? value.text : "";
  if (!text) return null;
  const rawFilename = String(value.filename || "evidence-package.txt").trim();
  const filename = (rawFilename.split(/[\\/]/u).pop() || "evidence-package.txt")
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .slice(0, 120) || "evidence-package.txt";
  const diagnostics = normalizePreparedEvidenceDiagnostics(value.diagnostics);
  return { text, filename, ...(diagnostics ? { diagnostics } : {}) };
}

// Retain only diagnostics already returned by prepare. Transport bodies,
// headers and credentials are not part of the downloadable trace.
function normalizePreparedEvidenceDiagnostics(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const copy = (item) => {
    if (item === null || ["string", "number", "boolean"].includes(typeof item)) return item;
    if (Array.isArray(item)) return item.map(copy);
    if (!item || typeof item !== "object") return null;
    return Object.fromEntries(Object.entries(item).filter(([key]) => {
      const name = key.replace(/[-_]/gu, "").toLowerCase();
      return !/headers?$|authorization|cookie|password|secret|credential/u.test(name)
        && !["apikey", "xgoogapikey", "token", "accesstoken", "refreshtoken", "bearertoken",
          "preparationid", "sourcesnapshotid", "body", "requestbody", "responsebody", "raw",
          "rawrequest", "rawresponse", "prompt", "messages"].includes(name);
    }).map(([key, item]) => [key, copy(item)]));
  };
  const diagnostics = Object.fromEntries([
    "request", "cloudCosts", "retrieval", "ruleHints", "cardLookup", "serverPreparationTimingsMs",
  ].filter((key) => value[key] && typeof value[key] === "object" && !Array.isArray(value[key]))
    .map((key) => [key, copy(value[key])]));
  return Object.keys(diagnostics).length ? diagnostics : null;
}

function normalizeRulingVersion(value) {
  const version = String(value || "").trim().toLowerCase();
  return version === "latest" ? version : "";
}

function createRulingVersionError({
  code,
  requestedVersion,
  effectiveVersion = "",
  status = 0,
  cause,
}) {
  const error = new Error(code, cause ? { cause } : undefined);
  error.code = code;
  error.requestedVersion = requestedVersion;
  error.effectiveVersion = effectiveVersion;
  error.status = status;
  return error;
}

function createBackendRequestError({ code, status = 0, publicMessage = "", retryAfterSeconds, scopeFailure, cause }) {
  const error = new Error(publicMessage || code, cause ? { cause } : undefined);
  error.code = code;
  error.status = status;
  error.publicMessage = publicMessage;
  error.requestFailure = true;
  if (Number.isInteger(retryAfterSeconds) && retryAfterSeconds > 0 && retryAfterSeconds <= 86400) {
    error.retryAfterSeconds = retryAfterSeconds;
  }
  const failure = normalizeScopeFailure(scopeFailure);
  if (failure) error.scopeFailure = failure;
  return error;
}

// Keeps only short machine tokens from the server's scope failure record.
function normalizeScopeFailure(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const token = (item) => (typeof item === "string" && /^[A-Za-z0-9_.:-]{1,80}$/u.test(item) ? item : "");
  const kind = token(value.kind);
  if (!kind) return null;
  return {
    kind,
    provider: token(value.provider),
    model: token(value.model),
    httpStatus: Number.isInteger(value.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599 ? value.httpStatus : null,
    providerErrorCode: token(value.providerErrorCode),
    providerErrorType: token(value.providerErrorType),
  };
}

function setPreparedEvidencePackage(value, { stage = "initial_prepare" } = {}) {
  if (stage === "initial_prepare") preparedEvidenceDiagnostics = null;
  preparedEvidencePackage = value || null;
  if (value && (value.diagnostics || preparedEvidenceDiagnostics)) {
    const stages = preparedEvidenceDiagnostics?.stages || [];
    preparedEvidenceDiagnostics = {
      schemaVersion: 1,
      currentEvidenceStage: stage,
      stages: [...stages.filter((item) => item.stage !== stage), {
        stage,
        evidenceFilename: value.filename,
        evidenceChars: value.text.length,
        // A supplemented package often has no new trace. Do not label the
        // retained initial trace as the selection used for that final package.
        diagnostics: value.diagnostics || null,
      }],
    };
  }
  if (ui.evidenceDiagnosticsDownload) ui.evidenceDiagnosticsDownload.hidden = !preparedEvidenceDiagnostics;
  if (!ui.evidencePackagePanel || !ui.evidencePackageStatus || !ui.evidencePackageDownload) return;
  ui.evidencePackagePanel.hidden = !preparedEvidencePackage;
  ui.evidencePackageDownload.hidden = !preparedEvidencePackage;
  ui.evidencePackageStatus.textContent = preparedEvidencePackage
    ? "可下载本题提交给最终裁定模型的实际材料。"
    : "本题未取得可下载的证据包。";
}

function clearPreparedEvidencePackage() {
  preparedEvidencePackage = null;
  preparedEvidenceDiagnostics = null;
  if (ui.evidencePackagePanel) ui.evidencePackagePanel.hidden = true;
  if (ui.evidencePackageDownload) ui.evidencePackageDownload.hidden = true;
  if (ui.evidenceDiagnosticsDownload) ui.evidenceDiagnosticsDownload.hidden = true;
}

function downloadPreparedEvidencePackage() {
  if (!preparedEvidencePackage) return false;
  downloadAdminFile(
    preparedEvidencePackage.filename,
    preparedEvidencePackage.text,
    "text/plain;charset=utf-8",
  );
  return true;
}

function downloadPreparedEvidenceDiagnostics() {
  if (!preparedEvidenceDiagnostics) return false;
  downloadAdminFile(
    "ocg-evidence-diagnostics.json",
    JSON.stringify(preparedEvidenceDiagnostics, null, 2),
    "application/json;charset=utf-8",
  );
  return true;
}

function renderPreparedOnly(prepared, { question = "", requestedRulingVersion = selectedRulingVersion } = {}) {
  clearPendingStages();
  lastRenderedBackendAnswer = null;
  ui.resultGrid.hidden = false;
  renderCards([]);
  renderEngineSimulation(null, null);
  renderParserDebug(null);
  renderFeedbackPanel(null);
  updateModelStatus("证据包已准备");
  ui.verdictBlock.className = "result-block verdict-block is-confirmed";
  ui.confidenceText.textContent = "准备完成";
  ui.verdictTitle.textContent = lt("证据已准备好", "Evidence ready", "証拠を準備しました");
  ui.rulingBasisText.textContent = lt("尚未生成答案", "No answer generated yet", "回答はまだ生成していません");
  const evidenceCount = Array.isArray(prepared?.evidencePreview) ? prepared.evidencePreview.length : 0;
  clearElement(ui.verdictBody);
  appendText(ui.verdictBody, "p", lt(
    `本题的证据已准备好${evidenceCount ? `（${evidenceCount} 条资料，见下方）` : ""}。需要答案时点“生成答案”：只调用最终裁定模型，不会重新检索；准备好的证据保留 15 分钟。证据包在下方“资料来源”里下载。`,
    `The evidence for this question is ready${evidenceCount ? ` (${evidenceCount} sources, listed below)` : ""}. Press “Generate the answer” to call only the final ruling model; nothing is retrieved again. The prepared evidence is kept for 15 minutes. The evidence package can be downloaded under “Sources” below.`,
    `この問題の証拠を準備しました${evidenceCount ? `（資料 ${evidenceCount} 件、下に表示）` : ""}。回答が必要なら「回答を生成」を押してください。最終裁定モデルだけを呼び出し、再検索はしません。準備した証拠は 15 分間保持されます。証拠パッケージは下の「参照資料」からダウンロードできます。`,
  ));
  appendPreparedContinueButton(prepared, { question, requestedRulingVersion });
  renderSubAnswers([]);
  ui.stepsTitle.textContent = "处理结果";
  ui.stepsList.hidden = false;
  renderList(ui.stepsList, ["本次只准备材料，未调用最终裁定模型。"]);
  renderList(ui.questionsList, []);
  if (evidenceCount) renderPreparedEvidence(prepared.evidencePreview, { writing: false });
  else renderSources([]);
}

// 生成答案 under a prepared result: the final model's answer for the same preparation (continuePreparedAnswer).
function appendPreparedContinueButton(prepared, { question = "", requestedRulingVersion = selectedRulingVersion } = {}) {
  if (!prepared?.preparationId) return;
  // engineRepro: the 仅引擎复现 section (layout.js shows it in the 引擎复现 row); null for 仅准备证据包.
  preparedOnlyResult = { preparationId: prepared.preparationId, question: String(question || "").trim(),
    requestedRulingVersion, progress: prepared.progress || null, evidencePreview: prepared.evidencePreview || [],
    engineRepro: prepared.engineRepro || null };
  const button = appendText(ui.verdictBody, "button", lt("生成答案", "Generate the answer", "回答を生成"));
  button.type = "button";
  button.className = "primary-button prepared-continue-button";
  button.addEventListener("click", () => { void continuePreparedAnswer(); });
}

// 仅引擎复现: the engine section the prepare request waited for (the short section and the collapsed full
// replay), on top of the prepared evidence; 生成答案 still finalizes the same preparation.
function renderEngineOnly(prepared, { question = "", requestedRulingVersion = selectedRulingVersion } = {}) {
  renderPreparedOnly(prepared, { question, requestedRulingVersion });
  updateModelStatus(lt("引擎复现完成", "Engine replay done", "エンジン再現完了"));
  ui.confidenceText.textContent = lt("仅引擎", "Engine only", "エンジンのみ");
  ui.verdictTitle.textContent = lt("ygopro 引擎复现结果", "ygopro engine replay", "ygopro エンジン再現の結果");
  ui.rulingBasisText.textContent = lt("没有调用最终裁定模型", "The final ruling model was not called", "最終裁定モデルは呼び出していません");
  const engine = prepared?.engineRepro || null;
  const notStarted = !engine || engine.status === "not_started" || !engine.concise;
  clearElement(ui.verdictBody);
  if (notStarted) {
    appendText(ui.verdictBody, "p", lt(
      "本题没有运行 ygopro 引擎复现（题目里没有识别出具体的卡，或复现功能当前关闭）。需要答案时点“生成答案”。",
      "The ygopro engine replay did not run for this question (no specific card was recognised, or the replay is switched off). Press “Generate the answer” for an answer.",
      "この質問では ygopro エンジン再現を実行しませんでした（具体的なカードを認識できなかったか、再現機能が停止中です）。回答が必要なら「回答を生成」を押してください。",
    ));
  } else {
    renderMarkdown(ui.verdictBody, engine.concise, []);
    renderEngineReproReplay(ui.verdictBody, engine);
  }
  appendPreparedContinueButton(prepared, { question, requestedRulingVersion });
  renderList(ui.stepsList, [lt("本次只准备材料并运行 ygopro 引擎复现，未调用最终裁定模型。",
    "Evidence was prepared and the ygopro engine replay ran; the final ruling model was not called.",
    "資料を準備して ygopro エンジン再現を実行しました。最終裁定モデルは呼び出していません。")]);
}

// 生成答案 after a prepare-only run: the final model's answer for that same preparation.
async function continuePreparedAnswer() {
  const prepared = preparedOnlyResult;
  if (!prepared || !appConfig.answerApiUrl) return;
  if (ui.questionInput.value.trim() !== prepared.question) {
    appendText(ui.verdictBody, "p", lt("问题已经修改过，请重新查询。", "The question has changed since the evidence was prepared. Please ask again.",
      "証拠を準備した後に質問が変更されました。もう一度検索してください。")).className = "prepared-continue-note";
    return;
  }
  cancelActiveAnalysisRequest();
  const requestId = ++analysisRequestId;
  preparedOnlyResult = null;
  const abortController = new AbortController();
  activeAnalysisAbortController = abortController;
  activeAnalysisPhase = "finalize";
  setQueryPending(true);
  renderPending();
  if (prepared.progress) applyPreparedProgress(prepared.progress);
  renderPreparedEvidence(prepared.evidencePreview);
  try {
    const answer = await requestPreparedAnswer(prepared.preparationId, prepared.requestedRulingVersion, {
      signal: abortController.signal, requestId });
    if (requestId !== analysisRequestId) return;
    renderBackendAnswer(answer);
  } catch (error) {
    if (requestId !== analysisRequestId) return;
    console.error("Generating the answer for the prepared evidence failed.", error);
    renderBackendVersionError(error, prepared.requestedRulingVersion);
  } finally {
    if (activeAnalysisAbortController === abortController) {
      activeAnalysisAbortController = null;
      activeAnalysisPhase = null;
    }
    if (requestId === analysisRequestId) setQueryPending(false);
  }
}

function renderPending() {
  lastRenderedBackendAnswer = null;
  ui.resultGrid.hidden = false;
  renderAnswerVersion(null);
  renderCards([]);
  renderEngineSimulation(null, null);
  updateModelStatus("分析中");
  ui.verdictBlock.className = "result-block verdict-block";
  ui.confidenceText.textContent = tr("分析中");
  ui.verdictTitle.textContent = tr("正在分析");
  ui.rulingBasisText.textContent = "";
  ui.verdictBody.textContent = tr(getPendingStages()[0].body);
  ui.stepsTitle.textContent = tr("裁定流程");
  ui.stepsList.hidden = true;
  renderSubAnswers([]);
  renderParserDebug(null);
  startPendingStages();
  renderList(ui.questionsList, []);
  renderSources([]);
}

function renderBackendAnswer(answer) {
  completePendingStages(answer);
  ui.stepsTitle.textContent = "理由";
  ui.stepsList.hidden = false;
  lastRenderedBackendAnswer = answer || null;
  syncAnswerLink(answer?.shareId);
  if (ui.answerLocaleStatus) {
    const locale = supportedLocales.includes(answer?.answerLocale) ? answer.answerLocale : "zh-CN";
    ui.answerLocaleStatus.textContent = `${tr("回答语言")}: ${localeNames[locale]}`;
    ui.answerLocaleStatus.hidden = !answer;
  }
  renderAnswerVersion(answer);
  renderEngineSimulation(null, null);
  if (answer?.mode === "rag_baseline"
      || answer?.mode === "cloud_evidence_v1"
      || answer?.answerLevel === "risk_control"
      || answer?.answerLevel === "out_of_scope") {
    renderRagAnswer(answer);
    return;
  }
  if (answer?.pipeline === "fast_judge" || answer?.answerType) {
    renderFastJudgeAnswer(answer);
    return;
  }
  if (answer?.status === "data_source_missing") {
    ui.resultGrid.hidden = false;
    renderCards([]);
    updateModelStatus("数据源未初始化");
    ui.verdictBlock.className = "result-block verdict-block is-risky";
    ui.confidenceText.textContent = "不可用";
    ui.verdictTitle.textContent = "数据源未初始化";
    ui.rulingBasisText.textContent = "数据加载失败";
    ui.verdictBody.textContent = answer.message || "数据源未初始化，请先运行 node scripts/sync-data.mjs";
    renderSubAnswers([]);
    renderParserDebug({ dataHealth: answer.stats || {} });
    renderList(ui.stepsList, ["运行 node scripts/sync-data.mjs 后重新分析。"]);
    renderList(ui.questionsList, []);
    renderSources([]);
    renderFeedbackPanel(null);
    return;
  }
  const confidence = answer?.confidence || { label: "不能确定", className: "is-risky" };
  ui.resultGrid.hidden = false;
  renderCards(answer?.cards || []);
  updateModelStatus(modelStatusFromAnswer(answer));
  ui.verdictBlock.className = `result-block verdict-block ${confidence.className || ""}`.trim();
  ui.confidenceText.textContent = confidence.label || "不能确定";
  const hasCardResolutionIssue = (answer?.subAnswers || []).some((item) => item.cardResolutionIssue || item.clarification?.question?.includes("哪张卡"));
  ui.verdictTitle.textContent = answer?.mode === "confirmed"
    ? "官方直接裁定"
    : hasCardResolutionIssue
      ? "卡名需要确认"
      : answer?.verdictTitle || "后端没有返回结论";
  ui.rulingBasisText.textContent = answer?.rulingBasis || basisFromBackendMode(answer?.mode);
  renderMarkdown(ui.verdictBody, answer?.verdict || "暂时不能给确定裁定。", buildSourceLinkMap(answer?.sources));
  renderSubAnswers(answer?.subAnswers || []);
  renderParserDebug(answer?.parserDebug || null);
  renderList(ui.stepsList, answer?.steps || []);
  renderList(ui.questionsList, [...(answer?.needsConfirmation || []), ...(answer?.warnings || [])]);
  renderSources(answer?.sources || []);
  renderFeedbackPanel(answer);
}

function renderAnswerVersion(answer) {
  // The follow / Star line sits under each rendered answer so shared screenshots carry it.
  if (ui.answerSupport) ui.answerSupport.hidden = !answer;
  if (!ui.answerVersionText) return;
  const effectiveVersion = normalizeRulingVersion(
    answer?.effectiveRulingVersion || answer?.rulingVersion,
  );
  ui.answerVersionText.classList.remove("is-error");
  if (!effectiveVersion) {
    ui.answerVersionText.hidden = true;
    ui.answerVersionText.textContent = "";
    return;
  }
  ui.answerVersionText.textContent = "本次回答：最新版";
  ui.answerVersionText.hidden = false;
}

function renderBackendVersionError(error, requestedRulingVersion) {
  failPendingStages();
  lastRenderedBackendAnswer = null;
  ui.resultGrid.hidden = false;
  renderCards([]);
  renderEngineSimulation(null, null);
  renderParserDebug(null);
  renderFeedbackPanel(null);
  const relayPreparationFailure = relayPreparationFailurePresentation(error);
  if (relayPreparationFailure) {
      updateModelStatus("证据准备失败");
    ui.verdictBlock.className = "result-block verdict-block is-risky";
    ui.confidenceText.textContent = "暂不可用";
    ui.verdictTitle.textContent = relayPreparationFailure.title;
    ui.rulingBasisText.textContent = "Relay 证据准备未完成";
    ui.verdictBody.textContent = relayPreparationFailure.message;
    renderSubAnswers([]);
    ui.stepsTitle.textContent = "处理结果";
    ui.stepsList.hidden = false;
    renderList(ui.stepsList, ["系统已在证据准备阶段停止，未调用最终裁定模型。"]);
    renderList(ui.questionsList, [
      error?.status ? `后端返回 HTTP ${error.status}。` : "请稍后重试。",
    ]);
    renderSources([]);
    return;
  }
  const requestFailure = publicRequestFailurePresentation(error);
  if (requestFailure) {
    updateModelStatus(requestFailure.title);
    ui.verdictBlock.className = "result-block verdict-block is-risky";
    ui.confidenceText.textContent = requestFailure.status;
    ui.verdictTitle.textContent = requestFailure.title;
    ui.rulingBasisText.textContent = requestFailure.basis;
    ui.verdictBody.textContent = requestFailure.message;
    renderSubAnswers([]);
    ui.stepsTitle.textContent = "处理结果";
    ui.stepsList.hidden = false;
    renderList(ui.stepsList, [requestFailure.step]);
    renderList(ui.questionsList, [
      ...(error?.publicMessage ? [error.publicMessage] : []),
      ...(error?.status ? [`后端返回 HTTP ${error.status}。`] : []),
    ]);
    renderSources([]);
    return;
  }
  updateModelStatus("版本不可用");
  ui.verdictBlock.className = "result-block verdict-block is-risky";
  ui.confidenceText.textContent = "版本不可用";
  ui.verdictTitle.textContent = "无法确认回答版本";
  ui.rulingBasisText.textContent = "版本协议校验失败";
  const effectiveVersion = normalizeRulingVersion(error?.effectiveVersion);
  ui.verdictBody.textContent = effectiveVersion
    ? "后端返回的实际版本与本次请求不一致，已拒绝展示该回答。"
    : "后端没有确认本次实际使用的回答版本，已拒绝展示回答，也不会降级到本地模板。";
  renderSubAnswers([]);
  ui.stepsTitle.textContent = "理由";
  ui.stepsList.hidden = false;
  renderList(ui.stepsList, ["请稍后重试；若问题持续存在，需要先完成前端与后端的版本协议部署。"]);
  renderList(ui.questionsList, [
    error?.status ? `后端返回 HTTP ${error.status}。` : "未取得可验证的版本化回答。",
  ]);
  renderSources([]);
}

// A scope check that failed on the service side (model account, budget,
// provider error, timeout). The question itself was never judged.
function scopeServiceFailurePresentation(failure) {
  const provider = { openai: "OpenAI", bai: "b.ai", deepseek: "DeepSeek" }[failure.provider]
    || lt("模型服务", "Model service", "モデルサービス");
  const upstreamCode = failure.providerErrorCode || failure.providerErrorType;
  const upstream = failure.httpStatus ? `（HTTP ${failure.httpStatus}${upstreamCode ? ` · ${upstreamCode}` : ""}）` : "";
  const upstreamEn = failure.httpStatus ? ` (HTTP ${failure.httpStatus}${upstreamCode ? ` · ${upstreamCode}` : ""})` : "";
  const bases = {
    site_budget_exhausted: lt("本站官方模型今日预算已用完", "The site's daily model budget is used up", "本日のモデル予算を使い切りました"),
    provider_balance_exhausted: lt(`${provider} 账户余额不足${upstream}`, `${provider} account balance exhausted${upstreamEn}`, `${provider} のアカウント残高不足${upstream}`),
    provider_rate_limited: lt(`${provider} 暂时限流${upstream}`, `${provider} rate limit${upstreamEn}`, `${provider} のレート制限${upstream}`),
    provider_auth_failed: lt(`${provider} 拒绝了服务端密钥${upstream}`, `${provider} rejected the server key${upstreamEn}`, `${provider} がサーバーの鍵を拒否${upstream}`),
    provider_unavailable: lt(`${provider} 服务暂时故障${upstream}`, `${provider} temporarily unavailable${upstreamEn}`, `${provider} の一時的な障害${upstream}`),
    provider_rejected: lt(`${provider} 拒绝了请求${upstream}`, `${provider} rejected the request${upstreamEn}`, `${provider} がリクエストを拒否${upstream}`),
    timeout: lt(`${provider} 响应超时`, `${provider} timed out`, `${provider} の応答タイムアウト`),
    invalid_output: lt(`${provider} 返回结果无法解析`, `${provider} returned unusable output`, `${provider} の応答を解析できません`),
    accounting_unavailable: lt("费用记账服务暂不可用", "Cost accounting is unavailable", "費用記録サービスを利用できません"),
    not_configured: lt("服务端未配置范围检查模型", "No scope-check model is configured", "範囲確認モデルが未設定です"),
  };
  const step = failure.kind === "site_budget_exhausted"
    ? lt("本站今日的官方模型预算已用完，次日自动恢复；问题本身无需修改。", "Today's model budget is used up and resets tomorrow. The question needs no changes.", "本日のモデル予算は使い切りました。翌日に回復します。質問の修正は不要です。")
    : failure.kind === "provider_balance_exhausted"
      ? lt("需要站长为模型服务账户充值；问题本身无需修改，恢复后重新提交即可。", "The site owner needs to top up the model account. The question needs no changes; resubmit once it is restored.", "サイト管理者によるモデルアカウントへのチャージが必要です。質問の修正は不要です。復旧後に再送信してください。")
      : lt("请稍后重试；问题本身无需修改。若持续出现，请联系作者。", "Try again later. The question needs no changes. Contact the author if this persists.", "しばらくしてから再試行してください。質問の修正は不要です。続く場合は作者に連絡してください。");
  return {
    title: lt("问题范围检查暂不可用", "Question scope check unavailable", "質問の範囲を確認できません"),
    status: tr("暂不可用"),
    basis: bases[failure.kind] || lt(`范围检查模型调用失败${upstream}`, `Scope-check model call failed${upstreamEn}`, `範囲確認モデルの呼び出しに失敗${upstream}`),
    message: lt("范围检查所用的模型调用失败，这是服务端问题，与问题内容无关。本次请求已停止，未开始检索或生成裁定。",
      "The model used for the scope check failed. This is a service-side problem unrelated to the question. The request stopped before retrieval or ruling generation.",
      "範囲確認に使うモデルの呼び出しに失敗しました。サーバー側の問題で、質問内容とは関係ありません。検索と裁定生成の前に処理を停止しました。"),
    step,
  };
}

function publicRequestFailurePresentation(error) {
  const code = String(error?.code || "");
  if (code === "public_query_scope_unavailable" && error?.scopeFailure
      && error.scopeFailure.kind !== "model_uncertain") {
    return scopeServiceFailurePresentation(error.scopeFailure);
  }
  if (code === "public_query_scope_unavailable") {
    return {
      title: lt("问题范围检查暂不可用", "Question scope check unavailable", "質問の範囲を確認できません"),
      status: tr("暂不可用"),
      basis: lt("范围检查未完成", "Scope check incomplete", "対応範囲の確認未完了"),
      message: lt("系统未能确认本题是否属于游戏王规则与裁定。本次请求已停止，未开始检索或生成裁定。", "The service could not confirm whether this question concerns Yu-Gi-Oh! rules. This request stopped before retrieval or ruling generation.", "遊戯王のルール・裁定に関する質問か確認できなかったため、検索と裁定生成の前に処理を停止しました。"),
      step: lt("请确认问题中包含需要判断的规则或卡片互动，再稍后重试。", "Include the rule or card interaction to be judged, then try again later.", "確認したいルールやカードの相互作用を含めて、しばらくしてから再送信してください。"),
    };
  }
  if (code === "public_request_rate_limited") {
    const seconds = error.retryAfterSeconds;
    return {
      title: lt("请求过于频繁", "Too many requests", "リクエストが多すぎます"),
      status: lt("请稍后重试", "Try again later", "しばらくお待ちください"),
      basis: lt("请求频率限制", "Request rate limit", "リクエスト頻度の制限"),
      message: Number.isInteger(seconds) && seconds > 0 && seconds <= 86400
        ? lt(`本次请求被频率限制拦截。请等待约 ${seconds} 秒后再提交。`, `This request was rate-limited. Please wait about ${seconds} seconds before submitting again.`, `このリクエストは頻度制限で停止しました。約 ${seconds} 秒待ってから再送信してください。`)
        : lt("本次请求被频率限制拦截，请稍后再提交。", "This request was rate-limited. Please submit again later.", "このリクエストは頻度制限で停止しました。しばらくしてから再送信してください。"),
      step: lt("本次未启动新的裁定处理，请避免连续重复提交。", "No new ruling processing started. Avoid repeated submissions.", "新しい裁定処理は開始していません。連続した送信をお控えください。"),
    };
  }
  if (code === "public_request_rate_limit_unavailable" || code === "public_service_paused") {
    const paused = code === "public_service_paused";
    return {
      title: paused ? lt("公开问答已暂停", "Public answers paused", "公開質問を停止中")
        : lt("请求检查暂不可用", "Request check unavailable", "リクエストを確認できません"),
      status: tr("暂不可用"),
      basis: lt("服务状态检查", "Service availability check", "サービス状態の確認"),
      message: paused
        ? lt("公开问答当前已暂停，本次请求未继续处理。", "Public answers are currently paused. This request did not proceed.", "公開質問は現在停止中です。このリクエストの処理は進んでいません。")
        : lt("服务未能完成请求检查，本次请求已停止。", "The service could not complete the request check. This request stopped.", "リクエストの確認を完了できなかったため、処理を停止しました。"),
      step: lt("请稍后重试。", "Please try again later.", "しばらくしてから再試行してください。"),
    };
  }
  if (code === "answer_preparation_scope_unverified") {
    return {
      title: lt("需要重新提交问题", "Submit the question again", "質問を再送信してください"),
      status: lt("资料需重新准备", "Evidence must be prepared again", "資料の再準備が必要です"),
      basis: lt("旧资料未完成范围检查", "Scope check missing from saved evidence", "保存済み資料の範囲確認なし"),
      message: lt("这份已保存资料缺少当前要求的问题范围检查，系统已停止最终裁定。", "The saved evidence lacks the required question scope check. Final ruling generation was stopped.", "保存済み資料には必要な質問範囲の確認がないため、最終裁定の生成を停止しました。"),
      step: lt("请重新提交原问题以准备资料。", "Resubmit the original question to prepare evidence.", "元の質問を再送信して資料を準備してください。"),
    };
  }
  // 生成答案 pressed after the prepared evidence expired (15 minutes) or after a deployment: the
  // preparation is refused before the final model is called.
  if (code === "answer_preparation_expired" || code === "answer_preparation_deployment_changed") {
    const expired = code === "answer_preparation_expired";
    return {
      title: lt("准备好的证据已失效", "The prepared evidence is no longer available", "準備した証拠は使えなくなりました"),
      status: lt("需要重新查询", "Ask again", "再検索が必要です"),
      basis: expired
        ? lt("准备好的证据只保留 15 分钟", "Prepared evidence is kept for 15 minutes", "準備した証拠の保持は 15 分間です")
        : lt("准备证据之后网站已更新", "The site was updated after the evidence was prepared", "証拠の準備後にサイトが更新されました"),
      message: lt("这份证据不能再用于生成答案，本次没有调用最终裁定模型。", "This evidence can no longer be used for an answer. The final ruling model was not called.", "この証拠では回答を生成できません。最終裁定モデルは呼び出していません。"),
      step: lt("请重新点“查询”。", "Press “Ask” again.", "もう一度「質問する」を押してください。"),
    };
  }
  if (/^decisions_http_(?:502|503|504|52[0-4])$/u.test(code)
      || code === "decisions_service_unavailable"
      || (code === "decisions_http_error" && Number(error?.status) >= 500)) {
    return {
      title: lt("Decisions 选证暂不可用", "Decisions evidence selection unavailable", "Decisions の根拠選択を利用できません"),
      status: tr("暂不可用"),
      basis: lt("证据准备失败", "Evidence preparation failed", "根拠資料の準備に失敗"),
      message: lt("Decisions 服务超时或暂时出错，证据准备未完成。本次请求已停止，未调用最终裁定模型。", "Decisions timed out or returned a temporary error. Evidence preparation stopped before the final ruling model was called.", "Decisions がタイムアウトまたは一時的なエラーを返しました。最終裁定モデルを呼び出す前に資料の準備を停止しました。"),
      step: lt("可稍后重试，或选择 Luna 准备证据后重新提交。", "Try again later, or select Luna for evidence preparation and resubmit.", "しばらくしてから再試行するか、根拠準備に Luna を選んで再送信してください。"),
    };
  }
  if (error?.code === "evidence_model_unable_to_select") {
    return {
      title: "证据选材未完成",
      status: "暂不可用",
      basis: "证据准备失败",
      message: "证据准备模型未能完成选材。本次请求已在证据准备阶段停止，未调用最终裁定模型。",
      step: "本次未生成裁定；请稍后重试，若持续出现可反馈此问题。",
    };
  }
  if (error?.code === "ruling_progress_end_missing") {
    return {
      title: "回答传输未完成",
      status: "暂不可用",
      basis: "回答流未完整结束",
      message: `${error.status === 200 ? "HTTP 200 只表示连接已建立。" : ""}未收到完整的回答结束标记，后台执行状态尚未确认。`,
      step: "请先确认请求状态，避免重复提交。",
    };
  }
  if (error?.requestFailure !== true) return null;
  if (error.status === 413) {
    return {
      title: "输入内容过长",
      status: "输入有误",
      basis: "请求超过输入限制",
      message: "提交内容超过网页允许的大小，请缩短问题后重新提交。",
      step: "请求在输入校验阶段被拒绝，本次未开始裁定。",
    };
  }
  if (error.status === 400) {
    return {
      title: "请求内容无效",
      status: "输入有误",
      basis: "请求未通过校验",
      message: "请检查问题和所选模型，修正后重新提交。",
      step: "后端拒绝了本次请求，具体原因见下方说明。",
    };
  }
  return {
    title: error.status ? "裁定服务请求失败" : "连接中断或请求未完成",
    status: "暂不可用",
    basis: error.status ? "服务请求失败" : "网络请求失败",
    message: "未取得完整回答，后台执行状态尚未确认。",
    step: "请先确认请求状态，避免重复提交。",
  };
}

function relayPreparationFailurePresentation(error) {
  const code = String(error?.code || "");
  const titles = {
    rule_query_model_empty: "证据准备模型未返回有效结果",
    rule_query_model_timeout: "证据准备模型超时",
    rule_query_model_unavailable: "Relay 证据准备模型不可用",
  };
  if (!Object.hasOwn(titles, code)) return null;
  return {
    title: titles[code],
    message: String(error?.message || "证据准备失败，本次未生成裁定，请稍后重试。"),
  };
}

function providerFailurePresentation(flags = []) {
  const values = new Set((Array.isArray(flags) ? flags : []).map(String));
  if (!values.has("model_provider_call_failed")
      && !values.has("model_provider_access_denied")
      && !values.has("model_provider_timeout")) {
    return null;
  }
  return {
    confidence: "暂不可用",
    className: "is-risky",
    title: "模型服务暂不可用",
    basis: values.has("model_provider_access_denied")
      ? "所选模型当前无访问权限"
      : values.has("model_provider_timeout")
        ? "模型服务调用超时"
        : "模型服务调用失败",
  };
}

function publicSystemFailurePresentation(flags = []) {
  const providerFailure = providerFailurePresentation(flags);
  if (providerFailure) return providerFailure;
  const values = new Set((Array.isArray(flags) ? flags : []).map(String));
  if (!values.has("model_output_not_displayable")
      && !values.has("public_final_output_not_displayable")
      && !values.has("public_final_model_validation_failed")
      && !values.has("model_output_schema_validation_failed")
      && !values.has("public_final_repair_failed")) {
    return null;
  }
  return {
    confidence: "生成异常",
    className: "is-risky",
    title: "裁定生成异常",
    basis: values.has("model_output_not_displayable")
      ? "模型未返回完整正文"
      : "最终回答未完整生成",
  };
}

function renderRagAnswer(answer) {
  ui.resultGrid.hidden = false;
  renderCards(
    answer?.resolvedCards || [],
    pendingModelCardNames(answer?.debug),
  );
  renderBudgetStatus(answer.debug?.budgetStatus || null);
  void loadBudgetStatus();
  renderEngineSimulation(answer?.engine || null, answer?.engineSimulation || null);
  const labels = {
    official_confirmed: { confidence: "官方依据", className: "is-confirmed", title: "官方直接裁定", basis: "官方问答原文" },
    rule_analysis: { confidence: "规则分析", className: "is-rule-derived", title: "裁定分析", basis: "卡片文本 / FAQ / 相关资料" },
    low_confidence_analysis: { confidence: "需要核对", className: "is-caution", title: "条件性规则分析", basis: "已有资料可供分析，但部分条件仍需核对" },
    needs_more_info: { confidence: "需要补充", className: "is-caution", title: "需要补充信息", basis: "缺少作出判断所需的场景或卡片资料" },
    budget_limited: { confidence: "预算限制", className: "is-risky", title: "今日预算已用完", basis: "API 预算守卫" },
    risk_control: { confidence: "风控提醒", className: "is-caution", title: "公开问答暂时受限", basis: "非规则问题风控" },
    out_of_scope: { confidence: "服务范围", className: "is-caution", title: "本题不在服务范围", basis: "仅支持游戏王规则与裁定" },
  };
  const providerFailureState = providerFailurePresentation(answer?.riskFlags);
  const systemFailureState = publicSystemFailurePresentation(answer?.riskFlags);
  const state = systemFailureState || labels[answer.answerLevel] || labels.needs_more_info;
  const providerLabel = modelProviderLabel(answer.debug?.providerUsed);
  const modelLabel = answer.debug?.modelUsed || answer.debug?.modelName || "";
  updateModelStatus(debugUiEnabled
    ? (answer.debug?.dryRun ? "RAG MOCK" : [providerLabel, modelLabel].filter(Boolean).join(" · ") || "RAG")
    : (providerFailureState
      ? "模型服务暂不可用"
      : (systemFailureState ? "裁定生成异常" : "分析完成")));
  ui.verdictBlock.className = `result-block verdict-block ${state.className}`;
  ui.confidenceText.textContent = tr(state.confidence);
  ui.verdictTitle.textContent = tr(state.title);
  ui.rulingBasisText.textContent = tr(state.basis);
  renderMarkdown(ui.verdictBody, answer.shortAnswer || "当前无法给出可靠分析。", buildSourceLinkMap(answer?.usedEvidence));
  renderEngineReproReplay(ui.verdictBody, answer?.engineRepro);
  renderSubAnswers([]);
  ui.stepsTitle.textContent = tr("理由");
  ui.stepsList.hidden = false;
  renderList(ui.stepsList, answer.reasoning || []);
  renderList(ui.questionsList, [
    ...publicFormalQueryLines(answer.formalQueryResults || []),
    ...(answer.missingInfo || []),
    ...sourceChangeWarnings(answer.sourceChanges),
    ...publicRiskLines(answer.riskFlags || []),
    ...(debugUiEnabled ? ragBudgetLines(answer.debug?.budgetStatus) : []),
  ]);
  renderSources(ragEvidenceSources(answer.usedEvidence, answer.sourceChanges));
  renderParserDebug(answer.debug || null);
  renderFeedbackPanel(answer);
}

// The answer text ends with the short engine-reproduction section; the engine service's full
// step-by-step replay goes under it, collapsed by default and preformatted (its line breaks are
// part of the content and are not Markdown).
function renderEngineReproReplay(container, engineRepro) {
  const rendered = typeof engineRepro?.rendered === "string" ? engineRepro.rendered.replace(/\r\n?/gu, "\n").trim() : "";
  if (!rendered) return;
  const details = document.createElement("details");
  details.className = "engine-repro-replay";
  const summary = document.createElement("summary");
  summary.textContent = lt("展开 ygopro 完整回放", "Show the full ygopro replay", "ygopro の完全なリプレイを表示");
  const pre = document.createElement("pre");
  pre.textContent = rendered;
  details.appendChild(summary);
  details.appendChild(pre);
  container.appendChild(details);
}

function sourceChangeWarnings(changes = []) {
  if (!Array.isArray(changes) || !changes.length) return [];
  const changed = changes.some(item => item.state === "changed");
  const unavailable = changes.some(item => item.state === "unavailable");
  const reason = changed && unavailable
    ? lt("部分依据已更新，另有资料暂无法核对", "Some sources have changed and others cannot be verified", "一部の資料が更新され、確認できない資料もあります")
    : changed
      ? lt("引用的资料已更新", "The cited material has changed", "参照資料が更新されています")
      : lt("部分依据在当前资料库中无法核对", "Some sources cannot be verified in the current database", "現在のデータベースで確認できない資料があります");
  return [lt(`这是历史回答。${reason}。请查看「资料来源」中的标记，必要时重新提问。`,
    `This is a saved answer. ${reason}. See the marked sources and ask again if needed.`,
    `保存された回答です。${reason}。参照資料の表示を確認し、必要に応じて再度質問してください。`)];
}

function ragEvidenceSources(items, changes = []) {
  const states = new Map((Array.isArray(changes) ? changes : []).map(row => [row.index, row.state]));
  const notice = state => state === "changed"
    ? lt("已更新", "Updated", "更新あり")
    : state === "unavailable" ? lt("待复核", "Needs review", "要確認") : "";
  return (Array.isArray(items) ? items : []).map((item, index) => ({
    ...item,
    label: tr(ragEvidenceLabel(item.type)),
    changeLabel: notice(states.get(index)),
    detail: String(item.displayTitle || "").trim() || item.title || item.id || "",
    id: item.id || "",
    url: item.sourceUrl || item.url || "",
  }));
}

// Shown when preparation ends and before the final answer: the evidence the final model is given.
// The final answer replaces it with its own usedEvidence (the same list) and the usual title.
function renderPreparedEvidence(items, { writing = true } = {}) {
  const sources = ragEvidenceSources(items);
  if (!sources.length) return;
  renderSources(sources, {
    title: writing
      ? lt(`已找到的资料（${sources.length} 条）· 正在生成答案`,
        `Evidence found (${sources.length}) · writing the answer`,
        `見つかった資料（${sources.length} 件）・回答を生成中`)
      : lt(`已找到的资料（${sources.length} 条）`, `Evidence found (${sources.length})`, `見つかった資料（${sources.length} 件）`),
  });
}

function ragEvidenceLabel(type) {
  if (type === "qa") return "Q&A";
  if (type === "card-faq") return "卡片 FAQ";
  if (type === "rule-doc") return "规则资料";
  if (type === "official_qa") return "官方 Q&A";
  if (type === "card_text") return "卡片文本";
  if (type === "baige_card_text") return "百鸽卡片文本";
  if (type === "user_provided_text") return "用户提供文本";
  if (type === "prerelease_card_text") return "卡片文本";
  if (type === "rulebook") return "规则书资料";
  if (type === "operation_check") return "逐步证据判读";
  if (type === "formal_engine_proof") return "形式规则验证";
  if (type === "faq") return "FAQ";
  return "相关资料";
}

function publicFormalQueryLines(results) {
  if (!Array.isArray(results)) return [];
  return results.map((item, index) => {
    const queryId = String(item?.queryId || `问题 ${index + 1}`);
    const claim = String(item?.claimText || item?.predicate || "").trim();
    const prefix = `形式验证 ${queryId}`;
    const suffix = claim ? `：${claim}` : "";
    const verdict = String(item?.verdict || "UNKNOWN").toUpperCase();

    if ((verdict === "TRUE" || verdict === "FALSE") && item?.trusted === true) {
      return `${prefix}：${verdict}（证明已验证）${suffix}`;
    }

    const reasons = (Array.isArray(item?.unknownReasons) ? item.unknownReasons : [])
      .map((reason) => String(reason?.code || reason || "").trim())
      .filter(Boolean);
    const assumptions = (Array.isArray(item?.assumptions) ? item.assumptions : [])
      .map((assumption, assumptionIndex) => {
        if (typeof assumption === "string") return assumption.trim();
        return String(
          assumption?.type
          || assumption?.assumptionId
          || assumption?.assumesFactId
          || `假设 ${assumptionIndex + 1}`,
        ).trim();
      })
      .filter(Boolean);
    const parts = ["UNKNOWN（尚未得出结论，不等于“不能”）"];
    if (item?.conditional === true || assumptions.length) {
      parts.push(`条件分析所用假设：${assumptions.join("、") || "未提供假设说明"}`);
    }
    if (reasons.length) parts.push(`原因码：${[...new Set(reasons)].join("、")}`);
    return `${prefix}：${parts.join("；")}${suffix}`;
  });
}

function publicRiskLines(flags) {
  const hiddenExact = new Set([
    "model_omitted_used_evidence",
    "low_confidence_upgraded_to_rule_analysis_with_card_text",
    "needs_more_info_upgraded_to_rule_analysis_with_card_text",
    "needs_more_info_downgraded_to_low_confidence_with_evidence",
    "card_name_not_resolved_raw_query_fallback_used",
    "trusted_local_semantic_execution",
    "semantic_state_transition_applied",
    "final_model_skipped",
    "out_of_scope",
    "public_final_nonblocking_semantic_diagnostic",
    "public_final_repair_nonblocking_semantic_diagnostic",
  ]);
  const hiddenPrefixes = [
    "persistent_budget_storage_missing",
    "budget_",
    "dropped_unknown_evidence:",
    "card_text_truncated:",
    "official_related_limited:",
    "faq_related_limited:",
    "raw_related_limited:",
    "baige_missing_",
    "baige_fetch_failed:",
    "baige_http_",
  ];
  const values = [...new Set(flags || [])];
  const hasSpecificProviderFailure = values.includes("model_provider_access_denied")
    || values.includes("model_provider_timeout");
  return values
    .filter((flag) => !(hasSpecificProviderFailure && flag === "model_provider_call_failed"))
    .filter((flag) => !hiddenExact.has(String(flag)))
    .filter((flag) => !hiddenPrefixes.some((prefix) => String(flag).startsWith(prefix)))
    .map(formatRiskFlag)
    .filter(Boolean);
}

function ragBudgetLines(status) {
  if (!status) return [];
  const lines = [];
  if (typeof status.estimatedThisCallCny === "number") {
    lines.push(`人民币预算：本次 ${status.estimatedThisCallCny} 元，今日已用 ${status.spentTodayCny ?? 0}/${status.dailyBudgetCny ?? "?"} 元。`);
  }
  const usdBucket = [status.bucket, ...(status.buckets || [])]
    .find((bucket) => bucket?.currency === "USD" && typeof bucket?.estimatedThisCallUsd === "number");
  if (usdBucket) {
    lines.push(`ChatGPT 预算：本次 $${formatUsd(usdBucket.estimatedThisCallUsd)}，今日已用 $${formatUsd(usdBucket.spentTodayUsd ?? 0)}/$${formatUsd(usdBucket.dailyBudgetUsd ?? 10)}。`);
  }
  if (status.budgetStorage && status.budgetStorage !== "redis") {
    lines.push("预算提示：未配置持久预算存储时，Vercel 上这是 per-instance 软限制。");
  }
  return lines;
}

async function loadBudgetStatus() {
  if (!appConfig.budgetApiUrl) {
    renderBudgetStatus(null, "未配置后端预算接口。");
    updateBudgetResetVisibility(false);
    return;
  }
  try {
    const response = await fetch(appConfig.budgetApiUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`budget ${response.status}`);
    const status = await response.json();
    renderBudgetStatus(status);
    updateBudgetResetVisibility(Boolean(status?.resetEnabled));
  } catch {
    renderBudgetStatus(null, "暂时无法读取今日用量。");
    updateBudgetResetVisibility(false);
  }
}

async function resetBudgetStatus() {
  if (!appConfig.budgetApiUrl || !ui.budgetResetButton) return;
  const password = window.prompt("请输入重置额度密码");
  if (!password) return;
  ui.budgetResetButton.disabled = true;
  if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = "正在重置今日公开问答额度…";
  if (ui.budgetHint) ui.budgetHint.textContent = "正在重置今日额度...";
  try {
    const response = await fetch(appConfig.budgetApiUrl, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error("owner authorization failed");
    }
    if (!response.ok) throw new Error(`budget reset ${response.status}`);
    renderBudgetStatus(await response.json(), "已重置今日累计用量。");
    if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = "今日公开问答额度已重置。";
  } catch {
    renderBudgetStatus(null, "重置失败：没有权限或后端暂时不可用。");
    if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = "重置失败：没有权限或后端暂时不可用。";
  } finally {
    ui.budgetResetButton.disabled = false;
  }
}

async function capPublicChatGptBudgetStatus() {
  if (!appConfig.budgetApiUrl || !ui.budgetCapButton) return;
  const password = window.prompt("请输入额度管理密码");
  if (!password) return;
  ui.budgetCapButton.disabled = true;
  if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = "正在封顶今日公开问答额度…";
  if (ui.budgetHint) ui.budgetHint.textContent = "正在停止今日公开 ChatGPT 调用...";
  try {
    const response = await fetch(appConfig.budgetApiUrl, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "cap_public_chatgpt", password }),
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error("owner authorization failed");
    }
    if (!response.ok) throw new Error(`budget cap ${response.status}`);
    const status = await response.json();
    const relayBucket = (status?.buckets || []).find((bucket) => bucket?.id === "final_ruling:relay");
    const limit = Number(relayBucket?.dailyBudgetUsd ?? relayBucket?.dailyBudget);
    const limitText = Number.isFinite(limit) && limit > 0 ? `（今日上限 $${formatUsd(limit)}）` : "";
    renderBudgetStatus(status, `已停止今日公开 ChatGPT 调用${limitText}；不会影响管理员实验额度。`);
    if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = `今日公开问答额度已封顶${limitText}。`;
  } catch {
    renderBudgetStatus(null, "封顶失败：没有权限或后端暂时不可用。");
    if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = "封顶失败：没有权限或后端暂时不可用。";
  } finally {
    ui.budgetCapButton.disabled = false;
  }
}

function renderBudgetStatus(status, message = "") {
  if (!ui.budgetPanel) return;
  lastPublicBudgetStatus = status || null;
  ui.budgetHint.textContent = message ? tr(message) : status?.storageWarning
    ? lt(status.storageWarning, "Allowance status is temporarily unavailable.", "利用枠の状態を取得できません。")
    : tr("每日北京时间 0 点更新。");
  renderBudgetBucketViews(status);
}

function renderBudgetBucketViews(status) {
  const buckets = status?.buckets || (status?.bucket ? [status.bucket] : []);
  renderBudgetBuckets(buckets);
  renderAdminPublicBudgetStatus(buckets);
}

// The provider of the ruling-model profile this page sends with a question (the server default
// unless the visitor picked another), from the GET /api/answer capabilities. Empty when those
// capabilities were not read: the page then does not know which provider answers.
function currentRulingModelProvider() {
  if (!rulingModelCapabilitiesAvailable) return "";
  const profile = (appConfig.rulingModelProfiles || []).find((item) => item?.id === selectedRulingModelProfile);
  return String(profile?.provider || "").trim().toLowerCase();
}

// The final-ruling bucket(s) the public answer actually spends from. /api/budget does not say
// which profile the public answer uses, so the provider of the current ruling-model profile picks
// the bucket with the same provider (official-astra-low -> final_ruling:openai). Only when that
// provider is unknown does the widget fall back to every final-ruling bucket except the official
// and relay ones.
function publicFinalRulingBuckets(buckets = []) {
  const finalBuckets = Array.isArray(buckets) ? buckets.filter((bucket) => bucket?.stage === "final_ruling") : [];
  const provider = currentRulingModelProvider();
  if (provider) return finalBuckets.filter((bucket) => bucket?.provider === provider);
  return finalBuckets.filter((bucket) => bucket?.provider !== "openai" && bucket?.provider !== "relay");
}

function renderAdminPublicBudgetStatus(buckets = []) {
  if (!ui.adminBudgetPools) return;
  clearElement(ui.adminBudgetPools);
  const publicBuckets = publicFinalRulingBuckets(buckets);
  if (!publicBuckets.length) {
    appendText(ui.adminBudgetPools, "p", "今日额度暂未读取或未配置。");
    return;
  }
  for (const bucket of publicBuckets) {
    const card = document.createElement("article");
    card.className = "admin-budget-pool";
    const title = String(bucket?.label || [bucket?.provider, bucket?.stage].filter(Boolean).join(" · ") || "公开问答");
    appendText(card, "strong", title);
    const currency = bucket?.currency === "USD" ? "USD" : "CNY";
    const spentRaw = currency === "USD" ? (bucket?.spentTodayUsd ?? bucket?.spentToday) : (bucket?.spentTodayCny ?? bucket?.spentToday);
    const limitRaw = currency === "USD" ? (bucket?.dailyBudgetUsd ?? bucket?.dailyBudget) : (bucket?.dailyBudgetCny ?? bucket?.dailyBudget);
    const spent = spentRaw === null || spentRaw === undefined || spentRaw === "" ? NaN : Number(spentRaw);
    const limit = limitRaw === null || limitRaw === undefined || limitRaw === "" ? NaN : Number(limitRaw);
    const spentText = Number.isFinite(spent) ? (currency === "USD" ? `$${formatUsd(spent)}` : `¥${formatCny(spent)}`) : "未记录";
    const limitText = Number.isFinite(limit) && limit > 0 ? (currency === "USD" ? ` / $${formatUsd(limit)}` : ` / ¥${formatCny(limit)}`) : "";
    const closedText = bucket?.manuallyClosed ? "（已封顶）" : "";
    appendText(card, "p", `${spentText}${limitText}${closedText}`);
    ui.adminBudgetPools.appendChild(card);
  }
}

function renderBudgetBuckets(buckets = []) {
  if (!ui.budgetBucketList) return;
  ui.budgetBucketList.replaceChildren();
  const publicBuckets = publicFinalRulingBuckets(buckets);
  for (const bucket of publicBuckets) {
    const row = document.createElement("div");
    row.className = "budget-bucket";
    const label = document.createElement("span");
    label.textContent = bucket?.label ? tr(String(bucket.label))
      : [bucket?.provider, bucket?.stage].filter(Boolean).join(" · ") || lt("模型用量", "Model usage", "モデル使用量");
    const value = document.createElement("strong");
    const currency = bucket?.currency === "USD" ? "USD" : "CNY";
    const rawSpent = currency === "USD"
      ? (bucket?.spentTodayUsd ?? bucket?.spentToday)
      : (bucket?.spentTodayCny ?? bucket?.spentToday);
    const rawLimit = currency === "USD"
      ? (bucket?.dailyBudgetUsd ?? bucket?.dailyBudget)
      : (bucket?.dailyBudgetCny ?? bucket?.dailyBudget);
    const spent = rawSpent === null ? Number.NaN : Number(rawSpent);
    const limit = rawLimit === null ? Number.NaN : Number(rawLimit);
    const spentText = Number.isFinite(spent)
      ? currency === "USD" ? `$${formatUsd(spent)}` : `${formatCny(spent)} ${lt("元", "CNY", "元")}`
      : tr("未读取");
    const valueText = Number.isFinite(limit) && limit > 0
      ? currency === "USD"
        ? `${spentText} / $${formatUsd(limit)}`
        : `${Number.isFinite(spent) ? formatCny(spent) : tr("未读取")} / ${formatCny(limit)} ${lt("元", "CNY", "元")}`
      : spentText;
    value.textContent = `${valueText}${bucket?.manuallyClosed ? lt("（已封顶）", " (capped)", "（上限到達）") : ""}`;
    row.append(label, value);
    ui.budgetBucketList.appendChild(row);
  }
  ui.budgetBucketList.hidden = ui.budgetBucketList.childElementCount === 0;
}

function updateBudgetResetVisibility(resetEnabled) {
  const hidden = !adminUiEnabled || !resetEnabled;
  if (ui.budgetResetButton) ui.budgetResetButton.hidden = hidden;
  if (ui.budgetCapButton) ui.budgetCapButton.hidden = hidden;
}

function formatCny(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) return "0";
  if (number === 0) return "0";
  if (number < 0.0001) return number.toExponential(2);
  return number.toFixed(6).replace(/0+$/u, "").replace(/\.$/u, "");
}

function formatUsd(value) {
  return formatCny(value);
}

function renderFastJudgeAnswer(answer) {
  ui.resultGrid.hidden = false;
  renderCards(answer?.cards || []);
  const labels = {
    direct_official: { confidence: "官方依据", className: "is-confirmed", basis: "官方问答原文" },
    official_case_based: { confidence: "官方相似案例", className: "is-rule-derived", basis: "官方相似案例 / 条件推导" },
    rule_judgment: { confidence: "规则判断", className: "is-rule-derived", basis: "卡片文本与公开规则" },
    needs_clarification: { confidence: "需要补充", className: "is-risky", basis: "当前信息不足" },
    cannot_answer_safely: { confidence: "无法安全判断", className: "is-risky", basis: "验证未通过" },
  };
  const state = labels[answer.answerType] || labels.cannot_answer_safely;
  updateModelStatus(debugUiEnabled ? (answer.pending ? "Legacy · pending" : "Legacy") : "分析完成");
  ui.verdictBlock.className = `result-block verdict-block ${state?.className || "is-risky"}`;
  ui.confidenceText.textContent = answer.statusChip || state?.confidence || "NEEDS-INFO";
  const routeTitles = {
    official_qa_exact_match: "官方 Q&A 结论",
    official_qa_near_case_match: "官方相似案例",
    rule_engine_answer: "规则推导结论",
    conditional_branch_answer: "条件分支",
    needs_more_info: "需要补充信息",
  };
  ui.verdictTitle.textContent = answer.pending ? "正在深度判断" : routeTitles[answer.answerRoute] || "结论";
  ui.rulingBasisText.textContent = state?.basis || "验证未通过";
  renderMarkdown(ui.verdictBody, answer.shortAnswer || "当前无法安全判断。", buildSourceLinkMap(answer?.sourceSummary));
  renderSubAnswers([]);
  renderList(ui.stepsList, [
    ...(answer.normalRuling?.reason ? [`正常情况下：${answer.normalRuling.reason}`] : []),
    ...(answer.judgeReasoning || []).map((item) => item.text).filter(Boolean),
    ...(answer.hypotheticalBranch?.assumption ? [`假设情况下：${answer.hypotheticalBranch.assumption}`] : []),
    ...(answer.conditionalBranches || []).map((item) => `如果${String(item.condition || "").replace(/^如果/u, "")}：${item.result || ""}`),
    ...fastJudgeRuleDomainLines(answer),
    ...(answer.resolutionSteps || []).map((item) => `处理顺序 ${item.chainLink || ""}：${item.action || ""}`),
    ...(answer.finalJudgeSummary || []).map((item) => `裁定式总结：${item}`),
    ...(answer.warnings || []),
  ]);
  const required = [
    ...(answer.requiredFacts || []),
    ...(answer.unresolvedCardPrompts || []).map((item) => {
      const candidates = (item.candidateCards || []).map((card) => card.name).filter(Boolean).join("、");
      return `请确认卡名“${item.unresolvedCardName}”${candidates ? `；候选：${candidates}` : ""}`;
    }),
  ];
  renderList(ui.questionsList, required);
  renderSources(fastJudgeSources(answer.sourceSummary));
  renderParserDebug(answer.debug || null);
  renderFeedbackPanel(answer);
}

function fastJudgeRuleDomainLines(answer) {
  const lines = [];
  const damage = answer.damageStepAnalysis;
  if (damage?.isDamageStep) {
    const subphases = {
      damage_step_start: "伤害步骤开始时",
      before_damage_calculation: "伤害计算前",
      during_damage_calculation: "伤害计算时",
      after_damage_calculation: "伤害计算后",
      damage_step_end: "伤害步骤结束时",
      unknown_damage_step_timing: "伤害步骤内的具体时点尚未确认",
    };
    const permission = damage.allowedInDamageStep === true ? "该效果类别可继续进行发动合法性检查"
      : damage.allowedInDamageStep === false ? "该效果类别没有伤害步骤发动许可"
        : "尚不能确定该效果类别是否允许发动";
    lines.push(`伤害步骤分析：${subphases[damage.subphase] || "具体时点待确认"}；${permission}。`);
  }
  const timing = answer.triggerTimingAnalysis;
  if (timing) {
    const labels = {
      optional_when: "可选的“当……时”诱发",
      optional_if: "可选的“如果……的场合”诱发",
      mandatory_when: "强制的“当……时”诱发",
      mandatory_if: "强制的“如果……的场合”诱发",
      unknown: "诱发措辞尚未确认",
    };
    const result = timing.canActivate === false ? "诱发事件不是最后发生事件，不能发动"
      : timing.canActivate === true ? "未被可选诱发的错过时点规则拦截"
        : "仍需确认事件顺序或同时诱发排序";
    lines.push(`诱发时点分析：${labels[timing.triggerType] || labels.unknown}；${result}。`);
  }
  return lines;
}

function fastJudgeSources(summary = {}) {
  const groups = [
    ["卡片文本", summary.cardTextRefs],
    ["官方 Q&A / FAQ", summary.officialQaRefs],
    ["规则片段", summary.ruleRefs],
    ["类比资料", summary.analogyRefs],
  ];
  return groups.flatMap(([label, refs]) => (refs || []).map((ref) => ({ label, detail: String(ref) })));
}

function setQueryPending(isPending) {
  if (!ui.analyzeButton) return;
  ui.analyzeButton.disabled = Boolean(isPending) || !selectedRulingModelIsAvailable();
  ui.analyzeButton.setAttribute("aria-busy", String(Boolean(isPending)));
  for (const button of [ui.prepareEvidenceButton, ui.engineOnlyButton]) {
    if (!button) continue;
    button.disabled = Boolean(isPending) || !selectedRulingModelIsAvailable();
    button.setAttribute("aria-busy", String(Boolean(isPending)));
  }
  syncRulingModelSelect(Boolean(isPending));
  if (ui.evidenceSelector) {
    ui.evidenceSelector.disabled = Boolean(isPending);
    ui.evidenceSelector.setAttribute("aria-disabled", String(Boolean(isPending)));
  }
  syncRulingVersionButtons(Boolean(isPending));
  // After 仅准备证据包 / 仅引擎复现 the main button finalizes that preparation (init); editing the question
  // forgets it (scheduleAnalysis), and the button reads 查询 again.
  if (ui.analyzeButtonText) ui.analyzeButtonText.textContent = tr(isPending ? "查询中…" : preparedOnlyResult ? "生成答案" : "查询");
}

function syncRulingVersionButtons(isPending = false) {
  for (const button of ui.rulingVersionButtons || []) {
    const version = normalizeRulingVersion(button.dataset.rulingVersion);
    const supported = isRulingVersionSupported(version);
    const disabled = Boolean(isPending) || !supported;
    button.disabled = disabled;
    button.setAttribute("aria-disabled", String(disabled));
    button.title = supported ? "" : "当前后端不支持该回答版本";
  }
}

function isRulingVersionSupported(version) {
  return version === "latest" && appConfig.rulingVersionIds.includes(version);
}

function cancelActiveAnalysisRequest() {
  if (!activeAnalysisAbortController) return;
  activeAnalysisAbortController.abort();
  activeAnalysisAbortController = null;
}

function resetAnalysis() {
  cancelActiveAnalysisRequest();
  setQueryPending(false);
  clearPendingStages();
  lastRenderedBackendAnswer = null;
  renderAnswerVersion(null);
  ui.resultGrid.hidden = true;
  renderCards([]);
  renderEngineSimulation(null, null);
  renderParserDebug(null);
  renderFeedbackPanel(null);
  updateModelStatus(debugUiEnabled ? appConfig.modelLabel || "后端自动选择" : "准备就绪");
}

function renderParserDebug(debug) {
  if (!ui.parserDebugPanel || !ui.parserDebugOutput) return;
  if (!debugUiEnabled || !debug) {
    ui.parserDebugPanel.hidden = true;
    ui.parserDebugOutput.textContent = "";
    return;
  }
  ui.parserDebugPanel.hidden = false;
  ui.parserDebugOutput.textContent = JSON.stringify(debug, null, 2);
  console.debug("[Formal Query Trace]", debug);
}

function renderBackendUnavailable(detectedCards = []) {
  clearPendingStages();
  lastRenderedBackendAnswer = null;
  renderAnswerVersion(null);
  ui.resultGrid.hidden = false;
  renderCards(detectedCards);
  renderEngineSimulation(null, null);
  renderParserDebug(null);
  renderFeedbackPanel(null);
  updateModelStatus("服务不可用");
  ui.verdictBlock.className = "result-block verdict-block is-risky";
  ui.confidenceText.textContent = "无法裁定";
  ui.verdictTitle.textContent = "裁定服务不可用";
  ui.rulingBasisText.textContent = "后端裁定服务未配置";
  ui.verdictBody.textContent =
    "当前页面没有可用的后端裁定服务，无法生成或验证这道题的裁定。已识别的本地卡片资料仅供查看，不会被当作裁定答案。";
  renderSubAnswers([]);
  ui.stepsTitle.textContent = "理由";
  ui.stepsList.hidden = false;
  renderList(ui.stepsList, ["请在后端裁定服务恢复或完成配置后重试。"]);
  renderList(ui.questionsList, []);
  renderSources([]);
}

function pendingModelCardNames(debug = {}) {
  const unresolvedModelInputs = new Set(
    (Array.isArray(debug?.unresolvedMentions) ? debug.unresolvedMentions : [])
      .filter((mention) => mention?.source === "model_card_name_extractor")
      .map((mention) => String(mention?.input ?? mention?.originalText ?? ""))
      .filter(Boolean),
  );
  const ambiguousInputs = new Set(
    (Array.isArray(debug?.ambiguousMentions) ? debug.ambiguousMentions : [])
      .map((mention) => String(mention?.input ?? mention?.originalText ?? ""))
      .filter(Boolean),
  );
  const names = [];
  const seen = new Set();
  for (const candidate of Array.isArray(debug?.modelCardNameCandidates)
    ? debug.modelCardNameCandidates
    : []) {
    if (candidate?.source !== "model_card_name_extractor") continue;
    const name = String(candidate?.name ?? candidate?.cardName ?? "");
    const originalText = String(candidate?.originalText ?? candidate?.surface ?? candidate?.mention ?? "");
    const pending = unresolvedModelInputs.has(originalText)
      || unresolvedModelInputs.has(name)
      || ambiguousInputs.has(originalText)
      || ambiguousInputs.has(name);
    if (!pending || !name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

function renderCards(cards, pendingNames = []) {
  visibleCards = normalizeVisibleCards(cards);
  const pending = [...new Set((Array.isArray(pendingNames) ? pendingNames : [])
    .map((name) => String(name || "").trim())
    .filter(Boolean))];
  selectedCardIndex = 0;
  clearElement(ui.cardTabs);
  if (!visibleCards.length) {
    ui.cardPanel.hidden = pending.length === 0;
    ui.cardPreview.hidden = true;
    ui.cardStatus.textContent = pending.length
      ? `待确认卡名：${pending.join("、")}，请补充完整卡名或卡片原文。`
      : "";
    return;
  }

  ui.cardPanel.hidden = false;
  ui.cardStatus.textContent = pending.length
    ? `${visibleCards.length} 张 · 待确认卡名：${pending.join("、")}，请补充完整卡名或卡片原文。`
    : `${visibleCards.length} 张`;

  visibleCards.forEach((card, index) => {
    const button = document.createElement("button");
    button.className = `card-tab ${index === selectedCardIndex ? "is-active" : ""}`.trim();
    button.type = "button";
    button.textContent = cardDisplayName(card);
    button.title = card.matched ? `匹配到：${card.matched}` : cardDisplayName(card);
    button.addEventListener("click", () => selectCard(index));
    ui.cardTabs.appendChild(button);
  });

  selectCard(0);
}

function normalizeVisibleCards(cards) {
  const normalizedCards = (cards || []).map((card) => ({
    id: String(card.id || card.cardId || "").trim(),
    passcode: String(card.passcode || "").trim(),
    name: String(card.name || card.cnName || card.jaName || card.enName || "").trim(),
    cnName: String(card.cnName || "").trim(),
    jaName: String(card.jaName || card.jpName || "").trim(),
    enName: String(card.enName || "").trim(),
    matched: String(card.matched || "").trim(),
    cardType: String(card.cardType || card.type || "").trim(),
    effectText: String(card.effectText || card.text || "").trim(),
    source: String(card.source || "").trim(),
    sourceLabel: String(card.sourceLabel || "").trim(),
    official: card.official === true,
    sourceUrl: String(card.sourceUrl || "").trim(),
    imageUrl: String(card.imageUrl || "").trim(),
    imageCandidates: Array.isArray(card.imageCandidates) ? card.imageCandidates.map((url) => String(url || "").trim()).filter(Boolean) : [],
    ygoResourcesUrl: String(card.ygoResourcesUrl || "").trim(),
    liveId: String(card.liveId || "").trim(),
    aliases: Array.isArray(card.aliases) ? card.aliases.map((alias) => String(alias || "").trim()).filter(Boolean) : [],
  })).filter((card) => card.name);
  const ambiguousAliasKeys = collectAmbiguousVisibleAliasKeys(normalizedCards);
  const map = new Map();
  for (const normalized of normalizedCards) {
    const key = findVisibleMergeKey(map, normalized, ambiguousAliasKeys) || canonicalVisibleCardKey(normalized);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, normalized);
      continue;
    }
    existing.effectText = preferChineseDisplayText(existing.effectText, normalized.effectText);
    existing.matched = existing.matched || normalized.matched;
    existing.cnName = existing.cnName || normalized.cnName;
    existing.jaName = existing.jaName || normalized.jaName;
    existing.enName = existing.enName || normalized.enName;
    existing.name = preferVisibleDisplayName(existing, normalized);
    existing.passcode = existing.passcode || normalized.passcode;
    existing.source = existing.source || normalized.source;
    existing.sourceLabel = existing.sourceLabel || normalized.sourceLabel;
    existing.official = existing.official || normalized.official;
    existing.sourceUrl = existing.sourceUrl || normalized.sourceUrl;
    existing.imageUrl = existing.imageUrl || normalized.imageUrl;
    existing.imageCandidates = [...new Set([...(existing.imageCandidates || []), ...(normalized.imageCandidates || [])])];
    existing.ygoResourcesUrl = existing.ygoResourcesUrl || normalized.ygoResourcesUrl;
    existing.liveId = existing.liveId || normalized.liveId;
    existing.aliases = [...new Set([...(existing.aliases || []), ...(normalized.aliases || [])])];
  }
  return [...map.values()];
}

function findVisibleMergeKey(map, card, ambiguousAliasKeys = new Set()) {
  const key = canonicalVisibleCardKey(card);
  if (map.has(key)) return key;
  const keys = visibleCardIdentityKeys(card, ambiguousAliasKeys);
  for (const [existingKey, existing] of map.entries()) {
    const existingKeys = visibleCardIdentityKeys(existing, ambiguousAliasKeys);
    if ([...keys].some((item) => existingKeys.has(item))) return existingKey;
  }
  return "";
}

function canonicalVisibleCardKey(card) {
  const numeric = normalizeCardId(card.passcode || card.id || card.liveId);
  if (numeric) return `id:${numeric}`;
  const sourceId = extractCardIdFromUrl(card.ygoResourcesUrl || card.sourceUrl);
  const normalizedSourceId = normalizeCardId(sourceId);
  if (normalizedSourceId) return `id:${normalizedSourceId}`;
  return `name:${normalizeText(card.name).toLowerCase()}`;
}

function visibleCardIdentityKeys(card, ambiguousAliasKeys = new Set()) {
  const keys = new Set();
  const numeric = normalizeCardId(card.passcode || card.id || card.liveId);
  if (numeric) keys.add(`id:${numeric}`);
  const sourceId = extractCardIdFromUrl(card.ygoResourcesUrl || card.sourceUrl);
  const normalizedSourceId = normalizeCardId(sourceId);
  if (normalizedSourceId) keys.add(`id:${normalizedSourceId}`);
  for (const alias of [card.name, card.cnName, card.jaName, card.enName, card.matched, ...(card.aliases || [])]) {
    const key = normalizeText(alias).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    if (key.length >= 3 && !ambiguousAliasKeys.has(key)) keys.add(`alias:${key}`);
  }
  return keys;
}

function preferVisibleDisplayName(existing, card) {
  const candidates = [existing.cnName, card.cnName, existing.name, card.name, existing.jaName, card.jaName, existing.enName, card.enName]
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  return candidates.find((item) => /[\u3400-\u9fff]/.test(item)) || candidates[0] || "";
}

function preferChineseDisplayText(left, right) {
  const current = String(left || "").trim();
  const next = String(right || "").trim();
  if (!current) return next;
  if (next && /[\u3400-\u9fff]/.test(next) && !/[\u3400-\u9fff]/.test(current)) return next;
  return current;
}

function collectAmbiguousVisibleAliasKeys(cards = []) {
  const identitiesByAlias = new Map();
  for (const card of cards) {
    const identity = canonicalVisibleCardKey(card);
    if (!identity || identity === "name:") continue;
    for (const alias of [card.name, card.cnName, card.jaName, card.enName, card.matched, ...(card.aliases || [])]) {
      const key = normalizeText(alias).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      if (key.length < 3) continue;
      const identities = identitiesByAlias.get(key) || new Set();
      identities.add(identity);
      identitiesByAlias.set(key, identities);
    }
  }
  return new Set(
    [...identitiesByAlias.entries()]
      .filter(([, identities]) => identities.size > 1)
      .map(([key]) => key),
  );
}

function normalizeCardId(value) {
  const digits = String(value || "").replace(/\D+/g, "");
  if (!digits) return "";
  return digits.length <= 8 ? digits.padStart(8, "0") : digits;
}

function extractCardIdFromUrl(url) {
  const match = String(url || "").match(/\/(?:card|data\/card)\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

function selectCard(index) {
  selectedCardIndex = index;
  const card = visibleCards[index];
  if (!card) return;

  [...ui.cardTabs.querySelectorAll(".card-tab")].forEach((button, buttonIndex) => {
    button.classList.toggle("is-active", buttonIndex === index);
  });

  ui.cardPreview.hidden = false;
  renderCardDetail(card, null, "loading");
  loadCardDetail(card).then((detail) => {
    if (visibleCards[selectedCardIndex] !== card) return;
    renderCardDetail(card, detail, detail ? "ready" : "fallback");
  });
}

async function loadCardDetail(card) {
  const key = card.passcode || card.id || card.name;
  if (cardDetailsCache.has(key)) return cardDetailsCache.get(key);
  // A pre-release card (source "mycard_prerelease") is in no card database yet: like a text the user pasted, it
  // is shown from the text the answer carries, and no card is looked up by its name.
  if (card.source === "user_provided_text" || card.source === "mycard_prerelease") {
    cardDetailsCache.set(key, null);
    return null;
  }

  const endpoint = getCardApiUrl();
  if (!endpoint) {
    cardDetailsCache.set(key, null);
    return null;
  }

  const url = new URL(endpoint);
  const numericId = card.passcode;
  if (numericId) url.searchParams.set("id", numericId);
  url.searchParams.set("name", card.cnName || card.name);
  if (card.jaName) url.searchParams.set("jaName", card.jaName);
  if (card.enName) url.searchParams.set("enName", card.enName);

  try {
    const response = await fetch(url, { cache: "force-cache" });
    if (!response.ok) throw new Error(`card api ${response.status}`);
    const detail = await response.json();
    cardDetailsCache.set(key, detail);
    return detail;
  } catch {
    cardDetailsCache.set(key, null);
    return null;
  }
}

const ADMIN_STAGES = [
  { id: "understand", label: "理解问题" },
  { id: "extract_card_names", label: "提取卡名" },
  { id: "retrieve_card_texts", label: "检索卡片文本" },
  { id: "retrieve_rulings_evidence", label: "检索裁定与证据" },
  { id: "generate_ruling", label: "生成最终裁定" },
];

const ADMIN_TERMINAL_STATUSES = new Set([
  "completed",
  "succeeded",
  "failed",
  "cancelled",
  "canceled",
]);

async function initializeAdminLab() {
  if (!adminUiEnabled || !ui.adminLabPanel) return;
  resetAdminStageStates();
  renderAdminStageStates();
  setAdminAuthenticated(false);
  setAdminLoginStatus("正在确认登录状态…");
  try {
    const payload = await requestAdminAuth("session");
    setAdminAuthenticated(payload.authenticated === true, payload);
    if (payload.authenticated === true) await loadAdminLabBootstrap();
  } catch (error) {
    setAdminAuthenticated(false);
    setAdminLoginStatus(adminErrorMessage(error, "尚未登录，请输入管理员密码。"));
  }
}

async function handleAdminLogin(event) {
  event.preventDefault();
  const password = String(ui.adminPasswordInput?.value || "");
  if (!password) {
    setAdminLoginStatus("请输入管理员密码。", "error");
    return;
  }
  ui.adminLoginButton.disabled = true;
  setAdminLoginStatus("正在登录…");
  try {
    const payload = await requestAdminAuth("login", { password });
    if (ui.adminPasswordInput) ui.adminPasswordInput.value = "";
    setAdminAuthenticated(payload.authenticated === true, payload);
    await loadAdminLabBootstrap();
  } catch (error) {
    setAdminAuthenticated(false);
    setAdminLoginStatus(adminErrorMessage(error, "登录失败。"), "error");
  } finally {
    ui.adminLoginButton.disabled = false;
  }
}

async function handleAdminLogout() {
  ui.adminLogoutButton.disabled = true;
  try {
    await requestAdminAuth("logout");
  } catch (error) {
    setAdminLoginStatus(adminErrorMessage(error, "退出登录失败。"), "error");
    ui.adminLogoutButton.disabled = false;
    return;
  }
  stopFollowingAdminRun();
  clearStoredAdminRunId();
  adminCurrentRun = null;
  adminCurrentRunId = "";
  setAdminAuthenticated(false);
  setAdminLoginStatus("已安全退出。");
}

async function requestAdminAuth(action, body = {}) {
  const isSessionRead = action === "session";
  const headers = { accept: "application/json" };
  if (!isSessionRead) {
    headers["content-type"] = "application/json";
    if (action === "logout" && adminSession.csrfToken) {
      headers["x-csrf-token"] = adminSession.csrfToken;
    }
  }
  const response = await fetch(getAdminEndpointUrl("/api/admin-auth"), {
    method: isSessionRead ? "GET" : "POST",
    cache: "no-store",
    credentials: "include",
    headers,
    ...(isSessionRead ? {} : { body: JSON.stringify({ action, ...body }) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw createAdminRequestError(response.status, payload);
  }
  return payload;
}

function setAdminAuthenticated(authenticated, payload = {}) {
  adminSession = {
    authenticated: authenticated === true,
    csrfToken: authenticated === true ? String(payload.csrfToken || adminSession.csrfToken || "") : "",
    expiresAt: authenticated === true ? String(payload.expiresAt || "") : "",
  };
  if (ui.adminLabWorkspace) ui.adminLabWorkspace.hidden = !adminSession.authenticated;
  if (ui.adminLoginForm) ui.adminLoginForm.hidden = adminSession.authenticated;
  if (ui.adminLogoutButton) {
    ui.adminLogoutButton.hidden = !adminSession.authenticated;
    ui.adminLogoutButton.disabled = false;
  }
  if (ui.adminSessionBadge) {
    ui.adminSessionBadge.textContent = adminSession.authenticated ? "已登录" : "未登录";
    ui.adminSessionBadge.classList.toggle("is-authenticated", adminSession.authenticated);
  }
  if (adminSession.authenticated) {
    const expires = formatAdminDate(adminSession.expiresAt);
    setAdminLoginStatus(expires ? `登录有效期至 ${expires}` : "管理员登录有效。");
  } else {
    adminCapabilityState = null;
    clearAdminRiskControlStatus();
    if (ui.adminBudgetActionStatus) ui.adminBudgetActionStatus.textContent = "";
    if (ui.adminQuestionHistoryList) clearElement(ui.adminQuestionHistoryList);
    if (ui.adminQuestionHistoryOlderButton) ui.adminQuestionHistoryOlderButton.hidden = true;
    adminQuestionHistoryNextOffset = null;
    if (ui.adminQuestionHistoryStatus) ui.adminQuestionHistoryStatus.textContent = "登录后读取后台历史提问。";
  }
}

function setAdminLoginStatus(message, tone = "") {
  if (!ui.adminLoginStatus) return;
  ui.adminLoginStatus.textContent = String(message || "");
  ui.adminLoginStatus.classList.toggle("is-error", tone === "error");
  ui.adminLoginStatus.classList.toggle("is-good", tone === "good");
}

function clearAdminRiskControlStatus() {
  adminRiskControlState = null;
  if (ui.adminRiskControlStatus) {
    ui.adminRiskControlStatus.classList.remove("is-active", "is-inactive", "is-error");
  }
  if (ui.adminRiskControlState) ui.adminRiskControlState.textContent = "尚未读取";
  if (ui.adminRiskControlDetails) ui.adminRiskControlDetails.textContent = "登录后读取公开问答风控状态。";
  setAdminRiskControlActionStatus("");
  if (ui.adminRiskControlUnlockButton) ui.adminRiskControlUnlockButton.disabled = true;
}

function setAdminRiskControlActionStatus(message, tone = "") {
  if (!ui.adminRiskControlActionStatus) return;
  ui.adminRiskControlActionStatus.textContent = String(message || "");
  ui.adminRiskControlActionStatus.classList.toggle("is-error", tone === "error");
  ui.adminRiskControlActionStatus.classList.toggle("is-good", tone === "good");
}

function renderAdminRiskControlLoading() {
  if (ui.adminRiskControlStatus) {
    ui.adminRiskControlStatus.classList.remove("is-active", "is-inactive", "is-error");
  }
  if (ui.adminRiskControlState) ui.adminRiskControlState.textContent = "正在读取";
  if (ui.adminRiskControlDetails) ui.adminRiskControlDetails.textContent = "正在向后端确认公开问答风控状态…";
  if (ui.adminRiskControlUnlockButton) ui.adminRiskControlUnlockButton.disabled = true;
}

function renderAdminRiskControlUnavailable(message) {
  if (ui.adminRiskControlStatus) {
    ui.adminRiskControlStatus.classList.remove("is-active", "is-inactive");
    ui.adminRiskControlStatus.classList.add("is-error");
  }
  if (ui.adminRiskControlState) ui.adminRiskControlState.textContent = "状态读取失败";
  if (ui.adminRiskControlDetails) {
    ui.adminRiskControlDetails.textContent = String(message || "无法确认公开问答风控状态。请勿据此判断风控已经解除。");
  }
  if (ui.adminRiskControlUnlockButton) ui.adminRiskControlUnlockButton.disabled = true;
}

function renderAdminRiskControlStatus(status) {
  if (!status) {
    renderAdminRiskControlUnavailable();
    return;
  }
  const failedOpen = status.failOpen === true;
  const active = status.active === true;
  if (ui.adminRiskControlStatus) {
    ui.adminRiskControlStatus.classList.toggle("is-active", active && !failedOpen);
    ui.adminRiskControlStatus.classList.toggle("is-inactive", !active && !failedOpen);
    ui.adminRiskControlStatus.classList.toggle("is-error", failedOpen);
  }
  if (ui.adminRiskControlState) {
    ui.adminRiskControlState.textContent = failedOpen
      ? "状态存储不可用"
      : (active ? "风控已启用" : "当前未触发风控");
  }
  const details = [];
  if (failedOpen) {
    details.push("后端当前按故障开放处理，无法确认或解除持久风控状态。");
  } else if (active) {
    details.push(status.remainingMinutes > 0
      ? `预计约 ${status.remainingMinutes} 分钟后自动恢复。`
      : "预计不足 1 分钟后自动恢复。");
    const expiresAt = formatAdminDate(status.expiresAt);
    const activatedAt = formatAdminDate(status.activatedAt);
    if (activatedAt) details.push(`触发于 ${activatedAt}。`);
    if (expiresAt) details.push(`到期时间 ${expiresAt}。`);
  } else {
    details.push(status.cleared === true
      ? "后端已确认风控锁被清除，公开问答不再受此锁限制。"
      : "后端已确认当前没有公开问答风控锁。");
  }
  if (status.storage) {
    details.push(`状态存储：${status.storage}${status.persistent ? "（持久）" : ""}。`);
  }
  if (ui.adminRiskControlDetails) ui.adminRiskControlDetails.textContent = details.join(" ");
  if (ui.adminRiskControlUnlockButton) {
    ui.adminRiskControlUnlockButton.disabled = !adminSession.authenticated || !active || failedOpen;
  }
}

async function loadAdminRiskControlStatus() {
  if (!adminSession.authenticated) {
    clearAdminRiskControlStatus();
    return;
  }
  renderAdminRiskControlLoading();
  setAdminRiskControlActionStatus("正在读取后端状态…");
  try {
    const status = await requestAdminRiskControl("GET");
    if (!adminSession.authenticated) return;
    adminRiskControlState = status;
    renderAdminRiskControlStatus(status);
    setAdminRiskControlActionStatus(
      status.failOpen ? "状态存储不可用，当前结果不能作为已解除凭据。" : "状态已从后端读取。",
      status.failOpen ? "error" : "good",
    );
  } catch (error) {
    if (!adminSession.authenticated) return;
    adminRiskControlState = null;
    const reason = adminErrorMessage(error, "后端暂时无法读取风控状态。");
    renderAdminRiskControlUnavailable(`${reason} 当前状态未知，请勿据此判断风控已经解除。`);
    setAdminRiskControlActionStatus(`读取失败：${reason}`, "error");
  }
}

async function unlockAdminRiskControl() {
  if (!adminSession.authenticated || !ui.adminRiskControlUnlockButton) return;
  const previousStatus = adminRiskControlState;
  ui.adminRiskControlUnlockButton.disabled = true;
  setAdminRiskControlActionStatus("正在请求解除风控…");
  try {
    const status = await requestAdminRiskControl("POST");
    if (!adminSession.authenticated) return;
    adminRiskControlState = status;
    renderAdminRiskControlStatus(status);
    if (status.failOpen) {
      setAdminRiskControlActionStatus("解除失败：状态存储不可用，后端未确认风控已经解除。", "error");
    } else if (status.active) {
      setAdminRiskControlActionStatus("解除失败：后端返回的状态仍为风控中。", "error");
    } else if (status.cleared) {
      setAdminRiskControlActionStatus("后端已确认公开问答风控解除。", "good");
    } else {
      setAdminRiskControlActionStatus("后端确认当前没有风控锁；本次没有发现需要清除的记录。", "good");
    }
  } catch (error) {
    if (!adminSession.authenticated) return;
    adminRiskControlState = previousStatus;
    if (previousStatus) {
      renderAdminRiskControlStatus(previousStatus);
    } else {
      renderAdminRiskControlUnavailable("解除请求失败，当前状态未知。请勿据此判断风控已经解除。");
    }
    const reason = adminErrorMessage(error, "后端暂时无法解除风控。");
    setAdminRiskControlActionStatus(`解除失败：${reason} 当前状态未被标记为已解除。`, "error");
  } finally {
    if (ui.adminRiskControlUnlockButton) {
      ui.adminRiskControlUnlockButton.disabled = !adminSession.authenticated
        || adminRiskControlState?.active !== true
        || adminRiskControlState?.failOpen === true;
    }
  }
}

async function requestAdminRiskControl(method = "GET") {
  const normalizedMethod = method === "POST" ? "POST" : "GET";
  const headers = { accept: "application/json" };
  if (normalizedMethod === "POST") {
    headers["content-type"] = "application/json";
    headers["x-csrf-token"] = adminSession.csrfToken;
  }
  const response = await fetch(getAdminEndpointUrl("/api/admin-risk-control"), {
    method: normalizedMethod,
    cache: "no-store",
    credentials: "include",
    headers,
    ...(normalizedMethod === "POST" ? { body: JSON.stringify({ action: "unlock" }) } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    stopFollowingAdminRun();
    setAdminAuthenticated(false);
    setAdminLoginStatus(adminErrorMessage(createAdminRequestError(response.status, payload), "请重新登录。"), "error");
  }
  if (!response.ok || payload.ok === false) throw createAdminRequestError(response.status, payload);
  return normalizeAdminRiskControlStatus(payload.status);
}

function normalizeAdminRiskControlStatus(value) {
  if (!value || typeof value !== "object" || typeof value.active !== "boolean") {
    const error = new Error("风控接口没有返回可识别的状态。");
    error.code = "risk_control_response_invalid";
    throw error;
  }
  const durationMinutes = Number(value.durationMinutes);
  const remainingMinutes = Number(value.remainingMinutes);
  return {
    active: value.active === true,
    cleared: value.cleared === true,
    failOpen: value.failOpen === true,
    storage: String(value.storage || ""),
    persistent: value.persistent === true,
    activatedAt: value.activatedAt || null,
    expiresAt: value.expiresAt || null,
    durationMinutes: Number.isFinite(durationMinutes) && durationMinutes >= 0 ? Math.round(durationMinutes) : 0,
    remainingMinutes: Number.isFinite(remainingMinutes) && remainingMinutes >= 0 ? Math.round(remainingMinutes) : 0,
  };
}

async function loadAdminLabBootstrap() {
  setAdminLoginStatus("管理员登录有效。", "good");
  await Promise.allSettled([
    loadAdminRiskControlStatus(),
    loadAdminQuestionHistory(),
  ]);
}

async function loadAdminCapabilities() {
  setAdminControlsEnabled(false);
  setAdminRunStatus("正在读取可用模型与配置…");
  try {
    const data = await requestAdminLab({
      method: "GET",
      action: "capabilities",
    });
    adminCapabilityState = normalizeAdminCapabilities(data);
    renderAdminCapabilities(adminCapabilityState);
    if (adminCapabilityState.historyOnly) {
      setAdminControlsEnabled(false);
      setAdminRunStatus("实验仅在本地运行。这里保留历史问题与人工评分。", "good");
      return;
    }
    const hasModels = adminCapabilityState.models.length > 0
      && adminCapabilityState.preparationModels.length > 0;
    setAdminControlsEnabled(hasModels);
    setAdminRunStatus(hasModels ? "配置已就绪，可以开始实验。" : "后端没有返回可用模型。", hasModels ? "good" : "error");
  } catch (error) {
    adminCapabilityState = null;
    setAdminControlsEnabled(false);
    setAdminRunStatus(adminErrorMessage(error, "暂时无法读取可用模型。"), "error");
  }
}

function normalizeAdminCapabilities(data) {
  const source = data?.capabilities || data || {};
  const providerSource = Array.isArray(source.providers)
    ? source.providers
    : source.providers?.providers;
  const rawProviders = normalizeAdminOptionList(providerSource);
  const rawModels = [];
  const providerModelById = new Map();
  for (const provider of rawProviders) {
    if (!provider || typeof provider === "string" || !Array.isArray(provider.models)) continue;
    for (const model of provider.models) {
      const id = String(typeof model === "string" ? model : model?.modelId || model?.id || "");
      if (id) providerModelById.set(id, typeof model === "string" ? { id } : model);
    }
  }

  if (Array.isArray(source.models)) {
    rawModels.push(...source.models);
  } else if (source.models && typeof source.models === "object") {
    for (const [modelId, descriptor] of Object.entries(source.models)) {
      if (Array.isArray(descriptor)) {
        for (const model of descriptor) {
          rawModels.push(typeof model === "string"
            ? { id: model, provider: modelId }
            : { ...model, provider: model.provider || model.providerId || modelId });
        }
      } else if (descriptor && typeof descriptor === "object") {
        rawModels.push({
          id: modelId,
          ...descriptor,
          ...(providerModelById.get(modelId) || {}),
        });
      }
    }
  }

  for (const provider of rawProviders) {
    if (!provider || typeof provider === "string" || !Array.isArray(provider.models)) continue;
    const providerId = provider.providerId || provider.id || provider.value || provider.name;
    for (const model of provider.models) {
      const descriptor = typeof model === "string" ? source.models?.[model] : model;
      rawModels.push(typeof descriptor === "string" || !descriptor
        ? { id: model, provider: providerId }
        : {
            ...descriptor,
            id: descriptor.id || descriptor.modelId || model,
            provider: descriptor.provider || descriptor.providerId || providerId,
          });
    }
  }

  const normalizedModels = uniqueAdminOptions(rawModels
    .map((item) => normalizeAdminModelOption(item, source))
    .filter((item) => item.available !== false));
  const hasStageCapabilities = normalizedModels.some((item) => Array.isArray(item.allowedStages));
  const models = hasStageCapabilities
    ? normalizedModels.filter((item) => (
        item.allowedStages.includes("final_ruling")
        || item.allowedStages.includes("experimental_final_ruling")
      ))
    : normalizedModels;
  const preparationModels = hasStageCapabilities
    ? normalizedModels.filter((item) => item.allowedStages.includes("evidence_preparation"))
    : normalizedModels.filter((item) => item.provider !== "openai");
  const inferredProviders = models.map((model) => ({ id: model.provider, label: adminProviderLabel(model.provider) }));
  const providers = uniqueAdminOptions([
    ...rawProviders.map(normalizeAdminBasicOption),
    ...inferredProviders,
  ]).filter((item) => item.id && models.some((model) => model.provider === item.id));
  const inferredPreparationProviders = preparationModels.map((model) => ({
    id: model.provider,
    label: adminProviderLabel(model.provider),
  }));
  const preparationProviders = uniqueAdminOptions([
    ...rawProviders.map(normalizeAdminBasicOption),
    ...inferredPreparationProviders,
  ]).filter((item) => item.id && preparationModels.some((model) => model.provider === item.id));

  return {
    providers,
    models,
    preparationProviders,
    preparationModels,
    historyOnly: source.historyOnly === true,
    efforts: uniqueAdminOptions(normalizeAdminOptionList(
      source.reasoningEfforts || source.efforts || source.reasoning_efforts,
    ).map(normalizeAdminBasicOption)),
    modes: uniqueAdminOptions(normalizeAdminOptionList(source.modes).map(normalizeAdminBasicOption)),
    promptVersions: uniqueAdminOptions(normalizeAdminOptionList(
      source.promptVersions || source.prompt_versions || source.prompts,
    ).map(normalizeAdminBasicOption)),
    finalCallBudget: source?.architecture?.finalCallBudget || null,
    features: source.features && typeof source.features === "object" ? source.features : {},
  };
}

function normalizeAdminOptionList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    return Object.entries(value).map(([id, item]) => {
      if (item && typeof item === "object" && !Array.isArray(item)) return { id, ...item };
      return { id, label: String(item || id) };
    });
  }
  return [];
}

function normalizeAdminBasicOption(item) {
  if (typeof item === "string") return { id: item, label: item };
  return {
    ...item,
    id: String(
      item?.id
      || item?.value
      || item?.providerId
      || item?.modelId
      || item?.name
      || item?.model
      || "",
    ),
    label: String(
      item?.label
      || item?.displayName
      || item?.providerId
      || item?.modelId
      || item?.id
      || item?.value
      || item?.name
      || "",
    ),
  };
}

function normalizeAdminModelOption(item, source) {
  const normalized = normalizeAdminBasicOption(item);
  const provider = String(item?.provider || item?.providerId || (
    normalized.id.startsWith("gpt-") ? "openai" : source.defaultProvider || ""
  ));
  return {
    ...normalized,
    provider,
    efforts: normalizeAdminOptionList(
      item?.supportedReasoningEfforts
      || item?.reasoningEfforts
      || item?.efforts
      || source.reasoningEfforts
      || source.efforts,
    ).map(normalizeAdminBasicOption),
    modes: normalizeAdminOptionList(
      item?.supportedReasoningModes || item?.modes || source.modes,
    ).map(normalizeAdminBasicOption),
    promptVersions: normalizeAdminOptionList(
      item?.promptVersions || item?.prompts || source.promptVersions || source.prompts,
    ).map(normalizeAdminBasicOption),
  };
}

function uniqueAdminOptions(options) {
  const seen = new Set();
  return options.filter((option) => {
    const id = String(option?.id || "");
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function renderAdminCapabilities(capabilities) {
  for (const selector of ['#adminQuestionInput', '#adminProgressTitle', '#adminComparisonTitle', '#adminEvaluationTitle']) {
    const section = document.querySelector(selector)?.closest('.admin-lab-section');
    if (section) section.hidden = capabilities.historyOnly;
  }
  if (capabilities.historyOnly) {
    for (const selector of ['#adminMetrics', '#adminEvidenceDetails', '#adminResultJson']) {
      const element = document.querySelector(selector);
      if (element) (element.closest('details') || element).hidden = true;
    }
    const title = document.querySelector('#adminResultTitle');
    if (title) title.textContent = '历史问题与评分';
    const subtitle = title?.parentElement?.querySelector('p');
    if (subtitle) subtitle.textContent = '选择历史问题查看摘要和保存评分，完整实验记录保存在本地。';
    applyAdminFeatureAvailability();
    return;
  }
  renderAdminFinalCallBudget(capabilities.finalCallBudget);
  populateAdminSelect(
    ui.adminPreparationProviderSelect,
    capabilities.preparationProviders,
    "没有可用资料服务",
  );
  const preferredPreparationProvider = capabilities.preparationProviders.some(
    (item) => item.id === "relay",
  ) ? "relay" : capabilities.preparationProviders[0]?.id;
  if (preferredPreparationProvider) {
    ui.adminPreparationProviderSelect.value = preferredPreparationProvider;
  }
  syncAdminPreparationModelControls();
  populateAdminSelect(ui.adminProviderSelect, capabilities.providers, "没有可用服务");
  const preferredProvider = capabilities.providers.some((item) => item.id === "openai") ? "openai" : capabilities.providers[0]?.id;
  if (preferredProvider) ui.adminProviderSelect.value = preferredProvider;
  syncAdminModelControls();
  adminComparisonOptions = buildAdminComparisonOptions(capabilities.models);
  renderAdminComparisonOptions();
  applyAdminFeatureAvailability();
}

function renderAdminFinalCallBudget(budget) {
  if (!ui.adminBudgetPools) return;
  clearElement(ui.adminBudgetPools);
  const pools = Array.isArray(budget?.pools) ? budget.pools : [];
  if (budget?.configured !== true || pools.length === 0) {
    const message = document.createElement("p");
    message.textContent = "最终模型预算账本未配置或暂不可读取。";
    ui.adminBudgetPools.appendChild(message);
    return;
  }
  for (const pool of pools.filter((item) => item?.configured === true)) {
    const card = document.createElement("article");
    card.className = "admin-budget-pool";
    const title = document.createElement("strong");
    title.textContent = String(pool.label || pool.pool || "模型预算池");
    const details = document.createElement("p");
    const settled = adminBudgetMoney(pool.settledCny);
    const held = adminBudgetMoney(pool.heldReservationCny);
    const accounted = adminBudgetMoney(pool.usedCny);
    const limit = adminBudgetMoney(pool.dailyBudgetCny);
    const remaining = adminBudgetMoney(pool.remainingCny);
    details.textContent = [
      `实际结算 ${settled}`,
      `保留预约 ${held}`,
      `账本占用 ${accounted} / ${limit}`,
      `剩余可用 ${remaining}`,
    ].join("；");
    card.append(title, details);
    const unattributed = Number(pool.unattributedCny);
    if (Number.isFinite(unattributed) && unattributed > 0) {
      const warning = document.createElement("small");
      warning.textContent = `另有历史未分类占用 ${adminBudgetMoney(unattributed)}，不能视为已结算费用。`;
      card.appendChild(warning);
    }
    ui.adminBudgetPools.appendChild(card);
  }
  if (ui.adminBudgetPools.childElementCount === 0) {
    const message = document.createElement("p");
    message.textContent = "没有已配置的最终模型预算池。";
    ui.adminBudgetPools.appendChild(message);
  }
}

function adminBudgetMoney(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `¥${number.toFixed(6)}` : "—";
}

function buildAdminComparisonOptions(models = []) {
  const supportedProviders = new Set(["deepseek", "glm", "kimi", "relay"]);
  const selectedModels = models.filter((model) => {
    if (!supportedProviders.has(String(model?.provider || ""))) return false;
    return model?.available !== false;
  });
  const options = [];
  for (const model of selectedModels) {
    const modes = (model.modes || []).map((item) => String(item?.id || item || ""));
    const efforts = (model.efforts || []).map((item) => String(item?.id || item || ""));
    if (modes.includes("standard") && efforts.includes("none")) {
      options.push({
        id: `${model.id}:standard:none`,
        label: `${model.label || model.id} · 不思考`,
        provider: model.provider,
        model: model.id,
        reasoningMode: "standard",
        reasoningEffort: "none",
      });
    }
    if (modes.includes("pro")) {
      const effort = preferredAdminComparisonEffort(model, efforts);
      if (effort) {
        options.push({
          id: `${model.id}:pro:${effort}`,
          label: `${model.label || model.id} · 思考`,
          provider: model.provider,
          model: model.id,
          reasoningMode: "pro",
          reasoningEffort: effort,
        });
      }
    }
  }
  return options;
}

function preferredAdminComparisonEffort(model, efforts) {
  const preferred = [
    model?.preferredComparisonReasoningEffort,
    model?.defaultReasoningMode === "pro" ? model?.defaultReasoningEffort : "",
    "high",
    "max",
    "medium",
    "low",
    "none",
  ];
  return preferred.find((effort) => effort && efforts.includes(effort)) || "";
}

function renderAdminComparisonOptions() {
  if (!ui.adminComparisonOptions) return;
  clearElement(ui.adminComparisonOptions);
  for (const option of adminComparisonOptions) {
    const label = document.createElement("label");
    label.className = "admin-comparison-option";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = option.id;
    input.checked = option.model === "deepseek-v4-flash";
    input.disabled = adminComparisonRunning;
    const text = document.createElement("div");
    appendText(text, "span", option.label);
    appendText(text, "small", `${adminProviderLabel(option.provider)} · ${option.reasoningMode} / ${option.reasoningEffort}`);
    label.append(input, text);
    ui.adminComparisonOptions.appendChild(label);
  }
  if (!adminComparisonOptions.length) {
    appendText(ui.adminComparisonOptions, "p", "当前环境没有可用于对比的 DeepSeek Flash、GLM、Kimi 或第三方中转模型。");
  }
  updateAdminComparisonAvailability();
}

function syncAdminPreparationModelControls() {
  if (!adminCapabilityState) return;
  const provider = String(ui.adminPreparationProviderSelect?.value || "");
  const models = adminCapabilityState.preparationModels.filter(
    (model) => !model.provider || model.provider === provider,
  );
  const previousModel = String(ui.adminPreparationModelSelect?.value || "");
  populateAdminSelect(ui.adminPreparationModelSelect, models, "没有可用资料模型");
  if (models.some((item) => item.id === previousModel)) {
    ui.adminPreparationModelSelect.value = previousModel;
  } else if (models[0]) {
    ui.adminPreparationModelSelect.value = models[0].id;
  }
  syncAdminPreparationModelSpecificControls();
}

function syncAdminPreparationModelSpecificControls() {
  if (!adminCapabilityState) return;
  const model = adminCapabilityState.preparationModels.find(
    (item) => item.id === ui.adminPreparationModelSelect?.value,
  );
  populateAdminSelect(ui.adminPreparationEffortSelect, model?.efforts || [], "无");
  populateAdminSelect(ui.adminPreparationModeSelect, model?.modes || [], "标准");
  selectPreferredAdminOption(ui.adminPreparationEffortSelect, [
    model?.defaultReasoningEffort,
    "none",
    "low",
  ].filter(Boolean));
  selectPreferredAdminOption(ui.adminPreparationModeSelect, [
    model?.defaultReasoningMode,
    "standard",
    "pro",
  ].filter(Boolean));
}

function adminFeatureEnabled(name) {
  if (!adminCapabilityState) return false;
  const aliases = {
    history: ["history", "list", "runHistory"],
    evaluation: ["evaluation", "evaluations", "evaluationCorpus"],
    export: ["export", "exports"],
    rating: ["rating", "ratings", "humanRating"],
    cancel: ["cancelRun", "cancel", "cancellation"],
    events: ["eventReplay", "events", "streaming", "sse"],
    create: ["createRun", "create"],
    execute: ["executeRun", "execute"],
    fork: ["forkRun", "fork", "sharedEvidenceSnapshotFork"],
  };
  const features = adminCapabilityState.features || {};
  for (const key of aliases[name] || [name]) {
    if (features[key] === false) return false;
    if (features[key] === true) return true;
    if (features[key] && typeof features[key] === "object" && "enabled" in features[key]) {
      return features[key].enabled === true;
    }
  }
  return true;
}

function applyAdminFeatureAvailability() {
  const controls = [
    [ui.adminHistoryRefreshButton, "history"],
    [ui.adminEvaluationRefreshButton, "evaluation"],
    [ui.adminEvaluationLoadButton, "evaluation"],
    [ui.adminExportJsonButton, "export"],
    [ui.adminExportCsvButton, "export"],
    [ui.adminRatingButton, "rating"],
    [ui.adminCompareButton, "fork"],
  ];
  for (const [control, feature] of controls) {
    if (!control) continue;
    const available = adminFeatureEnabled(feature);
    control.dataset.capabilityUnavailable = String(!available);
    control.title = available ? "" : "当前后端尚未提供这项能力";
    if (!available) control.disabled = true;
  }
  showAdminFeatureUnavailable("history");
  showAdminFeatureUnavailable("evaluation");
}

function showAdminFeatureUnavailable(feature) {
  if (adminFeatureEnabled(feature)) return;
  if (feature === "history" && ui.adminHistoryStatus) {
    ui.adminHistoryStatus.textContent = "当前后端尚未提供实验历史。";
  }
  if (feature === "evaluation" && ui.adminEvaluationStatus) {
    ui.adminEvaluationStatus.textContent = "当前后端尚未提供评估题集。";
  }
}

function syncAdminModelControls() {
  if (!adminCapabilityState) return;
  const provider = String(ui.adminProviderSelect?.value || "");
  const models = adminCapabilityState.models.filter((model) => !model.provider || model.provider === provider);
  const previousModel = String(ui.adminModelSelect?.value || "");
  populateAdminSelect(ui.adminModelSelect, models, "没有可用模型");
  if (models.some((item) => item.id === previousModel)) {
    ui.adminModelSelect.value = previousModel;
  } else {
    const preferred = models.find((item) => item.id === "gpt-5.6-terra") || models[0];
    if (preferred) ui.adminModelSelect.value = preferred.id;
  }
  syncAdminModelSpecificControls();
}

function syncAdminModelSpecificControls() {
  if (!adminCapabilityState) return;
  const model = adminCapabilityState.models.find((item) => item.id === ui.adminModelSelect?.value);
  const efforts = model?.efforts?.length ? model.efforts : adminCapabilityState.efforts;
  const modes = model?.modes?.length ? model.modes : adminCapabilityState.modes;
  const prompts = model?.promptVersions?.length ? model.promptVersions : adminCapabilityState.promptVersions;
  populateAdminSelect(ui.adminEffortSelect, efforts, "默认");
  populateAdminSelect(ui.adminModeSelect, modes, "标准");
  populateAdminSelect(ui.adminPromptVersionSelect, prompts, "后端默认");
  selectPreferredAdminOption(ui.adminModeSelect, [
    model?.defaultReasoningMode,
    "standard",
    "pro",
  ].filter(Boolean));
  syncAdminFinalReasoningCompatibility();
  selectPreferredAdminOption(ui.adminPromptVersionSelect, ["openai-ruling-v1"]);
}

function syncAdminFinalReasoningCompatibility() {
  if (!adminCapabilityState) return;
  const model = adminCapabilityState.models.find((item) => item.id === ui.adminModelSelect?.value);
  const mode = String(ui.adminModeSelect?.value || "");
  const preferredEfforts = mode === "standard" && model?.provider !== "openai"
    ? ["none"]
    : mode === "pro" && model?.provider === "deepseek"
      ? ["high", "max", "none"]
      : [model?.defaultReasoningEffort, "medium", "high", "max", "low", "none"].filter(Boolean);
  selectPreferredAdminOption(ui.adminEffortSelect, preferredEfforts);
}

function populateAdminSelect(select, options, emptyLabel) {
  if (!select) return;
  clearElement(select);
  if (!options.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = emptyLabel;
    select.appendChild(option);
    return;
  }
  for (const item of options) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.label || item.id;
    select.appendChild(option);
  }
}

function selectPreferredAdminOption(select, preferred) {
  if (!select) return;
  const values = [...select.options].map((option) => option.value);
  const selected = preferred.find((item) => values.includes(item));
  if (selected) select.value = selected;
}

function setAdminControlsEnabled(enabled) {
  for (const control of [
    ui.adminPreparationProviderSelect,
    ui.adminPreparationModelSelect,
    ui.adminPreparationEffortSelect,
    ui.adminPreparationModeSelect,
    ui.adminProviderSelect,
    ui.adminModelSelect,
    ui.adminEffortSelect,
    ui.adminModeSelect,
    ui.adminPromptVersionSelect,
  ]) {
    if (control) control.disabled = !enabled;
  }
  if (ui.adminStartButton) {
    ui.adminStartButton.disabled = !enabled
      || !adminSession.authenticated
      || !adminFeatureEnabled("create")
      || !adminFeatureEnabled("execute");
  }
  updateAdminComparisonAvailability();
}

async function startAdminExperiment() {
  if (
    !adminSession.authenticated
    || !adminCapabilityState
    || !adminFeatureEnabled("create")
    || !adminFeatureEnabled("execute")
  ) return;
  const question = String(ui.adminQuestionInput?.value || "").trim();
  if (!question) {
    setAdminRunStatus("请先输入完整的裁定问题。", "error");
    ui.adminQuestionInput?.focus();
    return;
  }

  stopFollowingAdminRun();
  resetAdminComparisonResults();
  adminCurrentRun = null;
  adminCurrentRunId = "";
  adminAfterSequence = 0;
  adminClientStartedAt = Date.now();
  resetAdminStageStates();
  renderAdminStageStates();
  renderAdminRun(null);
  startAdminElapsedTimer();
  setAdminRunningState(true);
  setAdminRunStatus("正在建立实验记录…");

  const configuration = {
    preparationProvider: String(ui.adminPreparationProviderSelect?.value || ""),
    preparationModel: String(ui.adminPreparationModelSelect?.value || ""),
    preparationReasoningEffort: String(ui.adminPreparationEffortSelect?.value || ""),
    preparationReasoningMode: String(ui.adminPreparationModeSelect?.value || ""),
    provider: String(ui.adminProviderSelect?.value || ""),
    model: String(ui.adminModelSelect?.value || ""),
    effort: String(ui.adminEffortSelect?.value || ""),
    reasoningEffort: String(ui.adminEffortSelect?.value || ""),
    mode: String(ui.adminModeSelect?.value || ""),
    reasoningMode: String(ui.adminModeSelect?.value || ""),
    promptVersion: String(ui.adminPromptVersionSelect?.value || ""),
    finalAttemptPolicy: "single",
  };

  try {
    const created = await requestAdminLab({
      method: "POST",
      action: "create",
      body: {
        question,
        ...configuration,
        configuration,
      },
    });
    adminCurrentRun = extractAdminRun(created);
    adminCurrentRunId = extractAdminRunId(created);
    if (!adminCurrentRunId) throw new Error("后端没有返回运行编号。");
    storeAdminRunId(adminCurrentRunId);
    renderAdminRun(adminCurrentRun);
    void followAdminRun(adminCurrentRunId);
    triggerAdminRunExecution(adminCurrentRunId);
  } catch (error) {
    setAdminRunStatus(adminErrorMessage(error, "实验启动失败。"), "error");
    if (!adminCurrentRunId) {
      stopAdminElapsedTimer();
      setAdminRunningState(false);
    }
  }
}

function canAdminCompareCurrentRun() {
  return Boolean(
    adminSession.authenticated
    && adminFeatureEnabled("fork")
    && adminFeatureEnabled("execute")
    && isAdminRunTerminal(adminCurrentRun)
    && adminCurrentRun?.preparationFinalizedAt
    && adminCurrentRun?.evidenceSnapshot
    && adminCurrentRun?.executionProfile?.finalRuling?.finalAttemptPolicy === "single"
  );
}

function selectedAdminComparisonOptions() {
  if (!ui.adminComparisonOptions) return [];
  const selectedIds = new Set(
    [...ui.adminComparisonOptions.querySelectorAll('input[type="checkbox"]:checked')]
      .map((input) => String(input.value || "")),
  );
  return adminComparisonOptions.filter((option) => selectedIds.has(option.id));
}

function updateAdminComparisonAvailability() {
  const canCompare = canAdminCompareCurrentRun();
  if (ui.adminCompareButton) {
    ui.adminCompareButton.disabled = adminComparisonRunning || !canCompare || !selectedAdminComparisonOptions().length;
    ui.adminCompareButton.textContent = adminComparisonRunning ? "对比进行中…" : "开始对比";
  }
  if (ui.adminComparisonOptions) {
    for (const input of ui.adminComparisonOptions.querySelectorAll('input[type="checkbox"]')) {
      input.disabled = adminComparisonRunning || !canCompare;
    }
  }
  if (!ui.adminComparisonStatus || adminComparisonRunning) return;
  if (!canCompare) {
    ui.adminComparisonStatus.textContent = "先完成或载入一条含冻结证据的实验。";
  } else {
    ui.adminComparisonStatus.textContent = "已就绪：每个选项只复用当前 Evidence Snapshot，不重新检索；最终模型只调用一次。";
  }
}

async function runAdminModelComparison() {
  if (adminComparisonRunning || !canAdminCompareCurrentRun()) return;
  const selections = selectedAdminComparisonOptions();
  if (!selections.length) {
    if (ui.adminComparisonStatus) ui.adminComparisonStatus.textContent = "请至少勾选一个模型配置。";
    return;
  }
  const sourceRunId = extractAdminRunId(adminCurrentRun);
  if (!sourceRunId) return;
  adminComparisonRunning = true;
  clearElement(ui.adminComparisonResults);
  updateAdminComparisonAvailability();
  let completed = 0;
  let failed = 0;
  for (const [index, option] of selections.entries()) {
    if (ui.adminComparisonStatus) {
      ui.adminComparisonStatus.textContent = `正在运行 ${index + 1}/${selections.length}：${option.label}（冻结证据复用）`;
    }
    renderAdminComparisonResult(option, null, null, "正在创建冻结证据 fork…");
    try {
      const forked = await requestAdminLab({
        method: "POST",
        action: "fork",
        body: {
          forkFromRunId: sourceRunId,
          idempotencyKey: createAdminComparisonIdempotencyKey(index),
          label: `model-compare:${option.label}`,
          provider: option.provider,
          model: option.model,
          reasoningEffort: option.reasoningEffort,
          reasoningMode: option.reasoningMode,
        },
      });
      const forkRun = extractAdminRun(forked);
      const forkRunId = extractAdminRunId(forked);
      if (!forkRunId) throw new Error("后端没有返回 fork 运行编号。");
      renderAdminComparisonResult(option, forkRun, null, "冻结证据已复用，正在生成裁定…");
      const executed = await requestAdminLab({
        method: "POST",
        action: "execute",
        body: { runId: forkRunId },
      });
      const completedRun = extractAdminRun(executed);
      renderAdminComparisonResult(option, completedRun);
      if (isAdminRunTerminal(completedRun) && String(completedRun?.status || "").toLowerCase() !== "failed") {
        completed += 1;
      } else {
        failed += 1;
      }
    } catch (error) {
      failed += 1;
      renderAdminComparisonResult(option, null, error);
    }
  }
  adminComparisonRunning = false;
  updateAdminComparisonAvailability();
  if (ui.adminComparisonStatus) {
    ui.adminComparisonStatus.textContent = `对比完成：${completed} 个成功，${failed} 个失败。所有运行共用源运行 ${sourceRunId} 的冻结证据。`;
  }
  void loadAdminHistory();
}

function createAdminComparisonIdempotencyKey(index) {
  const randomPart = globalThis.crypto?.randomUUID?.().replace(/-/gu, "")
    || Math.random().toString(36).slice(2).padEnd(16, "0");
  return `matrix-${Date.now().toString(36)}-${Number(index) || 0}-${randomPart}`.slice(0, 128);
}

function resetAdminComparisonResults() {
  if (ui.adminComparisonResults) clearElement(ui.adminComparisonResults);
  if (ui.adminComparisonStatus) ui.adminComparisonStatus.textContent = "先完成或载入一条含冻结证据的实验。";
  updateAdminComparisonAvailability();
}

function renderAdminComparisonResult(option, run, error = null, pendingText = "") {
  if (!ui.adminComparisonResults) return;
  const resultId = `admin-compare-${option.id.replace(/[^a-z0-9_-]+/giu, "-")}`;
  let card = ui.adminComparisonResults.querySelector(`[data-comparison-id="${resultId}"]`);
  if (!card) {
    card = document.createElement("article");
    card.className = "admin-comparison-result";
    card.dataset.comparisonId = resultId;
    ui.adminComparisonResults.appendChild(card);
  }
  clearElement(card);
  card.classList.toggle("is-error", Boolean(error) || String(run?.status || "").toLowerCase() === "failed");
  appendText(card, "h4", option.label);
  if (error) {
    appendText(card, "p", adminErrorMessage(error, "模型对比运行失败。"));
    return;
  }
  if (pendingText) {
    appendText(card, "p", pendingText);
    return;
  }
  const summary = summarizeAdminComparisonRun(run);
  appendText(card, "p", summary.answer || "未返回可显示的简短答案。");
  const metrics = appendText(card, "p", summary.metrics.join(" · "));
  metrics.className = "admin-comparison-metrics";
}

function summarizeAdminComparisonRun(run) {
  const result = run?.result || {};
  const finalConfiguration = run?.executionProfile?.finalRuling
    || run?.configuration?.finalRuling
    || run?.configuration
    || {};
  const providerId = String(finalConfiguration.provider || result?.provider?.providerId || "")
    .trim()
    .toLowerCase();
  const ruling = result.finalRuling || result.ruling || result.output || {};
  const verdictConclusions = Array.isArray(ruling.verdicts)
    ? ruling.verdicts.map((item) => String(item?.conclusion || "").trim()).filter(Boolean)
    : [];
  const rawAnswer = String(
    ruling.conciseAnswer
    || ruling.shortAnswer
    || ruling.answer
    || verdictConclusions.join("；")
    || run?.error?.message
    || "",
  ).trim();
  const answer = rawAnswer.length > 320 ? `${rawAnswer.slice(0, 317)}…` : rawAnswer;
  const latency = result.latency || result.metrics?.latency || {};
  const failureMetering = run?.error?.failureMetering
    || (run?.error?.metering
      ? { scope: "legacy_final_ruling_only", ...run.error.metering }
      : {});
  const aggregateUsage = result.metering?.totals?.usage
    || result.metrics?.usage
    || result.usage
    || {};
  const aggregateCost = result.metering?.totals?.cost
    || result.metrics?.cost
    || result.cost
    || {};
  const failureUsage = failureMetering.usage || {};
  const failureCost = failureMetering.cost || {};
  const hasAggregateUsage = Object.keys(aggregateUsage).length > 0;
  const hasAggregateCost = Object.keys(aggregateCost).length > 0;
  const usage = hasAggregateUsage ? aggregateUsage : failureUsage;
  const cost = hasAggregateCost ? aggregateCost : failureCost;
  const totalTokens = usage.totalTokens ?? usage.knownTotalTokens ?? usage.total_tokens;
  const costParts = [
    formatAdminCnyCost(cost.totalCostCny ?? cost.knownCostCny),
    formatAdminCost(cost.totalCostUsd ?? cost.knownCostUsd),
  ].filter(Boolean);
  const totalDuration = latency.totalWallClockMs ?? run?.stageTiming?.totalElapsedMs;
  const finalDuration = latency.finalRulingMs
    ?? run?.stageTiming?.stages?.find((stage) => stage?.id === "generate_ruling")?.durationMs;
  const streamMetrics = result?.provider?.streamMetrics
    || latency?.relayStream
    || run?.error?.streamMetrics
    || {};
  const requestedModel = String(
    finalConfiguration.requestedModel
    || run?.requestedModel
    || run?.model
    || "",
  ).trim();
  const submittedModel = String(
    finalConfiguration.submittedModel
    || run?.submittedModel
    || finalConfiguration.model
    || "",
  ).trim();
  const reportedModel = String(
    result?.provider?.reportedModel
    || run?.error?.reportedModel
    || "",
  ).trim();
  const errorCode = String(run?.error?.code || "");
  const relayIdentity = providerId === "relay"
    ? (!reportedModel
        ? (errorCode === "relay_returned_model_missing"
          ? "模型身份 响应缺少 reportedModel，结果已拒绝"
          : "模型身份 历史记录未保存 reportedModel，无法核验")
        : reportedModel.toLowerCase() === submittedModel.toLowerCase()
          ? "模型字段相符（真实身份未验证）"
          : `模型字段不一致 ${submittedModel || "未知"} → ${reportedModel}`)
    : "";
  const billingUncertain = new Set([
    "provider_submission_outcome_unknown",
    "relay_returned_model_missing",
    "relay_returned_model_mismatch",
  ]).has(errorCode) && !Object.keys(failureUsage).length
    ? "计费 可能已扣费；usage 未返回，以中转后台为准"
    : "";
  const meteringScope = !hasAggregateUsage && Object.keys(failureUsage).length
    ? "计量范围 仅最终裁定调用（非整条 pipeline）"
    : "";
  const pricingMultiplier = cost.pricingMultiplier
    ?? finalConfiguration.pricingMultiplier;
  return {
    answer,
    metrics: [
      `状态 ${adminRunStatusLabel(run?.status)}`,
      `总耗时 ${formatAdminDuration(totalDuration) || "未知"}`,
      `final ${formatAdminDuration(finalDuration) || "未知"}`,
      `${!hasAggregateUsage && Object.keys(failureUsage).length ? "final-only Token" : "Token"} ${Number.isFinite(Number(totalTokens)) ? Number(totalTokens).toLocaleString("zh-CN") : "未知"}`,
      `${!hasAggregateCost && Object.keys(failureCost).length ? "final-only 成本" : "成本"} ${providerId === "relay" && costParts.length ? "未验证估算 " : ""}${costParts.join(" / ") || "暂无可用定价"}`,
      providerId === "relay" && Number.isFinite(Number(pricingMultiplier))
        ? `定价倍率 ${Number(pricingMultiplier)}×`
        : "",
      typeof streamMetrics.requestToFirstContentMs === "number"
        && Number.isFinite(streamMetrics.requestToFirstContentMs)
        ? `SSE 首正文 ${formatAdminDuration(streamMetrics.requestToFirstContentMs)}`
        : "",
      typeof streamMetrics.requestToCompleteMs === "number"
        && Number.isFinite(streamMetrics.requestToCompleteMs)
        ? `SSE 完成 ${formatAdminDuration(streamMetrics.requestToCompleteMs)}`
        : "",
      requestedModel && providerId === "relay" ? `请求 ${requestedModel}` : "",
      relayIdentity,
      billingUncertain,
      meteringScope,
    ].filter(Boolean),
  };
}

function shouldTriggerAdminRunExecution(run, nowMs = Date.now()) {
  const status = String(run?.status || "").trim().toUpperCase();
  if (!["QUEUED", "RUNNING"].includes(status) || run?.result) return false;

  const execution = run?.execution;
  const submission = execution?.providerSubmission;
  if (submission && typeof submission === "object") {
    const state = String(submission.state || "NONE").trim().toUpperCase();
    if (state !== "NONE") return false;
    if (
      submission.requestId
      || submission.attemptId
      || submission.intentAt
      || submission.outcomeUnknownAt
    ) return false;
  }

  const lease = execution?.lease;
  if (lease === null || lease === undefined) return true;
  if (!lease || typeof lease !== "object") return false;
  const expiresAt = Date.parse(String(lease.expiresAt || ""));
  const now = Number(nowMs);
  return Number.isFinite(expiresAt) && Number.isFinite(now) && expiresAt <= now;
}

function isAdminRunQueued(run) {
  return String(run?.status || "").trim().toUpperCase() === "QUEUED";
}

function triggerAdminRunExecution(runId) {
  const id = normalizeStoredAdminRunId(runId);
  if (
    !id
    || adminExecuteAttemptedRunIds.has(id)
    || !shouldTriggerAdminRunExecution(adminCurrentRun)
  ) return;
  adminExecuteAttemptedRunIds.add(id);
  void requestAdminLab({
    method: "POST",
    action: "execute",
    body: { runId: id },
  }).then((executed) => {
    if (id !== adminCurrentRunId) return;
    mergeAdminRun(extractAdminRun(executed));
    renderAdminRun(adminCurrentRun);
    if (isAdminRunTerminal(adminCurrentRun)) finishAdminRunDisplay();
  }).catch(async (error) => {
    if (id !== adminCurrentRunId) return;
    await refreshAdminRun(id).catch(() => {});
    // A second page may have started the same queued run first. Once the
    // persisted state has advanced, the failed duplicate execute is harmless.
    if (isAdminRunQueued(adminCurrentRun)) {
      setAdminRunStatus(adminErrorMessage(error, "运行尚未启动，请刷新后重试。"), "error");
    }
  }).finally(() => {
    adminExecuteAttemptedRunIds.delete(id);
  });
}

async function cancelAdminExperiment() {
  if (!adminFeatureEnabled("cancel") || !adminCurrentRunId || isAdminRunTerminal(adminCurrentRun)) return;
  ui.adminCancelButton.disabled = true;
  setAdminRunStatus("正在请求取消；已经产生的记录会保留…");
  try {
    const cancelled = await requestAdminLab({
      method: "POST",
      action: "cancel",
      body: { runId: adminCurrentRunId },
    });
    mergeAdminRun(extractAdminRun(cancelled));
    renderAdminRun(adminCurrentRun);
    await refreshAdminRun(adminCurrentRunId);
  } catch (error) {
    setAdminRunStatus(adminErrorMessage(error, "取消失败，运行可能仍在继续。"), "error");
    ui.adminCancelButton.disabled = false;
  }
}

async function followAdminRun(runId) {
  const generation = ++adminFollowGeneration;
  while (
    generation === adminFollowGeneration
    && runId === adminCurrentRunId
    && !isAdminRunTerminal(adminCurrentRun)
  ) {
    if (!adminFeatureEnabled("events")) {
      await refreshAdminRun(runId).catch(() => {});
      if (!isAdminRunTerminal(adminCurrentRun)) await adminDelay(1200);
      continue;
    }
    try {
      await streamAdminEventsOnce(runId, generation);
    } catch (error) {
      if (generation !== adminFollowGeneration || error?.name === "AbortError") return;
      setAdminRunStatus("进度连接暂时中断，正在从上次事件继续…");
    }
    if (generation !== adminFollowGeneration || isAdminRunTerminal(adminCurrentRun)) break;
    await refreshAdminRun(runId).catch(() => {});
    if (isAdminRunTerminal(adminCurrentRun)) break;
    await adminDelay(1200);
  }
  if (generation === adminFollowGeneration && isAdminRunTerminal(adminCurrentRun)) {
    finishAdminRunDisplay();
  }
}

async function streamAdminEventsOnce(runId, generation) {
  const url = new URL(getAdminEndpointUrl("/api/admin-model-lab"));
  url.searchParams.set("action", "events");
  url.searchParams.set("runId", runId);
  url.searchParams.set("afterSequence", String(adminAfterSequence));
  const controller = new AbortController();
  adminStreamAbortController = controller;
  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    credentials: "include",
    headers: {
      accept: "text/event-stream",
      "last-event-id": String(adminAfterSequence),
    },
    signal: controller.signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) setAdminAuthenticated(false);
    throw createAdminRequestError(response.status, payload);
  }
  if (!response.body?.getReader) {
    const payload = await response.json().catch(() => ({}));
    for (const event of payload?.data?.events || payload?.events || []) applyAdminRunEvent(event);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (generation === adminFollowGeneration) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = buffer.split(/\r?\n\r?\n/u);
    buffer = blocks.pop() || "";
    for (const block of blocks) {
      const event = parseAdminSseBlock(block);
      if (event) applyAdminRunEvent(event);
    }
    if (done || isAdminRunTerminal(adminCurrentRun)) break;
  }
  if (buffer.trim()) {
    const event = parseAdminSseBlock(buffer);
    if (event) applyAdminRunEvent(event);
  }
}

function parseAdminSseBlock(block) {
  let id = "";
  let type = "message";
  const dataLines = [];
  for (const line of String(block || "").split(/\r?\n/u)) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("id:")) id = line.slice(3).trim();
    else if (line.startsWith("event:")) type = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;
  const rawData = dataLines.join("\n");
  let data;
  try {
    data = JSON.parse(rawData);
  } catch {
    data = { message: rawData };
  }
  return {
    ...data,
    type: data?.type || type,
    sequence: Number(data?.sequence || id || 0),
  };
}

function applyAdminRunEvent(event) {
  const sequence = Number(event?.sequence || event?.seq || 0);
  if (Number.isFinite(sequence) && sequence > adminAfterSequence) adminAfterSequence = sequence;
  const eventRun = extractAdminRun(event?.run || event?.data?.run || event?.payload?.run);
  if (eventRun) mergeAdminRun(eventRun);
  updateAdminStageFromEvent(event);

  const terminalStatus = String(
    event?.status
    || event?.data?.status
    || event?.payload?.status
    || (event?.terminal ? event?.type : ""),
  ).toLowerCase();
  if (ADMIN_TERMINAL_STATUSES.has(terminalStatus)) {
    mergeAdminRun({ status: terminalStatus });
  }
  renderAdminRun(adminCurrentRun);
  if (isAdminRunTerminal(adminCurrentRun)) finishAdminRunDisplay();
}

function updateAdminStageFromEvent(event) {
  const type = String(event?.type || event?.event || "").toLowerCase();
  const payload = event?.data || event?.payload || event;
  const stages = payload?.stageTiming?.stages || payload?.stages;
  if (Array.isArray(stages)) {
    for (const stage of stages) updateAdminStageState(stage);
    renderAdminStageStates();
  }
  const id = normalizeAdminStageId(
    payload?.stageId || payload?.stage || payload?.name || event?.stageId || event?.stage,
  );
  if (!id) return;
  const previous = adminStageStates.get(id) || {};
  let status = String(payload?.stageStatus || payload?.status || "").toLowerCase();
  if (!status) {
    if (/complete|finish|success/u.test(type)) status = "completed";
    else if (/fail|error/u.test(type)) status = "failed";
    else if (/cancel/u.test(type)) status = "cancelled";
    else status = "running";
  }
  adminStageStates.set(id, {
    ...previous,
    ...payload,
    id,
    status,
    durationMs: readAdminDuration(payload) ?? previous.durationMs,
  });
  renderAdminStageStates();
}

async function refreshAdminRun(runId) {
  const data = await requestAdminLab({
    method: "GET",
    action: "run",
    query: { runId },
  });
  mergeAdminRun(extractAdminRun(data));
  renderAdminRun(adminCurrentRun);
  if (isAdminRunTerminal(adminCurrentRun)) {
    finishAdminRunDisplay();
  } else {
    triggerAdminRunExecution(runId);
  }
}

function mergeAdminRun(run) {
  if (!run || typeof run !== "object") return;
  const previousRunId = extractAdminRunId(adminCurrentRun);
  const incomingRunId = extractAdminRunId(run);
  const previousRun = (
    previousRunId
    && incomingRunId
    && previousRunId !== incomingRunId
  ) ? null : adminCurrentRun;
  const mergedRun = {
    ...(previousRun || {}),
    ...run,
  };
  const mergedMetrics = {
      ...(previousRun?.metrics || {}),
      ...(run.metrics || {}),
  };
  const mergedUsage = {
      ...(previousRun?.usage || {}),
      ...(run.usage || {}),
  };
  if (Object.keys(mergedMetrics).length) mergedRun.metrics = mergedMetrics;
  else delete mergedRun.metrics;
  if (Object.keys(mergedUsage).length) mergedRun.usage = mergedUsage;
  else delete mergedRun.usage;
  adminCurrentRun = mergedRun;
  adminCurrentRunId = extractAdminRunId(adminCurrentRun) || adminCurrentRunId;
  storeAdminRunId(adminCurrentRunId);
  updateAdminStagesFromRun(adminCurrentRun);
}

function extractAdminRun(data) {
  if (!data || typeof data !== "object") return null;
  return data.run || data.record || data.item || data;
}

function extractAdminRunId(data) {
  const run = extractAdminRun(data);
  return String(run?.runId || run?.id || data?.runId || "");
}

function updateAdminStagesFromRun(run) {
  const stages = run?.stageTiming?.stages
    || run?.stages
    || run?.stageTimings
    || run?.timings?.stages
    || run?.metrics?.stages;
  if (Array.isArray(stages)) {
    for (const stage of stages) updateAdminStageState(stage);
  } else if (stages && typeof stages === "object") {
    for (const [id, stage] of Object.entries(stages)) {
      updateAdminStageState({ id, ...(stage && typeof stage === "object" ? stage : {}) });
    }
  }
}

function updateAdminStageState(stage) {
  const id = normalizeAdminStageId(stage?.id || stage?.stageId || stage?.stage || stage?.name);
  if (!id) return;
  const previous = adminStageStates.get(id) || {};
  adminStageStates.set(id, {
    ...previous,
    ...stage,
    id,
    status: String(stage?.status || previous.status || "pending").toLowerCase(),
    durationMs: readAdminDuration(stage) ?? previous.durationMs,
  });
}

function normalizeAdminStageId(value) {
  const normalized = String(value || "").trim().toLowerCase().replace(/[.\s-]+/gu, "_");
  const aliases = {
    understand_question: "understand",
    understanding: "understand",
    extract_names: "extract_card_names",
    card_names: "extract_card_names",
    retrieve_cards: "retrieve_card_texts",
    card_texts: "retrieve_card_texts",
    retrieve_evidence: "retrieve_rulings_evidence",
    rulings: "retrieve_rulings_evidence",
    generate: "generate_ruling",
    final_ruling: "generate_ruling",
  };
  const id = aliases[normalized] || normalized;
  return ADMIN_STAGES.some((stage) => stage.id === id) ? id : "";
}

function resetAdminStageStates() {
  adminStageStates.clear();
  for (const stage of ADMIN_STAGES) adminStageStates.set(stage.id, { ...stage, status: "pending" });
}

function renderAdminStageStates() {
  if (!ui.adminStageList) return;
  for (const item of ui.adminStageList.querySelectorAll("[data-admin-stage]")) {
    const id = item.dataset.adminStage;
    const state = adminStageStates.get(id) || { status: "pending" };
    const status = normalizeAdminStageStatus(state.status);
    item.className = `is-${status}`;
    const small = item.querySelector("small");
    if (small) small.textContent = adminStageStatusText(state);
  }
}

function normalizeAdminStageStatus(status) {
  const value = String(status || "").toLowerCase();
  if (/complete|success|succeed|done/u.test(value)) return "completed";
  if (/running|active|start|progress/u.test(value)) return "running";
  if (/fail|error/u.test(value)) return "failed";
  if (/cancel/u.test(value)) return "cancelled";
  return "pending";
}

function adminStageStatusText(state) {
  const status = normalizeAdminStageStatus(state?.status);
  const duration = readAdminDuration(state);
  const parts = [{
    pending: "等待开始",
    running: "处理中",
    completed: "已完成",
    failed: "失败",
    cancelled: "已取消",
  }[status]];
  if (Number.isFinite(duration)) {
    const serverLabel = String(state?.speedLabel || state?.speed_label || "").toUpperCase();
    parts.push(
      formatAdminDuration(duration),
      ["FAST", "NORMAL", "SLOW"].includes(serverLabel) ? serverLabel : adminDurationCategory(duration),
    );
  }
  return parts.filter(Boolean).join(" · ");
}

function readAdminDuration(value) {
  const candidates = [
    value?.durationMs,
    value?.elapsedMs,
    value?.wallClockMs,
    value?.timing?.durationMs,
  ];
  for (const candidate of candidates) {
    const number = Number(candidate);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  const startedAt = Date.parse(String(value?.startedAt || ""));
  const completedAt = Date.parse(String(value?.completedAt || value?.finishedAt || value?.endedAt || ""));
  return Number.isFinite(startedAt) && Number.isFinite(completedAt)
    ? Math.max(0, completedAt - startedAt)
    : null;
}

function adminDurationCategory(durationMs) {
  if (!Number.isFinite(Number(durationMs))) return "";
  if (Number(durationMs) <= 10_000) return "FAST";
  if (Number(durationMs) <= 30_000) return "NORMAL";
  return "SLOW";
}

function renderAdminRun(run) {
  if (run?.historyOnly) {
    clearElement(ui.adminResultSummary);
    appendText(ui.adminResultSummary, 'p', run.question || run.questionSummary || '未记录问题');
    if (ui.adminRatingSelect) ui.adminRatingSelect.value = run.humanRating?.rating || 'needs_review';
    if (ui.adminRatingNotes) ui.adminRatingNotes.value = run.humanRating?.note || '';
    setAdminRunningState(false);
    if (ui.adminRatingButton) ui.adminRatingButton.disabled = !adminFeatureEnabled('rating');
    if (ui.adminExportJsonButton) ui.adminExportJsonButton.disabled = !adminFeatureEnabled('export');
    if (ui.adminExportCsvButton) ui.adminExportCsvButton.disabled = !adminFeatureEnabled('export');
    setAdminRunStatus('已载入历史问题，可查看或修改评分。', 'good');
    return;
  }
  updateAdminStagesFromRun(run);
  renderAdminStageStates();
  const runId = extractAdminRunId(run) || adminCurrentRunId;
  const status = String(run?.status || "").toLowerCase();
  if (ui.adminRunIdentity) {
    ui.adminRunIdentity.textContent = runId
      ? `运行 ${runId} · ${adminRunStatusLabel(status)}`
      : "尚未开始运行。";
  }
  if (runId) setAdminRunStatus(adminRunStatusMessage(status));
  renderAdminStructuredResult(run);
  renderAdminMetrics(run);
  renderAdminEvidence(run);
  if (ui.adminResultJson) ui.adminResultJson.textContent = run ? safeAdminJson(run) : "";
  const terminal = isAdminRunTerminal(run);
  if (ui.adminExportJsonButton) ui.adminExportJsonButton.disabled = !runId || !adminFeatureEnabled("export");
  if (ui.adminExportCsvButton) ui.adminExportCsvButton.disabled = !runId || !adminFeatureEnabled("export");
  if (ui.adminRatingButton) ui.adminRatingButton.disabled = !runId || !terminal || !adminFeatureEnabled("rating");
  setAdminRunningState(Boolean(runId) && !terminal);
  updateAdminComparisonAvailability();
}

function renderAdminStructuredResult(run) {
  if (!ui.adminResultSummary) return;
  clearElement(ui.adminResultSummary);
  const result = run?.result?.finalRuling
    || run?.result?.ruling
    || run?.result?.output
    || run?.result
    || run?.output
    || run?.response;
  if (!result || typeof result !== "object") {
    const errorCode = String(run?.error?.code || "");
    if (errorCode === "provider_submission_outcome_unknown") {
      appendText(ui.adminResultSummary, "strong", "供应商提交结果未知，可能已经产生费用。系统已禁止自动重试，避免重复扣费。");
      appendText(ui.adminResultSummary, "p", "供应商没有返回可核算的 usage 或响应模型；实际调用次数、模型归因和费用请以中转后台记录为准。");
    } else if (errorCode === "relay_returned_model_missing") {
      appendText(ui.adminResultSummary, "strong", "中转响应缺少 reportedModel，本次答案已拒绝，不计入任何模型的实验结果。");
      appendText(ui.adminResultSummary, "p", `请求模型：${run?.error?.requestedModel || "未知"}；提交模型：${run?.error?.submittedModel || "未知"}；供应商自报返回模型：缺失。调用可能已经产生费用，实际归因和金额以中转后台为准。`);
    } else if (errorCode === "relay_returned_model_mismatch") {
      appendText(ui.adminResultSummary, "strong", "中转返回的模型字段与请求不一致，本次答案已拒绝，不计入该模型的实验结果。");
      appendText(ui.adminResultSummary, "p", `请求模型：${run?.error?.requestedModel || "未知"}；提交模型：${run?.error?.submittedModel || "未知"}；供应商自报返回模型：${run?.error?.reportedModel || "缺失"}。即使字段相符，也不能证明真实上游模型身份；本次调用仍可能已经产生费用。`);
    } else {
      appendText(ui.adminResultSummary, "p", run ? "最终裁定尚未生成。" : "运行完成后会在这里显示结构化裁定。");
    }
    return;
  }

  if (run?.result?.experimental === true) {
    const providerId = String(
      run?.executionProfile?.finalRuling?.provider
      || run?.result?.provider?.providerId
      || "",
    ).toLowerCase();
    const notice = appendText(
      ui.adminResultSummary,
      "p",
      providerId === "relay"
        ? "实验结果：由第三方中转生成；返回模型字段与真实上游身份均未经验证，不代表官方裁定，也不会进入普通用户回答。"
        : "实验结果：由实验模型在隔离管理实验中生成，不代表官方裁定，也不会进入普通用户回答。",
    );
    notice.className = "admin-experimental-notice";
  }

  const conciseAnswer = String(result.conciseAnswer || "").trim();
  const verdicts = firstAdminArray(result.verdicts);
  const claims = firstAdminArray(result.claims);
  const timeline = firstAdminArray(result.timeline);
  const unresolved = firstAdminArray(result.unresolved);
  const isCurrentRulingSchema = Boolean(
    conciseAnswer
    || verdicts.length
    || claims.length
    || timeline.length
    || unresolved.length,
  );

  if (isCurrentRulingSchema) {
    if (conciseAnswer) appendText(ui.adminResultSummary, "h4", conciseAnswer);

    if (verdicts.length) {
      appendText(ui.adminResultSummary, "strong", "逐题结论");
      const verdictList = document.createElement("ul");
      for (const verdict of verdicts) {
        const item = document.createElement("li");
        const questionId = String(verdict?.questionId || "").trim();
        const value = adminRulingVerdictLabel(verdict?.value);
        appendText(item, "strong", [questionId, value].filter(Boolean).join(" · ") || "结论");
        const conclusion = String(verdict?.conclusion || "").trim();
        if (conclusion && conclusion !== conciseAnswer) appendText(item, "p", conclusion);
        appendAdminStringList(item, verdict?.conditions, "适用条件");
        verdictList.appendChild(item);
      }
      ui.adminResultSummary.appendChild(verdictList);
    }

    if (claims.length) {
      appendText(ui.adminResultSummary, "strong", "判断依据");
      const claimList = document.createElement("ul");
      for (const claim of claims) {
        const proposition = String(claim?.proposition || "").trim();
        if (!proposition) continue;
        const item = document.createElement("li");
        const status = adminRulingVerdictLabel(claim?.status);
        const scope = String(claim?.questionId || "").trim();
        appendText(item, "span", [
          proposition,
          scope ? `题目 ${scope}` : "",
          status,
          claim?.decisive === true ? "关键判断" : "",
        ].filter(Boolean).join(" · "));
        claimList.appendChild(item);
      }
      if (claimList.childNodes.length) ui.adminResultSummary.appendChild(claimList);
    }

    if (timeline.length) {
      appendText(ui.adminResultSummary, "strong", "处理顺序");
      const timelineList = document.createElement("ol");
      const orderedTimeline = [...timeline].sort(
        (left, right) => Number(left?.order || 0) - Number(right?.order || 0),
      );
      for (const step of orderedTimeline) {
        const action = String(step?.action || "").trim();
        const stepResult = String(step?.result || "").trim();
        if (!action && !stepResult) continue;
        appendText(timelineList, "li", [action, stepResult].filter(Boolean).join(" → "));
      }
      if (timelineList.childNodes.length) ui.adminResultSummary.appendChild(timelineList);
    }

    if (unresolved.length) {
      appendText(ui.adminResultSummary, "strong", "仍需确认");
      const unresolvedList = document.createElement("ul");
      for (const item of unresolved) {
        const explanation = String(item?.explanation || "").trim();
        if (!explanation) continue;
        const questionId = String(item?.questionId || "").trim();
        const code = String(item?.code || "").trim();
        appendText(unresolvedList, "li", [
          explanation,
          questionId ? `题目 ${questionId}` : "",
          code,
          item?.decisive === true ? "会影响最终结论" : "",
        ].filter(Boolean).join(" · "));
      }
      if (unresolvedList.childNodes.length) ui.adminResultSummary.appendChild(unresolvedList);
    }

    appendAdminStringList(
      ui.adminResultSummary,
      result?.confidence?.reasons,
      result?.confidence?.level
        ? `置信度：${String(result.confidence.level)}`
        : "置信度说明",
    );
  }

  if (isCurrentRulingSchema && ui.adminResultSummary.childNodes.length) return;

  // Compatibility fallback for older or externally supplied result shapes.
  const verdict = firstAdminValue(
    result.verdict,
    result.conclusion,
    result.shortAnswer,
    result.short_answer,
    result.answer,
    result.finalAnswer,
  );
  if (verdict) appendText(ui.adminResultSummary, "h4", String(verdict));

  const explanation = firstAdminValue(result.explanation, result.summary, result.ruling);
  if (typeof explanation === "string" && explanation !== verdict) {
    appendText(ui.adminResultSummary, "p", explanation);
  }

  const reasons = firstAdminArray(result.reasons, result.reasoning, result.steps);
  if (reasons.length) {
    appendText(ui.adminResultSummary, "strong", "理由");
    const list = document.createElement("ol");
    for (const reason of reasons) appendText(list, "li", adminDisplayValue(reason));
    ui.adminResultSummary.appendChild(list);
  }

  const risks = firstAdminArray(result.uncertainties, result.risks, result.warnings);
  if (risks.length) {
    appendText(ui.adminResultSummary, "strong", "风险与未确定项");
    const list = document.createElement("ul");
    for (const risk of risks) appendText(list, "li", adminDisplayValue(risk));
    ui.adminResultSummary.appendChild(list);
  }

  if (!ui.adminResultSummary.childNodes.length) {
    appendText(ui.adminResultSummary, "p", "已收到结构化结果，请展开下方查看完整内容。");
  }
}

function appendAdminStringList(parent, values, label) {
  const items = Array.isArray(values)
    ? values.map((value) => String(value || "").trim()).filter(Boolean)
    : [];
  if (!items.length) return;
  appendText(parent, "strong", label);
  const list = document.createElement("ul");
  for (const item of items) appendText(list, "li", item);
  parent.appendChild(list);
}

function adminRulingVerdictLabel(value) {
  const normalized = String(value || "").trim().toUpperCase();
  return {
    TRUE: "可以／成立",
    FALSE: "不可以／不成立",
    CONDITIONAL: "视条件而定",
    UNKNOWN: "尚不能确定",
  }[normalized] || normalized;
}

function renderAdminMetrics(run) {
  if (!ui.adminMetrics) return;
  clearElement(ui.adminMetrics);
  const firstNonEmptyObject = (...values) => values.find((value) => (
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).length > 0
  )) || {};
  const metrics = firstNonEmptyObject(run?.metrics, run?.result?.metrics);
  const meteringTotals = run?.result?.metering?.totals || {};
  const failureMetering = run?.error?.failureMetering
    || (run?.error?.metering
      ? { scope: "legacy_final_ruling_only", ...run.error.metering }
      : {});
  const usage = firstNonEmptyObject(
    run?.usage,
    metrics?.usage,
    meteringTotals?.usage,
    run?.result?.usage,
  );
  const aggregateCost = firstNonEmptyObject(
    metrics?.cost,
    meteringTotals?.cost,
  );
  const finalStageCost = run?.result?.cost || {};
  const failureUsage = failureMetering.usage || {};
  const failureCost = failureMetering.cost || {};
  const latency = run?.result?.latency || metrics?.latency || {};
  const streamMetrics = firstNonEmptyObject(
    run?.result?.provider?.streamMetrics,
    latency?.relayStream,
    run?.error?.streamMetrics,
  );
  const formatStreamDuration = (value) => (
    typeof value === "number" && Number.isFinite(value) ? formatAdminDuration(value) : ""
  );
  const usdCostIncomplete = (
    aggregateCost.completeInUsd === false
    && aggregateCost.totalCostUsd == null
    && aggregateCost.knownCostUsd != null
  );
  const cnyCostIncomplete = (
    aggregateCost.completeInCny === false
    && aggregateCost.totalCostCny == null
    && aggregateCost.knownCostCny != null
  );
  const formatMissingCostStages = (values) => {
    if (!Array.isArray(values) || !values.length) return "";
    const labels = {
      evidencePreparation: "证据准备模型",
      finalRuling: "最终裁定模型",
    };
    return values
      .map((value) => labels[String(value || "")] || String(value || ""))
      .filter(Boolean)
      .join("、");
  };
  const configuration = run?.configuration
    || run?.executionProfile
    || run?.config
    || run?.options
    || {};
  const finalConfiguration = configuration.finalRuling || configuration;
  const providerId = String(run?.provider || finalConfiguration.provider || "").trim().toLowerCase();
  const requestedModel = finalConfiguration.requestedModel
    || run?.requestedModel
    || run?.model;
  const submittedModel = finalConfiguration.submittedModel
    || run?.submittedModel
    || finalConfiguration.model;
  const reportedModel = run?.result?.provider?.reportedModel
    || run?.error?.reportedModel;
  const errorCode = String(run?.error?.code || "");
  const relayIdentityStatus = providerId === "relay"
    ? (!reportedModel
        ? (errorCode === "relay_returned_model_missing"
          ? "响应缺少 reportedModel；结果已拒绝"
          : "历史记录未保存 reportedModel，无法核验")
        : String(reportedModel).trim().toLowerCase() === String(submittedModel || "").trim().toLowerCase()
          ? "返回字段相符；真实上游身份仍未验证"
          : "返回字段不一致；结果已拒绝")
    : "";
  const relayTerminalIdentityError = new Set([
    "relay_returned_model_missing",
    "relay_returned_model_mismatch",
  ]).has(errorCode);
  const failureUsageMissing = !failureUsage || Object.keys(failureUsage).length === 0;
  const billingOutcome = errorCode === "provider_submission_outcome_unknown"
    ? (failureUsageMissing
      ? "可能已扣费；供应商未返回 usage，应用无法核算，且不会自动重试"
      : "供应商已返回最终裁定 usage；已按 final-only 计量，但流未完整结束且不会自动重试")
    : relayTerminalIdentityError && failureUsageMissing
      ? "模型身份响应无效，但调用可能已扣费；usage 未返回，以中转后台为准"
    : "";
  const pricingMultiplier = aggregateCost.pricingMultiplier
    ?? finalStageCost.pricingMultiplier
    ?? failureCost.pricingMultiplier
    ?? finalConfiguration.pricingMultiplier;
  const failureMeteringScope = Object.keys(failureUsage).length || Object.keys(failureCost).length
    ? (failureMetering.scope === "final_ruling_only"
      ? "仅最终裁定调用（非整条 pipeline）"
      : "历史失败计量；仅按最终裁定调用显示（非整条 pipeline）")
    : "";
  const usdCostLabel = providerId === "relay"
    ? (usdCostIncomplete ? "美元估算（未验证费率，仅已知部分）" : "美元估算（未验证费率）")
    : (usdCostIncomplete ? "估算成本（仅已知部分）" : "估算成本");
  const cnyCostLabel = providerId === "relay"
    ? (cnyCostIncomplete ? "人民币估算（未验证费率，仅已知部分）" : "人民币估算（未验证费率）")
    : (cnyCostIncomplete ? "人民币估算（仅已知部分）" : "人民币估算");
  const fields = [
    ["状态", adminRunStatusLabel(run?.status)],
    ["服务提供方", providerId],
    ["请求模型", requestedModel],
    ["提交给中转的模型", providerId === "relay" ? submittedModel : ""],
    ["供应商自报返回模型", reportedModel],
    ["模型身份核验", relayIdentityStatus],
    ["中转后台模型归因", providerId === "relay" ? "本记录不保存后台归因；需与中转后台逐次记录单独核对" : ""],
    ["计费状态", billingOutcome],
    ["Relay 定价倍率", providerId === "relay" && Number.isFinite(Number(pricingMultiplier))
      ? `${Number(pricingMultiplier)}×`
      : ""],
    ["推理强度", finalConfiguration.reasoningEffort || finalConfiguration.effort || run?.reasoningEffort],
    ["运行模式", finalConfiguration.reasoningMode || finalConfiguration.mode || run?.reasoningMode || run?.mode],
    ["提示词版本", configuration.prompt?.version || configuration.promptVersion || run?.promptVersion],
    ["输入 Token", usage.inputTokens ?? usage.input_tokens ?? metrics.inputTokens],
    ["缓存输入 Token", usage.cachedInputTokens ?? usage.cached_input_tokens ?? metrics.cachedInputTokens],
    ["输出 Token", usage.outputTokens ?? usage.output_tokens ?? metrics.outputTokens],
    ["推理 Token", usage.reasoningTokens ?? usage.reasoning_tokens ?? metrics.reasoningTokens],
    ["总 Token", usage.totalTokens ?? usage.total_tokens ?? metrics.totalTokens],
    ["失败计量范围", failureMeteringScope],
    ["最终裁定失败输入 Token", failureUsage.inputTokens ?? failureUsage.input_tokens],
    ["最终裁定失败缓存输入 Token", failureUsage.cachedInputTokens ?? failureUsage.cached_input_tokens],
    ["最终裁定失败输出 Token", failureUsage.outputTokens ?? failureUsage.output_tokens],
    ["最终裁定失败推理 Token", failureUsage.reasoningTokens ?? failureUsage.reasoning_tokens],
    ["最终裁定失败总 Token", failureUsage.totalTokens ?? failureUsage.total_tokens],
    [usdCostLabel, formatAdminCost(
      metrics.estimatedCostUsd
      ?? metrics.costUsd
      ?? aggregateCost.totalCostUsd
      ?? aggregateCost.knownCostUsd
      ?? (typeof finalStageCost === "number" ? finalStageCost : undefined)
      ?? finalStageCost.estimatedUsd
      ?? finalStageCost.usd
      ?? run?.estimatedCostUsd,
    )],
    ["美元成本缺失阶段", usdCostIncomplete
      ? formatMissingCostStages(aggregateCost.missingUsdStages)
      : ""],
    [cnyCostLabel, formatAdminCnyCost(
      metrics.estimatedCostCny
      ?? metrics.costCny
      ?? aggregateCost.totalCostCny
      ?? aggregateCost.knownCostCny
      ?? (typeof finalStageCost === "object" ? finalStageCost.totalCostCny : undefined)
      ?? finalStageCost.estimatedCny
      ?? finalStageCost.cny
      ?? run?.estimatedCostCny,
    )],
    ["人民币成本缺失阶段", cnyCostIncomplete
      ? formatMissingCostStages(aggregateCost.missingCnyStages)
      : ""],
    [providerId === "relay" ? "最终裁定失败美元估算（未验证费率）" : "最终裁定失败美元估算", formatAdminCost(
      failureCost.totalCostUsd
      ?? failureCost.knownCostUsd,
    )],
    [providerId === "relay" ? "最终裁定失败人民币估算（未验证费率）" : "最终裁定失败人民币估算", formatAdminCnyCost(
      failureCost.totalCostCny
      ?? failureCost.knownCostCny,
    )],
    ["服务端总耗时", formatAdminMetricDuration(
      latency.totalWallClockMs
      ?? metrics.wallClockMs
      ?? metrics.totalDurationMs
      ?? (typeof latency === "number" ? latency : undefined)
      ?? latency.wallClockMs
      ?? latency.totalMs
      ?? run?.wallClockMs
      ?? run?.durationMs
      ?? run?.stageTiming?.totalElapsedMs,
      metrics.speedLabel || latency.speedLabel,
    )],
    ["SSE 响应头", formatStreamDuration(streamMetrics.requestToResponseHeadersMs)],
    ["SSE 首字节", formatStreamDuration(streamMetrics.requestToFirstByteMs)],
    ["SSE 首个有效事件", formatStreamDuration(streamMetrics.requestToFirstEventMs)],
    ["SSE 首个可见正文", formatStreamDuration(streamMetrics.requestToFirstContentMs)],
    ["SSE 完成", formatStreamDuration(streamMetrics.requestToCompleteMs)],
    ["SSE 网络块 / 事件", Number.isSafeInteger(streamMetrics.networkChunkCount)
      && Number.isSafeInteger(streamMetrics.sseEventCount)
      ? `${streamMetrics.networkChunkCount} / ${streamMetrics.sseEventCount}`
      : ""],
    ["SSE 响应 / 正文字节", Number.isSafeInteger(streamMetrics.responseBytes)
      && Number.isSafeInteger(streamMetrics.visibleContentBytes)
      ? `${streamMetrics.responseBytes.toLocaleString("zh-CN")} / ${streamMetrics.visibleContentBytes.toLocaleString("zh-CN")}`
      : ""],
    ["SSE finish reason", streamMetrics.finishReason],
  ];
  for (const [label, value] of fields) {
    if (value === undefined || value === null || value === "") continue;
    const term = document.createElement("div");
    appendText(term, "dt", label);
    appendText(term, "dd", String(value));
    ui.adminMetrics.appendChild(term);
  }
}

function renderAdminEvidence(run) {
  const evidence = run?.evidenceSnapshot
    || run?.evidence_snapshot
    || run?.snapshot
    || run?.result?.evidenceSnapshot
    || run?.result?.evidence_snapshot;
  if (ui.adminEvidenceJson) ui.adminEvidenceJson.textContent = evidence ? safeAdminJson(evidence) : "";
  if (!ui.adminEvidenceSummary) return;
  clearElement(ui.adminEvidenceSummary);
  if (!evidence) {
    appendText(ui.adminEvidenceSummary, "p", "尚未取得冻结证据快照。");
    return;
  }
  const cards = evidence.cards || evidence.cardTexts || evidence.card_texts;
  const rulings = evidence.rulings || evidence.faqs || evidence.evidence;
  const queries = evidence.queries || evidence.retrievalQueries || evidence.retrieval_queries;
  const summary = [
    Array.isArray(cards) ? `${cards.length} 张卡片` : "",
    Array.isArray(rulings) ? `${rulings.length} 条裁定/证据` : "",
    Array.isArray(queries) ? `${queries.length} 个检索词` : "",
  ].filter(Boolean);
  appendText(ui.adminEvidenceSummary, "p", summary.length ? summary.join(" · ") : "证据快照已冻结。");
}

function finishAdminRunDisplay() {
  stopAdminElapsedTimer();
  setAdminRunningState(false);
  renderAdminRun(adminCurrentRun);
  void loadAdminHistory();
}

function setAdminRunningState(isRunning) {
  if (ui.adminStartButton) {
    ui.adminStartButton.disabled = isRunning
      || !adminSession.authenticated
      || !adminCapabilityState?.models?.length
      || !adminFeatureEnabled("create")
      || !adminFeatureEnabled("execute");
    ui.adminStartButton.textContent = isRunning ? "运行中…" : "开始实验";
  }
  if (ui.adminCancelButton) {
    ui.adminCancelButton.disabled = !isRunning || !adminCurrentRunId || !adminFeatureEnabled("cancel");
  }
}

function startAdminElapsedTimer() {
  stopAdminElapsedTimer();
  updateAdminElapsedText();
  adminElapsedTimer = window.setInterval(updateAdminElapsedText, 250);
}

function stopAdminElapsedTimer() {
  if (adminElapsedTimer) window.clearInterval(adminElapsedTimer);
  adminElapsedTimer = 0;
  updateAdminElapsedText();
}

function updateAdminElapsedText() {
  if (!ui.adminElapsedText) return;
  const serverDuration = readAdminDuration(adminCurrentRun?.metrics || adminCurrentRun);
  if (isAdminRunTerminal(adminCurrentRun) && Number.isFinite(serverDuration)) {
    ui.adminElapsedText.textContent = `${formatAdminDuration(serverDuration)} · ${adminDurationCategory(serverDuration)}（服务端）`;
    return;
  }
  if (adminClientStartedAt && !isAdminRunTerminal(adminCurrentRun)) {
    ui.adminElapsedText.textContent = `${formatAdminDuration(Date.now() - adminClientStartedAt)}（浏览器计时）`;
    return;
  }
  ui.adminElapsedText.textContent = "—";
}

function stopFollowingAdminRun() {
  adminFollowGeneration += 1;
  adminStreamAbortController?.abort();
  adminStreamAbortController = null;
  stopAdminElapsedTimer();
}

async function loadAdminHistory() {
  if (!adminFeatureEnabled("history") || !adminSession.authenticated || !ui.adminHistoryList) {
    showAdminFeatureUnavailable("history");
    return;
  }
  ui.adminHistoryRefreshButton.disabled = true;
  ui.adminHistoryStatus.textContent = "正在读取最近的实验…";
  try {
    const data = await requestAdminLab({
      method: "GET",
      action: "list",
      query: { limit: 100 },
    });
    const records = firstAdminArray(data?.runs, data?.items, data?.entries, Array.isArray(data) ? data : null);
    renderAdminHistory(records);
  } catch (error) {
    ui.adminHistoryStatus.textContent = adminErrorMessage(error, "暂时无法读取实验历史。");
  } finally {
    ui.adminHistoryRefreshButton.disabled = false;
  }
}

function renderAdminHistory(records) {
  clearElement(ui.adminHistoryList);
  ui.adminHistoryStatus.textContent = records.length ? `最近 ${records.length} 次实验。` : "暂时没有实验记录。";
  for (const record of records) {
    const runId = extractAdminRunId(record);
    if (!runId) continue;
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const question = String(record?.question || record?.input?.question || "未命名问题");
    appendText(button, "strong", question);
    appendText(button, "small", [
      formatAdminDate(record?.createdAt || record?.startedAt),
      adminRunStatusLabel(record?.status),
      String(record?.model || record?.configuration?.model || ""),
    ].filter(Boolean).join(" · "));
    button.addEventListener("click", () => loadAdminRunFromHistory(runId));
    item.appendChild(button);
    ui.adminHistoryList.appendChild(item);
  }
}

async function loadAdminRunFromHistory(runId) {
  stopFollowingAdminRun();
  resetAdminComparisonResults();
  adminCurrentRunId = normalizeStoredAdminRunId(runId);
  if (!adminCurrentRunId) return false;
  storeAdminRunId(adminCurrentRunId);
  adminAfterSequence = 0;
  resetAdminStageStates();
  setAdminRunStatus("正在读取实验记录…");
  try {
    await refreshAdminRun(adminCurrentRunId);
    if (!adminCapabilityState?.historyOnly && !isAdminRunTerminal(adminCurrentRun)) {
      adminClientStartedAt = Date.now();
      startAdminElapsedTimer();
      void followAdminRun(adminCurrentRunId);
      triggerAdminRunExecution(adminCurrentRunId);
    }
    return true;
  } catch (error) {
    if (error?.code === "admin_run_not_found") clearStoredAdminRunId();
    setAdminRunStatus(adminErrorMessage(error, "无法读取这次实验。"), "error");
    return false;
  }
}

async function restoreStoredAdminRun() {
  if (adminCapabilityState?.historyOnly) return;
  const runId = readStoredAdminRunId();
  if (!runId || !adminSession.authenticated) return;
  setAdminRunStatus("正在恢复刷新前的实验…");
  await loadAdminRunFromHistory(runId);
}

function storeAdminRunId(runId) {
  const id = normalizeStoredAdminRunId(runId);
  if (!id) return;
  try {
    sessionStorage.setItem(adminCurrentRunStorageKey, id);
  } catch {
    // Run recovery remains available from persistent experiment history.
  }
}

function readStoredAdminRunId() {
  try {
    return normalizeStoredAdminRunId(sessionStorage.getItem(adminCurrentRunStorageKey));
  } catch {
    return "";
  }
}

function clearStoredAdminRunId() {
  try {
    sessionStorage.removeItem(adminCurrentRunStorageKey);
  } catch {
    // Session storage is an optional convenience, never an authentication layer.
  }
}

function normalizeStoredAdminRunId(value) {
  const text = String(value || "").trim();
  return text && text.length <= 200 && !/[\u0000-\u001f{}\s]/u.test(text) ? text : "";
}

async function loadAdminQuestionHistory({ older = false } = {}) {
  if (!adminSession.authenticated || !ui.adminQuestionHistoryList) return;
  let offset = older ? adminQuestionHistoryNextOffset : 0;
  if (offset === null) return;
  const historySessionToken = adminSession.csrfToken;
  const setLoading = (loading) => {
    ui.adminQuestionHistoryRefreshButton.disabled = loading;
    if (ui.adminQuestionHistoryOlderButton) {
      ui.adminQuestionHistoryOlderButton.hidden = loading || adminQuestionHistoryNextOffset === null;
    }
  };
  setLoading(true);
  ui.adminQuestionHistoryStatus.textContent = older ? "正在读取更早的提问…" : "正在读取后台最近保存的提问…";
  try {
    // One load shows 1000 records.
    for (let loaded = 0; offset !== null && loaded < 1000;) {
      const payload = await requestAdminQuestionHistory(offset);
      if (!adminSession.authenticated || adminSession.csrfToken !== historySessionToken) return;
      const entries = firstAdminArray(
        payload?.entries,
        payload?.records,
        payload?.items,
        Array.isArray(payload) ? payload : null,
      );
      if (offset === 0) {
        clearElement(ui.adminQuestionHistoryList);
        adminQuestionHistoryShownIds.clear();
      }
      // A question asked while the pages are being read moves the older ones down, so a page can repeat a record.
      renderAdminQuestionHistory(entries.filter((entry) => !adminQuestionHistoryShownIds.has(entry?.id)));
      for (const entry of entries) if (entry?.id) adminQuestionHistoryShownIds.add(entry.id);
      loaded += entries.length;
      offset = Number(payload?.nextOffset) > offset ? Number(payload.nextOffset) : null;
      adminQuestionHistoryNextOffset = offset;
      showAdminQuestionHistoryStatus(payload);
    }
  } catch (error) {
    if (!adminSession.authenticated || adminSession.csrfToken !== historySessionToken) return;
    ui.adminQuestionHistoryStatus.textContent = adminErrorMessage(
      error,
      "暂时无法读取后台历史提问。",
    );
  } finally {
    if (adminSession.authenticated && adminSession.csrfToken === historySessionToken) setLoading(false);
  }
}

function showAdminQuestionHistoryStatus(payload) {
  const shown = ui.adminQuestionHistoryList.children.length;
  const total = Math.max(shown, Number(payload?.total) || 0);
  const limit = Number(payload?.maxEntries) > 0 ? `（最多保留 ${payload.maxEntries} 条）` : "";
  ui.adminQuestionHistoryStatus.textContent = shown
    ? `后台共保存 ${total} 条提问${limit}，下面是最近 ${shown} 条。旧记录未保存的字段显示“未记录”。`
    : "后台暂时没有已保存的提问。";
}

async function requestAdminQuestionHistory(offset = 0) {
  const url = new URL(getAdminEndpointUrl("/api/admin-queries"));
  // A page of 200 stays well under Vercel's 4.5 MB per response.
  url.searchParams.set("limit", "200");
  url.searchParams.set("offset", String(offset));
  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    credentials: "include",
    headers: { accept: "application/json" },
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    stopFollowingAdminRun();
    setAdminAuthenticated(false);
    setAdminLoginStatus(adminErrorMessage(createAdminRequestError(response.status, payload), "请重新登录。"), "error");
  }
  if (!response.ok || payload.ok === false) throw createAdminRequestError(response.status, payload);
  return payload.data ?? payload;
}

function renderAdminQuestionHistory(entries) {
  for (const entry of entries) {
    const item = document.createElement("li");
    const card = document.createElement("details");
    card.className = "admin-history-card";
    const heading = document.createElement("summary");
    heading.className = "admin-history-card-head";
    appendText(heading, "strong", adminHistoryPreview(entry?.question));
    appendText(heading, "small", [
      `来源：${adminHistoryChannelLabel(entry?.requestChannel)}`,
      adminHistoryStatusLabel(entry?.status),
      formatAdminDate(entry?.createdAt) || "未记录",
    ].join(" · "));
    card.appendChild(heading);

    const details = document.createElement("dl");
    details.className = "admin-history-details";
    appendAdminHistoryField(details, "提问来源", adminHistoryChannelLabel(entry?.requestChannel));
    appendAdminHistoryField(details, "问题全文", adminHistoryText(entry?.question));
    appendAdminHistoryField(details, "结果 / 答案全文", adminHistoryAnswerText(entry));
    if (entry?.engineRepro?.rendered) appendAdminHistoryField(details, "ygopro 引擎复现完整回放", adminHistoryText(entry.engineRepro.rendered));
    appendAdminHistoryField(details, "调用者 IP", adminHistoryText(entry?.ip));
    appendAdminHistoryField(details, "IP 来源", adminHistoryIpSourceLabel(entry?.ipSource));
    appendAdminHistoryField(details, "时间", formatAdminDate(entry?.createdAt) || "未记录");
    appendAdminHistoryField(details, "完成时间", formatAdminDate(entry?.completedAt) || "未记录");
    appendAdminHistoryField(details, "状态", adminHistoryStatusLabel(entry?.status));
    appendAdminHistoryField(details, "请求 ID", adminHistoryText(entry?.requestId));
    appendAdminHistoryField(details, "记录 ID", adminHistoryText(entry?.id));
    appendAdminHistoryField(details, "最终模型", adminHistoryText(entry?.model));
    appendAdminHistoryField(details, "所选档位", adminHistoryText(entry?.profileId));
    appendAdminHistoryField(details, "推理档位", adminHistoryText(entry?.reasoningEffort));
    appendAdminHistoryField(details, "耗时", adminHistoryDuration(entry?.latencyMs));
    if (entry?.mode !== undefined) appendAdminHistoryField(details, "处理模式", adminHistoryText(entry?.mode));
    if (entry?.errorCode !== undefined) appendAdminHistoryField(details, "错误码", adminHistoryText(entry?.errorCode));
    card.appendChild(details);
    item.appendChild(card);
    ui.adminQuestionHistoryList.appendChild(item);
  }
}

function adminHistoryText(value, fallback = "未记录") {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") return value.trim() || fallback;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function adminHistoryPreview(value) {
  const text = adminHistoryText(value).replace(/\s+/gu, " ");
  const characters = [...text];
  return characters.length > 120 ? `${characters.slice(0, 120).join("")}…` : text;
}

function adminHistoryAnswerText(entry) {
  return adminHistoryText(entry?.answer);
}

function adminHistoryChannelLabel(value) {
  if (value === "web") return "网页端";
  if (value === "external_api") return "Bot/API";
  if (value === undefined || value === null || value === "") return "未记录";
  return "未知来源";
}

function adminHistoryStatusLabel(value) {
  const status = adminHistoryText(value);
  const labels = {
    preparing: "准备中",
    prepared: "已准备",
    completed: "已完成",
    blocked: "已拦截",
    failed: "失败",
  };
  return labels[status] ? `${labels[status]}（${status}）` : status;
}

function adminHistoryIpSourceLabel(value) {
  const source = adminHistoryText(value, "").toLowerCase();
  const labels = {
    vercel: "Vercel 连接",
    socket: "服务器连接",
    unavailable: "不可用",
  };
  return labels[source] || (source ? adminHistoryText(value) : "未记录");
}

function adminHistoryDuration(value) {
  if (value === null || value === undefined || value === "") return "未记录";
  const duration = Number(value);
  if (!Number.isFinite(duration)) return "未记录";
  const seconds = (duration / 1000).toFixed(3);
  return `${seconds} 秒（${duration.toLocaleString("zh-CN", { maximumFractionDigits: 3 })} ms）`;
}

function appendAdminHistoryField(parent, label, value) {
  const row = document.createElement("div");
  const term = document.createElement("dt");
  term.textContent = label;
  const detail = document.createElement("dd");
  detail.textContent = adminHistoryText(value);
  row.append(term, detail);
  parent.appendChild(row);
}

async function loadAdminEvaluationCases() {
  if (!adminFeatureEnabled("evaluation") || !adminSession.authenticated || !ui.adminEvaluationSelect) {
    showAdminFeatureUnavailable("evaluation");
    return;
  }
  ui.adminEvaluationRefreshButton.disabled = true;
  ui.adminEvaluationStatus.textContent = "正在读取评估题集…";
  try {
    const data = await requestAdminLab({
      method: "GET",
      action: "evaluation",
    });
    adminEvaluationCases = firstAdminArray(data?.cases, data?.items, data?.entries, Array.isArray(data) ? data : null);
    renderAdminEvaluationCases();
  } catch (error) {
    adminEvaluationCases = [];
    renderAdminEvaluationCases();
    ui.adminEvaluationStatus.textContent = adminErrorMessage(error, "暂时无法读取评估题集。");
  } finally {
    ui.adminEvaluationRefreshButton.disabled = false;
  }
}

function renderAdminEvaluationCases() {
  clearElement(ui.adminEvaluationSelect);
  for (let index = 0; index < adminEvaluationCases.length; index += 1) {
    const item = adminEvaluationCases[index];
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = String(item?.title || item?.name || item?.id || `评估题 ${index + 1}`);
    ui.adminEvaluationSelect.appendChild(option);
  }
  ui.adminEvaluationLoadButton.disabled = !adminEvaluationCases.length;
  ui.adminEvaluationStatus.textContent = adminEvaluationCases.length
    ? `已读取 ${adminEvaluationCases.length} 道固定评估题。`
    : "当前没有可用评估题。";
}

function loadSelectedAdminEvaluation() {
  const index = Number(ui.adminEvaluationSelect?.value || 0);
  const item = adminEvaluationCases[index];
  const question = String(item?.question || item?.input?.question || item?.prompt || "");
  if (!item || !question) {
    ui.adminEvaluationStatus.textContent = "这条评估记录没有问题文本。";
    return;
  }
  ui.adminQuestionInput.value = question;
  ui.adminQuestionInput.focus();
  ui.adminEvaluationStatus.textContent = "已载入问题，可调整配置后开始实验。";
}

async function submitAdminRating(event) {
  event.preventDefault();
  if (!adminFeatureEnabled("rating") || !adminCurrentRunId || (!adminCurrentRun?.historyOnly && !isAdminRunTerminal(adminCurrentRun))) return;
  ui.adminRatingButton.disabled = true;
  ui.adminRatingStatus.textContent = "正在保存评分…";
  try {
    await requestAdminLab({
      method: "POST",
      action: "rating",
      body: {
        runId: adminCurrentRunId,
        rating: String(ui.adminRatingSelect?.value || ""),
        notes: String(ui.adminRatingNotes?.value || "").trim(),
      },
    });
    ui.adminRatingStatus.textContent = "评分已保存。";
    await loadAdminHistory();
  } catch (error) {
    ui.adminRatingStatus.textContent = adminErrorMessage(error, "评分保存失败。");
  } finally {
    ui.adminRatingButton.disabled = false;
  }
}

async function exportAdminRun(format) {
  if (!adminFeatureEnabled("export") || !adminCurrentRunId) return;
  const button = format === "csv" ? ui.adminExportCsvButton : ui.adminExportJsonButton;
  button.disabled = true;
  setAdminRunStatus(`正在准备 ${format.toUpperCase()} 文件…`);
  try {
    const data = await requestAdminLab({
      method: "GET",
      action: "export",
      query: { runId: adminCurrentRunId, format },
    });
    const serverContent = typeof data?.content === "string" ? data.content : null;
    const fileName = String(
      data?.fileName || `ocg-model-lab-${adminCurrentRunId}.${format}`,
    );
    const content = serverContent
      ?? (format === "csv" ? adminObjectToCsv(data) : safeAdminJson(data));
    const contentType = String(
      data?.contentType
        || (format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8"),
    );
    downloadAdminFile(fileName, content, contentType);
    setAdminRunStatus("导出文件已生成。", "good");
  } catch (error) {
    setAdminRunStatus(adminErrorMessage(error, "导出失败。"), "error");
  } finally {
    button.disabled = false;
  }
}

function getAdminCapturedActualPrompt(result) {
  if (result?.answer?.status !== 'evidence_captured') return null;
  const actualPrompt = result.answer.capture?.promptBundle?.prompt;
  return typeof actualPrompt === 'string' && actualPrompt.length > 0 ? actualPrompt : null;
}

async function handleAdminEvidenceCapture(event) {
  event.preventDefault();
  if (!adminSession.authenticated) return;
  const field = id => document.getElementById(id);
  const button = field('adminCaptureButton');
  const status = field('adminCaptureStatus');
  const resultField = field('adminCaptureResult');
  const diagnosticField = field('adminCaptureDiagnosticResult');
  button.disabled = true;
  resultField.value = '';
  diagnosticField.value = '';
  field('adminCaptureDetails').hidden = true;
  field('adminCaptureDiagnosticDetails').hidden = true;
  field('adminCaptureDownload').hidden = true;
  status.textContent = '正在生成线上证据，完成后会停在最终回答之前…';
  try {
    const result = await requestAdminLab({method:'POST',action:'capture-public-evidence',body:{
      question:field('adminCaptureQuestion').value,
      rulingModelProfile:ui.rulingModelSelect.value,
      budget:{runId:field('adminCaptureRunId').value,
        actualLimitCny:Number(field('adminCaptureCny').value),
        theoreticalLimitUsd:Number(field('adminCaptureUsd').value)},
    }});
    diagnosticField.value = JSON.stringify(result, null, 2);
    field('adminCaptureDiagnosticDetails').hidden = false;
    const actualPrompt = getAdminCapturedActualPrompt(result);
    if (actualPrompt) {
      resultField.value = actualPrompt;
      field('adminCaptureDetails').hidden = false;
      field('adminCaptureDownload').hidden = false;
      status.textContent = '最终作答输入已生成；最终回答未调用。可直接复制或下载，完整诊断记录已另行保留。';
    } else if (result.answer?.status === 'evidence_captured') {
      status.textContent = '捕获返回成功状态，但缺少最终作答输入。请查看完整诊断记录，不要将诊断 JSON 当作最终输入。';
    } else if (result.status === 'failed') {
      status.textContent = `生成未完成：${result.error?.code || '未知错误'}。已保留本次费用与失败记录。`;
    } else {
      status.textContent = '本题未生成最终模型输入。完整诊断记录已保留。';
    }
  } catch (error) {
    status.textContent = `检查未完成：${error.message}。不要在费用状态不明时重复提交。`;
  } finally {
    button.disabled = false;
  }
}

async function requestAdminLab({
  method = "GET",
  action,
  query = {},
  body = {},
}) {
  const url = new URL(getAdminEndpointUrl("/api/admin-model-lab"));
  if (method === "GET") {
    url.searchParams.set("action", action);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
  }
  const headers = { accept: "application/json" };
  if (method !== "GET") {
    headers["content-type"] = "application/json";
    headers["x-csrf-token"] = adminSession.csrfToken;
  }
  const response = await fetch(url, {
    method,
    cache: "no-store",
    credentials: "include",
    headers,
    ...(method === "GET" ? {} : { body: JSON.stringify({ action, ...body }) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    stopFollowingAdminRun();
    setAdminAuthenticated(false);
    setAdminLoginStatus(adminErrorMessage(createAdminRequestError(response.status, payload), "请重新登录。"), "error");
  }
  if (!response.ok || payload.ok === false) throw createAdminRequestError(response.status, payload);
  return payload.data ?? payload;
}

function getAdminEndpointUrl(pathname) {
  const path = String(pathname || "");
  if (appConfig.answerApiUrl) {
    try {
      const url = new URL(appConfig.answerApiUrl, window.location.href);
      url.pathname = path;
      url.search = "";
      url.hash = "";
      return url.toString();
    } catch {
      // Fall through to the current origin.
    }
  }
  return new URL(path, window.location.origin).toString();
}

function createAdminRequestError(status, payload) {
  const error = new Error(String(payload?.message || payload?.error || `管理接口返回 ${status}`));
  error.status = status;
  error.code = String(payload?.error || "");
  return error;
}

function adminErrorMessage(error, fallback) {
  const messages = {
    admin_login_invalid: "管理员密码不正确。",
    admin_login_rate_limited: "登录尝试过多，请稍后再试。",
    admin_session_required: "未收到登录凭据，请重新登录。",
    admin_session_invalid: "登录已失效，请重新登录。",
    admin_session_expired: "登录已过期，请重新登录。",
    admin_csrf_invalid: "安全令牌已失效，请重新登录。",
    capability_unavailable: "后端尚未提供这项实验能力。",
    query_audit_storage_unavailable: "后台历史提问存储尚未配置。",
  };
  return messages[error?.code] || String(error?.message || fallback || "请求失败。");
}

function setAdminRunStatus(message, tone = "") {
  if (!ui.adminRunStatus) return;
  ui.adminRunStatus.textContent = String(message || "");
  ui.adminRunStatus.classList.toggle("is-error", tone === "error");
  ui.adminRunStatus.classList.toggle("is-good", tone === "good");
}

function adminRunStatusMessage(status) {
  const normalized = String(status || "").toLowerCase();
  if (isAdminRunTerminal({ status: normalized })) return `运行${adminRunStatusLabel(normalized)}。`;
  if (normalized) return `运行${adminRunStatusLabel(normalized)}；关闭页面后后端仍可继续。`;
  return "实验记录已建立。";
}

function adminRunStatusLabel(status) {
  const labels = {
    queued: "排队中",
    pending: "等待中",
    created: "已建立",
    running: "进行中",
    in_progress: "进行中",
    completing: "收尾中",
    completed: "已完成",
    succeeded: "已完成",
    failed: "失败",
    cancelled: "已取消",
    canceled: "已取消",
  };
  const key = String(status || "").toLowerCase();
  return labels[key] || (key ? key : "未知");
}

function isAdminRunTerminal(run) {
  return ADMIN_TERMINAL_STATUSES.has(String(run?.status || "").toLowerCase());
}

function formatAdminDuration(durationMs) {
  const milliseconds = Number(durationMs);
  if (!Number.isFinite(milliseconds)) return "";
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  return `${(milliseconds / 1000).toFixed(milliseconds < 10_000 ? 1 : 0)} 秒`;
}

function formatAdminMetricDuration(durationMs, serverLabel = "") {
  const number = Number(durationMs);
  const normalizedLabel = String(serverLabel || "").toUpperCase();
  const label = ["FAST", "NORMAL", "SLOW"].includes(normalizedLabel)
    ? normalizedLabel
    : adminDurationCategory(number);
  return Number.isFinite(number)
    ? `${formatAdminDuration(number)} · ${label}`
    : "";
}

function formatAdminCost(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `$${number.toFixed(6)}` : "";
}

function formatAdminCnyCost(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `¥${formatCny(number)}` : "";
}

function formatAdminDate(value) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "short",
    timeStyle: "medium",
  }).format(date);
}

function safeAdminJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value || "");
  }
}

function adminDisplayValue(value) {
  if (typeof value === "string") return value;
  return String(value?.text || value?.reason || value?.message || safeAdminJson(value));
}

function firstAdminValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function firstAdminArray(...values) {
  return values.find(Array.isArray) || [];
}

function adminProviderLabel(value) {
  const labels = {
    openai: "OpenAI",
    deepseek: "DeepSeek",
    glm: "智谱 GLM",
    kimi: "Kimi",
    relay: "第三方中转（模型身份未验证）",
  };
  return labels[String(value || "").toLowerCase()] || String(value || "");
}

function adminObjectToCsv(value) {
  const rows = [["字段", "值"]];
  flattenAdminCsv(value, "", rows);
  return "\ufeff" + rows.map((row) => row.map(adminCsvCell).join(",")).join("\r\n");
}

function flattenAdminCsv(value, path, rows) {
  if (value === null || value === undefined || typeof value !== "object") {
    rows.push([path || "value", value ?? ""]);
    return;
  }
  if (Array.isArray(value)) {
    if (!value.length) rows.push([path, "[]"]);
    value.forEach((item, index) => flattenAdminCsv(item, `${path}[${index}]`, rows));
    return;
  }
  const entries = Object.entries(value);
  if (!entries.length) rows.push([path, "{}"]);
  for (const [key, item] of entries) {
    flattenAdminCsv(item, path ? `${path}.${key}` : key, rows);
  }
}

function adminCsvCell(value) {
  return `"${String(value ?? "").replace(/"/gu, "\"\"")}"`;
}

function downloadAdminFile(fileName, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function adminDelay(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function getCardApiUrl() {
  if (!appConfig.answerApiUrl) return "";
  try {
    const url = new URL(appConfig.answerApiUrl);
    url.pathname = url.pathname.replace(/\/api\/answer\/?$/, "/api/card");
    url.search = "";
    return url.toString();
  } catch {
    return appConfig.answerApiUrl.replace(/\/api\/answer\/?$/, "/api/card");
  }
}

function getBudgetApiUrl() {
  if (!appConfig.answerApiUrl) return "";
  try {
    const url = new URL(appConfig.answerApiUrl);
    url.pathname = url.pathname.replace(/\/api\/answer\/?$/, "/api/budget");
    url.search = "";
    return url.toString();
  } catch {
    return appConfig.answerApiUrl.replace(/\/api\/answer\/?$/, "/api/budget");
  }
}

function renderCardDetail(card, detail, status) {
  const name = detail?.name || cardDisplayName(card);
  const aliases = detail?.names?.filter((item) => item && item !== name).slice(0, 3) || [card.jaName, card.enName].filter(Boolean);
  const effect = cleanDisplayText(detail?.effectText || card.effectText || tr("暂未读取到效果文本。"));
  const sourceUrl = detail?.sourceUrl || card.sourceUrl || "";
  const suppliedTextLabel = card.source === "user_provided_text" ? "用户提供文本"
    : card.source === "mycard_prerelease" ? "萌卡先行卡" : "";
  const sourceLabel = suppliedTextLabel
    || detail?.sourceLabel || card.sourceLabel || (card.source === "baige" ? "百鸽" : "本地数据库");

  ui.cardName.textContent = name;
  ui.cardMeta.textContent = [detail?.meta || card.cardType, aliases.length ? aliases.join(" / ") : ""].filter(Boolean).join(" · ");
  ui.cardEffect.textContent = effect;
  ui.cardSourceLink.textContent = tr(sourceLabel);
  if (sourceUrl) {
    ui.cardSourceLink.href = sourceUrl;
    ui.cardSourceLink.hidden = false;
    ui.cardSourceLink.removeAttribute("aria-disabled");
  } else {
    ui.cardSourceLink.removeAttribute("href");
    ui.cardSourceLink.hidden = !suppliedTextLabel;
    ui.cardSourceLink.setAttribute("aria-disabled", "true");
  }
  ui.cardStatus.textContent = card.source === "user_provided_text"
    ? "用户提供文本"
    : card.source === "mycard_prerelease" ? tr("先行卡")
      : status === "loading" ? "读取资料中" : `${visibleCards.length} 张`;

  const imageCandidates = detail?.imageCandidates?.length ? detail.imageCandidates : buildLocalImageCandidates(card);
  setCardImage(imageCandidates, name);
}

function setCardImage(candidates, altText) {
  const uniqueCandidates = [...new Set((candidates || []).filter(Boolean))];
  ui.cardImage.alt = altText ? `${altText} 卡图` : "卡图";
  ui.cardImagePlaceholder.hidden = false;

  if (!uniqueCandidates.length) {
    ui.cardImage.removeAttribute("src");
    ui.cardImage.hidden = true;
    return;
  }

  let index = 0;
  ui.cardImage.hidden = true;
  ui.cardImage.onload = () => {
    ui.cardImage.hidden = false;
    ui.cardImagePlaceholder.hidden = true;
  };
  ui.cardImage.onerror = () => {
    index += 1;
    if (index >= uniqueCandidates.length) {
      ui.cardImage.hidden = true;
      ui.cardImagePlaceholder.hidden = false;
      return;
    }
    ui.cardImage.hidden = true;
    ui.cardImagePlaceholder.hidden = false;
    ui.cardImage.src = uniqueCandidates[index];
  };
  ui.cardImage.src = uniqueCandidates[index];
}

function buildLocalImageCandidates(card) {
  const providedImages = [card.imageUrl, ...(card.imageCandidates || [])].filter(Boolean);
  const id = String(card.passcode || "").replace(/\D+/g, "");
  if (!id) return providedImages;
  const normalizedId = id.length <= 8 ? id.padStart(8, "0") : id;
  const compactId = normalizedId.replace(/^0+/, "") || normalizedId;
  return [
    ...providedImages,
    getCardImageApiUrl(normalizedId),
    `https://cdn.233.momobako.com/ygopro/pics/${compactId}.jpg!half`,
    `https://cdn.233.momobako.com/ygopro/pics/${compactId}.jpg`,
    `https://cdn.233.momobako.com/ygoimg/ygopro/${compactId}.jpg`,
    `https://cdn.233.momobako.com/ygoimg/ygopro/${compactId}.webp!half`,
    `https://images.ygoprodeck.com/images/cards/${compactId}.jpg`,
    `https://images.ygoprodeck.com/images/cards_cropped/${compactId}.jpg`,
    `https://images.ygoprodeck.com/images/cards_small/${compactId}.jpg`,
    `https://cdn.233.momobako.com/ygopro/pics/${normalizedId}.jpg`,
    `https://cdn.233.momobako.com/ygopro/pics/${normalizedId}.jpg!half`,
    `https://cdn.233.momobako.com/ygopro/pics/${normalizedId}.jpg!thumb`,
    `https://cdn.233.momobako.com/ygoimg/ygopro/${normalizedId}.jpg`,
    `https://cdn.233.momobako.com/ygoimg/ygopro/${normalizedId}.webp!half`,
  ];
}

function getCardImageApiUrl(id) {
  if (!appConfig.answerApiUrl || !id) return "";
  try {
    const url = new URL(appConfig.answerApiUrl);
    url.pathname = url.pathname.replace(/\/api\/answer\/?$/, "/api/card-image");
    url.search = "";
    url.searchParams.set("id", id);
    return url.toString();
  } catch {
    return "";
  }
}

function cleanDisplayText(value) {
  return decodeHtmlEntities(
    String(value || "")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      .replace(/<\/\s*(p|div|li|tr|section|article)\s*>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function decodeHtmlEntities(value) {
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
    const lower = String(entity).toLowerCase();
    if (lower[0] === "#") {
      const isHex = lower[1] === "x";
      const codePoint = Number.parseInt(lower.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : match;
  });
}

function cardDisplayName(card) {
  return card.cnName || card.name || card.jaName || card.enName || "未命名卡片";
}

function modelStatusFromAnswer(answer) {
  if (!debugUiEnabled) return "分析完成";
  if (answer?.modelUsed) {
    const provider = modelProviderLabel(answer.modelProvider);
    return answer.modelName ? `${provider} · ${answer.modelName}` : provider;
  }
  if (answer?.warnings?.some((item) => /模型回答失败|模型.*不可用/.test(item))) return "资料检索";
  return "资料检索";
}

function modelProviderLabel(provider) {
  const value = String(provider || "").toLowerCase();
  if (value === "deepseek") return "DeepSeek";
  if (value === "glm") return "智谱 GLM";
  if (value === "gemini") return "Gemini";
  if (value === "openai") return "OpenAI";
  if (value === "relay") return "ChatGPT";
  if (value === "bai") return "GPT";
  if (value === "ollama") return "Ollama";
  if (value === "mock") return "RAG Mock";
  if (value === "auto") return "自动";
  return "模型";
}

function basisFromBackendMode(mode) {
  if (mode === "confirmed") return "找到直接问答资料";
  if (mode === "inferred") return "类推/规则推理";
  return "资料不足";
}

function updateModelStatus(text) {
  if (!ui.modelStatusText) return;
  lastModelStatusText = text;
  ui.modelStatusText.textContent = tr(text);
}

function renderSubAnswers(subAnswers) {
  if (!ui.subAnswersPanel) return;
  clearElement(ui.subAnswersPanel);
  const items = Array.isArray(subAnswers)
    ? subAnswers.filter((item) => item?.question || item?.verdict || item?.reasoning || item?.reason || item?.conditionalAnswer || item?.provisionalAnswer || item?.ruleDerivedAnswer)
    : [];
  const shouldShowPanel = items.length > 1 || items.some(hasDetailedSubAnswerDisplay);
  if (!items.length || !shouldShowPanel) {
    ui.subAnswersPanel.hidden = true;
    return;
  }

  ui.subAnswersPanel.hidden = false;
  items.forEach((item, index) => {
    const block = document.createElement("div");
    block.className = `sub-answer ${subAnswerVisualClass(item)}`.trim();

    const answerNumber = document.createElement("span");
    answerNumber.className = "sub-answer-number";
    answerNumber.textContent = `Q-${String(index + 1).padStart(2, "0")}`;
    block.appendChild(answerNumber);

    const question = document.createElement("div");
    question.className = "sub-q";
    question.textContent = `问题${index + 1}：${item.question || "未命名子问题"}`;
    block.appendChild(question);

    const status = document.createElement("div");
    status.className = "sub-status";
    status.textContent = subAnswerStatusLabel(item);
    block.appendChild(status);

    const verdict = document.createElement("div");
    verdict.className = "sub-verdict";
    verdict.textContent = formatSubAnswerVerdict(item.verdict);
    if (!item.ruleDerivedAnswer && !item.cardResolutionIssue) block.appendChild(verdict);

    const official = document.createElement("p");
    official.className = "sub-reasoning";
    official.textContent = formatOfficialAnswerLine(item);
    block.appendChild(official);

    if (item.reasoning && !item.ruleDerivedAnswer) {
      const reasoning = document.createElement("p");
      reasoning.className = "sub-reasoning";
      reasoning.textContent = publicReasonForSubAnswer(item);
      block.appendChild(reasoning);
    }

    if (!item.reasoning && item.reason && !item.ruleDerivedAnswer) {
      const reason = document.createElement("p");
      reason.className = "sub-reasoning";
      reason.textContent = publicReasonForSubAnswer(item);
      block.appendChild(reason);
    }

    if (item.stateMessage) {
      const stateMessage = document.createElement("p");
      stateMessage.className = "sub-reasoning";
      stateMessage.textContent = item.stateMessage;
      block.appendChild(stateMessage);
    }

    if (item.conditionalAnswer) {
      renderConditionalAnswer(block, item.conditionalAnswer);
    }

    if (item.provisionalAnswer) {
      renderProvisionalAnswer(block, item.provisionalAnswer);
    }

    if (item.ruleDerivedAnswer && !item.provisionalAnswer) {
      renderRuleDerivedAnswer(block, item.ruleDerivedAnswer);
    } else if (item.likelyAnswer && item.likelyAnswer.status !== "not_available" && !item.provisionalAnswer && !item.cardResolutionIssue) {
      renderLikelyAnswer(block, item.likelyAnswer, item);
    }

    if (item.clarification?.question && !item.conditionalAnswer) {
      renderClarification(block, item.clarification);
    } else if (shouldRenderFallbackClarification(item)) {
      renderClarification(block, {
        question: "需要确认：请补充正式卡名、效果编号、具体时点，或提供能直接覆盖该场景的官方 Q&A / FAQ。",
        options: ["补充正式卡名", "补充效果编号", "补充具体时点", "提供官方 Q&A / FAQ"],
      });
    }

    if (Array.isArray(item.dependencies) && item.dependencies.length) {
      const dependencies = document.createElement("p");
      dependencies.className = "sub-reasoning";
      dependencies.textContent = `依赖的问题：${item.dependencies.map((edge) => `${edge.fromQuestionId}（${edge.relation}）`).join("、")}`;
      block.appendChild(dependencies);
    }

    if (Array.isArray(item.unresolvedDependencies) && item.unresolvedDependencies.length) {
      const unresolved = document.createElement("p");
      unresolved.className = "sub-reasoning";
      unresolved.textContent = `未解决依赖：${item.unresolvedDependencies.join("、")}`;
      block.appendChild(unresolved);
    }

    if (Array.isArray(item.transitionReasoning) && item.transitionReasoning.length) {
      const transition = document.createElement("p");
      transition.className = "sub-reasoning";
      transition.textContent = `状态转移推理：${item.transitionReasoning.map((rule) => rule.reason).join("；")}`;
      block.appendChild(transition);
    }

    if (Array.isArray(item.ruleSources) && item.ruleSources.length) {
      const ruleSources = document.createElement("p");
      ruleSources.className = "sub-source";
      ruleSources.textContent = `规则来源：${item.ruleSources.map((sourceItem) => {
        const ids = sourceItem.sourceIds?.length ? ` ${sourceItem.sourceIds.join(", ")}` : " 无证据 ID";
        return `${sourceItem.sourceType}${ids}`;
      }).join("；")}`;
      block.appendChild(ruleSources);
    }

    if (Array.isArray(item.evidenceIds) && item.evidenceIds.length) {
      const evidenceIds = document.createElement("p");
      evidenceIds.className = "sub-source";
      evidenceIds.textContent = `依据 ID：${item.evidenceIds.join("、")}`;
      block.appendChild(evidenceIds);
    }

    const source = document.createElement("p");
    source.className = "sub-source";
    source.textContent = item.source ? `来源：${item.source}` : "来源：[推理，需确认]";
    block.appendChild(source);

    ui.subAnswersPanel.appendChild(block);
  });
}

function hasDetailedSubAnswerDisplay(item) {
  return Boolean(
    item?.conditionalAnswer ||
    item?.provisionalAnswer ||
    item?.ruleDerivedAnswer ||
    item?.likelyAnswer ||
    item?.clarification ||
    item?.reasoning ||
    item?.reason ||
    item?.stateMessage ||
    item?.dependencies?.length ||
    item?.unresolvedDependencies?.length ||
    item?.transitionReasoning?.length ||
    item?.ruleSources?.length ||
    item?.evidenceIds?.length
  );
}

function subAnswerStatusLabel(item) {
  if (item?.officialAnswer?.status === "confirmed" || item?.status === "confirmed") return "OFFICIAL · 官方直接裁定";
  if (item?.ruleDerivedAnswer?.status === "rule_derived") return "RULE-DERIVED · 规则推导结论";
  if (item?.provisionalAnswer) return "PROVISIONAL · 事务局回答参考";
  if (item?.conditionalAnswer) return "条件不足";
  if (item?.cardResolutionIssue || item?.clarification?.question?.includes("哪张卡")) return "VERIFY-CARD · 卡名需要确认";
  if (item?.likelyAnswer && item.likelyAnswer.status !== "not_available") return "可能处理（未确认）";
  if (item?.status === "inferred") return "可能处理（未确认）";
  if (item?.status === "parse_failed") return "解析失败";
  return "资料不足";
}

function subAnswerVisualClass(item) {
  if (item?.officialAnswer?.status === "confirmed" || item?.status === "confirmed") return "is-official";
  if (item?.ruleDerivedAnswer?.status === "rule_derived") return "is-rule-derived";
  if (item?.provisionalAnswer) return "is-provisional";
  if (item?.conditionalAnswer) return "is-needs-state";
  if (item?.clarification?.question || item?.cardResolutionIssue) return "is-verify-card";
  return "is-unknown";
}

function formatSubAnswerVerdict(verdict) {
  if (!verdict) return "需要确认";
  if (typeof verdict === "object") return JSON.stringify(verdict);
  return String(verdict);
}

function renderConditionalAnswer(parent, conditionalAnswer) {
  const wrapper = document.createElement("div");
  wrapper.className = "sub-reasoning";

  const intro = document.createElement("p");
  intro.textContent = "当前无法确定唯一结论。已找到相关 FAQ/Q&A，但需要确认适用哪个条件分支。";
  wrapper.appendChild(intro);

  if (Array.isArray(conditionalAnswer.branches) && conditionalAnswer.branches.length) {
    const title = document.createElement("p");
    title.textContent = "可能分支：";
    wrapper.appendChild(title);

    const list = document.createElement("ul");
    conditionalAnswer.branches.forEach((branch) => {
      const item = document.createElement("li");
      item.textContent = `${branch.label || "如果满足该分支条件"}：${branch.explanation || branch.verdict || "unknown"}`;
      list.appendChild(item);
    });
    wrapper.appendChild(list);
  }

  if (conditionalAnswer.clarificationQuestion) {
    const clarify = document.createElement("p");
    clarify.textContent = conditionalAnswer.clarificationQuestion;
    wrapper.appendChild(clarify);
  }

  parent.appendChild(wrapper);
}

function renderProvisionalAnswer(parent, provisionalAnswer) {
  const wrapper = document.createElement("div");
  wrapper.className = "sub-reasoning";

  const title = document.createElement("p");
  title.textContent = "事务局回答参考（截图，官方数据库未收录）：";
  wrapper.appendChild(title);

  const verdict = document.createElement("p");
  verdict.textContent = formatProvisionalVerdict(provisionalAnswer.verdict, provisionalAnswer.explanation);
  wrapper.appendChild(verdict);

  const note = document.createElement("p");
  note.textContent = "注意：该回答目前未在官方数据库中找到直接 Q&A。后续如果数据库更新，系统会优先改用官方数据库裁定。";
  wrapper.appendChild(note);

  parent.appendChild(wrapper);
}

function renderRuleDerivedAnswer(parent, answer) {
  const wrapper = document.createElement("section");
  wrapper.className = "rule-derived-answer";

  const title = document.createElement("h4");
  title.textContent = answer.displayLabel || "规则推导结论";
  wrapper.appendChild(title);

  const shortAnswer = document.createElement("p");
  shortAnswer.className = "rule-derived-short";
  shortAnswer.textContent = answer.shortAnswer || formatSubAnswerVerdict(answer.verdict);
  wrapper.appendChild(shortAnswer);

  if (Array.isArray(answer.reasoningSteps) && answer.reasoningSteps.length) {
    const list = document.createElement("ol");
    list.className = "rule-derived-steps";
    answer.reasoningSteps.forEach((reasoningStep) => {
      const item = document.createElement("li");
      const basis = reasoningStep.ruleBasis ? ` [${reasoningStep.ruleBasis}]` : "";
      item.textContent = `${reasoningStep.explanation}${basis}`;
      list.appendChild(item);
    });
    wrapper.appendChild(list);
  }

  if (Array.isArray(answer.assumptions) && answer.assumptions.length) {
    const assumptions = document.createElement("p");
    assumptions.className = "rule-derived-meta";
    assumptions.textContent = `推导前提：${answer.assumptions.join("；")}`;
    wrapper.appendChild(assumptions);
  }

  const notice = document.createElement("p");
  notice.className = "rule-derived-notice";
  notice.textContent = answer.notice || "未找到完全同场景的直接 Q&A。如存在相反裁定，应以官方数据库或事务局回答为准。";
  wrapper.appendChild(notice);

  parent.appendChild(wrapper);
}

function renderLikelyAnswer(parent, likelyAnswer, context = {}) {
  const wrapper = document.createElement("div");
  wrapper.className = "sub-reasoning";

  const title = document.createElement("p");
  title.textContent = "未确认分析：";
  wrapper.appendChild(title);

  const body = document.createElement("div");
  const verdict = likelyAnswer.verdict && likelyAnswer.verdict !== "unknown"
    ? `倾向：${formatSubAnswerVerdict(likelyAnswer.verdict)}。`
    : "";
  const structured = [
    likelyAnswer.issueSummary ? `问题核心：${likelyAnswer.issueSummary}` : "",
    likelyAnswer.possibleHandling ? `未确认分析：${likelyAnswer.possibleHandling}` : "",
    likelyAnswer.whyNotConfirmed ? `为什么不能确认：${likelyAnswer.whyNotConfirmed}` : "",
    likelyAnswer.neededEvidence ? `需要确认：${likelyAnswer.neededEvidence}` : "",
  ].filter(Boolean);
  const fallbackStructured = [
    context.sourceText ? `问题核心：${context.sourceText}` : "",
    "未确认分析：",
    likelyAnswer.reasoning || "只能给出未确认处理参考。",
    "为什么不能确认：目前没有能直接回答当前问题的官方 Q&A / FAQ。",
    "需要确认：需要能覆盖该场景的官方 Q&A / FAQ / 事务局回答。",
  ].filter(Boolean).join(" ");
  body.textContent = `${verdict}${structured.length ? structured.join(" ") : fallbackStructured} ${likelyAnswer.disclaimer || "未确认裁定，不能替代官方 Q&A"}`.trim();
  wrapper.appendChild(body);

  if (Array.isArray(likelyAnswer.riskFlags) && likelyAnswer.riskFlags.length) {
    const risk = document.createElement("p");
    risk.textContent = `风险提示：${likelyAnswer.riskFlags.map(formatRiskFlag).join("、")}`;
    wrapper.appendChild(risk);
  }

  parent.appendChild(wrapper);
}

function renderClarification(parent, clarification) {
  const wrapper = document.createElement("div");
  wrapper.className = "sub-reasoning";
  const question = document.createElement("p");
  question.textContent = clarification.question;
  wrapper.appendChild(question);
  if (Array.isArray(clarification.options) && clarification.options.length) {
    const options = document.createElement("p");
    options.textContent = `可选项：${clarification.options.join("、")}`;
    wrapper.appendChild(options);
  }
  parent.appendChild(wrapper);
}

function shouldRenderFallbackClarification(item) {
  if (!item || item.status !== "unknown") return false;
  if (item.ruleDerivedAnswer || (item.likelyAnswer && item.likelyAnswer.status !== "not_available") || item.conditionalAnswer || item.provisionalAnswer || item.clarification?.question) return false;
  return true;
}

function formatOfficialAnswerLine(item) {
  const official = item?.officialAnswer || {};
  if (official.status === "confirmed") {
    return `官方直接裁定：已确认。依据 ID：${(official.evidenceIds || item.evidenceIds || []).join("、") || "未列出"}`;
  }
  if (official.status === "parse_failed") return "官方确认：形式化解析失败，无法进入裁定判断。";
  return "官方直接裁定：未检索到完全同场景的 Q&A / FAQ。";
}

function publicReasonForSubAnswer(item) {
  if (item?.displayReason) return item.displayReason;
  if (item?.cardResolutionIssue) return "卡名没有 exact match，不能自动套用较短候选卡。";
  if (item?.ruleDerivedAnswer?.status === "rule_derived") return "以下处理由公开规则、卡片文本与官方裁定结构推导，不改变 official confirmed 状态。";
  if (item?.provisionalAnswer) return "官方数据库暂无直接裁定；存在事务局回答截图，需要后续复核。";
  if (item?.conditionalAnswer) return "已找到相关 FAQ，但当前问题缺少必要状态，无法确定适用哪个分支。";
  if (item?.unresolvedDependencies?.length) return "该问题依赖另一个子问题的结果，当前不能确认。";
  const reason = String(item?.reason || item?.reasoning || "");
  if (/conflicting_direct_evidence|conflicting_similar_evidence|冲突/u.test(reason)) return "候选资料结论冲突，不能确认。";
  if (/condition_branch_missing_state|condition_branch_ambiguous/u.test(reason)) return "已找到条件分支证据，但当前场景不足以选择唯一分支。";
  if (/no_direct_evidence|similar_evidence|evidence_mentions_action_but_not_asked_result|no_explicit_polarity/u.test(reason)) return "找到的资料与本题相关，但没有直接回答当前问题。";
  if (/card_text_only/u.test(reason)) return "目前只有卡片文本，没有直接 Q&A。";
  if (/rejected_evidence_only|matcher_rejected_all|different_question|question_type_mismatch/u.test(reason)) return "候选资料回答的是不同问题或场景不一致。";
  if (/parse_failed|formal_query_parse_failed/u.test(reason)) return "形式化解析失败，需要补充卡名、效果编号或问题类型。";
  if (/parser_warning/u.test(reason)) return "形式化解析存在不确定项，不能确认裁定。";
  return "暂时不能确认，需要官方 Q&A 或补充场景。";
}

function formatRiskFlag(flag) {
  const labels = {
    card_name_unresolved: "卡名未确认",
    card_name_not_resolved: "没有完全确认全部卡名。",
    question_type_unknown: "问题类型未确认",
    official_database_not_found: "官方数据库未收录",
    official_direct_qa_not_found: "没有命中官方直接 Q&A。",
    no_official_direct_qa: "没有命中官方直接 Q&A，以下为未确认分析。",
    no_retrieved_evidence: "当前没有检索到可用资料。",
    user_provided_text_not_official: "使用了用户提供文本，不能视作官方资料。",
    official_confirmed_requires_direct_evidence: "缺少官方直接依据，不能标记为官方确认。",
    card_text_grounding_only: "主要依据卡片文本，仍需官方资料复核。",
    card_text_only: "目前只有卡片文本，没有直接 Q&A。",
    baige_ambiguous: "百鸽检索存在多个相近候选，需要复核卡名。",
    baige_no_result: "百鸽没有找到对应卡片。",
    model_json_parse_failed: "模型返回格式异常，已做保守处理。",
    model_json_repaired: "模型返回格式不完整，系统已做保守恢复。",
    model_reasoning_missing: "模型没有返回可核对的理由，请结合资料来源复核结论。",
    model_reasoning_recovered_from_short_answer: "模型未分离结论与理由，系统已保留可识别的解释。",
    model_output_not_json: "模型没有按预期格式返回。",
    model_provider_call_failed: "模型服务暂不可用，模型没有生成裁定。",
    model_provider_access_denied: "所选裁定模型当前无访问权限，请切换模型或稍后重试。",
    model_provider_timeout: "模型服务调用超时，模型没有生成裁定，请稍后重试。",
    no_card_text: "没有拿到全部关键卡片的效果文本。",
    ambiguous_card_name: "部分卡名存在歧义，需要复核。",
    condition_branch_requires_state: "缺少条件分支状态",
    similar_evidence_only: "只有相似资料",
    unresolved_dependency: "依赖子问题未解决",
    conflicting_evidence: "候选资料冲突",
    different_question_evidence: "候选资料回答不同问题",
    no_direct_evidence: "没有 direct evidence",
    insufficient_context: "上下文不足",
    formal_engine_unknown: "形式规则内核本次未签发确定性证明；这不等于“不能”。",
    formal_engine_conditional: "形式规则内核只得到依赖显式假设的条件分析。",
    formal_engine_unverified: "形式规则内核结果尚未通过证明校验，不能作为权威结论。",
    public_offtopic_risk_control: "公开问答当前处于非规则问题风控状态。",
  };
  const text = labels[flag] || labels[String(flag).split(":")[0]];
  if (text) return text;
  return String(flag || "")
    .replace(/_/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function formatProvisionalVerdict(verdict, fallback) {
  if (verdict && typeof verdict === "object") {
    const activation = verdict.activation === "can_activate" ? "可以发动" : "";
    const cost = verdict.cost === "can_pay_cost" ? "并支付 cost" : "";
    const resolution = verdict.resolution === "does_not_perform_fusion_material_processing"
      ? "但后续处理不进行"
      : "";
    const text = [activation + cost, resolution].filter(Boolean).join("，");
    if (text) return `${text}。`;
  }
  return fallback || "存在事务局回答截图，但当前不作为 confirmed。";
}

function renderList(container, items) {
  clearElement(container);
  container.classList.remove("progress-steps");
  container.hidden = !items.length;
  if (container === ui.stepsList || container === ui.questionsList) syncPlayerResultPanelVisibility();
  if (!items.length) {
    return;
  }
  for (const item of items) {
    const li = document.createElement("li");
    renderMarkdown(li, item);
    container.appendChild(li);
  }
  if (container === ui.stepsList || container === ui.questionsList) syncPlayerResultPanelVisibility();
}

function syncPlayerResultPanelVisibility() {
  if (ui.stepsTitle && ui.stepsList && ["理由", "裁定流程"].includes(ui.stepsTitle.textContent)) {
    const timingVisible = Boolean(ui.pipelineTimingPanel && !ui.pipelineTimingPanel.hidden);
    if (!ui.stepsList.childNodes.length && timingVisible) {
      ui.stepsTitle.textContent = "裁定流程";
    } else {
      ui.stepsTitle.textContent = "理由";
    }
  }
  if (ui.reasonBlock && ui.stepsList) {
    const timingVisible = Boolean(ui.pipelineTimingPanel && !ui.pipelineTimingPanel.hidden);
    ui.reasonBlock.hidden = !timingVisible && !ui.stepsList.childNodes.length;
  }
  if (ui.riskBlock && ui.questionsList) {
    ui.riskBlock.hidden = !ui.questionsList.childNodes.length;
  }
}

function renderMarkdown(container, value, sourceLinks = []) {
  clearElement(container);
  const text = String(value ?? "").replace(/\r\n?/gu, "\n").trim();
  if (!text) return;
  const lines = text.split(/\n/u);
  let paragraph = [];
  let list = null;
  let listType = "";

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const node = document.createElement("p");
    renderMarkdownInline(node, paragraph.join(" ").trim(), sourceLinks);
    container.appendChild(node);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    container.appendChild(list);
    list = null;
    listType = "";
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const headers = splitMarkdownTableRow(line);
    const separators = splitMarkdownTableRow(lines[lineIndex + 1]);
    if (headers && separators && headers.length === separators.length
      && separators.every((cell) => /^:?-+:?$/u.test(cell))) {
      flushParagraph();
      flushList();
      const wrapper = document.createElement("div");
      wrapper.className = "markdown-table-scroll";
      wrapper.tabIndex = 0;
      const table = document.createElement("table");
      const head = document.createElement("thead");
      const body = document.createElement("tbody");
      const alignments = separators.map((cell) => cell.endsWith(":")
        ? (cell.startsWith(":") ? "center" : "right") : "left");
      const appendRow = (section, cells, tagName) => {
        const row = document.createElement("tr");
        cells.forEach((text, index) => {
          const cell = document.createElement(tagName);
          cell.className = `markdown-align-${alignments[index]}`;
          if (tagName === "th") cell.scope = "col";
          renderMarkdownInline(cell, text, sourceLinks);
          row.appendChild(cell);
        });
        section.appendChild(row);
      };
      appendRow(head, headers, "th");
      lineIndex += 1;
      while (lineIndex + 1 < lines.length) {
        const cells = splitMarkdownTableRow(lines[lineIndex + 1]);
        if (!cells || cells.length !== headers.length) break;
        appendRow(body, cells, "td");
        lineIndex += 1;
      }
      table.appendChild(head);
      table.appendChild(body);
      wrapper.appendChild(table);
      container.appendChild(wrapper);
      continue;
    }
    const heading = /^\s*(#{1,6})\s+(.+)$/u.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const node = document.createElement(`h${heading[1].length}`);
      renderMarkdownInline(node, heading[2], sourceLinks);
      container.appendChild(node);
      continue;
    }
    const unordered = /^\s*[-*+]\s+(.+)$/u.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.+)$/u.exec(line);
    if (unordered || ordered) {
      flushParagraph();
      const nextType = unordered ? "ul" : "ol";
      if (!list || listType !== nextType) {
        flushList();
        listType = nextType;
        list = document.createElement(nextType);
      }
      const item = document.createElement("li");
      renderMarkdownInline(item, (unordered || ordered)[1], sourceLinks);
      list.appendChild(item);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
}

function splitMarkdownTableRow(value) {
  const text = String(value ?? "").trim();
  const cells = [];
  let cell = "";
  let lastPipe = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && (text[index + 1] === "|" || text[index + 1] === "\\")) {
      cell += text[index + 1];
      index += 1;
    } else if (char === "|") {
      cells.push(cell.trim());
      cell = "";
      lastPipe = index;
    } else {
      cell += char;
    }
  }
  if (lastPipe < 0) return null;
  cells.push(cell.trim());
  if (text.startsWith("|")) cells.shift();
  if (lastPipe === text.length - 1) cells.pop();
  return cells.length ? cells : null;
}

function renderMarkdownInline(parent, value, sourceLinks = []) {
  const source = String(value || "");
  const tokenPattern = /\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)|【([^】\n]+)】/gu;
  let cursor = 0;
  for (const match of source.matchAll(tokenPattern)) {
    const index = Number(match.index || 0);
    if (index > cursor) appendText(parent, "span", source.slice(cursor, index));
    if (match[1] !== undefined) {
      const strong = document.createElement("strong");
      renderMarkdownInline(strong, match[1], sourceLinks);
      parent.appendChild(strong);
    } else {
      const title = match[2] ?? match[4] ?? "";
      const url = safeHttpUrl(match[3]) || sourceLinks.find((item) => item.title === title)?.url || "";
      if (!url) {
        appendText(parent, "span", match[0]);
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noreferrer noopener";
        link.textContent = title;
        parent.appendChild(link);
      }
    }
    cursor = index + match[0].length;
  }
  if (cursor < source.length) appendText(parent, "span", source.slice(cursor));
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function sourcePageUrl(value) {
  const safeUrl = safeHttpUrl(value);
  if (!safeUrl) return "";
  try {
    const url = new URL(safeUrl);
    const qaMatch = /^\/data\/qa\/(\d+)$/u.exec(url.pathname);
    const cardMatch = /^\/data\/card\/(\d+)$/u.exec(url.pathname);
    if (
      url.protocol === "https:"
      && url.hostname === "db.ygoresources.com"
      && !url.port
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
      && (qaMatch || cardMatch)
    ) {
      return qaMatch
        ? `https://www.db.yugioh-card.com/yugiohdb/faq_search.action?fid=${encodeURIComponent(qaMatch[1])}&ope=5&request_locale=ja`
        : `https://www.db.yugioh-card.com/yugiohdb/faq_search.action?cid=${encodeURIComponent(cardMatch[1])}&ope=4&request_locale=ja`;
    }
  } catch {
    return "";
  }
  return safeUrl;
}

function buildSourceLinkMap(sources = []) {
  const links = (Array.isArray(sources) ? sources : [])
    .map((source) => typeof source === "string" ? { detail: source } : source)
    .flatMap((source) => [...new Set([source?.displayTitle, source?.title || source?.detail, source?.id])]
      .map(title => ({ title: String(title || "").trim(), url: sourcePageUrl(source?.sourceUrl || source?.url) })))
    .filter((source) => source.title && source.url);
  // A display alias must not bind a citation to a different source that has
  // the same heading. Keep only labels that identify one destination.
  const urlsByTitle = new Map();
  for (const { title, url } of links) {
    if (!urlsByTitle.has(title)) urlsByTitle.set(title, new Set());
    urlsByTitle.get(title).add(url);
  }
  return links.filter(({ title }) => urlsByTitle.get(title).size === 1);
}

function startPendingStages() {
  clearPendingStages(false);
  const stages = getPendingStages();
  pendingStageIndex = -1;
  pendingStageStates = stages.map(() => ({
    status: "waiting",
    durationMs: null,
    activeElapsedMs: null,
  }));
  pendingPipelineStartedAt = readMonotonicNow();
  pendingPipelineBrowserTotalMs = null;
  pendingPipelineTotalMs = null;
  pendingPipelineServerElapsedMs = null;
  pendingPipelineUsesServerTiming = false;
  pendingPipelineStatus = "running";
  pendingPipelinePhase = "";
  if (ui.pipelineTimingPanel) ui.pipelineTimingPanel.hidden = false;
  renderPendingStages(stages);
  pendingBrowserElapsedTimer = window.setInterval(() => {
    renderPendingPipelineTotal();
  }, 250);
}

function clearPendingStages(clearClass = true) {
  if (pendingBrowserElapsedTimer) window.clearInterval(pendingBrowserElapsedTimer);
  pendingBrowserElapsedTimer = 0;
  if (clearClass) {
    pendingStageIndex = -1;
    pendingPipelineStartedAt = null;
    pendingPipelineBrowserTotalMs = null;
    pendingPipelineTotalMs = null;
    pendingPipelineServerElapsedMs = null;
    pendingPipelineUsesServerTiming = false;
    pendingPipelineStatus = "idle";
    pendingPipelinePhase = "";
    pendingStageStates = [];
    if (ui.pipelineTimingPanel) ui.pipelineTimingPanel.hidden = true;
    if (ui.pipelineStageList) clearElement(ui.pipelineStageList);
    if (ui.pipelineElapsedText) ui.pipelineElapsedText.textContent = "";
  }
}

function applyPendingStageProgressEvent(event) {
  const type = String(event?.type || "");
  const payload = event?.data && typeof event.data === "object" ? event.data : {};
  const serverElapsedMs = readFiniteDuration(payload.serverElapsedMs);
  if (serverElapsedMs !== null) {
    pendingPipelineServerElapsedMs = Math.max(pendingPipelineServerElapsedMs || 0, serverElapsedMs);
    pendingPipelineUsesServerTiming = true;
  }
  if (type === "end") {
    const totalMs = readFiniteDuration(payload.totalMs) ?? serverElapsedMs;
    if (totalMs !== null) {
      pendingPipelineServerElapsedMs = Math.max(pendingPipelineServerElapsedMs || 0, totalMs);
      pendingPipelineUsesServerTiming = true;
    }
    return;
  }

  if (type === "phase_start" || type === "phase_end") {
    pendingPipelinePhase = type === "phase_start"
      ? String(payload.phase || "")
      : "";
    renderPendingStages(getPendingStages());
    return;
  }

  const stages = getPendingStages();
  const stageIndex = stages.findIndex((stage) => stage.id === String(payload.stageId || ""));
  if (stageIndex === -1 || !pendingStageStates[stageIndex]) return;
  const state = pendingStageStates[stageIndex];
  if (type === "stage_start") {
    for (let index = 0; index < pendingStageStates.length; index += 1) {
      if (index !== stageIndex && pendingStageStates[index].status === "running") {
        pendingStageStates[index].status = "waiting";
        pendingStageStates[index].activeElapsedMs = null;
      }
    }
    pendingStageIndex = stageIndex;
    state.status = "running";
    state.activeElapsedMs = readFiniteDuration(payload.activeStageElapsedMs) ?? 0;
  } else if (type === "tick") {
    if (state.status !== "done") {
      pendingStageIndex = stageIndex;
      state.status = "running";
      state.activeElapsedMs = readFiniteDuration(payload.activeStageElapsedMs);
    }
  } else if (type === "stage_end") {
    state.status = payload.status === "failed" ? "failed" : "done";
    state.durationMs = readFiniteDuration(payload.durationMs)
      ?? readFiniteDuration(payload.activeStageElapsedMs);
    state.activeElapsedMs = null;
  } else if (type === "error") {
    pendingStageIndex = stageIndex;
    state.status = "failed";
    state.activeElapsedMs = readFiniteDuration(payload.activeStageElapsedMs)
      ?? state.activeElapsedMs;
  } else {
    return;
  }
  renderPendingStages(stages);
}

function applyPreparedProgress(progress) {
  const totalMs = readFiniteDuration(progress?.totalMs);
  if (totalMs !== null) {
    pendingPipelineServerElapsedMs = Math.max(pendingPipelineServerElapsedMs || 0, totalMs);
    pendingPipelineUsesServerTiming = true;
  }
  const durations = progress?.stageDurationsMs;
  if (!durations || typeof durations !== "object" || Array.isArray(durations)) return;
  for (const [index, stage] of getPendingStages().entries()) {
    const durationMs = readFiniteDuration(durations[stage.id]);
    if (durationMs === null || !pendingStageStates[index]) continue;
    const state = pendingStageStates[index];
    state.durationMs = durationMs;
    state.activeElapsedMs = null;
    if (state.status !== "failed") state.status = "done";
  }
  pendingStageIndex = -1;
  renderPendingStages(getPendingStages());
}

function renderPendingStages(stages = getPendingStages()) {
  if (!ui.pipelineStageList) return;
  clearElement(ui.pipelineStageList);
  stages.forEach((stage, index) => {
    const state = pendingStageStates[index] || {
      status: "waiting",
      durationMs: null,
      activeElapsedMs: null,
    };
    const item = document.createElement("li");
    item.className = state.status === "failed"
      ? "progress-step is-failed"
      : state.status === "done"
        ? "progress-step is-done"
        : state.status === "skipped"
          ? "progress-step is-waiting"
        : state.status === "running"
          ? "progress-step is-current"
          : "progress-step is-waiting";
    const marker = document.createElement("span");
    marker.className = "progress-step-marker";
    marker.textContent = state.status === "failed"
      ? "!"
      : state.status === "done"
        ? "✓"
        : state.status === "skipped"
          ? "—"
        : state.status === "running" ? "•" : "·";
    const label = document.createElement("span");
    label.textContent = tr(stage.label);
    const time = document.createElement("span");
    time.className = "progress-step-time";
    const durationMs = ["done", "failed"].includes(state.status)
      ? state.durationMs ?? state.activeElapsedMs
      : state.activeElapsedMs;
    time.textContent = state.status === "skipped"
      ? "未执行"
      : durationMs === null
        ? ""
        : formatPendingStageDuration(durationMs);
    item.append(marker, label, time);
    ui.pipelineStageList.appendChild(item);
  });
  renderPendingPipelineTotal();
  if (pendingPipelineStatus !== "running") return;
  if (pendingPipelinePhase === "official_qa_exact") {
    ui.verdictTitle.textContent = "正在查询官方直接 Q&A";
    ui.verdictBody.textContent = "正在检查是否存在完全同场景的官方 Q&A；完成后才会进入后续阶段。";
    return;
  }
  if (pendingPipelinePhase === "engine_repro") {
    // 仅引擎复现: the evidence is ready; the request now waits for the reproduction it started.
    ui.verdictTitle.textContent = lt("正在等待 ygopro 引擎复现", "Waiting for the ygopro engine replay", "ygopro エンジン再現を待っています");
    ui.verdictBody.textContent = lt("证据已准备好，正在等 ygopro 引擎复现的结果（通常再等几十秒）。不会调用最终裁定模型。",
      "The evidence is ready; waiting for the ygopro engine replay (usually a few tens of seconds). The final ruling model is not called.",
      "証拠の準備ができました。ygopro エンジン再現の結果を待っています（通常は数十秒）。最終裁定モデルは呼び出しません。");
    return;
  }
  if (pendingPipelinePhase === "evidence_supplement") {
    // The first ruling reported missing evidence; the server searches once more for that gap and answers again.
    ui.verdictTitle.textContent = lt("证据不足，正在补充检索…", "Evidence insufficient, running a supplementary search…",
      "根拠が不足しているため、追加検索しています…");
    ui.verdictBody.textContent = lt("首轮回答认为现有资料不足，正在按缺口补充检索一次并重新生成裁定（只补一次，通常还要一到两分钟）。",
      "The first answer found the evidence insufficient. Searching once more for the missing material and regenerating the ruling (one extra round only; usually another minute or two).",
      "最初の回答で根拠が不足していたため、不足分を1回だけ追加検索して裁定を作り直しています（通常はさらに1〜2分かかります）。");
    return;
  }
  const stage = pendingStageIndex >= 0 ? stages[pendingStageIndex] : null;
  if (!stage) {
    ui.verdictTitle.textContent = "正在准备查询";
    ui.verdictBody.textContent = "开始处理后，这里会显示当前进度。";
    return;
  }
  ui.verdictTitle.textContent = stage.id === "generate_ruling" ? "正在生成裁定" : `正在${stage.label}`;
  ui.verdictBody.textContent = stage.body;
}

function completePendingStages(answer) {
  const stages = getPendingStages();
  const completedAt = readMonotonicNow();
  const clientTotalMs = pendingPipelineStartedAt === null
    ? null
    : Math.max(0, completedAt - pendingPipelineStartedAt);
  const backendTotalMs = pendingPipelineServerElapsedMs
    ?? readFiniteDuration(answer?.debug?.timingsMs?.total)
    ?? readFiniteDuration(answer?.timingsMs?.total);
  clearPendingStages(false);
  pendingPipelineStatus = "completed";
  pendingPipelinePhase = "";
  pendingPipelineBrowserTotalMs = clientTotalMs;
  pendingPipelineTotalMs = backendTotalMs;
  pendingPipelineUsesServerTiming = backendTotalMs !== null || pendingPipelineUsesServerTiming;
  for (const state of pendingStageStates) {
    if (state.status === "waiting") state.status = "skipped";
  }
  pendingStageIndex = -1;
  if (ui.pipelineTimingPanel) ui.pipelineTimingPanel.hidden = false;
  if (ui.pipelineElapsedText) {
    ui.pipelineElapsedText.title = pendingPipelineUsesServerTiming
      ? "浏览器总等待使用浏览器单调时钟；后端实测为服务端阶段计时，两者起点可能不同。"
      : "浏览器总等待使用浏览器单调时钟；后端没有返回可用总耗时。";
  }
  renderPendingStages(stages);
}

function failPendingStages() {
  const stages = getPendingStages();
  const now = readMonotonicNow();
  clearPendingStages(false);
  if (pendingPipelineStartedAt === null) {
    clearPendingStages();
    return;
  }
  if (pendingStageIndex >= 0 && pendingStageStates[pendingStageIndex]?.status === "running") {
    pendingStageStates[pendingStageIndex].status = "failed";
  }
  pendingPipelineBrowserTotalMs = Math.max(0, now - pendingPipelineStartedAt);
  pendingPipelineTotalMs = pendingPipelineServerElapsedMs;
  pendingPipelineUsesServerTiming = pendingPipelineServerElapsedMs !== null
    || pendingPipelineUsesServerTiming;
  pendingPipelineStatus = "failed";
  pendingPipelinePhase = "";
  if (ui.pipelineTimingPanel) ui.pipelineTimingPanel.hidden = false;
  if (ui.pipelineElapsedText) {
    ui.pipelineElapsedText.title = pendingPipelineUsesServerTiming
      ? "浏览器总等待使用浏览器单调时钟；后端实测是请求失败前收到的服务端计时。"
      : "浏览器总等待使用浏览器单调时钟；后端没有返回可用总耗时。";
  }
  renderPendingStages(stages);
}

function renderPendingPipelineTotal() {
  if (!ui.pipelineElapsedText) return;
  const runningMs = pendingPipelineStartedAt === null
    ? null
    : Math.max(0, readMonotonicNow() - pendingPipelineStartedAt);
  const browserDurationMs = pendingPipelineStatus === "running"
    ? runningMs
    : pendingPipelineBrowserTotalMs;
  const serverDurationMs = pendingPipelineStatus === "running"
    ? pendingPipelineServerElapsedMs
    : pendingPipelineTotalMs;
  if (browserDurationMs === null) {
    ui.pipelineElapsedText.textContent = "";
  } else {
    const browserText = `浏览器总等待 ${formatPendingStageDuration(browserDurationMs)}`;
    const serverText = serverDurationMs === null
      ? "后端尚无耗时反馈"
      : pendingPipelineStatus === "running"
        ? `后端最近反馈 · 已用 ${formatPendingStageDuration(serverDurationMs)}`
        : `后端实测 · 总计 ${formatPendingStageDuration(serverDurationMs)}`;
    ui.pipelineElapsedText.textContent = `${browserText}；${serverText}`;
  }
}

function readFiniteDuration(value) {
  if (value === null || value === undefined || value === "") return null;
  const duration = Number(value);
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

function readMonotonicNow() {
  if (globalThis.performance && typeof globalThis.performance.now === "function") {
    return globalThis.performance.now();
  }
  return Date.now();
}

function formatPendingStageDuration(milliseconds) {
  const seconds = Math.max(0, Number(milliseconds) || 0) / 1000;
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} 秒`;
}

function renderEngineSimulation(engine, simulation) {
  if (!ui.simulationPanel || !ui.simulationStatus || !ui.simulationSummary || !ui.simulationDetails) return;
  const status = String(engine?.status || "not_requested");
  if (!engine || (!debugUiEnabled && (status !== "completed" || !simulation))) {
    ui.simulationPanel.hidden = true;
    ui.simulationPanel.className = "result-block simulation-panel";
    ui.simulationStatus.textContent = "";
    ui.simulationSummary.textContent = "";
    clearElement(ui.simulationDetails);
    return;
  }

  const details = [];
  let className = "is-unavailable";
  let statusLabel = "尚未执行";
  let summary = "本题尚未生成可复现的对局场景，以上结论仅来自资料分析。";

  if (status === "completed" && simulation) {
    const stepCount = Array.isArray(simulation.steps) ? simulation.steps.length : 0;
    const consumedResponses = Number(simulation.consumedResponses || 0);
    const trace = String(simulation.traceSha256 || "");
    const complete = simulation.status === "ended" && simulation.incomplete !== true;
    const bestEffort = engine.bestEffort === true || simulation.bestEffort === true;
    className = complete ? "is-completed" : "is-incomplete";
    statusLabel = complete
      ? (bestEffort ? "尽力轨迹完成" : "轨迹完成")
      : (bestEffort ? "尽力轨迹待续" : "轨迹待继续");
    summary = complete
      ? "模拟器已完成一条可复现轨迹。资料分析与模拟结果分别展示。"
      : bestEffort
        ? "已按题目尽力编译并运行场景；轨迹停在需要下一次操作的位置。"
        : "模拟器已运行到需要下一次操作的位置，当前轨迹尚未结束。";
    const plannedResponses = Number(engine.planSummary?.responseCount || 0);
    details.push(`执行节点：${stepCount}；已处理操作：${Number.isFinite(consumedResponses) ? consumedResponses : 0}${bestEffort ? ` / 计划 ${plannedResponses}` : ""}。`);
    if (bestEffort && engine.planSummary) {
      details.push(`自动场景包含 ${Number(engine.planSummary.cardCount || 0)} 张题目相关卡片。`);
    }
    if (simulation.responseFailure) {
      details.push(`自动操作在第 ${Number(simulation.responseFailure.responseIndex || 0) + 1} 步停止，已执行轨迹仍保留。`);
    }
    if (trace) details.push(`轨迹编号：${trace.slice(0, 16)}。`);
    const zoneSummary = engineZoneSummary(simulation.zoneCounts);
    const promptSummary = complete ? "" : enginePromptSummary(simulation);
    if (zoneSummary) details.push(zoneSummary);
    if (promptSummary) details.push(promptSummary);
    details.push(simulation.policy?.warning || "模拟器结果不是官方裁定，卡片脚本也可能存在缺陷。");
  } else if (status === "disabled") {
    statusLabel = "未启用";
    summary = "当前部署没有连接模拟器，以上结论仅来自资料分析。";
  } else if (status === "unavailable") {
    statusLabel = "暂不可用";
    summary = "模拟器本次没有返回可验证轨迹，资料分析结果仍独立保留。";
    if (debugUiEnabled && engine.error?.message) details.push(engine.error.message);
  } else {
    details.push("本题没有生成可执行场景，资料分析结果不受影响。");
  }

  ui.simulationPanel.hidden = false;
  ui.simulationPanel.className = `result-block simulation-panel ${className}`;
  ui.simulationStatus.textContent = statusLabel;
  ui.simulationSummary.textContent = summary;
  renderList(ui.simulationDetails, details);
}

function engineZoneSummary(zoneCounts) {
  const self = zoneCounts?.[0] || zoneCounts?.["0"];
  const opponent = zoneCounts?.[1] || zoneCounts?.["1"];
  if (!self || !opponent) return "";
  const side = (label, zones) => `${label}手牌 ${Number(zones.hand || 0)}、怪兽区 ${Number(zones.monster_zone || 0)}、魔法陷阱区 ${Number(zones.spell_trap_zone || 0)}`;
  return `引擎场面：${side("我方", self)}；${side("对方", opponent)}。`;
}

function enginePromptSummary(simulation) {
  const messages = (simulation?.steps || []).flatMap((step) => step.messages || []);
  const prompt = [...messages].reverse().find((message) => String(message?.messageName || "").startsWith("select_"));
  if (!prompt) return "";
  const labels = {
    select_idle_command: "选择主要阶段操作",
    select_effect_yes_no: "确认是否发动效果",
    select_yes_no: "确认下一步操作",
    select_option: "选择效果选项",
    select_card: "选择卡片",
    select_chain: "选择是否连锁",
    select_place: "选择放置区域",
    select_disabled_field: "选择区域",
    select_position: "选择表示形式",
    select_unselect_card: "调整所选卡片",
  };
  const semantic = prompt.semantic || {};
  let count = null;
  if (Array.isArray(semantic.cards)) count = semantic.cards.length;
  else if (Array.isArray(semantic.options)) count = semantic.options.length;
  else if (Array.isArray(semantic.selectable)) count = semantic.selectable.length;
  else if (semantic.actions) {
    count = Object.values(semantic.actions).reduce((total, value) => (
      total + (Array.isArray(value) ? value.length : value === true ? 1 : 0)
    ), 0);
  }
  const label = labels[prompt.messageName] || "继续选择操作";
  return `当前等待：${label}${Number.isInteger(count) ? `（${count} 个可选项）` : ""}。`;
}

function renderSources(sources, { title = "" } = {}) {
  if (ui.sourcesTitle) ui.sourcesTitle.textContent = title || tr("资料来源");
  clearElement(ui.sourcesList);
  if (!sources.length) {
    ui.sourcesList.hidden = true;
    if (ui.sourceTrace) ui.sourceTrace.hidden = true;
    return;
  }
  ui.sourcesList.hidden = false;
  if (ui.sourceTrace) ui.sourceTrace.hidden = false;

  const groups = new Map();
  for (const source of sources) {
    const normalizedSource = typeof source === "string" ? { label: "资料来源", detail: source } : source;
    const detail = String(normalizedSource.detail || normalizedSource.title || "").trim();
    const url = sourcePageUrl(normalizedSource.url || normalizedSource.sourceUrl || (/^https?:\/\//i.test(detail) ? detail : ""));
    const title = String(normalizedSource.displayTitle || "").trim()
      || String(normalizedSource.title || (detail !== url ? detail : "资料来源")).trim() || "资料来源";
    // Only identical source URLs/titles share a row. All selected entries
    // remain available below, in their original order.
    const key = JSON.stringify([url, title, normalizedSource.label || normalizedSource.name || "资料来源", normalizedSource.changeLabel]);
    if (!groups.has(key)) groups.set(key, { url, title, source: normalizedSource, entries: [] });
    groups.get(key).entries.push(normalizedSource);
  }
  for (const { url, title, source: normalizedSource, entries } of groups.values()) {
    const node = document.createElement("div");
    node.className = "source-item";
    const label = appendText(node, "strong", normalizedSource.label || normalizedSource.name || tr("资料来源"));
    if (normalizedSource.changeLabel) appendText(label, "span", normalizedSource.changeLabel).className = "source-change";
    if (url) {
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.textContent = sourceDisplayText(title);
      node.appendChild(link);
    } else {
      appendText(node, "p", sourceDisplayText(title));
    }
    for (const entry of entries) {
      const fields = sourceEvidenceFields(entry);
      if (!fields.length) continue;
      const details = document.createElement("details");
      details.className = "source-evidence";
      appendText(details, "summary", tr("查看本次引用原文"));
      const body = document.createElement("div");
      body.className = "source-body";
      renderSourceFields(body, fields);
      details.appendChild(body);
      const meta = [
        ["OCG", "TCG"].includes(entry.ruleSystem) ? entry.ruleSystem : "",
        entry.sourceName,
        entry.sourceLanguage ? `${tr("来源语言")}: ${localeNames[entry.sourceLanguage] || entry.sourceLanguage}` : "",
        entry.sourceDate,
      ].filter(Boolean).join(" · ");
      if (meta) appendText(details, "small", meta).className = "source-meta";
      // Expanding shows the original. A machine translation (a model call on the server) is
      // requested only with the button, and only for a source not known to be in the page language.
      const snapshotId = lastRenderedBackendAnswer?.sourceSnapshotId;
      if (snapshotId && entry.id && entry.sourceHash && entry.sourceLanguage !== selectedUiLocale) {
        const actions = document.createElement("div");
        actions.className = "source-language-actions";
        const button = appendText(actions, "button", tr("翻译"));
        button.type = "button";
        button.addEventListener("click", () => {
          void translateExpandedSource({ details, body, fields, source: entry, snapshotId });
        });
        details.appendChild(actions);
      }
      node.appendChild(details);
    }
    ui.sourcesList.appendChild(node);
  }
}

function sourceEvidenceFields(source) {
  let record = source.sourceRecord && typeof source.sourceRecord === "object" ? source.sourceRecord : source;
  if (typeof source.text === "string" && /^[\s]*[{[]/u.test(source.text)) {
    try {
      const parsed = JSON.parse(source.text);
      if (parsed && !Array.isArray(parsed) && typeof parsed === "object"
          && ["qa", "card-faq"].includes(parsed.recordType)) record = parsed;
    } catch { /* A plain source paragraph can begin with a brace. */ }
  }
  const labels = {
    question: "问题", rawQuestion: "问题", rawDetailedQuestion: "详细情境", detailedScene: "详细情境",
    answer: "回答", officialAnswer: "回答", conclusion: "回答", officialText: "正文", fullText: "正文",
    cardText: "卡片文本", ruleText: "正文", body: "正文", content: "正文", paragraph: "正文", description: "正文",
    text: source.type === "card_text" ? "卡片文本" : "正文", explanation: "正文",
  };
  const fields = [];
  for (const key of Object.keys(labels)) {
    const value = record[key];
    if (typeof value === "string" && value) fields.push({ key, label: labels[key], text: value });
  }
  if (!fields.length && typeof source.detail === "string" && source.detail) {
    fields.push({ key: "text", label: "正文", text: source.detail });
  }
  return fields;
}

function renderSourceFields(container, fields) {
  clearElement(container);
  for (const field of fields) {
    const wrapper = document.createElement("div");
    wrapper.className = "source-field";
    appendText(wrapper, "strong", tr(field.label));
    const paragraph = appendText(wrapper, "p", "");
    appendSourceTextWithCardLinks(paragraph, field.text);
    container.appendChild(wrapper);
  }
}

function sourceCardNameForCid(cid) {
  const card = syncedCards.find((item) => String(item.id) === cid);
  if (!card) return `CID ${cid}`;
  return (selectedUiLocale === "en" ? card.enName : selectedUiLocale === "ja" ? card.jaName : card.cnName)
    || card.jaName || card.name || `CID ${cid}`;
}

function sourceDisplayText(value) {
  return String(value || "").replace(/<<(\d{1,10})>>/gu, (_, cid) => sourceCardNameForCid(cid));
}

function appendSourceTextWithCardLinks(paragraph, value) {
  const text = String(value || "");
  const markers = [...text.matchAll(/<<(\d{1,10})>>/gu)];
  if (!markers.length) { paragraph.textContent = text; return; }
  let cursor = 0;
  for (const marker of markers) {
    if (marker.index > cursor) appendText(paragraph, "span", text.slice(cursor, marker.index));
    const cid = marker[1];
    const link = document.createElement("a");
    link.href = `https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=${cid}&request_locale=ja`;
    link.target = "_blank";
    link.rel = "noreferrer noopener";
    link.textContent = sourceCardNameForCid(cid);
    paragraph.appendChild(link);
    cursor = marker.index + marker[0].length;
  }
  if (cursor < text.length) appendText(paragraph, "span", text.slice(cursor));
}

async function translateExpandedSource({ details, body, fields, source, snapshotId }) {
  const targetLocale = selectedUiLocale;
  if (source.sourceLanguage === targetLocale) return;
  const cacheKey = JSON.stringify([snapshotId, source.id, source.sourceHash, targetLocale]);
  let actions = details.querySelector(".source-language-actions");
  if (!actions) {
    actions = document.createElement("div");
    actions.className = "source-language-actions";
    details.appendChild(actions);
  }
  if (visibleSourceTranslations.has(cacheKey)) {
    showSourceTranslation({ body, fields, actions, translated: visibleSourceTranslations.get(cacheKey), targetLocale });
    return;
  }
  actions.textContent = tr("翻译中…");
  if (!pendingSourceTranslations.has(cacheKey)) {
    pendingSourceTranslations.set(cacheKey, fetchSourceTranslation({ snapshotId, source, targetLocale }));
  }
  try {
    const translated = await pendingSourceTranslations.get(cacheKey);
    if (!details.isConnected || selectedUiLocale !== targetLocale) return;
    if (!translated) { actions.textContent = tr("翻译暂不可用，显示原文。"); return; }
    visibleSourceTranslations.set(cacheKey, translated);
    showSourceTranslation({ body, fields, actions, translated, targetLocale });
  } catch {
    if (details.isConnected && selectedUiLocale === targetLocale) actions.textContent = tr("翻译暂不可用，显示原文。");
  } finally {
    pendingSourceTranslations.delete(cacheKey);
  }
}

async function fetchSourceTranslation({ snapshotId, source, targetLocale }) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(appConfig.answerApiUrl, {
      method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "translate_source", sourceSnapshotId: snapshotId,
        sourceId: source.id, targetLocale }),
    });
    if (!response.ok && response.status !== 202) return null;
    const payload = await response.json();
    if (payload.sourceHash !== source.sourceHash) return null;
    if (payload.status === "original") return null;
    if (payload.status === "translated" && payload.targetLocale === targetLocale
        && payload.fields && typeof payload.fields === "object") return payload.fields;
    if (payload.status !== "pending") return null;
    await new Promise((resolve) => window.setTimeout(resolve, 3000));
  }
  return null;
}

function showSourceTranslation({ body, fields, actions, translated, targetLocale }) {
  const translatedFields = fields.map((field) => ({ ...field,
    text: typeof translated[field.key] === "string" ? translated[field.key] : field.text }));
  actions.replaceChildren();
  const label = appendText(actions, "small", `${tr("机器译文")} · ${localeNames[targetLocale]}`);
  label.className = "source-meta";
  const button = appendText(actions, "button", tr("查看原文"));
  button.type = "button";
  let showingOriginal = false;
  renderSourceFields(body, translatedFields);
  button.addEventListener("click", () => {
    showingOriginal = !showingOriginal;
    renderSourceFields(body, showingOriginal ? fields : translatedFields);
    button.textContent = tr(showingOriginal ? "查看译文" : "查看原文");
  });
}

function renderFeedbackPanel(answer) {
  if (!ui.verdictBlock) return;
  const existing = ui.verdictBlock.querySelector(".feedback-panel");
  if (existing) existing.remove();
  if (!answer || answer.status === "data_source_missing") return;

  const panel = document.createElement("div");
  panel.className = "feedback-panel";
  const link = document.createElement("a");
  link.className = "feedback-link";
  link.href = buildFeedbackIssueUrl(answer);
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = tr("在 GitHub 反馈这个回答");
  panel.appendChild(link);
  ui.verdictBlock.appendChild(panel);
}

function buildFeedbackIssueUrl(answer) {
  const question = answer?.formalQuery?.originalText || ui.questionInput.value.trim() || "未提供问题";
  const currentAnswer = String(answer?.shortAnswer || answer?.verdict || "未返回结论").trim();
  const reasoning = (Array.isArray(answer?.reasoning) ? answer.reasoning : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((item, index) => `${index + 1}. ${item}`);
  const rulingVersion = normalizeRulingVersion(
    answer?.effectiveRulingVersion || answer?.rulingVersion,
  );
  const modelLabel = feedbackModelLabel(answer);
  const body = [
    "## 原问题",
    question,
    "",
    "## 当前回答",
    currentAnswer,
    ...(reasoning.length ? ["", "## 当前理由", ...reasoning] : []),
    "",
    "## 使用模型",
    modelLabel,
    "",
    "## 回答版本",
    rulingVersion ? "最新版" : "版本未确认",
    "",
    "## 反馈内容",
    "请说明错误之处，并尽量附上官方 Q&A、规则书或其他可核对来源。",
  ].join("\n");
  const url = new URL("https://github.com/coldiceh/ocg-ruling-assistant/issues/new");
  url.searchParams.set("title", `[回答反馈] ${question.slice(0, 60)}`);
  url.searchParams.set("body", body);
  return url.href;
}

function feedbackModelLabel(answer) {
  const model = String(answer?.debug?.modelUsed || answer?.debug?.modelName || "").trim();
  if (model === "trusted-semantic-state-executor") return "通用规则执行器（未调用最终大模型）";
  const provider = modelProviderLabel(answer?.debug?.providerUsed);
  return [provider, model].filter(Boolean).join(" · ") || appConfig.modelLabel || "后端自动选择";
}

function appendText(parent, tagName, text) {
  const node = document.createElement(tagName);
  node.textContent = text;
  parent.appendChild(node);
  return node;
}

function clearElement(element) {
  while (element.firstChild) element.removeChild(element.firstChild);
}

async function init() {
  applyUiLocale(readInitialLocale());
  debugUiEnabled = isDebugUiEnabled();
  adminUiEnabled = isAdminUiEnabled();
  if (ui.adminLabPanel) ui.adminLabPanel.hidden = !adminUiEnabled;
  applyTheme(readInitialTheme());
  await loadAppConfig();
  if (redirectToAdminPage()) return;
  await loadBackendModelInfo();
  await loadSyncedData();
  if (ui.pipelineDebugToggle) ui.pipelineDebugToggle.hidden = !debugUiEnabled;
  await loadBudgetStatus();
  updateSourceStatus();
  resetAnalysis();
  applyUiLocale(selectedUiLocale);
  // An answer link in the address comes first; otherwise an answer interrupted by a refresh is looked for.
  const linkedAnswer = readAnswerLinkFromAddress();
  if (linkedAnswer !== null && appConfig.answerApiUrl) {
    const linkedAnswerId = normalizeAnswerShareId(linkedAnswer);
    if (linkedAnswerId) loadAnswerFromLink(linkedAnswerId).catch(() => null);
    else renderAnswerLinkUnavailable(400);
  } else {
    const recoveryRequestId = analysisRequestId;
    recoverStoredPublicAnswer().then((recoveredAnswer) => {
      if (recoveredAnswer && recoveryRequestId === analysisRequestId) renderBackendAnswer(recoveredAnswer);
    }).catch(() => null);
  }
  if (adminUiEnabled) await initializeAdminLab();

  ui.analyzeButton.addEventListener("click", () => (preparedOnlyResult ? continuePreparedAnswer() : analyzeQuestion()));
  ui.prepareEvidenceButton?.addEventListener("click", () => analyzeQuestion({ prepareOnly: true }));
  ui.engineOnlyButton?.addEventListener("click", () => analyzeQuestion({ prepareOnly: true, engineOnly: true }));
  ui.evidencePackageDownload?.addEventListener("click", downloadPreparedEvidencePackage);
  ui.evidenceDiagnosticsDownload?.addEventListener("click", downloadPreparedEvidenceDiagnostics);
  ui.questionInput.addEventListener("input", scheduleAnalysis);
  ui.clearButton.addEventListener("click", () => {
    clearTimeout(analysisTimer);
    ui.questionInput.value = "";
    analyzeQuestion();
    ui.questionInput.focus();
  });
  ui.themeToggle?.addEventListener("click", () => {
    const nextTheme = document.body.classList.contains("theme-night") ? "day" : "night";
    applyTheme(nextTheme);
    try {
      localStorage.setItem(themeStorageKey, nextTheme);
    } catch {
      // Theme persistence is optional.
    }
  });
  for (const button of ui.localeButtons) {
    button.addEventListener("click", () => {
      applyUiLocale(button.dataset.locale);
      try { localStorage.setItem(localeStorageKey, selectedUiLocale); } catch { /* Optional preference. */ }
    });
  }
  ui.rulingModelSelect?.addEventListener("change", () => {
    selectRulingModelProfile(ui.rulingModelSelect.value);
  });
  ui.budgetResetButton?.addEventListener("click", () => resetBudgetStatus());
  ui.budgetCapButton?.addEventListener("click", () => capPublicChatGptBudgetStatus());
  ui.adminLoginForm?.addEventListener("submit", handleAdminLogin);
  ui.adminLogoutButton?.addEventListener("click", handleAdminLogout);
  ui.adminRiskControlUnlockButton?.addEventListener("click", unlockAdminRiskControl);
  ui.adminQuestionHistoryRefreshButton?.addEventListener("click", () => loadAdminQuestionHistory());
  ui.adminQuestionHistoryOlderButton?.addEventListener("click", () => loadAdminQuestionHistory({ older: true }));
}

function selectRulingVersion(version) {
  const nextVersion = normalizeRulingVersion(version);
  if (!isRulingVersionSupported(nextVersion)) return;
  if (nextVersion === selectedRulingVersion) return;
  selectedRulingVersion = nextVersion;
  analysisRequestId += 1;
  clearTimeout(analysisTimer);
  for (const button of ui.rulingVersionButtons || []) {
    const selected = button.dataset.rulingVersion === selectedRulingVersion;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  }
  resetAnalysis();
}

function scheduleAnalysis() {
  clearTimeout(analysisTimer);
  if (appConfig.answerApiUrl && activeAnalysisPhase === "finalize") return;
  clearPreparedEvidencePackage();
  preparedOnlyResult = null;   // the edited question no longer matches the prepared evidence
  if (!ui.questionInput.value.trim()) {
    analyzeQuestion();
    return;
  }
  if (appConfig.answerApiUrl) {
    analysisRequestId += 1;
    resetAnalysis();
    syncAnswerLink("");
    return;
  }
  analysisTimer = setTimeout(analyzeQuestion, appConfig.answerApiUrl ? 650 : 250);
}

init();

function isDebugUiEnabled() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("debug") === "1";
  } catch {
    return false;
  }
}

function redirectToAdminPage() {
  if (!adminUiEnabled || !appConfig.adminPageUrl || !appConfig.answerApiUrl) return false;
  try {
    const target = new URL(appConfig.adminPageUrl, window.location.href);
    const api = new URL(appConfig.answerApiUrl, window.location.href);
    if (target.protocol !== "https:" || target.origin !== api.origin
      || target.origin === window.location.origin) return false;
    target.search = "";
    target.hash = "";
    target.searchParams.set("admin", "1");
    window.location.replace(target.toString());
    return true;
  } catch {
    return false;
  }
}

function isAdminUiEnabled() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("admin") === "1";
  } catch {
    return false;
  }
}
function readInitialTheme() {
  try {
    const stored = localStorage.getItem(themeStorageKey);
    if (stored === "day" || stored === "night") return stored;
  } catch {
    // Ignore unavailable storage.
  }
  return "night";
}

function applyTheme(theme) {
  const normalized = theme === "night" ? "night" : "day";
  document.body.classList.toggle("theme-night", normalized === "night");
  document.body.classList.toggle("theme-day", normalized !== "night");
  if (!ui.themeToggle) return;
  // The button names the theme it switches to. Its moon / sun icon follows the body class (styles.css);
  // on phones only the icon shows, so the accessible name says the whole action.
  const label = ui.themeToggle.querySelector(".theme-toggle-text");
  const text = tr(normalized === "night" ? "白天" : "黑夜");
  if (label) label.textContent = text;
  else ui.themeToggle.textContent = text;
  ui.themeToggle.setAttribute("aria-label", tr(normalized === "night" ? "切换到白天模式" : "切换到黑夜模式"));
}
