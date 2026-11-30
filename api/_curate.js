// ✦ Curated Suggestions: up to 5 balanced, destination-accurate ideas across the whole trip (bridge, city & culture, wellness, dining, service touch) the concierge can approve before the Gamma export.
// Owner only. The guest's name never reaches the AI. Suggestions are proposals only: they never create bookings.
import { gfetch, FLASH, LITE } from './_cache.js';
import { buildJarvisSystemPrompt } from './_jarvis_constitution.js';
import { owner, askJSON, norm } from './_owner.js';
import { parseTrip, parseAnchors, tripDates, bridgeNeeded, dossier, list, str, cleanSignals } from './_wellness.js';

const KINDS = ['bridge', 'culture', 'wellness', 'dining', 'touch'];
const FOCUS = { culture: 'City & culture: an insider museum, architectural walk, private atelier or neighbourhood gem', wellness: 'Signature wellness: a spa, thermal or treatment experience', dining: 'Culinary gem: a restaurant, tasting or market experience', touch: 'Service touch or morning bridge: an in-suite, chauffeur or arrival VIP detail' };
const SCHEMA = {
  type: 'OBJECT',
  propertyOrdering: ['_reasoning', 'suggestions'],
  properties: { _reasoning: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Written BEFORE the suggestions: one line per idea you are considering, stating whether it passes physiology and pacing, safety and preferences, and insider quality. Drop any idea that fails' }, suggestions: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
    kind: { type: 'STRING', enum: KINDS },
    title: { type: 'STRING', description: 'Short guest-facing title in English, up to 60 characters' },
    venueName: { type: 'STRING', nullable: true, description: 'Real venue name in the destination, only if you are confident it exists; null for a service touch or when unsure' },
    address: { type: 'STRING', nullable: true, description: 'Real street address with city, only if you are confident, else null' },
    why: { type: 'STRING', description: 'One Les Clefs d\'Or sentence (up to 170 characters) on why this fits THIS guest' },
    about: { type: 'STRING', description: 'READ ALOUD on the call: what this place or service actually is, in plain spoken English, 1 or 2 short sentences, max 160 characters. Concrete: what it looks like, what you do there.' },
    pitch: { type: 'STRING', description: 'READ ALOUD on the call: why I recommend it to this guest, in the first person, addressed to the guest as "you", 1 or 2 short sentences, max 200 characters, built on one real preference they stated' },
  }, required: ['kind', 'title', 'why', 'about', 'pitch'] } } },
  required: ['_reasoning', 'suggestions'],
};

export default async function handler(req, res) {
  const auth = await owner(req, res); if (!auth) return;
  const b = req.body || {};
  const t = parseTrip(b);
  if (!t.destination) return res.status(400).json({ error: 'no_destination' });
  try {
    const d = await dossier(auth, b.client_id, list(b.allergies, 20));
    const answers = (Array.isArray(b.answers) ? b.answers : []).slice(0, 40).map((x) => ({ stage: str(x?.category, 40), question: str(x?.question, 200), answer: str(x?.answer, 300) })).filter((x) => x.answer);
    const bridge = bridgeNeeded(t);
    const focus = typeof b.focusCategory === 'string' && Object.hasOwn(FOCUS, b.focusCategory) ? b.focusCategory : '';
    const slot = typeof b.slotType === 'string' && KINDS.includes(b.slotType) ? b.slotType : ''; // ↻ on a single card: exactly 1 fresh idea of that kind
    const arr = (x) => (Array.isArray(x) ? x : []);
    const exclude = list([...arr(b.exclude), ...arr(b.excludeTitles)], 24, 80);
    const SLOT = { ...FOCUS, bridge: 'Morning bridge: a pre-check-in experience from the arrival time until about 15:00', touch: 'Service touch: a proactive in-suite, chauffeur or arrival VIP detail' };
    const ctx = {
      destination: t.destination, tripDates: tripDates(t), arrivalTime: t.arrivalTime || null, departureTime: t.departureTime || null, earlyCheckInConfirmed: t.earlyCheckIn, preCheckInBridgeNeeded: bridge,
      party: t.party, occasion: t.occasion || null, hotelStatus: t.hotelStatus || null, hotelName: t.hotelName || null, benchmarkRestaurants: t.favoriteRestaurants || null, luggage: t.luggage || null, guestGoalInTheirWords: t.goalText || null, goalTags: t.goals, fixedAnchors: parseAnchors(b.fixedAnchors, { from: t.from, to: t.to }),
      stopListNeverRecommend: d.stop, guestProfile: d.profile, spontaneousCallNotes: t.notes, signalsFromNotes: b.signals && typeof b.signals === 'object' ? cleanSignals(b.signals) : null, capturedAnswers: answers, alreadySuggestedNeverRepeat: exclude,
    };
    const head = await buildJarvisSystemPrompt({ destination: t.destination, auth, guest: { goal: t.goalText, occasion: t.occasion, favoriteRestaurants: t.favoriteRestaurants, stopList: d.stop } });
    const out = await askJSON(gfetch, auth, [FLASH, LITE],
      `${head}

You are a senior Les Clefs d'Or concierge curating a 360° wellness trip (city, culture, wellness, dining and service), to be approved by the concierge before the proposal is written.
${slot ? `Return exactly 1 fresh replacement of kind "${slot}": ${SLOT[slot]}. It must be genuinely different from everything in alreadySuggestedNeverRepeat (different venue, different idea).\n` : focus ? `Return exactly 2 fresh alternatives, ALL in this one category: ${FOCUS[focus]}. Use kind "${focus}"${focus === 'touch' && bridge ? ' (or "bridge" for a pre-check-in morning experience)' : ''}. Never repeat anything in alreadySuggestedNeverRepeat.\n` : `Return up to 5 diverse, destination-authentic recommendations spanning the full trip, one per kind:
${bridge ? '- "bridge": a pre-check-in morning experience from the arrival time until about 15:00 (scenic private chauffeur orientation, a quiet private gallery, or thermal lounge & breakfast), matching the Arrival & First Hours answers.\n' : ''}- "culture": an insider museum, architectural walk, private atelier or neighbourhood gem tailored to the City & Cultural Discovery answers (if the guest chose pure rest, make it a very gentle, short neighbourhood moment).
- "wellness": a signature spa, thermal or treatment experience tailored to the Body, Spa & Recovery answers (pressure, timing, children's care).
- "dining": a culinary gem tailored to the Dining & Stop-List answers.
- "touch": a proactive, unrequested VIP service detail (in-suite welcome, chauffeur detail, sommelier note, or a child amenity when party.kids > 0).
`}Reasoning (fill "_reasoning" FIRST, then the suggestions): verify every idea against three checks and drop any that fails.
1. Physiology and pacing: no spa, massage or intense activity within 90 minutes after a meal; keep the 75-90 minute buffer after arrivalTime; leave 60-90 minutes of evening transition before fine dining.
2. Safety and preferences: strictly honour stopListNeverRecommend and any injury or sensitivity in capturedAnswers; anchor to the hotel's area (hotelName) and to the taste profile of benchmarkRestaurants.
3. Insider quality: specific, atmospheric, Les Clefs d'Or caliber venues and experiences; replace generic tourist filler with something a seasoned local concierge would book.
Rules:
${t.hotelStatus === 'need' ? '- The guest still needs a hotel: include ONE "touch" idea that is a real hotel recommendation in the destination matching the goal (put "hotel" in its title).\n' : ''}${t.hotelName ? `- The guest stays at ${t.hotelName}: judge distances and neighbourhoods from there and prefer places within a short chauffeur drive.\n` : ''}${t.occasion ? `- The occasion is ${t.occasion}: let the service touch celebrate it discreetly.\n` : ''}- Real places only, in or very near the destination, and only if you are confident they exist; otherwise leave venueName null and describe the exact type of place. Never invent venues.
- Strictly respect stopListNeverRecommend (guest and family allergies, diet, health) and everything in capturedAnswers and spontaneousCallNotes (weather, repeat visit: choose insider gems then, favourite music and dishes).
- TASTE BENCHMARK: if ctx.benchmarkRestaurants is set, or spontaneousCallNotes mention favourite venues (for example Zuma, Nobu, LPM, Cipriani, Aman), calibrate every dining recommendation to that exact culinary DNA, lighting, crowd energy and service style, found in ${t.destination}. Still never invent venues.
- Keep it spacious and on-goal: no tourist clutter, no generic hotel clichés.
- Every "why" is one concrete sentence tied to this guest's own words, party or answers.
- "about" and "pitch" are read aloud by the concierge on a live phone call, so write them the way a warm person talks: short sentences, everyday words, no marketing adjectives, no jargon, no lists, no dashes or brackets, easy to say in one breath.
  about: say plainly what it is ("It's a small family-run restaurant in Le Marais with only eight tables, known for slow-cooked French classics.").
  pitch: say why I suggest it, tied to ONE real thing the guest told us in capturedAnswers, guestGoalInTheirWords, goalTags, party or spontaneousCallNotes ("You mentioned you love quiet evenings, so I thought of this place because it never feels rushed."). Start with "You mentioned", "Since you", "Because you" or "I thought of you". Never invent a preference the guest did not state; if nothing specific was said, tie it to the trip goal.
- Natural hospitality English. Never use the guest's name.`,
      ctx, SCHEMA, { temperature: 0.7, budget: 0 });
    const guard = d.stop.map(norm).filter((w) => w.length >= 4), seen = new Set();
    const suggestions = (out.suggestions || []).filter((x) => x?.title && x?.why).map((x) => ({
      kind: slot || (KINDS.includes(x.kind) ? x.kind : focus || 'culture'), title: str(x.title, 80), venueName: str(x.venueName, 120), address: x.venueName ? str(x.address, 200) : '', why: str(x.why, 220), about: str(x.about, 200), pitch: str(x.pitch, 240),
    })).filter((x) => !/[А-Яа-яЁё]/.test(`${x.title}${x.why}${x.venueName}${x.address}${x.about}${x.pitch}`) && !guard.some((w) => norm(`${x.title} ${x.why} ${x.venueName} ${x.about} ${x.pitch}`).includes(w)) && !seen.has(norm(x.title)) && seen.add(norm(x.title)))
      .filter((x) => slot || !focus || x.kind === focus || (focus === 'touch' && x.kind === 'bridge')).filter((x) => !exclude.some((e) => norm(e) === norm(x.title))).slice(0, slot ? 1 : focus ? 2 : 5).map((x, i) => ({ ...x, id: `s${Date.now().toString(36)}${i}` }));
    return res.status(200).json({ suggestions });
  } catch (e) {
    return res.status(e.message === 'rate_limited' ? 502 : 500).json({ error: String(e.message || e), tried: e.tried });
  }
}
