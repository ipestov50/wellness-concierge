// Черновики ответов этапов из заметок звонка: какие варианты ответа уже названы гостем и в какой фразе.
// Чистые функции, без DOM: локальные правила мгновенно, ответ Gemini (stageDrafts) только дополняет.
import { buildMap } from './interests.js';

// soft hints: chips the call so far points to (regex on what was heard → regex on the chip text)
export const HINTS = [[/quiet|calm|tih|тих|private|intimate|discreet|spokoj/, /intimate hidden gem|hidden quarters|discreet table|quiet solo|private dining/i], [/sushi|japan|nobu|asian|ramen|суши|япон/, /japanese/i], [/steak|grill|beef|стейк|мясо/, /grill|steakhouse/i],
    [/vegan|vegetarian|plant|clean eating|detox|веган|вегет/, /plant-forward|light & wellness/i], [/seafood|fish|oyster|рыб|морепр/, /seafood/i], [/wine|вино|sommelier|champagne|шампан/, /sommelier|champagne/i], [/cocktail|коктейл/, /cocktail/i], [/sober|alcohol.?free|no alcohol|без алкогол/, /zero-proof/i],
    [/zuma|nobu|lpm|cipriani|lively|buzz|energy/, /high-energy|zuma/i], [/michelin|fine dining/, /michelin|fine dining/i], [/neck|shoulder|шея|плеч/, /neck & shoulders/i], [/\bback\b|спин|поясниц/, /lower back/i], [/jet.?lag|long flight|перел[её]т|legs/, /jet-lag/i],
    [/couple|romantic|anniversary|honeymoon|годовщин/, /in-room treatment|intimate/i], [/deep.?tissue|sports|massage|массаж/, /deep-tissue/i], [/thermal|sauna|hammam|баня|хаммам/, /thermal/i], [/museum|gallery|art\b|искусств|музей/, /art & museums/i], [/shopping|шопинг|gift/, /shopping/i], [/relax|slow|rest\b|отдых/, /pure rest|unhurried/i]];

const MAX = 3;
let memo = { notes: null, list: [] };
// заметка → фразы с ключами карты интересов (кэш на одну заметку: функция зовётся на каждую перерисовку)
function sentences(notes) {
  if (memo.notes === notes) return memo.list;
  const list = String(notes || '').split(/[.;\n!?]+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 2)
    .map((text) => ({ text, low: text.toLowerCase(), keys: new Set(buildMap({ text }).facets.flatMap((f) => f.items.map((i) => i.key))) }));
  memo = { notes, list };
  return list;
}
// ключи карты, которые «слышит» сам вариант; пример в скобках («Zuma / Nobu vibe») не в счёт: «японская кухня» не значит «шумный ресторан»
const CK = new Map();
const coreKeys = (chip) => { if (!CK.has(chip)) CK.set(chip, new Set(buildMap({ text: chip.replace(/\([^)]*\)/g, ' ') }).facets.filter((f) => f.key !== 'vibe').flatMap((f) => f.items.map((i) => i.key)))); return CK.get(chip); }; // настроение («private») слишком общее: его связи — в HINTS
const points = (sn, chip) => { for (const k of coreKeys(chip)) if (sn.keys.has(k)) return true; return HINTS.some(([r, c]) => r.test(sn.low) && c.test(chip)); };
const skip = (q, chip, dismissed) => (q.sel || []).includes(chip) || dismissed.has(`${q.id}|${chip}`);

export function localDrafts(questions, notes, dismissed = new Set()) {
  const out = new Map(), list = sentences(notes);
  if (!list.length) return out;
  for (const q of questions) {
    if (q.done) continue;
    const chips = [], quotes = [];
    for (const chip of q.chips || []) {
      if (chips.length >= MAX || skip(q, chip, dismissed)) continue;
      const sn = list.find((x) => points(x, chip)); if (sn) { chips.push(chip); quotes.push(sn.text); }
    }
    if (chips.length) out.set(q.id, { chips, quote: [...new Set(quotes)].join(' · ').slice(0, 90), src: 'local' });
  }
  return out;
}

export function mergeDrafts(local, ai, questions, dismissed = new Set()) {
  const out = new Map([...local].map(([k, v]) => [k, { ...v, chips: [...v.chips] }]));
  for (const a of Array.isArray(ai) ? ai : []) {
    const q = questions.find((x) => x.id === a?.id); if (!q || q.done) continue;
    const add = (Array.isArray(a.chips) ? a.chips : []).filter((c) => (q.chips || []).includes(c) && !skip(q, c, dismissed));
    // свободная фраза, которой нет среди вариантов («Birthday cake, no sugar»): идёт в ответ текстом
    const note = String(a.note || '').replace(/\s+/g, ' ').trim().slice(0, 120), noteOk = note && !dismissed.has(`${q.id}|note:${note}`);
    if (!add.length && !noteOk) continue;
    const cur = out.get(q.id) || { chips: [], quote: String(a.quote || '').replace(/\s+/g, ' ').trim().slice(0, 90), src: 'ai' };
    for (const c of add) if (!cur.chips.includes(c) && cur.chips.length < MAX) cur.chips.push(c);
    if (noteOk && !cur.note) cur.note = note;
    out.set(q.id, cur);
  }
  return out;
}

// выбранное + черновик; эксклюзивный вариант («Pure rest», «Not needed») остаётся один
export function applyDraft(sel, chips, exclusive) {
  const ex = chips.find((c) => exclusive.test(c)); if (ex) return [ex];
  return [...new Set([...(sel || []).filter((c) => !exclusive.test(c)), ...chips])];
}
