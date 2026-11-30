// Notion → Supabase sync for the "Concierge Playbook" database. Routed through api/ideas.js (kind "sync-notion"), because Vercel Hobby allows at most 12 functions.
// Called by the daily Vercel cron (Authorization: Bearer CRON_SECRET) or by the signed-in owner. Rows are upserted by notion_page_id;
// pages removed or archived in Notion are switched off (is_active = false) instead of deleted.
import { timingSafeEqual } from 'node:crypto';
import { owner } from './_owner.js';

const NOTION_VERSION = '2022-06-28', DEFAULT_DB = '428e8213bd2f81ffb085cc73fb3f0f94';
const CATEGORIES = new Set(['local_insight', 'partner', 'logistics', 'etiquette']);
const text = (p) => (Array.isArray(p) ? p.map((x) => x?.plain_text || '').join('').trim() : '');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export const rowOf = (page) => {
  const p = page?.properties || {}, category = p.Category?.select?.name;
  const title = text(p.Title?.title).slice(0, 160), content = text(p.Content?.rich_text).slice(0, 1200);
  if (!page?.id || page.archived || page.in_trash || !CATEGORIES.has(category) || !title || !content) return null;
  return { notion_page_id: page.id, city: text(p.City?.rich_text).slice(0, 60) || null, category, title, content, tags: (p.Tags?.multi_select || []).map((t) => String(t.name).slice(0, 40)).slice(0, 12), is_active: p.Active?.checkbox === true };
};

async function notionPages(token, db) {
  const out = [];
  let cursor;
  for (let i = 0; i < 5; i++) { // up to 500 playbook pages
    const r = await fetch(`https://api.notion.com/v1/databases/${db}/query`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' }, body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`notion_${r.status}`);
    const j = await r.json();
    out.push(...(j.results || []));
    if (!j.has_more) break;
    cursor = j.next_cursor;
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const bearer = String(req.headers?.authorization || ''), secret = process.env.CRON_SECRET;
  if (!(secret && same(bearer, `Bearer ${secret}`))) { const who = await owner(req, res); if (!who) return; } // owner() has already answered 401/403
  const NOTION_TOKEN = process.env.NOTION_TOKEN || process.env.NOTION_API_KEY, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: key } = process.env, db = (process.env.NOTION_DATABASE_ID || DEFAULT_DB).replace(/-/g, '');
  if (!NOTION_TOKEN || !SUPABASE_URL || !key) return res.status(500).json({ error: 'not_configured', need: [!NOTION_TOKEN && 'NOTION_API_KEY', !SUPABASE_URL && 'SUPABASE_URL', !key && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean) });
  try {
    const pages = await notionPages(NOTION_TOKEN, db), rows = pages.map(rowOf).filter(Boolean);
    const h = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    let synced = 0, deactivated = 0;
    if (rows.length) {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/concierge_knowledge?on_conflict=notion_page_id`, { method: 'POST', headers: { ...h, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows), signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`db_${r.status}`);
      synced = rows.length;
      // pages that disappeared from Notion (deleted or archived) are switched off; never when Notion returned nothing
      const ids = pages.map((p) => p.id).filter((id) => /^[0-9a-f-]{36}$/.test(id));
      const d = await fetch(`${SUPABASE_URL}/rest/v1/concierge_knowledge?notion_page_id=not.is.null&is_active=eq.true&notion_page_id=not.in.(${ids.join(',')})`, { method: 'PATCH', headers: { ...h, Prefer: 'return=representation' }, body: JSON.stringify({ is_active: false }), signal: AbortSignal.timeout(15000) });
      if (d.ok) deactivated = (await d.json()).length;
    }
    return res.status(200).json({ ok: true, notionPages: pages.length, synced, deactivated });
  } catch (e) { return res.status(502).json({ error: String(e.message || 'sync_failed') }); }
}
