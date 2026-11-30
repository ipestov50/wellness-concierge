// ✦ Analyze: Jarvis audit of the Live Trip Flow: risky timing, clashes and missed enhancements. Owner only; the guest's name never reaches the AI.
// Routed through api/ideas.js (kind "analyze") because Vercel Hobby allows at most 12 functions.
import { gfetch, FLASH, LITE } from './_cache.js';
import { owner } from './_owner.js';
import { askFast } from './_groq.js';
import { parseTrip, parseAnchors, tripDates, bridgeNeeded, dossier, list, str } from './_wellness.js';

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: { type: 'STRING', enum: ['conflicts_found', 'clear'] },
    conflicts: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      severity: { type: 'STRING', enum: ['high', 'medium'] },
      title: { type: 'STRING', description: 'Short, like "09:00 Arrival → 09:30 Spa", max 40 characters' },
      detail: { type: 'STRING', description: 'The problem and the fix with a realistic time in ONE line, at most 12 words, max 90 characters' },
    }, required: ['severity', 'title', 'detail'] } },
    enhancements: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      slot: { type: 'STRING', description: 'Where it fits, like "Day 2 · AM", max 20 characters' },
      suggestion: { type: 'STRING', description: 'One concrete, guest-specific tip in ONE line, at most 12 words, max 90 characters' },
    }, required: ['slot', 'suggestion'] } },
  },
  required: ['status', 'conflicts', 'enhancements'],
};
const SYSTEM = `You are a Senior Les Clefs d'Or Concierge Auditor. Audit the trip in ctx (timeline, anchors, approved suggestions, attached transfers, open windows, stop-list, sensitivities, notes) for risk and timing, then suggest enhancements. Reply with strict JSON only.
Conflicts (severity "high" = the plan breaks or endangers the guest; "medium" = tight or uncomfortable):
- Dates are strict: ctx.scheduleByDate groups every item by its exact date. Compare items ONLY within the same date. NEVER compare a time on one date with a time on another (an arrival on day 1 has nothing to do with an event on day 2).
- The numeric timing checks (overlaps, under 25 minutes between two bookings, first booking within 75 minutes of landing, last booking within 2.5 hours of departure) are done separately in code and appear in ctx.alreadyFlagged. Do NOT report those again.
- Human and hospitality logic is YOUR job. Flag only real clashes: a spa treatment, massage or intense workout within 90 minutes after a heavy lunch or dinner; two heavy sit-down meals back to back; a yacht, terrace, garden or other outdoor plan on a day whose ctx.weatherByDate says rain, storm or snow; a late night out before a very early flight. A gap of 2.5 to 3 hours between two items (for example 16:30 hammam, 19:30 dinner) is ideal pacing: NEVER call it tight.
- Landing and rest: a treatment or activity straight after a long flight without a bridge; strenuous activity on arrival day.
- Departure: the airport transfer must leave about 3 hours before the flight; flag anything that runs into it, a missing late check-out, or a departure time that is not confirmed. An airport transfer that leaves 2.5 to 3.5 hours before departureTime (for example a 12:00 transfer for a 15:00 flight) is OPTIMAL: NEVER flag its timing as a conflict or suggest moving it.
- Pace: too many items in one day for the guest's pace, or a drive between two venues that cannot fit the gap between them.
- Safety and stop-list: anything touching an allergy, injury or sensitivity in ctx; treatments contraindicated by the stated injuries; venues that clash with ctx.stopListNeverMention.
- Venue realities: closed days and typical opening hours (museums on Mondays, lunch-only or dinner-only venues), seasonal limits, and a transfer that does not match the party size or luggage.
Rules:
- ctx.scheduleByDate is the authoritative day-by-day list (keys YYYY-MM-DD, items sorted by HH:MM; it merges fixed anchors, approved suggestions and the timeline). Before you call a day or window empty, unplanned or "without activities", read that day's list: if any item exists at or near that time (for example a 09:00 anchor on arrival day), it is NOT empty and you must not say so. Judge gaps only from real times in that list.
- Self-contradiction guard: never emit a conflict whose fix is to move an item to the exact HH:MM it already has in ctx. If the item is already at the right time, there is no conflict.
- Use only what ctx states. Never invent bookings, venues or facts about the guest. If you are unsure whether something is a problem, leave it out.
- Each conflict: title like "09:00 Arrival → 09:30 Spa", detail with the exact fix and a realistic time (for example "Shift spa to 11:00+"). At most 3 conflicts, worst first. Every title and detail is read aloud on a live call: ONE line, at most 12 words, no filler.
- status is "conflicts_found" if there is at least one conflict, otherwise "clear" with an empty conflicts array.
- Enhancements (at most 3, always include them, even when status is "clear"): fill Open Windows and genuinely free parts of days that really have free time (check that day's scheduleByDate) with one concrete idea each, at most 12 words, suited to that day's weather, matched to the goal, occasion, favourite restaurants, interests and hotel neighbourhood. Name a real place only when you are confident it exists; otherwise describe the type of experience. Never repeat an item already in the timeline.
- Calm, precise hospitality English, no filler. Never use the guest's name.`;
// post-filter: drops the two kinds of false alarm the model still produces (an optimal airport transfer, a "fix" that keeps the same time)
const toMin = (h) => { const m = /^(\d{1,2}):(\d{2})$/.exec(h || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
export const keepConflict = (c, tl, departureTime) => {
  const txt = `${c.title} ${c.detail}`.toLowerCase(), dep = toMin(departureTime);
  const xfer = tl.flatMap((d) => d.items).find((i) => /airport transfer/i.test(i.what) && toMin(i.time) !== null);
  if (dep !== null && xfer && /airport|transfer/.test(txt) && /(depart|flight|transfer)/.test(txt)) { const lead = dep - toMin(xfer.time); if (lead >= 150 && lead <= 210) return false; }
  const fix = /(?:shift|move|reschedul|push|start|bring|set)\w*[^.]*?\b(?:to|at|until)\s+(\d{1,2}:\d{2})/.exec(txt);
  if (fix) { const t = fix[1].padStart(5, '0'); const same = tl.flatMap((d) => d.items).some((i) => i.time === t && i.what.toLowerCase().split(/\W+/).some((w) => w.length > 3 && txt.includes(w))); if (same) return false; }
  return true;
};
// deterministic same-day pre-check: never compares times across dates. Returns "high" conflicts only.
const dur = (what, time) => {
  const w = String(what).toLowerCase(), m = toMin(time) ?? 0;
  if (/\b(arriv|check-?in|check-?out|departure|bridge|transfer|pickup)\b/.test(w)) return 0;
  if (/spa|massage|hammam|treatment|facial|sauna|therapy/.test(w)) return 90;
  if (/dinner|supper|tasting|restaurant|dining|omakase|brasserie|bistro/.test(w)) return m >= 17 * 60 + 30 ? 105 : 75;
  if (/lunch|brunch|breakfast|caf[eé]/.test(w)) return 75;
  return 90;
};
export const preCheck = (tl, t) => {
  const out = [], arr = toMin(t.arrivalTime), dep = toMin(t.departureTime), hm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
  for (const d of tl) {
    const ev = d.items.filter((i) => (i.kind === 'inc' || i.kind === 'anchor') && toMin(i.time) !== null).map((i) => ({ i, a: toMin(i.time), b: toMin(i.time) + dur(i.what, i.time) })).sort((p, q) => p.a - q.a);
    for (let k = 0; k + 1 < ev.length; k++) {
      const p = ev[k], q = ev[k + 1], gap = q.a - p.b, nm = (x) => str(x.i.what.split(' · ')[0], 28);
      if (gap < 0) out.push({ severity: 'high', title: `${p.i.time} ${nm(p)} → ${q.i.time} ${nm(q)}`, detail: `Overlap of ${-gap} min. Move the second to ${hm(p.b + 25)} or later.`, at: d.date });
      else if (gap < 25) out.push({ severity: 'high', title: `${p.i.time} ${nm(p)} → ${q.i.time} ${nm(q)}`, detail: `Only ${gap} min between them. Allow at least 25 min; shift to ${hm(p.b + 25)}.`, at: d.date });
    }
    if (ev.length && d.date === t.from && arr !== null && ev[0].a - arr < 75) out.push({ severity: 'high', title: `${t.arrivalTime} Landing → ${ev[0].i.time} ${str(ev[0].i.what.split(' · ')[0], 28)}`, detail: `Under 75 min after landing. Start no earlier than ${hm(arr + 75)}.`, at: d.date });
    const last = ev[ev.length - 1];
    if (last && d.date === t.to && dep !== null && last.b > dep - 150) out.push({ severity: 'high', title: `${last.i.time} ${str(last.i.what.split(' · ')[0], 28)} → ${t.departureTime} Departure`, detail: `Ends under 2.5 h before the flight. Finish by ${hm(dep - 150)}.`, at: d.date });
  }
  return out;
};
const clean = (o, tl = [], departureTime = '', pre = []) => {
  const sev = (x) => (x === 'high' ? 'high' : 'medium');
  const conflicts = (Array.isArray(o?.conflicts) ? o.conflicts : []).slice(0, 3).map((c) => ({ severity: sev(c?.severity), title: str(c?.title, 50), detail: str(c?.detail, 110) })).filter((c) => c.title && c.detail && keepConflict(c, tl, departureTime));
  const enhancements = (Array.isArray(o?.enhancements) ? o.enhancements : []).slice(0, 3).map((e) => ({ slot: str(e?.slot, 24), suggestion: str(e?.suggestion, 110) })).filter((e) => e.slot && e.suggestion);
  const keep = [...pre.map(({ at, ...c }) => c), ...conflicts.filter((c) => !pre.some((p) => (c.title.match(/\d{2}:\d{2}/g) || []).every((x) => p.title.includes(x)) && (c.title.match(/\d{2}:\d{2}/g) || []).length))].slice(0, 3);
  return { status: keep.length ? 'conflicts_found' : 'clear', conflicts: keep, enhancements };
};
const timeline = (x) => (Array.isArray(x) ? x : []).slice(0, 30).map((d) => ({
  date: str(d?.date, 10), label: str(d?.label, 60),
  items: (Array.isArray(d?.items) ? d.items : []).slice(0, 24).map((i) => ({ time: str(i?.time, 5), what: str(i?.what, 140), kind: str(i?.kind, 12), flag: str(i?.note, 100) })).filter((i) => i.what),
  openWindows: list(d?.openWindows, 6, 60),
}));

// every dated item the guest will actually see, grouped by exact day (YYYY-MM-DD) and sorted by HH:MM, so the model never calls a busy day empty
export const scheduleByDate = (anchors, approved, tl) => {
  const out = {}, seen = new Set();
  const put = (date, time, what, source) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '') || !what) return;
    const k = `${date}|${time}|${String(what).toLowerCase()}`; if (seen.has(k)) return; seen.add(k);
    (out[date] ||= []).push({ time, what: str(what, 100), source });
  };
  for (const a of anchors) put(a.date, a.time, a.activity, 'fixedAnchor');
  for (const x of approved) put(x.date, x.time, x.venueName ? `${x.title} · ${x.venueName}` : x.title, 'approvedSuggestion');
  for (const d of tl) for (const i of d.items) put(d.date, i.time, i.what, i.kind || 'timeline');
  for (const k of Object.keys(out)) out[k].sort((p, q) => p.time.localeCompare(q.time));
  return out;
};

const weatherByDate = (x) => Object.fromEntries(Object.entries(x && typeof x === 'object' ? x : {}).filter(([d, w]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && w && typeof w === 'object').slice(0, 20).map(([d, w]) => [d, { condition: str(w.condition, 40), tempMaxC: Number.isFinite(w.tempMaxC) ? Math.round(w.tempMaxC) : null }]));

export default async function handler(req, res) {
  const auth = await owner(req, res); if (!auth) return;
  const b = req.body || {};
  const t = parseTrip(b);
  if (!t.destination || !t.from || !t.to) return res.status(400).json({ error: 'brief_incomplete' });
  try {
    const d = await dossier(auth, b.client_id, list(b.allergies, 20));
    const fixedAnchors = parseAnchors(b.fixedAnchors, { from: t.from, to: t.to }), tl = timeline(b.timeline);
    const approvedSuggestions = (Array.isArray(b.approvedSuggestions) ? b.approvedSuggestions : []).slice(0, 12).map((x) => ({ kind: str(x?.kind, 12), title: str(x?.title, 80), venueName: str(x?.venueName, 80), date: str(x?.date, 10), time: str(x?.time, 5) }));
    const ctx = {
      destination: t.destination, hotelName: t.hotelName || null, tripDates: tripDates(t), nights: t.durationDays ? t.durationDays - 1 : null,
      arrivalTime: t.arrivalTime || null, departureTime: t.departureTime || null, earlyCheckInConfirmed: t.earlyCheckIn, preCheckInBridgeNeeded: bridgeNeeded(t),
      occasion: t.occasion || null, party: t.party, luggage: t.luggage || null, goal: t.goalText || null, goalTags: t.goals,
      stopListNeverMention: d.stop, injuriesOrSensitivities: str(b.injuriesOrSensitivities, 300) || null, favoriteRestaurants: t.favoriteRestaurants || null,
      fixedAnchors, approvedSuggestions,
      attachedTransfers: list(b.attachedTransfers, 10, 160), openWindows: list(b.openWindows, 6, 60), interests: (b.interests && typeof b.interests === 'object') ? { heard: b.interests.heard || {}, gaps: list(b.interests.gaps, 8, 20) } : null,
      spontaneousNotes: t.notes, travellingWithPet: ['dog', 'cat', 'pet'].includes(b.pet) ? b.pet : null,
      scheduleByDate: scheduleByDate(fixedAnchors, approvedSuggestions, tl),
      weatherByDate: weatherByDate(b.weatherByDate),
      timeline: tl,
    };
    const pre = preCheck(tl, t);
    ctx.alreadyFlagged = pre.map((p) => `${p.title}: ${p.detail}`);
    const out = await askFast(gfetch, auth, [FLASH, LITE], SYSTEM, ctx, SCHEMA, { temperature: 0.3, budget: 0, valid: (o) => o && Array.isArray(o.conflicts) && Array.isArray(o.enhancements) });
    return res.status(200).json(clean(out, tl, t.departureTime, pre));
  } catch (e) {
    return res.status(e.message === 'rate_limited' ? 502 : 500).json({ error: String(e.message || e), tried: e.tried });
  }
}
