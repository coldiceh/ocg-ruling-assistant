// Engine-reproduction digest and reports. playerEngineSection is the public view for web and bots.
// webEngineSection also supplies the optional evidence and replay. The more detailed
// engineReproConciseText report stays available for diagnostics and offline review:
//   header → 结论 (a model answered each sub-question from the observations below, conclusion.mjs; a question
//   with one sub-question reads "结论：<answer>", several read one "- 子问题 n「…」：<answer>" line each,
//   2026-11-08) → 引擎里的实际情况 (the observations those answers used; "依据的引擎观察值" until 2026-12-04) →
//   局面 → 假设 → why a part was not reproduced → official-Q&A line → disclaimer.
// What is printed for a reader and what a model is given are two wordings of the same engine data since
// 2026-12-04 (the owner: the section "必须回答人话"): a card state is printed in the reader's form
// (cardStatePlain: "表侧攻击表示（效果怪兽，暗属性·魔法师族·4 星），攻 1900 / 守 1200，效果没有被无效"); the model
// that writes the answer, and whatever a stored answer cites, keep the full form (cardStateText).
// Without a conclusion sentence (switch off, the call failed, an older record) the direct results are listed
// instead: check points, selections, the plan's result cards and life points. 未复现 shows the reasons only;
// 不适用 one plain reason.
//
// Since 2026-11-29 (the 11-26 audit of 393 shown sections: 78 read 已复现 without an answer):
//   - The header says what the reader gets, not only that the engine ran: when no sub-question got a result
//     (every sentence is "引擎记录里看不出…", or there is no sentence and nothing direct to list) it reads
//     未得出结果; when only some did it reads 部分复现. This follows the conclusion's own verdict field and the
//     kinds of the observations, never a sentence's wording.
//   - The state of every card on both fields is material for the conclusion call and is no longer printed in
//     the section. Under a sub-question without a result the section lists what the engine did record for
//     that sub-question (its check points, selections, life points).
//   - Texts written for the planner or by the engine's validator (plan-check problems, schema paths) are not
//     shown; the section says in players' words which part was refused.
//   - A check point that names no command reads by what the engine offered for the card: 可以选择「发动X」 only
//     when an activation was among the options, otherwise the command that was (set, summon, attack, …).
//   - Two notes beside a result: a card whose zone the steps did not name (the engine took the first one),
//     and a card the question names that the replay never used.
//
// Everything in this file is mechanical. It restates structured fields of the reproduction record:
// probe results, the cards a marked selection offered (select_probes, selectProbes.mjs), the full state of
// the cards at the moment the engine stopped (every field the engine can report; a field it did not report
// is written 未取得, never dropped), life points, cards that left the field, where a failed replay stopped,
// the planner's own words for a part it could not build and plan-check problems. It never reads the question
// text, never decides which observation answers the question, never compares the engine result with the main
// answer and never judges whether either is right. The wording uses players' terms (phases and timings),
// not replay / log vocabulary.
// The engine is named (ygopro, MyCard core) so readers know which program produced the result.
import { DEFINITE_PROBE_RESULTS, STATUS, branchOutcome, probeResult, reproductionFailure } from "./aggregate.mjs";
import { selectionHint } from "./stepLoop.mjs";
import { finalChain, measuredCopy, measureResult, witnessedSelfEffect } from "./resultMeasure.mjs";
import { ATTRIBUTE_BITS, FILLER_CARDS, RACE_BITS } from "./plannerPrompt.mjs";

export const CONCISE_HEADER = "【ygopro 引擎复现（实验性）】";
export const CONCISE_RESULTS_LEAD = "ygopro（MyCard 版核心）的运行结果：";
export const CONCISE_CONCLUSION_LEAD = "结论：";
export const CONCISE_EVIDENCE_LEAD = "引擎里的实际情况：";
// What the engine did record for the sub-questions the conclusion found no result for.
export const CONCISE_RECORDED_LEAD = "这个局面里引擎记录到的：";
// No conclusion sentence: the parts (sub-questions, assumptions) the replay ran for without anything to list.
export const CONCISE_UNANSWERED_LEAD = "没有得出结果的部分：";
// No conclusion sentence and nothing direct to list.
export const CONCISE_NO_CONCLUSION = "引擎按步骤把局面跑完了，但这次没能整理出题目要的结果。";
// The engine ran, and no sub-question got a result.
export const NO_ANSWER_STATUS = "未得出结果";
export const SNAPSHOT_STATUS = "仅确认卡片状态";
export const CONCISE_DISCLAIMER = "ygopro 只显示它运行的结果，卡片脚本可能有 bug，不代表官方裁定。";
// A state field the engine did not report.
export const NOT_OBTAINED = "未取得";

const FALLBACK_SHOWN = 8;     // observations listed when there is no conclusion sentence
const RECORDED_SHOWN = 4;     // observations listed under sub-questions without a result
const REASONS_SHOWN = 4;
// Observation kinds (collectObservations). "duel": the duel ended during the replay (who won, why); "chain": a
// chain of the replay with two links or more, or with a negation (result questions only);
// "probe" / "select": a check point's own result; "state": a result
// card the plan named; "lp": life points that changed; "field": a card of the whole-field listing; "left": a
// card that left the field; "none": the engine returned nothing to look at. The section lists the first
// four kinds: what the plan itself pointed at. The rest is material for the conclusion call only.
const LISTED_KINDS = new Set(["duel", "probe", "noted", "select", "chain", "state", "lp"]);
const FIELD_CARDS_MAX = 12;   // cards listed for a result question without result cards
const LEFT_CARDS_MAX = 6;

// The official-Q&A line. Shown only for official Q&A the judge called EXACT (officialQaJudge.mjs);
// with no such Q&A (none given to the answer, only partial or no correspondence, or the judge
// failed) there is no line. The line names at most two titles.
const OFFICIAL_QA_TITLE_MAX_CHARS = 120;
export function officialQaExactLine(matches = []) {
  const titles = [...new Set((Array.isArray(matches) ? matches : [])
    .map((match) => shortTitle(match?.title)).filter(Boolean))];
  if (!titles.length) return "";
  const shown = titles.slice(0, 2).map((title) => `【${title}】`).join("");
  const more = titles.length > 2 ? `等 ${titles.length} 条` : "";
  const which = titles.length > 1 ? "这些" : "该";
  return `判断模型认为官方 Q&A${shown}${more}与本题条件一致，以${which}官方 Q&A 为准；ygopro 的结果只作参考。`;
}

function shortTitle(value) {
  // 【】 delimit the title in the line, so brackets inside a title are written as ［］.
  const text = String(value || "").replace(/\s+/gu, " ").replace(/【/gu, "［").replace(/】/gu, "］").trim();
  const chars = Array.from(text);
  return chars.length > OFFICIAL_QA_TITLE_MAX_CHARS ? `${chars.slice(0, OFFICIAL_QA_TITLE_MAX_CHARS).join("")}…` : text;
}

// The reproduction's own admission limits (limits.mjs), by the error code they throw. When one of
// them refused the run, the section is this single line instead of a status and a reason.
export const ADMISSION_LIMIT_LINES = Object.freeze({
  engine_repro_daily_budget_exceeded: `${CONCISE_HEADER}今日额度已用完，本题没有完成 ygopro 复现。`,
  engine_repro_rate_limited: `${CONCISE_HEADER}每分钟次数已达上限，本题没有运行 ygopro 复现。`,
});

// Reason codes (planner, engine, pre-planner and batch scope) in plain words. Used only when the record
// carries nothing more specific (the specific reasons are built in notReproducedReasons below).
export const REASON_PLAIN = Object.freeze({
  identity: "题目里的卡名没有解析出来",
  no_script: "题目里的卡在 ygopro 里还没有效果脚本",
  unrepresentable: "引擎搭不出题目描述的局面",
  action_mismatch: "有一步操作在引擎里做不到，没能走到题目要看的时点",
  engine_error: "引擎运行出错",
  budget_exceeded: "超出引擎运行限制",
  invalid_input: "规划模型给出的局面和操作步骤没有通过检查",
  pure_rule: "这题没有可以在对局里演示的动作或结果（问的是名词、条文本身，或与对局处理无关的事）",
  archetype_level: "这题问的是一整个字段的卡，引擎只能运行具体的卡",
  tournament_policy: "这题问的是比赛规程或裁判处理，引擎不涉及",
  ruleset_version: "这题涉及其他规则版本（TCG、历史卡文或禁限表），引擎只按当前 OCG 规则运行",
  no_card_mentioned: "题目没有点名具体的卡",
  scope: "本题没有通过范围检查",
});

// How the answering of single decisions ended (stepLoop.mjs) when that is why a branch has no result.
const STEP_END_PLAIN = Object.freeze({
  board_rejected: "引擎照这块局面运行后，题目说的情况没有出现；复现器判断是局面摆得不对，重写局面也没有成功",
  turn_limit: "复现器在引擎里一步步操作，在允许的回答次数内没有走完",
  time_limit: "复现器在引擎里一步步操作，在限定的时间内没有走完",
  unreadable_reply: "复现器在引擎里一步步操作，途中模型的一次回答格式不对、没法使用，没有走完",
  model_error: "复现器在引擎里一步步操作，途中一次模型调用失败，没有走完",
  engine_error: "复现器在引擎里一步步操作，途中引擎出错，没有走完",
});

// A run-time failure of the whole reproduction (session.mjs records error.code / error.name).
const ERROR_PLAIN = Object.freeze({
  engine_busy: "引擎服务正忙，这次没有运行",
  engine_unavailable: "引擎服务出错或暂时连不上",
  engine_repro_model_error: "规划模型调用失败",
  engine_repro_time_limit: "在限定的时间内没有跑完，这次没有结果",
  engine_repro_not_configured: "复现功能的配置不完整",
  engine_repro_store_not_configured: "复现功能的计数存储没有配置",
});
const ERROR_NAME_PLAIN = Object.freeze({ TimeoutError: "等待引擎或规划模型超时", AbortError: "等待引擎或规划模型超时" });

// Four shown states; the batch-only "未进入" (scope check) reads as not applicable.
const SHOWN_STATUS = Object.freeze({
  [STATUS.OK]: STATUS.OK, [STATUS.PARTIAL]: STATUS.PARTIAL, [STATUS.FAIL]: STATUS.FAIL,
  [STATUS.NA]: STATUS.NA, [STATUS.SKIPPED]: STATUS.NA,
});

const SIDE = ["我方", "对方"];   // P0 is the asker (planner contract)
const PHASE_ZH = Object.freeze({
  draw: "抽卡阶段", standby: "准备阶段", main1: "主要阶段1", battle_start: "战斗阶段开始", battle_step: "战斗步骤",
  damage: "伤害步骤", damage_calc: "伤害计算", battle: "战斗阶段", main2: "主要阶段2", end: "结束阶段",
});
// Battle timings reported by the engine (decision / window `timing.at`, ocg-sim-core harness "at"):
// during the battle and damage steps the decision's phase stays at the last announced phase.
const BATTLE_TIMING_ZH = Object.freeze({
  attack_declaration: "攻击宣言时", damage_step_start: "伤害步骤开始时", before_damage_calc: "伤害计算前",
  damage_calc: "伤害计算时", after_damage_calc: "伤害计算后", damage_step_end: "伤害步骤结束时",
});
const CMD_ZH = Object.freeze({
  summon: "通常召唤", spsummon: "特殊召唤", mset: "盖放", sset: "盖放", repos: "改变表示形式",
});
// Every decision kind in players' words (the step a failed replay stopped at, the choice it reached).
const DECISION_ZH = Object.freeze({
  idle: "行动", battle: "战斗阶段的行动", chain: "发动或连锁的机会", effect_yn: "是否发动效果的询问",
  yesno: "是/否的选择", select_option: "选择选项", select_card: "选择卡", select_tribute: "选择解放的卡",
  select_unselect: "选择卡", select_sum: "选择卡", select_place: "选择区域", select_disfield: "选择区域",
  select_position: "选择表示形式", select_counter: "选择指示物", sort_card: "排列卡的顺序", announce_race: "宣言种族",
  announce_attrib: "宣言属性", announce_card: "宣言卡名", announce_number: "宣言数字", rps: "猜拳",
});
const PHASE_CMD_ZH = Object.freeze({ to_bp: "进入战斗阶段", to_m2: "进入主要阶段2", to_ep: "进入结束阶段", shuffle: "洗切手卡" });
// Why a card moved (engine move reasons) and where it went.
const MOVE_REASON_ZH = Object.freeze({
  destroy: "破坏", battle: "战斗", release: "解放", cost: "代价", material: "素材", discard: "丢弃", return: "回到",
});
const DESTINATION_ZH = Object.freeze({
  grave: "送去墓地", removed: "除外", hand: "回到手卡", deck: "回到卡组", extra: "回到额外卡组", overlay: "成为超量素材",
});
const ON_FIELD = new Set(["mzone", "szone", "fzone", "pzone"]);
const MONSTER_POSITION = Object.freeze({
  faceup_attack: "表侧攻击", faceup_defense: "表侧守备", facedown_defense: "里侧守备", facedown_attack: "里侧攻击",
});
const LOCATION_ZH = Object.freeze({ hand: "在手卡", grave: "在墓地", removed: "被除外", extra: "在额外卡组", deck: "在卡组" });
const FILLER_CODES = new Set(FILLER_CARDS.map((card) => card.code));

// Card state values as ygopro-core reports them (QUERY_TYPE / QUERY_LINK bits; attribute and race bits
// are the planner's declaration tables). The engine-side contract: docs/ocg-engine-integration.md,
// "引擎状态接口规格".
const TYPE_BITS = Object.freeze([["怪兽", 0x1], ["魔法", 0x2], ["陷阱", 0x4], ["通常", 0x10], ["效果", 0x20], ["融合", 0x40],
  ["仪式", 0x80], ["陷阱怪兽", 0x100], ["灵魂", 0x200], ["同盟", 0x400], ["二重", 0x800], ["调整", 0x1000], ["同调", 0x2000],
  ["衍生物", 0x4000], ["速攻", 0x10000], ["永续", 0x20000], ["装备", 0x40000], ["场地", 0x80000], ["反击", 0x100000],
  ["反转", 0x200000], ["卡通", 0x400000], ["超量", 0x800000], ["灵摆", 0x1000000], ["连接", 0x4000000]]);
const LINK_MARKER_BITS = Object.freeze([["左下", 0x1], ["下", 0x2], ["右下", 0x4], ["左", 0x8], ["右", 0x20], ["左上", 0x40],
  ["上", 0x80], ["右上", 0x100]]);

/**
 * Pure view model of one reproduction record for the short section, built from structured fields only
 * (no rendered text is parsed). `observations` are the engine's results, numbered o1, o2, … in record
 * order (the conclusion call cites them by these ids); `notReproduced` are the reasons a part was not
 * reproduced; `conclusion` is the conclusion (one sentence per sub-question, or an older record's single
 * sentence) with the observations it used, when there is one.
 */
export function engineReproDigest(record = {}) {
  const names = cardNameIndex(record);
  names.effects = effectTextIndex(record);
  const namedCodes = new Set((record.cards || []).map((card) => Number(card?.code)).filter(Number.isSafeInteger));
  const errorCode = typeof record.error?.code === "string" ? record.error.code : "";
  const allSubQuestions = Array.isArray(record.subQuestions) ? record.subQuestions : [];
  const subQuestions = allSubQuestions.map((sq, index) => {
    const quotedSpan = shortSpan(sq?.quoted_span);
    const label = allSubQuestions.length > 1 ? `子问题 ${index + 1}${quotedSpan ? `「${quotedSpan}」` : ""}` : "";
    const branches = sq?.unrepresentable ? [] : Array.isArray(sq?.branches) ? sq.branches : [];
    return {
      label,
      quotedSpan,
      unrepresentable: Boolean(sq?.unrepresentable),
      // the planner's own sentence for a part it could not build, shown as written
      unrepresentableReason: typeof sq?.unrepresentable === "string" && sq.unrepresentable !== "null"
        ? clipText(sq.unrepresentable, UNREPRESENTABLE_MAX_CHARS) : null,
      branches: branches.map((branch) => branchDigest(branch, names, namedCodes,
        [label, branches.length > 1 ? branchLabel(branch) : ""].filter(Boolean).join("，"))),
    };
  });
  const observations = collectObservations(subQuestions);
  // A single explicit stat check has a verifiable answer even if the closing model
  // is unavailable. Extra questions, branches and independently requested checks
  // still go through the usual coverage and conclusion logic.
  const only = subQuestions.length === 1 && subQuestions[0].branches.length === 1 && subQuestions[0].branches[0];
  const sources = only && observations.filter((o) => o.measure);
  const directMeasure = only && only.ok && only.resultCards.length === 1 && !only.probes.length && !only.selectProbes.length
    && !only.noted.length && !allSubQuestions[0].branches[0].resultLp && sources.length === 1 ? sources[0] : null;
  return {
    status: record.summary?.status || null,
    reasonCodes: (record.summary?.reasonCodes || []).filter((code) => typeof code === "string" && code),
    admissionLimit: Object.hasOwn(ADMISSION_LIMIT_LINES, errorCode) ? errorCode : null,
    assumptions: cleanTexts(record.plan?.assumptions),
    // the question named no card: the cards were chosen by the planner, which says so in its assumptions
    cardless: record.cardless === true,
    subQuestions,
    observations,
    notReproduced: notReproducedReasons(record, subQuestions, errorCode),
    conclusion: directMeasure ? null : conclusionDigest(record.conclusion),
    ...(directMeasure ? { directMeasure } : {}),
    // cards the question names that no branch put anywhere (board, steps, check points)
    unusedNamedCards: unusedNamedCards(record),
    // the question's wording of a card next to the ygopro card name the section uses, where they differ
    askedNames: askedCardNames(record),
    // cards whose zone the plan did not write and the engine's replay chose (ocg-sim-core, by "auto")
    autoPlaced: [...new Set(subQuestions.flatMap((sq) => sq.branches.flatMap((branch) => branch.autoPlaced || [])))],
    // what the time limit of the reproduction kept from being done (reproduce.mjs record.timeLimit)
    ...(Array.isArray(record.timeLimit?.cut) && record.timeLimit.cut.length
      ? { timeLimit: { seconds: Math.round(Number(record.timeLimit.ms) / 1000) || null, cut: record.timeLimit.cut.filter((x) => typeof x === "string") } } : {}),
    // runs with a result that the model did not get to look at (their labels; "" for an only branch)
    ...(subQuestions.some((sq) => sq.branches.some((branch) => branch.ok && branch.reviewed === false))
      ? { unreviewed: subQuestions.flatMap((sq) => sq.branches.filter((branch) => branch.ok && branch.reviewed === false).map((branch) => branch.label)) }
      : {}),
    // named cards that ran on a MyCard pre-release ("超先行") script (a record; the section does not print it)
    prereleaseCards: [...new Set((record.cards || []).filter((card) => card?.script === "prerelease")
      .map((card) => card?.engineName).filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim()))],
  };
}

/** Whether a section with this digest can carry the official-Q&A line (已复现 / 部分复现 only). */
export function officialQaLineApplies(digest) {
  const status = engineReproShownStatus(digest);
  return status === STATUS.OK || status === STATUS.PARTIAL;
}

/**
 * The status the section's first line shows. 未复现 / 不适用 are the engine-level status. For a replay that
 * ran it follows what the reader gets (coverage below): 未得出结果 when no sub-question has a result; 已复现
 * only when the engine reproduced every part, every sub-question has a result, so has every assumption
 * (branch) the replay ran for, and nothing the plan pointed at (a check point, a selection, a result card) is
 * left without a result; 部分复现 otherwise. The body is printed from the same coverage, so the first line
 * never says more than the lines under it (2026-11-29 review: two assumptions under one sub-question, one
 * without a result, read 已复现 above "没有得出结果的部分"; 2026-11-30 review: two check points of one
 * assumption, one of them undecided, read 已复现 above "看不出…").
 */
export function engineReproShownStatus(digest) {
  const status = SHOWN_STATUS[digest?.status] || STATUS.FAIL;
  if (status !== STATUS.OK && status !== STATUS.PARTIAL) return status;
  if (digest.directMeasure) return decided(digest.directMeasure) ? status
    : digest.directMeasure.hasValue ? SNAPSHOT_STATUS : NO_ANSWER_STATUS;
  const cover = coverage(digest);
  const singleSnapshot = cover.questions === 1 && digest.observations?.length === 1
    && digest.observations[0].snapshot && decided(digest.observations[0]);
  if (singleSnapshot && cover.mode === "list" && digest.unreviewed?.length) return SNAPSHOT_STATUS;
  // an older record's single sentence: nothing per sub-question is known, only whether it cited any result
  if (cover.mode === "single") {
    if (cover.unsupported.length) return NO_ANSWER_STATUS;
    return status === STATUS.OK && cover.open.length ? STATUS.PARTIAL : status;
  }
  if (!cover.answered.size) {
    // Earlier plans did not specify a stat. A model may say which part it couldn't
    // answer, but the single card snapshot it did obtain should still be identified.
    return singleSnapshot && digest.conclusion?.perQuestion?.[0]?.verdict === "not_observable" ? SNAPSHOT_STATUS : NO_ANSWER_STATUS;
  }
  const complete = status === STATUS.OK && cover.answered.size >= cover.questions
    && cover.branches.every((branch) => branch.covered) && !cover.open.length;
  return complete ? STATUS.OK : STATUS.PARTIAL;
}

// An observation that is a result: the engine reported something to look at (not "empty") and decided it
// (not a check point that was never reached, and not an activation it could only tie to the card when the
// check point asked about one effect).
const decided = (item) => Boolean(item) && !item.empty && !item.undecided;

/**
 * What the reader gets for each part of the question. Mechanical: kinds and flags of the observations, the
 * conclusion's verdict field and the observations each sentence cited; no sentence is read.
 *   mode "list"      no conclusion sentence: the direct results are listed (check points, selections, the
 *                    plan's result cards, life points).
 *   mode "sentences" one sentence per sub-question, with the observations it used.
 *   mode "single"    an older record's single sentence.
 * answered: indexes of the sub-questions that have a result. "list": something listed for it is a result.
 *   "sentences": the verdict is "observed" and one of the observations the sentence cited is a result.
 * branches: every assumption the replay ran for ({ key, label, question, covered, shown }). covered: a result
 *   of it is in the section ("list": listed; "sentences": cited, or listed under 引擎记录到的). shown: anything
 *   of it is in the section at all.
 * cited / recorded: the observations printed as evidence / under "这个局面里引擎记录到的" (with a conclusion).
 * unsupported: sub-questions whose sentence says "observed" on observations that decided nothing.
 * open: what the plan pointed at (listed kinds) that has no result. Each of them is in the section, with its
 *   own reason: listed ("list"), or cited or recorded (with a conclusion).
 */
function coverage(digest) {
  const observations = Array.isArray(digest?.observations) ? digest.observations : [];
  const subQuestions = Array.isArray(digest?.subQuestions) ? digest.subQuestions : [];
  const questionOf = (item) => (Number.isSafeInteger(item?.question) ? item.question : 0);
  const ran = [];
  subQuestions.forEach((sq, sqIndex) => (Array.isArray(sq?.branches) ? sq.branches : []).forEach((branch, branchIndex) => {
    if (branch?.ok || branch?.probeNotReached || branch?.probeObserved) {
      ran.push({ key: `${sqIndex}/${branchIndex}`, label: branch.label || "", question: sqIndex });
    }
  }));
  const pointed = listedObservations(observations);
  const base = { questions: Math.max(subQuestions.length, 1), cited: [], recorded: [], unsupported: [],
    open: pointed.filter((item) => !decided(item)) };
  const conclusion = conclusionBlock(digest?.conclusion, subQuestions) ? digest.conclusion : null;
  // The observation a citation means: by its id (the numbering follows the record, and a later version may word
  // the same observation differently), else by the text that was stored with it.
  const byId = new Map(observations.map((item) => [item.id, item]));
  const resolve = (list) => (Array.isArray(list) ? list : []).map((used) => byId.get(used?.id)
    || observations.find((item) => item.text === used?.text)).filter(Boolean);
  if (conclusion && !Array.isArray(conclusion.perQuestion)) {
    // An older record's single sentence has no verdict. The one thing known is what it cited: when that is on
    // record and none of it is a result, the sentence has nothing under it.
    const cited = resolve(conclusion.used);
    const texts = new Set(cited.map((item) => item.text));
    return { ...base, mode: "single", cited, branches: [], answered: new Set(),
      // what the plan pointed at and got no result for is said under the sentence, unless the sentence cited it
      recorded: base.open.filter((item) => item.kind && !cited.includes(item) && !texts.has(item.text)),
      unsupported: cited.length && !cited.some(decided) ? [0] : [] };
  }
  if (!conclusion) {
    const listed = listedObservations(observations);
    const shown = new Set(listed.map((item) => item.branch));
    const results = new Set(listed.filter(decided).map((item) => item.branch));
    return { ...base, mode: "list", answered: new Set(listed.filter(decided).map(questionOf)),
      branches: ran.map((branch) => ({ ...branch, covered: results.has(branch.key), shown: shown.has(branch.key) })) };
  }
  const evidence = new Set(cleanTexts(conclusion.evidence));
  const cited = new Set([...resolve(conclusion.used), ...observations.filter((item) => evidence.has(item.text))]);
  const answered = new Set();
  const unsupported = [];
  for (const item of conclusion.perQuestion) {
    // a record that kept no per-sentence citations: the verdict is all there is
    const used = Array.isArray(item.used) ? resolve(item.used) : null;
    for (const observation of used || []) cited.add(observation);
    if (item.verdict !== "observed") continue;
    if (!used || used.some((o) => decided(o) && (o.question == null || o.question === item.index))) answered.add(item.index);
    else unsupported.push(item.index);
  }
  // the assumptions for which a sentence cited a result
  const citedResults = new Set([...cited].filter(decided).map((item) => item.branch));
  const citedTexts = new Set([...cited].map((item) => item.text));
  const citedBodies = new Set([...cited].map((item) => item.body || item.text));
  // What the plan pointed at and no sentence cited, where the reader has nothing else:
  //   - anywhere: a check point, selection or result card that has no result (it says why; the first line
  //     counts it, so it is never left out);
  //   - in a sub-question with a result: an assumption no sentence cited a result for (its lines carry its own
  //     label, so they are printed even when another assumption's evidence reads the same);
  //   - in a sub-question without a result: what the engine recorded for it, unless the evidence above already
  //     shows the same fact (the same card state is not printed twice).
  const recorded = pointed.filter((item) => {
    if (!item.kind || cited.has(item) || citedTexts.has(item.text)) return false;
    if (!decided(item)) return true;          // a part without a result always says so, with its reason
    if (!answered.has(questionOf(item))) return !citedBodies.has(item.body || item.text);
    return !citedResults.has(item.branch);
  });
  const printed = new Set([...cited, ...recorded]);
  const shown = new Set([...printed].map((item) => item.branch));
  const results = new Set([...printed].filter(decided).map((item) => item.branch));
  return { ...base, mode: "sentences", answered, unsupported, cited: [...cited], recorded,
    branches: ran.map((branch) => ({ ...branch, covered: results.has(branch.key), shown: shown.has(branch.key) })) };
}

// A completed run without a conclusion used to show a list of observations. That list is
// not a player answer. A direct measurement already has its own result and limitations.
export function playerEngineStatus(digest) {
  const status = engineReproShownStatus(digest);
  if (!digest?.directMeasure && !conclusionBlock(digest?.conclusion, digest?.subQuestions)
      && [STATUS.OK, STATUS.PARTIAL, SNAPSHOT_STATUS].includes(status)) return NO_ANSWER_STATUS;
  return status;
}

/** Project a stored or freshly computed section onto the fields needed by all player views. */
export function playerEngineSection(section) {
  const { status, questionStatus, digest } = section;
  if (status === "not_started") return { status };
  if (status === "timeout") return { status, concise: `${CONCISE_HEADER}未完成\n\n引擎复现超时，暂时没有结果。` };
  const shownStatus = digest ? playerEngineStatus(digest) : section.shownStatus;
  const result = { status, ...(questionStatus ? { questionStatus } : {}), ...(shownStatus ? { shownStatus } : {}) };
  if (!digest) return { ...result, concise: section.concise || "" };
  if (shownStatus === STATUS.FAIL || shownStatus === STATUS.NA) {
    const refusal = ADMISSION_LIMIT_LINES[digest.admissionLimit];
    const reason = digest.notReproduced?.[0]?.text || reasonText(digest.reasonCodes);
    return { ...result, concise: refusal || `${CONCISE_HEADER}${shownStatus}\n\n原因：${sentence(reason)}` };
  }
  const { conclusion, directMeasure } = digest;
  const lines = [`${CONCISE_HEADER}${shownStatus}`];
  const cover = coverage(digest);
  if (directMeasure) {
    lines.push(CONCISE_CONCLUSION_LEAD + sentence(directMeasure.body));
  } else if (cover.mode === "sentences") {
    const answers = [...conclusion.perQuestion].sort((a, b) => a.index - b.index).map((item) =>
      cover.unsupported.includes(item.index) ? "这一问没有得到可以确认的结果。" : sentence(item.sentence));
    lines.push(answers.length === 1 ? CONCISE_CONCLUSION_LEAD + answers[0] : answers.map((answer) => `- ${answer}`).join("\n"));
  } else if (cover.mode === "single" && !cover.unsupported.length) {
    lines.push(CONCISE_CONCLUSION_LEAD + sentence(conclusion.text));
  } else {
    lines.push(CONCISE_NO_CONCLUSION);
  }
  if (shownStatus !== NO_ANSWER_STATUS) {
    // Older records and direct measurements have no selection. Preserve their actual premises.
    const assumptions = conclusion?.assumptions ?? digestAssumptions(digest);
    if (assumptions.length) lines.push(`假设：${assumptions.join("，")}。`);
    if (digest.unusedNamedCards?.length) lines.push(`复现未包含题目中的${listText(digest.unusedNamedCards.map((n) => `「${n}」`))}。`);
    if (digest.unreviewed?.length) lines.push("本次复现未完全复核。");
    if (shownStatus === STATUS.PARTIAL && digest.notReproduced?.length && !conclusion?.perQuestion?.some((q) => q.verdict === "not_observable")) {
      lines.push(sentence(digest.notReproduced[0].text));
    }
    if (section.officialQaJudge?.status === "done" && officialQaLineApplies(digest)) {
      const official = officialQaExactLine(section.officialQaJudge.exact);
      if (official) lines.push(official);
    }
  }
  lines.push(CONCISE_DISCLAIMER);
  return { ...result, concise: lines.join("\n\n") };
}

// Web-only text for the collapsed panel. A saved link may already contain these strings.
// Only the display strings cross this boundary, not the raw digest or model metadata.
export function webEngineSection(section) {
  const summary = playerEngineSection(section);
  if (summary.status !== "done") return summary;
  const details = section.digest ? engineReproConciseText(section.digest, { detailsOnly: true }) : section.details;
  const replay = section.rendered;
  if (typeof details === "string" && details.trim()) summary.details = details;
  if (typeof replay === "string" && replay.trim()) summary.rendered = replay;
  return summary;
}

/**
 * The diagnostic section text. `officialQaMatches` are the official Q&A the judge called EXACT
 * ([{ title }]); they add the official-Q&A line to a completed reproduction (已复现 / 部分复现).
 * Paragraphs are separated by blank lines; a list block is a lead line followed by "- " items.
 */
export function engineReproConciseText(digest, { officialQaMatches = [], detailsOnly = false } = {}) {
  if (!digest || typeof digest !== "object") return "";
  const status = SHOWN_STATUS[digest.status] || STATUS.FAIL;
  if (detailsOnly && status !== STATUS.OK && status !== STATUS.PARTIAL) return "";
  if (status === STATUS.FAIL && ADMISSION_LIMIT_LINES[digest.admissionLimit]) return ADMISSION_LIMIT_LINES[digest.admissionLimit];
  const head = `${CONCISE_HEADER}${status}`;
  if (status === STATUS.NA) return [head, `原因：${reasonText(digest.reasonCodes)}。`].join("\n\n");
  const reasons = Array.isArray(digest.notReproduced) ? digest.notReproduced : [];
  if (status === STATUS.FAIL) {
    return [head, reasons.length ? reasonsBlock("原因：", reasons) : `原因：${reasonText(digest.reasonCodes)}。`, timeLimitLine(digest)]
      .filter(Boolean).join("\n\n");
  }

  const shownStatus = engineReproShownStatus(digest);
  const lines = detailsOnly ? [] : [`${CONCISE_HEADER}${shownStatus}`];
  const conclusionText = conclusionBlock(digest.conclusion, digest.subQuestions);
  const conclusion = conclusionText ? digest.conclusion : null;
  const observations = Array.isArray(digest.observations) ? digest.observations : [];
  const cover = coverage(digest);
  let listed = false;       // whether any engine observation is shown (the board and assumptions go with them)
  if (digest.directMeasure) {
    if (!detailsOnly) lines.push(`${CONCISE_CONCLUSION_LEAD}${sentence(digest.directMeasure.body)}`);
    listed = true;
  } else if (conclusion) {
    if (!detailsOnly) lines.push(conclusionText);
    const evidence = cleanTexts(detailsOnly ? cover.cited.map((item) => item.text) : conclusion.evidence);
    // printed in the reader's form (the stored answer cites the observation by the text the model was given)
    const shownAs = new Map(observations.filter((item) => item.show).map((item) => [item.text, item.show]));
    if (evidence.length) {
      const items = evidence.map((text) => `- ${shownAs.get(text) || text}`);
      // The web disclosure already supplies the evidence heading.
      if (!detailsOnly) items.unshift(CONCISE_EVIDENCE_LEAD);
      lines.push(items.join("\n"));
    }
    // A sentence that says "the engine's result is …" on observations that decided nothing (a record from
    // before the response check refused such a sentence): the part counts as having no result, and says so.
    if (cover.unsupported.length) {
      const which = cover.mode === "single" ? [] : cover.unsupported.map((index) => digest.subQuestions?.[index]?.label).filter(Boolean);
      lines.push(`注意：${which.length ? `${which.join("、")}的` : "上面的"}结论引用的引擎记录都没有给出确定的结果，这部分按没有得出结果计。`);
    }
    // what the engine recorded where the sentences leave the reader without a result (coverage)
    const recorded = listItems(cover.recorded, RECORDED_SHOWN);
    if (recorded.length) lines.push([CONCISE_RECORDED_LEAD, ...recorded].join("\n"));
    listed = evidence.length > 0 || recorded.length > 0;
  } else {
    const shown = fallbackItems(observations);
    // "运行结果" only when something listed is a result; check points that decided nothing are what was recorded
    const lead = cover.answered.size && shownStatus !== SNAPSHOT_STATUS ? CONCISE_RESULTS_LEAD : CONCISE_RECORDED_LEAD;
    if (shown.length) lines.push([lead, ...shown].join("\n"));
    else if (!detailsOnly) lines.push(CONCISE_NO_CONCLUSION);
    listed = shown.length > 0;
  }
  // The parts the replay ran for with nothing in the section at all: a sub-question, or one assumption of it.
  // (A check point that decided nothing is printed with its own reason; a part that could not be replayed is
  // under "没能复现的部分" with its reason.)
  // With sentences, a sub-question without a result already has its own sentence saying so; the line is for an
  // assumption that a sub-question with a result says nothing about.
  const silent = [...new Set(cover.branches.filter((branch) => branch.label && !branch.shown
    && (!conclusion || cover.answered.has(branch.question))).map((branch) => branch.label))];
  if (silent.length && (listed || conclusion)) {
    lines.push(`${CONCISE_UNANSWERED_LEAD}${silent.slice(0, 4).join("、")}${silent.length > 4 ? "等" : ""}——引擎跑完了步骤，但没有记录到要看的结果。`);
  }
  if (listed) {
    const boards = digestBoards(digest);
    if (boards.length === 1) lines.push(`局面：${boards[0].text}。`);
    else for (const board of boards) lines.push(`局面（${board.label}）：${board.text}。`);
    const assumptions = digestAssumptions(digest);
    // a question that named no card: the assumptions are where the planner says which cards it chose, so more of
    // them are shown
    const shown = digest.cardless ? 6 : 3;
    if (assumptions.length) lines.push(`假设：${assumptions.slice(0, shown).join("；")}${assumptions.length > shown ? "等" : ""}。`);
    const asked = digestAskedNames(digest);
    if (asked.length) lines.push(`卡名（题目里的叫法→ygopro 卡库里的名字）：${asked.slice(0, ASKED_NAMES_SHOWN).join("；")}${asked.length > ASKED_NAMES_SHOWN ? "等" : ""}。`);
    const placed = cleanTexts(digest.autoPlaced);
    if (placed.length) {
      lines.push(`${listText(placed.map((name) => `「${name}」`))}放在哪个格子，步骤里没有指定，引擎里放在第一个可用的格子。`);
    }
    // the model that controls the engine is meant to look at every run before its result is used
    if (Array.isArray(digest.unreviewed) && digest.unreviewed.length) {
      const which = cleanTexts(digest.unreviewed).slice(0, 3);
      lines.push(`注意：${which.length ? `${which.join("、")}的回放结果` : "这次回放的结果"}没有经过模型复核（模型没有回应，或已到时间、次数的上限），以上是照计划跑出的记录。`);
    }
  }
  const unused = cleanTexts(digest.unusedNamedCards);
  if (unused.length) lines.push(`注意：题目提到的${listText(unused.map((name) => `「${name}」`))}没有出现在引擎运行的局面里。`);
  // a branch whose check points were all unreached is already among the observations
  const unreproduced = reasons.filter((item) => !item.observedBranch);
  if (unreproduced.length) lines.push(reasonsBlock("没能复现的部分：", unreproduced));
  const limited = timeLimitLine(digest);
  if (limited) lines.push(limited);
  if (detailsOnly) return lines.join("\n\n");
  const officialQaLine = officialQaLineApplies(digest) ? officialQaExactLine(officialQaMatches) : "";
  if (officialQaLine) lines.push(officialQaLine);
  // (2026-12-15, the owner: no sentence about a card running on MyCard's pre-release script. The full replay
  // still records which script ran, aggregate.mjs; digest.prereleaseCards keeps the names.)
  lines.push(CONCISE_DISCLAIMER);
  return lines.join("\n\n");
}

// What the time limit kept from being done, in the reader's words. A run nobody looked at has its own line
// (unreviewed), so "look" is not repeated here.
const TIME_CUT_ZH = Object.freeze({ answers: "把引擎后面问的决定答完", rewrite: "重写计划再试一次", closing_sentence: "写出结论句" });
function timeLimitLine(digest) {
  const parts = (Array.isArray(digest?.timeLimit?.cut) ? digest.timeLimit.cut : []).map((x) => TIME_CUT_ZH[x]).filter(Boolean);
  if (!parts.length) return "";
  const seconds = Number(digest.timeLimit.seconds) > 0 ? ` ${digest.timeLimit.seconds} 秒的` : "";
  return `注意：这次复现有${seconds}时间限制，没有来得及${parts.join("、")}。`;
}

/** The planned starting boards of the branches that produced observations, one per distinct board. */
export function digestBoards(digest) {
  const boards = [];
  for (const sq of Array.isArray(digest?.subQuestions) ? digest.subQuestions : []) {
    for (const branch of Array.isArray(sq?.branches) ? sq.branches : []) {
      if (!(branch.ok || branch.probeNotReached || branch.probeObserved)) continue;
      const text = boardText(branch.board);
      if (text) boards.push({ label: branch.label, text });
    }
  }
  return [...new Map(boards.map((board) => [board.text, board])).values()];
}

/** The plan's assumptions plus each single-branch sub-question's own assumption, without duplicates. */
export function digestAssumptions(digest) {
  const assumptions = cleanTexts(digest?.assumptions);
  for (const sq of Array.isArray(digest?.subQuestions) ? digest.subQuestions : []) {
    const branches = Array.isArray(sq?.branches) ? sq.branches : [];
    if (branches.length === 1 && branches[0].assumption) assumptions.push(branches[0].assumption);
  }
  return [...new Set(assumptions.map(trimEndPunctuation).filter(Boolean))];
}

// The observations a section without a conclusion lists: check points, selections, the plan's result cards
// and life points. The whole-field listing, the cards that left the field and "nothing returned" are material
// for the conclusion call only. (An observation without a kind comes from an older digest and is listed.)
function listedObservations(observations) {
  return (Array.isArray(observations) ? observations : []).filter((item) => !item?.kind || LISTED_KINDS.has(item.kind));
}

// An optional repair of an already completed replay needs to produce something the short section can show.
export function branchHasVisibleResult(branch) {
  const { observations } = engineReproDigest({ subQuestions: [{ branches: [branch] }] });
  return listedObservations(observations).some(decided);
}

// The items a list shows, in their own order: about `cap` of them. Two kinds of lines are never dropped, so that
// the first line's claim about a part is always backed by what is printed: every part of the question (branch)
// keeps a line, its result when it has one; and every line that says why a part has no result (a check point
// that decided nothing, a selection the engine did not return) stays. The remaining places, up to `cap`, are
// filled in order.
function pickShown(items, cap) {
  if (items.length <= cap) return items;
  const keep = new Set(items.filter((item) => !decided(item)));
  for (const branch of new Set(items.map((item) => item.branch))) {
    const own = items.filter((item) => item.branch === branch);
    keep.add(own.find(decided) || own[0]);
  }
  for (const item of items) {
    if (keep.size >= cap) break;
    keep.add(item);
  }
  return items.filter((item) => keep.has(item));
}

// List items: the first shown observation of a branch carries the plan's own words for what that branch
// looks at ("observe——…"), as the short section always did.
function listItems(items, cap) {
  const seen = new Set();
  const picked = pickShown(items, cap);
  const shown = picked.map((item) => {
    const first = !seen.has(item.branch);
    seen.add(item.branch);
    // The plan's intended timing ("after X") is not evidence of that timing.
    if (!(first && item.observe) || ["state", "lp", "chain"].includes(item.kind)) return `- ${item.show || item.text}`;
    return `- ${item.label ? `${item.label}：` : ""}${trimEndPunctuation(item.observe)}——${item.plainBody || item.body}`;
  });
  if (items.length > picked.length) shown.push(`- 另有 ${items.length - picked.length} 条没有列出`);
  return shown;
}

// The fallback list (no conclusion sentence): the listed kinds of every branch.
function fallbackItems(observations) {
  return listItems(listedObservations(observations), FALLBACK_SHOWN);
}

function reasonsBlock(lead, items) {
  const distinct = [...new Map(items.map((item) => [`${item.label}|${item.text}`, item])).values()];
  const line = (item) => `${item.label ? `${item.label}：` : ""}${trimEndPunctuation(item.text)}`;
  if (distinct.length === 1) return `${lead}${line(distinct[0])}。`;
  const shown = distinct.slice(0, REASONS_SHOWN).map((item) => `- ${line(item)}`);
  if (distinct.length > REASONS_SHOWN) shown.push(`- 另有 ${distinct.length - REASONS_SHOWN} 处没有列出`);
  return [lead, ...shown].join("\n");
}

// "结论：<sentence>" for a question with one sub-question (and for an older record's single sentence);
// with several sub-questions a lead line and one "- 子问题 n「…」：<sentence>" item per sub-question, in order.
function conclusionBlock(conclusion, subQuestions = []) {
  if (!conclusion || typeof conclusion !== "object") return "";
  const list = Array.isArray(conclusion.perQuestion) ? conclusion.perQuestion.filter((item) => item?.sentence) : null;
  if (!list) return typeof conclusion.text === "string" && conclusion.text.trim() ? `${CONCISE_CONCLUSION_LEAD}${sentence(conclusion.text)}` : "";
  if (!list.length) return "";
  const questions = Array.isArray(subQuestions) ? subQuestions : [];
  if (questions.length <= 1 && list.length === 1) return `${CONCISE_CONCLUSION_LEAD}${sentence(list[0].sentence)}`;
  const label = (index) => questions[index]?.label || `子问题 ${index + 1}`;
  return [CONCISE_CONCLUSION_LEAD, ...[...list].sort((a, b) => a.index - b.index)
    .map((item) => `- ${label(item.index)}：${sentence(item.sentence)}`)].join("\n");
}

function sentence(text) {
  const value = String(text || "").replace(/\s+/gu, " ").trim();
  return /[。！？.!?]$/u.test(value) ? value : `${value}。`;
}

// A conclusion with one sentence per sub-question (conclusion.mjs, 2026-11-08: perQuestion, each with the
// index of its sub-question), or an older record's single sentence (text). The evidence is the union of the
// observations the sentences used, as stored with the conclusion.
function conclusionDigest(conclusion) {
  if (conclusion?.status !== "done") return null;
  // an observation a sentence cited: its id and the text the model was given
  const citations = (list) => (Array.isArray(list) ? list.filter((used) => used && typeof used === "object")
    .map((used) => ({ id: typeof used.id === "string" ? used.id : null, text: typeof used.text === "string" ? used.text : null })) : null);
  const used = citations(conclusion.used) || [];
  const evidence = used.map((item) => item.text).filter(Boolean);
  if (Array.isArray(conclusion.perQuestion)) {
    const perQuestion = conclusion.perQuestion
      .map((item) => ({ index: Number.isSafeInteger(item?.index) ? item.index : null, verdict: item?.verdict || null,
        sentence: typeof item?.sentence === "string" ? item.sentence.replace(/\s+/gu, " ").trim() : "",
        used: citations(item?.used) }))      // null when the record kept no citations for this sentence
      .filter((item) => item.index !== null && item.sentence);
    return perQuestion.length ? { perQuestion, evidence, used,
      ...(Array.isArray(conclusion.assumptions) ? { assumptions: cleanTexts(conclusion.assumptions) } : {}) } : null;
  }
  if (typeof conclusion.text !== "string" || !conclusion.text.trim()) return null;
  return { text: conclusion.text.trim(), evidence, used };
}

function branchDigest(branch, names, namedCodes, label) {
  const engine = branch?.engine || null;
  const outcome = branchOutcome(branch || {});
  const failure = reproductionFailure(branch);
  const turnPlayers = new Map((Array.isArray(engine?.decisions) ? engine.decisions : [])
    .map((entry) => [entry?.decision?.index, entry?.decision?.turn_player]));
  const probes = (engine?.probes || []).map((probe) => probeDigest(probe, names, turnPlayers, names.effects));
  // selection check points (plan select_probes): what the engine offered there, and the candidates the plan put
  // on both sides of the question's condition (their sides are the plan's description, not an engine result)
  const selectProbes = (Array.isArray(branch?.selectProbeResults) ? branch.selectProbeResults : [])
    .map((result) => selectProbeDigest(result, names));
  const selectCandidates = (Array.isArray(branch?.selectProbes) ? branch.selectProbes : []).flatMap((probe) =>
    (Array.isArray(probe?.candidates) ? probe.candidates : []).map((item) => ({ name: names.get(Number(item?.card)) || "卡",
      side: item?.side || null, from: item?.from || null })));
  const resultCards = Array.isArray(branch?.resultCards) ? branch.resultCards : [];
  // decisions marked for the result while the engine was answered one decision at a time (stepLoop.mjs)
  const noted = notedDigest(branch, engine, names);
  const hasChecks = probes.length > 0 || Boolean(branch?.selectProbes?.length) || noted.length > 0;
  return {
    label,
    assumption: typeof branch?.assumption === "string" && branch.assumption.trim() ? branch.assumption.trim() : null,
    // what the planner said this branch looks at (plan observe, at most 30 characters)
    observe: clipText(branch?.observe, OBSERVE_MAX_CHARS),
    ok: outcome.ok,
    reason: outcome.reason,
    probeObserved: outcome.observed === true && !outcome.ok,
    probeNotReached: ["probe_not_reached", "probe_interval_incomplete"].includes(failure?.reason),
    probes,
    noted,
    selectProbes,
    selectCandidates,
    failure: outcome.ok ? null : failureDigest({ ...engine, failure }, names, branch?.actions?.setup),
    // the step driver's own end (stepLoop.mjs), when it is why the branch has no result
    stepNote: outcome.ok ? null : STEP_END_PLAIN[failure?.reason === "board_rejected" ? "board_rejected"
      : failure?.reason === "step_unfinished" ? failure.stopped : null] || null,
    // Each requested end-state observation is independent of the decision or selection checks.
    end: outcome.ok && (!hasChecks || resultCards.length || branch?.resultLp)
      ? endStateDigest(engine, branch?.scenario, names, resultCards, branch?.resultLp === true,
        hasChecks && !resultCards.length) : null,
    board: boardDigest(branch?.scenario, names, namedCodes),
    // the duel ended during the replay (the engine's win event): who won and why, whatever the check points
    duel: duelEnd(engine),
    // for a result question: the chains of the replay where something answered something (two links or more,
    // or a negation), so that the result cards can be read with what was activated against what (2026-12-02:
    // "会被无效吗" questions showed the final card states only)
    chains: Array.isArray(branch?.resultCards) && branch.resultCards.length ? chainSummaries(engine, names) : [],
    // the cards the plan said answer the question (plan result_cards), by name
    resultCards: (Array.isArray(branch?.resultCards) ? branch.resultCards : [])
      .map(({ card, controller }) => ({ card, controller, name: names.get(Number(card)) || "卡" })),
    // The plan check's and the engine validator's own texts are written for the planner and the logs
    // (card numbers, field names, JSON paths). The section shows `planProblemsPlain` (reproduce.mjs writes
    // it with the problems) and where in the board the engine refused the plan.
    planProblems: cleanTexts(branch?.planProblems).map((text) => clipText(text, PROBLEM_MAX_CHARS)),
    planProblemsPlain: cleanTexts(branch?.planProblemsPlain).map((text) => clipText(text, PROBLEM_MAX_CHARS)),
    engineErrors: engine?.status === "invalid_input" ? problemTexts(engine.errors) : [],
    engineRefusal: engineRefusalText(engine),
    // cards whose zone the replay chose because the plan had no step for it (ocg-sim-core by "auto")
    autoPlaced: autoPlacedNames(engine, names),
    // whether the model that controls the engine looked at this run (stepLoop.mjs: every branch's own run is
    // shown to it once). false: the showing was due and did not happen (the call failed, or the time or the
    // answers ran out); absent: none was due (the answering is off, or the engine has no step interface).
    ...(reviewedByModel(branch) === null ? {} : { reviewed: reviewedByModel(branch) }),
  };
}

function reviewedByModel(branch) {
  if (branch?.stepSeen === true || Number(branch?.stepped) > 0) return true;
  return branch?.stepConfirm && typeof branch.stepConfirm === "object" ? false : null;
}

// The cards a replay placed in the first available zone: decisions answered by "auto" (the engine names the
// card being placed; an engine before 2026-11-29 never answers a zone by itself).
function autoPlacedNames(engine, names) {
  const placed = [];
  for (const entry of Array.isArray(engine?.decisions) ? engine.decisions : []) {
    if (entry?.by !== "auto") continue;
    const card = entry.decision?.card;
    const name = names.get(Number(card?.card)) || (typeof card?.name === "string" && card.name.trim() ? card.name.trim() : "卡");
    if (!placed.includes(name)) placed.push(name);
  }
  return placed;
}

// The question's cards that no branch uses anywhere: not on a planned board, in a step, a check point, a
// result card or a selection candidate, and not named by the engine's own log or end state either (a token
// or a card the replay itself brought out is not on the planned board). Identity only (card codes); what
// the omission means is not judged.
// The names the observations use are the ygopro card database's (zh-CN) names, which often differ from the way the
// question names the card (another translation, a nickname, the Japanese name): "黑衣龙 阿尔比昂" is 「黑衣龙 白界龙」 in
// ygopro. The card recognition's pairing is shown so a reader (and the conclusion call) can tell which card the
// observations are about, and can see a card that was recognized as the wrong one.
const ASKED_NAMES_KEPT = 6;
const ASKED_NAMES_SHOWN = 4;
function askedCardNames(record) {
  const out = [];
  for (const card of Array.isArray(record?.cards) ? record.cards : []) {
    const engine = typeof card?.engineName === "string" ? card.engineName.trim() : "";
    const asked = (Array.isArray(card?.mentionedAs) ? card.mentionedAs : [])
      .filter((name) => typeof name === "string").map((name) => name.trim()).filter(Boolean);
    if (!engine || !asked.length || asked.includes(engine)) continue;
    if (!out.some((item) => item.asked === asked[0] && item.engine === engine)) out.push({ asked: asked[0], engine });
  }
  return out.slice(0, ASKED_NAMES_KEPT);
}

/** "「黑衣龙 阿尔比昂」→「黑衣龙 白界龙」": the question's wording of a card and its ygopro name, where they differ. */
export function digestAskedNames(digest) {
  return (Array.isArray(digest?.askedNames) ? digest.askedNames : [])
    .filter((item) => typeof item?.asked === "string" && item.asked && typeof item?.engine === "string" && item.engine)
    .map((item) => `「${item.asked}」→「${item.engine}」`);
}

function unusedNamedCards(record) {
  const branches = (Array.isArray(record?.subQuestions) ? record.subQuestions : [])
    .flatMap((sq) => (sq?.unrepresentable ? [] : Array.isArray(sq?.branches) ? sq.branches : []));
  if (!branches.length) return [];
  const used = new Set(branches.flatMap(branchCardCodes));
  return [...new Set((Array.isArray(record.cards) ? record.cards : [])
    .filter((card) => Number.isSafeInteger(Number(card?.code)) && Number(card.code) > 0 && !used.has(Number(card.code)))
    .map((card) => (typeof card.engineName === "string" ? card.engineName.trim() : "")).filter(Boolean))];
}

function branchCardCodes(branch) {
  const codes = [];
  const add = (value) => { const code = Number(value); if (Number.isSafeInteger(code) && code > 0) codes.push(code); };
  for (const player of Array.isArray(branch?.scenario?.players) ? branch.scenario.players : []) {
    if (!player || typeof player !== "object") continue;
    for (const key of ["hand", "deck", "extra", "extra_faceup", "grave"]) for (const code of player[key] || []) add(code);
    for (const card of player.removed || []) add(card?.code);
    for (const monster of player.mzone || []) { add(monster?.code); for (const material of monster?.overlay || []) add(material); }
    for (const card of player.szone || []) add(card?.code);
    add(player.fzone?.code);
    for (const card of player.pzone || []) add(card?.code);
  }
  for (const step of Array.isArray(branch?.actions?.setup) ? branch.actions.setup : []) {
    add(step?.choose?.card);
    for (const card of step?.choose?.cards || []) add(card?.card);
    if (step?.decision === "announce_card") add(step?.choose?.value);
  }
  for (const probe of Array.isArray(branch?.actions?.probes) ? branch.actions.probes : []) add(probe?.target?.card);
  for (const card of Array.isArray(branch?.resultCards) ? branch.resultCards : []) add(card?.card);
  for (const probe of Array.isArray(branch?.selectProbes) ? branch.selectProbes : []) {
    for (const card of probe?.candidates || []) add(card?.card);
  }
  const engine = branch?.engine;
  for (const probe of Array.isArray(engine?.probes) ? engine.probes : []) add(probe?.target?.card);
  for (const event of Array.isArray(engine?.log) ? engine.log : []) add(event?.card);
  const players = engine?.state?.players;
  for (const side of players && typeof players === "object" ? Object.values(players) : []) {
    for (const zone of ["mzone", "szone", "fzone", "pzone"]) {
      const value = side?.[zone];
      // the engine's state entries carry the card number as `card`
      for (const entry of Array.isArray(value) ? value : value && typeof value === "object" ? [value] : []) add(entry?.card);
    }
  }
  return codes;
}

function branchLabel(branch) {
  return branch?.assumption ? `假设「${trimEndPunctuation(branch.assumption)}」` : "无额外假设";
}

// ---------------------------------------------------------------------------------------------------
// Observations: what the engine reported, one numbered item each, in record order.
// ---------------------------------------------------------------------------------------------------

function collectObservations(subQuestions) {
  const items = [];
  subQuestions.forEach((sq, sqIndex) => {
    (sq.branches || []).forEach((branch, branchIndex) => {
      // a branch whose check points were not all reached still reports what each of them saw
      if (!(branch.ok || branch.probeNotReached || branch.probeObserved)) return;
      // an "empty" item says the engine reported nothing to look at; it is listed but is not a result
      // a check point that was never reached (or cut short) is listed with its reason, but decided nothing
      const list = [...(branch.duel ? [{ body: duelEndText(branch.duel), kind: "duel" }] : []),
        ...branch.probes.map((probe) => ({ body: probeSentence(probe), kind: "probe",
        ...(probeDecided(probe) ? {} : { undecided: true }) })),
        ...(branch.noted || []).map((item) => ({ body: notedSentence(item), kind: "noted" })),
        ...(branch.selectProbes || []).map((probe) => ({ body: selectSentence(probe), kind: "select", empty: probe.status !== "observed" })),
        ...(branch.end ? endObservationItems(branch.end) : []),
        // after the branch's own observations, so that adding them left the numbering of those unchanged
        ...(branch.chains || []).map((chain) => ({ body: chainText(chain), kind: "chain" }))];
      if (!list.length) list.push({ body: "引擎做完了计划里的操作，没有返回之后的局面", kind: "none", empty: true });
      list.forEach((item, index) => items.push({ ...item, label: branch.label, branch: `${sqIndex}/${branchIndex}`,
        question: sqIndex, first: index === 0, observe: branch.observe || null }));
    });
  });
  // `text` is what the model that writes the answer is given, and what a stored answer cites; `show` is the same
  // observation as the section prints it for the reader (cardStatePlain), where that differs
  return items.map(({ plain, ...item }, index) => ({ id: `o${index + 1}`, text: item.label ? `${item.label}：${item.body}` : item.body,
    ...(plain && plain !== item.body ? { show: item.label ? `${item.label}：${plain}` : plain, plainBody: plain } : {}), ...item }));
}

// A decision marked for the result (stepLoop.mjs "note"), from the engine's record of the final replay: who was
// asked what and when, what the engine offered there, and what this run answered. null entries (a decision the
// final replay no longer has, after going back to an earlier one) are left out.
function notedDigest(branch, engine, names) {
  const records = Array.isArray(engine?.decisions) ? engine.decisions : [];
  const waiting = engine?.pending?.decision || engine?.failure?.decision || null;
  return (Array.isArray(branch?.noted) ? branch.noted : []).flatMap((item) => {
    const record = records.find((entry) => entry?.decision?.index === item?.decision && entry.choice !== "decline") || null;
    const d = record?.decision || (waiting?.index === item?.decision ? waiting : null);
    if (!d) return [];
    const options = (Array.isArray(d.options) ? d.options : [])
      .map((option) => ({ id: option.id, label: optionLabel(option, names) })).filter((option) => option.label);
    const choice = record && record.by !== "end" ? record.choice : null;
    const chosen = Array.isArray(choice) ? options.filter((option) => choice.includes(option.id)).map((option) => option.label)
      : choice === "pass" ? ["不发动"] : [];
    const time = timeLabel(d.phase, d.turn_player, d.player, d.timing?.at);
    const chain = windowChainText(d);
    return [{ player: d.player, kind: d.kind, offer: d.kind === "effect_yn" && d.activation_offer === true,
      card: typeof d.card?.name === "string" ? d.card.name : null, prompt: promptText(d), hint: selectionHint(d),
      when: time ? `${time}${chain ? `（${chain}）` : ""}` : chain || null,
      options: options.map((option) => option.label), chosen, answered: choice !== null && choice !== undefined }];
  });
}

const NOTED_OPTIONS_SHOWN = 8;
function notedSentence(item) {
  const who = SIDE[item.player] || "";
  const at = item.when ? `在${item.when}` : "";
  const yesNo = item.kind === "effect_yn" || item.kind === "yesno";
  let asked;
  if (item.offer) asked = `${who}${at}可以选择是否发动「${item.card || "卡"}」的效果`;
  else if (item.prompt) asked = `${who}${at}被询问「${item.prompt}」`;
  else asked = `${who}${at}要做的是${DECISION_ZH[item.kind] || "一个选择"}${item.hint ? `（引擎的提示：${item.hint}）` : ""}`;
  // a yes/no question has nothing to list; any other choice is read by what the engine offered there
  const offered = !yesNo && item.options.length
    ? `，引擎给出的选项是：${item.options.slice(0, NOTED_OPTIONS_SHOWN).join("、")}${item.options.length > NOTED_OPTIONS_SHOWN ? "等" : ""}` : "";
  const answer = !item.answered ? "；这次运行停在这里，没有作答"
    : item.chosen.length ? `；这次运行里选了「${item.chosen.join("、")}」` : "";
  return `${asked}${offered}${answer}`;
}

// A check point decided something when the engine said the target was or was not offered and, for a check
// point that asked about one effect of a card, said so of that effect. An activation the engine could only
// tie to the card ("只能确认到卡") does not say whether the effect asked about can be activated (2026-11-29
// review: such a check point alone read 已复现).
function probeDecided(probe) {
  return DEFINITE_PROBE_RESULTS.has(probe.result) && !(probe.effectNamed && probe.cardLevelOnly);
}

// The duel's end in the replay: the engine's win event (ocg-sim-core: winner 0 / 1, or null for a draw; from
// 2026-12-02 also the reason as strings.conf words it, e.g. 「魂之接力」特殊胜利). null when the duel went on.
function duelEnd(engine) {
  const log = Array.isArray(engine?.log) ? engine.log : [];
  const win = log.findLast((event) => event?.type === "win");
  if (!win) return null;
  return { winner: win.winner === 0 || win.winner === 1 ? win.winner : null,
    reason: typeof win.reason === "string" && win.reason.trim() ? win.reason.trim() : null };
}

// The chains of the replay (engine log: chaining / chain_negated / chain_disabled / chain_end) in which something
// answered something: two links or more, or a negated activation or effect. The last CHAINS_SHOWN of them.
const CHAINS_SHOWN = 2;
const CHAIN_LINKS_SHOWN = 5;
function chainSummaries(engine, names) {
  const log = Array.isArray(engine?.log) ? engine.log : [];
  const chains = [];
  let current = null;
  for (const event of log) {
    if (event?.type === "chaining") {
      current ??= { links: [] };
      const code = Number(event.card);
      current.links.push({ link: event.link, side: event.player, name: names.get(code) || event.name || "卡" });
    } else if (current && (event?.type === "chain_negated" || event?.type === "chain_disabled")) {
      const link = current.links.find((item) => item.link === event.link);
      if (link) link.negated = event.type === "chain_negated" ? "activation" : "effect";
    } else if (current && event?.type === "chain_end") {
      chains.push(current);
      current = null;
    }
  }
  if (current) chains.push({ ...current, open: true });
  return chains.filter((chain) => chain.links.length >= 2 || chain.links.some((link) => link.negated)).slice(-CHAINS_SHOWN);
}

// "连锁：1 我方「A」→ 2 对方「B」；2 的效果被无效，1 正常处理"
function chainText(chain) {
  const shown = chain.links.slice(0, CHAIN_LINKS_SHOWN);
  const links = shown.map((link) => `${link.link} ${SIDE[link.side] || ""}「${link.name}」`).join(" → ");
  const more = chain.links.length > shown.length ? ` → 等共 ${chain.links.length} 个` : "";
  const negated = chain.links.filter((link) => link.negated)
    .map((link) => `${link.link} 的${link.negated === "activation" ? "发动" : "效果"}被无效`);
  const outcome = chain.open ? "这组连锁在操作做完时还没有处理完"
    : negated.length ? negated.join("，") : "没有哪个发动或效果被无效";
  return `回放中的连锁：${links}${more}；${outcome}`;
}

function duelEndText({ winner, reason }) {
  const result = winner === null ? "平局" : `${SIDE[winner]}胜利`;
  return `决斗在这个过程中结束：${result}${reason ? `（${reason}）` : ""}`;
}

// One item per reported card (its full state), then life points that changed and the cards that left the
// field. Every card item says when: the moment the engine stopped (the next choice the plan had no step for).
// A replay that stopped at a choice in the middle of the processing (a check point had its result there; ocg-sim-core
// from 2026-12-04 also for a check point that waits for the end of its chain) has no state "after" to report: the
// cards and life points at that moment are not what the plan asked for. The item says so, and is not a result.
function endObservationItems(end) {
  if (end.stop && end.stop.settled === false) {
    const cards = (Array.isArray(end.focus) ? end.focus : []).map((state) => `「${state.name || "卡"}」`);
    const asked = [cards.length ? `${listText(cards)}处理后的状态` : null,
      end.lp?.length || end.missingLp?.length ? "处理后的基本分" : null].filter(Boolean);
    if (!asked.length) return [];
    const where = `回放停在${end.stop.time || "处理途中"}引擎等${SIDE[end.stop.player] || "玩家"}作答的地方`;
    return [{ body: `${where}，之后的处理没有进行，所以没有取${asked.join("和")}`, kind: cards.length ? "state" : "lp",
      ...(end.focus?.length === 1 && end.focus[0].reading ? { measure: true } : {}),
      undecided: true, empty: true }];
  }
  const when = end.stop?.time ? `到${end.stop.time}时，` : "操作做完后，";
  const lp = (end.lp || []).map(({ side, from, to, unchanged }) => (unchanged ? `${SIDE[side]} ${to}（没有变化）` : `${SIDE[side]} ${from}→${to}`));
  const lpItems = lp.length ? [{ body: `${when}基本分 ${lp.join("，")}`, kind: "lp" }] : [];
  if (end.missingLp?.length) lpItems.push({
    body: `${when}引擎没有返回${end.missingLp.map((side) => SIDE[side]).join("和")}的基本分`, kind: "lp", undecided: true, empty: true });
  // the plan's result cards, then life points that changed (a question about damage has no result card)
  // a result card that was not found while the engine left out some of the zones: nothing is decided about it
  if (Array.isArray(end.focus)) {
    return [...end.focus.map((state) => {
      if (state.reading) return { kind: "state", measure: true, body: state.reading.body, hasValue: state.reading.hasValue,
        ...(state.reading.decided ? {} : { undecided: true }) };
      const prefix = state.witness ? `${state.witness}。${when}` : when;
      return { body: `${prefix}${cardStateText(state)}`, plain: `${prefix}${cardStatePlain(state)}`, kind: "state",
        ...(state.location && !state.witness ? { snapshot: true } : {}),
        ...(state.unreported?.length === SEARCHED_ZONES.length ? { empty: true } : {}),
        ...(!state.location && state.unreported?.length ? { undecided: true } : {}) };
    }), ...lpItems];
  }
  const items = (end.field || []).map((state) => ({ body: `${when}${cardStateText(state)}`, plain: `${when}${cardStatePlain(state)}`, kind: "field" }));
  if (end.fieldOmitted) items.push({ body: `${when}场上另有 ${end.fieldOmitted} 张卡没有列出`, kind: "field" });
  if (!items.length) {
    items.push(end.fieldReported ? { body: `${when}双方场上都没有卡`, kind: "field" }
      : { body: `${when}引擎没有返回场上的卡`, kind: "none", empty: true });
  }
  items.push(...lpItems);
  for (const card of (end.left || []).slice(0, LEFT_CARDS_MAX)) {
    items.push({ body: `离开过场上的卡：「${card.name}」（${[card.reasons.join("、"), card.to].filter(Boolean).join("，")}）`, kind: "left" });
  }
  return items;
}

// The engine's end state for a branch without check points. The moment is the decision the replay
// stopped at (the harness records it with by "end"). With the plan's result_cards only those cards are
// reported (wherever they are); without them every card on both fields, life points that changed and the
// cards that left the field for a reason other than finishing their own resolution.
// `lpAsked` (the plan's result_lp): the question is about life points, so both sides are reported, changed or not.
// `lpOnly`: the branch has check points of its own, so only the life points are taken from the end state.
function endStateDigest(engine, scenario, names, resultCards = null, lpAsked = false, lpOnly = false) {
  const players = engine?.state?.players;
  if (!players && !lpAsked && !resultCards?.length) return null;
  const stateOf = (player) => players?.[player] || {};
  const log = Array.isArray(engine.log) ? engine.log : [];
  const field = fieldEntries(stateOf, names);
  const context = { names, field, log };
  const entries = Array.isArray(engine.decisions) ? engine.decisions : [];
  // where the replay stopped: its last record, or (a replay that ended at a decision marked for the result while
  // the engine still wanted an answer, stepLoop.mjs) the decision the engine reports as waiting
  const last = entries.length && entries.at(-1)?.by === "end" ? entries.at(-1).decision : engine.pending?.decision || null;
  const stop = last ? { kind: last.kind, player: last.player, phase: last.phase, turnPlayer: last.turn_player,
    at: last.timing?.at || null, chain: windowChainText(last) || null,
    // an action choice with no chain to resolve: what the plan did is done. Anything else is a choice the replay
    // stopped at because a check point had its result there, with the processing around it still unfinished.
    settled: ["idle", "battle"].includes(last.kind) && !last.in_activation && !last.in_resolution && !(last.chain_links > 0) } : null;
  if (stop) stop.time = momentText(stop);
  // life points that differ from the planned board (8000 when the plan wrote none)
  const lp = [0, 1].map((side) => {
    const from = Number(scenario?.players?.[side]?.lp ?? 8000);
    const to = stateOf(side).lp;
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    return from !== to ? { side, from, to } : lpAsked ? { side, from, to, unchanged: true } : null;
  }).filter(Boolean);
  const missingLp = lpAsked ? [0, 1].filter((side) => !lp.some((value) => value.side === side)) : [];
  if (lpOnly) return { stop, focus: [], lp, missingLp };
  if (Array.isArray(resultCards) && resultCards.length) {
    const links = stop?.settled ? finalChain(engine) : [];
    const focus = resultCards.map(({ card, controller, measure }) => {
      const copies = findCards(stateOf, field, card, controller);
      const selected = measure ? measuredCopy(copies, measure, links) : null;
      const found = selected ? selected.found : pickCopy(copies, log, card);
      let state;
      if (!found) {
        // "it is nowhere" holds only for the zones the engine reported (findCard reads a missing zone as empty)
        const sides = controller === 0 || controller === 1 ? [controller] : [0, 1];
        const unreported = SEARCHED_ZONES.filter((zone) => sides.some((side) => !Object.hasOwn(stateOf(side), zone)));
        state = { side: controller, name: names.get(card) || "卡", code: card, location: null,
          ...(selected?.ambiguous ? { ambiguous: true } : {}), ...(unreported.length ? { unreported } : {}) };
      } else {
        state = normalizeCardState(found.entry, { ...context, side: found.side, location: found.location, host: found.host });
        const others = otherCopies(copies, found);
        if (others.length) state.otherCopies = others;
        if (shownToOpponent(log, card, found.side)) state.shownToOpponent = true;
      }
      if (measure) {
        state.reading = measureResult({ measure, state, links, names, settled: stop?.settled === true, moment: stop?.time });
      } else {
        const witness = witnessedSelfEffect(links, state, names);
        if (witness) state.witness = witness;
      }
      return state;
    });
    return { stop, focus, lp, missingLp };
  }
  const shown = field.slice(0, FIELD_CARDS_MAX).map((item) => normalizeCardState(item.entry,
    { ...context, side: item.player, location: item.location }));
  const left = log.filter((event) => event?.type === "move"
    && ON_FIELD.has(event.from?.location) && !ON_FIELD.has(event.to?.location)
    && Array.isArray(event.reason) && event.reason.some((reason) => reason !== "rule"))
    .map((event) => ({ name: names.get(Number(event.card)) || (typeof event.name === "string" ? event.name : "卡"),
      reasons: event.reason.map((reason) => MOVE_REASON_ZH[reason]).filter(Boolean), to: DESTINATION_ZH[event.to?.location] || null }));
  // an engine that lists no zone at all reported nothing about the field (not "both fields are empty")
  const fieldReported = [0, 1].some((side) => ["mzone", "szone", "fzone", "pzone"].some((zone) => Object.hasOwn(stateOf(side), zone)));
  return { stop, field: shown, fieldOmitted: Math.max(0, field.length - shown.length), fieldReported, lp, missingLp, left };
}

// "我方战斗阶段" / "我方主要阶段1（连锁 1 处理中）" / "对方回合的伤害计算后": the turn player's phase or battle
// timing at the moment the engine stopped, with the chain state when the engine reports it.
function momentText(stop) {
  const side = SIDE[stop.turnPlayer] || "";
  let base = null;
  if (BATTLE_TIMING_ZH[stop.at]) base = `${side}回合的${BATTLE_TIMING_ZH[stop.at]}`;
  else if (stop.kind === "battle") base = `${side}战斗阶段`;
  else if (PHASE_ZH[stop.phase]) base = `${side}${PHASE_ZH[stop.phase]}`;
  if (!base) return null;
  return stop.chain ? `${base}（${stop.chain}）` : base;
}

// Every card on both fields, in zone order. A card the engine lists in its spell/trap zone at sequence 5
// is in the field zone (ygopro keeps the field zone there).
function fieldEntries(stateOf, names) {
  const out = [];
  for (const player of [0, 1]) {
    for (const zone of ["mzone", "szone", "fzone", "pzone"]) {
      const value = stateOf(player)[zone];
      const list = Array.isArray(value) ? value : value && typeof value === "object" ? [value] : [];
      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        const seq = Number.isSafeInteger(entry.seq) ? entry.seq : null;
        // a face-up Pendulum card at spell/trap zone 0 or 4 is in a pendulum zone (Master Rule 2020)
        const pendulum = zone === "szone" && (seq === 0 || seq === 4) && Number.isSafeInteger(entry.type) && (entry.type & 0x1000000)
          && String(entry.position || "").startsWith("faceup");
        out.push({ player, zone, location: zone === "szone" && seq === 5 ? "fzone" : pendulum ? "pzone" : zone, seq, entry,
          name: names.get(Number(entry.card)) || (typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : "卡") });
      }
    }
  }
  return out;
}

// The zones findCard looks in, as the engine's end state names them (the field and pendulum zones are part of
// its spell/trap zone list; Xyz materials come with their monster), and their names for the section.
const SEARCHED_ZONES = Object.freeze(["mzone", "szone", "hand", "grave", "removed", "extra", "deck"]);
const SEARCHED_ZONE_ZH = Object.freeze({ mzone: "怪兽区", szone: "魔法与陷阱区", hand: "手卡", grave: "墓地", removed: "除外区",
  extra: "额外卡组", deck: "卡组" });

// Every copy of the card in the zones the engine reported, in search order: the field, then hand, graveyard,
// banished, Extra Deck and Deck, then Xyz materials.
function findCards(stateOf, field, code, controller) {
  const sides = controller === 0 || controller === 1 ? [controller] : [0, 1];
  const found = [];
  for (const side of sides) {
    for (const item of field) {
      if (item.player === side && Number(item.entry.card) === code) found.push({ side, location: item.location, entry: item.entry });
    }
    for (const location of ["hand", "grave", "removed", "extra", "deck"]) {
      const list = Array.isArray(stateOf(side)[location]) ? stateOf(side)[location] : [];
      for (const entry of list) if (entry && typeof entry === "object" && Number(entry.card) === code) found.push({ side, location, entry });
    }
    for (const holder of field.filter((item) => item.player === side && item.location === "mzone")) {
      for (const material of Array.isArray(holder.entry.overlay) ? holder.entry.overlay : []) {
        if (Number(material && typeof material === "object" ? material.card : material) !== code) continue;
        found.push({ side, location: "overlay", host: holder.name, entry: material && typeof material === "object" ? material : { card: code } });
      }
    }
  }
  return found;
}

// The copy a result card is about when there are several (review 2026-12-02: a filler copy left in the Deck was
// reported while the copy that had become an Xyz material was the one the question was about): the copy the
// replay moved last, by where the log's last move of that card put it; without such a move, the first copy found.
const FIELD_LOCATION = (location) => (["fzone", "pzone"].includes(location) ? "szone" : location);
function pickCopy(copies, log, code) {
  if (copies.length < 2) return copies[0] || null;
  const sides = new Set(copies.map((copy) => copy.side));
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const event = log[i];
    if (event?.type !== "move" || Number(event.card) !== code || !event.to || !sides.has(event.to.player)) continue;
    const there = copies.filter((copy) => copy.side === event.to.player && FIELD_LOCATION(copy.location) === event.to.location);
    if (!there.length) continue;
    return there.find((copy) => Number.isSafeInteger(event.to.seq) && copy.entry?.seq === event.to.seq) || there[0];
  }
  return copies[0];
}

// The other copies of a result card, counted by side and zone ("我方卡组 1 张").
function otherCopies(copies, picked) {
  const counts = new Map();
  for (const copy of copies) {
    if (copy === picked) continue;
    const key = `${copy.side}:${copy.location}`;
    counts.set(key, { side: copy.side, location: copy.location, count: (counts.get(key)?.count || 0) + 1 });
  }
  return [...counts.values()];
}

// Whether the replay showed the card to the other player (the engine's confirm event, e.g. a card summoned face-down
// and then shown to the opponent, or a searched card shown from the hand; review 2026-12-02).
function shownToOpponent(log, code, side) {
  return log.some((event) => event?.type === "confirm" && (event.player === 0 || event.player === 1) && event.player !== side
    && Array.isArray(event.cards) && event.cards.some((item) => Number(item?.card) === code && item?.player === side));
}

/**
 * One card entry of the engine's state -> the full state structure used by the short section and the
 * conclusion call. Which fields a card has follows its current type when the engine reports it
 * (QUERY_TYPE), otherwise its zone (monster zone: monster fields; spell/trap, field and pendulum zones:
 * spell/trap fields). A field the engine did not report is listed in `missing` (shown as 未取得); a field
 * it reported as empty is listed in `none` ("没有…"); a field it reported as null does not apply.
 * `values` holds the reported values, `parts` their wording.
 *
 * context: { side, location, names: Map code->name, field: fieldEntries(...), log: engine move log, host }
 */
export function normalizeCardState(entry, { side = null, location = null, names = new Map(), field = null, log = [], host = null } = {}) {
  const card = entry && typeof entry === "object" ? entry : {};
  const has = (key) => Object.hasOwn(card, key);
  const code = Number(card.card);
  const state = { side, code: Number.isSafeInteger(code) ? code : null,
    name: names.get(code) || (typeof card.name === "string" && card.name.trim() ? card.name.trim() : "卡"),
    location, seq: Number.isSafeInteger(card.seq) ? card.seq : null, values: {}, parts: [], none: [], missing: [] };
  if (host) state.host = host;
  if (location === "overlay") return state;
  const { values, parts, none, missing } = state;
  const onField = ON_FIELD.has(location);
  const type = has("type") ? typeInfo(card.type) : null;

  if (onField) {
    if (has("position")) {
      values.position = card.position;
      const text = positionText(card.position, location);
      if (text) parts.push(text);
    } else missing.push("表示形式");
  } else if (has("position") && (location === "removed" || location === "extra")) {
    values.position = card.position;
    state.facing = String(card.position).startsWith("facedown") ? "里侧" : "表侧";
  }
  // the name the card has now when an effect changed it (ocg-sim-core code_now / name_now, 2026-12-02)
  const nowCode = Number(card.code_now);
  if (Number.isSafeInteger(nowCode) && nowCode > 0 && nowCode !== code) {
    const nowName = names.get(nowCode) || (typeof card.name_now === "string" && card.name_now.trim() ? card.name_now.trim() : "");
    if (nowName) {
      values.nameNow = nowName;
      parts.push(`卡名现在当作「${nowName}」`);
    }
  }
  if (type) {
    values.type = type.names;
    if (type.names.length) parts.push(`种类 ${type.names.join("/")}`);
  } else missing.push("种类");

  const statKeys = ["attribute", "race", "level", "rank", "link", "attack", "defense", "base_attack", "base_defense"];
  const monsterHere = type ? type.monster && !["szone", "fzone", "pzone"].includes(location) : location === "mzone";
  const offFieldUnknown = !type && !onField;
  if (monsterHere || (offFieldUnknown && statKeys.some(has))) monsterStats(card, has, type, state);
  else if (offFieldUnknown) missing.push("属性、种族、等级、攻守等状态");

  if (has("lscale") || has("rscale")) {
    const left = reportedNumber(card.lscale);
    const right = reportedNumber(card.rscale);
    if (left !== null || right !== null) {
      values.scales = { left, right };
      if (left === right) parts.push(`灵摆刻度 ${left}`);
      else if (left === null) parts.push(`灵摆刻度 右 ${right}`);
      else if (right === null) parts.push(`灵摆刻度 左 ${left}`);
      else parts.push(`灵摆刻度 左 ${left} 右 ${right}`);
    }
  } else if (location === "pzone") missing.push("灵摆刻度");

  if (onField) {
    if (has("disabled")) {
      if (typeof card.disabled === "boolean") {
        values.disabled = card.disabled;
        parts.push(card.disabled ? "效果被无效" : "效果没有被无效");
      }
    } else missing.push("效果是否被无效");
    listField(has, counterEntries(card.counters), "counters", "指示物", (counter) => counterText(counter), state);
    if (location === "mzone" && (!type || type.xyz)) {
      listField(has, card.overlay, "overlay", "超量素材",
        (item) => `「${names.get(Number(item && typeof item === "object" ? item.card : item)) || (item?.name ? String(item.name) : "卡")}」`, state);
    }
    if (location === "mzone") {
      // the equip cards on this monster: the spell/trap-zone cards whose equip target is it
      // (known when the engine reports equip targets, or when no card is outside the monster zones)
      const equipKnown = Array.isArray(field) && (field.every((item) => item.zone === "mzone")
        || field.some((item) => item.zone !== "mzone" && Object.hasOwn(item.entry, "equip_target")));
      if (equipKnown) {
        const equips = field.filter((item) => samePlace(item.entry.equip_target, { player: side, zone: "mzone", seq: state.seq }))
          .map((item) => `${item.player !== side ? `${SIDE[item.player] || ""}的` : ""}「${item.name}」`);
        values.equippedBy = equips;
        if (equips.length) parts.push(`装备卡 ${equips.join("、")}`);
        else none.push("装备卡");
      } else missing.push("装备卡");
    } else if (location === "szone" && (!type || type.equip)) {
      if (has("equip_target")) {
        if (card.equip_target && typeof card.equip_target === "object") {
          values.equipTarget = placeName(card.equip_target, { names, field, side });
          parts.push(`装备给${values.equipTarget}`);
        }
      } else missing.push("装备对象");
    }
    if (has("targets")) {
      const targets = (Array.isArray(card.targets) ? card.targets : []).map((place) => placeName(place, { names, field, side }));
      values.targets = targets;
      if (targets.length) parts.push(`以${targets.join("、")}为持续对象`);
      else none.push("持续对象");
    } else missing.push("持续对象");
    if (has("owner")) {
      values.owner = card.owner;
      if ((card.owner === 0 || card.owner === 1) && card.owner !== side) parts.push(`持有者 ${SIDE[card.owner]}`);
    } else missing.push("持有者");
  } else {
    const moved = lastMove(log, state.code, location);
    if (moved) state.moved = moved;
  }
  return state;
}

function monsterStats(card, has, type, state) {
  const { values, parts, missing } = state;
  for (const [key, label, table] of [["attribute", "属性", ATTRIBUTE_BITS], ["race", "种族", RACE_BITS]]) {
    if (!has(key)) { missing.push(label); continue; }
    if (card[key] === null) continue;
    values[key] = bitNames(card[key], table);
    parts.push(`${label} ${values[key].length ? values[key].join("、") : "无"}`);
  }
  const isLink = type ? type.link : has("link") && Number(card.link) > 0;
  const isXyz = type ? type.xyz : has("rank") && Number(card.rank) > 0;
  const numberStat = (key, label, missingLabel = label) => {
    if (!has(key)) { missing.push(missingLabel); return; }
    const value = reportedNumber(card[key]);
    if (value !== null) { values[key] = value; parts.push(`${label} ${value}`); }
  };
  if (isLink) {
    numberStat("link", "连接数");
    if (has("link_marker")) {
      if (card.link_marker !== null) {
        values.linkMarkers = bitNames(card.link_marker, LINK_MARKER_BITS);
        parts.push(`连接标记 ${values.linkMarkers.join("、") || "无"}`);
      }
    } else missing.push("连接标记");
  } else if (isXyz) {
    numberStat("rank", "阶级");
  } else numberStat("level", "等级", type ? "等级" : "等级/阶级/连接数");
  statPair(card, has, ["attack", "base_attack"], ["attack", "baseAttack"], "攻击力", state);
  if (!isLink) statPair(card, has, ["defense", "base_defense"], ["defense", "baseDefense"], "守备力", state);
}

// An explicit null is inapplicable, not the numeric value zero.
function reportedNumber(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// Current value with the original one ("攻击力 1900（原本 2500）"); a reported null does not apply; "?" for
// the engine's negative placeholder.
function statPair(card, has, [key, baseKey], [valueKey, baseValueKey], label, { values, parts, missing }) {
  const shown = (field) => (has(field) && Number.isFinite(card[field]) ? (card[field] < 0 ? "?" : String(card[field])) : null);
  const current = shown(key);
  const base = shown(baseKey);
  if (current !== null) values[valueKey] = card[key];
  if (base !== null) values[baseValueKey] = card[baseKey];
  if (current !== null) parts.push(`${label} ${current}${base !== null ? `（原本 ${base}）` : ""}`);
  else if (base !== null) parts.push(`原本${label} ${base}`);
  if (!has(key)) missing.push(label);
  if (!has(baseKey)) missing.push(`原本${label}`);
}

function listField(has, value, key, label, render, { values, parts, none, missing }) {
  if (!has(key)) { missing.push(label); return; }
  const items = (Array.isArray(value) ? value : []).map(render).filter(Boolean);
  values[key] = items;
  if (items.length) parts.push(`${label} ${items.join("、")}`);
  else none.push(label);
}

function counterText(counter) {
  if (!counter || typeof counter !== "object") return null;
  const count = Number(counter.count);
  const type = Number(counter.type);
  const name = typeof counter.name === "string" && counter.name.trim() ? counter.name.trim()
    : Number.isSafeInteger(type) ? `种类 0x${type.toString(16)} 的指示物` : "指示物";
  return Number.isFinite(count) ? `${name} ${count} 个` : name;
}

// Older engine snapshots stored counters as { "0x1": 2 }; preserve those observations
// while the complete-state engine uses [{ type, count, name }].
function counterEntries(value) {
  if (Array.isArray(value) || !value || typeof value !== "object") return value;
  return Object.entries(value).map(([type, count]) => ({ type: Number(type), count }));
}

function samePlace(place, { player, zone, seq }) {
  return Boolean(place && typeof place === "object" && place.player === player && place.location === zone
    && Number.isSafeInteger(seq) && place.seq === seq);
}

// A card the engine names by place ({player, location, seq, card?}): its name on that field, else its
// passcode's name; the other player's card says whose it is.
function placeName(place, { names, field, side }) {
  const found = (Array.isArray(field) ? field : []).find((item) => item.player === place?.player && item.zone === place?.location && item.seq === place?.seq);
  const name = found?.name || names.get(Number(place?.card)) || (typeof place?.name === "string" && place.name ? place.name : "卡");
  return `${(place?.player === 0 || place?.player === 1) && place.player !== side ? `${SIDE[place.player]}的` : ""}「${name}」`;
}

// How a card off the field got where it is, from the engine's own move log ("破坏、战斗，从场上送去墓地").
function lastMove(log, code, location) {
  if (!Number.isSafeInteger(code) || !location) return null;
  const event = [...log].reverse().find((item) => item?.type === "move" && Number(item.card) === code && item.to?.location === location);
  if (!event) return null;
  const reasons = (Array.isArray(event.reason) ? event.reason : []).map((reason) => MOVE_REASON_ZH[reason]).filter(Boolean);
  const destination = DESTINATION_ZH[location] || "";
  const where = ON_FIELD.has(event.from?.location) && destination ? `从场上${destination}` : destination;
  return [reasons.join("、"), where].filter(Boolean).join("，") || null;
}

function typeInfo(value) {
  const names = bitNames(value, TYPE_BITS);
  if (Number.isSafeInteger(value)) {
    const bit = (mask) => (value & mask) !== 0;
    return { names, monster: bit(0x1), xyz: bit(0x800000), link: bit(0x4000000), equip: bit(0x40000) };
  }
  if (!names.length) return null;
  return { names, monster: names.includes("怪兽"), xyz: names.includes("超量"), link: names.includes("连接"), equip: names.includes("装备") };
}

// Bit flags as names (a table of [name, bit]); an engine that already sends names (array or string) is kept.
function bitNames(value, table) {
  if (Number.isSafeInteger(value)) return table.filter(([, bit]) => (value & bit) !== 0).map(([name]) => name);
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim());
  return typeof value === "string" && value.trim() ? [value.trim()] : [];
}

function positionText(position, location) {
  if (location === "mzone") return MONSTER_POSITION[position] ? `${MONSTER_POSITION[position]}表示` : null;
  if (String(position).startsWith("facedown")) return "盖放";
  return String(position).startsWith("faceup") ? "表侧表示" : null;
}

/**
 * One card state in words: "对方场上的「X」：表侧攻击表示，属性 暗，攻击力 1900（原本 2500），效果没有被无效，没有指示物；
 * 种类、持有者未取得". Off the field: "我方的「X」在墓地（破坏、战斗，从场上送去墓地）：…".
 */
export function cardStateText(state) {
  if (!state) return "";
  const who = SIDE[state.side] || "";
  if (!state.location) {
    // not found. Without a side both players' zones were searched; zones the engine did not report were not.
    const whose = who ? `${who}的` : "";
    if (Array.isArray(state.unreported) && state.unreported.length) {
      return `${whose}「${state.name}」不在引擎返回的区域里，但${state.unreported.map((zone) => SEARCHED_ZONE_ZH[zone] || zone).join("、")}${NOT_OBTAINED}，看不出它在哪里`;
    }
    return who ? `${who}的「${state.name}」不在场上，也不在手卡、墓地、除外区、卡组和额外卡组里`
      : `「${state.name}」不在双方的场上，也不在双方的手卡、墓地、除外区、卡组和额外卡组里`;
  }
  const parts = Array.isArray(state.parts) ? state.parts : [];
  const none = Array.isArray(state.none) ? state.none : [];
  const missing = Array.isArray(state.missing) ? state.missing : [];
  const shown = [parts.join("，"), none.length ? `没有${none.join("、")}` : ""].filter(Boolean).join("，");
  const detail = [shown, missing.length ? `${missing.join("、")}${NOT_OBTAINED}` : ""].filter(Boolean).join("；");
  const tail = `${detail ? `：${detail}` : ""}${cardNotesText(state)}`;
  if (state.location === "overlay") return `${who}场上「${state.host || "卡"}」的超量素材「${state.name}」${tail}`;
  if (ON_FIELD.has(state.location)) {
    const where = state.location === "fzone" ? "场地区" : state.location === "pzone" ? "灵摆区" : "场上";
    return `${who}${where}的「${state.name}」${tail}`;
  }
  const note = [state.facing, state.moved].filter(Boolean).join("，");
  return `${who}的「${state.name}」${LOCATION_ZH[state.location] || "不在场上"}${note ? `（${note}）` : ""}${tail}`;
}

/**
 * The same card state for the reader (the model that writes the answer is given cardStateText, with everything):
 * where the card is and how it stands, then its numbers the way players say them ("通常怪兽，炎属性·炎族·1 星，
 * 攻 100 / 守 2100"). The owner, 2026-12-04: the section has to read as people talk. An original value is repeated
 * only where the current one differs from it; what the card does not have (no counters, no equip cards, no lasting
 * targets) is not listed; copies of the same card that sit in a Deck are not mentioned; "效果没有被无效" is not said
 * of a monster that has no effect. Everything else the engine reported about the card as it stands is printed,
 * and so is what it did not return ("……未取得").
 */
export function cardStatePlain(state) {
  if (!state || !state.location || state.location === "overlay") return cardStateText(state);
  const v = state.values && typeof state.values === "object" ? state.values : {};
  const who = SIDE[state.side] || "";
  const number = (value) => (Number.isFinite(value) ? (value < 0 ? "?" : String(value)) : null);
  const pair = (label, now, base) => {
    const current = number(now);
    const original = number(base);
    if (current !== null) return `${label} ${current}${original !== null && original !== current ? `（原本 ${original}）` : ""}`;
    return original !== null ? `原本${label} ${original}` : null;
  };
  // "通常怪兽" / "效果·连接怪兽" / "永续魔法" / "反击陷阱"; a Spell or Trap with no further kind is a Normal one
  // ("通常魔法"), as players call it
  const kinds = Array.isArray(v.type) ? v.type : [];
  const base = ["怪兽", "魔法", "陷阱"].find((name) => kinds.includes(name));
  const further = kinds.filter((name) => name !== base);
  const kind = kinds.length ? (base ? `${further.length ? further.join("·") : base === "怪兽" ? "" : "通常"}${base}` : kinds.join("/")) : null;
  const effectless = base === "怪兽" && !kinds.includes("效果");
  const size = v.link !== undefined ? `连接 ${v.link}${v.linkMarkers?.length ? `（标记 ${v.linkMarkers.join("、")}）` : ""}`
    : v.rank !== undefined ? `${v.rank} 阶` : v.level !== undefined ? `${v.level} 星` : null;
  const build = [v.attribute?.length ? `${v.attribute.join("、")}属性` : null, v.race?.length ? `${v.race.join("、")}族` : null, size]
    .filter(Boolean).join("·");
  const power = [pair("攻", v.attack, v.baseAttack), pair("守", v.defense, v.baseDefense)].filter(Boolean).join(" / ");
  const scales = v.scales ? (v.scales.left === v.scales.right ? `灵摆刻度 ${v.scales.left}`
    : v.scales.left === null ? `灵摆刻度 右 ${v.scales.right}` : v.scales.right === null ? `灵摆刻度 左 ${v.scales.left}`
      : `灵摆刻度 左 ${v.scales.left} 右 ${v.scales.right}`) : null;
  // what the card is goes in brackets after its position; its numbers follow, so that a changed value
  // ("攻 3450（原本 2700）") is not bracketed twice
  const identity = [kind, build].filter(Boolean).join("，");
  const position = ON_FIELD.has(state.location) && v.position ? positionText(v.position, state.location) : null;
  const facts = [
    position ? `${position}${identity ? `（${identity}）` : ""}` : identity || null,
    power || null,
    scales,
    v.nameNow ? `卡名现在当作「${v.nameNow}」` : null,
    // "效果没有被无效" says nothing about a monster that has no effect (a Normal Monster, a non-Effect Fusion…):
    // left out for those; a negated card always says so
    typeof v.disabled === "boolean" ? (v.disabled ? "效果被无效" : (effectless ? null : "效果没有被无效")) : null,
    v.counters?.length ? v.counters.join("、") : null,
    v.overlay?.length ? `超量素材${v.overlay.join("、")}` : null,
    v.equippedBy?.length ? `装备着${v.equippedBy.join("、")}` : null,
    v.equipTarget ? `装备给${v.equipTarget}` : null,
    v.targets?.length ? `以${v.targets.join("、")}为持续对象` : null,
    (v.owner === 0 || v.owner === 1) && v.owner !== state.side ? `持有者是${SIDE[v.owner]}` : null,
  ].filter(Boolean);
  const missing = Array.isArray(state.missing) ? state.missing : [];
  const detail = [facts.join("，"), missing.length ? `${missing.join("、")}${NOT_OBTAINED}` : ""].filter(Boolean).join("；");
  const notes = [];
  if (state.shownToOpponent) notes.push(`回放中给${SIDE[1 - state.side] || "对方"}确认过这张卡`);
  const copies = (Array.isArray(state.otherCopies) ? state.otherCopies : []).filter(({ location }) => location !== "deck" && location !== "extra");
  if (copies.length) notes.push(`另有同名卡：${copies.map(({ side, location, count }) => `${SIDE[side] || ""}${COPY_ZONE_ZH[location] || location} ${count} 张`).join("、")}`);
  const tail = `${detail ? `：${detail}` : ""}${notes.length ? `；${notes.join("；")}` : ""}`;
  if (ON_FIELD.has(state.location)) {
    const where = state.location === "fzone" ? "场地区" : state.location === "pzone" ? "灵摆区" : "场上";
    return `${who}${where}的「${state.name}」${tail}`;
  }
  const note = [state.facing, state.moved].filter(Boolean).join("，");
  return `${who}的「${state.name}」${LOCATION_ZH[state.location] || "不在场上"}${note ? `（${note}）` : ""}${tail}`;
}

const COPY_ZONE_ZH = Object.freeze({ mzone: "怪兽区", szone: "魔法与陷阱区", fzone: "场地区", pzone: "灵摆区", hand: "手卡",
  grave: "墓地", removed: "除外区", extra: "额外卡组", deck: "卡组", overlay: "超量素材" });
// "；回放中给对方确认过这张卡；另有同名卡：我方卡组 1 张"
function cardNotesText(state) {
  const notes = [];
  if (state.shownToOpponent) notes.push(`回放中给${SIDE[1 - state.side] || "对方"}确认过这张卡`);
  if (Array.isArray(state.otherCopies) && state.otherCopies.length) {
    notes.push(`另有同名卡：${state.otherCopies.map(({ side, location, count }) => `${SIDE[side] || ""}${COPY_ZONE_ZH[location] || location} ${count} 张`).join("、")}`);
  }
  return notes.length ? `；${notes.join("；")}` : "";
}

// ---------------------------------------------------------------------------------------------------
// Why a part was not reproduced: the most specific record of each failed part.
// ---------------------------------------------------------------------------------------------------

function notReproducedReasons(record, subQuestions, errorCode) {
  // the whole run stopped: that is the only reason (its branches never ran)
  if (record.error) {
    if (Object.hasOwn(ADMISSION_LIMIT_LINES, errorCode)) return [];
    return [{ label: "", text: errorText(record.error, record.summary?.reasonCodes?.[0]) }];
  }
  if (record.preStatus) {
    if (record.preStatus.reason === "identity") return [{ label: "", text: identityText(record.preStatus) }];
    if (record.preStatus.reason === "no_script") return [{ label: "", text: noScriptText(record.preStatus) }];
    return [];
  }
  // no usable plan at all (the planner's rounds failed): that is the reason, whatever the invalid plan held
  if (record.planFailure || (!record.plan && (record.planFailures?.length || record.repairProblems?.length))) {
    return [{ label: "", text: planFailureText(record) }];
  }
  const items = [];
  const add = (label, text, extra = {}) => { if (text) items.push({ label, text: trimEndPunctuation(text), ...extra }); };
  for (const sq of subQuestions) {
    if (sq.unrepresentable) {
      add(sq.label, sq.unrepresentableReason ? `搭不出题目说的局面——${trimEndPunctuation(sq.unrepresentableReason)}` : REASON_PLAIN.unrepresentable);
      continue;
    }
    if (!sq.branches.length) add(sq.label, "计划没有给这一问写可以运行的局面，也没有写为什么搭不出");
    for (const branch of sq.branches) {
      if (branch.ok) continue;
      if (branch.probeNotReached && branch.probes.length) {
        add(branch.label, branch.probes.map(probeSentence).join("；"), { observedBranch: true });
        continue;
      }
      add(branch.label, branchFailureText(branch));
    }
  }
  return items;
}

function branchFailureText(branch) {
  if (branch.planProblems?.length) return planProblemsText(branch.planProblemsPlain);
  if (branch.engineRefusal) return branch.engineRefusal;
  return failureText(branch.failure) || branch.stepNote || REASON_PLAIN[branch.reason] || REASON_PLAIN.engine_error;
}

// A plan the checker refused. The checker's words stay in the record and the full replay.
function planProblemsText(plain) {
  const reasons = [...new Set(cleanTexts(plain))];
  if (!reasons.length) return "复现器为这一问写的局面和操作步骤没有通过格式检查，所以没有运行";
  return `复现器为这一问写的局面和操作步骤没有通过检查：${reasons.slice(0, 2).join("；")}${reasons.length > 2 ? "等" : ""}`;
}

// The engine refused the planned board or steps before running them (its validator: schema, unknown card,
// a board that cannot be built). Its messages are JSON paths and English; the section says which part.
const PATH_ZONE_ZH = Object.freeze({ hand: "手卡", deck: "卡组", grave: "墓地", removed: "除外的卡", extra_faceup: "额外卡组",
  extra: "额外卡组", mzone: "怪兽区", szone: "魔法与陷阱区", fzone: "场地区", pzone: "灵摆区" });
function engineRefusalText(engine) {
  if (!engine || engine.status === "replayed" || engine.failure) return null;
  const refused = engine.status === "invalid_input" || ["identity", "unrepresentable"].includes(engine.reason_code);
  if (!refused) return null;
  const where = [...new Set(problemTexts(engine.errors).map(pathPlace).filter(Boolean))];
  const part = where.length ? `（${where.slice(0, 2).join("、")}${where.length > 2 ? "等" : ""}）` : "";
  if (engine.reason_code === "identity") return `复现器写的局面里有 ygopro 卡库里没有的卡${part}，引擎没有运行`;
  if (engine.reason_code === "unrepresentable") return `复现器写的初始局面 ygopro 摆不出来${part}，引擎没有运行`;
  return `复现器写的局面或操作步骤不符合引擎的格式${part}，引擎没有运行`;
}

// "players[0].pzone[0]: …" -> "我方灵摆区"; "setup[3]…" -> "第 4 步操作"; "probes[0]…" -> "检查点". null when the
// message names no part.
function pathPlace(text) {
  const zone = /players\[([01])\]\.(hand|deck|grave|removed|extra_faceup|extra|mzone|szone|fzone|pzone)\b/u.exec(text);
  if (zone) return `${SIDE[Number(zone[1])]}${PATH_ZONE_ZH[zone[2]]}`;
  const player = /players\[([01])\]/u.exec(text);
  if (player) return `${SIDE[Number(player[1])]}的局面`;
  const step = /setup\[(\d+)\]/u.exec(text);
  if (step) return `第 ${Number(step[1]) + 1} 步操作`;
  if (/probes\[\d+\]/u.test(text)) return "检查点";
  return null;
}

// Each planner round's own outcome when no plan came out of it (reproduce.mjs planFailures).
function planFailureText(record) {
  const rounds = (Array.isArray(record.planFailures) ? record.planFailures : []).map((failure) => {
    const when = failure?.call === "repair" ? "修复时" : "第一次";
    if (failure?.kind === "truncated") return `${when}输出太长被截断`;
    if (failure?.kind === "not_json") return `${when}输出的格式不对`;
    // the checker's own words (field names, card numbers) stay in the record; `plain` is written with them
    const plain = [...new Set(cleanTexts(failure?.plain))].map((text) => clipText(text, PROBLEM_MAX_CHARS));
    return `${when}写的没通过格式检查${plain.length ? `（${plain.slice(0, 2).join("；")}${plain.length > 2 ? "等" : ""}）` : ""}`;
  });
  if (!rounds.length && cleanTexts(record.repairProblems).length) rounds.push("修复时写的没通过格式检查");
  return rounds.length ? `规划模型没有写出能交给引擎的局面和操作步骤：${rounds.join("；")}` : REASON_PLAIN.invalid_input;
}

function noScriptText(preStatus) {
  const names = cleanTexts(preStatus.noScript);
  if (!names.length) return REASON_PLAIN.no_script;
  return `${names.slice(0, 3).map((name) => `「${name}」`).join("、")}${names.length > 3 ? "等" : ""}在 ygopro 里还没有效果脚本`
    + "（萌卡已收录卡片资料，脚本还没写），没法用引擎复现";
}

function identityText(preStatus) {
  // unmapped: no ygopro card number is known for the card (the CID map has no entry); notInEngine: the engine
  // said its card database has no card with that number. Only the second is "卡库里找不到".
  const parts = [...cleanTexts(preStatus.unresolved).map((input) => `「${input}」没能确定是哪张卡`),
    ...cleanTexts(preStatus.unmapped).map((name) => `「${name}」还对应不到 ygopro 里的卡号`),
    ...cleanTexts(preStatus.notInEngine).map((name) => `「${name}」在 ygopro 的卡库里找不到`)];
  if (!parts.length) return REASON_PLAIN.identity;
  return `没法确认题目里的卡：${parts.slice(0, 3).join("；")}${parts.length > 3 ? "等" : ""}`;
}

function errorText(error, reasonCode) {
  // neither the engine nor a model had been asked yet (session.mjs): the section's own counter did not answer in time
  if (error?.stage === "admission" && Object.hasOwn(ERROR_NAME_PLAIN, error?.name)) return "网站后台的计数服务没有及时回应，复现没有开始";
  return ERROR_PLAIN[error?.code] || ERROR_NAME_PLAIN[error?.name] || REASON_PLAIN[reasonCode] || REASON_PLAIN.engine_error;
}

function problemTexts(value) {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return list.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).filter(Boolean)
    .map((text) => clipText(text, PROBLEM_MAX_CHARS)).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------
// A failed replay: where it stopped.
// ---------------------------------------------------------------------------------------------------

// Where a failed replay stopped (engine failure: the 0-based step, the step itself and the decision the
// engine was at), plus what the replay passed in between for a step that waits for a window (a chain or
// effect_yn step is matched against every window of its player and kind; the ones that do not match are
// passed): how many such windows came after the last executed step and whether one listed the step's card.
function failureDigest(engine, names, setup = []) {
  const failure = engine?.failure;
  if (!failure || typeof failure !== "object" || failure.reason === "probe_not_reached") return null;
  if (failure.reason === "required_decision_pending") {
    const d = failure.decision || {};
    // a yes/no question in the engine's own words (是否使用X的效果代替破坏？); null for the core's offer to activate
    return { reason: failure.reason, at: { player: d.player, kind: d.kind,
      card: names.get(Number(d.card?.card)) || d.card?.name || null, prompt: promptText(d) } };
  }
  if (failure.reason === "engine_rejected_response") {
    // The core answered MSG_RETRY to the response of the last executed step (harness RetryError); the
    // failure names that decision record but not the step, which the branch's own setup has.
    const last = failure.last_decision && typeof failure.last_decision === "object" ? failure.last_decision : null;
    const spec = Number.isSafeInteger(last?.step) && Array.isArray(setup) ? setup[last.step] : null;
    if (!spec || typeof spec !== "object") return null;
    return { reason: failure.reason, stepNumber: last.step + 1, step: stepText(spec, names), at: null };
  }
  const spec = failure.step_spec && typeof failure.step_spec === "object" ? failure.step_spec : null;
  if (!Number.isSafeInteger(failure.step) || !spec) return null;
  const decision = failure.decision && typeof failure.decision === "object" ? failure.decision : null;
  const entries = Array.isArray(engine.decisions) ? engine.decisions : [];
  const lastStepIndex = Math.max(-1, ...entries.filter((entry) => entry?.by === "setup")
    .map((entry) => (Number.isSafeInteger(entry?.decision?.index) ? entry.decision.index : -1)));
  const waitsForWindow = spec.decision === "chain" || spec.decision === "effect_yn";
  const stepCard = Number(spec.choose?.card);
  const passed = waitsForWindow ? entries.filter((entry) => entry?.by === "pass" && entry?.decision?.index > lastStepIndex
    && entry.decision.player === spec.player && (entry.decision.kind === "chain" || entry.decision.kind === "effect_yn")) : [];
  const listsCard = (d) => Number(d?.card?.card) === stepCard
    || (Array.isArray(d?.options) ? d.options : []).some((option) => Number(option?.card) === stepCard);
  const options = Array.isArray(decision?.options) ? decision.options : [];
  // effect_mismatch (ocg-sim-core, 2026-11-29): the step named an effect, the engine's activation offer names
  // only the card, and the activation that followed was not that effect (or never came)
  const activated = failure.detail && typeof failure.detail === "object" ? failure.detail.activated : undefined;
  return {
    reason: typeof failure.reason === "string" ? failure.reason : null,
    ...(failure.reason === "effect_mismatch" ? { activated: activated && typeof activated === "object"
      ? { sameCard: Number(activated.card) === Number(spec.choose?.card), described: Boolean(activated.desc),
        name: names.get(Number(activated.card)) || null } : null } : {}),
    stepNumber: failure.step + 1,
    step: stepText(spec, names),
    waitsForWindow,
    stepPlayer: spec.player,
    stepKind: spec.decision,
    hasCard: Number.isSafeInteger(stepCard),
    passedWindows: passed.length,
    // among them: yes/no questions about activating an effect, and windows that had anything on offer (such a
    // question, or a window listing at least one effect). What the sentence says happened is counted, not assumed.
    passedAsks: passed.filter((entry) => entry.decision.kind === "effect_yn").length,
    passedOffers: passed.filter((entry) => entry.decision.kind === "effect_yn"
      || (Array.isArray(entry.decision.options) && entry.decision.options.length > 0)).length,
    passedListedCard: Number.isSafeInteger(stepCard) && passed.some((entry) => listsCard(entry.decision)),
    // The step named an effect, and the choice it was held to lists an activation of that card at that place
    // without a description (the script gave the effect none): the engine cannot say whether it is that effect.
    unlabelled: Number.isSafeInteger(spec.choose?.desc) && options.some((option) => Number(option?.card) === stepCard
      && (option.cmd === "activate" || option.cmd === "chain") && !(Number(option.desc) > 0)
      && ["controller", "from", "seq"].every((key) => spec.choose[key] === undefined || spec.choose[key] === null || option[key] === spec.choose[key])),
    // The step said which card a zone or a position is chosen for, and the engine is asking for another card.
    otherCard: Number.isSafeInteger(stepCard) && Number.isSafeInteger(Number(decision?.card?.card)) && Number(decision.card.card) !== stepCard,
    at: decision ? {
      player: decision.player,
      kind: decision.kind,
      phase: decision.phase || null,
      card: names.get(Number(decision.card?.card)) || (typeof decision.card?.name === "string" ? decision.card.name : null),
      options: [...new Set(options.map((option) => optionLabel(option, names)).filter(Boolean))],
      sameAsStep: decision.player === spec.player && decision.kind === spec.decision,
    } : null,
  };
}

// The step in words: "对方发动「强制脱出装置」", "我方选择表示形式（表侧守备）".
function stepText(spec, names) {
  const who = SIDE[spec.player] || "";
  const choose = spec.choose && typeof spec.choose === "object" ? spec.choose : {};
  const name = (code) => `「${names.get(Number(code)) || "卡"}」`;
  switch (spec.decision) {
    case "idle": case "battle": case "chain":
      if (PHASE_CMD_ZH[choose.cmd]) return `${who}${PHASE_CMD_ZH[choose.cmd]}`;
      if (!choose.card) return `${who}的${DECISION_ZH[spec.decision]}`;
      if (choose.cmd === "attack") return `${who}以${name(choose.card)}攻击`;
      if (choose.cmd === "repos") return `${who}改变${name(choose.card)}的表示形式`;
      if (CMD_ZH[choose.cmd]) return `${who}${CMD_ZH[choose.cmd]}${name(choose.card)}`;
      return `${who}发动${name(choose.card)}`;
    case "effect_yn": case "yesno":
      return `${who}在${DECISION_ZH[spec.decision]}里选“${choose.answer === false ? "否" : "是"}”`;
    case "select_card": case "select_tribute": case "select_unselect": case "select_sum": {
      const picked = (Array.isArray(choose.cards) ? choose.cards : []).map((card) => name(card?.card));
      if (picked.length) return `${who}选择${listText(picked)}`;
      return choose.finish ? `${who}结束选择` : `${who}${DECISION_ZH[spec.decision]}`;
    }
    case "select_position":
      return `${who}选择表示形式${MONSTER_POSITION[choose.position] ? `（${MONSTER_POSITION[choose.position]}）` : ""}`;
    case "announce_card": return `${who}宣言卡名${choose.value ? name(choose.value) : ""}`;
    case "announce_number": return `${who}宣言数字${Number.isSafeInteger(choose.value) ? ` ${choose.value}` : ""}`;
    default: return `${who}${DECISION_ZH[spec.decision] || "的选择"}`;
  }
}

// One option of the decision a replay stopped at, without zone numbers.
function optionLabel(option, names) {
  if (!option || typeof option !== "object") return null;
  if (PHASE_CMD_ZH[option.cmd]) return PHASE_CMD_ZH[option.cmd];
  if (option.cmd === "yes") return "是";
  if (option.cmd === "no") return "否";
  if (option.cmd === "position") return MONSTER_POSITION[option.position] || null;
  if (option.cmd === "place") {
    const place = option.place || {};
    return place.zone ? `${SIDE[place.player] || ""}${place.zone === "mzone" ? "怪兽区域" : "魔法与陷阱区域"}` : null;
  }
  if (option.cmd === "option") return typeof option.desc_text === "string" && option.desc_text ? option.desc_text : "选项";
  const card = names.get(Number(option.card)) || (typeof option.name === "string" ? option.name : null);
  if (!card) return null;
  if (option.cmd === "attack") return `以${card}攻击`;
  if (option.cmd === "repos") return `改变${card}的表示形式`;
  if (CMD_ZH[option.cmd]) return `${CMD_ZH[option.cmd]}${card}`;
  if (option.cmd === "activate" || option.cmd === "chain") return `发动${card}`;
  return card;
}

// The choice a failed replay reached instead, in players' words: "我方的主要阶段1", "问我方是否发动效果".
function reachedText(at) {
  const who = SIDE[at.player] || "";
  if (at.kind === "idle") return `${who}的${PHASE_ZH[at.phase] || "回合"}`;
  if (at.kind === "battle") return `${who}的战斗阶段`;
  if (at.kind === "chain") return `${who}发动或连锁的机会`;
  if (at.kind === "effect_yn") return `问${who}是否发动效果`;
  return `${who}${DECISION_ZH[at.kind] || "的选择"}`;
}

// "复现到「对方发动「强制脱出装置」」这一步时走不下去了：之后对方有过发动或连锁的机会，但里面都没有这张卡".
// Players' words: no step numbers, no "计划". null without the step.
function failureText(failure) {
  if (failure?.reason === "required_decision_pending") {
    const at = failure.at;
    // 2026-12-04: a pending yes/no question read "引擎还在等我方是否发动效果的询问", which named neither the question
    // nor (for a question that is not an offer to activate) the right kind of thing
    if (at?.prompt) {
      return `写好的操作步骤都做完了，但引擎还在问${SIDE[at.player] || "玩家"}「${at.prompt}」，步骤里没有回答这一问，处理停在了半路`;
    }
    const what = at?.card && ["select_position", "select_place"].includes(at.kind)
      ? `为「${at.card}」${DECISION_ZH[at.kind]}`
      : at?.kind === "effect_yn" ? `回答是否发动${at.card ? `「${at.card}」的` : ""}效果` : DECISION_ZH[at?.kind] || "做选择";
    return `写好的操作步骤都做完了，但引擎还在等${SIDE[at?.player] || "玩家"}${what}，步骤里没有写这一项，处理停在了半路`;
  }
  if (!failure?.step) return null;
  const head = `复现到「${failure.step}」这一步时走不下去了`;
  const at = failure.at;
  const choices = at?.options?.length ? `（可选：${listText(at.options)}）` : "";
  let detail;
  if (failure.reason === "not_unique") detail = "引擎里有不止一个选项都符合这一步，没法确定是哪一个";
  else if (failure.reason === "setup_not_consumed") detail = "对局在这一步之前就结束了";
  else if (failure.reason === "engine_rejected_response") detail = "引擎不接受这个选择（例如选的卡不符合条件或张数不对）";
  // the step itself lacks what its kind of choice needs (the engine's "bad_step"): nothing about the game is said
  else if (failure.reason === "bad_step") detail = "这一步写得不完整（缺少这种选择必须写明的内容），引擎没法照着做";
  else if (failure.reason === "effect_mismatch") {
    const got = failure.activated;
    if (!got) detail = "这一步点名了要发动的效果，但引擎里没有出现这次发动，没法确认";
    else if (!got.sameCard) detail = `引擎在这里发动的是${got.name ? `「${got.name}」` : "另一张卡"}，不是这一步点名的效果`;
    else if (!got.described) detail = "引擎发动了这张卡的效果，但没有给出是哪一个效果，没法确认是不是这一步点名的那个";
    else detail = "引擎在这里发动的是这张卡的另一个效果，不是这一步点名的那个";
  } else if (failure.waitsForWindow) {
    const side = SIDE[failure.stepPlayer] || "";
    const asked = failure.stepKind === "effect_yn";
    // Each sentence states what the record shows: "was asked" needs a yes/no question among the passed windows,
    // "never asked again" needs none (2026-11-29: a step that gave a place and no card read "再也没有被问到"
    // although the question had come, for the card somewhere else).
    if (failure.passedListedCard) detail = "这张卡在之后的发动机会里出现过，但这一步写的时机、区域或效果没有对上";
    else if (asked && failure.passedAsks) {
      detail = failure.hasCard ? `之后${side}被问到是否发动效果时，问的都不是这张卡`
        : `之后${side}被问到过是否发动效果，但和这一步写的条件（时点、位置或效果）对不上`;
    } else if (asked) detail = `之后${side}再也没有被问到是否发动效果`;
    else if (failure.hasCard && failure.passedWindows) detail = `之后${side}有过发动或连锁的机会，但里面都没有这张卡`;
    else if (!failure.hasCard && failure.passedOffers) detail = `之后${side}有过发动或连锁的机会，但和这一步写的条件对不上`;
    else detail = `之后${side}再也没有发动或连锁的机会`;
    if (at && !at.sameAsStep) detail += `，接着就到了${reachedText(at)}`;
  } else if (at?.sameAsStep && failure.stepKind === "yesno") {
    // the answers of a yes/no are always there: what did not fit is the question (its card or its description)
    detail = "引擎这时问的是另一个是/否问题，和这一步写的卡或询问对不上";
  } else if (at?.sameAsStep && failure.otherCard && (at.kind === "select_place" || at.kind === "select_position")) {
    detail = `引擎这时是在为${at.card ? `「${at.card}」` : "另一张卡"}${DECISION_ZH[at.kind]}，不是这一步写的那张卡${choices}`;
  } else if (at?.sameAsStep && failure.unlabelled) {
    detail = `引擎列出了这张卡的发动，但没有说明是哪个效果，没法确认是不是这一步点名的那个${choices}`;
  } else if (at?.sameAsStep) detail = `引擎给出的选项里没有这一项${choices}`;
  else if (at) {
    const what = at.card && (at.kind === "select_position" || at.kind === "select_place")
      ? `为「${at.card}」${DECISION_ZH[at.kind]}` : DECISION_ZH[at.kind] || "做别的选择";
    detail = `引擎这时先要${SIDE[at.player] || ""}${what}${choices}，步骤里没有写这一项`;
  } else detail = REASON_PLAIN.action_mismatch;
  return `${head}：${detail}`;
}

// ---------------------------------------------------------------------------------------------------
// Check points (probes).
// ---------------------------------------------------------------------------------------------------

// The times of the windows that offered the target (of every window when none did), each with the chain
// state at that window when it differs between windows at the same time.
function probeDigest(probe, names, turnPlayers, effects = new Map()) {
  const windows = Array.isArray(probe?.windows) ? probe.windows : [];
  const target = probe?.target && typeof probe.target === "object" ? probe.target : {};
  const time = (window) => timeLabel(window?.phase, turnPlayers.get(window?.decision), probe?.player, window?.timing?.at);
  const items = windows.map((window) => ({ window, chain: windowChainText(window) }));
  const hits = items.filter(({ window }) => window?.contains_target);
  const given = (key) => target[key] !== undefined && target[key] !== null;
  // 0 is a description too (the effect the script gave none): a check point that wrote it named an effect
  const effectNamed = Number.isSafeInteger(target.desc) && target.desc >= 0;
  const result = probeResult(probe);
  return {
    player: probe?.player,
    result,
    card: names.get(Number(target.card)) || null,
    cmd: typeof target.cmd === "string" ? target.cmd : null,
    // where the check point said the card is: said back in every sentence about it
    place: ["controller", "from", "seq"].some(given)
      ? { controller: given("controller") ? target.controller : null, from: given("from") ? target.from : null,
        seq: given("seq") ? target.seq : null } : null,
    decisionKind: probe?.decision_kind || null,
    cardLevelOnly: probe?.card_level_only === true,
    // ocg-sim-core, 2026-11-29: the engine listed the target only as an option a step of the replay had
    // declined (the offer was made; the replay passed on it) ...
    declinedOnly: probe?.declined_only === true,
    // ... or a step declined it before the stretch this check point looks at (cardLevel: what was declined
    // was the engine's yes/no offer for the card, which does not say which effect it is for)
    declinedBefore: probe?.declined && typeof probe.declined === "object"
      ? { cardLevel: probe.declined.card_level_only === true } : null,
    interval: probe?.interval?.end === "chain_end" ? { end: "chain_end", completed: probe.interval.completed === true } : null,
    when: whenLabels(hits.length ? hits : items, time),
    // The chances of that kind the player had earlier in the stretch that did not list the target (2026-11-30: a
    // card first offered once the chain had resolved read like a card that could be chained; the engine's own
    // list of the stretch says it was not among the choices while the chain was being built).
    missedBefore: whenLabels(earlierMisses(items, hits), time),
    missedBeforeOffers: [...new Set(earlierMisses(items, hits).flatMap(({ window }) => window.options.map((option) => option.name)))].slice(0, 3),
    // how many decisions of the kind the check point looks at the engine put to that player in the stretch
    windowCount: items.length,
    prompts: [...new Set(hits.map(({ window }) => promptText(window)).filter(Boolean))],
    effects: offeredEffects(target, hits, probe?.decision_kind === "effect_yn" || probe?.decision_kind === "yesno"),
    offered: offeredCommands(target, hits),
    // the check point named one effect of the card (target.desc) and, when the card's strings have it, its text
    effectNamed,
    effectText: effectNamed ? effects.get(target.desc) || null : null,
    // An activation of the target the engine announced without listing it in the stretch (ocg-sim-core,
    // 2026-11-30): nobody chose it (automatic; duringResolution: another effect was being resolved), or a step
    // of the replay had chosen it (chosen). Neither flag: an engine before that date, which could not tell.
    automatic: result === "present_auto" && probe?.automatic === true,
    duringResolution: result === "present_auto" && probe?.during_resolution === true,
    chosen: result === "present_chosen" && probe?.chosen && typeof probe.chosen === "object"
      ? { kind: typeof probe.chosen.kind === "string" ? probe.chosen.kind : null, forced: probe.chosen.forced === true } : null,
    activatedText: Number.isSafeInteger(probe?.auto_desc) && probe.auto_desc > 0 ? effects.get(probe.auto_desc) || null : null,
    // where else in the stretch the engine showed this card without it being the target
    sameCard: sameCardDigest(probe, items, effects, names.get(Number(target.card)) || ""),
  };
}

// Only a chance that listed some card counts: the engine also asks when nothing at all can be activated, and such
// an empty list says nothing about the target in particular.
function earlierMisses(items, hits) {
  const order = (item) => Number(item.window?.decision);
  const first = Math.min(...hits.map(order).filter(Number.isFinite));
  const listsCards = (window) => Array.isArray(window?.options)
    && window.options.some((option) => typeof option?.name === "string" && option.name);
  return Number.isFinite(first)
    ? items.filter((item) => !item.window?.contains_target && order(item) < first && listsCards(item.window))
      .map((item) => ({ ...item, window: { ...item.window, options: item.window.options.filter((option) => typeof option?.name === "string" && option.name) } }))
    : [];
}

// The texts of the effect descriptions that are a card's own strings (code * 16 + index): what the engine's card
// info lists for the question's cards, and every text the engine sent with such a number in this record.
function effectTextIndex(record) {
  const texts = new Map();
  const add = (desc, text) => {
    const key = Number(desc);
    const value = typeof text === "string" ? text.replace(/\s+/gu, " ").trim() : "";
    if (Number.isSafeInteger(key) && key >= 16 && value && !texts.has(key)) texts.set(key, value);
  };
  for (const card of Array.isArray(record?.cards) ? record.cards : []) {
    for (const item of Array.isArray(card?.engine?.effect_descs) ? card.engine.effect_descs : []) add(item?.desc, item?.text);
  }
  const own = (card, desc, text) => { if (Math.floor(Number(desc) / 16) === Number(card)) add(desc, text); };
  for (const sq of Array.isArray(record?.subQuestions) ? record.subQuestions : []) {
    for (const branch of Array.isArray(sq?.branches) ? sq.branches : []) {
      const engine = branch?.engine;
      if (!engine || typeof engine !== "object") continue;
      for (const event of Array.isArray(engine.log) ? engine.log : []) if (event?.type === "chaining") own(event.card, event.desc, event.desc_text);
      const windows = (Array.isArray(engine.probes) ? engine.probes : []).flatMap((probe) => (Array.isArray(probe?.windows) ? probe.windows : []));
      const decisions = (Array.isArray(engine.decisions) ? engine.decisions : []).map((entry) => entry?.decision).filter(Boolean);
      for (const shown of [...windows, ...decisions]) {
        for (const option of Array.isArray(shown.options) ? shown.options : []) own(option?.card, option?.desc, option?.desc_text);
        if (shown.offered) own(shown.offered.card, shown.offered.desc, shown.offered.desc_text);
      }
    }
  }
  return texts;
}

// Where else the engine showed the check point's card in the stretch it looked at, without that being the
// target: another command or effect of the card, another place, another kind of decision, the other player,
// another timing, another yes/no about it, an activation of it that is not the target. A check point's result
// is about the target as it was written; these are what keep "not this one" from being read as "nothing about
// this card" (2026-11-30 review: the engine had asked about the card, for another of its effects, and the
// section said no inquiry about the card had appeared).
// The engine reports them as same_card (ocg-sim-core, 2026-11-30). For a result of an engine before that, they
// are read from the windows that did not list the target: there, whatever is shown of the card is not the target.
function sameCardDigest(probe, items, effects, name = "") {
  const code = Number(probe?.target?.card);
  if (!Number.isSafeInteger(code)) return [];
  const entries = Array.isArray(probe?.same_card) ? probe.same_card
    : items.filter(({ window }) => window && !window.contains_target).map(({ window }) => windowSighting(window, code, probe.player)).filter(Boolean);
  const text = (desc, own) => (typeof own === "string" && own.trim() ? own.replace(/\s+/gu, " ").trim() : effects.get(Number(desc)) || null);
  const seen = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const base = { player: entry.player, at: typeof entry.at === "string" ? entry.at : null };
    if (entry.event === "chaining") {
      seen.push({ ...base, type: "chaining", from: entry.from || null, effect: text(entry.desc, entry.desc_text),
        origin: entry.origin === "chosen" || entry.origin === "automatic" ? entry.origin : null });
    } else if (Array.isArray(entry.options)) {
      for (const option of entry.options) {
        if (!option || typeof option.cmd !== "string") continue;
        const activation = option.cmd === "activate" || option.cmd === "chain";
        const described = activation && Number(option.desc) > 0;     // 0: the script gave the effect no description
        seen.push({ ...base, type: "option", kind: entry.kind, cmd: option.cmd, controller: option.controller, from: option.from || null,
          effect: activation ? text(option.desc, option.desc_text) : null, described,
          // an effect with a description of its own that is not the one the check point named
          another: described && Number.isSafeInteger(probe.target.desc) && option.desc !== probe.target.desc });
      }
    } else if (entry.kind === "effect_yn" && entry.activation_offer === true) {
      const offered = entry.offered && typeof entry.offered === "object" ? entry.offered : null;
      // the check point named an effect (not this prompt itself), and the offer turned out to be for another one
      const named = Number.isSafeInteger(probe.target.desc) && probe.target.desc !== (Number(entry.desc) || 0);
      seen.push({ ...base, type: "offer", from: entry.card?.from || null, controller: entry.card?.controller,
        known: Boolean(offered), effect: offered ? text(offered.desc, offered.desc_text) : null,
        another: Boolean(offered) && named && Number(offered.desc) > 0 && offered.desc !== probe.target.desc });
    } else if (entry.kind === "effect_yn" || entry.kind === "yesno") {
      seen.push({ ...base, type: "prompt", prompt: promptText({ kind: entry.kind, desc: entry.desc, desc_text: entry.desc_text,
        card: { name } }) });
    }
  }
  return seen;
}

// One window that did not list the target, as a same_card entry (the engine's own shape).
function windowSighting(window, code, player) {
  const at = typeof window.timing?.at === "string" ? { at: window.timing.at } : {};
  if (window.kind === "effect_yn" || window.kind === "yesno") {
    const desc = Number(window.desc) || 0;
    const about = window.kind === "effect_yn" ? Number(window.card?.card) : desc >= 16 ? Math.floor(desc / 16) : NaN;
    if (about !== code) return null;
    return { decision: window.decision, kind: window.kind, player, ...at, desc: window.desc, desc_text: window.desc_text,
      ...(window.kind === "effect_yn" ? { card: window.card } : {}),
      ...(window.activation_offer === true ? { activation_offer: true } : {}),
      ...(window.offered ? { offered: window.offered } : {}) };
  }
  const options = (Array.isArray(window.options) ? window.options : []).filter((option) => Number(option?.card) === code);
  return options.length ? { decision: window.decision, kind: window.kind, player, ...at, options } : null;
}

// What the engine's yes/no activation offers in these windows were for, where the offer was about the target
// card at the place the check point gave. The offer itself names only the card; the engine finds the effect
// from the activation that follows a "yes" (in the replay, or on a second duel when no step accepted it) and
// reports it as the window's `offered` (ocg-sim-core, 2026-11-29).
function offersFor(target, items) {
  const code = Number(target?.card);
  if (!Number.isSafeInteger(code)) return [];
  const found = [];
  for (const { window } of items) {
    const offered = window?.offered;
    if (window?.kind !== "effect_yn" || !offered || typeof offered !== "object" || Number(offered.card) !== code) continue;
    const card = window.card && typeof window.card === "object" ? window.card : {};
    if (["controller", "from", "seq"].some((key) => target[key] !== undefined && target[key] !== null
      && card[key] !== undefined && card[key] !== target[key])) continue;
    found.push(offered);
  }
  return found;
}

// The options of the windows that listed the target which are about the target card itself (same card, and
// the controller / zone / sequence the check point gave).
function targetOptions(target, hits) {
  const code = Number(target?.card);
  if (!Number.isSafeInteger(code)) return [];
  const options = [];
  for (const { window } of hits) {
    for (const option of Array.isArray(window?.options) ? window.options : []) {
      if (Number(option?.card) !== code) continue;
      if (["controller", "from", "seq"].some((key) => target[key] !== undefined && target[key] !== null
        && option[key] !== undefined && option[key] !== target[key])) continue;
      options.push({ window, option });
    }
  }
  return options;
}

// What the engine offered for the target card where it listed it, as the engine's own commands of an action
// choice (Main Phase: summon / spsummon / repos / mset / sset / activate; Battle Phase: attack / activate).
// A check point that names no command lists the card whatever was offered for it, so a card that could only
// be Normal Summoned, set, turned or declared as an attacker reads "present" as well; the sentence then says
// what was offered instead of calling it an activation (2026-11-29). Empty for chain and yes/no windows and
// for a check point that names a command.
function offeredCommands(target, hits) {
  if (typeof target?.cmd === "string" && target.cmd) return [];
  const commands = [];
  for (const { window, option } of targetOptions(target, hits)) {
    if (window?.kind !== "idle" && window?.kind !== "battle") continue;
    if (typeof option.cmd === "string" && option.cmd && !commands.includes(option.cmd)) commands.push(option.cmd);
  }
  return commands;
}

// Which effect of the target card the engine offered: the engine's own label of each matching activation
// option in the windows that listed the target (cards.cdb strings, e.g. 星尘龙 "破坏场上卡的效果发动无效并破坏" /
// "回合结束时特殊召唤"). A probe that names only the card matches any of its effects, so "可以发动X" alone
// does not say which one was offered (2026-11-26 audit: 圣母悼歌③, 千枪龙②). Options without a label
// (the script set no description) add nothing. The engine's yes/no activation offer carries no effect
// identity itself; what it was for comes with the window as `offered` (offersFor).
function offeredEffects(target, hits, promptNamed = false) {
  const labels = [];
  for (const { option } of targetOptions(target, hits)) {
    if (option.cmd !== "activate" && option.cmd !== "chain") continue;
    if (target.desc !== undefined && target.desc !== null && option.desc && option.desc !== target.desc) continue;
    const label = typeof option.desc_text === "string" ? option.desc_text.replace(/\s+/gu, " ").trim() : "";
    if (label && !labels.includes(label)) labels.push(label);
  }
  for (const offered of offersFor(target, hits)) {
    // a yes/no check point's description names the prompt, not the effect: whatever the offer was for is said
    if (!promptNamed && target.desc !== undefined && target.desc !== null && offered.desc && offered.desc !== target.desc) continue;
    const label = typeof offered.desc_text === "string" ? offered.desc_text.replace(/\s+/gu, " ").trim() : "";
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

// What a yes/no prompt (effect_yn / yesno window) asked, from the engine's description string (the
// card name goes into [%ls]). null for the core's generic activation offer (desc 0 / 221), which the
// sentence calls an activation, and for windows of other kinds. A yes/no prompt that names the card is
// not necessarily an activation (a destruction replacement, a card's own string asked of the opponent),
// so it is quoted instead.
const GENERIC_PROMPTS = new Set([0, 221]);
function promptText(window) {
  if (window?.kind !== "effect_yn" && window?.kind !== "yesno") return null;
  const desc = Number(window.desc) || 0;
  if (window.kind === "effect_yn" && GENERIC_PROMPTS.has(desc)) return null;
  const text = typeof window.desc_text === "string" ? window.desc_text.trim() : "";
  if (!text) return null;
  const name = typeof window.card?.name === "string" ? window.card.name : "";
  return text.replaceAll("[%ls]", name).replaceAll("%ls", name);
}

// Times in order of first appearance. Windows at one time that differ in chain state are listed under it:
// "伤害计算前（连锁 1 处理前、连锁处理完毕后）"; an empty chain with nothing to tell reads "没有连锁时";
// an unknown state (older engine results) adds nothing.
function whenLabels(items, time) {
  const groups = new Map();
  for (const { window, chain } of items) {
    const label = time(window);
    if (!label) continue;
    if (!groups.has(label)) groups.set(label, []);
    const chains = groups.get(label);
    if (chain !== null && !chains.includes(chain)) chains.push(chain);
  }
  return [...groups].map(([label, chains]) => (chains.some(Boolean)
    ? `${label}（${chains.map((chain) => chain || "没有连锁时").join("、")}）` : label));
}

// The chain state of a probe window (or the decision the engine stopped at), from the engine's own fields
// (ocg-sim-core adapter, 2026-10-18; the engine's Chinese replay writes the same words): chain_links (links
// not yet resolved), in_activation / in_resolution, after_chain_end (empty chain right after a chain
// resolved at the same turn, phase and battle timing, no action choice since). null when the engine did
// not report it.
function windowChainText(window) {
  const links = window?.chain_links;
  if (!Number.isSafeInteger(links) || links < 0) return null;
  if (window.in_activation === true) return `连锁 ${links} 发动中`;
  if (window.in_resolution === true) return `连锁 ${links + 1} 处理中`;
  if (links > 0) return `连锁 ${links} 处理前`;
  return window.after_chain_end === true ? "连锁处理完毕后" : "";
}

// "主要阶段1" in the acting player's own turn, "我方主要阶段1" / "对方主要阶段1" otherwise.
// A battle timing, when the engine reports one, replaces the phase: "伤害计算前" in the acting
// player's own turn, "对方回合的伤害计算前" otherwise.
function timeLabel(phase, turnPlayer, actor, at = null) {
  const timingText = BATTLE_TIMING_ZH[at];
  if (timingText) return turnPlayer === actor || !SIDE[turnPlayer] ? timingText : `${SIDE[turnPlayer]}回合的${timingText}`;
  const phaseText = PHASE_ZH[phase];
  if (!phaseText) return null;
  return `${turnPlayer === actor ? "" : SIDE[turnPlayer] || ""}${phaseText}`;
}

// "通常召唤X" / "盖放X" / "改变X的表示形式" / "以X攻击": a command of an action choice about one card, in
// players' words. null for a command without a wording here.
function commandAction(cmd, name) {
  if (cmd === "attack") return `以${name}攻击`;
  if (cmd === "repos") return `改变${name}的表示形式`;
  return CMD_ZH[cmd] ? `${CMD_ZH[cmd]}${name}` : null;
}

// Where a check point said the card is, in players' words: "墓地的" / "对方怪兽区的" / "魔法与陷阱区第 2 格的"; ""
// when it named no place.
const TARGET_ZONE_ZH = Object.freeze({ hand: "手卡", deck: "卡组", grave: "墓地", removed: "除外区", extra: "额外卡组",
  mzone: "怪兽区", szone: "魔法与陷阱区", fzone: "场地区", pzone: "灵摆区", overlay: "超量素材" });
function placeWords(place) {
  if (!place) return "";
  const words = `${SIDE[place.controller] || ""}${TARGET_ZONE_ZH[place.from] || ""}${Number.isSafeInteger(place.seq) ? `第 ${place.seq + 1} 格` : ""}`;
  return words ? `${words}的` : "";
}

// The kinds of decision a check point looks at, as the place something is (not) listed in.
const LOOKED_AT_ZH = Object.freeze({ idle: "主要阶段的可选操作", battle: "战斗阶段的可选操作", chain: "发动或连锁的机会",
  effect_yn: "是否发动效果的询问", yesno: "是/否询问" });
const SAME_CARD_SHOWN = 3;

// One other sighting of the check point's card (sameCardDigest), in players' words.
function sightingWords(seen, name) {
  const who = SIDE[seen.player] || "";
  const timing = BATTLE_TIMING_ZH[seen.at] ? `${BATTLE_TIMING_ZH[seen.at]}，` : "";
  const where = placeWords({ controller: null, from: seen.from, seq: null });
  const effect = seen.effect ? `效果“${seen.effect}”` : "";
  if (seen.type === "option") {
    const activation = seen.cmd === "activate" || seen.cmd === "chain";
    const what = effect ? `的${effect}` : seen.another ? "的另一个效果" : seen.described ? "的一个效果" : "（引擎没有说明是哪个效果）";
    const action = activation ? `发动${where}${name}${what}` : commandAction(seen.cmd, `${where}${name}`) || `${where}${name}`;
    return `${timing}${who}${LOOKED_AT_ZH[seen.kind] || "选择"}里有「${action}」`;
  }
  if (seen.type === "offer") {
    const what = !seen.known ? "那次询问没有说明是哪个效果" : effect ? `问的是它的${effect}`
      : seen.another ? "问的是它的另一个效果" : "问的是它的一个引擎没有给出说明的效果";
    return `${timing}引擎问过${who}是否发动${where}${name}，${what}`;
  }
  if (seen.type === "prompt") return seen.prompt ? `${timing}引擎就这张卡问过${who}「${seen.prompt}」` : `${timing}引擎就这张卡问过${who}另一个是/否问题`;
  if (seen.type === "chaining") {
    const how = seen.origin === "chosen" ? "（操作步骤选的发动）" : seen.origin === "automatic" ? "（没有经过询问）" : "";
    return `${timing}${who}${where}${name}${effect ? `的${effect}` : "的一个效果"}进了连锁${how}`;
  }
  return null;
}

// "（同一段过程里，这张卡在别处出现过：…）" after a sentence that says the target, as written, was not there.
function sameCardTail(probe, name) {
  const texts = [...new Set((probe.sameCard || []).map((seen) => sightingWords(seen, name)).filter(Boolean))];
  if (!texts.length) return "";
  return `（同一段过程里，这张卡在别处出现过：${texts.slice(0, SAME_CARD_SHOWN).join("；")}${texts.length > SAME_CARD_SHOWN ? "等" : ""}）`;
}

// One sentence per check point. Every condition the check point wrote is said back (the card, where it is, which
// effect, which command, which kind of decision): a sentence says what the engine was asked, not more. A sentence
// that says the target was not there is followed by where else the card was shown (sameCardTail).
function probeSentence(probe) {
  const who = SIDE[probe.player] || "";
  const cardName = probe.card || "目标卡";
  const place = placeWords(probe.place);
  const shown = `${place}「${cardName}」`;      // 墓地的「X」
  const inner = `${place}${cardName}`;          // inside the brackets of an action: 「发动墓地的X」
  const at = probe.when?.length ? `在${listText(probe.when)}` : "";
  const activation = !probe.cmd || probe.cmd === "activate" || probe.cmd === "chain";
  // a phase command names no card (ocg-sim-core 2026-12-02): whether the player could move on to that phase
  const phaseAction = !probe.card && PHASE_CMD_ZH[probe.cmd] ? PHASE_CMD_ZH[probe.cmd] : null;
  const action = phaseAction || (activation ? `发动${inner}` : commandAction(probe.cmd, inner) || inner);
  const cardOnly = probe.cardLevelOnly ? "（只能确认到卡，不能确认是哪个效果）" : "";
  // the engine's own label of the offered effect(s), for an activation it listed as a choice
  const which = activation && !probe.cardLevelOnly && probe.effects?.length
    ? `（引擎给出的是这张卡的效果：${probe.effects.slice(0, 3).map((text) => `“${text}”`).join("、")}${probe.effects.length > 3 ? "等" : ""}）` : "";
  const yesNo = probe.decisionKind === "effect_yn" || probe.decisionKind === "yesno";
  // Until 2026-12-04 a question that had come while its chain was still unresolved read "（询问已出现，但这段连锁尚未
  // 处理完）": the engine then called such a replay unfinished. The question is the check point's result (ocg-sim-core
  // 2026-12-04); when it was asked is in the sentence ("连锁 n 处理中"), and a replay that broke off later says so itself.
  const pending = "";
  // The check point named no command and what the engine offered for the card was not an activation: the
  // sentence names what was offered (see offeredCommands).
  const others = !probe.cmd && Array.isArray(probe.offered) && probe.offered.length && !probe.offered.includes("activate")
    ? [...new Set(probe.offered.map((cmd) => commandAction(cmd, inner)).filter(Boolean))] : [];
  // The replay's own steps passed on the target: the engine made the offer, and that is what is reported.
  const passedHere = probe.declinedOnly ? "；复现的操作步骤在这里选择了不发动它" : "";
  const passedBefore = !probe.declinedBefore ? ""
    : probe.declinedBefore.cardLevel ? "（在这之前，操作步骤拒绝过一次这张卡的发动询问，那次询问不说明是哪个效果）"
      : "（在这之前，操作步骤已经对它选择过不发动）";
  const again = probe.declinedBefore && !probe.declinedBefore.cardLevel ? "再" : "";
  // what the check point asked about: the card, or the one effect of it that it named
  const asked = !probe.effectNamed ? shown : probe.effectText ? `${shown}的效果“${probe.effectText}”`
    : `所检查的「${cardName}」${place ? `（${place}那张）` : ""}那个效果`;
  // the effect of an activation the engine announced
  const activated = probe.activatedText ? `的效果“${probe.activatedText}”` : "的效果";
  const elsewhere = sameCardTail(probe, cardName);
  // earlier chances of the same kind in the stretch that did not list it
  const notBefore = probe.missedBefore?.length
    ? `（在这之前，${who}在${listText(probe.missedBefore)}也有过${LOOKED_AT_ZH[probe.decisionKind] || "选择"}，当时列出的是${listText((probe.missedBeforeOffers || []).map((name) => `「${name}」`))}，没有它）` : "";
  switch (probe.result) {
    case "present":
      if (yesNo && probe.prompts?.length) return `${who}${at}被询问${listText(probe.prompts.map((text) => `「${text}」`))}${pending}`;
      if (probe.decisionKind === "yesno") return `${who}${at}出现了与${shown}有关的是/否询问${pending}`;
      if (others.length) return `${who}${at}可以选择${listText(others.map((text) => `「${text}」`))}，没有出现「发动${inner}」的选项${elsewhere}${pending}`;
      // one effect was asked about and the engine could only tie the activation to the card: not an answer
      if (activation && probe.effectNamed && probe.cardLevelOnly) {
        return `${who}${at}有过一次${shown}的发动机会，但引擎没有说明那是这张卡的哪个效果，所以看不出所检查的那个效果能否发动${passedHere}${pending}`;
      }
      return `${who}${at}可以选择「${action}」${which}${cardOnly}${notBefore}${passedHere}${pending}`;
    case "present_auto":
      if (probe.effectNamed && probe.cardLevelOnly) {
        return `${shown}有一个效果没有经过选择就进了连锁，但引擎没有说明是哪个效果，所以看不出是不是所检查的那个`;
      }
      // An engine before 2026-11-30 reports this for any activation it had not listed in the stretch, also one a
      // step of the replay had chosen just before (review 2026-11-30: an optional trigger read "必发效果"). Only
      // the engine's own word that nobody chose it makes it the engine acting by itself.
      if (!probe.automatic) {
        return `${shown}${activated}进了连锁，而这段过程里引擎没有把它列为可以选择的发动；这份记录分不清它是必发效果，还是此前的操作步骤选的发动${cardOnly}`;
      }
      if (probe.duringResolution) return `${shown}${activated}是在另一个效果处理的过程中被直接发动的，引擎没有就这次发动询问${who || "玩家"}${cardOnly}`;
      return `引擎没有询问${who || "玩家"}，直接把${shown}${activated}放上了连锁（必发效果是这样处理的）${cardOnly}`;
    case "present_chosen": {
      if (probe.effectNamed && probe.cardLevelOnly) {
        return `复现的操作步骤选择了发动${shown}，但引擎没有说明发动的是哪个效果，所以看不出是不是所检查的那个`;
      }
      const how = probe.chosen?.kind === "effect_yn" ? "对引擎“是否发动”的询问回答了发动"
        : probe.chosen?.kind === "chain" ? "在发动或连锁的机会里选了它"
          : probe.chosen?.kind === "battle" ? "在战斗阶段选择了发动它" : probe.chosen?.kind === "idle" ? "在主要阶段选择了发动它" : "选择了发动它";
      // the chances of the kind this check point looks at that came after that step, none listing the target
      const after = probe.windowCount ? `；这一步之后${who}的 ${probe.windowCount} 次${LOOKED_AT_ZH[probe.decisionKind] || "选择"}里没有再列出它` : "";
      if (probe.chosen?.forced) {
        return `${shown}${activated}是必须发动的效果：引擎让${who || "玩家"}在同时要发动的效果里选处理顺序，复现的操作步骤选了它${after}${cardOnly}`;
      }
      return `${shown}${activated}进了连锁，是因为复现的操作步骤${how}：这是步骤的选择，不是引擎自动发动${after}${cardOnly}`;
    }
    case "absent": {
      if (yesNo) {
        // a check point that named a description asks for that one inquiry; the card may have been asked about otherwise
        const inquiry = probe.effectNamed ? `所检查的那个关于${shown}的询问` : `关于${shown}的${probe.cmd ? "发动询问" : "是/否询问"}`;
        const span = probe.interval?.completed ? `从观察开始到本次连锁处理完，${who}` : `${who}${at}`;
        return `${span}没有被问到${inquiry}${elsewhere}${passedBefore}`;
      }
      // an action choice (Main Phase / Battle Phase menu) is one kind of chance among others: say that it is the menu
      const menu = probe.decisionKind === "idle" || probe.decisionKind === "battle" ? "的可选操作里" : "";
      if (activation && (probe.effectNamed || probe.cmd || probe.decisionKind === "chain")) {
        return `${who}${at}${menu}没有${again}出现${asked}的发动机会${elsewhere}${passedBefore}`;
      }
      // an action choice asked for the card without a command: nothing of the card was among the options
      if (activation) return `${who}${at}${menu}没有${again}出现${shown}${elsewhere}${passedBefore}`;
      return `${who}${at}没有出现「${action}」的选项${elsewhere}`;
    }
    case "not_reached": {
      // No decision of that kind for that player in the interval (the core asks nothing when nothing can be
      // activated), so this check point decides nothing.
      const missing = probe.decisionKind === "effect_yn" ? `${who}一次也没有被询问是否发动效果`
        : probe.decisionKind === "yesno" ? `${who}没有遇到是/否的选择`
          : probe.decisionKind === "chain" ? `${who}一次也没有得到发动或连锁的机会`
            : probe.decisionKind === "idle" ? `没有轮到${who}在主要阶段行动`
              : probe.decisionKind === "battle" ? `没有轮到${who}在战斗阶段行动` : `没有轮到${who}做选择`;
      const open = probe.decisionKind === "yesno" ? `会不会被问到与${shown}有关的问题`
        : activation || probe.decisionKind === "effect_yn" ? `${asked}能否发动` : `能否「${action}」`;
      return `要看的这段过程里${missing}，所以看不出${open}${elsewhere}${passedBefore}`;
    }
    default: return "引擎提前停下了，没有看完要看的这段过程";
  }
}

// ---------------------------------------------------------------------------------------------------
// Selection check points (plan select_probes, read by selectProbes.mjs from the engine's decision record).
// ---------------------------------------------------------------------------------------------------

const SELECT_SHOWN = 8;
const SELECT_ZONE_ZH = Object.freeze({ hand: "手卡", deck: "卡组", grave: "墓地", removed: "除外区", extra: "额外卡组",
  mzone: "场上", szone: "场上", fzone: "场地区", pzone: "灵摆区", overlay: "超量素材" });

function selectProbeDigest(result, names) {
  const decision = result?.decision && typeof result.decision === "object" ? result.decision : null;
  const named = (card) => ({ ...card, name: (typeof card?.name === "string" && card.name) || names.get(Number(card?.card)) || "卡" });
  return {
    status: typeof result?.status === "string" ? result.status : null,
    player: result?.player,
    when: decision ? timeLabel(decision.phase, decision.turn_player, result.player, decision.at) : null,
    chain: decision ? windowChainText(decision) : null,
    hint: typeof decision?.hint === "string" && decision.hint.trim() ? decision.hint.trim() : null,
    selectable: (Array.isArray(result?.selectable) ? result.selectable : []).map(named),
    candidates: (Array.isArray(result?.candidates) ? result.candidates : []).map(named),
    factsUnavailable: result?.factsUnavailable === true,
  };
}

// "我方在主要阶段1（连锁 1 处理中）选择卡（提示「请选择要特殊召唤的卡」）时，可选：卡组的「A」（效果·调整 2星 光/机械
// 200/1500）、…；不可选：卡组的「C」（…）（括号里是卡片的原本数据）". 可选 is every card the engine offered; 不可选 are the
// plan's candidates that were in their zone at that moment and were not offered (ygopro only lists the cards a
// selection allows, so other cards of the zone are not named). A candidate whose presence cannot be told says so.
function selectSentence(probe) {
  const who = SIDE[probe.player] || "";
  if (probe.status === "not_reached" || !probe.status) return `${who}要看的那次选卡没有出现在引擎的记录里，看不出能选哪些卡`;
  if (probe.status === "not_card_selection") return `计划要看的那次操作在引擎里不是选卡，看不出能选哪些卡`;
  const time = probe.when ? `在${probe.when}${probe.chain ? `（${probe.chain}）` : ""}` : "";
  const head = `${who}${time}选择卡${probe.hint ? `（提示「${probe.hint}」）` : ""}时`;
  if (probe.status !== "observed") return `${head}，引擎没有返回可选的卡（${NOT_OBTAINED}）`;
  const item = (card) => selectCardText(card, probe.player);
  const parts = [];
  const offered = probe.selectable.slice(0, SELECT_SHOWN).map(item);
  const more = probe.selectable.length > SELECT_SHOWN ? `等 ${probe.selectable.length} 张` : "";
  parts.push(`可选：${offered.length ? `${offered.join("、")}${more}` : "没有"}`);
  const by = (result) => probe.candidates.filter((card) => card.result === result);
  const notOffered = by("not_selectable");
  if (notOffered.length) parts.push(`不可选：${notOffered.map(item).join("、")}`);
  const zoneOf = (card) => `${card.controller !== probe.player && SIDE[card.controller] ? SIDE[card.controller] : ""}${SELECT_ZONE_ZH[card.from] || "原来的区域"}`;
  const named = (cards) => cards.map((card) => `「${card.name}」`).join("、");
  for (const card of by("left_zone")) parts.push(`「${card.name}」在这次选卡前已经离开${zoneOf(card)}，不在可选之列`);
  for (const card of by("not_placed")) parts.push(`计划没有把「${card.name}」放进${zoneOf(card)}`);
  const unknown = by("presence_unknown");
  if (unknown.length) parts.push(`${named(unknown)}不在可选之列，但当时是否在${[...new Set(unknown.map(zoneOf))].join("、")}${NOT_OBTAINED}`);
  if (probe.candidates.length && probe.candidates.every((card) => card.result === "selectable")) parts.push("计划放的对照候选都可以选");
  const showsData = [...probe.selectable.slice(0, SELECT_SHOWN), ...notOffered].some((card) => cardFactsText(card.facts));
  const note = probe.factsUnavailable ? "（卡片数据未取得）" : showsData ? "（括号里是卡片的原本数据）" : "";
  return `${head}，${parts.join("；")}${note}`;
}

function selectCardText(card, chooser) {
  const owner = (card.controller === 0 || card.controller === 1) && card.controller !== chooser ? SIDE[card.controller] : "";
  const facts = cardFactsText(card.facts);
  return `${owner}${SELECT_ZONE_ZH[card.from] || ""}的「${card.name}」${facts ? `（${facts}）` : ""}`;
}

// A card's printed data from the engine's card database, the way players write it: "效果·调整 2星 光/机械 200/1500",
// "连接2 暗/电子界 攻1800", "魔法·速攻".
function cardFactsText(facts) {
  if (!facts || typeof facts !== "object") return "";
  const types = Array.isArray(facts.types) ? facts.types : [];
  const stat = (value) => (value < 0 ? "?" : String(value));
  if (!types.includes("怪兽")) return types.join("·");
  const parts = [];
  const kinds = types.filter((type) => type !== "怪兽");
  if (kinds.length) parts.push(kinds.join("·"));
  if (Number.isFinite(facts.level)) parts.push(`${facts.level}星`);
  else if (Number.isFinite(facts.rank)) parts.push(`${facts.rank}阶`);
  else if (Number.isFinite(facts.link_rating)) parts.push(`连接${facts.link_rating}`);
  const kind = [facts.attribute, facts.race].filter(Boolean).join("/");
  if (kind) parts.push(kind);
  if (Number.isFinite(facts.atk) && Number.isFinite(facts.def)) parts.push(`${stat(facts.atk)}/${stat(facts.def)}`);
  else if (Number.isFinite(facts.atk)) parts.push(`攻${stat(facts.atk)}`);
  return parts.join(" ");
}

// ---------------------------------------------------------------------------------------------------
// Card names and the planned board.
// ---------------------------------------------------------------------------------------------------

// Card names by passcode: the question's cards (engine names), then names the engine itself
// reported in this run, then the fixed filler list, then planner-declared extra cards.
function cardNameIndex(record) {
  const names = new Map();
  const add = (code, name) => {
    const key = Number(code);
    if (Number.isSafeInteger(key) && typeof name === "string" && name.trim() && !names.has(key)) names.set(key, name.trim());
  };
  for (const card of record.cards || []) add(card?.code, card?.engineName);
  for (const sq of record.subQuestions || []) {
    for (const branch of sq?.branches || []) {
      const engine = branch?.engine;
      if (!engine) continue;
      for (const entry of engine.decisions || []) {
        for (const option of entry?.decision?.options || []) add(option?.card, option?.name);
        add(entry?.decision?.card?.card, entry?.decision?.card?.name);
      }
      for (const probe of engine.probes || []) {
        for (const window of probe?.windows || []) {
          for (const option of window?.options || []) add(option?.card, option?.name);
          add(window?.card?.card, window?.card?.name);
        }
      }
      for (const event of engine.log || []) add(event?.card, event?.name);
    }
  }
  for (const sq of record.subQuestions || []) {
    for (const branch of sq?.branches || []) {
      for (const result of branch?.selectProbeResults || []) {
        for (const card of [...(result?.selectable || []), ...(result?.candidates || [])]) add(card?.card, card?.name);
      }
    }
  }
  for (const card of FILLER_CARDS) add(card.code, card.name);
  for (const card of record.plan?.extra_cards || []) add(card?.code, card?.name);
  // the tool cards and related cards the plan used (reproduce.mjs cardNames): a check point for a card the
  // engine never offered has no engine record to take the name from
  for (const [code, name] of Object.entries(record.cardNames && typeof record.cardNames === "object" ? record.cardNames : {})) add(code, name);
  return names;
}

// The planned starting board, restricted to the question's own cards (named in the question and
// resolved by the main answer). Other cards are only counted; the deck (filled with filler cards
// by default), life points, zone numbers and the first player are not shown.
function boardDigest(scenario, names, namedCodes) {
  let filler = false;
  let auxiliary = false;
  const sides = [];
  const players = Array.isArray(scenario?.players) ? scenario.players.slice(0, 2) : [];
  players.forEach((player, index) => {
    if (!player || typeof player !== "object") return;
    const zones = [];
    // Cards on the field are all listed (the attacker, the monster attacked, an equipped monster are part of
    // the situation even when the question did not name them); elsewhere only the question's own cards are.
    const zone = (title, entries, { countOthers = true, all = false } = {}) => {
      const cards = [];
      for (const entry of entries) {
        const code = Number(entry?.code);
        if (!Number.isSafeInteger(code)) continue;
        if (namedCodes.has(code) || (all && names.has(code))) cards.push({ name: names.get(code) || "题目中的卡", label: entry.label || null });
        else if (countOthers) {
          if (FILLER_CODES.has(code)) filler = true;
          else auxiliary = true;
        }
      }
      if (cards.length) zones.push({ zone: title, cards });
    };
    const field = [];
    for (const monster of player.mzone || []) {
      field.push({ code: monster?.code, label: MONSTER_POSITION[monster?.position] || null });
      for (const material of monster?.overlay || []) field.push({ code: material, label: "超量素材" });
    }
    for (const card of player.szone || []) {
      // an equip card names the monster it is equipped to (scenario equip_to: player, zone, seq)
      const target = card?.equip_to && card.equip_to.zone === "mzone"
        ? (players[card.equip_to.player]?.mzone || []).find((m) => m?.seq === card.equip_to.seq) : null;
      const equipped = target && names.has(Number(target.code)) ? `装备给${names.get(Number(target.code))}` : null;
      field.push({ code: card?.code, label: equipped || (card?.position === "facedown" ? "盖放" : "表侧") });
    }
    if (player.fzone) field.push({ code: player.fzone.code, label: player.fzone.position === "facedown" ? "场地区，盖放" : "场地区，表侧" });
    for (const card of player.pzone || []) if (card) field.push({ code: card.code, label: "灵摆区" });
    zone("场上", field, { all: true });
    zone("手卡", (player.hand || []).map((code) => ({ code })));
    zone("墓地", (player.grave || []).map((code) => ({ code })));
    zone("除外", (player.removed || []).map((card) => ({ code: card?.code, label: card?.position === "facedown" ? "里侧" : null })));
    zone("额外卡组", [...(player.extra || []).map((code) => ({ code })),
      ...(player.extra_faceup || []).map((code) => ({ code, label: "表侧" }))]);
    zone("卡组", (player.deck || []).map((code) => ({ code })), { countOthers: false });
    if (zones.length) sides.push({ side: index, zones });
  });
  return { sides, others: { filler, auxiliary } };
}

function boardText(board) {
  if (!board?.sides?.length) return "";
  const text = board.sides.map(({ side, zones }) => `${SIDE[side]}${zones
    .map(({ zone, cards }) => `${zone} ${cardRunsText(cards)}`).join("，")}`).join("；");
  const { filler, auxiliary } = board.others || {};
  const others = filler && auxiliary ? "（另有填充卡和其他辅助卡）"
    : filler ? "（另有填充卡）" : auxiliary ? "（另有其他辅助卡）" : "";
  return `${text}${others}`;
}

// Consecutive cards with the same position share one label: "A、B（表侧攻击）".
function cardRunsText(cards) {
  const runs = [];
  for (const card of cards) {
    const last = runs.at(-1);
    if (last && last.label === card.label) last.names.push(card.name);
    else runs.push({ label: card.label, names: [card.name] });
  }
  return runs.map((run) => `${run.names.join("、")}${run.label ? `（${run.label}）` : ""}`).join("、");
}

// ---------------------------------------------------------------------------------------------------
// Small text helpers.
// ---------------------------------------------------------------------------------------------------

function reasonText(codes = []) {
  const texts = [...new Set((codes || []).filter(Boolean).map((code) => REASON_PLAIN[code] || "引擎没能完成复现"))];
  return texts.length ? texts.join("；") : "引擎没能完成复现";
}

function listText(items) {
  return `${items.slice(0, 3).join("、")}${items.length > 3 ? "等" : ""}`;
}

function cleanTexts(values) {
  return (Array.isArray(values) ? values : []).filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim());
}

const OBSERVE_MAX_CHARS = 30;
const UNREPRESENTABLE_MAX_CHARS = 120;
const PROBLEM_MAX_CHARS = 160;
function clipText(value, max) {
  const text = typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
  if (!text) return null;
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

// The sub-question's own words from the question (planner quoted_span), cut to 20 characters.
const SPAN_MAX_CHARS = 20;
function shortSpan(value) {
  const text = String(value || "").replace(/\s+/gu, " ").replace(/[「」]/gu, "").trim();
  if (!text || text === "…") return "";
  const chars = Array.from(text);
  return chars.length > SPAN_MAX_CHARS ? `${chars.slice(0, SPAN_MAX_CHARS).join("")}…` : text;
}

function trimEndPunctuation(value) {
  return String(value || "").trim().replace(/[。．.；;，,、]+$/u, "");
}
