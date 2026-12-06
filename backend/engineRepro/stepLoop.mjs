// Answering the engine one decision at a time (2026-12-04).
//
// A plan written in one go has to predict every question the engine will ask; most failed reproductions were
// a prediction that did not match (which prompt form, which description number, in how many prompts a list of
// cards is asked for). Here the order is turned round for everything the plan did not get right: the replay
// reports the decision it stopped at with all its options (ocg-sim-core result.pending), the model answers
// that one decision by option number, and the replay goes on (actions.answers / ask_optional).
//
// What stays as it was: the first call still writes the board and the steps it intends. Every sentence of the
// section is still written from the engine's records; the model only chooses options and says which decision
// or card to report.
//
// The model always sees what the engine made of its plan (2026-12-04 evening; the owner: "最大程度做到我想要的
// 效果…让LLM控制引擎看结果"). Until then a plan that ran through with its check points settled was never shown
// to the model again: of 170 stored plans, 123 ended without the model that controls the engine having seen
// anything the engine did. Now every branch whose replay ran is shown to it once — the engine's account, the
// board as it stands, and every choice the replay made without asking anybody (the activations it let pass,
// with each moment they were possible; the zones it took) — and the model says that this is what the question
// asks about, goes on acting, or goes back to a decision. How far it gets is bounded by the time limit of the
// whole reproduction (reproduce.mjs DEFAULT_TIME_LIMIT_MS, one minute), not by a count of answers.
import { branchOutcome, probeResult } from "./aggregate.mjs";

// maxTurns: answers per question (all its branches together). maxMs: the time those calls may take in all
// (summed over branches that are answered side by side). callTimeoutMs: one call (the reproduction's time limit
// shortens it to what is left). maxOutput covers the reply and the model's reasoning before it.
// (1600, the planner's own allowance: a reply cut off by its reasoning cannot be read, and ends the answering.)
// What ends the answering in practice is the time limit of the reproduction (one minute): after the plan there
// is time for a look and a few answers, so the counts here are only a backstop.
export const DEFAULT_STEPPER = Object.freeze({ enabled: true, maxTurns: 20, maxOutput: 1600, maxMs: 240_000, callTimeoutMs: 45_000 });

/** ENGINE_REPRO_STEPS=off switches the answering off (the planner is then sent its instructions as they were);
 *  ENGINE_REPRO_STEP_MAX_TURNS (1–40) and ENGINE_REPRO_STEP_MAX_MS (5000–240000) bound it. */
export function stepperFromEnv(env = {}) {
  const turns = Number(env.ENGINE_REPRO_STEP_MAX_TURNS);
  const ms = Number(env.ENGINE_REPRO_STEP_MAX_MS);
  return { ...DEFAULT_STEPPER,
    enabled: !/^(?:0|false|no|off)$/iu.test(String(env.ENGINE_REPRO_STEPS ?? "").trim()),
    maxTurns: Number.isSafeInteger(turns) && turns >= 1 && turns <= 40 ? turns : DEFAULT_STEPPER.maxTurns,
    maxMs: Number.isSafeInteger(ms) && ms >= 5000 && ms <= 240_000 ? ms : DEFAULT_STEPPER.maxMs };
}

const KIND_ZH = Object.freeze({
  idle: "选择行动", battle: "选择战斗阶段的行动", chain: "选择发动哪个效果", effect_yn: "是否发动效果",
  yesno: "是 / 否", select_option: "选择一个选项", select_card: "选卡", select_tribute: "选要解放的卡",
  select_unselect: "逐张选卡", select_sum: "按数值合计选卡", select_place: "选区域", select_disfield: "选区域",
  select_position: "选表示形式", select_counter: "分配指示物", sort_card: "排列顺序", announce_race: "宣言种族",
  announce_attrib: "宣言属性", announce_card: "宣言卡名", announce_number: "宣言数字", rps: "猜拳",
});
const CMD_ZH = Object.freeze({
  summon: "通常召唤", spsummon: "特殊召唤", mset: "盖放怪兽", sset: "盖放魔法陷阱", repos: "改变表示形式",
  activate: "发动", chain: "发动", attack: "攻击", card: "", counter: "",
  to_bp: "进入战斗阶段", to_m2: "进入主要阶段2", to_ep: "结束回合", shuffle: "洗切手卡", yes: "是", no: "否",
});
const ZONE_ZH = Object.freeze({ hand: "手卡", deck: "卡组", grave: "墓地", removed: "除外区", extra: "额外卡组",
  mzone: "怪兽区", szone: "魔法与陷阱区", fzone: "场地区", pzone: "灵摆区", overlay: "超量素材" });
const POSITION_ZH = Object.freeze({ faceup_attack: "表侧攻击", faceup_defense: "表侧守备", facedown_defense: "里侧守备",
  facedown_attack: "里侧攻击" });
const RESULT_ZH = Object.freeze({ present: "已经看到", present_auto: "已经看到", present_chosen: "已经看到",
  absent: "观察完了，没有出现", not_reached: "还没走到", incomplete: "还没看到（观察没结束）" });
const who = (player) => (player === 0 ? "P0（我方）" : player === 1 ? "P1（对方）" : "玩家");

export const STEP_INSTRUCTIONS = [
  "你在操作 ygopro 引擎复现一道游戏王裁定题。局面和计划里的操作已经在引擎里跑过：引擎实际跑出的过程、现在的场面、",
  "等回答的决定都在下面。你看着引擎的实际结果来控制它：每次回答一个决定（或者说明已经看完），引擎接着往下走，",
  "再停下来时会把新的结果再给你看。",
  "P0 是提问的一方（我方），P1 是对方。两边的决定都由你回答，按题目设想的情况去选；不要替题目改条件。",
  "",
  "先看结果，再决定做什么。对照题目，把“引擎里到目前为止的情况”从头看一遍：题目设想的每一件事（谁在什么时点发动了什么、",
  "选了谁、放在哪里）是不是都真的发生了；题目问的那件事，是不是已经能从过程和“现在的场面”里看到。",
  "- 都是：写 {\"done\": true}。",
  "- 题目里的某个动作还没做，或者题目问的处理还没出现：回答现在等着的决定，把它做出来。",
  "- 前面某一步和题目不一致（“程序替你做的决定”里的任何一条也算）：用 at 回到那个决定重新选。",
  "- 局面本身摆得不对：写 rebuild 和 why。",
  "",
  "只输出一个 JSON 对象，不要别的文字。最简单的回答：{\"answer\": 0}",
  "字段：",
  "- \"answer\"：选项编号，照“选项”里写的编号。要选多张卡写数组，如 [0,2]。可以不发动的窗口写 \"pass\" 表示不发动。",
  "  宣言数值写 {\"value\": n}；逐张选卡选完了写 {\"finish\": true}。",
  "- \"at\"（可省）：要回答的决定的编号。省略就是回答现在停着的那个；写更早的编号 = 回到那个决定重新选",
  "  （它和它之后的回答、计划步骤都作废）。编号见“已经做过的决定”和“程序替你做的决定”。只写 at 不写 answer：",
  "  回到那个决定停下，下一次把它的全部选项列给你再选（前面某一步选错了、想换一种做法时用）。",
  "- \"note\": true（可省）：把这次回答的这个决定记进结果，连同它当时的全部选项。题目问的就是“这里会不会这样问”",
  "  “这时能不能选到某张卡 / 能不能这样做”时用。只记下现在停着的决定、不回答它：{\"note\": true, \"done\": true}。",
  "- \"watch\": [卡号, …]（可省，最多 3 张）：处理完之后报告这些卡在哪里、是什么状态。题目问“之后会怎样”时用。",
  "- \"lp\": true（可省）：处理完之后报告双方的基本分。题目问伤害、基本分时用。",
  "- \"drop\": [检查点编号, …]（可省）：作废写错了的检查点（例如它写的编号和引擎实际问的不一样，而正确的那一问你已经用 note 记下）。",
  "- \"skip_step\": true（可省）：原计划里对不上的那一步不要了，其余步骤照旧接着走。\"skip_rest\": true：原计划还没执行的步骤都不要了，",
  "  之后由你一步步答。这两个可以单独写、不带 answer：引擎会用剩下的计划重新走到下一个停顿。",
  "- \"skip_optional\": true（可省）：之后“可以发动也可以不发动”的窗口不用再问，一律不发动。",
  "- \"last\": true（可省）：这次回答之后就没有别的要做了。处理完、引擎回到“选择行动”时直接出结果，不再问你。",
  "  不写 last：处理完回到“选择行动”时会再问你一次，你可以接着操作（发动别的效果、进入战斗阶段……），或写 done。",
  "  整个复现有时间限制，每多问一次要用掉几秒：这次回答之后的处理你有把握，就写 last；拿不准才留到看了结果再写 done。",
  "- \"done\": true：不用再往下走了，就按现在看到的出结果（这时不写 answer）。",
  "- \"rebuild\": true：局面本身摆错了、怎么选都走不到题目的情况，需要重写整个计划（这时不写 answer）。",
  "  同时用 \"why\" 写一句原因：是哪张卡、哪个条件让题目的情况出不来，该换成什么。重写时会照这句改。",
  "- \"unassume\": [编号, …]、\"assume\": \"一句话\"（可省）：你改了做法（回到前面重选、去掉计划的步骤自己操作），使“计划写的假设”里",
  "  某一条不再成立时，用 unassume 去掉那一条，用 assume 补一句现在的做法（不超过 40 字）。假设会原样显示给读者，不能留着不成立的话。",
  "",
  "怎么用：",
  "- 引擎问到的正是题目关心的那一句：写 note。想让读者看到选了之后的实际结果，就回答它，并用 watch 点名要看的卡。",
  "- 选项里没有题目想做的事，说明引擎此时不允许这样做，这可能就是题目的答案：用 note 记下这个决定（选项列表会被报告）。",
  "- 和题目无关的询问，按不影响题目的方式回答（通常是不发动、取默认的位置或表示形式）。",
  "- 要看的东西已经看到、之后的处理题目不关心：写 done。",
  "- 题目需要的发动机会始终没有出现：先看“涉及的卡”里场上各卡的卡文，是不是其中一张挡住了它、或缺了发动条件。是，就写 rebuild 和 why。",
  "- “程序替你做的决定”是回放没有问任何人就定下来的：没有发动的效果（列出了它每一个可以发动的时点），和取了第一个可用格子的位置。",
  "  题目设想的情况里本来就是这样，不用管。题目需要其中一个效果在某个时点发动，用 at 写那个时点的编号去发动它；",
  "  位置对题目有影响（同一纵列、连接标记指向的格子、额外怪兽区域等），用 at 回到那个决定重选。",
  "- “写计划时没有看过卡文的卡”：对照“涉及的卡”里的卡文确认，它在这局里起的作用和计划设想的一样，自身的效果也没有妨碍",
  "  题目要看的处理。不是这样就写 rebuild 和 why。",
].join("\n");

// The decision a replay stopped at without an answer: { required, decision } | null (the duel is over),
// or undefined for an engine that does not report it (before ocg-sim-core 2026-12-04: no stepping then).
export function pendingOf(engine) {
  if (!engine || typeof engine !== "object" || !Object.hasOwn(engine, "pending")) return undefined;
  const pending = engine.pending;
  return pending && typeof pending === "object" && pending.decision && typeof pending.decision === "object" ? pending : null;
}

// Nothing is in progress: the engine asks for the next action of the turn.
export function atRest(decision) {
  return ["idle", "battle"].includes(decision?.kind) && !decision.in_activation && !decision.in_resolution
    && !(decision.chain_links > 0);
}

// Failures that leave a decision to answer; anything else (the engine broke off, the board was refused, a
// step's named effect did not match) is for the rewrite.
const STEPPABLE = new Set(["required_decision_pending", "not_found", "not_unique", "bad_step", "bad_answer",
  "probe_not_reached", "probe_interval_incomplete"]);

/** Whether this branch gets another answer: a mechanical test on the engine's result, not on the question. */
export function wantsTurn(branch, pointsAtSomething = () => true) {
  const engine = branch?.engine;
  const pending = pendingOf(engine);
  // a branch that ended its answering (done, asked for a rewrite, or was stopped) is not asked again; a
  // rewritten branch is a new one. An engine without the step interface (undefined) is never asked.
  if (pending === undefined || branch.stepDone || branch.stepRebuild || branch.stepStopped) return false;
  if (engine.status === "invalid_input") return false;
  const reason = engine.failure?.reason;
  if (reason && !STEPPABLE.has(reason)) return false;
  // The duel ended during the replay: no decision is left to answer, but what happened is still the model's to
  // look at (it says so, goes back to a decision, or calls the board wrong) — once for the plan's own run, and
  // once more when an answer of its own ended the duel.
  if (pending === null) return Boolean(branch.stepConfirm && !branch.stepConfirm.asked) || branch.stepAsk === true;
  // the model is driving (it answered a decision without saying that was the last one, or went back to a
  // decision to see its options): what comes next is its to choose
  if (branch.stepAsk) return true;
  // the plan's own run has something for the model to confirm, and it has not been shown it yet
  if (branch.stepConfirm && !branch.stepConfirm.asked) return true;
  // otherwise only while something is open: a decision nobody answered, a step that did not fit, a check point
  // not reached, nothing named to look at
  if (!branchOutcome(branch).ok || !pointsAtSomething(branch)) return true;
  // The replay ended, as planned, at a check point's own question in the middle of a processing. That is a
  // complete result. Cards or life points the branch also wants reported are read once the processing is
  // over, and that takes an answer to the question.
  return !atRest(pending.decision) && (branch.resultCards?.length > 0 || branch.resultLp === true);
}

function placeText(option) {
  if (!option.from) return "";
  const side = option.controller === 0 ? "P0 " : option.controller === 1 ? "P1 " : "";
  const seq = Number.isSafeInteger(option.seq) && ["mzone", "szone", "pzone"].includes(option.from) ? `[${option.seq}]` : "";
  return `${side}${ZONE_ZH[option.from] || option.from}${seq}`;
}

/** One option of a decision in words; never empty, so that every id shown can be chosen. */
export function optionWords(option, names = new Map()) {
  if (!option || typeof option !== "object") return "?";
  if (option.cmd === "position") return POSITION_ZH[option.position] || String(option.position);
  if (option.cmd === "place") {
    const place = option.place || {};
    return `${place.player === 0 ? "P0" : "P1"} 的${ZONE_ZH[place.zone] || place.zone}[${place.seq}]`;
  }
  if (option.cmd === "option") return option.desc_text || `选项 ${option.option}`;
  const name = option.name || names.get(Number(option.card)) || (option.card ? `卡号 ${option.card}` : "");
  if (!name) return CMD_ZH[option.cmd] || JSON.stringify(option);
  const verb = CMD_ZH[option.cmd] ?? "";
  const place = placeText(option);
  const effect = typeof option.desc_text === "string" && option.desc_text ? `，效果：${option.desc_text}` : "";
  const extra = Number.isSafeInteger(option.param) ? `，数值 ${option.param}` : "";
  const facing = option.position && POSITION_ZH[option.position] ? `，${POSITION_ZH[option.position]}` : "";
  const details = place || effect || extra || facing ? `（${[place, facing.slice(1), effect.slice(1), extra.slice(1)].filter(Boolean).join("，")}）` : "";
  // "攻击「X」" would read as attacking X: the card named is the one that attacks
  if (option.cmd === "attack") return `以「${name}」${details}攻击`;
  return `${verb}「${name}」${details}`;
}

// What the engine told the player this selection is for ("请选择要丢弃的手卡"): the selection message sent
// before the prompt (ygopro HINT_SELECTMSG, hint_type 3). The engine keeps the last hint of any type; another
// type ("准备阶段中"), or any hint before an action choice, a chain window or a yes/no question, is from
// something earlier.
const HINTED_KINDS = new Set(["select_card", "select_tribute", "select_unselect", "select_sum", "select_place",
  "select_disfield", "select_position", "select_counter", "sort_card", "announce_race", "announce_attrib",
  "announce_card", "announce_number"]);
export function selectionHint(decision) {
  const text = HINTED_KINDS.has(decision?.kind) && decision.hint?.hint_type === 3 && typeof decision.hint.text === "string"
    ? decision.hint.text.trim() : "";
  return text || null;
}

function questionText(decision) {
  const text = typeof decision.desc_text === "string" ? decision.desc_text.trim() : "";
  const name = decision.card?.name || "";
  if (decision.kind === "effect_yn" && decision.activation_offer) return `是否发动「${name}」的效果`;
  if ((decision.kind === "effect_yn" || decision.kind === "yesno") && text) {
    return `被询问「${text.replaceAll("[%ls]", name).replaceAll("%ls", name)}」`;
  }
  if (decision.kind === "select_option" && text) return `选择一个选项（${text}）`;
  const hint = selectionHint(decision);
  return `${KIND_ZH[decision.kind] || decision.kind}${hint ? `（引擎的提示：${hint}）` : ""}`;
}

/** The decision in words: who is asked what, with every option under its id. */
export function decisionWords(decision, names = new Map()) {
  const lines = [`  ${who(decision.player)}：${questionText(decision)}`];
  const limits = [];
  if (Number.isSafeInteger(decision.min) && Number.isSafeInteger(decision.max)) {
    limits.push(decision.min === decision.max ? `选 ${decision.min} 张` : `选 ${decision.min}–${decision.max} 张`);
  }
  if (decision.kind === "select_sum" && decision.sum !== undefined) limits.push(`合计要等于 ${decision.sum}`);
  if (decision.finishable) limits.push("可以写 {\"finish\": true} 结束选择");
  if (decision.cancelable) limits.push("可以写 {\"cancel\": true} 取消");
  if (Array.isArray(decision.values)) limits.push(`可宣言的数值：${decision.values.join("、")}（写 {"value": n}）`);
  if (limits.length) lines.push(`  要求：${limits.join("；")}`);
  const options = Array.isArray(decision.options) ? decision.options : [];
  if (options.length) lines.push(`  选项：${options.map((o) => `${o.id} = ${optionWords(o, names)}`).join("；")}`);
  if (decision.passable) lines.push("  也可以不发动：写 \"pass\"");
  return lines.join("\n");
}

// The windows the replay passed without a step or an answer although their player could have activated
// something, after the last decision a step or an answer took.
export function skippedChances(engine) {
  const records = Array.isArray(engine?.decisions) ? engine.decisions : [];
  let last = -1;
  records.forEach((r, i) => { if (r?.by === "setup" || r?.by === "answer") last = i; });
  return records.slice(last + 1).filter((r) => r?.by === "pass"
    && (r.decision?.kind === "effect_yn" || (r.decision?.options || []).length > 0)).map((r) => r.decision);
}

// Of those, the ones no check point of the plan was looking at. A window in which a check point found its
// target is one the plan knew of and chose to leave (it asks whether that activation is possible there).
export function unwatchedChances(engine) {
  const watched = new Set((Array.isArray(engine?.probes) ? engine.probes : [])
    .flatMap((probe) => (Array.isArray(probe?.windows) ? probe.windows : []).filter((w) => w?.contains_target === true).map((w) => w.decision)));
  return skippedChances(engine).filter((decision) => !watched.has(decision.index));
}

// What a decision record chose, in words.
function choiceWords(record, names) {
  const options = Array.isArray(record.decision?.options) ? record.decision.options : [];
  const choice = record.choice;
  if (choice === "pass") return "不发动";
  if (choice === "decline") return "不发动（计划写的）";
  if (Array.isArray(choice)) {
    const picked = options.find((o) => o.id === choice[0]);
    if (picked?.cmd === "yes" || picked?.answer === true) return "是";
    if (picked?.cmd === "no" || picked?.answer === false) return "否";
    return choice.map((id) => optionWords(options.find((o) => o.id === id) ?? options[id], names)).join("、") || "（没有选）";
  }
  if (choice && typeof choice === "object") {
    if (choice.finish) return "结束选择";
    if (choice.cancel) return "取消";
    if (choice.value !== undefined) return `宣言 ${choice.value}`;
  }
  return JSON.stringify(choice);
}

// The decisions this replay has answered, with the numbers `at` takes. A place the engine took by itself
// (no step named one) lists its options here, since the replay never stops at it.
const BY_ZH = { setup: (r) => `计划第 ${r.step + 1} 步`, answer: () => "你的回答", auto: () => "引擎自动取的第一个" };
/** `by`: whose decisions to list ("setup" a plan step, "answer" the model, "auto" a zone the replay took). */
export function madeDecisions(engine, names = new Map(), by = ["setup", "answer", "auto"]) {
  return (Array.isArray(engine?.decisions) ? engine.decisions : [])
    .filter((r) => by.includes(r?.by) && BY_ZH[r.by] && Number.isSafeInteger(r.decision?.index) && r.choice !== "decline")
    .map((r) => {
      const d = r.decision;
      const options = r.by === "auto" && Array.isArray(d.options) && d.options.length > 1
        ? `；全部选项：${d.options.map((o) => `${o.id} = ${optionWords(o, names)}`).join("；")}` : "";
      const card = r.by === "auto" && (d.card?.name || names.get(Number(d.card?.card))) ? `「${d.card.name || names.get(Number(d.card.card))}」` : "";
      return `  第 ${d.index} 个：${who(d.player)}${card}${questionText(d)} → ${choiceWords(r, names)}（${BY_ZH[r.by](r)}${options}）`;
    });
}

const PHASE_ZH = Object.freeze({ draw: "抽卡阶段", standby: "准备阶段", main1: "主要阶段1", battle_start: "战斗阶段开始",
  battle_step: "战斗步骤", damage: "伤害步骤", damage_calc: "伤害计算", battle: "战斗阶段", main2: "主要阶段2", end: "结束阶段" });
// When a window was: whose turn, the timing the engine names (or the phase), and the chain it stood on.
function whenWords(d) {
  const timing = typeof d.timing?.text === "string" && d.timing.text.trim() ? d.timing.text.trim() : PHASE_ZH[d.phase] || "";
  const turn = d.turn_player === 0 || d.turn_player === 1 ? `P${d.turn_player} 回合` : "";
  const chain = d.chain_links > 0 ? `连锁 ${d.chain_links} 之后` : d.after_chain_end ? "连锁处理完之后" : "";
  return [turn, timing, chain].filter(Boolean).join("·") || "?";
}

/**
 * Every activation the replay let pass without a step or an answer, over the whole run: one entry per effect
 * (card, controller, description number), with each window it was offered in and the decisions at which a step
 * or an answer did activate it. A yes/no offer the replay declined ("是否发动…的效果") is one too.
 * [{ player, option, windows: [decision], taken: [index] }], the effects never activated first.
 */
export function passedChances(engine) {
  const records = Array.isArray(engine?.decisions) ? engine.decisions : [];
  const keyOf = (player, o) => `${o.controller ?? player}:${o.card}:${o.desc ?? ""}`;
  const groups = new Map();
  const taken = new Map();
  const take = (player, o, index) => {
    if (!o?.card) return;
    const key = keyOf(player, o);
    taken.set(key, [...(taken.get(key) || []), index]);
  };
  for (const r of records) {
    const d = r?.decision;
    if (!d || !Number.isSafeInteger(d.index)) continue;
    // (the text of such an offer is the engine's general question, not a description of the effect)
    const offer = d.kind === "effect_yn" && d.card?.card ? { ...d.card, desc: d.desc, desc_text: null, cmd: "activate" } : null;
    if ((r.by === "setup" || r.by === "answer") && Array.isArray(r.choice)) {
      const picked = (Array.isArray(d.options) ? d.options : []).filter((o) => r.choice.includes(o.id));
      if (offer) { if (picked.some((o) => o.cmd === "yes" || o.answer === true)) take(d.player, offer, d.index); }
      else for (const o of picked) if (o.cmd === "chain" || o.cmd === "activate") take(d.player, o, d.index);
      continue;
    }
    if (r.by !== "pass") continue;
    const offered = offer ? [offer] : (Array.isArray(d.options) ? d.options : []).filter((o) => o?.card);
    for (const o of offered) {
      const key = keyOf(d.player, o);
      if (!groups.has(key)) groups.set(key, { key, player: d.player, option: o, windows: [] });
      groups.get(key).windows.push(d);
    }
  }
  const out = [...groups.values()].map(({ key, ...group }) => ({ ...group, taken: taken.get(key) || [] }));
  return [...out.filter((g) => !g.taken.length), ...out.filter((g) => g.taken.length)];
}

const PASSED_SHOWN = 12;
const WINDOWS_SHOWN = 8;
// `watched`: decision number -> the check point (1-based) that found what it was looking for in that window:
// the plan knew of the window and only wanted to see that the activation is possible there.
function passedWords(group, names, watched = new Map()) {
  const shown = group.windows.slice(0, WINDOWS_SHOWN).map((d) =>
    `第 ${d.index} 个（${whenWords(d)}${watched.has(d.index) ? `；检查点 ${watched.get(d.index)} 看的就是这里` : ""}）`);
  const more = group.windows.length > WINDOWS_SHOWN ? ` 等共 ${group.windows.length} 个时点` : "";
  const fate = group.taken.length ? `后来在第 ${group.taken.join("、")} 个决定发动了` : "整个过程中没有发动过";
  return `  ${who(group.player)}可以${optionWords({ ...group.option, cmd: "activate" }, names)}，${fate}。没有发动的时点：${shown.join("、")}${more}`;
}

const FACE_ZH = Object.freeze({ ...POSITION_ZH, faceup: "表侧", facedown: "里侧" });
function boardCardWords(entry, zone, names) {
  const printed = entry.name || names.get(Number(entry.card)) || `卡号 ${entry.card}`;
  const name = entry.name_now || printed;
  const bits = [];
  // a card whose name an effect has changed: the options of a decision still call it by its own name
  if (name !== printed) bits.push(`原卡名「${printed}」`);
  if ((zone === "mzone" || zone === "szone") && FACE_ZH[entry.position]) bits.push(FACE_ZH[entry.position]);
  // which way a card faces says something only where it is the exception: banished face-down, face-up in the Extra Deck
  if (zone === "removed" && String(entry.position).startsWith("facedown")) bits.push("里侧");
  if (zone === "extra" && String(entry.position).startsWith("faceup")) bits.push("表侧");
  if (zone === "mzone" && Number.isFinite(entry.attack)) bits.push(`攻 ${entry.attack}${Number.isFinite(entry.defense) ? ` / 守 ${entry.defense}` : ""}`);
  if (entry.disabled === true) bits.push("效果被无效");
  const counters = (Array.isArray(entry.counters) ? entry.counters : []).filter((c) => c?.count > 0)
    .map((c) => `${c.name || "指示物"}×${c.count}`);
  if (counters.length) bits.push(counters.join("、"));
  const materials = (Array.isArray(entry.overlay) ? entry.overlay : []).map((m) => m?.name || names.get(Number(m?.card ?? m))).filter(Boolean);
  if (materials.length) bits.push(`超量素材：${materials.join("、")}`);
  return `「${name}」${bits.length ? `（${bits.join("，")}）` : ""}`;
}

/** The board as the engine reports it now (result.state): every zone of both players, in words. */
export function boardText(engine, names = new Map()) {
  const players = engine?.state?.players;
  if (!players || typeof players !== "object") return "";
  const lines = [];
  for (const side of [0, 1]) {
    const p = players[side];
    if (!p || typeof p !== "object") continue;
    const parts = [`LP ${p.lp}`];
    const slots = (zone) => (Array.isArray(p[zone]) ? p[zone] : []).filter((entry) => entry && typeof entry === "object");
    for (const entry of slots("mzone")) parts.push(`${entry.seq >= 5 ? "额外怪兽区" : "怪兽区"}[${entry.seq}]：${boardCardWords(entry, "mzone", names)}`);
    for (const entry of slots("szone")) {
      // ygopro keeps the field zone at sequence 5 of the spell/trap zones
      parts.push(`${entry.seq === 5 ? "场地区" : `魔陷区[${entry.seq}]`}：${boardCardWords(entry, "szone", names)}`);
    }
    for (const [zone, label, full] of [["hand", "手卡", true], ["grave", "墓地", true], ["removed", "除外", true],
      ["extra", "额外卡组", true], ["deck", "卡组", false]]) {
      const cards = slots(zone);
      if (!cards.length) continue;
      parts.push(full ? `${label}：${cards.map((entry) => boardCardWords(entry, zone, names)).join("、")}` : `${label}：${cards.length} 张`);
    }
    lines.push(`  ${who(side)}：${parts.join("；")}`);
  }
  const state = engine.state;
  const turn = state.turn_player === 0 || state.turn_player === 1 ? `P${state.turn_player} 的回合` : "";
  const head = [Number.isSafeInteger(state.turn) ? `第 ${state.turn} 回合` : "", turn, PHASE_ZH[state.phase] || ""].filter(Boolean).join("，");
  return [head ? `  ${head}` : null, ...lines].filter(Boolean).join("\n");
}

// Whether a plan step has already answered a decision of this replay (a list of cards given over several
// prompts answers the first prompts before it runs short).
export function stepBegun(engine, step) {
  return Number.isSafeInteger(step) && (Array.isArray(engine?.decisions) ? engine.decisions : [])
    .some((record) => record?.by === "setup" && record.step === step && record.choice !== "decline");
}

// The stored plans' accounts are 800 characters at the median and 2,900 at most; a run the model went on with
// for many answers is longer, and what it has to see whole is the run it controls.
const HEAD_CHARS = 2400;
const WHY_CHARS = 300;
const MADE_SHOWN = 40;
const PLACED_SHOWN = 12;
const TAIL_CHARS = 5200;
// The engine's own account of the duel so far (board and events), with the middle cut out when it is long.
function replayText(engine) {
  const rendered = typeof engine?.rendered_zh === "string" ? engine.rendered_zh : "";
  const from = rendered.indexOf("局面：");
  const to = rendered.indexOf("结束时基本分");
  const body = (from >= 0 ? rendered.slice(from, to > from ? to : undefined) : rendered).trim();
  if (body.length <= HEAD_CHARS + TAIL_CHARS) return body;
  return `${body.slice(0, HEAD_CHARS)}\n  ……（中间省略）……\n${body.slice(-TAIL_CHARS)}`;
}

function probeWords(probe, index, result, names) {
  const target = probe?.target || {};
  const parts = [`${who(probe.player)}在第 ${probe.after} 步之后的「${KIND_ZH[probe.decision_kind] || probe.decision_kind}」`];
  if (Number.isSafeInteger(target.card)) parts.push(`卡「${names.get(target.card) || target.card}」`);
  if (target.cmd) parts.push(`动作 ${CMD_ZH[target.cmd] || target.cmd}`);
  if (Number.isSafeInteger(target.desc)) parts.push(`描述号 ${target.desc}`);
  if (probe.until) parts.push("一直看到这次连锁处理完");
  const state = RESULT_ZH[probeResult(result)] || "还没有结果";
  const seen = (Array.isArray(result?.same_card) ? result.same_card : [])
    .filter((x) => typeof x?.desc_text === "string" && x.desc_text)
    .map((x) => `「${x.desc_text.replaceAll("[%ls]", names.get(target.card) || "").replaceAll("%ls", names.get(target.card) || "")}」（描述号 ${x.desc}）`);
  const hint = seen.length && probeResult(result) !== "present"
    ? `；这张卡被问到过的是 ${[...new Set(seen)].slice(0, 3).join("、")}` : "";
  return `  ${index + 1}. ${parts.join("，")} —— ${state}${hint}`;
}

/**
 * What the model is shown for one answer: the question, the cards, the duel so far, the decision that waits.
 * `cardTexts`: [{ code, name, text }] of the cards of this branch (text only where the card data has one);
 * `problems`: why the previous answer was not used, if it was not. `assumptions`: the plan's own (shown to the
 * reader; the reply may drop one by its number here).
 */
export function stepFeedback({ question, branch, cardTexts = [], names = new Map(), turnsLeft = 0, problems = [], assumptions = [] }) {
  const engine = branch.engine;
  const pending = pendingOf(engine);
  const out = [`题目：${String(question || "").trim()}`];
  const looking = [branch.observe, branch.assumption ? `假设：${branch.assumption}` : null].filter(Boolean).join("；");
  if (looking) out.push(`这一支要看的：${looking}`);
  if (assumptions.length) out.push(`计划写的假设（会显示给读者）：${assumptions.map((text, i) => `${i + 1}. ${text}`).join("；")}`);
  if (cardTexts.length) {
    out.push("", "涉及的卡：");
    for (const card of cardTexts) if (card.text) out.push(`- ${card.name}（卡号 ${card.code}）：${card.text.replace(/\s*\r?\n\s*/g, " ").trim()}`);
    const plain = cardTexts.filter((card) => !card.text);
    if (plain.length) out.push(`- 没有效果或没有附卡文的卡：${plain.map((card) => `${card.name}（${card.code}）`).join("、")}`);
  }
  out.push("", "引擎里到目前为止的情况：", replayText(engine));
  const board = boardText(engine, names);
  if (board) out.push("", "现在的场面（引擎报告的实际状态）：", board);
  const made = madeDecisions(engine, names, ["setup", "answer"]);
  if (made.length) out.push("", "已经做过的决定（at 用这里的编号）：", ...made.slice(-MADE_SHOWN));
  // everything the replay settled without asking anybody: the model that controls the engine is shown all of it
  const placed = madeDecisions(engine, names, ["auto"]);
  const passed = passedChances(engine);
  if (placed.length || passed.length) {
    out.push("", "程序替你做的决定（回放没有问任何人；和题目不一致就用 at 写那个决定的编号回去重选）：");
    if (placed.length) out.push("  位置——计划没有写放在哪一格，取了第一个可用的：", ...placed.slice(-PLACED_SHOWN).map((line) => `  ${line}`));
    if (passed.length) {
      const watched = new Map();
      (Array.isArray(engine.probes) ? engine.probes : []).forEach((probe, i) => {
        for (const w of Array.isArray(probe?.windows) ? probe.windows : []) if (w?.contains_target === true && !watched.has(w.decision)) watched.set(w.decision, i + 1);
      });
      out.push("  没有发动的效果——下面每个时点都可以发动，回放一律没有发动：",
        ...passed.slice(0, PASSED_SHOWN).map((group) => `  ${passedWords(group, names, watched)}`));
      if (passed.length > PASSED_SHOWN) out.push(`    （另有 ${passed.length - PASSED_SHOWN} 个效果的机会没有列出）`);
    }
  }
  // cards with effects that the plan put into the duel without the planner having been shown their text
  // (pointed out once; reproduce.mjs prepareConfirm)
  const unseen = (!branch.stepUnseenShown && Array.isArray(branch.stepUnseen) ? branch.stepUnseen : [])
    .map((code) => names.get(code)).filter(Boolean);
  if (unseen.length) {
    out.push("", `写计划时没有给你看过卡文的卡：${unseen.join("、")}（卡文在上面“涉及的卡”里）。`
      + "对照卡文确认：它们在这局里起的作用和计划设想的一样，自身的效果也没有妨碍题目要看的处理。不是这样就写 rebuild 和 why。");
  }
  const failure = engine.failure || null;
  if (failure?.step_spec && ["not_found", "not_unique", "bad_step"].includes(failure.reason) && stepBegun(engine, failure.step)) {
    // a list of cards the engine asks for in several prompts: the step gave the cards it lists, the engine wants more
    out.push("", `原计划的这一步已经把它列出的卡选完了，但引擎还要接着选：${JSON.stringify(failure.step_spec)}。`
      + "直接回答现在这个决定就行，这一步不用去掉。");
  } else if (failure?.step_spec && ["not_found", "not_unique", "bad_step"].includes(failure.reason)) {
    const left = (branch.actions?.setup?.length || 0) - (Number(failure.step) || 0) - 1;
    out.push("", `原计划的下一步对不上现在这个决定：${JSON.stringify(failure.step_spec)}`
      + `${failure.detail ? `（${typeof failure.detail === "string" ? failure.detail : JSON.stringify(failure.detail)}）` : ""}`
      + `。它后面还有 ${Math.max(0, left)} 步没执行。回答现在这个决定之后，这一步会留着再试；确定不要它就写 skip_step。`);
  }
  if (failure?.reason === "bad_answer") {
    out.push("", `引擎没有接受上一次对这个决定的回答${failure.detail ? `（${typeof failure.detail === "string" ? failure.detail : JSON.stringify(failure.detail)}）` : ""}，请照下面的选项重新回答。`);
  }
  if (problems.length) out.push("", `上一次的回答没有被采用：${problems.join("；")}`);
  out.push("");
  // the first time a branch's own run is shown (reproduce.mjs prepareConfirm): nothing went wrong, the model looks
  if (branch.stepConfirm && !branch.stepConfirm.asked && !failure) {
    out.push(`计划的步骤已经跑完${!pending ? "，对局在过程中结束了" : atRest(pending.decision) ? "" : "，回放停在下面这个决定上"}。这一次是请你看结果：`
      + "照说明里“先看结果，再决定做什么”来判断。");
  }
  if (!pending) {
    out.push("对局已经结束（胜负见上面的过程），没有等回答的决定。看到的就是题目问的：写 {\"done\": true}；"
      + "前面某一步和题目不一致：用 at 写那个决定的编号回去重选；局面不对：写 rebuild 和 why。");
  }
  if (pending) {
    const d = pending.decision;
    const state = atRest(d) ? "现在没有处理在进行，引擎在等下一个行动" : pending.required ? "必须回答" : "可以发动，也可以不发动";
    out.push(`现在等回答的是第 ${d.index} 个决定（${state}）：`, decisionWords(d, names));
  }
  const probes = Array.isArray(branch.actions?.probes) ? branch.actions.probes : [];
  const results = Array.isArray(engine.probes) ? engine.probes : [];
  if (probes.length) {
    out.push("", "检查点（最初计划里要看的东西）：");
    probes.forEach((probe, i) => out.push(probeWords(probe, i, results[i], names)));
  }
  const watched = (Array.isArray(branch.resultCards) ? branch.resultCards : []).map((c) => names.get(c.card) || c.card);
  const noted = (Array.isArray(branch.noted) ? branch.noted : []).map((n) => `第 ${n.decision} 个决定`);
  out.push("", `处理完之后会报告的卡：${watched.length ? watched.join("、") : "（没有）"}`
    + `；基本分：${branch.resultLp === true ? "会报告" : "不报告"}`
    + `；已经记进结果的决定：${noted.length ? noted.join("、") : "（没有）"}`);
  out.push(turnsLeft > 1 ? `这道题还可以再回答 ${turnsLeft} 次。`
    : "这是这道题最后一次回答。回答之后就走完了的话，写上 \"last\": true；不写的话这一问会按“没走完”处理。");
  // the word JSON has to be in the request's input, not only in its instructions (modelCalls.mjs jsonRequestInput)
  out.push("", "按要求输出 JSON。");
  return out.join("\n");
}

// ---------------------------------------------------------------------------------------------------
// The answer: parsed, checked against the decision it is for, and turned into the next engine request.
// ---------------------------------------------------------------------------------------------------

const REPLY_KEYS = new Set(["answer", "at", "note", "watch", "lp", "drop", "skip_step", "skip_rest", "skip_optional", "last", "done",
  "rebuild", "why", "unassume", "assume"]);
const ASSUME_CHARS = 60;
const ANSWER_FORMS = ["value", "finish", "cancel", "order", "counts"];
const isIndex = (value) => Number.isSafeInteger(value) && value >= 0;

/** The model's text as a reply object, or the reason it is not one. Nothing is guessed or repaired. */
export function parseStepReply(text) {
  let value;
  try {
    const raw = String(text || "").trim();
    value = JSON.parse(raw.startsWith("```") ? raw.replace(/^```[a-z]*\s*/u, "").replace(/```\s*$/u, "") : raw);
  } catch (error) {
    return { problems: [`回答不是一个完整的 JSON 对象：${String(error.message).slice(0, 80)}`] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { problems: ["回答应是一个 JSON 对象"] };
  const unknown = Object.keys(value).filter((key) => !REPLY_KEYS.has(key));
  if (unknown.length) return { problems: [`回答里有不认识的字段：${unknown.join("、")}`] };
  return { reply: value };
}

// number -> [number]; a list of ids; "pass"; or one declaration form. null when it is none of these.
function normalizeAnswer(answer) {
  if (answer === "pass") return "pass";
  if (isIndex(answer)) return [answer];
  if (Array.isArray(answer)) return answer.length && answer.every(isIndex) && new Set(answer).size === answer.length ? [...answer] : null;
  if (answer && typeof answer === "object") {
    const keys = Object.keys(answer);
    return keys.length === 1 && ANSWER_FORMS.includes(keys[0]) ? { [keys[0]]: answer[keys[0]] } : null;
  }
  return null;
}

// The engine checks every answer itself (bad_answer); this only says what was wrong in words the next
// turn can show, without spending a replay on an id that is plainly not offered.
function answerProblem(decision, answer) {
  if (answer === "pass") return decision.passable ? null : "这个决定必须回答，不能写 pass";
  if (Array.isArray(answer)) {
    const ids = new Set((decision.options || []).map((o) => o.id));
    const missing = answer.filter((id) => !ids.has(id));
    return missing.length ? `这个决定没有编号 ${missing.join("、")} 的选项` : null;
  }
  return null;
}

function truncateSetup(branch, keep) {
  const actions = branch.actions;
  if (keep >= actions.setup.length) return;
  actions.setup = actions.setup.slice(0, keep);
  actions.probes = actions.probes.map((probe) => (probe.after > keep ? { ...probe, after: keep } : probe));
  // a selection check point reads the selection one step answered; without the step there is nothing to read
  if (branch.selectProbes) {
    branch.selectProbes = branch.selectProbes.filter((probe) => probe.after < keep);
    if (!branch.selectProbes.length) delete branch.selectProbes;
  }
}

function removeStep(branch, index) {
  const actions = branch.actions;
  if (!(index >= 0 && index < actions.setup.length)) return;
  actions.setup = actions.setup.filter((_, i) => i !== index);
  actions.probes = actions.probes.map((probe) => (probe.after > index ? { ...probe, after: probe.after - 1 } : probe));
  if (branch.selectProbes) {
    branch.selectProbes = branch.selectProbes.filter((probe) => probe.after !== index)
      .map((probe) => (probe.after > index ? { ...probe, after: probe.after - 1 } : probe));
    if (!branch.selectProbes.length) delete branch.selectProbes;
  }
}

// Undo the decision `at` and what came after it: the plan steps that answered them, and the marks on them.
function rewindTo(branch, records, at) {
  const later = records.filter((r) => r?.by === "setup" && r.decision?.index >= at).map((r) => r.step);
  truncateSetup(branch, later.length ? Math.min(...later) : Number(branch.engine?.setup_consumed) || 0);
  if (branch.noted) branch.noted = branch.noted.filter((n) => n.decision < at);
  if (branch.noted && !branch.noted.length) delete branch.noted;
}

/**
 * Apply one reply to the branch: its check points, the cards to report, and the answer for the next replay.
 * Returns { problems, done, rebuild, replay }: `replay` is true when the engine has to run again (with `done`:
 * once more for the result, then no further answer is asked).
 * `knownCodes`: the card numbers this branch's duel contains (watch only reports cards of the duel).
 * `assumptions`: the plan's assumptions as the model was shown them; `unassume` names them by that numbering and
 * the result carries the texts to drop (`unassumed`) and the sentence to add (`assumed`) for the caller to apply.
 */
export function applyStepReply(branch, reply, { knownCodes = new Set(), maxWatch = 3, assumptions = [] } = {}) {
  const engine = branch.engine;
  const pending = pendingOf(engine);
  const problems = [];
  const changed = {};
  if (reply.unassume !== undefined) {
    const numbers = Array.isArray(reply.unassume) ? reply.unassume : null;
    if (!numbers || !numbers.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= assumptions.length)) {
      problems.push(assumptions.length ? `unassume 应是“计划写的假设”的编号数组（1 到 ${assumptions.length}）` : "计划没有写假设，unassume 用不上");
    } else if (numbers.length) changed.unassumed = [...new Set(numbers)].map((n) => assumptions[n - 1]);
  }
  if (reply.assume !== undefined) {
    const text = typeof reply.assume === "string" ? reply.assume.replace(/\s+/g, " ").trim() : "";
    if (!text) problems.push("assume 应是一句话");
    else changed.assumed = text.slice(0, ASSUME_CHARS);
  }
  const result = applyReply(branch, reply, { knownCodes, maxWatch, engine, pending, problems });
  return { ...result, ...changed };
}

function applyReply(branch, reply, { knownCodes, maxWatch, engine, pending, problems }) {
  const actions = branch.actions = { ...branch.actions, setup: [...branch.actions.setup], probes: [...branch.actions.probes] };
  let dropped = false;

  if (reply.drop !== undefined) {
    const numbers = Array.isArray(reply.drop) ? reply.drop : null;
    if (!numbers || !numbers.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= actions.probes.length)) {
      problems.push(`drop 应是检查点编号的数组（1 到 ${actions.probes.length}）`);
    } else {
      const gone = new Set(numbers.map((n) => n - 1));
      actions.probes = actions.probes.filter((_, i) => !gone.has(i));
      dropped = gone.size > 0;
    }
  }
  if (reply.watch !== undefined) {
    const codes = Array.isArray(reply.watch) ? reply.watch.filter((code) => Number.isSafeInteger(code) && code > 0) : null;
    if (!codes || codes.length !== reply.watch.length) problems.push("watch 应是卡号的数组");
    else {
      const unknown = codes.filter((code) => !knownCodes.has(code));
      if (unknown.length) problems.push(`watch 里的卡号 ${unknown.join("、")} 不在这局对局里`);
      // Repeating a watched card must keep the intended copy and any condition on its stat.
      const cards = [...new Set(codes.filter((code) => knownCodes.has(code)))].flatMap((card) => {
        const previous = (branch.resultCards || []).filter((item) => item.card === card);
        return previous.length ? previous : [{ card, controller: null }];
      }).slice(0, maxWatch);
      if (cards.length) branch.resultCards = cards;
    }
  }
  if (reply.lp === true) branch.resultLp = true;
  if (reply.skip_optional === true) branch.stepSkipOptional = true;
  if (reply.rebuild === true) {
    // the reason goes to the rewrite of the plan (reproduce.mjs repair), never into the section
    if (typeof reply.why === "string" && reply.why.trim()) branch.stepWhy = reply.why.trim().slice(0, WHY_CHARS);
    return { problems, rebuild: true };
  }
  if (reply.done === true) {
    // the decision that waits may be marked for the result without being answered: the replay ends at it
    if (reply.note === true && isIndex(pending?.decision?.index)) {
      branch.noted = [...(branch.noted || []).filter((n) => n.decision !== pending.decision.index), { decision: pending.decision.index }];
    }
    delete branch.stepAsk;
    // without a check point the engine's result is no longer the one of these actions: one more replay, no answer
    return { problems, done: true, ...(dropped ? { replay: true } : {}) };
  }
  // an answer the engine itself refused is not sent again
  if (engine?.failure?.reason === "bad_answer" && Array.isArray(actions.answers)) {
    actions.answers = actions.answers.filter((a) => a.decision !== pending?.decision?.index);
  }
  // "do not ask at optional windows any more", said at one: this one is passed too
  if (reply.skip_optional === true && reply.answer === undefined && reply.at === undefined && pending && !pending.required
      && reply.skip_step !== true && reply.skip_rest !== true) reply = { ...reply, answer: "pass" };

  const failing = Number.isSafeInteger(engine?.failure?.step) ? engine.failure.step : engine?.setup_consumed;
  if (reply.skip_step === true && stepBegun(engine, failing)) {
    problems.push("这一步已经执行了一部分，不能去掉；直接回答现在的决定，或用 at 回到更早的决定重新选");
    return { problems };
  }
  if (reply.answer === undefined && (reply.skip_step === true || reply.skip_rest === true)) {
    // only the plan changes: the replay runs again with the steps that are left
    const before = actions.setup.length;
    if (reply.skip_rest === true) truncateSetup(branch, Number(engine?.setup_consumed) || 0);
    else if (Number.isSafeInteger(failing)) removeStep(branch, failing);
    if (branch.actions.setup.length === before) { problems.push("没有可以去掉的计划步骤"); return { problems }; }
    if (reply.last === true) { delete branch.stepAsk; delete actions.ask_optional; delete actions.ask_optional_from; }
    else {
      // the model changed the plan: it is shown what the engine makes of what is left, and says when it is done
      branch.stepAsk = true;
      // with the rest of the plan given up, what follows is the model's to choose: from the decision the replay
      // stood at, the engine asks instead of passing a window that offers something
      if (reply.skip_rest === true && !branch.stepSkipOptional && isIndex(pending?.decision?.index)) {
        actions.ask_optional = true;
        actions.ask_optional_from = pending.decision.index;
      }
    }
    return { problems, replay: true };
  }
  const records = Array.isArray(engine?.decisions) ? engine.decisions : [];
  if (reply.answer === undefined && reply.at !== undefined) {
    // back to an earlier decision, to be shown its options: it and everything after it is undone
    const at = reply.at;
    const record = records.find((r) => r?.decision?.index === at && r.by !== "end");
    if (!isIndex(at) || !record) {
      problems.push(`at 应是“已经做过的决定”或“程序替你做的决定”里的编号${pending ? `（现在停着的是第 ${pending.decision.index} 个，回答它不用写 at）` : ""}`);
      return { problems };
    }
    rewindTo(branch, records, at);
    actions.answers = (Array.isArray(actions.answers) ? actions.answers : []).filter((a) => a.decision < at);
    branch.actions.answers = actions.answers;
    if (!actions.answers.length) delete branch.actions.answers;
    branch.actions.ask_optional = true;
    branch.actions.ask_optional_from = at;
    branch.stepAsk = true;
    return { problems, replay: true };
  }
  const answer = normalizeAnswer(reply.answer);
  if (answer === null) {
    problems.push("answer 应是选项编号、编号数组、\"pass\"，或 {\"value\": n} / {\"finish\": true} / {\"cancel\": true} 之一；不再继续就写 done");
    return { problems };
  }
  const at = reply.at === undefined ? pending?.decision?.index : reply.at;
  const target = pending && at === pending.decision.index ? pending.decision
    : records.find((r) => r?.decision?.index === at)?.decision;
  if (!isIndex(at) || !target) {
    problems.push(pending ? `at 应是这局里出现过的决定编号（现在停着的是第 ${pending.decision.index} 个）`
      : "对局已经结束，没有等回答的决定：要改前面的选择，用 at 写那个决定的编号；看完了就写 done");
    return { problems };
  }
  const wrong = answerProblem(target, answer);
  if (wrong) { problems.push(wrong); return { problems }; }

  const previous = Array.isArray(actions.answers) ? actions.answers : [];
  if (pending && at === pending.decision.index) {
    // the decision that waits: the plan's steps stay unless the model gives them up
    if (reply.skip_rest === true) truncateSetup(branch, Number(engine?.setup_consumed) || 0);
    else if (reply.skip_step === true && Number.isSafeInteger(failing)) removeStep(branch, failing);
    actions.answers = [...previous.filter((a) => a.decision !== at), { decision: at, choice: answer }];
  } else {
    // an earlier decision: everything after it is undone, the plan's later steps included
    rewindTo(branch, records, at);
    actions.answers = [...previous.filter((a) => a.decision < at), { decision: at, choice: answer }];
  }
  actions.answers.sort((a, b) => a.decision - b.decision);
  // whether the model goes on choosing actions once the engine is at rest again
  if (reply.last === true) delete branch.stepAsk; else branch.stepAsk = true;
  if (reply.note === true) branch.noted = [...(branch.noted || []).filter((n) => n.decision !== at), { decision: at }];
  // from here on the engine asks instead of passing a window that offers something
  // (not after the answer the model called its last: nothing more is to be done, required questions aside)
  if (branch.stepSkipOptional || reply.last === true) { delete actions.ask_optional; delete actions.ask_optional_from; }
  else { actions.ask_optional = true; actions.ask_optional_from = at + 1; }
  return { problems, replay: true };
}
