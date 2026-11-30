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
- Landing → first commitment: allow 75–90 minutes after landing for immigration, luggage, chauffeur meet & greet and the transfer to the hotel (more for long-haul or a large party). Flag anything earlier.
- Check-in and rest: a treatment or activity before check-in or straight after a long flight without a bridge; spa right after a heavy meal; strenuous activity on arrival day.
- Departure: the airport transfer must leave about 3 hours before the flight; flag anything that runs into it, a missing late check-out, or a departure time that is not confirmed. An airport transfer that leaves 2.5 to 3.5 hours before departureTime (for example a 12:00 transfer for a 15:00 flight) is OPTIMAL: NEVER flag its timing as a conflict or suggest moving it.
- Overlaps and travel time: two items at the same time; no buffer for the real drive between venues; dinner and spa or activities packed back to back; too many items per day for the guest's pace.
- Safety and stop-list: anything touching an allergy, injury or sensitivity in ctx; treatments contraindicated by the stated injuries; venues that clash with ctx.stopListNeverMention.
- Venue realities: closed days and typical opening hours (museums on Mondays, lunch-only or dinner-only venues), seasonal limits, and a transfer that does not match the party size or luggage.
Rules:
- ctx.scheduleByDate is the authoritative day-by-day list (keys YYYY-MM-DD, items sorted by HH:MM; it merges fixed anchors, approved suggestions and the timeline). Before you call a day or window empty, unplanned or "without activities", read that day's list: if any item exists at or near that time (for example a 09:00 anchor on arrival day), it is NOT empty and you must not say so. Judge gaps only from real times in that list.
- Self-contradiction guard: never emit a conflict whose fix is to move an item to the exact HH:MM it already has in ctx. If the item is already at the right time, there is no conflict.
- Use only what ctx states. Never invent bookings, venues or facts about the guest. If you are unsure whether something is a problem, leave it out.
- Each conflict: title like "09:00 Arrival → 09:30 Spa", detail with the exact fix and a realistic time (for example "Shift spa to 11:00+"). At most 3 conflicts, worst first. Every title and detail is read aloud on a live call: ONE line, at most 12 words, no filler.
- status is "conflicts_found" if there is at least one conflict, otherwise "clear" with an empty conflicts array.
- Enhancements (at most 3, always include them, even when status is "clear"): fill Open Windows and empty parts of the day with one concrete idea each, matched to the goal, occasion, favourite restaurants, interests and hotel neighbourhood. Name a real place only when you are confident it exists; otherwise describe the type of experience. Never repeat an item already in the timeline.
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
const clean = (o, tl = [], departureTime = '') => {
  const sev = (x) => (x === 'high' ? 'high' : 'medium');
  const conflicts = (Array.isArray(o?.conflicts) ? o.conflicts : []).slice(0, 3).map((c) => ({ severity: sev(c?.severity), title: str(c?.title, 50), detail: str(c?.detail, 110) })).filter((c) => c.title && c.detail && keepConflict(c, tl, departureTime));
  const enhancements = (Array.isArray(o?.enhancements) ? o.enhancements : []).slice(0, 3).map((e) => ({ slot: str(e?.slot, 24), suggestion: str(e?.suggestion, 110) })).filter((e) => e.slot && e.suggestion);
  return { status: conflicts.length ? 'conflicts_found' : 'clear', conflicts, enhancements };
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
      timeline: tl,
    };
    const out = await askFast(gfetch, auth, [FLASH, LITE], SYSTEM, ctx, SCHEMA, { temperature: 0.3, budget: 0, valid: (o) => o && Array.isArray(o.conflicts) && Array.isArray(o.enhancements) });
    return res.status(200).json(clean(out, tl, t.departureTime));
  } catch (e) {
    return res.status(e.message === 'rate_limited' ? 502 : 500).json({ error: String(e.message || e), tried: e.tried });
  }
}
