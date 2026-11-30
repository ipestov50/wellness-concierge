// Concierge knowledge base for Jarvis: global standards plus city insights and partner notes from public.concierge_knowledge.
// Cached in memory for 5 minutes, so live-call actions cost no extra database latency. Never throws: a missing env var or an
// unmigrated table simply returns '' and Jarvis works as before.
const TTL = 5 * 60 * 1000, LIMIT = 15;
const cache = new Map(); // city token -> { at, text }

// "Dubai, UAE" -> "dubai"; strips characters that could break the PostgREST filter
const cityToken = (destination) => String(destination || '').split(',')[0].replace(/[^\p{L}\p{N} '-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60);

const format = (rows) => {
  if (!rows.length) return '';
  const line = (r) => `- [${r.category}${r.city ? ` · ${r.city}` : ' · global'}] ${String(r.title).slice(0, 90)}: ${String(r.content).slice(0, 420)}`;
  return `## LOCAL INSIDER & PARTNER KNOWLEDGE\nUse these as standing facts. They never override the guest's stop-list or what ctx says.\n${rows.map(line).join('\n')}`;
};

// auth: optional "Bearer <user jwt>" of the signed-in owner; without a service-role key the table is readable only with it (RLS)
export async function fetchConciergeKnowledge(destination = '', auth = '') {
  try {
    const base = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
    if (!base || !key) return '';
    const token = cityToken(destination), hit = cache.get(token);
    if (hit && Date.now() - hit.at < TTL) return hit.text;
    const bearer = process.env.SUPABASE_SERVICE_ROLE_KEY ? `Bearer ${key}` : (auth || `Bearer ${key}`);
    const filter = token ? `or=(city.is.null,city.ilike.*${encodeURIComponent(token)}*)` : 'city=is.null';
    const r = await fetch(`${base}/rest/v1/concierge_knowledge?is_active=eq.true&${filter}&select=city,category,title,content&order=city.asc.nullslast,created_at.asc&limit=${LIMIT}`, { headers: { apikey: key, Authorization: bearer }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) return ''; // table not migrated yet, or no access: do not cache, try again next time
    const rows = await r.json();
    const text = Array.isArray(rows) ? format(rows) : '';
    cache.set(token, { at: Date.now(), text });
    return text;
  } catch { return ''; }
}
