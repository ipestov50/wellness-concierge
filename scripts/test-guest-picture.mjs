import assert from 'node:assert/strict';
import { buildPicture, stillToAsk, SHORT } from '../js/guest-picture.js';

const stages = [
  { key: 'bridge', label: 'Arrival', qs: [{ id: 'bridge-c1', tier: 1, done: true, answer: 'Mercedes V-Class' }, { id: 'bridge-c2', tier: 2, done: false }] },
  { key: 'culture', label: 'Culture', qs: [{ id: 'culture-c1', tier: 1, done: false }, { id: 'culture-c2', tier: 2, done: false }] },
  { key: 'dining', label: 'Dining', qs: [{ id: 'dining-c1', tier: 1, done: false }, { id: 'dining-c2', tier: 2, done: false }, { id: 'dining-q3', tier: 3, done: false }] },
];
const drafts = new Map([
  ['culture-c2', { chips: ['Private art & museums'], quote: 'loves modern art', src: 'local' }],
  ['dining-c2', { chips: [], note: 'Birthday cake, no sugar', quote: 'торт без сахара', src: 'ai' }],
]);

const rows = buildPicture(stages, drafts);
assert.deepEqual(rows.map((r) => r.key), ['bridge', 'culture', 'dining']);
// ответ — в done, не в пробелах
assert.deepEqual(rows[0].done, [{ id: 'bridge-c1', answer: 'Mercedes V-Class' }]);
assert.deepEqual(rows[0].gaps, [{ id: 'bridge-c2', label: SHORT['bridge-c2'] }]);
// вопрос с черновиком — не пробел
assert.deepEqual(rows[1].drafts.map((d) => d.id), ['culture-c2']);
assert.deepEqual(rows[1].gaps.map((g) => g.id), ['culture-c1']);
// черновик-заметка без вариантов сохраняет note; Deep-Dive без ответа не пробел
assert.equal(rows[2].drafts[0].note, 'Birthday cake, no sugar');
assert.deepEqual(rows[2].gaps.map((g) => g.id), ['dining-c1']);

// что ещё спросить — по порядку этапов, с ограничением
assert.deepEqual(stillToAsk(rows).map((x) => x.id), ['bridge-c2', 'culture-c1', 'dining-c1']);
assert.equal(stillToAsk(rows, 2).length, 2);

// бизнес-поездка меняет ярлык первого вопроса культуры
assert.equal(buildPicture(stages, new Map(), { biz: true })[1].gaps[0].label, 'open windows');
assert.equal(buildPicture(stages, new Map())[1].gaps[0].label, 'pace');
// неизвестный id получает запасной ярлык
assert.equal(buildPicture([{ key: 'x', label: 'X', qs: [{ id: 'x-c9', tier: 1, done: false }] }], new Map())[0].gaps[0].label, 'question');
console.log('guest picture ok');
