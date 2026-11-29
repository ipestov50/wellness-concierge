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
      title: { type: 'STRING', description: 'Short, like "09:00 Arrival → 09:30 Spa", max 70 characters' },
      detail: { type: 'STRING', description: 'What is wrong and the concrete fix with a realistic time, max 220 characters' },
    }, required: ['severity', 'title', 'detail'] } },
    enhancements: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      slot: { type: 'STRING', description: 'Where it fits, like "Day 2 · Midday Window", max 50 characters' },
      suggestion: { type: 'STRING', description: 'One concrete, guest-specific idea, max 200 characters' },
    }, required: ['slot', 'suggestion'] } },
  },
  required: ['status', 'conflicts', 'enhancements'],
};
const SYSTEM = `You are a Senior Les Clefs d'Or Concierge Auditor. Audit the trip in ctx (timeline, anchors, approved suggestions, attached transfers, open windows, stop-list, sensitivities, notes) for risk and timing, then suggest enhancements. Reply with strict JSON only.
Conflicts (severity "high" = the plan breaks or endangers the guest; "medium" = tight or uncomfortable):
- Landing → first commitment: allow 75–90 minutes after landing for immigration, luggage, chauffeur meet & greet and the transfer to the hotel (more for long-haul or a large party). Flag anything earlier.
- Check-in and rest: a treatment or activity before check-in or straight after a long flight without a bridge; spa right after a heavy meal; strenuous activity on arrival day.
- Departure: the airport transfer must leave about 3 hours before the flight; flag anything that runs into it, a missing late check-out, or a departure time that is not confirmed.
- Overlaps and travel time: two items at the same time; no buffer for the real drive between venues; dinner and spa or activities packed back to back; too many items per day for the guest's pace.
- Safety and stop-list: anything touching an allergy, injury or sensitivity in ctx; treatments contraindicated by the stated injuries; venues that clash with ctx.stopListNeverMention.
- Venue realities: closed days and typical opening hours (museums on Mondays, lunch-only or dinner-only venues), seasonal limits, and a transfer that does not match the party size or luggage.
Rules:
- Use only what ctx states. Never invent bookings, venues or facts about the guest. If you are unsure whether something is a problem, leave it out.
- Each conflict: title like "09:00 Arrival → 09:30 Spa", detail with the exact fix and a realistic time (for example "Shift spa to 11:00+"). At most 6 conflicts, worst first.
- status is "conflicts_found" if there is at least one conflict, otherwise "clear" with an empty conflicts array.
- Enhancements (at most 4, always include them, even when status is "clear"): fill Open Windows and empty parts of the day with one concrete idea each, matched to the goal, occasion, favourite restaurants, interests and hotel neighbourhood. Name a real place only when you are confident it exists; otherwise describe the type of experience. Never repeat an item already in the timeline.
- Calm, precise hospitality English, no filler. Never use the guest's name.`;
const clean = (o) => {
  const sev = (x) => (x === 'high' ? 'high' : 'medium');
  const conflicts = (Array.isArray(o?.conflicts) ? o.conflicts : []).slice(0, 6).map((c) => ({ severity: sev(c?.severity), title: str(c?.title, 90), detail: str(c?.detail, 260) })).filter((c) => c.title && c.detail);
  const enhancements = (Array.isArray(o?.enhancements) ? o.enhancements : []).slice(0, 4).map((e) => ({ slot: str(e?.slot, 60), suggestion: str(e?.suggestion, 240) })).filter((e) => e.slot && e.suggestion);
  return { status: conflicts.length ? 'conflicts_found' : 'clear', conflicts, enhancements };
};
const timeline = (x) => (Array.isArray(x) ? x : []).slice(0, 30).map((d) => ({
  date: str(d?.date, 10), label: str(d?.label, 60),
  items: (Array.isArray(d?.items) ? d.items : []).slice(0, 24).map((i) => ({ time: str(i?.time, 5), what: str(i?.what, 140), kind: str(i?.kind, 12), flag: str(i?.note, 100) })).filter((i) => i.what),
  openWindows: list(d?.openWindows, 6, 60),
}));

export default async function handler(req, res) {
  const auth = await owner(req, res); if (!auth) return;
  const b = req.body || {};
  const t = parseTrip(b);
  if (!t.destination || !t.from || !t.to) return res.status(400).json({ error: 'brief_incomplete' });
  try {
    const d = await dossier(auth, b.client_id, list(b.allergies, 20));
    const ctx = {
      destination: t.destination, hotelName: t.hotelName || null, tripDates: tripDates(t), nights: t.durationDays ? t.durationDays - 1 : null,
      arrivalTime: t.arrivalTime || null, departureTime: t.departureTime || null, earlyCheckInConfirmed: t.earlyCheckIn, preCheckInBridgeNeeded: bridgeNeeded(t),
      occasion: t.occasion || null, party: t.party, luggage: t.luggage || null, goal: t.goalText || null, goalTags: t.goals,
      stopListNeverMention: d.stop, injuriesOrSensitivities: str(b.injuriesOrSensitivities, 300) || null, favoriteRestaurants: t.favoriteRestaurants || null,
      fixedAnchors: parseAnchors(b.fixedAnchors, { from: t.from, to: t.to }),
      approvedSuggestions: (Array.isArray(b.approvedSuggestions) ? b.approvedSuggestions : []).slice(0, 12).map((x) => ({ kind: str(x?.kind, 12), title: str(x?.title, 80), venueName: str(x?.venueName, 80), date: str(x?.date, 10), time: str(x?.time, 5) })),
      attachedTransfers: list(b.attachedTransfers, 10, 160), openWindows: list(b.openWindows, 6, 60), interests: (b.interests && typeof b.interests === 'object') ? { heard: b.interests.heard || {}, gaps: list(b.interests.gaps, 8, 20) } : null,
      spontaneousNotes: t.notes, travellingWithPet: ['dog', 'cat', 'pet'].includes(b.pet) ? b.pet : null,
      timeline: timeline(b.timeline),
    };
    const out = await askFast(gfetch, auth, [FLASH, LITE], SYSTEM, ctx, SCHEMA, { temperature: 0.3, budget: 0, valid: (o) => o && Array.isArray(o.conflicts) && Array.isArray(o.enhancements) });
    return res.status(200).json(clean(out));
  } catch (e) {
    return res.status(e.message === 'rate_limited' ? 502 : 500).json({ error: String(e.message || e), tried: e.tried });
  }
}
