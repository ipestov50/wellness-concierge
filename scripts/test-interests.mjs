import assert from 'node:assert/strict';
import { fixTypos, buildMap, searchQueries, keyOf, FACETS } from '../js/interests.js';
const items = (m, k) => m.facets.find((f) => f.key === k).items.map((i) => i.v);
const m = buildMap({ text: 'Loves sushi and omakase, wants a slow pace, deep tissue massage, no crowds. Любит яхты и музеи', allergies: ['Citrus'], goal: 'Reset after a hard year' });
assert.deepEqual(items(m, 'dining'), ['Japanese / Asian']);
assert.deepEqual(items(m, 'pace'), ['Unhurried']);
assert.ok(items(m, 'wellness').includes('Deep-tissue'));
assert.ok(items(m, 'culture').includes('Art & museums'));
assert.ok(items(m, 'active').includes('Sea & boats'));
assert.deepEqual(items(m, 'avoid').sort(), ['Crowds', 'No Citrus']);
assert.deepEqual(items(m, 'own'), ['Reset after a hard year']);
assert.equal(m.next.key, 'vibe');
// ручная отметка и скрытие услышанного
const k = keyOf('dining', 'Michelin'), h = keyOf('dining', 'Japanese / Asian');
const m2 = buildMap({ text: 'sushi', on: new Set([k]), off: new Set([h]) });
assert.deepEqual(items(m2, 'dining'), ['Michelin']);
assert.equal(m2.facets.find((f) => f.key === 'dining').items[0].src, 'tapped');
// пустая карта: следующий вопрос — первая область с вариантами
const e = buildMap({});
assert.equal(e.filled, 0); assert.equal(e.next.key, FACETS[0].key);
// запросы: есть город, нет имени гостя, учтено «избегать»
const q = searchQueries(m, 'Dubai');
assert.ok(q.length >= 4 && q.every((x) => /Dubai/.test(x.q)));
assert.ok(q.some((x) => /crowds/i.test(x.q)));
assert.ok(!q.some((x) => /Citrus/.test(x.q)));
// опечатки
const ty = buildMap({ text: 'likes paddel and a masage, musuem, susih, romantc dinner, recieves nothing' });
assert.ok(items(ty, 'active').includes('Tennis / padel'));
assert.ok(items(ty, 'wellness').includes('Deep-tissue'));
assert.ok(items(ty, 'culture').includes('Art & museums'));
assert.ok(items(ty, 'dining').includes('Japanese / Asian'));
assert.ok(items(ty, 'vibe').includes('Intimate & private'));
assert.equal(fixTypos('steam room'), 'steam room'); assert.equal(fixTypos('stack of notes'), 'stack of notes');
assert.deepEqual(items(buildMap({ text: 'planning a quite evening' }), 'vibe'), []);
console.log('interests ok');
