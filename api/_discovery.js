// Stage deep-dive for a LIVE English call. Questions 1 and 2 of every stage are fixed in the browser (instant, never replaced);
// this endpoint writes ONLY the third, personalised "Jarvis Deep-Dive" question for one stage, once BOTH Q1 and Q2 were answered,
// carrying every earlier stage forward (Stage N → N+1). Flight times are optional.
// It also reads the free-form call notes for signals (weather, repeat visit, music, dishes). Owner only; the guest's name never reaches the AI.
import { gfetch, FLASH, LITE } from './_cache.js';
import { buildJarvisSystemPrompt } from './_jarvis_constitution.js';
import { owner, askJSON } from './_owner.js';
import { askFast } from './_groq.js';
import { LUGGAGE, OCCASIONS, cleanExtract } from '../js/notes-extract.js';
import { parseTrip, parseAnchors, tripDates, bridgeNeeded, dossier, list, str, cleanSignals } from './_wellness.js';

export const STAGES = [
  { key: 'bridge', label: 'Arrival & First Hours', plan: 'Probe the special occasion and the in-suite welcome amenities (still or sparkling water, herbal infusions, Champagne, flowers, a child welcome treat when party.kids > 0), building on the transfer and first-hours answers.' },
  { key: 'culture', label: 'City & Cultural Discovery', plan: 'Tailor to the destination plus the pace (Q1) and the draw (Q2) answers and any Stage 1 occasion: for example private after-hours gallery access versus a neighbourhood design walk. An indoor pivot if rain or cold is noted.' },
  { key: 'wellness', label: 'Body, Spa & Recovery', plan: 'Sensory and safety nuance: aroma or scent sensitivities, pressure preference, a private couple\'s suite, or an injury and contraindication check. Respect the Stage 1 thermal-lounge choice and the Stage 2 walking intensity.' },
  { key: 'dining', label: 'Dining & Stop-List', plan: 'Dining personalisation only (no spa, massage or music): seating and atmosphere such as chef\'s counter, terrace, lively main room or discreet corner, wine versus zero-proof pairing, pacing and timing, calibrated to the guest\'s format, cuisine and benchmark restaurants. Respect the stop-list.' },
  { key: 'transfers', label: 'Departure & Seamless Exit', plan: 'The final departure-day touch: in-suite breakfast, gourmet gifts or souvenirs to pack, or luggage assistance. If departureTime is empty, do not assume a flight time.' },
];
const KEYS = STAGES.map((s) => s.key);
const SIGNALS = { type: 'OBJECT', properties: { weather: { type: 'STRING', description: 'One of rain, cold, heat, snow, or an empty string' }, repeatVisit: { type: 'BOOLEAN' }, music: { type: 'ARRAY', items: { type: 'STRING' } }, dishes: { type: 'ARRAY', items: { type: 'STRING' } }, drinks: { type: 'ARRAY', items: { type: 'STRING' } } } };
const Q_SCHEMA = {
  type: 'OBJECT',
  propertyOrdering: ['_reasoning', 'text', 'chips', 'contextTag', 'signals'],
  properties: {
    _reasoning: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Written BEFORE the question: what is already captured (goal, occasion, stop-list, favourite restaurants, arrival time, hotel, earlier answers), what is still unknown, and why the chosen question is the highest-leverage one' },
    text: { type: 'STRING', description: 'ONE natural spoken English question, 8 to 12 words, razor-sharp, warm, zero fluff' },
    chips: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Exactly 3 short tailored quick answers in English, up to 24 characters each' },
    contextTag: { type: 'STRING', description: 'Uppercase badge starting with "RE: " saying what shaped the question, max 34 characters' },
    signals: SIGNALS,
  },
  required: ['_reasoning', 'text', 'chips', 'contextTag'],
};
const EXTRACT = { type: 'OBJECT', description: 'Facts the notes literally state, in English. Omit every field that is not stated', properties: {
  destination: { type: 'STRING', description: 'The city or place the guest travels TO, in English (e.g. Dubai, Lake Como). Not where the guest lives. Empty if none' },
  arrivalDate: { type: 'STRING', description: 'First day of the trip, YYYY-MM-DD; use today for the year (a past day this year means next year). Empty if none' },
  departureDate: { type: 'STRING', description: 'Last day of the trip, YYYY-MM-DD, not before arrivalDate. Empty if none' },
  adults: { type: 'INTEGER', description: 'Number of adults travelling, only if stated (a couple = 2). 0 if not stated' },
  kids: { type: 'INTEGER', description: 'Number of children travelling, only if stated. 0 if not stated' },
  luggage: { type: 'STRING', enum: LUGGAGE, description: 'Only when the notes state it. Omit otherwise' },
  hotelName: { type: 'STRING', description: 'Hotel the guest stays at, in English, empty if none' },
  occasion: { type: 'STRING', enum: OCCASIONS, description: 'Only when the notes state it. Omit otherwise' },
  arrivalTime: { type: 'STRING', description: 'HH:MM 24h or empty' }, departureTime: { type: 'STRING', description: 'HH:MM 24h or empty' },
  allergies: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Allergies or intolerances, English names (Citrus, Tree nuts, Gluten, Dairy / lactose, Shellfish...)' },
  vehiclePreference: { type: 'STRING', description: 'Preferred car brand or model, empty if none' },
  benchmarkRestaurants: { type: 'STRING', description: 'Favourite restaurants the guest names, comma separated' } } };
const SIG_SCHEMA = { type: 'OBJECT', properties: { signals: SIGNALS, extract: EXTRACT }, required: ['signals'] };
// notes → draft answers for the open Stage questions (the client sends the questions; only their own chips are kept)
const DRAFTS = { type: 'ARRAY', description: 'Only questions the notes literally answer. Omit the rest', items: { type: 'OBJECT', properties: {
  id: { type: 'STRING', description: 'Question id exactly as given' }, chips: { type: 'ARRAY', items: { type: 'STRING' }, description: '1-3 chips copied exactly from that question' },
  quote: { type: 'STRING', description: 'The short phrase from the notes that says it, original language, max 12 words' } }, required: ['id', 'chips'] } };
const SIG_DRAFTS = { type: 'OBJECT', properties: { signals: SIGNALS, extract: EXTRACT, stageDrafts: DRAFTS }, required: ['signals'] };
const cleanQs = (v) => (Array.isArray(v) ? v : []).slice(0, 15).map((q) => ({ id: str(q?.id, 40), text: str(q?.text, 160), chips: list(q?.chips, 8, 80) })).filter((q) => /^[a-z]+-(?:c\d|q3|pet)$/.test(q.id) && q.chips.length);
const cleanDrafts = (v, qs) => (Array.isArray(v) ? v : []).map((d) => { const q = qs.find((x) => x.id === d?.id); return q && { id: q.id, chips: (Array.isArray(d.chips) ? d.chips : []).filter((c) => q.chips.includes(c)).slice(0, 3), quote: str(d.quote, 90) }; }).filter((d) => d && d.chips.length).slice(0, 15);
const SIG_ONLY = { type: 'OBJECT', properties: { signals: SIGNALS }, required: ['signals'] }; // fallback if the richer schema is ever refused
const FACETS = ['pace', 'dining', 'wellness', 'culture', 'vibe', 'active', 'avoid', 'pet'];
// карта интересов с клиента: что уже известно и каких областей не хватает (только разрешённые ключи и короткие строки)
const cleanInterests = (x) => {
  const h = x && typeof x.heard === 'object' && x.heard ? x.heard : {};
  return { heard: Object.fromEntries(FACETS.filter((k) => Array.isArray(h[k]) && h[k].length).map((k) => [k, h[k].slice(0, 6).map((v) => str(v, 40)).filter(Boolean)])), gaps: (Array.isArray(x?.gaps) ? x.gaps : []).filter((k) => FACETS.includes(k)).slice(0, 8) };
};
const words = (s) => String(s).trim().split(/\s+/).length;
const briefReady = (t) => !!(t.destination && t.from && t.to && (t.goalText || t.goals.length)); // destination + dates + goal; arrival/departure times may follow later

export default async function handler(req, res) {
  const auth = await owner(req, res); if (!auth) return;
  const b = req.body || {};
  const t = parseTrip(b);
  try {
    // only the notes: cheap signal extraction, no gate needed
    if (b.signalsOnly) {
      if (!t.notes) return res.status(200).json({ questions: [], signals: null });
      const qs = cleanQs(b.questions);
      const ask = (schema) => askFast(gfetch, auth, [LITE, FLASH], 'Read the free-form notes from a concierge call (any language, mixed languages allowed) and fill the signals: weather (rain/cold/heat/snow or empty), repeatVisit (true if the guest has visited the destination before), music genres or artists, favourite dishes, favourite drinks. ALSO fill extract: destination, arrivalDate, departureDate, adults, kids, luggage, hotelName, occasion, arrivalTime, departureTime, allergies (only real allergies or intolerances, never foods the guest likes), vehiclePreference, benchmarkRestaurants. Return only what the notes literally say; never guess; translate to English.' + (qs.length ? ' ALSO fill stageDrafts: for each question whose answer the notes literally state, copy 1-3 of its chips exactly and quote the phrase. Never infer; skip questions the notes do not answer.' : ''), qs.length ? { notes: t.notes, today: new Date().toISOString().slice(0, 10), questions: qs } : { notes: t.notes, today: new Date().toISOString().slice(0, 10) }, schema, { temperature: 0.1, budget: 0, valid: (o) => o && typeof o.signals === 'object' });
      let out; try { out = await ask(qs.length ? SIG_DRAFTS : SIG_SCHEMA); } catch (e) { if (e.message === 'rate_limited') throw e; out = await ask(SIG_ONLY); } // never lose the signals because of the extra extraction
      return res.status(200).json({ questions: [], signals: cleanSignals(out.signals), extract: cleanExtract(out.extract), stageDrafts: cleanDrafts(out.stageDrafts, qs) });
    }
    if (!briefReady(t)) return res.status(400).json({ error: 'brief_incomplete' });
    const stage = STAGES.find((s) => s.key === (b.stageId || b.focusStage));
    if (!stage) return res.status(400).json({ error: 'no_stage' });
    const answeredIn = (Array.isArray(b.answered) ? b.answered : []).slice(0, 40).map((x) => ({ stage: str(x?.stage, 20), tier: Number(x?.tier) || 0, question: str(x?.question, 160), answer: str(x?.answer, 240) })).filter((x) => KEYS.includes(x.stage) && x.answer);
    const q1 = str(b.stageQ1Answer, 240) || answeredIn.find((x) => x.stage === stage.key && x.tier === 1)?.answer || '';
    const q2 = str(b.stageQ2Answer, 240) || answeredIn.find((x) => x.stage === stage.key && x.tier === 2)?.answer || '';
    if (!q1 || !q2) return res.status(400).json({ error: 'core_incomplete' }); // Q3 is generated only after Q1 and Q2
    const order = KEYS.indexOf(stage.key);
    const prior = (Array.isArray(b.priorStagesCaptured) ? b.priorStagesCaptured : []).slice(0, 5).filter((g) => KEYS.indexOf(g?.stage) > -1 && KEYS.indexOf(g.stage) < order)
      .map((g) => ({ stage: str(g.label, 40) || g.stage, answers: (Array.isArray(g.answers) ? g.answers : []).slice(0, 8).map((x) => ({ question: str(x?.question, 160), answer: str(x?.answer, 240) })).filter((x) => x.answer) })).filter((g) => g.answers.length);
    const energetic = stage.key === 'dining' && /high-energy|zuma|nobu|client hosting|buzz|social/i.test(`${q1} ${q2} ${t.notes}`); // never offer a menu-format choice to a lively, social table
    const menuTalk = (o) => energetic && /tasting|[àa] la carte|set menu|menu format/i.test(`${o?.text} ${(o?.chips || []).join(' ')}`);
    const d = await dossier(auth, b.client_id, list(b.allergies, 20));
    const ctx = {
      stage: { key: stage.key, title: stage.label, deepDivePlan: stage.plan },
      destination: t.destination, nights: t.durationDays ? t.durationDays - 1 : null, tripDates: tripDates(t),
      arrivalTime: t.arrivalTime || null, departureTime: t.departureTime || null, earlyCheckInConfirmed: t.earlyCheckIn, preCheckInBridgeNeeded: bridgeNeeded(t),
      party: t.party, occasion: t.occasion || null, hotelStatus: t.hotelStatus || null, hotelName: t.hotelName || null, benchmarkRestaurants: t.favoriteRestaurants || null, luggage: t.luggage || null, guestGoalInTheirWords: t.goalText || null, goalTags: t.goals, fixedAnchors: parseAnchors(b.fixedAnchors, { from: t.from, to: t.to }),
      interestMap: cleanInterests(b.interests), travellingWithPet: ['dog', 'cat', 'pet'].includes(b.pet) ? b.pet : null,
      stopListNeverMention: d.stop, guestProfile: d.profile, spontaneousCallNotes: t.notes,
      stageQ1Answer: q1, stageQ2Answer: q2, priorStagesCaptured: prior,
      thisStageAnswersSoFar: answeredIn.filter((x) => x.stage === stage.key).map(({ tier, question, answer }) => ({ tier, question, answer })),
      otherStageAnswers: answeredIn.filter((x) => x.stage !== stage.key).map(({ stage: s, question, answer }) => ({ stage: s, question, answer })),
    };
    const head = await buildJarvisSystemPrompt({ destination: t.destination, auth, guest: { goal: t.goalText, occasion: t.occasion, favoriteRestaurants: t.favoriteRestaurants, stopList: d.stop } });
    const out = await askFast(gfetch, auth, [FLASH, LITE],
      `${head}

You are a senior Les Clefs d'Or concierge on a LIVE English call with a guest planning a wellness trip. The first two questions of this stage were fixed and have been answered (stageQ1Answer, stageQ2Answer). Write ONE deeper, personalised follow-up question: the stage's third "Jarvis Deep-Dive", following ctx.stage.deepDivePlan and building directly on BOTH answers plus the cascade in priorStagesCaptured (what the guest chose in earlier stages: occasion, arrival bridge, city pace, spa choices).
Questioning standard: fill "_reasoning" FIRST. Audit what is ALREADY captured (guestGoalInTheirWords, occasion, stopListNeverMention, benchmarkRestaurants, arrivalTime, hotelName, interestMap, earlier answers) so you NEVER ask a redundant question, then pick the single highest-leverage question for this stage:
- Arrival & First Hours: check arrival decompression needs when arrivalTime is early or late, or the flight is long-haul.
- Dining: for high-energy or social dining (Zuma, Nobu, client hosting) focus on table placement, pacing and vibe; never the cliché "tasting menu or a la carte".
- Body, Spa & Recovery: subtly probe physical sensitivities or injuries, or the preferred recovery style (active or restorative).
Think silently before writing: (1) what is already known (ctx.interestMap.heard, the answers, the notes); (2) which single missing fact would most change which venue, treatment or activity you would pick; (3) ask exactly that, so the answer can go straight into a place search (cuisine, format, atmosphere, duration, time of day). Notice tensions between answers (for example an unhurried pace but a packed wish list) and probe them gently instead of ignoring them.
Rules:
- ctx.interestMap.heard lists interests the guest has already shown; ctx.interestMap.gaps lists areas not known yet. Pick the gap most relevant to this stage (City & Cultural Discovery: pace, culture, active; Body, Spa & Recovery: wellness, avoid; Dining: dining, vibe; Arrival: occasion; Departure: the last personal touch) and ask about it. If no relevant gap remains, deepen the strongest heard interest into one concrete, searchable choice. Never ask about anything already in heard.
- If ctx.travellingWithPet is set, the pet's own care (sleeping, meals, sitting, journey) is already covered by a separate fixed question in every stage: see thisStageAnswersSoFar and otherStageAnswers and never repeat it. Still let the pet shape the question where natural: pet-friendly venues and terraces, scents or treatments that suit a household with an animal, pet logistics around transfers.
- Razor-sharp spoken English, 8 to 12 words, one idea, no jargon. Exactly 3 short, genuinely different quick answers (the concierge may tick several, so make them combinable, not mutually exclusive).
- If ctx.occasion is set (birthday, anniversary, business + rest, family milestone) let it shape the question; if hotelStatus is "need", accommodation is still open, so keep it in mind for the welcome stage.
- If ctx.hotelName is set, the guest stays there (already city-anchored): use its real neighbourhood for distances and walking times; never invent facts about the hotel.
- If ctx.occasion is "Business + Rest": for City & Cultural Discovery keep the question about practical executive logistics (executive lounge access, quiet call spaces, seamless transitions between meetings); for Dining keep it about seating, discretion or timing. NEVER ask about the bill, billing, invoicing or pre-settling payment in any stage: the fixed Dining question already offers it.
- If the stage is Dining & Stop-List, the question is about DINING personalisation only, scoped strictly to SEATING and ATMOSPHERE: terrace, lively main room, discreet corner or chef's counter; pacing and timing; cocktail or wine versus zero-proof pairing; the level of buzz. Build it on Q1, Q2 and ctx.benchmarkRestaurants when set. NEVER mention spa, massage, treatments, scents, aromatherapy or ambient music in a Dining question.
- Dining, high-energy or social: when the Q1 or Q2 answer (or the notes) says high-energy, Zuma / Nobu vibe, buzzy, social or client hosting, NEVER ask about "tasting menu versus à la carte", menu format, set menus or chef's recommendations: those restaurants run shared plates and a la carte by design. Ask about where they sit (terrace, lively main room, discreet corner or counter), the pacing of the evening, or cocktail versus wine versus zero-proof instead. Chips must be seating, atmosphere or drinks, never menu formats.
- If the stage is Body, Spa & Recovery, the question MUST be sensory personalisation tailored to the Q1 and Q2 answers: preferred aromatherapy scent (eucalyptus, lavender or unscented), massage pressure level, therapist gender preference, or ambient music and temperature. Never re-ask modality, areas of tension or timing.
- Use the real details: destination geography and season, arrivalTime and departureTime (either may be null: never assume a time), party, the goal in the guest's words, fixed anchors and spontaneousCallNotes (any language).
- Never ask what thisStageAnswersSoFar, otherStageAnswers, guestProfile or the notes already tell you.
- contextTag: uppercase badge starting "RE: " naming what shaped the question.
- Also fill signals from spontaneousCallNotes (weather rain/cold/heat/snow, repeatVisit, music, dishes, drinks) when the notes say so.
- Never use the guest's name; never invent facts about the guest.`,
      ctx, Q_SCHEMA, { temperature: 0.6, budget: 0, valid: (o) => o && typeof o.text === 'string' && words(o.text) <= 14 && Array.isArray(o.chips) && o.chips.length >= 2 && !menuTalk(o) });
    const ok = out?.text && words(out.text) <= 14 && !menuTalk(out);
    const questions = ok ? [{ stage: stage.key, tier: 3, text: String(out.text).slice(0, 160), chips: list(out.chips, 3, 24), contextTag: str(out.contextTag, 40).toUpperCase() }] : [];
    return res.status(200).json({ questions, signals: cleanSignals(out?.signals) });
  } catch (e) {
    return res.status(e.message === 'rate_limited' ? 502 : 500).json({ error: String(e.message || e), tried: e.tried });
  }
}
