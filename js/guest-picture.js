// Живая картина гостя из заметок: по каждому этапу — что подтверждено, что услышано (черновики), о чём ещё не спросили.
// Чистые функции, без DOM: вход — вопросы этапов и уже посчитанные черновики (stage-drafts.js).

// короткие ярлыки вопросов для строки «Still to ask»
export const SHORT = {
  'bridge-c1': 'chauffeur', 'bridge-c2': 'first hours',
  'culture-c1': 'pace', 'culture-c2': 'interests',
  'wellness-c1': 'treatment', 'wellness-c2': 'tension areas',
  'dining-c1': 'atmosphere', 'dining-c2': 'cuisine',
  'transfers-c1': 'check-out', 'transfers-c2': 'airport transfer',
};
const BIZ = { 'culture-c1': 'open windows', 'culture-c2': 'between meetings', 'dining-c1': 'dining format' };
const labelOf = (id, biz) => (biz && BIZ[id]) || SHORT[id] || (/-pet$/.test(id) ? 'pet' : 'question');

// stages: [{ key, label, qs: [{ id, tier, done, answer }] }]; drafts: Map<id, { chips, note?, quote, src }>
export function buildPicture(stages, drafts, { biz = false } = {}) {
  return stages.map(({ key, label, qs }) => {
    const done = [], dr = [], gaps = [];
    for (const q of qs || []) {
      if (q.done) { done.push({ id: q.id, answer: q.answer }); continue; }
      const d = drafts.get(q.id);
      if (d) dr.push({ id: q.id, chips: d.chips || [], note: d.note || '', quote: d.quote || '', src: d.src });
      else if (q.tier !== 3) gaps.push({ id: q.id, label: labelOf(q.id, biz) }); // the Deep-Dive is Jarvis's own follow-up, not a gap
    }
    return { key, label, done, drafts: dr, gaps };
  });
}

export function stillToAsk(rows, max = 6) {
  return rows.flatMap((r) => r.gaps.map((g) => ({ key: r.key, id: g.id, label: g.label }))).slice(0, max);
}
