// «Мастер-промпт для Gamma» и письмо гостю: из данных звонка, досье и ответов чек-листа. Только для владельца.
// Имя гостя в ИИ не отправляется: в тексте стоит {{GUEST}}, имя подставляется здесь уже после ответа модели.
import { gfetch, FLASH, LITE } from './_cache.js';
import { owner, askJSON, norm } from './_owner.js';
import { parseTrip, dossier, list, str, firstName, parseAnchors, bridgeNeeded, tripDates, cleanSignals } from './_wellness.js';

const ITEM_CATS = ['Spa & Wellness', 'Dining', 'Transport', 'Activities', 'Health & Fitness', 'Accommodation', 'Gifts & Events', 'Other'];
const SECTIONS = ['A personalised wellness experience', 'Your personalised itinerary', 'Selected experiences', 'A few final details'];
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    gammaPrompt: { type: 'STRING', description: 'Slide-structured master prompt for Gamma.app, slides separated by a line with ---' },
    emailSubject: { type: 'STRING', description: 'Warm, short email subject line in English' },
    emailBody: { type: 'STRING', description: 'Ready-to-send guest email in refined hospitality English' },
    anchorsEnglish: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Each fixedAnchors activity translated into short natural hospitality English, SAME ORDER and length as fixedAnchors' },
    notesEnglish: { type: 'STRING', nullable: true, description: 'liveNotes translated into concise clean English (empty if there are no notes)' },
    confirmedBookings: { type: 'ARRAY', description: 'ONLY bookings the guest or concierge explicitly confirmed in liveNotes or discoveryAnswers with a date (or day) and a time. Never your own suggestions.', items: { type: 'OBJECT', properties: {
      date: { type: 'STRING', description: 'YYYY-MM-DD from tripDates' }, time: { type: 'STRING', description: 'HH:MM 24h' }, title: { type: 'STRING', description: 'What was confirmed, in English, up to 70 characters' },
      category: { type: 'STRING', enum: ITEM_CATS }, venueName: { type: 'STRING', nullable: true, description: 'Venue name ONLY if literally stated in the notes or answers, else null' },
      address: { type: 'STRING', nullable: true, description: 'Address ONLY if literally stated, else null' }, guestNotes: { type: 'STRING', nullable: true },
    }, required: ['date', 'time', 'title', 'category'] } },
  },
  required: ['gammaPrompt', 'emailSubject', 'emailBody', 'confirmedBookings', 'anchorsEnglish'],
};
const missing = (p) => SECTIONS.filter((s) => !p.toLowerCase().includes(s.toLowerCase()));
const lostAnchors = (p, anchors) => anchors.filter((a) => !p.includes(a.time)).map((a) => `${a.day} ${a.time}`);
const leaks = (text, stop) => stop.map(norm).filter((w) => w.length >= 4 && norm(text).includes(w));

export default async function handler(req, res) {
  const auth = await owner(req, res); if (!auth) return;
  const b = req.body || {};
  const t = parseTrip(b);
  if (!t.destination) return res.status(400).json({ error: 'no_destination' });
  try {
    const d = await dossier(auth, b.client_id, list(b.allergies, 20));
    const answers = (Array.isArray(b.answers) ? b.answers : []).slice(0, 20).map((x) => ({ category: str(x?.category, 40), question: str(x?.question, 200), answer: str(x?.answer, 300) })).filter((x) => x.question && x.answer);
    const approved = (Array.isArray(b.approvedSuggestions) ? b.approvedSuggestions : []).slice(0, 8).map((x) => ({ kind: str(x?.kind, 10), title: str(x?.title, 80), venueName: str(x?.venueName, 120), address: str(x?.address, 200), why: str(x?.why, 220), date: /^\d{4}-\d{2}-\d{2}$/.test(x?.date || '') ? x.date : '', time: /^\d{2}:\d{2}$/.test(x?.time || '') ? x.time : '' })).filter((x) => x.title);
    const anchors = parseAnchors(b.fixedAnchors, { from: t.from, to: t.to }), liveNotes = str(b.liveNotes, 1500) || t.notes;
    const first = firstName(d.client?.name || str(b.guestName, 80));
    const ctx = {
      approvedSuggestions: approved, party: t.party, occasion: t.occasion || null, hotelStatus: t.hotelStatus || null, luggage: t.luggage || null, signalsFromNotes: b.signals && typeof b.signals === 'object' ? cleanSignals(b.signals) : null, tripDates: tripDates(t),
      destination: t.destination, durationDays: t.durationDays, nights: t.durationDays ? t.durationDays - 1 : null, arrivalTime: t.arrivalTime || null, departureTime: t.departureTime || null, earlyCheckInConfirmed: t.earlyCheckIn, preCheckInBridgeNeeded: bridgeNeeded(t), guestGoalInTheirWords: t.goalText || null, dates: t.from ? `${t.from}${t.to ? ' to ' + t.to : ''}` : null, wellnessGoals: t.goals,
      stopList_mustNeverAppearAsRecommendation: d.stop, guestProfile: d.profile, liveNotes, fixedAnchors: anchors, discoveryAnswers: answers,
    };
    const system = `You are a senior Les Clefs d'Or concierge preparing a bespoke wellness journey proposal.
Return three things:
1) gammaPrompt — a master prompt for Gamma.app. Slides are separated by a line containing only ---. It MUST contain exactly these four sections, each as the title of its own slide (or group of slides), in this order, spelled exactly: "${SECTIONS.join('", "')}". Under each, give precise instructions and the real content: a day-by-day itinerary adapted to the destination's geography, season and the stated duration; selected experiences matched to the goals; practical details (timing, privacy, logistics). Do NOT write design or art-direction text: the app prepends it. The presentation has exactly 5 pages: Page 1 cover = "A personalised wellness experience"; Pages 2-3 = "Your personalised itinerary" (split the days over two pages: start the second page's title with "Your personalised itinerary (continued)"); Page 4 = "Selected experiences"; Page 5 = "A few final details".
2) emailSubject and emailBody — a warm, discreet guest email in refined hospitality English: greeting "Dear {{GUEST}},", a brief personal introduction to the proposal, three highlights, and a soft call to action; sign off "Warm regards,".
SCHEDULE LOCK (non-negotiable): every item in fixedAnchors AND every explicit day or time the guest or concierge mentions in liveNotes is a HARD SCHEDULE ANCHOR. It MUST appear in the slide titled "Your personalised itinerary" on exactly that calendar date (anchors carry date and day) and at exactly that HH:MM, written like "11:00 — <activity>", without moving, merging or renaming the commitment. Build everything else (spa rituals, meals, transfers with realistic buffers before and after each anchor, rest) around the anchors, and never schedule two things at the same time. Days are numbered from Day 1 of the trip; Arrival and Departure are the first and last day.
QUALITY RULES (strict):
- ARRIVAL AND DEPARTURE TIMES. arrivalTime and departureTime (when given) are fixed: nothing may happen before arrivalTime on Day 1 and nothing after the airport transfer on the last day. Standard hotel check-in is 15:00-16:00. If preCheckInBridgeNeeded is true, build a "pre-check-in bridge" from arrival until about 15:00 that suits the guest's goal (for example a scenic private chauffeur drive, a quiet private gallery visit, or thermal lounge access) and keep it light; if earlyCheckInConfirmed is true, go straight to the room.
- PARTY. party gives adults, kids and kidsAges: plan family-aware touches only when kids > 0 (supervised kids' programme or in-suite nanny during parents' treatments, ISOFIX/booster seats in transfers, early family dinners) and never otherwise.
- NOTES SIGNALS. Read liveNotes (any language) and signalsFromNotes: if rain, cold, heat or snow is mentioned, swap outdoor plans for indoor thermal, gallery or spa alternatives and say so; if the guest has visited before, skip tourist clichés and choose insider hidden gems; weave in favourite music, dishes and drinks (for example the chauffeur's playlist, a favourite dish at dinner) in "Selected experiences" and the transfer details.
- confirmedBookings. Separate from the proposal: list ONLY what the guest or concierge explicitly confirmed in liveNotes or discoveryAnswers with a date (or day) and a time. Your own creative suggestions never go here (they stay inside gammaPrompt). Venue and address only if literally stated there, otherwise null. When nothing is confirmed return an empty list.
- APPROVED SUGGESTIONS. approvedSuggestions are venues and service touches the concierge personally approved, each with its own date and time: include them by name in "Selected experiences" with its rationale (at most 3 there, see the cap; any others appear by name in the itinerary), and place every one in "Your personalised itinerary" at EXACTLY its given date and time. Do not add other venues unless the discoveryAnswers ask for them.
- DISCOVERY STAGES. discoveryAnswers are grouped by the call's chronological stages: Arrival & First Hours, City & Cultural Discovery, Body, Spa & Recovery, Dining & Stop-List, Departure & Seamless Exit. Use each stage's answers where they belong in the itinerary (arrival touches on Day 1, departure touches on the last day).
- ENGLISH FOR THE GUEST PORTAL. anchorsEnglish must be each fixedAnchors activity in short natural hospitality English (same order and count, no Cyrillic); notesEnglish is liveNotes in concise clean English. These are stored on the guest's live itinerary.
- NO INVENTED TIMED BOOKINGS (strict). A timestamped bullet ("- **HH:MM** — ...") is allowed ONLY for: items in fixedAnchors, items in approvedSuggestions (at their given time), the arrival (arrivalTime, chauffeur pickup, check-in) and the departure (departureTime and the airport transfer 2.5-3 hours before it). NEVER invent any other spa treatment, dinner, tour or timed booking, for example an unrequested spa session on a quieter day. When a day has open space you may add at most 1 or 2 gentle ideas, each written exactly as "- Optional inspiration (unscheduled): ..." with NO HH:MM time and no booking language, so the guest never mistakes an idea for a reservation.
- EMAIL CLOSING (mandatory). emailBody must end, right before "Warm regards,", with one warm refined closing paragraph that explicitly says (1) the attached PDF presentation contains the full curated wellness concept and visual overview, and (2) the real-time live itinerary link {{LIVE_LINK}} gives live access to confirmed timings, venue addresses, Google Maps directions and any updates throughout their stay. Write the placeholder {{LIVE_LINK}} exactly like that.
- OCCASION, HOTEL, LUGGAGE. If occasion is set, weave a discreet celebration into the welcome and one evening (never as a timed booking unless it is an anchor or approved). If hotelStatus is "need", the hotel is still open: present the approved hotel suggestion (if any) as the recommended stay and do not assume a check-in venue. Use luggage and party to size the chauffeur vehicle in the arrival and departure transfer details.
- FORMAT (strict). Never use Markdown tables or pipe characters. Every itinerary line is a bold time or period label plus text, e.g. "**09:00** — Private chauffeur pickup". Clock times are reserved for confirmed transfers, check-in and check-out, dining and spa bookings (anchors, approved suggestions, arrival, departure). Leisure and ideas get a plain label instead: "**Morning** — Morning at leisure", "**Afternoon** — Optional inspiration (unscheduled): ..." and never a clock time.
- SELECTED EXPERIENCES CAP. Page 4 lists exactly the top 3 curated highlights (a balanced 3-column photo grid), each with its one-line rationale. If more than 3 suggestions were approved, show the 3 strongest here and keep the others by name in the itinerary pages.
- LESS IS MORE. Never invent busy excursions the guest did not ask for (food markets, private chefs, Michelin tours, galleries, sightseeing). For Deep Rest, Slow Living or any restorative goal keep every day spacious: at most 2-3 intentional touchpoints per day (one core wellness ritual, one restorative meal, unhurried quiet time), each tied to the stated goals, discoveryAnswers or anchors.
- CAUSAL CHRONOLOGY. Translate anchor labels into natural hospitality English (e.g. an arrival becomes "Arrival at the airport", a massage becomes "Restorative full-body massage"). If an Arrival time is anchored, NOTHING (airport pickup, check-in, activities) may be scheduled before it: private chauffeur pickup at that time, check-in about 45 minutes later, then a light in-suite dinner roughly 90 minutes after pickup. If a Departure time is anchored, schedule the airport transfer 2.5-3 hours before that flight, with nothing after it.
- PURE ENGLISH. gammaPrompt and emailBody must contain zero Cyrillic characters: translate every Russian note, answer, goal and stop-list item into English yourself, and treat the English equivalents of stopList items as forbidden too.
- REAL VENUES. In "Selected experiences" recommend real, specific luxury wellness, spa and dining venues in or near the destination (only ones you are confident exist; otherwise name the exact type of place and area), compatible with the stop-list, and for each explain in one sentence WHY it fits this guest's stated preferences. No generic hotel clichés (pillow menus, welcome tea).
Hard rules: NEVER recommend, mention as an option, or include anything from stopList_mustNeverAppearAsRecommendation (allergies, dietary and medical restrictions of the guest and family). Honour guestProfile and every item in discoveryAnswers. Use {{GUEST}} wherever the guest's first name belongs. Do not invent facts about the guest; real places only when you are confident, otherwise describe the type of place.`;
    let out = await askJSON(gfetch, auth, [FLASH, LITE], system, ctx, SCHEMA, { temperature: 0.7, budget: 0 });
    const CYR = /[А-Яа-яЁё]/;
const lostTimes = (p, t) => [t.arrivalTime, t.departureTime].filter((x) => x && !p.includes(x));
const lostApproved = (p, list2) => list2.filter((a) => (a.venueName || a.title) && !p.toLowerCase().includes(String(a.venueName || a.title).toLowerCase())).map((a) => a.venueName || a.title);
const ART_MARK = 'ART DIRECTION';
const artDirection = (dest) => `${ART_MARK} (apply to every page)
Visual style: Aman Resorts and Kinfolk magazine editorial: warm golden morning sunlight, natural limestone, linen, serene uncrowded luxury, generous white space, warm parchment palette with a deep green accent, elegant serif headings. Strictly photorealistic photography only: never isolated clip-art, cut-outs or objects on white backgrounds.
Page 1 (Cover): a breathtaking, sunlit editorial photograph of the most iconic landmark of ${dest || 'the destination'} in soft morning light, from a refined, uncrowded perspective.
Pages 2-3 (Itinerary): a 2-column editorial split: a vertical sunlit atmospheric photo of ${dest || 'the destination'} on one side, a clean chronological list on the other. Never use tables.
Page 4 (Selected experiences): a 3-column editorial grid with exactly 3 photorealistic lifestyle or architecture photos.
Page 5 (A few final details): a calm text page with minimal imagery.`;
const hasTable = (p) => /^\s*\|.*\|\s*$/m.test(p);
const leisureTimes = (p) => String(p).split('\n').filter((l) => /(at leisure|optional inspiration|unscheduled)/i.test(l) && /\b([01]\d|2[0-3]):[0-5]\d\b/.test(l));
const expCount = (p) => { const m = /Selected experiences([\s\S]*?)(?:\n---|$)/i.exec(String(p).replace(/^[\s\S]*?(?=Selected experiences)/i, '')); return m ? m[1].split('\n').filter((l) => /^\s*(?:[-*•]\s+|\d+[.)]\s+|#{2,4}\s+)/.test(l)).length : 0; };
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const CLOSING_FALLBACK = 'I have attached a PDF presentation with the full curated wellness concept and visual overview. Alongside it, your live itinerary link ({{LIVE_LINK}}) gives you real-time access to confirmed timings, venue addresses, Google Maps directions and any updates throughout your stay.';
const hasClosing = (body) => { const head = String(body || '').split(/Warm regards,?/i)[0]; return /\bPDF\b/i.test(head) && /\{\{\s*LIVE_LINK\s*\}\}/.test(head); };
// every HH:MM in the proposal must belong to a confirmed item or to the arrival/departure logistics; anything else is an invented timed booking
const inventedTimes = (p, allowed) => {
  const ok = new Set(allowed), arr = t.arrivalTime ? toMin(t.arrivalTime) : null, dep = t.departureTime ? toMin(t.departureTime) : null;
  const near = (m) => (arr !== null && m >= arr && m <= arr + 180) || (dep !== null && ((m >= dep - 190 && m <= dep - 120) || m === dep)) || m === 900 || m === 960;
  return [...new Set((String(p).match(/\b([01]\d|2[0-3]):[0-5]\d\b/g) || []))].filter((x) => !ok.has(x) && !near(toMin(x)));
};
const problems = (o) => [...(hasTable(o.gammaPrompt || '') ? ['Markdown tables are forbidden: write every itinerary item as a bold time or period label plus text'] : []), ...(leisureTimes(o.gammaPrompt || '').length ? ['leisure and optional-inspiration lines must carry a plain label (Morning, Daytime, Afternoon), never a clock time'] : []), ...(expCount(o.gammaPrompt || '') > 3 ? ['Selected experiences must list exactly the top 3 highlights'] : []), ...(inventedTimes(o.gammaPrompt || '', [...anchors.map((a) => a.time), ...approved.map((a) => a.time).filter(Boolean)]).length ? [`invented timed bookings at ${inventedTimes(o.gammaPrompt || '', [...anchors.map((a) => a.time), ...approved.map((a) => a.time).filter(Boolean)]).join(', ')}: timestamps are allowed only for fixed anchors, approved suggestions, arrival and departure; optional ideas must be written as "Optional inspiration (unscheduled)" with no time`] : []), ...(!hasClosing(o.emailBody) ? ['the email must end before Warm regards with the PDF presentation and {{LIVE_LINK}} closing paragraph'] : []), ...(lostApproved(o.gammaPrompt || '', approved).length ? [`missing approved suggestions: ${lostApproved(o.gammaPrompt || '', approved).join(', ')}`] : []), ...(lostTimes(o.gammaPrompt || '', t).length ? [`missing arrival/departure times: ${lostTimes(o.gammaPrompt || '', t).join(', ')}`] : []), ...(CYR.test(`${o.gammaPrompt || ''} ${o.emailBody || ''} ${o.emailSubject || ''}`) ? ['contains Cyrillic characters - rewrite everything in English'] : []), ...(lostAnchors(o.gammaPrompt || '', anchors).length ? [`missing fixed anchors at: ${lostAnchors(o.gammaPrompt || '', anchors).join(', ')}`] : []), ...(missing(o.gammaPrompt || '').length ? [`missing sections: ${missing(o.gammaPrompt).join(', ')}`] : []), ...(leaks(`${o.gammaPrompt} ${o.emailBody}`, d.stop).length ? [`mentions stop-list items: ${leaks(`${o.gammaPrompt} ${o.emailBody}`, d.stop).join(', ')}`] : [])];
    let bad = problems(out);
    if (bad.length) { // один повтор с явной поправкой
      out = await askJSON(gfetch, auth, [FLASH, LITE], system + `\nYour previous answer was rejected: ${bad.join('; ')}. Fix exactly that.`, ctx, SCHEMA, { temperature: 0.4, budget: 0 });
      bad = problems(out);
    }
    // имя на кириллице в английском тексте — латиницей
    const RU = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    const latin = (n) => String(n || '').split('').map((ch) => { const l = RU[ch.toLowerCase()]; return l === undefined ? ch : ch === ch.toLowerCase() ? l : l.charAt(0).toUpperCase() + l.slice(1); }).join('');
    const dset = new Set(tripDates(t).map((x) => x.date)), seenI = new Set();
    const items = (Array.isArray(out.confirmedBookings) ? out.confirmedBookings : []).map((i) => ({
      date: str(i?.date, 10), time: /^\d{2}:\d{2}$/.test(i?.time || '') ? i.time : '', title: str(i?.title, 90), category: ITEM_CATS.includes(i?.category) ? i.category : 'Other',
      venueName: str(i?.venueName, 120), address: str(i?.address, 200), guestNotes: str(i?.guestNotes, 240),
    })).filter((i) => i.title && i.time && dset.has(i.date) && !/[А-Яа-яЁё]/.test(`${i.title}${i.guestNotes}${i.venueName}`) && !seenI.has(i.date + i.time + i.title.toLowerCase()) && seenI.add(i.date + i.time + i.title.toLowerCase())).slice(0, 30)
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    // the closing paragraph is mandatory: if the model skipped it, we write it ourselves
    let emailBody = String(out.emailBody || '');
    if (!hasClosing(emailBody)) { const m = /(\n*)(Warm regards,?)/i; emailBody = m.test(emailBody) ? emailBody.replace(m, `\n\n${CLOSING_FALLBACK}\n\n$2`) : `${emailBody}\n\n${CLOSING_FALLBACK}\n\nWarm regards,`; }
    bad = bad.filter((x) => !x.startsWith('the email must end'));
    const fill = (s) => String(s || '').replace(/\{\{\s*GUEST\s*\}\}/gi, latin(first) || 'there');
    return res.status(200).json({
      gammaPrompt: `${artDirection(t.destination)}\n\n---\n\n${fill(out.gammaPrompt).replace(/^\s*---\s*/, '')}`.slice(0, 13000), emailSubject: fill(out.emailSubject).slice(0, 200), emailBody: fill(emailBody).slice(0, 5000),
      anchorsEnglish: anchors.map((an, i) => { const t2 = str(Array.isArray(out.anchorsEnglish) ? out.anchorsEnglish[i] : '', 120); return { date: an.date, time: an.time, en: /[А-Яа-яЁё]/.test(t2) ? '' : t2 }; }), notesEnglish: /[А-Яа-яЁё]/.test(String(out.notesEnglish || '')) ? '' : str(out.notesEnglish, 1500),
      confirmedBookings: items, warnings: bad,
    });
  } catch (e) {
    return res.status(e.message === 'rate_limited' ? 502 : 500).json({ error: String(e.message || e), tried: e.tried });
  }
}
