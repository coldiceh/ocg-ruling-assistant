// Conclusion of the engine-reproduction section (2026-10-30; one answer per sub-question since 2026-11-08; a
// direct answer in everyday words since 2026-12-04).
//
// One cheap model call per reproduced question (GPT-6 Luna, reasoning low) answers every sub-question of the
// plan (the planner's own split, sub_questions) the way a player would be answered across a table: the answer
// first ("能。" / "不能。" / the value / where the card went), then in a sentence or two what happened in the
// engine, in spoken Chinese (verdict "observed"); or, when the engine record has nothing that answers it, that
// this part got no result and what is missing (verdict "not_observable"). The owner, 2026-12-04: what matters is
// that the situation is set up right and reproduced, and that the question is answered normally, in plain
// language ("最重要的就是摆对复现出来+正常回答，而且必须回答人话"); whether the engine agrees with the official
// ruling is not this call's business (it never says what the ruling is). Until then the call was told to relay
// "引擎里的结果是……" without answering, and the section read like a log.
//
// The answer rests only on the engine observations the short section lists (concise.mjs digest: probe results,
// the cards a marked selection offered, the full state of the cards at the moment the engine stopped, life
// points, cards that left the field). The question decides what is reported; no code here picks fields. Each
// answer comes with the observations it used; the section lists exactly those under the answers so readers
// can check them (in the reader's form of a card state, concise.mjs cardStatePlain; the model is given the
// full form).
//
// Nothing here inspects a sentence. Only the response shape is checked, fail closed: a completed response, a
// JSON object whose perQuestion has exactly one entry for every sub-question id given, each with a known
// verdict, a non-empty sentence and cited observation ids that are all listed ones. An "observed" verdict must
// cite at least one observation that is a result: not one that says the engine returned nothing, and not a
// check point that decided nothing (never reached, or an activation the engine could only tie to the card when
// one effect was asked about; concise.mjs marks these `empty` / `undecided`). A sentence that reports a result
// from such observations alone has nothing under it (2026-11-29). Anything else (or the switch
// ENGINE_REPRO_CONCLUSION=off, a budget refusal, a timeout, an HTTP error) leaves the section on the mechanical
// list of all observations.
//
// It runs inside the reproduction (reproduce.mjs: started beside the model's look at the result, used when the
// observations did not change after it, written again otherwise, all within the reproduction's time limit)
// through the reproduction's own model call (production: modelCalls.mjs createOfficialModelCall, the official
// OpenAI API and the reproduction's daily budget bucket), so its time and cost are recorded with the engine
// section (timings.conclusionMs, modelUsage stage "conclusion"), never with the main answer. It is called only
// for 已复现 / 部分复现 with at least one real observation.
import { createHash } from "node:crypto";
import { digestAskedNames, digestAssumptions, digestBoards } from "./concise.mjs";
import { estimateTokens } from "./modelCalls.mjs";

export const CONCLUSION_MODEL = Object.freeze({ model: "gpt-6-luna", effort: "low", maxOutput: 2000, timeoutMs: 20_000 });
const MAX_OBSERVATIONS = 40;
const RAW_OUTPUT_KEPT_CHARS = 600;

/** On unless ENGINE_REPRO_CONCLUSION is 0 / false / no / off (the section must be enabled too). */
export function conclusionEnabled(env = {}) {
  return !/^(?:0|false|no|off)$/iu.test(String(env.ENGINE_REPRO_CONCLUSION || "").trim());
}

export function conclusionConfigFromEnv(env = {}) {
  return { ...CONCLUSION_MODEL, enabled: conclusionEnabled(env) };
}

export const CONCLUSION_VERDICTS = Object.freeze(["observed", "not_observable"]);

export const CONCLUSION_INSTRUCTIONS = [
  "玩家问了一道游戏王 OCG 的问题，ygopro 引擎（MyCard 版核心）已经把题目里的情况实际跑了一遍。你像懂行的朋友那样直接回答他：每个小问一段话，先给答案，再说引擎里实际发生了什么。答案以引擎这次跑出来的结果为准。",
  "",
  "## 输入",
  "- 题目原文。",
  "- 计划要看的：每个子问题在题面的原话、计划写的看点、要看结果的卡、选卡时放的对照候选、分支的假设。",
  "- 小问：计划把题目拆成的小问，每个前面有编号（如 [q1]）；每个小问都要回答。",
  "- 引擎观察值：每条前面有编号（如 [o1]），是引擎实际运行给出的结果；“未取得”表示引擎没有返回这一项。",
  "- 没能复现的部分、计划补充的假设、局面：只是背景，不是观察值。",
  "- 卡名对照：题目里对一张卡的叫法和 ygopro 卡库里的卡名不同时给出（题目的叫法→卡库的名字）。观察值用的是卡库的名字；题目问的卡就是对照里对应的那张。",
  "",
  "## 要求",
  "1. 每个小问单独回答，不超过 150 字。开头直接回答这个小问问的那件事：问“能不能……”就先答“能”或“不能”，问“会怎样”就直接说结果，问数值、属性、种族、等级就报那个值，问卡去了哪里就说在哪里，问能选哪些卡就说哪些能选、哪些不能选。接着用一两句说清引擎里实际发生了什么（谁在什么时候做了什么、结果怎样），让没看过过程的人也明白这个答案是怎么来的。",
  "   说人话：像平时跟牌友解释那样写，短句，口语。不要照抄观察值的句式，不要写“引擎里的结果是”“观察值”“未取得”这类词，不要罗列这一问用不到的数值。例：小问是“X 的效果处理后还能不能把 Y 特殊召唤”，观察值写着处理后 Y 在我方场上，就写“能。X 的效果处理完之后，Y 特殊召唤到了我方场上。”",
  "2. 观察值里有能直接回答这个小问的事实，就必须用它作答：verdict 写 \"observed\"。例如问效果处理后还能不能把怪兽特殊召唤，而观察值写着处理后那只怪兽在场上，这条就是答案。选卡类的小问照观察值说可选和不可选的卡；对照候选属于条件的哪一侧是计划的说明，可以用来说明可选的卡落在哪一侧，但不是引擎结果。计划在假设或看点里写明了某张卡、某次发动机会是用来检测什么的（例如“用X检测某种限制是否适用”、对照卡），就按计划的这个说明点出结果对应哪一边，并标明是计划的说明（例如“我方还能发动X（计划用它检测……），即……”）；计划没写的用途不要自己补。",
  "   观察值是程序按固定格式写的句子，读法：“可以选择「发动X」”就是那时能发动X，括号里写“连锁 n 处理前”就是能在连锁 n 上连锁发动；“没有出现「…」的选项 / 发动机会”就是那时不能那样做；“被询问「…」”就是引擎在那时让那位玩家选要不要那样做（例如被询问「是否使用X的效果代替破坏？」，就是那时可以选择用X的效果代替），“没有被问到…询问”就是引擎没有给这个选择；“可选：… 不可选：…”就是能选和不能选的卡；结果卡的“效果没有被无效 / 被无效”、所在区域和括号里的移动原因（解放、代价、破坏、素材等）、攻守的“（原本 n）”，以及“基本分 …（没有变化）/ a→b”“回放中的连锁：…；n 的效果被无效 / 没有哪个发动或效果被无效”“决斗在这个过程中结束：…”，都是可以直接拿来回答的结果。",
  "3. 题目问某效果处理后的结果时，分别核对实际发动的效果、题目要求的对象、结算和之后的状态。计划里的看点和假设都不能证明这些事发生过。记录齐全就报实际数值和经过。只有最终状态时，先报实际读数，再说明哪一步没有得到确认，verdict 写 \"not_observable\"。没有能回答这个小问的事实时说明具体缺少的记录，不能笼统地说没有结果。",
  "4. 只根据引擎观察值里写出来的内容回答，卡名和数值不能改；不补充、不换算、不推测观察值里没有的内容；不用游戏规则推断引擎“本该”怎样；不说官方裁定是什么，也不评价任何回答的对错。",
  "5. 时点用玩家的说法（“我方主要阶段1”“对方回合的伤害计算前”“效果处理时”）。不要写“日志、回放、决策、窗口、探测、分支、setup”和步骤编号，也不要在句子里写观察值或小问的编号。",
  "6. used 列出句子用到的观察值编号，只能是输入里出现的编号。observed 至少引用一条在本小问实际取得的结果。not_observable 没有可引的就写空数组。",
  "",
  "## 输出",
  "只输出一个单行 JSON 对象：{\"perQuestion\":[{\"id\":\"q1\",\"verdict\":\"observed\",\"sentence\":\"先答案、再说经过的一段中文\",\"used\":[\"o1\"]}]}。每个小问恰好一项，按小问编号的顺序。不要 markdown，不要解释。",
].join("\n");

export const CONCLUSION_PROMPT_VERSION = createHash("sha256").update(CONCLUSION_INSTRUCTIONS).digest("hex").slice(0, 12);

const SIDE = ["我方", "对方"];

/**
 * The sub-questions a conclusion answers, in plan order: { id: "q1", index: 0, head: "子问题 1「…」", unrepresentable }.
 * The ids are the conclusion's own (q1, q2, … by position), so they are unique whatever the planner named them.
 */
export function conclusionQuestions(digest) {
  return (Array.isArray(digest?.subQuestions) ? digest.subQuestions : []).map((sq, index) => ({ id: `q${index + 1}`, index,
    head: `子问题 ${index + 1}${sq?.quotedSpan ? `「${sq.quotedSpan}」` : ""}`, unrepresentable: Boolean(sq?.unrepresentable) }));
}

/** The model input: the question, what the plan looks at, the sub-question ids, the numbered observations and the background. */
export function buildConclusionInput({ question, digest }) {
  const parts = ["## 题目（原文）", String(question || "").trim(), "", "## 计划要看的"];
  const subQuestions = Array.isArray(digest?.subQuestions) ? digest.subQuestions : [];
  const questions = conclusionQuestions(digest);
  subQuestions.forEach((sq, index) => {
    const head = questions[index].head;
    if (sq.unrepresentable) { parts.push(`- ${head}：没能复现（见“没能复现的部分”）`); return; }
    const branches = Array.isArray(sq.branches) ? sq.branches : [];
    for (const branch of branches) {
      const facts = [];
      if (branches.length > 1) facts.push(branch.assumption ? `假设「${branch.assumption}」的分支` : "无额外假设的分支");
      else if (branch.assumption) facts.push(`假设：${branch.assumption}`);
      if (branch.observe) facts.push(`看点：${branch.observe}`);
      if (branch.resultCards?.length) {
        facts.push(`要看结果的卡：${branch.resultCards.map((card) => `${SIDE[card.controller] ? `${SIDE[card.controller]}的` : ""}「${card.name}」`).join("、")}`);
      }
      const candidates = candidatesText(branch.selectCandidates);
      if (candidates) facts.push(`选卡时放的对照候选：${candidates}`);
      parts.push(`- ${head}${facts.length ? `：${facts.join("；")}` : ""}`);
    }
  });
  parts.push("", "## 小问（每个小问都要回答；id 用方括号里的编号）",
    ...questions.map((item) => `- [${item.id}] ${item.head}${item.unrepresentable ? "（没能复现）" : ""}`));
  const observations = (Array.isArray(digest?.observations) ? digest.observations : []).slice(0, MAX_OBSERVATIONS);
  parts.push("", "## 引擎观察值（只能引用这些；“未取得”表示引擎没有返回这一项）",
    ...observations.map((item) => `[${item.id}] ${item.text}`));
  const background = (title, lines) => { if (lines.length) parts.push("", title, ...lines); };
  background("## 没能复现的部分（背景，不是观察值）", (Array.isArray(digest?.notReproduced) ? digest.notReproduced : [])
    .filter((item) => !item.observedBranch).map((item) => `- ${item.label ? `${item.label}：` : ""}${item.text}`));
  background("## 计划补充的假设（背景，不是观察值）", digestAssumptions(digest).map((text) => `- ${text}`));
  background("## 局面（计划搭的初始局面，背景，不是观察值）", digestBoards(digest)
    .map((board) => `- ${board.label ? `${board.label}：` : ""}${board.text}`));
  background("## 卡名对照（题目的叫法→ygopro 卡库的名字，背景，不是观察值）", digestAskedNames(digest).map((text) => `- ${text}`));
  parts.push("", "按要求输出 JSON。");
  return parts.join("\n");
}

// "满足条件的「A」「B」，不满足条件的「C」": the candidates a branch put on both sides of the question's condition.
function candidatesText(candidates) {
  const list = Array.isArray(candidates) ? candidates : [];
  const side = (value, words) => {
    const names = [...new Set(list.filter((item) => item?.side === value).map((item) => `「${item.name || "卡"}」`))];
    return names.length ? `${words}${names.join("")}` : "";
  };
  return [side("meets", "满足条件的"), side("fails", "不满足条件的")].filter(Boolean).join("，");
}

/**
 * Shape check only (see the header). `questions` are conclusionQuestions(digest). Result:
 *   { ok: true, perQuestion: [{ id, index, verdict, sentence, used: [{ id, text }] }], used: [{ id, text }], text }
 *   { ok: false, error }
 * perQuestion follows the sub-question order; `used` is every cited observation once, in the section's order,
 * with the text the model was given; `text` joins the sentences (logs, batch reports).
 */
export function parseConclusionOutput(outputText, observations = [], questions = []) {
  let parsed;
  try { parsed = JSON.parse(String(outputText || "")); } catch { return { ok: false, error: "output_not_json" }; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "output_not_object" };
  if (!Array.isArray(parsed.perQuestion) || !parsed.perQuestion.length) return { ok: false, error: "per_question_missing" };
  const known = new Set(observations.map((item) => item.id));
  const results = new Map(observations.filter((item) => !item.empty && !item.undecided).map((item) => [item.id, item]));
  const byId = new Map(questions.map((item) => [item.id, item]));
  const answered = new Map();
  for (const entry of parsed.perQuestion) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { ok: false, error: "entry_not_object" };
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!byId.has(id)) return { ok: false, error: `unknown_question:${id || "(empty)"}`.slice(0, 80) };
    if (answered.has(id)) return { ok: false, error: `duplicate_question:${id}` };
    if (!CONCLUSION_VERDICTS.includes(entry.verdict)) return { ok: false, error: `verdict_invalid:${id}` };
    const sentence = typeof entry.sentence === "string" ? entry.sentence.replace(/\s+/gu, " ").trim() : "";
    if (!sentence) return { ok: false, error: `sentence_missing:${id}` };
    if (!Array.isArray(entry.used)) return { ok: false, error: `used_missing:${id}` };
    const cited = new Set();
    for (const raw of entry.used) {
      const observation = typeof raw === "string" ? raw.trim() : "";
      if (!known.has(observation)) return { ok: false, error: `unknown_observation:${observation || "(empty)"}`.slice(0, 80) };
      cited.add(observation);
    }
    if (entry.verdict === "observed" && !cited.size) return { ok: false, error: `used_missing:${id}` };
    if (entry.verdict === "observed" && ![...cited].some((key) => {
      const observation = results.get(key);
      return observation && (observation.question == null || observation.question === byId.get(id).index);
    })) {
      return { ok: false, error: `used_undecided:${id}` };
    }
    answered.set(id, { id, index: byId.get(id).index, verdict: entry.verdict, sentence,
      used: observations.filter((item) => cited.has(item.id)).map(({ id: observed, text }) => ({ id: observed, text })) });
  }
  const missing = questions.find((item) => !answered.has(item.id));
  if (missing) return { ok: false, error: `question_missing:${missing.id}` };
  const perQuestion = questions.map((item) => answered.get(item.id));
  const cited = new Set(perQuestion.flatMap((item) => item.used.map((used) => used.id)));
  return { ok: true, perQuestion, text: perQuestion.map((item) => item.sentence).join(" "),
    // listed in the order the section numbers them, each once, with the text the model was given
    used: observations.filter((item) => cited.has(item.id)).map(({ id, text }) => ({ id, text })) };
}

const failureCode = (error) => String(error?.code || error?.name || error?.message || error || "unknown").slice(0, 120);
const finiteOrNull = (value) => (Number.isFinite(value) ? value : null);

/**
 * Write the conclusion for one reproduction digest. Never throws. Result:
 *   { status: "done", perQuestion: [{ id, index, verdict, sentence, used }], text, used: [{ id, text }], ms, costUsd, usage, ... }
 *   { status: "skipped", reason }            no call was made
 *   { status: "failed", error, ... }          a call was attempted (or refused by the budget)
 * `responded` is true when the provider returned a response (its usage and cost are then recorded).
 */
export async function writeConclusion({ question, digest, modelCall, config = CONCLUSION_MODEL, now = Date.now }) {
  const base = { promptVersion: CONCLUSION_PROMPT_VERSION, model: config.model, effort: config.effort };
  if (config.enabled === false) return { ...base, status: "skipped", reason: "disabled" };
  if (digest?.directMeasure) return { status: "skipped", reason: "direct_measure" };
  const observations = (Array.isArray(digest?.observations) ? digest.observations : []).slice(0, MAX_OBSERVATIONS);
  if (!observations.some((item) => !item.empty)) return { ...base, status: "skipped", reason: "no_observations" };
  if (typeof modelCall !== "function") return { ...base, status: "skipped", reason: "no_model_call" };
  const questions = conclusionQuestions(digest);
  if (!questions.length) return { ...base, status: "skipped", reason: "no_sub_questions" };
  const input = buildConclusionInput({ question, digest: { ...digest, observations } });
  const measured = { inputTokensEstimate: estimateTokens(`${CONCLUSION_INSTRUCTIONS}\n${input}`), observationCount: observations.length };
  const startedAt = now();
  let response;
  try {
    response = await modelCall({ stage: "conclusion", model: config.model, instructions: CONCLUSION_INSTRUCTIONS, input,
      reasoningEffort: config.effort, maxOutputTokens: config.maxOutput, timeoutMs: config.timeoutMs });
  } catch (error) {
    return { ...base, ...measured, status: "failed", error: failureCode(error), ms: now() - startedAt };
  }
  const usage = response?.usage || null;
  const spent = { responded: true, ms: now() - startedAt, costUsd: finiteOrNull(response?.costUsd),
    usage: usage ? { inputTokens: finiteOrNull(usage.input_tokens), outputTokens: finiteOrNull(usage.output_tokens) } : null };
  if (response?.status !== "completed") {
    return { ...base, ...measured, ...spent, status: "failed", error: `response_${response?.status || "missing_status"}` };
  }
  const parsed = parseConclusionOutput(response.outputText, observations, questions);
  if (!parsed.ok) {
    return { ...base, ...measured, ...spent, status: "failed", error: parsed.error,
      outputText: String(response.outputText || "").slice(0, RAW_OUTPUT_KEPT_CHARS) };
  }
  return { ...base, ...measured, ...spent, status: "done", perQuestion: parsed.perQuestion, text: parsed.text, used: parsed.used };
}

/** Compact, response-safe view of a conclusion result (no prompt text). */
export function conclusionSummary(conclusion) {
  if (!conclusion || typeof conclusion !== "object") return null;
  return {
    status: typeof conclusion.status === "string" ? conclusion.status : null,
    ...(conclusion.reason ? { reason: String(conclusion.reason) } : {}),
    ...(conclusion.error ? { error: String(conclusion.error) } : {}),
    promptVersion: conclusion.promptVersion || null, model: conclusion.model || null, effort: conclusion.effort || null,
    used: Array.isArray(conclusion.used) ? conclusion.used.map((item) => item?.id).filter(Boolean) : [],
    ms: finiteOrNull(conclusion.ms),
    costUsd: finiteOrNull(conclusion.costUsd),
    inputTokens: finiteOrNull(conclusion.usage?.inputTokens),
    outputTokens: finiteOrNull(conclusion.usage?.outputTokens),
  };
}
