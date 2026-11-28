import assert from 'node:assert/strict';
const real = globalThis.fetch; let calls = []; 
process.env.GEMINI_API_KEY = 'g';
const mod = await import('../api/_groq.js');
const gem = { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"text":"gemini answer here ok","chips":["a","b","c"]}' }] } }] }) };
const gfetch = async () => { calls.push('gemini'); return gem; };
const run = (fn) => mod.askFast(gfetch, null, ['m'], 'sys', { a: 1 }, { type: 'OBJECT' }, { valid: (o) => o && typeof o.text === 'string' });
// no key -> gemini
delete process.env.GROQ_API_KEY; calls = []; let o = await run(); assert.equal(o.text, 'gemini answer here ok'); assert.deepEqual(calls, ['gemini']);
// groq ok -> no gemini
process.env.GROQ_API_KEY = 'k'; globalThis.fetch = async (u, init) => { calls.push('groq'); assert.match(u, /groq\.com/); assert.equal(JSON.parse(init.body).response_format.type, 'json_object'); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"text":"from groq","chips":["x","y"]}' } }] }) }; };
calls = []; o = await run(); assert.equal(o.text, 'from groq'); assert.deepEqual(calls, ['groq']);
// groq 429 -> gemini
globalThis.fetch = async () => { calls.push('groq'); return { ok: false, status: 429 }; };
calls = []; o = await run(); assert.equal(o.text, 'gemini answer here ok'); assert.deepEqual(calls, ['groq', 'gemini']);
// groq invalid output -> gemini
globalThis.fetch = async () => { calls.push('groq'); return { ok: true, json: async () => ({ choices: [{ message: { content: '{"nope":1}' } }] }) }; };
calls = []; o = await run(); assert.equal(o.text, 'gemini answer here ok'); assert.deepEqual(calls, ['groq', 'gemini']);
// groq network error -> gemini
globalThis.fetch = async () => { throw new Error('down'); };
calls = []; o = await run(); assert.equal(o.text, 'gemini answer here ok');
globalThis.fetch = real; console.log('groq fallback ok');
