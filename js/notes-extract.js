// Разбор свободных заметок звонка без ИИ: багаж, отель, повод, время, аллергии, машина, любимые рестораны.
// Работает всегда (бесплатно, мгновенно) и подстраховывает Gemini, когда лимит исчерпан. Чистые функции, без DOM.
export const LUGGAGE = ['Carry-on only', '2–3 large suitcases', '4+ bags / stroller or gear'];
export const OCCASIONS = ['Birthday', 'Anniversary', 'Business + Rest', 'Family Milestone'];
const CYR = /[Ѐ-ӿ]/;
const HOTELS = /(Ritz[- ]Carlton|Four Seasons|Aman(?:i)?|Mandarin Oriental|Burj Al Arab|Armani|Rosewood|St\.? Regis|Park Hyatt|Waldorf Astoria|Peninsula|Bulgari|Cheval Blanc|Raffles|One&Only|Atlantis|Fairmont|Shangri-La|Jumeirah|Sofitel|Hilton|Marriott|Hyatt|Le Bristol|Plaza Ath[eé]n[eé]e|Hotel de Crillon|Claridge'?s|The Savoy|Dorchester)((?:\s+[A-Z][\w'’&.-]*){0,2})/;
const ALLERGENS = [[/citrus|цитрус|лимон|апельсин/i, 'Citrus'], [/peanut|арахис/i, 'Peanuts'], [/\bnuts?\b|орех|миндал/i, 'Tree nuts'], [/gluten|глютен|celiac|целиак/i, 'Gluten'], [/lactose|dairy|лактоз|молоч/i, 'Dairy / lactose'], [/shellfish|seafood|морепродукт|креветк|краб/i, 'Shellfish'], [/\beggs?\b|яйц/i, 'Eggs'], [/\bsoy\b|соя|соев/i, 'Soy'], [/sesame|кунжут/i, 'Sesame'], [/\bfish\b|рыб/i, 'Fish']];
const ALLERGY_CTX = /allerg|аллерг|intoleran|непереносим|can'?t eat|cannot eat|не ест|не переносит|реакци/i;
const NO_ALLERGY = /(?:\bno\b|\bnone\b|without|нет|без)[^,]{0,12}(?:allerg|аллерг)/i, LIKES = /\b(?:loves?|likes?|enjoys?|adores?)\b|любит|обожает|нравится/i;
const CARS = /\b(BMW|Mercedes|Maybach|Rolls[- ]?Royce|Bentley|Audi|Tesla|Range Rover|Porsche|Lexus|Cadillac|Escalade|Genesis|Ferrari|Lamborghini)\b((?:\s+[A-Z0-9][\w-]*)?)/;
const RESTS = /\b(Zuma|Nobu|LPM|Cipriani|Coya|Novikov|Le Cinq|Per Se|Noma|Mr Chow|Beefbar|Carbone|Nammos|Scorpios|Aman)\b/g;
const hhmm = (h, m, ap) => { let H = +h; const M = m === undefined || m === '' ? 0 : +m; if (ap) { const p = /p/i.test(ap); if (H === 12) H = p ? 12 : 0; else if (p) H += 12; } return H > 23 || M > 59 ? '' : `${String(H).padStart(2, '0')}:${String(M).padStart(2, '0')}`; };
const timeAfter = (txt, kw) => { const m = new RegExp(`(?:${kw})[^\\d\\n]{0,24}?(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm)?`, 'i').exec(txt); if (!m) return ''; if (!m[2] && !m[3]) return ''; return hhmm(m[1], m[2], m[3]); };

export function localExtract(text) {
  const t = String(text || ''), out = { luggage: '', hotelName: '', occasion: '', arrivalTime: '', departureTime: '', allergies: [], vehiclePreference: '', benchmarkRestaurants: '' };
  if (!t.trim()) return out;
  if (/carry[- ]?on|hand luggage|ручн[а-яё]+ кладь|без багажа|only hand/i.test(t)) out.luggage = LUGGAGE[0];
  else if (/stroller|коляск|golf|гольф|много багажа|lots of (?:luggage|bags)|\b([4-9]|1\d)\s*(?:large\s*)?(?:bags?|suitcases?|чемодан[а-яё]*|сумок|мест)/i.test(t)) out.luggage = LUGGAGE[2];
  else if (/\b(?:2|3|two|three|два|три)\s*(?:large\s*|big\s*)?(?:suitcases?|bags?|чемодан[а-яё]*)/i.test(t)) out.luggage = LUGGAGE[1];
  const hm = HOTELS.exec(t); if (hm) out.hotelName = `${hm[1]}${hm[2] || ''}`.trim();
  else { const b = /(?:stay(?:s|ing)?\s+(?:at|in)|hotel|отел[а-яё]*|остан[а-яё]+\s+в)\s+(?:the\s+)?([A-Z][\w'’&.-]*(?:\s+[A-Z][\w'’&.-]*){0,3})/.exec(t); if (b && !CYR.test(b[1])) out.hotelName = b[1].trim(); }
  const oc = [[/birthday|день рождения|b-?day|(?<![а-яё])др(?![а-яё])/i, 'Birthday'], [/anniversary|годовщин|honeymoon|медов/i, 'Anniversary'], [/business trip|business|meetings?|conference|командиров|деловой/i, 'Business + Rest'], [/milestone|wedding|свадьб|graduation|выпускн|юбиле/i, 'Family Milestone']].filter(([r]) => r.test(t)).map((x) => x[1]);
  if (oc.length === 1) out.occasion = oc[0];
  out.arrivalTime = timeAfter(t, 'land(?:s|ing)?|arriv\\w+|прилета[а-яё]+|прил[её]т[а-яё]*'); out.departureTime = timeAfter(t, 'depart\\w*|fl(?:y|ies|ight)\\s+out|вылет[а-яё]*|улета[а-яё]*');
  // предложение режется на части по запятым и «but/но»: «аллергия на орехи, любит японскую кухню» даёт орехи, а «любит цитрусы» — не аллергию
  const al = new Set(); for (const sent of t.split(/[.;\n!?]+/)) { let on = false; for (const part of sent.split(/,|\band\b|(?<![а-яё])и(?![а-яё])|\bbut\b|\bhowever\b|(?<![а-яё])но(?![а-яё])|(?<![а-яё])а(?![а-яё])/i)) {
    if (NO_ALLERGY.test(part)) { on = false; continue; } if (LIKES.test(part)) { on = false; continue; } if (/^\s*(?:не|not)(?![а-яёa-z])/i.test(part)) continue; /* «а не на цитрусы» / «not to citrus»: исключение, не аллергия */ if (ALLERGY_CTX.test(part)) on = true;
    if (on) for (const [r, n] of ALLERGENS) if (r.test(part)) al.add(n); } }
  out.allergies = [...al].slice(0, 6);
  const cm = CARS.exec(t); if (cm) out.vehiclePreference = `${cm[1]}${cm[2] || ''}`.trim();
  const rs = [...new Set([...t.matchAll(RESTS)].map((x) => x[1]))]; if (rs.length) out.benchmarkRestaurants = rs.join(', ');
  return out;
}

// проверка ответа Gemini (и любых внешних данных): только допустимые значения, только латиница
export function cleanExtract(x) {
  const o = x && typeof x === 'object' ? x : {}, s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), latin = (v, n) => { const r = s(v, n); return CYR.test(r) ? '' : r; };
  const time = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(s(v, 5)) ? s(v, 5) : '');
  return { luggage: LUGGAGE.includes(o.luggage) ? o.luggage : '', hotelName: latin(o.hotelName, 80), occasion: OCCASIONS.includes(o.occasion) ? o.occasion : '', arrivalTime: time(o.arrivalTime), departureTime: time(o.departureTime),
    allergies: (Array.isArray(o.allergies) ? o.allergies : []).map((a) => latin(a, 30)).filter(Boolean).slice(0, 6), vehiclePreference: latin(o.vehiclePreference, 40), benchmarkRestaurants: latin(o.benchmarkRestaurants, 120) };
}
// объединение: ИИ дополняет локальный разбор, но не затирает его
export function mergeExtract(a, b) {
  const x = a || cleanExtract(null), y = b || cleanExtract(null);
  return { luggage: x.luggage || y.luggage, hotelName: x.hotelName || y.hotelName, occasion: x.occasion || y.occasion, arrivalTime: x.arrivalTime || y.arrivalTime, departureTime: x.departureTime || y.departureTime,
    allergies: [...new Map([...x.allergies, ...y.allergies].map((v) => [v.toLowerCase(), v])).values()].slice(0, 8), vehiclePreference: x.vehiclePreference || y.vehiclePreference, benchmarkRestaurants: x.benchmarkRestaurants || y.benchmarkRestaurants };
}
