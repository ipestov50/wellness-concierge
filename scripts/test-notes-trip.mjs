import assert from 'node:assert/strict';
import { localExtract, cleanExtract, mergeExtract } from '../js/notes-extract.js';

// город, даты и состав гостей из хаотичных заметок; год — ближайший будущий относительно «сегодня»
const T = { today: '2026-12-03' };
const pick = (e) => ({ destination: e.destination, arrivalDate: e.arrivalDate, departureDate: e.departureDate, adults: e.adults, kids: e.kids });

assert.deepEqual(pick(localExtract('Летит в Дубай с 12 по 18 декабря, двое взрослых и ребенок', T)), { destination: 'Dubai', arrivalDate: '2026-12-12', departureDate: '2026-12-18', adults: 2, kids: 1 });
assert.deepEqual(pick(localExtract('London, Jan 5-9, couple', T)), { destination: 'London', arrivalDate: '2027-01-05', departureDate: '2027-01-09', adults: 2, kids: 0 });
assert.deepEqual(pick(localExtract('trip to Mallorca 28 Dec – 3 Jan', T)), { destination: 'Mallorca', arrivalDate: '2026-12-28', departureDate: '2027-01-03', adults: 0, kids: 0 });
assert.deepEqual(pick(localExtract('12.12–18.12 Париж', T)), { destination: 'Paris', arrivalDate: '2026-12-12', departureDate: '2026-12-18', adults: 0, kids: 0 });
assert.deepEqual(pick(localExtract('2 adults and 3 kids, staying in Abu Dhabi from 20 to 27 December', T)), { destination: 'Abu Dhabi', arrivalDate: '2026-12-20', departureDate: '2026-12-27', adults: 2, kids: 3 });

// одна дата прилёта; время рейса не путается с датой «12.12»
let e = localExtract('прилетает 12.12 в 14:30', T); assert.equal(e.arrivalDate, '2026-12-12'); assert.equal(e.arrivalTime, '14:30'); assert.equal(e.departureDate, '');
e = localExtract('прилет 12 декабря, вылет 18 декабря', T); assert.equal(e.arrivalDate, '2026-12-12'); assert.equal(e.departureDate, '2026-12-18'); assert.equal(e.arrivalTime, '');

// куда летит важнее, где живёт
e = localExtract('lives in London, flying to Dubai on March 3', T); assert.equal(e.destination, 'Dubai'); assert.equal(e.arrivalDate, '2027-03-03');

// ничего не сказано — ничего не заполняем
e = localExtract('loves sushi and quiet places', T); assert.equal(e.destination, ''); assert.equal(e.arrivalDate, ''); assert.equal(e.adults, 0); assert.equal(e.kids, 0);
e = localExtract('lands at 14:30', T); assert.equal(e.arrivalTime, '14:30'); assert.equal(e.arrivalDate, '');

// проверка ответа Gemini
const c = cleanExtract({ destination: 'Lake Como', arrivalDate: '2027-02-10', departureDate: '2027-13-01', adults: 99, kids: 2 });
assert.equal(c.destination, 'Lake Como'); assert.equal(c.arrivalDate, '2027-02-10'); assert.equal(c.departureDate, ''); assert.equal(c.adults, 0); assert.equal(c.kids, 2);
assert.equal(cleanExtract({ destination: 'Москва' }).destination, '');
// локальное важнее ИИ, ИИ дополняет пустое
const m = mergeExtract(localExtract('Летит в Дубай', T), cleanExtract({ destination: 'Abu Dhabi', arrivalDate: '2026-12-12', adults: 2 }));
assert.equal(m.destination, 'Dubai'); assert.equal(m.arrivalDate, '2026-12-12'); assert.equal(m.adults, 2);
// «летят», число после слова, «10.05» без двоеточия в тексте — это время, а не дата
e = localExtract('летят с мужем в Париж 5 января на неделю, вылет 12 января в 18:00', T); assert.equal(e.arrivalDate, '2027-01-05'); assert.equal(e.departureDate, '2027-01-12'); assert.equal(e.adults, 2);
e = localExtract('Dubai 20/12 - 27/12, kids 2 (5 and 8)', T); assert.equal(e.kids, 2);
e = localExtract('прилетает в 10.05, обожает кофе', T); assert.equal(e.arrivalTime, '10:05'); assert.equal(e.arrivalDate, '');
// прошлая поездка не считается; два равнозначных города — не угадываем
assert.equal(localExtract('was in Dubai last year, now wants Paris', T).destination, 'Paris');
assert.equal(localExtract('был в Дубае в прошлом году', T).destination, '');
assert.equal(localExtract('Dubai then Maldives', T).destination, '');
assert.equal(localExtract('трип в Дубай, потом на Мальдивы', T).destination, '');
// запятая после ключевого слова, явный год, «пара часов» — не двое взрослых
e = localExtract('arrival, 10:30 pm', T); assert.equal(e.arrivalTime, '22:30');
e = localExtract('arrive 5 Feb 2026', T); assert.equal(e.arrivalDate, '2026-02-05');
e = localExtract('Dubai 12-18 December 2027', T); assert.equal(e.arrivalDate, '2027-12-12'); assert.equal(e.departureDate, '2027-12-18');
assert.equal(localExtract('пара часов в Дубае, спа', T).adults, 0);
assert.equal(localExtract('летит пара, годовщина', T).adults, 2);
console.log('notes trip ok');
