// Город, даты поездки и состав гостей из хаотичных заметок звонка (RU/EN), без ИИ и сети.
// Чистые функции: год берётся ближайший будущий относительно «сегодня»; не сказано — пусто/0.

const CITIES = [
  ['Abu Dhabi', /\babu[- ]?dhabi\b|абу[- ]?даби/i], ['Dubai', /\bdubai\b|дуба[йеи]/i], ['London', /\blondon\b|лондон/i], ['Paris', /\bparis\b|париж/i],
  ['Rome', /\brome\b|(?<![а-яё])рим[аеу]?(?![а-яё])/i], ['Milan', /\bmilan\b|милан/i], ['Mallorca', /\bm[ae][jl]l?orca\b|майорк/i], ['Ibiza', /\bibiza\b|ибиц/i],
  ['Barcelona', /\bbarcelona\b|барселон/i], ['Madrid', /\bmadrid\b|мадрид/i], ['Berlin', /\bberlin\b|берлин/i], ['Munich', /\bmunich\b|мюнхен/i],
  ['Vienna', /\bvienna\b|(?<![а-яё])вен[аеуы](?![а-яё])/i], ['Zurich', /\bz[uü]rich\b|цюрих/i], ['Geneva', /\bgeneva\b|женев/i],
  ['St. Moritz', /\bst\.?\s?moritz\b|санкт[- ]мориц|сен[- ]мориц/i], ['Courchevel', /\bcourchevel\b|куршевел/i], ['Monaco', /\bmonaco\b|\bmonte[- ]carlo\b|монако|монте[- ]карло/i],
  ['Nice', /ницц/i], ['Cannes', /\bcannes\b|(?<![а-яё])канн(?:ы|ах)?(?![а-яё])/i], ['Saint-Tropez', /\b(?:st\.?|saint)[- ]tropez\b|сен[- ]тропе/i],
  ['Istanbul', /\bistanbul\b|стамбул/i], ['Bodrum', /\bbodrum\b|бодрум/i], ['Mykonos', /\bmykonos\b|миконос/i], ['Santorini', /\bsantorini\b|санторини/i], ['Athens', /\bathens\b|афин/i],
  ['Maldives', /\bmaldives\b|мальдив/i], ['Bali', /\bbali\b|(?<![а-яё])бали(?![а-яё])/i], ['Phuket', /\bphuket\b|пхукет/i], ['Bangkok', /\bbangkok\b|бангкок/i],
  ['Tokyo', /\btokyo\b|токио/i], ['Singapore', /\bsingapore\b|сингапур/i], ['Hong Kong', /\bhong kong\b|гонконг/i], ['New York', /\bnew york\b|\bnyc\b|нью[- ]йорк/i],
  ['Miami', /\bmiami\b|майами/i], ['Los Angeles', /\blos angeles\b|лос[- ]анджелес/i], ['Doha', /\bdoha\b|(?<![а-яё])дох[аеу](?![а-яё])/i], ['Marrakech', /\bmarrake[cs]h\b|марракеш/i],
  ['Seychelles', /\bseychelles\b|сейшел/i], ['Mauritius', /\bmauritius\b|маврики/i], ['Lisbon', /\blisbon\b|лиссабон/i], ['Amsterdam', /\bamsterdam\b|амстердам/i],
  ['Prague', /\bprague\b|(?<![а-яё])праг[аеиу](?![а-яё])/i], ['Florence', /\bflorence\b|флоренци/i], ['Venice', /\bvenice\b|венеци/i], ['Capri', /\bcapri\b|капри/i],
  ['Lake Como', /\blake como\b|\bcomo\b|(?<![а-яё])комо(?![а-яё])/i], ['Sardinia', /\bsardinia\b|сардини/i], ['Tbilisi', /\btbilisi\b|тбилиси/i], ['Riyadh', /\briyadh\b|эр[- ]рияд/i],
];
// «куда летит» важнее «где живёт»
const TO = /(?:\bto\b|\bin\b|\btrip\b|\bvisit\w*|\bfly\w*|\bheading\b|→|(?<![а-яё])(?:в|во|на)\s*$|лет[иая]т|еде[тм]|поездк|отдых)/i;
const FROMCTX = /(?:\bfrom\b|\blives?\b|\bbased\b|\bhome\b|жив[её]т|(?<![а-яё])из\s*$)/i;
const PAST = /(?:\bwas\b|\bwere\b|\bbeen\b|\blast (?:year|time|trip)\b|(?<![а-яё])был[аио]?(?![а-яё])|бывал|прошл)/i; // a past trip is not this trip
function destinationOf(t) {
  const best = new Map(); // the strongest mention of each city
  for (const [name, rx] of CITIES) {
    for (const m of t.matchAll(new RegExp(rx.source, 'gi'))) {
      const before = t.slice(Math.max(0, m.index - 18), m.index), score = FROMCTX.test(before) || PAST.test(before) ? -1 : TO.test(before) ? 2 : 1;
      const cur = best.get(name); if (!cur || score > cur.score) best.set(name, { name, score, at: m.index });
    }
  }
  const list = [...best.values()].sort((a, b) => b.score - a.score || a.at - b.at);
  if (!list.length || list[0].score < 0) return '';
  if (list[1] && list[1].score === list[0].score) return ''; // two equal cities (a multi-stop trip): do not guess, the concierge types it
  return list[0].name;
}

const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|январ[а-яё]*|феврал[а-яё]*|март[а-яё]*|апрел[а-яё]*|ма[йяе]|июн[а-яё]*|июл[а-яё]*|август[а-яё]*|сентябр[а-яё]*|октябр[а-яё]*|ноябр[а-яё]*|декабр[а-яё]*)(?![a-zа-яё])';
const EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], RU = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const monOf = (w) => { const x = String(w).toLowerCase(); const i = EN.findIndex((p) => x.startsWith(p)); if (i >= 0) return i + 1; const r = RU.findIndex((p, k) => (k === 4 ? /^ма[йяе]$/.test(x) : x.startsWith(p))); return r >= 0 ? r + 1 : 0; };
const YR = '(?:,?\\s*(\\d{4}))?', D = '(\\d{1,2})', SEP = '\\s*(?:-|–|—|to|till|until|по|до)\\s*', FROM = '(?:(?:from|с|со)\\s+)?';
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
// ближайшая будущая дата (прошедшая в этом году — значит следующий год)
const future = (m, d, today, y0) => { let y = y0 || +today.slice(0, 4); if (!y0 && iso(y, m, d) < today) y++; return valid(y, m, d) ? iso(y, m, d) : ''; };
const after = (a, m, d) => { if (!a) return ''; let y = +a.slice(0, 4); if (iso(y, m, d) < a) y++; return valid(y, m, d) ? iso(y, m, d) : ''; };
const yr = (s) => (s ? (s.length === 2 ? 2000 + +s : +s) : 0);

function datesOf(t, today) {
  const R = (src) => new RegExp(src, 'i');
  let m;
  // 28 Dec – 3 Jan · 12 декабря - 3 января
  if ((m = R(`${FROM}${D}\\s*${MON}${SEP}${D}\\s*${MON}${YR}`).exec(t))) { const a = future(monOf(m[2]), +m[1], today, +m[5] || 0); return [a, after(a, monOf(m[4]), +m[3])]; }
  // Dec 28 - Jan 3
  if ((m = R(`${FROM}\\b${MON}\\s*${D}${SEP}${MON}\\s*${D}${YR}`).exec(t))) { const a = future(monOf(m[1]), +m[2], today, +m[5] || 0); return [a, after(a, monOf(m[3]), +m[4])]; }
  // 12-18 декабря · с 12 по 18 декабря · from 20 to 27 December
  if ((m = R(`${FROM}${D}${SEP}${D}\\s*${MON}${YR}`).exec(t))) { const mo = monOf(m[3]), a = future(mo, +m[1], today, +m[4] || 0); return [a, after(a, mo, +m[2])]; }
  // Jan 5-9 · December 12 to 18
  if ((m = R(`${FROM}\\b${MON}\\s*${D}${SEP}${D}${YR}(?![\\d:.])`).exec(t))) { const mo = monOf(m[1]), a = future(mo, +m[2], today, +m[4] || 0); return [a, after(a, mo, +m[3])]; }
  // 12.12–18.12 · с 12.12 по 18.12.2026
  if ((m = R(`${FROM}${D}[./]${D}(?:[./](\\d{2,4}))?${SEP}${D}[./]${D}(?:[./](\\d{2,4}))?(?!\\d)`).exec(t)) && +m[2] <= 12 && +m[5] <= 12) {
    const a = future(+m[2], +m[1], today, yr(m[3])); return [a, m[6] ? (valid(yr(m[6]), +m[5], +m[4]) ? iso(yr(m[6]), +m[5], +m[4]) : '') : after(a, +m[5], +m[4])];
  }
  // одна дата после «прилёт / вылет»
  const one = (kw) => {
    const k = R(`(?:${kw})`).exec(t); if (!k) return null;
    const w = t.slice(k.index + k[0].length).replace(/^[\s,;:–—-]+/, '').split(/[,;\n]/)[0].slice(0, 40); let x; // «arrival, 5 Feb»: the comma right after the keyword is not the end of the clause
    if ((x = R(`${D}\\s*${MON}${YR}`).exec(w))) return [monOf(x[2]), +x[1], +x[3] || 0];
    if ((x = R(`\\b${MON}\\s*${D}${YR}(?![\\d:])`).exec(w))) return [monOf(x[1]), +x[2], +x[3] || 0];
    if (/\d{1,2}:\d{2}/.test(t) && (x = /(\d{1,2})[./](\d{1,2})(?![\d:])/.exec(w)) && +x[2] <= 12) return [+x[2], +x[1]]; // «12.12» is a date only when times are written with a colon, else «10.05» is a time
    return null;
  };
  const ar = one('прил[её]т[а-яё]*|прилета[а-яё]*|arriv\\w*|lands?\\b|landing|fl(?:y|ying)\\b|лет[иая]т'), dp = one('вылет[а-яё]*|улета[а-яё]*|depart\\w*|fl(?:ies|ight)\\s+out|leav(?:es|ing)\\b');
  const a = ar ? future(ar[0], ar[1], today, ar[2] || 0) : '';
  return [a, dp ? (a ? after(a, dp[0], dp[1]) : future(dp[0], dp[1], today, dp[2] || 0)) : ''];
}

const NUM = { two: 2, three: 3, four: 4, five: 5, двое: 2, трое: 3, четверо: 4, пятеро: 5, два: 2, три: 3 };
function partyOf(t) {
  let adults = 0, kids = 0, m;
  if ((m = /(\d{1,2}|two|three|four|five|двое|трое|четверо|пятеро)\s*(?:adults?|grown-?ups|взросл[а-яё]*)/i.exec(t))) adults = +m[1] || NUM[m[1].toLowerCase()] || 0;
  else if (/\bcouple\b|(?<![а-яё])пар[аые](?![а-яё])(?!\s*(?:час|минут|дн|недел|раз|слов|вещ|бутыл|ноч|сут))|вдво[её]м|\bwith (?:his|her) (?:wife|husband|partner)\b|с (?:женой|мужем|супруг)/i.test(t)) adults = 2;
  if (/\bno (?:kids|children)\b|без детей/i.test(t)) kids = 0;
  else if ((m = /(\d{1,2}|two|three|four|двое|трое|четверо)\s*(?:kids?|children|child|детей|ребен[а-яё]*|ребён[а-яё]*)/i.exec(t))) kids = +m[1] || NUM[m[1].toLowerCase()] || 0;
  else if ((m = /\b(?:kids?|children)\s*[:\-–]?\s*(\d{1,2})\b|(?<![а-яё])дет(?:и|ей)\s*[:\-–]?\s*(\d{1,2})/i.exec(t))) kids = +(m[1] || m[2]);
  else if (/\b(?:a|one|1) (?:kid|child|baby|toddler)\b|\binfant\b|(?<![а-яё])(?:реб[её]н[а-яё]*|малыш[а-яё]*|младен[а-яё]*)/i.test(t)) kids = 1;
  return { adults: Math.min(adults, 20), kids: Math.min(kids, 10) };
}

export function tripFacts(text, today = new Date().toISOString().slice(0, 10)) {
  const t = String(text || '');
  if (!t.trim()) return { destination: '', arrivalDate: '', departureDate: '', adults: 0, kids: 0 };
  const [arrivalDate, departureDate] = datesOf(t, today);
  return { destination: destinationOf(t), arrivalDate: arrivalDate || '', departureDate: departureDate || '', ...partyOf(t) };
}
