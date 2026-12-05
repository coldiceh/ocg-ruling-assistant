// The plan may ask for one printed stat. Only the engine supplies the value and any
// evidence that the requested activation, targeting and resolution preceded it.
const STATS = new Map([["level", ["等级", " 星"]], ["rank", ["阶级", " 阶"]], ["link", ["连接数", ""]],
  ["attack", ["攻击力", ""]], ["defense", ["守备力", ""]]]);
const SIDE = ["我方", "对方"];
const ownDesc = (card, desc) => Number.isSafeInteger(desc) && desc > 0 && Math.floor(desc / 16) === card;
const side = (p) => p === 0 || p === 1;

export function validMeasure(measure, allowed) {
  if (!measure || !STATS.has(measure.stat)) return false;
  const a = measure.after;
  if (a === undefined) return true;
  return a && allowed.has(a.card) && side(a.player) && (a.desc == null || ownDesc(a.card, a.desc))
    && (a.target === undefined || ["self", "result"].includes(a.target));
}

const fieldZone = (zone) => ["fzone", "pzone"].includes(zone) ? "szone" : zone;
function samePlace(a, b) {
  return a && b && side(a.player) && a.player === b.player && typeof a.location === "string"
    && fieldZone(a.location) === fieldZone(b.location) && Number.isSafeInteger(a.seq) && a.seq >= 0 && a.seq === b.seq;
}

// A stat is read at the final decision. An earlier chain followed by another action or
// a state change cannot certify the stat immediately after that chain. Never join two
// chains by link number or attach targets announced during resolution to an activation.
export function finalChain(engine) {
  const log = engine?.log;
  if (!Array.isArray(log) || log.at(-1)?.type !== "chain_end") return [];
  const stop = engine.decisions?.at(-1);
  if (Number.isInteger(stop?.log_pos) && stop.log_pos !== log.length) return [];
  const start = log.findLastIndex((e, i) => i < log.length - 1 && e?.type === "chain_end") + 1;
  const links = [];
  let targeting = null;
  for (let i = start; i < log.length - 1; i++) {
    const e = log[i];
    if (e?.type === "chaining") {
      if (e.link !== links.length + 1) return [];
      targeting = { ...e, targets: [], moves: [], solved: false, negated: null };
      links.push(targeting);
    } else if (e?.type === "become_target" && targeting) {
      if (Array.isArray(e.cards)) targeting.targets.push(...e.cards);
    } else if (["chained", "chain_solving", "chain_solved", "chain_negated", "chain_disabled"].includes(e?.type)) {
      targeting = null;
      const link = links[e.link - 1];
      if (!link || link.link !== e.link) return [];
      if (e.type === "chain_solved") link.solved = true;
      if (e.type === "chain_negated") link.negated = "发动";
      if (e.type === "chain_disabled" && !link.negated) link.negated = "效果";
    } else if (e?.type === "move") {
      for (const link of links) link.moves.push(e);
    }
  }
  return links;
}

function placeOf(state) {
  return { player: state.side, location: state.location, seq: state.seq };
}
function targetsState(link, state) {
  const place = placeOf(state);
  return state.location === "mzone" && link.targets.some((p) => samePlace(p, place))
    && !link.moves.some((e) => samePlace(e.from, place) || samePlace(e.to, place));
}
function isSelf(link, state) {
  return link.card === state.code && samePlace(link.activated_from, placeOf(state)) && targetsState(link, state);
}
function matchingLink(links, a) {
  if (!a || !ownDesc(a.card, a.desc)) return null;
  const matches = links.filter((l) => l.card === a.card && l.player === a.player && l.desc === a.desc);
  return matches.length === 1 ? matches[0] : null;
}
function requestedTarget(link, state, target) {
  return target === "self" ? isSelf(link, state) : targetsState(link, state);
}

// A numeric read is about a monster on the field. Deck copies cannot supply it.
// If more than one monster could be meant, use an actual target or leave it open.
export function measuredCopy(copies, measure, links) {
  const field = copies.filter((c) => c.location === "mzone");
  if (field.length < 2) return { found: field[0] };
  const a = measure.after;
  const link = matchingLink(links, a);
  const matching = link && a.target ? field.filter((c) => requestedTarget(link,
    { code: c.entry.card, side: c.side, location: c.location, seq: c.entry.seq }, a.target)) : [];
  return matching.length === 1 ? { found: matching[0] } : { ambiguous: true };
}
function effectName(card, desc, names, link) {
  const label = ownDesc(card, desc) && (names.effects?.get(desc) || link?.desc_text);
  return label ? `「${label}」效果` : "效果";
}
function actionText(link, state, names) {
  const actor = `${SIDE[link.player]}的「${names.get(link.card) || link.name || "卡"}」`;
  const target = isSelf(link, state) ? "，以自身为对象" : targetsState(link, state) ? `，以「${state.name}」为对象` : "";
  return `${actor}发动了${effectName(link.card, link.desc, names, link)}${target}，这条连锁已结算`;
}

// Older plans only named a result card. Report a witnessed self-targeted activation
// alongside that same copy's state, without guessing which stat the question asks for.
export function witnessedSelfEffect(links, state, names) {
  const matches = links.filter((l) => side(l.player) && l.solved && !l.negated && isSelf(l, state));
  return matches.length === 1 ? actionText(matches[0], state, names) : null;
}

export function measureResult({ measure, state, links, names, settled, moment }) {
  if (!STATS.has(measure.stat)) return { body: "没有可核对的数值项目", decided: false, hasValue: false };
  const [label, unit] = STATS.get(measure.stat);
  const n = state.values?.[measure.stat];
  const hasValue = state.location === "mzone" && Number.isFinite(n) && n >= 0;
  const who = `${SIDE[state.side] || ""}场上的「${state.name}」`;
  const reading = hasValue ? `${moment ? `${moment}时，` : ""}${who}的${label}为 ${n}${unit}`
    : state.ambiguous ? `场上有多张「${state.name}」，不能确定要读取哪一张的${label}` : `没有读到「${state.name}」在场上的${label}`;
  const a = measure.after;
  if (!a) {
    const witness = witnessedSelfEffect(links, state, names);
    return { body: witness ? `${witness}。${reading}` : reading, decided: hasValue, hasValue };
  }
  const link = matchingLink(links, a);
  const targetMatches = !a.target || (link && requestedTarget(link, state, a.target));
  if (settled && link?.solved && !link.negated && targetMatches) {
    const result = hasValue && isSelf(link, state) ? `此时它的${label}为 ${n}${unit}` : reading;
    return { body: `${actionText(link, state, names)}。${result}`, decided: hasValue, hasValue };
  }
  const sourceName = `「${names.get(a.card) || link?.name || "卡"}」`;
  const effect = effectName(a.card, a.desc, names, link);
  const source = a.card === state.code && a.player === state.side ? "它" : `${SIDE[a.player]}的${sourceName}`;
  const expected = a.target === "self" ? "以自身为对象" : a.target === "result" ? `以「${state.name}」为对象` : "";
  const gap = link?.negated ? `${sourceName}的${effect}${link.negated === "发动" ? "发动被无效" : "被无效"}`
    : `未确认${source}是否${expected}发动了${effect}并完成结算`;
  return { body: `${reading}。${gap}`, decided: false, hasValue };
}
