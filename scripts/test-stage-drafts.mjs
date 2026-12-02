import assert from 'node:assert/strict';
import { localDrafts, mergeDrafts, applyDraft } from '../js/stage-drafts.js';

const DINING = { id: 'dining-c1', chips: ['High-energy luxury (Zuma / Nobu vibe)', 'Michelin / fine dining', 'Intimate hidden gem', 'Refined local classics', 'Light & wellness-forward'] };
const CUISINE = { id: 'dining-c2', chips: ['Contemporary Japanese / Asian', 'Mediterranean / fresh seafood', 'Modern European / French', 'Prime grill / steakhouse', 'Plant-forward / clean wellness'] };
const CULTURE = { id: 'culture-c2', chips: ['Private art & museums', 'Architecture & hidden quarters', 'Boutique shopping / ateliers', 'Pure rest — skip sightseeing'] };

// русская заметка → черновик с русской цитатой
let d = localDrafts([DINING, CUISINE], 'Прилетает утром. Любит тихие места и японскую кухню.', new Set());
assert.deepEqual(d.get('dining-c1').chips, ['Intimate hidden gem']);
assert.equal(d.get('dining-c1').quote, 'Любит тихие места и японскую кухню');
assert.deepEqual(d.get('dining-c2').chips, ['Contemporary Japanese / Asian']);
assert.equal(d.get('dining-c1').src, 'local');

// английская заметка
d = localDrafts([CULTURE], 'She wants to see modern art. Lands at 9.', new Set());
assert.deepEqual(d.get('culture-c2').chips, ['Private art & museums']);
assert.equal(d.get('culture-c2').quote, 'She wants to see modern art');

// отклонённый вариант не возвращается; отвеченный вопрос и выбранный вариант не предлагаются
d = localDrafts([DINING, CUISINE], 'loves quiet places, sushi', new Set(['dining-c1|Intimate hidden gem']));
assert.equal(d.has('dining-c1'), false);
d = localDrafts([{ ...CUISINE, done: true }], 'loves sushi', new Set()); assert.equal(d.size, 0);
d = localDrafts([{ ...CUISINE, sel: ['Contemporary Japanese / Asian'] }], 'loves sushi', new Set()); assert.equal(d.size, 0);
assert.equal(localDrafts([DINING], '', new Set()).size, 0);

// ИИ: только свои варианты вопроса, неизвестный id отброшен, локальный черновик первым
const local = localDrafts([DINING, CUISINE], 'loves quiet places', new Set());
const m = mergeDrafts(local, [{ id: 'dining-c1', chips: ['Michelin / fine dining', 'Made-up chip'], quote: 'x' }, { id: 'nope', chips: ['Intimate hidden gem'], quote: 'y' }, { id: 'dining-c2', chips: ['Mediterranean / fresh seafood'], quote: 'обожает морепродукты' }], [DINING, CUISINE], new Set(['dining-c2|Prime grill / steakhouse']));
assert.deepEqual(m.get('dining-c1').chips, ['Intimate hidden gem', 'Michelin / fine dining']);
assert.equal(m.get('dining-c1').src, 'local');
assert.deepEqual(m.get('dining-c2'), { chips: ['Mediterranean / fresh seafood'], quote: 'обожает морепродукты', src: 'ai' });
assert.equal(m.has('nope'), false);
assert.equal(mergeDrafts(new Map(), [{ id: 'dining-c2', chips: ['Mediterranean / fresh seafood'], quote: 'q' }], [CUISINE], new Set(['dining-c2|Mediterranean / fresh seafood'])).size, 0);

// эксклюзивный вариант побеждает
const EX = /^pure rest/i;
assert.deepEqual(applyDraft(['Private art & museums'], ['Pure rest — skip sightseeing', 'Boutique shopping / ateliers'], EX), ['Pure rest — skip sightseeing']);
assert.deepEqual(applyDraft(['Private art & museums'], ['Boutique shopping / ateliers', 'Private art & museums'], EX), ['Private art & museums', 'Boutique shopping / ateliers']);
// настроение («private», «couple») не тянет культурные варианты; цитата собирает все фразы
d = localDrafts([CULTURE], 'Couple, anniversary. Shopping on Bond Street. Loves modern art', new Set());
assert.deepEqual(d.get('culture-c2').chips, ['Private art & museums', 'Boutique shopping / ateliers']);
assert.equal(d.get('culture-c2').quote, 'Loves modern art · Shopping on Bond Street');
// свободная фраза от Gemini: заметка без вариантов, отклоняется как `${id}|note:${note}`
const NOTE = { id: 'dining-c2', chips: ['Contemporary Japanese / Asian'] };
let n = mergeDrafts(new Map(), [{ id: 'dining-c2', chips: [], note: 'Birthday cake, no sugar', quote: 'торт без сахара' }], [NOTE], new Set());
assert.deepEqual(n.get('dining-c2'), { chips: [], note: 'Birthday cake, no sugar', quote: 'торт без сахара', src: 'ai' });
n = mergeDrafts(localDrafts([NOTE], 'loves sushi', new Set()), [{ id: 'dining-c2', chips: [], note: 'Birthday cake, no sugar', quote: 'q' }], [NOTE], new Set());
assert.equal(n.get('dining-c2').note, 'Birthday cake, no sugar'); assert.equal(n.get('dining-c2').src, 'local');
assert.equal(mergeDrafts(new Map(), [{ id: 'dining-c2', chips: [], note: 'Birthday cake, no sugar' }], [NOTE], new Set(['dining-c2|note:Birthday cake, no sugar'])).size, 0);
assert.equal(mergeDrafts(new Map(), [{ id: 'dining-c2', chips: [], note: 'Cake' }], [{ ...NOTE, done: true }], new Set()).size, 0);
console.log('stage drafts ok');
