// Карта интересов гостя: из заметок, цели, тегов и ответов раскладывает услышанное по областям (темп, спа, культура, еда…),
// показывает пробелы и собирает поисковые запросы. Без ИИ и сети: чистые функции, работают мгновенно и бесплатно.
export const FACETS = [
  { key: 'pace', label: 'Pace & energy', ask: 'How full should the days feel?', opts: ['Unhurried', 'Balanced', 'Packed', 'Spontaneous'] },
  { key: 'dining', label: 'Dining', ask: 'What do you love to eat right now?', opts: ['Michelin', 'Japanese / Asian', 'Mediterranean / seafood', 'Steakhouse', 'Plant-forward', 'Hidden local gem'] },
  { key: 'wellness', label: 'Spa & body', ask: 'What restores you most?', opts: ['Deep-tissue', 'Thermal / hammam', 'Facial & skin', 'Yoga / Pilates', 'Sound / float'] },
  { key: 'culture', label: 'City & culture', ask: 'Beyond rest, what draws you to the city?', opts: ['Art & museums', 'Architecture', 'Hidden quarters', 'Ateliers & shopping', 'History'] },
  { key: 'vibe', label: 'Atmosphere', ask: 'Lively or discreet?', opts: ['Intimate & private', 'High-energy', 'Quiet & discreet', 'Authentic local', 'Family-friendly'] },
  { key: 'active', label: 'Active & outdoors', ask: 'Any movement or outdoors you enjoy?', opts: ['Sea & boats', 'Golf', 'Hiking', 'Cycling', 'Running', 'Tennis / padel'] },
  { key: 'avoid', label: 'Avoid', ask: 'Anything to steer clear of?', opts: ['Crowds', 'Alcohol', 'Early starts', 'Long transfers', 'Heat'] },
  { key: 'own', label: 'In their words', ask: 'The one thing this trip must give you?', opts: [] },
];
// [область, значение, регулярка] — значения совпадают с вариантами выше; RU и EN
const LEX = [
  ['pace', 'Unhurried', /unhurried|slow|relax|no rush|не спеш|медленн|спокойн|отдохн|расслаб/],
  ['pace', 'Balanced', /balanced|2 balanced|умеренн|сбалансир/],
  ['pace', 'Packed', /packed|busy schedule|see everything|максимум|насыщенн|много успеть/],
  ['pace', 'Spontaneous', /spontaneous|flexible|по настроению|без плана|спонтанн/],
  ['dining', 'Michelin', /michelin|fine dining|мишлен|высокая кухня/],
  ['dining', 'Japanese / Asian', /japanese|sushi|omakase|nobu|zuma|asian|thai|япон|суши|азиат/],
  ['dining', 'Mediterranean / seafood', /seafood|mediterranean|fish|oyster|морепродукт|рыб|устриц|средиземн/],
  ['dining', 'Steakhouse', /steak|grill|beef|стейк|гриль|мяс/],
  ['dining', 'Plant-forward', /vegan|vegetarian|plant|clean eating|веган|вегетариан|растительн/],
  ['dining', 'Hidden local gem', /hidden gem|local gem|hole in the wall|insider|локальн|скрыт[а-яё]+ мест|не туристическ/],
  ['wellness', 'Deep-tissue', /deep.?tissue|sports massage|massage|массаж|глубок/],
  ['wellness', 'Thermal / hammam', /thermal|sauna|hammam|steam|баня|хаммам|сауна|термальн/],
  ['wellness', 'Facial & skin', /facial|skin ?care|skin|beauty|лицо|уход за кожей|косметолог/],
  ['wellness', 'Yoga / Pilates', /yoga|pilates|йога|пилатес/],
  ['wellness', 'Sound / float', /sound (?:bath|healing)|float|cryo|звуков|флоатинг/],
  ['culture', 'Art & museums', /museum|gallery|\bart\b|exhibit|музе|галере|искусств|выставк/],
  ['culture', 'Architecture', /architect|design district|архитектур/],
  ['culture', 'Hidden quarters', /hidden quarter|old town|backstreet|neighbou?rhood|старый город|кварталы/],
  ['culture', 'Ateliers & shopping', /shopping|atelier|boutique|gift|jewel|шопинг|бутик|ателье|подарк/],
  ['culture', 'History', /history|historic|heritage|castle|palace|истори|замок|дворец/],
  ['vibe', 'Intimate & private', /intimate|private|romantic|couple|honeymoon|anniversary|приватн|романтич|вдвоем|вдвоём|годовщин/],
  ['vibe', 'High-energy', /high.?energy|lively|buzz|party|nightlife|энергичн|тусов|ночн[а-яё]+ жизн/],
  ['vibe', 'Quiet & discreet', /quiet|discreet|low.?key|calm|тихо|тихий|уединён|уединен|незаметн/],
  ['vibe', 'Authentic local', /authentic|local life|like a local|аутентичн|как местн/],
  ['vibe', 'Family-friendly', /kids?|children|family|stroller|дет[иейям]|семь|коляск/],
  ['active', 'Sea & boats', /\bsea\b|boat|yacht|sail|diving|swim|beach|snorkel|море|яхт|парус|дайвинг|плаван|пляж/],
  ['active', 'Golf', /golf|гольф/],
  ['active', 'Hiking', /hik(?:e|ing)|trek|mountain|поход|горы|трекинг/],
  ['active', 'Cycling', /cycl|\bbike\b|велосипед|велопрогул/],
  ['active', 'Running', /running|\brun\b|jogging|marathon|бег\b|пробежк|марафон/],
  ['active', 'Tennis / padel', /tennis|padel|теннис|падел/],
  ['avoid', 'Crowds', /no crowds|avoid crowds|crowd[- ]?averse|hates? crowds|толп|без людей/],
  ['avoid', 'Alcohol', /no alcohol|non.?alcoholic|doesn'?t drink|sober|без алкогол|не пьёт|не пьет|безалкогол/],
  ['avoid', 'Early starts', /no early|late riser|not a morning|не любит рано|рано не|поздно встаёт|поздно встает/],
  ['avoid', 'Long transfers', /long transfers?|hates? driving|car sick|укачива|долг[а-яё]+ дорог/],
  ['avoid', 'Heat', /too hot|hates? heat|avoid heat|не переносит жар|жару не/],
];
// опечатки: слово длиннее 4 букв, похожее на слово из словаря (1 ошибка, у длинных 2; первая буква верна), заменяется на словарное
const VOCAB = ('padel tennis sushi omakase massage seafood mediterranean michelin steak steam vegan vegetarian thermal sauna hammam facial yoga pilates museum gallery exhibit architecture historic heritage palace castle shopping boutique atelier jewelry romantic intimate private discreet quiet unhurried spontaneous packed relaxed crowds alcohol golf hiking trekking cycling running jogging marathon yacht sailing diving snorkel beach swimming mountain family children nightlife authentic anniversary honeymoon puppy poodle chihuahua labrador retriever pomeranian dachshund spaniel kitten grooming асаж массаж хаммам сауна музей галерея яхта гольф теннис падел йога пилатес море веган шопинг бутик романтик спокойно собака питомец кошка щенок собакой питомцем кошкой').split(' ');
// настоящие слова, похожие на словарные: их не «исправляем»
const VSET = new Set([...VOCAB, 'quite', 'privet', 'diving', 'matter', 'stream', 'steal']);
function osa(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
export function fixTypos(text) {
  return String(text || '').toLowerCase().replace(/[a-zа-яё]{5,}/g, (w) => {
    if (VSET.has(w)) return w;
    const max = w.length >= 8 ? 2 : 1; let best = '', bd = max + 1;
    for (const v of VOCAB) { if (v[0] !== w[0] || Math.abs(v.length - w.length) > max) continue; const d = osa(w, v); if (d < bd) { bd = d; best = v; } }
    return best || w;
  });
}
// питомец в поездке: ищем в заметках и цели; аллергия на животных, отрицание и «боится» не считаются
const NOT_PET = /allerg|аллерг|непереносим|afraid|scared|боится|\b(?:no|without|not bringing)\s+(?:pets?|dogs?|cats?)|без\s+(?:питомц|собак|кошк)|не берут/;
const DOG = /\b(?:dogs?|puppy|pup|corgi|labrador|poodle|chihuahua|bulldog|retriever|husky|pomeranian|spaniel|terrier|dachshund)\b|(?<![а-яё])(?:собак|пес(?![а-яё])|пёс|щен|корги|лабрадор|пудел|чихуахуа|бульдог|хаски|шпиц|йорк|такс)/;
const CAT = /\b(?:cats?|kitten|kitty)\b|(?<![а-яё])(?:кот(?![а-яё])|кошк|котен|котён|котик)/;
const PETW = /\bpets?\b|(?<![а-яё])(?:питом|животн)/;
export function petOf(text) {
  for (const sent of fixTypos(text).split(/[.;\n!?]+/)) {
    if (!sent.trim() || NOT_PET.test(sent)) continue;
    if (DOG.test(sent)) return { kind: 'dog', word: 'dog' };
    if (CAT.test(sent)) return { kind: 'cat', word: 'cat' };
    if (PETW.test(sent)) return { kind: 'pet', word: 'pet' };
  }
  return null;
}
const PET_FACET = { key: 'pet', label: 'Pet', ask: 'How should we look after your pet?', opts: ['Pet-friendly stay', 'Special diet', 'Pet-sitter / daycare', 'Grooming & vet on call'] };
const PET_LEX = [['Pet-friendly stay', /pet.?friendly|dog.?friendly|cat.?friendly/], ['Special diet', /raw food|grain.?free|special diet|sensitive stomach|корм/], ['Pet-sitter / daycare', /pet.?sitter|dog.?walker|daycare|догситтер|выгул/], ['Grooming & vet on call', /groom|\bvet\b|ветеринар|груминг/]];
// какие значения карты «слышит» один вариант ответа: так подсвечиваются варианты, уже названные гостем
const CK = new Map();
export function chipKeys(chip) { if (!CK.has(chip)) CK.set(chip, new Set(buildMap({ text: chip }).facets.flatMap((f) => f.items.map((i) => i.key)))); return CK.get(chip); }
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
export const keyOf = (facet, v) => `${facet}|${v}`;

// text — всё сказанное (заметки, цель, теги, ответы); on/off — ручные отметки и скрытые услышанные пункты (Set ключей)
export function buildMap({ text = '', allergies = [], goal = '', on = new Set(), off = new Set(), pet = null } = {}) {
  const t = fixTypos(text), heard = new Map();
  for (const [f, v, rx] of LEX) if (rx.test(t)) heard.set(keyOf(f, v), { facet: f, v });
  for (const a of allergies) { const v = `No ${clean(a).slice(0, 24)}`; if (clean(a)) heard.set(keyOf('avoid', v), { facet: 'avoid', v }); }
  if (pet) { heard.set(keyOf('pet', `Travelling with a ${pet.word}`), { facet: 'pet', v: `Travelling with a ${pet.word}` }); for (const [v, rx] of PET_LEX) if (rx.test(t)) heard.set(keyOf('pet', v), { facet: 'pet', v }); }
  const g = clean(goal).slice(0, 80); if (g) heard.set(keyOf('own', g), { facet: 'own', v: g });
  const list = pet ? [...FACETS.slice(0, -1), { ...PET_FACET, ask: `How should we look after your ${pet.word}?` }, FACETS[FACETS.length - 1]] : FACETS;
  const facets = list.map((F) => {
    const items = [];
    for (const [k, h] of heard) if (h.facet === F.key && !off.has(k)) items.push({ v: h.v, key: k, src: on.has(k) ? 'tapped' : 'heard' });
    for (const k of on) { const [f, ...r] = k.split('|'); const v = r.join('|'); if (f === F.key && !items.some((i) => i.key === k)) items.push({ v, key: k, src: 'tapped' }); }
    return { ...F, items, gap: !items.length };
  });
  const filled = facets.filter((f) => !f.gap).length, next = facets.find((f) => f.gap && f.opts.length) || facets.find((f) => f.gap) || null;
  return { facets, filled, total: facets.length, next };
}

// поисковые запросы под места и занятия; имени гостя здесь нет
export function searchQueries(map, dest = '') {
  const d = clean(dest), get = (k) => map.facets.find((f) => f.key === k)?.items.map((i) => i.v) || [], out = [];
  const vibe = get('vibe')[0] || '', push = (facet, q) => { const s = clean(q); if (s && !out.some((o) => o.q === s)) out.push({ facet, q: s }); };
  for (const v of get('dining').slice(0, 2)) push('dining', `${v} restaurant ${vibe} ${d}`.replace(/\s*\/\s*/g, ' '));
  for (const v of get('wellness').slice(0, 2)) push('wellness', `${v} spa treatment ${d}`.replace(/\s*\/\s*/g, ' '));
  for (const v of get('culture').slice(0, 2)) push('culture', `private ${v} experience ${d}`);
  for (const v of get('active').slice(0, 2)) push('active', `${v} ${d} luxury`);
  const pw = (map.facets.find((f) => f.key === 'pet')?.items[0]?.v || '').replace('Travelling with a ', '');
  if (pw) { push('pet', `pet-friendly luxury hotel ${d}`); push('pet', `${pw} sitter grooming ${d}`); }
  const avoid = get('avoid').filter((x) => !/^No /.test(x)).slice(0, 2);
  return out.slice(0, 8).map((o) => ({ ...o, q: avoid.length ? `${o.q} (${avoid.join(', ').toLowerCase()} avoided)` : o.q })).map((o) => ({ ...o, q: o.q.replace(/\s+\(/, ' (') }));
}
