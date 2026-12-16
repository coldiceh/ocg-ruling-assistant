// Page layout helpers (page design of 2026-12-16). Loaded after app.js and uses its globals.
//
// 1. Where a result is shown. app.js renders every state of the result area into the elements it always
//    used: #verdictBody (answer text, progress text, error text), #stepsList, #questionsList, #sourcesList,
//    #cardPanel and so on. This part only decides where those are shown and never changes what app.js wrote:
//      资料分析   a finished answer shows the first block of the main answer here (rendered again from the
//                 answer object with app.js's renderMarkdown, so links and formatting are the same); progress,
//                 errors and prepared evidence show #verdictBody itself
//      引擎复现   the engine section the backend appends to the answer text (answer.engineRepro.concise), or
//                 the 仅引擎复现 section; its status is the section's own first line, the rest of the section
//                 goes under 引擎实际情况
//      风险提示   #questionsList, always open
//      详情       理由与引用 (the rest of the main answer, the reasoning list, timings, the feedback link),
//                 引擎实际情况, 相关卡片, 资料来源: closed until the reader opens one
//    It runs whenever app.js changes the result area (a MutationObserver), so app.js does not call into it.
// 2. The question box grows with its text where CSS field-sizing is not supported.
"use strict";

(() => {
  const byId = (id) => document.getElementById(id);
  const el = {
    block: ui.verdictBlock,
    ragRow: byId("ragRow"),
    ragBody: byId("ragRow")?.querySelector(".row-body"),
    ragConclusion: byId("ragConclusion"),
    resultNote: byId("resultNote"),
    ragMeta: byId("ragMeta"),
    basisLabel: byId("basisLabel"),
    engineRow: byId("engineRow"),
    engineStatus: byId("engineStatus"),
    engineConclusion: byId("engineConclusion"),
    engineNote: byId("engineNote"),
    engineMeta: byId("engineMeta"),
    moreRow: byId("moreRow"),
    reasonDetails: byId("reasonDetails"),
    reasonBody: byId("reasonDetails")?.querySelector(".more-body"),
    engineDetails: byId("engineDetails"),
    cardDetails: byId("cardDetails"),
    sourceDetails: byId("sourceDetails"),
    ragRest: byId("ragRest"),
    engineRest: byId("engineRest"),
    timingBlock: byId("timingBlock"),
    cardCount: byId("cardCount"),
    sourceCount: byId("sourceCount"),
  };

  growQuestionBox();
  if (!ui.resultGrid || !ui.verdictBody || Object.values(el).some((node) => !node)) return;

  // For these answer levels the title only repeats the status under 资料分析 (官方依据, 规则分析, …), so it is
  // not shown; every other title (a limit, an error, a provider failure) is.
  const ROUTINE_TITLES = Object.freeze({
    official_confirmed: "官方直接裁定", rule_analysis: "裁定分析",
    low_confidence_analysis: "条件性规则分析", needs_more_info: "需要补充信息",
  });
  // backend/engineRepro/concise.mjs: CONCISE_HEADER + status as the first line, CONCISE_DISCLAIMER as the last.
  const ENGINE_HEADER = /^【ygopro 引擎复现[^】]*】\s*/u;
  const ENGINE_DISCLAIMER = "ygopro 只显示它运行的结果，卡片脚本可能有 bug，不代表官方裁定。";
  const ENGINE_EVIDENCE_LEAD = "引擎里的实际情况：";
  const ENGINE_META = "ygopro（MyCard 版核心），实验性功能。";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  let rendered = { key: null, locale: "" };
  let previousView = "empty";
  let sourcesOpenedFor = null;

  function currentView() {
    if (ui.resultGrid.hidden) return "empty";
    if (pendingPipelineStatus === "running") return "pending";
    if (lastRenderedBackendAnswer && isRagAnswer(lastRenderedBackendAnswer)) return "answer";
    if (preparedOnlyResult?.engineRepro?.concise) return "engine";
    if (preparedOnlyResult) return "prepared";
    return "message";
  }

  // The answers app.js renders with renderRagAnswer (renderBackendAnswer); older answer kinds keep #verdictBody.
  function isRagAnswer(answer) {
    return answer.mode === "rag_baseline" || answer.mode === "cloud_evidence_v1"
      || answer.answerLevel === "risk_control" || answer.answerLevel === "out_of_scope";
  }

  function arrange() {
    const view = currentView();
    el.block.dataset.view = view;
    const answer = view === "answer" ? lastRenderedBackendAnswer : null;
    const engineOnly = view === "engine" ? preparedOnlyResult.engineRepro : null;
    const key = answer || engineOnly;
    if (key && (rendered.key !== key || rendered.locale !== selectedUiLocale)) {
      if (answer) {
        renderAnswer(answer);
      } else {
        el.ragConclusion.replaceChildren();
        el.ragRest.replaceChildren();
        renderEngine(engineOnly.concise, engineOnly);
      }
      rendered = { key, locale: selectedUiLocale };
    } else if (!key && rendered.key) {
      for (const node of [el.ragConclusion, el.ragRest, el.engineConclusion, el.engineRest, el.engineStatus, el.engineMeta]) {
        node.replaceChildren();
      }
      rendered = { key: null, locale: "" };
    }

    const isAnswer = view === "answer";
    setHidden(el.ragRow, view === "engine");
    setHidden(el.ragConclusion, !isAnswer);
    setHidden(ui.verdictBody, isAnswer || view === "engine");
    const routine = ROUTINE_TITLES[answer?.answerLevel];
    const routineTitle = Boolean(routine) && ui.verdictTitle.textContent === tr(routine);
    // a prepared result's paragraph starts with the same words as its title
    setHidden(ui.verdictTitle, !ui.verdictTitle.textContent.trim() || routineTitle || view === "prepared");
    // The steps line of a state that is not an answer ("请稍后重试…", "本次只准备材料并运行 ygopro 引擎复现…")
    // explains that state, so it is shown with it instead of under 理由与引用.
    const steps = view === "message" || view === "engine" ? stepsText() : "";
    setText(el.resultNote, view === "message" ? steps : "");
    setHidden(el.resultNote, !(view === "message" && steps));
    setText(el.engineNote, view === "engine" ? steps : "");
    setHidden(el.engineNote, !(view === "engine" && steps));
    // 依据 goes in front of an answer's basis only; an error or a prepared result shows its line as it is
    setHidden(el.basisLabel, !isAnswer);
    setHidden(el.ragMeta, !ui.rulingBasisText.textContent.trim());
    const engineShown = (isAnswer || view === "engine")
      && (el.engineConclusion.childNodes.length > 0 || el.engineStatus.textContent !== "");
    setHidden(el.engineRow, !engineShown);

    // The stage list with its timings is the progress while a question runs (and shows where a failed one
    // stopped); for an answer it is kept under 理由与引用 › 用时.
    const timing = ui.pipelineTimingPanel;
    if (isAnswer) {
      if (timing.parentNode !== el.timingBlock) el.timingBlock.appendChild(timing);
    } else if (timing.parentNode !== el.ragBody) {
      el.ragBody.insertBefore(timing, el.resultNote);
    }
    setHidden(el.timingBlock, !isAnswer || timing.hidden);
    // a request that failed before any stage started has nothing to show in the stage list
    const started = Boolean(ui.pipelineStageList.querySelector(".is-done, .is-current, .is-failed"));
    const idle = view === "message" && !started ? "true" : "";
    if ((timing.dataset.idle || "") !== idle) timing.dataset.idle = idle;
    // 在 GitHub 反馈这个回答 (app.js appends it to the result block) goes with the reasons.
    const feedback = ui.verdictBlock.querySelector(":scope > .feedback-panel");
    if (feedback) el.reasonBody.appendChild(feedback);

    const showReason = isAnswer;
    const showEngine = (engineShown && el.engineRest.childNodes.length > 0) || !ui.simulationPanel.hidden;
    const showCards = !ui.cardPanel.hidden;
    const showSources = !ui.evidencePackagePanel.hidden || !ui.sourceTrace.hidden;
    setHidden(el.reasonDetails, !showReason);
    setHidden(el.engineDetails, !showEngine);
    setHidden(el.cardDetails, !showCards);
    setHidden(el.sourceDetails, !showSources);
    setHidden(el.moreRow, !(showReason || showEngine || showCards || showSources));
    setText(el.cardCount, showCards && visibleCards.length ? String(visibleCards.length) : "");
    const sourceItems = ui.sourcesList.querySelectorAll(".source-item").length;
    setText(el.sourceCount, showSources && sourceItems ? String(sourceItems) : "");
    // the summary already says 资料来源; another title ("已找到的资料（5 条）· 正在生成答案") is shown
    setHidden(ui.sourcesTitle, ui.sourcesTitle.textContent === tr("资料来源"));
    // the summary shows the number of cards; other card notes ("待确认卡名：…", "读取资料中") stay
    setHidden(ui.cardStatus, /^\d+ 张$/u.test(ui.cardStatus.textContent.trim()));

    // 仅准备证据包: the prepared evidence and its download are what the reader asked for, so 资料来源 opens.
    if (view === "prepared" && showSources && sourcesOpenedFor !== preparedOnlyResult) {
      sourcesOpenedFor = preparedOnlyResult;
      el.sourceDetails.open = true;
    }
    if (view === "pending" && previousView !== "pending") revealResult();
    previousView = view;
  }

  function renderAnswer(answer) {
    const { main, engine } = splitAnswerText(answer);
    const nodes = blocks(main || (answer.shortAnswer ? "" : "当前无法给出可靠分析。"), buildSourceLinkMap(answer.usedEvidence));
    el.ragConclusion.replaceChildren(...takeLead(nodes));
    el.ragRest.replaceChildren(...nodes);
    renderEngine(engine, answer.engineRepro);
  }

  // The backend appends the engine section to the answer text (engineRepro/session.mjs) and returns the same
  // text as engineRepro.concise; a supplementary-search note may follow it. An answer without that field (one
  // stored before it was returned) is split at the section's first line.
  function splitAnswerText(answer) {
    const text = String(answer.shortAnswer || "").replace(/\r\n?/gu, "\n");
    const concise = typeof answer.engineRepro?.concise === "string"
      ? answer.engineRepro.concise.replace(/\r\n?/gu, "\n").trim() : "";
    if (concise) {
      const at = text.indexOf(concise);
      if (at >= 0) return { main: `${text.slice(0, at)}\n\n${text.slice(at + concise.length)}`.trim(), engine: concise };
      return { main: text.trim(), engine: concise };
    }
    const header = text.search(/(^|\n)【ygopro 引擎复现/u);
    if (header >= 0) return { main: text.slice(0, header).trim(), engine: text.slice(header).trim() };
    return { main: text.trim(), engine: "" };
  }

  function renderEngine(text, engineRepro) {
    const nodes = text ? blocks(text) : [];
    let status = "";
    if (nodes[0]?.nodeName === "P" && ENGINE_HEADER.test(nodes[0].textContent)) {
      const rest = nodes.shift().textContent.replace(ENGINE_HEADER, "").trim();
      // "【ygopro 引擎复现（实验性）】已复现"; a one-line section (a daily limit) has a sentence there instead
      if (rest.length <= 8 && !/[。.!！]/u.test(rest)) status = rest;
      else nodes.unshift(Object.assign(document.createElement("p"), { textContent: rest }));
    }
    const disclaimerAt = nodes.findIndex((node) => node.textContent.trim() === ENGINE_DISCLAIMER);
    if (disclaimerAt >= 0) nodes.splice(disclaimerAt, 1);
    const lead = takeLead(nodes);
    // the row says it is the engine's result, so a leading "结论：" is not repeated
    if (lead[0]) dropLeadingText(lead[0], /^\s*结论[：:]\s*/u);
    // and 引擎里的实际情况 is the name of the toggle the rest goes under
    if (nodes[0]?.nodeName === "P" && nodes[0].textContent.trim() === ENGINE_EVIDENCE_LEAD) nodes.shift();
    el.engineConclusion.replaceChildren(...lead);
    el.engineRest.replaceChildren(...nodes);
    if (engineRepro) renderEngineReproReplay(el.engineRest, engineRepro);
    el.engineStatus.textContent = status ? tr(status) : "";
    el.engineMeta.textContent = [tr(ENGINE_META), disclaimerAt >= 0 ? tr(ENGINE_DISCLAIMER) : ""]
      .filter(Boolean).join(selectedUiLocale === "en" ? " " : "");
  }

  function blocks(text, links = []) {
    const scratch = document.createElement("div");
    renderMarkdown(scratch, text, links);
    return [...scratch.childNodes];
  }

  // The row shows the first block. A heading takes the block under it along, and a line that introduces a
  // list ("…：") takes the list.
  function takeLead(nodes) {
    const lead = [];
    while (nodes.length) {
      const node = nodes.shift();
      lead.push(node);
      const next = nodes[0];
      if (!next) break;
      if (/^H[1-6]$/u.test(node.nodeName)) continue;
      if (node.nodeName === "P" && /[：:]\s*$/u.test(node.textContent) && /^[OU]L$/u.test(next.nodeName)) continue;
      break;
    }
    return lead;
  }

  function dropLeadingText(node, pattern) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.nodeValue.trim()) continue;
      text.nodeValue = text.nodeValue.replace(pattern, "");
      return;
    }
  }

  function stepsText() {
    return [...ui.stepsList.children].map((item) => item.textContent.trim()).filter(Boolean).join(" ");
  }

  // After 查询 the progress is below the question; bring it into view when it starts out of sight (phones).
  function revealResult() {
    if (el.ragRow.getBoundingClientRect().top < window.innerHeight * 0.7) return;
    el.ragRow.scrollIntoView({ block: "start", behavior: reducedMotion.matches ? "auto" : "smooth" });
  }

  function setHidden(node, hidden) {
    if (node.hidden !== hidden) node.hidden = hidden;
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  // Changes this file makes itself (its own containers, the hidden attributes it sets) do not run it again.
  const owned = [el.ragConclusion, el.ragRest, el.engineConclusion, el.engineRest, el.engineStatus, el.engineMeta,
    el.engineNote, el.resultNote, el.cardCount, el.sourceCount];
  const toggled = new Set([...owned, el.ragRow, el.engineRow, el.moreRow, el.reasonDetails, el.engineDetails,
    el.cardDetails, el.sourceDetails, el.timingBlock, el.ragMeta, el.basisLabel, ui.verdictBody, ui.verdictTitle,
    ui.sourcesTitle, ui.cardStatus]);
  const madeByLayout = (record) => (record.type === "attributes"
    ? toggled.has(record.target)
    : owned.some((node) => node.contains(record.target)));
  new MutationObserver((records) => {
    if (records.every(madeByLayout)) return;
    arrange();
    sizeQuestionBox();
  }).observe(ui.resultGrid, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  arrange();

  function growQuestionBox() {
    const box = ui.questionInput;
    if (!box || window.CSS?.supports?.("field-sizing", "content")) return;
    box.addEventListener("input", sizeQuestionBox);
    ui.clearButton?.addEventListener("click", sizeQuestionBox);
    window.addEventListener("resize", sizeQuestionBox);
    sizeQuestionBox();
  }

  // Also run after app.js changes the result area: an answer opened from its link fills the box
  // itself, which fires no input event.
  function sizeQuestionBox() {
    const box = ui.questionInput;
    if (!box || window.CSS?.supports?.("field-sizing", "content")) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`;
  }
})();
