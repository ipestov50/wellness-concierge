// Быстрый путь для коротких задач (разбор заметок, третий вопрос Jarvis): Groq, а при любой неудаче — прежний Gemini.
// Ключ GROQ_API_KEY хранится только в настройках хостинга. Имена гостей сюда не попадают (тот же payload, что и у Gemini).
import { askJSON } from './_owner.js';

const URL = 'https://api.groq.com/openai/v1/chat/completions';
const model = () => process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

export async function askGroq(system, payload, schema, { temperature = 0.3, timeout = 9000 } = {}) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('no_groq');
  const r = await fetch(URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: model(), temperature, max_tokens: 700, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: `${system}\nRespond with ONE JSON object only, matching this JSON schema (omit fields that are not stated):\n${JSON.stringify(schema)}` }, { role: 'user', content: JSON.stringify(payload) }] }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw new Error(r.status === 429 ? 'rate_limited' : `groq_${r.status}`);
  const data = await r.json();
  try { return JSON.parse(data?.choices?.[0]?.message?.content || ''); } catch { throw new Error('bad_json'); }
}

// Groq первым (быстро), Gemini запасным: нет ключа, лимит, ошибка или ответ не прошёл проверку — всё равно получаем результат
export async function askFast(gfetch, auth, models, system, payload, schema, opts = {}) {
  const { valid = (o) => o && typeof o === 'object', ...rest } = opts;
  if (process.env.GROQ_API_KEY) {
    try { const out = await askGroq(system, payload, schema, rest); if (valid(out)) return out; } catch { /* fall back to Gemini */ }
  }
  return askJSON(gfetch, auth, models, system, payload, schema, rest);
}
