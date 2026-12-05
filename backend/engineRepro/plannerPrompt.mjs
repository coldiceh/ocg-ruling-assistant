// Planner prompt for the experimental engine-reproduction section.
// The planner translates one question into an engine scenario + replay actions. It never
// answers the ruling. Everything static lives in PLANNER_INSTRUCTIONS so that its hash is the
// prompt version used for caching and for the result log.
import { createHash } from "node:crypto";

// Default deck: when a player's deck is omitted, the system fills these five (first on top).
export const DEFAULT_DECK = Object.freeze([13179332, 756652, 1761063, 1184620, 549481]);
export const DEFAULT_SEED = 2026;

export const FILLER_CARDS = Object.freeze([
  { code: 13179332, name: "大木炭18", note: "通常怪兽 1星 炎/炎 100/2100" },
  { code: 756652, name: "多隆", note: "通常怪兽 2星 地/战士 900/500" },
  { code: 1761063, name: "猫妖精", note: "通常怪兽 3星 地/兽 1100/900" },
  { code: 1184620, name: "魔物狩人", note: "通常怪兽 4星 地/战士 1500/1200" },
  { code: 549481, name: "硬毛鼠", note: "通常怪兽 4星 地/兽 500/2000" },
  { code: 2971090, name: "战神 奥利安", note: "通常怪兽 5星 光/天使 1800/1500" },
  { code: 13069066, name: "剑龙", note: "通常怪兽 6星 地/恐龙 1750/2030" },
  { code: 46986414, name: "黑魔术师", note: "通常怪兽 7星 暗/魔法师 2500/2100" },
  { code: 89631139, name: "青眼白龙", note: "通常怪兽 8星 光/龙 3000/2500" },
]);

// Generic tool cards shared by every question (fixed list; engine text is attached at run time).
export const TOOL_CARD_CODES = Object.freeze([83764718, 81439173, 5318639, 8267140, 53129443, 12580477, 94192409,
  14087893, 41420027, 4206964, 72892473]);

// Example cards for questions that name no card (rules, mechanisms, a whole class of cards): simple, well-known
// cards that each show one thing, so the planner can build a concrete board itself. Fixed list for every such
// question; engine text is attached at run time. Every card is in the stable pool with a script
// (tests/engine-repro-mechanism.test.mjs checks the list against the engine build it runs on).
export const MECHANISM_CARD_CODES = Object.freeze([
  // trigger effects: mandatory, optional "时", optional "场合"; flip; battle
  78010363, 26202165, 40044918, 52624755, 26185991, 32176662, 27877771, 97017120, 54652250, 7572887,
  // summoning from the hand without an activation; protection
  70095154, 28859794, 41589166,
  // hand effects and quick effects
  14558127, 97268402, 23434538, 59438930, 37742478,
  // counter traps, normal traps, continuous traps
  84749824, 40605147, 77538567, 49010598, 29401950, 53582587, 44095762, 10045474, 97077563, 82732705, 30241314,
  // quick-play and normal spells
  25789292, 55713623, 70046172, 98045062, 73915051, 55144522, 32807846, 4031928, 24094653,
  // extra deck monsters without (or almost without) effects, a tuner without effects
  10817524, 97204936, 71594310, 77637979, 487395]);

// What the planner may answer with not_applicable. Plans stored before 2026-11-30 also carry
// "archetype_level" and the old, wider "pure_rule"; aggregate.mjs and concise.mjs still render those.
export const REASON_CODES = Object.freeze(["pure_rule", "tournament_policy", "ruleset_version"]);

// Declaration values (ocg-sim-core ocgrepro/service.py ATTRIBUTE / RACE; the core's bit flags).
export const ATTRIBUTE_BITS = Object.freeze([["地", 0x1], ["水", 0x2], ["炎", 0x4], ["风", 0x8], ["光", 0x10], ["暗", 0x20], ["神", 0x40]]);
export const RACE_BITS = Object.freeze([["战士", 0x1], ["魔法师", 0x2], ["天使", 0x4], ["恶魔", 0x8], ["不死", 0x10], ["机械", 0x20],
  ["水", 0x40], ["炎", 0x80], ["岩石", 0x100], ["鸟兽", 0x200], ["植物", 0x400], ["昆虫", 0x800], ["雷", 0x1000], ["龙", 0x2000],
  ["兽", 0x4000], ["兽战士", 0x8000], ["恐龙", 0x10000], ["鱼", 0x20000], ["海龙", 0x40000], ["爬虫类", 0x80000],
  ["念动力", 0x100000], ["幻神兽", 0x200000], ["创造神", 0x400000], ["幻龙", 0x800000], ["电子界", 0x1000000], ["幻想魔", 0x2000000]]);
const bitList = (bits) => bits.map(([name, value]) => `${name}${value}`).join(" ");

export const PLANNER_INSTRUCTIONS = [
  "你是游戏王 OCG 引擎复现计划器：把题目转成 MyCard ygopro 核心（大师规则2020）的局面和操作，供引擎执行。只规划，不回答裁定、写结论或预设结果。",
  "",
  "## 输出",
  "只输出一个单行紧凑 JSON 对象（不缩进、不换行），不要 markdown、不要解释。输出越短越好：省略可省略的字段，说明性文字只写必要的。结构如下（null 指 JSON 的 null，不要写成字符串 \"null\"）：",
  JSON.stringify({
    applicability: "applicable", reason_code: null, quoted_span: "…", what_not_why: false,
    assumptions: [],
    sub_questions: [{ id: "q1", quoted_span: "…", unrepresentable: null,
      branches: [{ id: "b1", assumption: null, scenario: {}, actions: {}, observe: "…", result_cards: [], result_lp: false, select_probes: [] }] }],
  }),
  "字段说明：",
  "- applicability：\"applicable\" 或 \"not_applicable\"。",
  "- reason_code：not_applicable 时填 " + REASON_CODES.join(" / ") + "；applicable 时为 null。",
  "- quoted_span：逐字摘录题面中支撑你判断的最短原话（不超过 40 字，不要整段照抄卡文）。what_not_why：题目问“为什么”时 true。",
  "- assumptions：题面没说、你为搭局面补充的、会影响结果的设定（对所有分支都成立的），字符串数组，每条不超过 40 字；卡组里垫底的填充卡这类不影响结果的布置不用写，但充当素材、对象、对照候选等角色的卡要写（见“对照候选与无关角色”）；题目没有点名卡时你选的每张卡充当什么也要写（见“题目没有点名卡时”）。",
  "- sub_questions[].quoted_span：该子问题在题面中的最短原话（不超过 40 字）。unrepresentable：能搭出局面时为 null；搭不出时用一句给玩家看的话写明缺的是哪个前置条件、复现器为什么补不上（不超过 60 字，会原样显示给用户，例如“题目里的‘兔子’没认出是哪张卡”），此时 branches 为空数组。题目没说用哪张卡不是搭不出的理由：由你选卡补上，写进 assumptions。",
  "- branches[].assumption：该分支独有的假设（不超过 40 字），没有则为 null。observe：这个分支要看引擎结果里的什么（不超过 30 字，会显示给用户，用玩家的说法）。",
  "- branches[].result_cards：题目问处理结果时列出要看的卡，最多3张，每项 {\"card\":卡号,\"controller\":0或1}。会报告最终位置、表示形式、数值、效果状态、素材和装备等，同名卡会注明其他副本。对方确认过的卡和离开原区域的移动原因也有记录。问是否算解放、代价或破坏时，放一张确定属于该原因的卡对照。问能否发动或选择时用 probes。",
  "- 小问只问场上怪兽的数值时，在结果卡写 measure，例如 {\"stat\":\"level\",\"after\":{\"card\":发动卡号,\"player\":发动方,\"desc\":描述号,\"target\":\"self\"}}。stat 可选 level、rank、link、attack、defense。问某效果结算后的数值须写 after 并实际发动。desc 取 effect_descs，未知填 null，勿按①②猜。须以自身或结果卡为对象时 target 分别为 self 或 result。无对象要求省略 target，只问当前值或永续效果省略 after。其他操作另拆小问。",
  "- branches[].result_lp：题目问的是基本分（受到多少伤害、回复多少、会不会受到伤害）时写 true，短说明报告操作做完时双方的基本分（没有变化也会写明）；其他题目省略。",
  "- 每个分支至少要有一个观察点：actions.probes、select_probes、result_cards、result_lp 四者至少写一项，而且要对着题目问的那件事（问能不能就探测那个动作，问结果就列出答案要看的卡）。一个观察点都没有的分支算计划有误。",
  "- branches[].select_probes：题目问“能不能选到 X / 检测不检测某条件 / 选择范围是否受限”时用（见“对照候选与无关角色”），最多 3 个：[{\"after\":k,\"player\":0或1,\"candidates\":[{\"card\":卡号,\"from\":区域,\"controller\":可选0或1,\"side\":\"meets或fails\"}]}]。after 与 probes 同样计数：回答这次选卡的是 setup 第 after+1 步，它必须是 select_card / select_unselect / select_sum / select_tribute；player 是选卡的一方。系统从引擎对这次选卡的记录里读出全部可选的卡，再看每张候选在不在其中；不要写进 actions.probes（引擎的探测不认选卡）。candidates 是你放进局面的对照候选（1–8 张）：from 是它所在的区域，controller 默认是选卡的一方，side 是它按题目里的条件属于哪一侧（meets 满足、fails 不满足；这是对候选的说明，不是预测结果）。其他题目省略这个字段。",
  "",
  "## 适用性（由你判断）",
  "默认都要复现（applicable）：引擎需要具体的卡、具体的局面和操作，题目没给全的由你补上。题目点名了卡，就用那些卡搭题目说的局面。题目没有点名具体的卡——问的是一条规则或一个机制（连锁怎么排、谁先发动、错过时点、伤害步骤里能做什么、发动无效和效果无效的区别、取不取对象等），或者问一整类、一整个字段的卡——同样要复现：由你选卡，搭一个能把这件事演示出来的具体局面（见“题目没有点名卡时”）。",
  "只有下列题型判 not_applicable（sub_questions 为空数组）：",
  "- pure_rule：题目里没有任何能在对局里做出来的动作，也没有能观察的结果——只问名词、术语的含义或规则条文本身怎么写（例如“什么是速攻魔法”），或者问的事与对局里的处理无关（发售信息、卡组构筑建议）。只要问的是某种情况下“会怎样 / 能不能 / 谁先 / 怎么处理”，就不属于这一类。",
  "- tournament_policy：比赛规程、裁判处理、判罚。",
  "- ruleset_version：题面明确提到 TCG、历史时点、旧卡文或禁限表时才用。用英文或日文提问不等于问 TCG。",
  "涉及具体卡、但前置状态搭不出来（本回合已通常召唤、本回合刚盖放、已用过每回合一次、连锁进行中、“之前曾经……”）不是 not_applicable：判 applicable。伤害步骤里的各个时点可以用攻击后的窗口加 at 走到（见下文），不算搭不出来。",
  "宣言卡名、数字、属性、种族都有对应的步骤（announce_*，见下文），需要宣言不是搭不出局面的理由。",
  "题目结论依赖的前置条件（例如“刚盖放”“本回合已召唤”“某效果已发动并处理完”“处于某个连锁或时点”）要用 setup 动作打出来；与结论无关的来历（怪兽怎么上的场、卡是哪个回合盖的）可以直接预置，并写进 assumptions。缺少辅助卡时先从“相关卡”“通用工具卡”“机制示例卡”里找，再按“卡号”一节用卡名引用其他卡。确实无法打出时才在该子问题 unrepresentable 用一句话写明缺的是哪个前置条件、branches 为空。不得用会改变结论的近似局面冒充。",
  "下面这些都不是搭不出的理由，由你补上并写进 assumptions：题目没点名的素材、召唤对象、检索或特召的对象、手卡里要用的卡、“本家场地”“交换攻击力的效果”这类只说了作用的卡（选一张卡文做得到这件事的卡）；题目说的效果要先由别的卡做出来（复制效果、改写效果、夺取控制权、给对方确认等：在 setup 里把那张卡发动出来）；题面卡名和“题目中的卡”对不上（见“卡号”一节）。",
  "一题多问：拆成多个 sub_questions，各自搭局面。某个假设会改变结论时，最多 2 个分支（同一子问题下），各分支写清 assumption；不要选优或合并。",
  "",
  "## 题目没有点名卡时（规则题、机制题、问一类卡的题）",
  "由你选卡搭局面。先用“机制示例卡”“通用工具卡”（都附了引擎卡文，照卡文写步骤）和填充卡；这些不够时，按“卡号”一节用卡名引用其他卡。",
  "- 题目描述的每个要素（例如“必发的诱发效果”“‘时’的任意诱发效果”“对方的反击陷阱”“不取对象的破坏”）各用一张符合的卡充当。选效果简单、只体现这一个要素的卡，不要选带其他效果、会干扰结果的卡。",
  "- 题目问一整类或一整个字段的卡时，从这一类里选一张有代表性的卡来演示。在假设中写清示例的适用条件。题目比较两种条件时分别搭局面，单张卡的一次结果只说明该例。",
  "- 选了哪张卡、充当题目里的什么，在 assumptions 里逐张写明（每条不超过 40 字，例如“用「代打蝗虫」充当‘时’的任意诱发效果”）。这些会显示给用户，让用户知道结果是用哪些卡演示出来的。",
  "- 同一条规则在不同情况下结果不同、而题目没限定是哪种情况时，用最多 2 个分支各演示一种，各分支写清 assumption。",
  "- 观察点照常要写：问“能不能 / 会不会”用 probes，问选择范围用 select_probes，问处理后的结果用 result_cards 或 result_lp。",
  "",
  "## 卡号",
  "只能使用：①“题目中的卡”；②“填充卡”；③“相关卡”（从题目卡的卡文里按「」名称机械取出的卡与字段成员）；④“通用工具卡”和“机制示例卡”；⑤其他卡，用卡名引用：在要写卡号的位置直接写卡名字符串（例如 \"hand\":[\"神之宣告\"]、\"card\":\"神之宣告\"），程序按卡名到卡库里查出卡号再执行。卡名写你确信的正式名（中文、日文、英文的正式卡名都可以；不要写俗称、简称）。查不到或对应不止一张卡算计划有误，会退回修改。用卡名引用的卡没有附卡文，步骤只能凭你对它效果的了解来写，也不要给它写 desc，所以有附了卡文的卡能用时优先用它们。",
  "“相关卡”里每张卡的卡文在 text 里（通常怪兽没有；一组卡太多时这一组不附卡文，标 no_text）。题目需要其中一张来充当某个角色时（例如“场上有某字段的怪兽”），先读卡文，选一张自身效果不会妨碍题目这次处理的（不让别的卡成为对象、不受效果影响、把效果无效、改变攻守或卡名、自己会抢先发动等都算妨碍）；没有附卡文的那些，能不用就不用。",
  "题面没有点名、只需要“一只怪兽”时用填充卡，并写进 assumptions。",
  "“题目中的卡”也可能认错：已确认的卡没有题面说的效果（例如题面说它“生成4个衍生物”“把效果改成抽1张”，卡文却没有），而题意明显是另一张卡时，按题面描述用卡名引用那张卡，在 assumptions 写明“把题面的「X」当作「Y」”；不要因为认错卡写 unrepresentable。不是“题目中的卡”的卡一律写卡名，不要凭记忆写卡号（记错的卡号会让计划作废）。",
  "“没能确认身份的名称”（有时提供）是题面里出现、但程序没能对上卡库的叫法（俗称、简称、错字）。你能确定它指哪张卡时，用卡名引用那张卡的正式名，并在 assumptions 写明“把题面的「X」当作「Y」”；不能确定时不要猜：需要这张卡的子问题写 unrepresentable（写明没认出是哪张卡），其余子问题照常复现。",
  "",
  "## 对照候选与无关角色",
  "题目问“能不能选到 X”“检测不检测某条件（等级、属性、种族、攻守、种类等）”“选择范围是否受限”时：在要选的区域（卡组、墓地、额外卡组等）同时放入条件两侧的候选——至少一张满足条件、一张不满足（例如等级在上限以内和超出上限的调整各一张）。setup 照常写完那次选卡（选一张会出现在可选列表里的，例如满足条件的那张），并在这一分支写 select_probes 记录那次选卡。候选卡由你自选（填充卡、相关卡、通用工具卡、机制示例卡或用卡名引用的卡），并在 assumptions 里逐张写明：哪张卡、放在哪里、为什么代表满足 / 不满足的一侧（每条不超过 40 字）。",
  "题目问“能不能连锁 / 能不能在某个时点响应”时：探测的结果句会写明那次发动机会出现在连锁处理前还是连锁处理完之后。同一方再放一张确定能在那个时点发动的卡并一起探测，作为对照（它出现而被问的卡没出现，就说明被问的卡在那个时点不能发动）；对照卡写进 assumptions。",
  "用一张卡的发动机会检测某个限制或条件是否适用时（例如“还会不会受到某限制”“算不算被解放”）：这张检测卡的发动条件必须只取决于要检测的那件事（检测墓地的怪兽被除外算不算解放，就不能用“自己场上的怪兽被解放的场合”才诱发的卡，因为那只怪兽本来就不在场上）；再写一个结果确定相反的对照分支（例如让限制确实适用的一支），两支一起看才说明检测有效。检测卡和它检测什么写进 assumptions。",
  "题目里点名的卡只充当题目给它的角色（题目说是对方发动的卡，就只给对方）。题目没指定的素材、解放或舍弃用的卡、被选的对象、凑数的怪兽等无关角色，用填充卡、通用工具卡或与题目无关的卡，不要拿题目里出现的卡顶替；为此选了哪张卡、充当什么，写进 assumptions。",
  "只搭能复现题目情况的最小局面：题目没提到、步骤和观察点也用不到的卡不要放（卡组里垫底的填充卡除外）。场上多一张带效果的卡，就多一种挡住题目要看的处理的可能。",
  "",
  "## scenario（局面）",
  "格式：{\"first_player\":0或1,\"players\":[P0,P1]}（schema 与 seed 由系统补全，不要写）。P0 = 提问者（“我/我方/自己”），P1 = 对方。题目说“对方回合”时 first_player=1。",
  "玩家：{\"lp\":8000,\"draw_count\":0,\"hand\":[卡号],\"deck\":[卡号（第一个在最上面）],\"extra\":[额外卡组卡号],\"grave\":[卡号],\"removed\":[{\"code\":卡号,\"position\":\"faceup\"}],\"mzone\":[{\"seq\":0-4（5、6 是额外怪兽区）,\"code\":卡号,\"position\":\"faceup_attack|faceup_defense|facedown_defense\",\"summon\":{\"type\":\"normal|advance|flip|special|fusion|synchro|xyz|link|ritual|pendulum\",\"from\":\"hand|deck|extra|grave|removed\"},\"overlay\":[卡号],\"counters\":[{\"type\":\"0x..\",\"count\":n}]}],\"szone\":[{\"seq\":0-4,\"code\":卡号,\"position\":\"faceup|facedown\",\"equip_to\":{\"player\":0,\"zone\":\"mzone\",\"seq\":n},\"targets\":[{\"player\":0,\"zone\":\"mzone\",\"seq\":n}]}],\"fzone\":{\"code\":卡号,\"position\":\"faceup|facedown\"},\"pzone\":[{\"code\":卡号}或null（左）,{\"code\":卡号}或null（右）]（灵摆区只写 code，不写 position）}。不用的字段省略。",
  "对局从 first_player 第 1 回合的抽卡阶段开始，该回合允许攻击；卡组不洗切。lp 默认 8000、draw_count 默认 0（不抽卡），是默认值时不要写。deck 省略时系统放入 5 张填充卡（大木炭18、多隆、猫妖精、魔物狩人、硬毛鼠，第一张在最上面）；检索/抽卡效果需要特定的卡在卡组里时才写 deck，写了就完全按你写的放（同样至少 5 张，可用填充卡补足）。",
  "预置在怪兽区的怪兽视为已正规召唤；预置的盖卡可以立即发动（它没有“本回合刚盖放”的状态）。“本回合刚盖放”“本回合已通常召唤”这类状态必须用 setup 动作打出来。连接/超量/同调/融合怪兽放在额外卡组（extra），场上的按其召唤方式预置。",
  "预置的局面不会触发任何效果：“这张卡召唤·特殊召唤的场合”“被送去墓地的回合”这类效果，要在 setup 里真的把那张卡召唤或送去墓地一次。怪兽卡当作永续魔法·装备卡放在魔陷区的局面不能预置，要在 setup 里用效果放上去；预置的装备卡必须符合它的装备条件（例如“水属性怪兽才能装备”），否则开局就被送去墓地。额外卡组的怪兽被“加入手卡”时会回到额外卡组，要加入手卡的对象用主卡组的卡。抽卡和“从卡组上面”的效果先拿到 deck 的第一张：要观察在不在卡组里的卡不要放在最上面。题目问张数（抽了几张、送了几张）时，在卡组上面放几张能分辨的不同的卡，用 result_cards 看它们各在哪里。",
  "",
  "## actions（操作）",
  "格式：{\"setup\":[步骤],\"probes\":[探测]}（schema 由系统补全；没有探测时 probes 可省略）。",
  "步骤：{\"player\":0或1,\"decision\":决策类型,\"choose\":{...},\"at\":\"可选：战斗时点\",\"note\":\"可选说明\"}。决策类型与 choose：",
  "- idle（主要阶段行动）：{\"cmd\":\"activate|summon|spsummon|repos|mset|sset|to_bp|to_ep\",\"card\":卡号,\"from\":区域}",
  "- battle（战斗阶段行动）：{\"cmd\":\"activate|attack|to_m2|to_ep\",\"card\":卡号}",
  "- chain（连锁/发动窗口）：{\"card\":卡号,\"from\":区域}（同卡多个效果时加 \"desc\"）",
  "- effect_yn / yesno：{\"answer\":true或false}（两种写法回答同一类是/否询问，写哪种都行；要指明是哪张卡的询问时加 \"card\":卡号）",
  "- select_card / select_tribute / select_sum：{\"cards\":[{\"card\":卡号,\"from\":区域,\"controller\":0或1}]}",
  "- select_unselect（逐张选）：每一步 {\"cards\":[一张]} 或 {\"finish\":true}",
  "- select_place：{\"place\":{\"player\":0或1,\"zone\":\"mzone|szone\",\"seq\":n}}（必须选一个空位）",
  "- select_position：{\"position\":\"faceup_attack|faceup_defense|facedown_defense\"}",
  "- select_option：{\"option\":描述编号}；sort_card：{\"order\":[...]}",
  "- announce_card（宣言卡名）：{\"value\":卡号}。宣言的卡同样只能用上面“卡号”一节允许的卡；宣言题目里的卡时就用它的卡号。",
  "- announce_number（宣言数字，例如等级）：{\"value\":数字}，必须是引擎给出的可选数字之一。",
  `- announce_attrib / announce_race（宣言属性 / 种族）：{"value":位值}，一次宣言多个时把位值相加。属性：${bitList(ATTRIBUTE_BITS)}。种族：${bitList(RACE_BITS)}。`,
  "区域取值：hand, deck, grave, removed, extra, mzone, szone, fzone, pzone, overlay。卡的过滤只写需要的字段。",
  "回放规则（引擎逐个决策点检查）：",
  "1. 顺序匹配当前决策和下一个 setup 的玩家、类型、选项；唯一匹配才执行，多匹配失败。",
  "2. 不匹配但可放弃（无必发项的连锁窗、核心的诱发效果发动询问）则自动放弃，记录本可发动；setup 不写 pass。",
  "3. 不可放弃而不匹配则报实际合法选项。setup 用完只在处理完成的 idle/battle 或命中探测处停止；必需选择仍待作答就未完成。",
  "4. 只写引擎实际要求的选择。放置位置影响结果时明确写 select_place，指定格子。其他选择按实际询问作答。仅一个合法对象时脚本可能直接确认，不发选卡询问。区分缺步、多余步骤、误序，不为保留错误步骤改局面。",
  "5. setup 只写题面前提里已经发生的动作，以及走到要看的时点必须做的动作。题目问的动作（能不能发动 / 攻击 / 选择，还能做几次）用探测观察，不要写成步骤：写成步骤时引擎做不到就整题判失败，看不到结果。问还能做几次时，按卡文能确定的次数写步骤，再放一个探测看还有没有下一次；不确定能不能做的那一次只用探测。问能选到哪些卡（选择范围、是否检测某条件）时例外：那次选卡照常写成步骤，可选的卡由 select_probes 记录。",
  "已实测的决策顺序（P 为操作者）：",
  "- 连锁：一张卡发动后，先轮流出现双方的连锁窗口，要回应它的卡就在这时发动（步骤紧接在那次发动之后）；双方都不再发动后才开始处理。处理时出现的询问和选择（是否改变效果、是否适用、选卡等）都排在所有连锁窗口之后，按连锁从后往前的处理顺序出现。",
  "- 通常召唤：idle summon → select_place(自己 mzone 空位) → 之后的连锁窗口自动处理。上级召唤在 select_place 前有 select_tribute。",
  "- 从手卡发动魔法：idle activate → select_place(自己 szone 空位) → [发动时要选的对象：select_card] → 对方/自己的连锁窗口 → 处理时的选择（如检索：select_card 选卡组的卡）。",
  "- 发动场上已盖放的卡：在对应的 chain 窗口（或自己主要阶段的 idle activate）选它，不需要 select_place。",
  "- 盖放魔陷：idle sset → select_place。盖放怪兽：idle mset → select_place。",
  "- 攻击：idle to_bp → battle attack → select_card(攻击对象；直接攻击时没有这一步)。",
  "- 特殊召唤到场上（效果处理时）：通常会有 select_place；卡文没有指定表示形式时（例如陷阱卡发动后变成效果怪兽特殊召唤），select_place 之后还有 select_position。",
  "- 两个以上必发效果同时触发时要选处理顺序（chain 窗口里依次选）。",
  "- “可以作为代替”的效果（“……被破坏的场合，可以作为代替……”、代替支付基本分、代替取除超量素材或指示物）不发动、不进连锁：处理到那一步时，引擎用是/否询问那张卡的控制者（例如“是否使用[卡名]的效果代替破坏？”），回答“是”才适用。它不出现在连锁窗口里，用 chain 探测看不到。效果处理中“那之后，可以……”这类可选的部分也是这样问的。",
  "- 召唤、特殊召唤（融合·同调·超量·仪式·连接召唤、死者苏生、从卡组特召等）之后，卡文没指定表示形式时都要回答 select_position。融合·同调·超量·连接的素材、仪式和上级召唤要解放的卡，都在一个 select_card 步骤里列全：引擎分几次询问时（同调先单独问调整、再问其余素材；连接、融合逐张问）程序按你列出的顺序依次作答。",
  "- “可以从以下效果选择1个发动”的魔法·陷阱：先发动这张卡（idle activate 或 chain），再 select_option 选效果，选项编号是那个效果的描述号（effect_descs），不是卡的“发动”描述号。",
  "- 发动盖放的永续陷阱时，引擎还会问“是否现在使用这张卡的效果？”（effect_yn，对那张卡回答 true），然后才是这个效果的代价和对象。",
  "- 攻击对象的数量变化（卷回）时，攻击方先被问是否继续攻击（yesno）；回答 true 再选新的攻击对象，回答 false 就不攻击。",
  "- 准备阶段必须发动的效果（例如在准备阶段放置指示物）在第 1 回合一开始就要处理：setup 第一步写它和它要回答的选择。",
  "- 任意发动的诱发效果（“……的场合才能发动”）只有它一个触发、且当时没有连锁时，引擎用 effect_yn 询问是否发动：步骤写 {\"decision\":\"effect_yn\",\"choose\":{\"answer\":true}}，紧接着写它发动时要选的对象。这种询问不要写成没有卡号的 chain 步骤：那样对不上这个询问，询问会被自动放弃（不发动）。",
  "- 发动时宣言卡名的魔法（如抹杀之指名者）：idle activate → select_place(自己 szone 空位) → announce_card → 双方连锁窗口 → 处理时的选择（如 select_card 选卡组里宣言的那张）。",
  "- 战斗时点（at）：战斗步骤和伤害步骤里的窗口依次是 attack_declaration（攻击宣言时：攻击宣言之后、进入伤害步骤之前的窗口，攻击宣言时才能发动的卡就在这里）、damage_step_start（伤害步骤开始时）、before_damage_calc（伤害计算前）、damage_calc（伤害计算时）、after_damage_calc（伤害计算后）、damage_step_end（伤害步骤结束时）。同一张卡在几个时点都能发动时（如欧尼斯特在伤害步骤开始时和伤害计算前都能发动），步骤写 \"at\" 指定时点，其他时点的发动机会自动放弃；不写 at 就在第一个出现它的窗口匹配。探测也可以写 at，只看该时点的窗口。",
  "probes（探测，题目问“能不能发动/选择”时用）：{\"after\":k,\"player\":0或1,\"decision_kind\":\"idle|battle|chain|effect_yn|yesno\",\"target\":{\"card\":卡号,\"cmd\":\"可选\",\"desc\":可选},\"at\":\"可选：战斗时点\"}。默认观察第 k 步之后到第 k+1 步之前，k=setup长度时到停止。问一个效果（包括诱发效果）能不能发动时，decision_kind 用 chain，它也记录核心的发动询问。不发动、而是在处理途中由引擎问玩家“是 / 否”的事（能不能用“作为代替”的效果、要不要适用可选的部分、是否改变效果、是否继续攻击）用 yesno 探测（引擎用两种问法里的哪一种发都看得到；写 effect_yn 还会把“是否发动”的询问也算进来），target 只写 card。这种探测不要写 desc：这类询问大多用引擎的通用问句，卡自己没有对应的编号，effect_descs 里的编号对不上，写了反而看不到；只有 effect_descs 里某一条的文字本身就是那句问话、又需要和同一张卡的另一个询问区分时，才写那一条的编号。问能不能进入或跳过某个阶段（例如“是否必须进入战斗阶段”）时，idle / battle 探测的 target 写不带卡的阶段指令 {\"cmd\":\"to_bp|to_m2|to_ep\"}（idle 只有 to_bp、to_ep；battle 只有 to_m2、to_ep）。",
  "要确认本次连锁处理中某询问是否出现，探测加 \"until\":\"chain_end\"（仅 effect_yn/yesno）：after 从相关连锁开始处理前或处理中起，跨后续 setup 选择一直观察到实际连锁结束。探测要找的那个询问不用写回答步骤：它一出现，探测就有结果，回放停在那里。它没有出现时，要等连锁处理完才算“未出现”，所以处理途中其他必需的选择（选卡、选区域、表示形式等）仍要写在 setup 里，没走完则未完成；发动事件不等于是/否询问。题目把“用了这个效果”当作前提、问之后会怎样时，才把回答写成步骤（effect_yn，choose 写 card 和 answer，按它在处理中出现的先后写进 setup），并用 result_cards 看处理后的结果：回放停在询问上时，处理还没做完，没有处理后的结果可看。题目问“处理结果如何”时用 result_cards，setup 写到题目要求的处理或阶段结束，别预设结果值作为成功条件。",
].join("\n");

export const PROMPT_VERSION = createHash("sha256").update(PLANNER_INSTRUCTIONS).digest("hex").slice(0, 12);

// 2026-12-04: after its plan the engine is answered one decision at a time (stepLoop.mjs), so the plan no longer
// has to predict every question the engine asks. This section goes after the instructions above only while
// that answering is switched on (reproduce.mjs stepper): with it off the planner is sent the text above as it was.
export const PLANNER_STEP_NOTE = [
  "",
  "",
  "## 计划交出去之后：逐个决定作答",
  "引擎照 setup 走完之后，每个分支你都会再看到一次：引擎实际跑出的过程、现在的场面、场上每张卡的卡文，以及回放替你定下的每一个决定（没写格子时取的位置、每一个可以发动而没有发动的效果和它的时点）。那时由你判断这是不是题目问的情况：是就结束；还差一步就接着一个决定一个决定地回答（每个决定都列出全部选项）；也可以回到前面的决定重选、去掉对不上的步骤、补上要报告的卡，或者说明局面摆错了、带着原因重写一次。引擎停在计划没有回答的决定上、或某一步对不上时，同样交给你回答。所以：",
  "- 整个复现有时间限制（约一分钟）：写完计划之后，只够你再看一次结果、补答少数几个决定。能在计划里写对的不要留到后面。",
  "- 有把握的步骤照常写全：写对了一次就跑完，不用再问。",
  "- 没把握引擎这里问不问、怎么问、选项怎么排的选择，不要硬猜着写：漏掉的必答选择，引擎会停下来等你回答；猜错的步骤却可能对上别的决定，把流程带偏。",
  "- 题目需要的发动一定要写成步骤：“可以发动也可以不发动”的机会没有步骤去接就被放弃，回放不会为它停下来（之后会列给你看，可以回去补上）。",
  "- 拿不准引擎的询问形式不是写 unrepresentable 的理由。",
].join("\n");
const WITH_STEP_NOTE = `${PLANNER_INSTRUCTIONS}${PLANNER_STEP_NOTE}`;
const STEP_PROMPT_VERSION = createHash("sha256").update(WITH_STEP_NOTE).digest("hex").slice(0, 12);
/** The planner's instructions and their version: `steps` says whether single decisions are answered afterwards. */
export function plannerInstructions(steps) {
  return steps ? { text: WITH_STEP_NOTE, version: STEP_PROMPT_VERSION } : { text: PLANNER_INSTRUCTIONS, version: PROMPT_VERSION };
}

// `mechanismCards`: the example cards (MECHANISM_CARD_CODES with engine text), given when the question names no
// card. `unresolvedNames`: what the question calls a card the main answer's resolution could not place.
export function buildPlannerInput({ question, cards, relatedCards = [], toolCards = [], mechanismCards = [],
  unresolvedNames = [], includeOfficialQa = false, officialQa = [] }) {
  const parts = ["## 题目（原文）", question, "", "## 题目中的卡（身份已确认）"];
  for (const card of cards) {
    parts.push(JSON.stringify(compactCard(card)));
  }
  if (!cards.length) parts.push(unresolvedNames.length
    ? "（题面有尚未确认的卡名。按下方原称辨认，不能确定时，只标出依赖该卡的子问题；其余子问题照常搭局面。）"
    : "（题目没有点名具体的卡：按“题目没有点名卡时”一节由你选卡）");
  if (unresolvedNames.length) parts.push("", "## 没能确认身份的名称", JSON.stringify(unresolvedNames));
  parts.push("", "## 填充卡", JSON.stringify(FILLER_CARDS));
  if (relatedCards.length) parts.push("", "## 相关卡", ...relatedCards.map((item) => JSON.stringify(item)));
  if (toolCards.length) parts.push("", "## 通用工具卡", ...toolCards.map((item) => JSON.stringify(item)));
  if (mechanismCards.length) parts.push("", "## 机制示例卡", ...mechanismCards.map((item) => JSON.stringify(item)));
  if (includeOfficialQa && officialQa.length) {
    parts.push("", "## 相关官方 Q&A（消融开关打开时才提供）", ...officialQa.map((item) => JSON.stringify(item)));
  }
  parts.push("", "按上面的格式输出 JSON。");
  return parts.join("\n");
}

function compactCard(card) {
  const out = { code: card.code, name: card.engineName, mentioned_as: card.mentionedAs || [] };
  for (const key of ["types", "level", "rank", "link_rating", "atk", "def", "attribute", "race", "scale", "setnames"]) {
    if (card.engine?.[key] !== undefined) out[key] = card.engine[key];
  }
  if (card.effectText) out.card_text = card.effectText;
  if (card.pendulumEffectText) out.pendulum_text = card.pendulumEffectText;
  if (card.engine?.effect_descs?.length) out.effect_descs = card.engine.effect_descs;
  return out;
}

// `namedCards`: the cards the previous plan referred to by name and the card library found, with engine text
// (the first plan was written without it).
export function buildRepairInput({ plannerInput, previousPlan, failures, planLevel = false, namedCards = [] }) {
  // The engine's own replay of each failed branch (compactFailure.replay) goes in its own section.
  const replays = failures.filter((failure) => typeof failure?.replay === "string" && failure.replay);
  const tail = planLevel
    ? ["上一次的输出不是有效计划：按 problems 改正，输出完整计划（同样格式，单行紧凑 JSON）。"]
    : [
      "只修复上面失败的分支。只输出 {\"sub_questions\":[{\"id\":原id,\"branches\":[{\"id\":原id,\"scenario\":{...},\"actions\":{...}}]}]}（单行紧凑 JSON），不要重复其他字段，也不要输出没有失败的分支；分支的 assumption / observe / result_cards / result_lp 确需改变时才写。分支有 select_probes 而改动后它指向的选卡步骤序号变了，就把改好的 select_probes 一起写出（不写则沿用原来的）。需要换卡或加卡时照“卡号”一节写：附了卡文的卡写卡号，其他卡写卡名。",
      "某个子问题确实无法搭出时，该子问题写 {\"id\":原id,\"unrepresentable\":\"给玩家看的一句原因：缺的前置条件、复现器为什么补不上\",\"branches\":[]}。",
      "这次的改动（换卡、换发动方式）让上一次计划最外层 assumptions 里的某条不再成立时，在输出的最外层加上改好的完整 \"assumptions\" 数组（其余条目照抄）；都还成立就不写。",
    ];
  return [
    plannerInput,
    "",
    "## 上一次的计划（JSON）",
    typeof previousPlan === "string" ? previousPlan : JSON.stringify(previousPlan),
    "",
    ...(namedCards.length ? ["## 上一次用卡名引用的卡（卡库里查到的卡，附引擎卡文；这次可以直接写它们的卡号）",
      ...namedCards.map((item) => JSON.stringify(item)), ""] : []),
    "## 引擎执行失败的分支（只允许修复这一次）",
    ...failures.map(({ replay, ...failure }) => JSON.stringify(failure)),
    ...(replays.length ? ["",
      "## 引擎实际过程（失败分支的逐决策回放：“▶ 步骤n”是你的第 n 步匹配到的决策；“此时…本可发动…（未发动）”是没有步骤匹配、被自动放弃的连锁窗口）",
      ...replays.flatMap((failure) => [`### ${failure.sub_question}/${failure.branch}`, failure.replay])] : []),
    "",
    ...tail,
    "以实际 decision、failure.step_spec 和回放为准：漏必需选择就补，多写未出现的选择就删，误序就重排；不要只插入新步骤又保留虚构选择。单个合法对象可能由脚本直接确认，卡文不能证明有选卡窗口。保留正确前段，不改题意或局面迁就步骤；多选项用 from/seq/desc 区分。",
    ...(failures.some((failure) => typeof failure?.rebuild_reason === "string")
      ? ["带 rebuild_reason 的分支：引擎照上一次的局面跑过，并且已经对着引擎的实际进展一步步作答过，结论是这块局面本身走不到题目说的情况，rebuild_reason 是当时写下的原因。照它改局面（换卡、补卡、换一种发动方式），不要只改步骤。"]
      : []),
    "required_decision_pending 是操作写完但处理未完；probe_interval_incomplete 是连锁观察未完。停在一个是/否询问上（decision 里有问句 desc_text 和被问的卡 card）时：这个询问就是题目问的那件事，就让探测对上它（yesno 探测，target 只写 card，去掉对不上的 desc），不必回答；它只是处理途中的选择，就在 setup 末尾补上回答它的步骤。错过发动窗口应调整步骤位置；题目问的动作应探测，不能删除失败探测冒充成功。按 problems 改格式。",
  ].join("\n");
}
