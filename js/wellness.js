// «Wellness Itinerary (Gamma)»: live concierge call cockpit. The whole mode is in English so it can be used on a live English call.
// Left: call intake (party, dates, anchors, notes). Right: live trip flow + discovery questions in conversation order + Captured tab.
// Footer: Gamma prompt, guest email, and 🔗 Live Link (creates client/trip/requests and the guest portal link).
// The guest's name never goes to the AI (the server fills it in after the model answers).
import { api } from './api.js';
import { buildMap, searchQueries, keyOf, petOf, chipKeys } from './interests.js';
import { esc, toast, openModal } from './ui.js';
import { state, byId, save, patchLocal } from './data.js';
import { getSupabase } from './supabase.js';
import { chipField, bindChips } from './chips.js';
import { timeField, bindTimeFields, normTime } from './timefield.js';
import { statusOf, firstKey } from './statuses.js';
import { localExtract, cleanExtract, mergeExtract } from './notes-extract.js';
import { HINTS, localDrafts, mergeDrafts, applyDraft } from './stage-drafts.js';
import { buildPicture, stillToAsk } from './guest-picture.js';

const DURATIONS = [2, 3, 4, 5, 7];
const TAGS = ['Deep Rest', 'Slow Living', 'Detox', 'Active Recovery', 'Culinary'];
// city rhythm first, then the spa (never clashing with early-arrival choices); every stage carries the earlier answers forward
const STAGES = [{ key: 'bridge', label: 'Arrival & First Hours', short: 'Arrival' }, { key: 'culture', label: 'City & Cultural Discovery', short: 'City' }, { key: 'wellness', label: 'Body, Spa & Recovery', short: 'Spa' }, { key: 'dining', label: 'Dining & Stop-List', short: 'Dining' }, { key: 'transfers', label: 'Departure & Seamless Exit', short: 'Departure' }];
const DEBOUNCE = 550;
// Business + Rest: three open windows, each with a suggested booking time (leaves room for a 25 min transfer buffer)
const WINDOWS = [{ chip: 'Morning (08:30 – 11:30)', name: 'Morning', from: '08:30', to: '11:30', at: '09:30' }, { chip: 'Midday / Lunch (12:30 – 15:00)', name: 'Midday / Lunch', from: '12:30', to: '15:00', at: '13:00' }, { chip: 'Evening / Dinner (19:00 – 22:30)', name: 'Evening / Dinner', from: '19:00', to: '22:30', at: '19:30' }];
const GEN_LABEL = '✦ Generate';
// Gamma Generate API is switched off for now: decks built on gamma.app itself look better. Flip to true to bring back ✦ Generate Presentation.
const GAMMA_API = false;
const T = {
  title: 'Wellness Itinerary', guest: 'Guest', oneoff: '+ New Guest', oneoffPh: 'Guest name', none: 'Select a guest', dest: 'Destination', destPh: 'City, region or country',
  dates: 'Trip Dates', arr: 'Arrival', dep: 'Departure', guideMsg: 'Enter Destination, Trip Dates & Guest’s Goal to unlock tailored Jarvis questions. Flight times can follow later in the call.', dur: 'Duration', adults: 'Adults', kids: 'Kids', ages: 'Kids’ Ages', agesPh: 'e.g. 4 & 9 y.o.', arrT: 'Arrival Time', depT: 'Departure Time', early: 'Early Check-In Confirmed', earlyNote: 'Standard hotel check-in is 15:00–16:00.',
  bridge: 'Pre-Check-In Bridge Needed (Arrival → 15:00 Check-In)', goal: 'Guest’s Goal & Mood', goalPh: 'In the guest’s own words…', stop: 'Allergies & Contraindications (Stop-List)', stopPh: 'Nuts, shellfish… press Enter to add',
  anch: 'Fixed Time Anchors', anchPh: 'Deep tissue massage, dinner…', add: '+ Add', anchHint: 'Locked at this exact date and time; the rest of the day is built around them.', notes: 'Call Notes — write everything here', notesPh: 'Type what the guest says, in any order and any language. Jarvis sorts it into the stages, fills the fields and shows what is still to ask…',
  intake: 'Call Intake & Guest Notes', flow: 'Live Trip Flow', flowEmpty: 'Add arrival and departure dates to see the day-by-day flow.', qh: 'Discovery Questions', refresh: '↻ Refresh questions',
  empty: 'Jarvis is preparing the next question…', tailoring: 'Jarvis is tailoring follow-ups…', gamma: '✦ Gamma Prompt', mail: '✉ Guest Email', live: '🔗 Live Link',
  copyP: 'Copy Gamma Master Prompt', copied: 'Copied ✓', open: 'Open Gamma ↗', copyM: 'Copy Guest Email', save: 'Save to Notes', captured: '✓ Captured', ans: 'Or type the guest’s answer…', outTitle: 'Gamma prompt & guest email',
};
const hm = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => ymd(new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5));
const diff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const mins = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);
const fmtT = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
const dateLabel = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDate = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDate = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const WEATHER = { rain: ['🌧', 'Rain-safe plan'], cold: ['❄️', 'Cold-weather plan'], heat: ['☀️', 'Heat-smart plan'], snow: ['🌨', 'Snow-ready plan'] };

// local date + time in a time zone → UTC ISO (for request deadlines)
function zonedIso(date, time, tz) {
  const [y, mo, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    return new Date(guess - (asUtc - guess)).toISOString();
  } catch { return new Date(guess).toISOString(); }
}
const guessCategory = (t) => (/massage|spa|sauna|hammam|thermal|facial|wellness|treatment|yoga|ritual|массаж|спа|сауна|хаммам|процедур/i.test(t) ? 'Spa & Wellness' : /dinner|lunch|breakfast|brunch|restaurant|tasting|tea|coffee|ужин|обед|завтрак|ресторан/i.test(t) ? 'Dining' : /pick ?up|transfer|airport|chauffeur|driver|drive|arriv|depart|трансфер|аэропорт|водител|встреч/i.test(t) ? 'Transport' : /check.?in|hotel|room/i.test(t) ? 'Accommodation' : /doctor|clinic|physio|gym|fitness|trainer/i.test(t) ? 'Health & Fitness' : 'Other');
// the guest portal is in English, so the trip's place name comes from an English geocode
async function lookupEn(name) {
  if (!name?.trim()) return null;
  try {
    const j = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name.trim())}&count=1&language=en`)).json();
    const x = j.results?.[0];
    return x ? { tz: x.timezone, cc: x.country_code, country: x.country, lat: x.latitude, lon: x.longitude, name: x.name } : null;
  } catch { return null; }
}
const mergeCsv = (cur, add) => { const have = String(cur || '').toLowerCase(); const extra = (add || []).filter((x) => x && !have.includes(String(x).toLowerCase())); return extra.length ? [String(cur || '').trim(), ...extra].filter(Boolean).join(', ') : cur || null; };

export function openWellness(presetClient) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const S = { an: { busy: false, res: null, err: '', at: '' }, drNo: new Set(), drAI: [], picMin: (() => { try { return localStorage.getItem('wl_picmin') === '1'; } catch { return false; } })(), drCur: new Map(), open: new Set(), lastQ: '', petManual: '', imap: { on: new Set(), off: new Set() }, af: { applied: [], dismissed: new Set(), ai: null, state: 'idle', props: [] }, flowView: (() => { try { return localStorage.getItem('wl_fview') || 'list'; } catch { return 'list'; } })(),  xfer: new Map(), xo: null, xd: null, studio: { open: false, loading: false, tab: 'prompt', edited: false, draft: '' }, occasion: '', hotel: '', hotelName: '', favRest: '', luggage: '', rtab: 'disc', outTab: 'prompt', sigNotes: '', manual: false, steps: Object.fromEntries(STAGES.map((x) => [x.key, { state: 'open', qs: [], q3Locked: false, q3Busy: false }])), active: '', edit: '', customOpen: false, cur: { items: [], busy: false, auto: false, included: new Set(), day: {}, time: {}, tEdited: new Set(), replacing: new Set(), dismissed: [], filter: 'all' }, cal: { open: false, field: 'from', month: '' }, trigger: '', anchors: [], tags: new Set(), dur: null, adults: 1, kids: 0, signals: null, timer: 0, ctrl: null, busy: false, status: 'idle', out: null, outKey: '', ids: { client: null, trip: null, items: new Map() }, liveUrl: '', deck: { id: '', status: '', url: '', pdf: '', err: '', pct: 0, key: '', timer: 0 } };
  const clients = [...state.clients].sort((a, b) => a.name.localeCompare(b.name));
  const opts = `<option value="">${esc(T.none)}</option>${clients.map((c) => `<option value="${esc(c.id)}"${c.id === presetClient ? ' selected' : ''}>${c.vip ? '★ ' : ''}${esc(c.name)}</option>`).join('')}`;
  const c0 = byId('clients', presetClient);
  const step = (k, label, min) => `<div class="wl-step" data-step="${k}" data-min="${min}"><span class="wl-sl" id="wl-s-${k}">${label}</span><div class="wl-sp" role="group" aria-labelledby="wl-s-${k}"><button type="button" data-d="-1" aria-label="Fewer ${label.toLowerCase()}">−</button><output class="tnum" aria-live="polite">${k === 'adults' ? 1 : 0}</output><button type="button" data-d="1" aria-label="More ${label.toLowerCase()}">+</button></div></div>`;
  const body = `<div class="cl-scroll wl-body"><div class="wl-grid">
    <div class="wl-left">
      <h3 class="wl-h">${T.intake}</h3>
      <div class="f"><label for="wl_client">${T.guest}</label>
        <div class="wl-guest"><select id="wl_client" name="wl_client">${opts}</select><button type="button" class="wl-pill" id="wl-oneoff" aria-expanded="false">${T.oneoff}</button></div>
        <input type="text" id="wl_guest" name="wl_guest" class="wl-oneoff-in" placeholder="${esc(T.oneoffPh)}" autocomplete="off" hidden>
        <div class="wl-dossier" id="wl-dossier" aria-live="polite"></div></div>
      <div class="f wl-notes-f"><label for="wl_notes">${T.notes}</label><textarea id="wl_notes" name="wl_notes" rows="6" placeholder="${esc(T.notesPh)}"></textarea><div class="wl-signals" id="wl-signals" aria-live="polite"></div><div class="wl-af" id="wl-af" aria-live="polite"></div></div>
      <div class="f"><label for="wl_dest">${T.dest}</label><input type="text" id="wl_dest" name="wl_dest" placeholder="${esc(T.destPh)}" autocomplete="off"></div>
      <div class="f wl-range-f" id="wl-range-f"><label id="wl-rg-l">${T.dates}</label>
        <div class="wl-rbar" role="group" aria-labelledby="wl-rg-l"><button type="button" class="wl-dp" data-pick="from" aria-expanded="false" aria-controls="wl-cal"><span>${T.arr}:</span> <b id="wl-dp-from">Select date</b></button><span class="wl-arrow" aria-hidden="true">→</span><button type="button" class="wl-dp" data-pick="to" aria-expanded="false" aria-controls="wl-cal"><span>${T.dep}:</span> <b id="wl-dp-to">Select date</b></button></div>
        <input type="hidden" id="wl_from" name="wl_from"><input type="hidden" id="wl_to" name="wl_to">
        <div class="wl-cal-fold" id="wl-cal-fold" inert><div><div class="wl-cal" id="wl-cal" role="dialog" aria-label="Choose trip dates"></div></div></div></div>
      <div class="f2 wl-times"><div class="f wl-tt"><label class="sr-only" for="f-wl_arr_time">${T.arrT}</label><span class="wl-tl" aria-hidden="true">Lands</span>${timeField('wl_arr_time', '', { chips: false })}</div><div class="f wl-tt"><label class="sr-only" for="f-wl_dep_time">${T.depT}</label><span class="wl-tl" aria-hidden="true">Departs</span>${timeField('wl_dep_time', '', { chips: false })}</div></div>
      <div class="wl-ecbar" id="wl-ecbar"><span class="wl-ect" id="wl-ect" role="status" aria-live="polite"></span><label class="wl-switch"><input type="checkbox" role="switch" id="wl_early" name="wl_early"><i aria-hidden="true"></i><span>Early Check-In</span></label></div>
      <div class="f"><div class="wl-lrow"><label id="wl-dur-l">${T.dur}</label><small class="wl-dursum tnum" id="wl-dursum" aria-live="polite"></small></div><div class="wl-chips" role="group" aria-labelledby="wl-dur-l">${DURATIONS.map((n) => `<button type="button" class="wl-chip" data-dur="${n}" aria-pressed="false">${n} Days</button>`).join('')}</div></div>
      <div class="wl-party">${step('adults', T.adults, 1)}${step('kids', T.kids, 0)}</div>
      <div class="wl-fold" id="wl-ages-fold" inert><div><div class="f"><label for="wl_ages">${T.ages}</label><input type="text" id="wl_ages" name="wl_ages" placeholder="${esc(T.agesPh)}" autocomplete="off" maxlength="60"></div></div></div>
      <div class="f wl-goal"><label for="wl_goal">${T.goal}</label><input type="text" id="wl_goal" name="wl_goal" placeholder="${esc(T.goalPh)}" autocomplete="off" maxlength="300">
        <div class="wl-chips wl-tags" role="group" aria-label="Quick tags">${TAGS.map((g) => `<button type="button" class="wl-tag" data-tag="${esc(g)}" aria-pressed="false">${esc(g)}</button>`).join('')}</div></div>
      <div class="f wl-occ"><label id="wl-occ-l">Occasion</label><div class="wl-chips wl-tags" role="group" aria-labelledby="wl-occ-l">${['None / Leisure', 'Birthday', 'Anniversary', 'Business + Rest', 'Family Milestone'].map((g) => `<button type="button" class="wl-tag" data-occ="${g === 'None / Leisure' ? '' : esc(g)}" aria-pressed="${g === 'None / Leisure'}">${esc(g)}</button>`).join('')}</div></div>
      <div class="f"><label for="wl_allergies-in">${T.stop}</label>${chipField('wl_allergies', c0?.allergies || [], { tone: 'risk', placeholder: T.stopPh, label: 'Allergies', remove: 'Remove' })}</div>
      <div class="f wl-anch"><label for="wl_a_act">${T.anch}</label>
        <div class="wl-achips" id="wl-achips" aria-live="polite"></div>
        <div class="wl-arow1"><select id="wl_a_day" name="wl_a_day" aria-label="Date"></select>${timeField('wl_a_time', '', { chips: false })}</div>
        <div class="wl-arow2"><input type="text" id="wl_a_act" name="wl_a_act" placeholder="${esc(T.anchPh)}" autocomplete="off" maxlength="120" enterkeyhint="done"><button type="button" class="wl-addp" id="wl-a-add">${T.add}</button></div>
        <small class="wl-ahint">${T.anchHint}</small></div>
    </div>
    <div class="wl-right">
      <div class="wl-ready" id="wl-ready" aria-live="polite"></div>
      <div class="wl-rtabs" role="tablist" aria-label="Cockpit sections"><i class="wl-rind wl-tab-indicator" aria-hidden="true"></i>
        <button type="button" role="tab" id="rt-disc" data-rtab="disc" aria-selected="true" aria-controls="rp-disc"><span>Discovery</span></button>
        <button type="button" role="tab" id="rt-map" data-rtab="map" aria-selected="false" aria-controls="rp-map"><span>Interests</span><b class="tnum" id="rt-map-n"></b></button>
        <button type="button" role="tab" id="rt-capt" data-rtab="capt" aria-selected="false" aria-controls="rp-capt"><span>Captured</span><b class="tnum" id="rt-capt-n"></b></button>
        <button type="button" role="tab" id="rt-cur" data-rtab="cur" aria-selected="false" aria-controls="rp-cur"><span>Curate &amp; Export</span><b class="tnum" id="rt-cur-n"></b></button></div>
      <div class="wl-rpane" id="rp-disc" role="tabpanel" aria-labelledby="rt-disc">
        <section class="wl-pic" id="wl-pic" aria-label="Guest picture from the call notes"></section>
        <details class="wl-flowd" id="wl-flowd"><summary><span>${T.flow}</span><span class="wl-range tnum" id="wl-range"></span></summary><div class="wl-fa"><button type="button" class="wl-an" id="wl-analyze" aria-describedby="wl-audit"><span class="wl-an-bm" aria-hidden="true"></span><span class="wl-an-in">✦ Analyze</span></button><span class="wl-fa-h">Jarvis checks timing, clashes and gaps</span></div><div class="wl-audit" id="wl-audit" aria-live="polite"></div><div id="wl-flow"></div></details>
        <div class="wl-qh"><h3>${T.qh}</h3><span class="wl-sync" id="wl-sync" role="status" aria-live="polite"><i aria-hidden="true"></i><span></span></span></div>
        <div class="wl-stepper" id="wl-stepper" role="group" aria-label="Discovery stages"></div>
        <div class="wl-qs" id="wl-qs"></div>
      </div>
      <div class="wl-rpane" id="rp-map" role="tabpanel" aria-labelledby="rt-map" hidden><section class="wl-map" id="wl-map" aria-label="Interest map"></section></div>
      <div class="wl-rpane" id="rp-capt" role="tabpanel" aria-labelledby="rt-capt" hidden><section class="wl-capt" id="wl-capt" aria-label="Captured brief"></section></div>
      <div class="wl-rpane" id="rp-cur" role="tabpanel" aria-labelledby="rt-cur" hidden>
        <section class="wl-cur" id="wl-cur" aria-label="Curated suggestions"></section>
      </div>
      <div class="wl-build"><button type="button" class="wl-go gen" id="wl-go-gen">✦ Generate</button><button type="button" class="wl-xb wl-rd" data-reset-draft>Reset draft</button><span class="wl-saved tnum" id="wl-saved" role="status" aria-live="polite"></span></div>
    </div>
  </div></div>`;
  const m = openModal({ title: T.title, saveLabel: 'Close', body, cls: 'tp cl wl', onSave: async () => {} });
  const f = m.form;
  f.querySelector('.foot').hidden = true;
  f.querySelector('#x')?.setAttribute('aria-label', 'Close');
  bindChips(f); bindTimeFields(f);

  const $ = (s) => f.querySelector(s);
  const val = (n) => (f.elements[n]?.value || '').trim();
  const allergies = () => val('wl_allergies').split('\n').map((x) => x.trim()).filter(Boolean);
  const clientId = () => val('wl_client') || null;
  const arrival = () => val('wl_from'), departure = () => val('wl_to');
  const arrT = () => normTime(val('wl_arr_time')) || '', depT = () => normTime(val('wl_dep_time')) || '';
  const early = () => !!f.elements.wl_early.checked;
  const days = () => (arrival() && departure() && departure() >= arrival() ? diff(arrival(), departure()) + 1 : S.dur);
  const bridge = () => !!arrT() && !early() && mins(arrT()) < 14 * 60;
  const gate = () => [['Destination', !!val('wl_dest')], ['Trip dates', !!(arrival() && departure())], ['Guest’s goal', !!(val('wl_goal') || S.tags.size)]]; // flight times are optional: questions adapt when they are blank
  const hasBrief = () => gate().every(([, ok]) => ok);
  const stageOf = (k) => STAGES.find((x) => x.key === k);
  const entries = (k) => S.steps[k].qs;
  const answered = () => STAGES.flatMap((x) => entries(x.key).filter((en) => en.done).map((en) => ({ stage: x.key, tier: en.tier, category: x.label, text: en.text, answer: en.answer, custom: !!en.custom, id: en.id })));
  const nextStage = () => STAGES.find((x) => S.steps[x.key].state === 'open')?.key || '';
  // активный этап — первый открытый по порядку, пока консьерж сам не перешёл к другому
  // a stage the concierge opened by hand stays on screen even when it is already done (✓): looking back must not change its state
  const ensureActive = () => { const sv = S.steps[S.active]?.state, ok = sv === 'open' || (S.manual && sv === 'done'); if (!ok || !S.manual) S.active = nextStage(); };
  const party = () => ({ adults: S.adults, kids: S.kids, kidsAges: S.kids ? val('wl_ages') : '' });
  const partyText = () => `${S.adults} adult${S.adults === 1 ? '' : 's'}${S.kids ? `, ${S.kids} kid${S.kids === 1 ? '' : 's'}${val('wl_ages') ? ` (${val('wl_ages')})` : ''}` : ''}`;

  // ---------- custom range calendar (Warm Editorial) ----------
  const fmtFull = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const monthName = (ym) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const paintCal = () => {
    const fold = $('#wl-cal-fold'), open = S.cal.open;
    fold.classList.toggle('open', open); fold.inert = !open;
    f.querySelectorAll('[data-pick]').forEach((b) => { b.setAttribute('aria-expanded', String(open && b.dataset.pick === S.cal.field)); b.classList.toggle('on', open && b.dataset.pick === S.cal.field); });
    if (!open) return;
    const ym = S.cal.month || (arrival() || ymd(new Date())).slice(0, 7), [y, mo] = ym.split('-').map(Number);
    const first = new Date(Date.UTC(y, mo - 1, 1)), lead = (first.getUTCDay() + 6) % 7, dim = new Date(Date.UTC(y, mo, 0)).getUTCDate(), today = ymd(new Date());
    let cells = '<span></span>'.repeat(lead);
    for (let d = 1; d <= dim; d++) {
      const date = `${ym}-${String(d).padStart(2, '0')}`, a = arrival(), b = departure();
      const col = (lead + d - 1) % 7, isFrom = date === a && b && b > a, isTo = date === b && a && b > a, isMid = a && b && date > a && date < b;
      const cls = [date === a && 'from', date === b && 'to', isMid && 'mid', date === today && 'today', (isMid || isTo) && col === 0 && 'wk-s', (isMid || isFrom) && col === 6 && 'wk-e', date === S.cal.pop && 'pop', (isMid || isFrom || isTo) && S.cal.shine && 'shine'].filter(Boolean).join(' ');
      cells += `<button type="button" class="wl-cd ${cls}" data-cd="${date}" style="--k:${(lead + d - 1) % 7 + Math.floor((lead + d - 1) / 7)}" aria-label="${esc(fmtFull(date))}"${date === a || date === b ? ' aria-pressed="true"' : ''}><span class="tnum">${d}</span></button>`;
    }
    S.cal.pop = ''; S.cal.shine = false; // one-shot: spring on the picked endpoint, one light sweep over a locked range
    $('#wl-cal').innerHTML = `<div class="wl-ch"><button type="button" class="wl-cn" data-cn="-1" aria-label="Previous month">‹</button><b>${esc(monthName(ym))}</b><button type="button" class="wl-cn" data-cn="1" aria-label="Next month">›</button></div>
      <div class="wl-cw">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => `<span>${w}</span>`).join('')}</div><div class="wl-cg">${cells}</div>
      <div class="wl-cf"><span>${S.cal.field === 'from' ? 'Choose the arrival date' : 'Now choose the departure date'}</span></div>`;
  };
  const paintRange = () => {
    $('#wl-dp-from').textContent = arrival() ? fmtFull(arrival()) : 'Select date';
    $('#wl-dp-to').textContent = departure() ? fmtFull(departure()) : 'Select date';
    paintCal();
  };
  const setRange = (from, to) => {
    f.elements.wl_from.value = from || ''; f.elements.wl_to.value = to || '';
    f.elements.wl_to.dispatchEvent(new Event('change', { bubbles: true })); // runs the same sync as any date change
  };
  const pickDay = (date) => {
    const a = arrival(), b = departure(); clearTimeout(S.cal.t);
    const cue = () => { const ar = f.querySelector('.wl-arrow'); if (!ar) return; ar.classList.remove('nudge'); void ar.offsetWidth; ar.classList.add('nudge'); };
    if (S.cal.field === 'from') { setRange(date, b && b >= date ? b : ''); S.cal.field = 'to'; S.cal.month = date.slice(0, 7); cue(); }
    else if (!a || date < a) { setRange(date, ''); S.cal.field = 'to'; S.cal.month = date.slice(0, 7); cue(); }
    else { setRange(a, date); S.cal.shine = true; S.cal.t = setTimeout(() => { S.cal.open = false; paintCal(); }, calm.matches ? 0 : 950); } // stay open for the light sweep, then fold
    S.cal.pop = date; paintCal();
  };
  const openCal = (field) => { S.cal.field = field; S.cal.open = !(S.cal.open && S.cal.field === field && f.querySelector(`[data-pick="${field}"].on`)); S.cal.month = (field === 'to' ? departure() || arrival() : arrival() || departure() || ymd(new Date())).slice(0, 7); clearTimeout(S.cal.t); S.cal.shine = !!(S.cal.open && arrival() && departure()); paintCal(); };

  // ---------- dates ⇄ duration (two-way) ----------
  const paintDur = () => {
    paintRange();
    const n = days();
    f.querySelectorAll('[data-dur]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.dur === n)));
    $('#wl-dursum').textContent = n ? `${n} ${n === 1 ? 'Day' : 'Days'} · ${n - 1} ${n - 1 === 1 ? 'Night' : 'Nights'}` : '';
  };
  const datesChanged = () => {
    if (arrival() && departure() && departure() < arrival()) f.elements.wl_to.value = arrival();
    if (arrival() && departure()) S.dur = diff(arrival(), departure()) + 1;
    paintDur();
  };
  const pickDuration = (n) => {
    S.dur = S.dur === n && !(arrival() && departure()) ? null : n;
    if (S.dur) { if (!arrival()) f.elements.wl_from.value = ymd(new Date(Date.now() + 864e5)); f.elements.wl_to.value = addDays(arrival(), S.dur - 1); }
    paintDur();
  };

  // ---------- party steppers ----------
  const paintParty = () => {
    f.querySelectorAll('.wl-step').forEach((el) => { const k = el.dataset.step; el.querySelector('output').textContent = S[k]; el.querySelector('[data-d="-1"]').disabled = S[k] <= +el.dataset.min; });
    const fold = $('#wl-ages-fold'); fold.classList.toggle('open', S.kids > 0); fold.inert = S.kids === 0;
  };

  // ---------- fixed anchors (by calendar date) ----------
  const tripDays = () => {
    if (!(arrival() && departure() && departure() >= arrival())) return [];
    const out = [], n = Math.min(diff(arrival(), departure()) + 1, 30);
    for (let i = 0; i < n; i++) out.push({ date: addDays(arrival(), i), role: i === 0 ? 'Arrival' : i === n - 1 ? 'Departure' : '' });
    return out;
  };
  const dayOptions = () => {
    const sel = $('#wl_a_day'), cur = sel.value, ds = tripDays();
    sel.innerHTML = ds.length ? ds.map((d) => `<option value="${esc(d.date)}">${esc(dateLabel(d.date))}${d.role ? ` (${d.role})` : ''}</option>`).join('') : '<option value="">Set trip dates first</option>';
    sel.value = ds.some((d) => d.date === cur) ? cur : (ds[0]?.date || '');
  };
  const paintAnchors = () => {
    $('#wl-achips').innerHTML = S.anchors.map((a, i) => `<span class="wl-ach"><span class="tnum">${esc(dateLabel(a.date))} · ${esc(a.time)}</span> — ${esc(a.activity)}<button type="button" class="wl-ax" data-ax="${i}" aria-label="Remove ${esc(a.activity)}">×</button></span>`).join('');
  };
  const addAnchor = () => {
    const act = val('wl_a_act').replace(/^\s*\d{1,2}[:.]\d{2}\s*[-–—]?\s*/, '').slice(0, 120), t = normTime(val('wl_a_time')), date = $('#wl_a_day').value;
    if (!date) { toast('Set arrival and departure dates first'); $('[data-pick="from"]').focus(); return; }
    if (!act) { $('#wl_a_act').focus(); return; }
    if (!t) { toast('Add a time, e.g. 11:00'); $('#f-wl_a_time').focus(); return; }
    S.anchors.push({ date, time: t, activity: act });
    S.anchors.sort((x, y) => x.date.localeCompare(y.date) || x.time.localeCompare(y.time));
    f.elements.wl_a_act.value = ''; f.elements.wl_a_time.value = '';
    paintAnchors(); paintFlow(); $('#wl_a_act').focus(); trig(`New fixed anchor on ${dateLabel(date)} at ${t}: ${act}`); schedule();
  };

  // ---------- live trip flow (instant, no network) ----------
  // ---------- one plan for the flow, the Gamma proposal and the Live Link ----------
  const hasCyr = (t) => /[А-Яа-яЁё]/.test(String(t || ''));
  const fallbackTitle = (cat) => ({ 'Spa & Wellness': 'Spa treatment', Dining: 'Dining', Transport: 'Private transfer', Accommodation: 'Hotel service', 'Health & Fitness': 'Wellness session' })[cat] || 'Planned activity';
  const roleOf = (cat) => (cat === 'Spa & Wellness' || cat === 'Health & Fitness' ? 'spa' : cat === 'Dining' ? 'dining' : cat === 'Transport' ? 'transfer' : cat === 'Accommodation' ? 'checkin' : 'activity');
  const placeIncluded = (items) => {
    const taken = items.map((v) => ({ d: v.date, m: mins(v.time) })), out = [];
    const free = (d, m) => taken.every((x) => x.d !== d || Math.abs(x.m - m) >= 90);
    const ds = tripDays().map((x) => x.date), first = ds[0], lastD = ds[ds.length - 1], arrM = arrT() ? mins(arrT()) : null, depM = depT() ? mins(depT()) : null;
    if (!first) return out;
    const SLOTS = { dining: [1170, 1230, 780], wellness: [990, 660, 1080], culture: [660, 900, 990, 600] };
    const slot = (kind, want) => {
      const pick = ds.includes(want) ? want : '';
      if ((kind === 'bridge' || kind === 'touch') && (!pick || pick === first)) {
        let m = kind === 'bridge' ? Math.min(Math.max((arrM ?? 540) + 30, 540), 810) : (arrM !== null && (arrM >= 900 || early()) ? arrM + 45 : 900);
        for (let k = 0; k < 5 && !free(first, m); k++) m += 60;
        return [first, m];
      }
      const slots = SLOTS[kind] || [990, 1170, 660, 840];
      const ok = (d, m) => !(d === first && arrM !== null && m < arrM + 60) && !(d === lastD && depM !== null && m > depM - 240) && free(d, m);
      const order = pick ? [pick] : ds.slice(first === lastD ? 0 : 1).concat(first === lastD ? [] : [first]);
      for (const d of order) for (const m of slots) if (ok(d, m)) return [d, m];
      if (pick) { for (let m = 540; m <= 1260; m += 30) if (ok(pick, m)) return [pick, m]; return [pick, slots[0]]; }
      return [first, 1020];
    };
    for (const x of S.cur.items.filter((y) => S.cur.included.has(y.id))) {
      if (hasCyr(`${x.title}${x.why}${x.venueName}`)) continue;
      const own = ds.includes(S.cur.day[x.id]) && S.cur.time[x.id]; // the concierge's chosen slot on the card wins
      const [d, m] = own ? [S.cur.day[x.id], mins(S.cur.time[x.id])] : slot(x.kind, S.cur.day[x.id]); taken.push({ d, m }); out.push({ x, date: d, time: fmtT(m) });
    }
    return out;
  };
  // anchors + stated bookings + ✓ Included suggestions, each with a date, time and role (useOut adds what the Gamma call extracted)
  const buildPlan = (useOut) => {
    const items = new Map();
    if (useOut && S.out) for (const i of (S.out.confirmedBookings || [])) items.set(`${i.date}|${i.time}|${i.title.toLowerCase()}`, { kind: 'booked', date: i.date, time: i.time, title: i.title, category: i.category, venueName: i.venueName, address: i.address, guestNotes: i.guestNotes, role: roleOf(i.category) });
    for (const a of S.anchors) {
      for (const [k, v] of items) if (v.date === a.date && v.time === a.time) items.delete(k);
      const en = useOut && S.out ? (S.out.anchorsEnglish || []).find((x) => x.date === a.date && x.time === a.time)?.en : '', cat = guessCategory(`${en || ''} ${a.activity}`);
      items.set(`${a.date}|${a.time}|${a.activity.toLowerCase()}`, { kind: 'anchor', date: a.date, time: a.time, title: en || (hasCyr(a.activity) && useOut && S.out ? fallbackTitle(cat) : a.activity), category: cat, venueName: '', address: '', guestNotes: '', role: roleOf(cat) });
    }
    for (const p of placeIncluded([...items.values()])) {
      const x = p.x, g = guessCategory(`${x.title} ${x.venueName}`), cat = x.kind === 'touch' && g === 'Accommodation' ? 'Accommodation' : ({ touch: 'Other', wellness: 'Spa & Wellness', dining: 'Dining', culture: 'Activities' })[x.kind] || (g === 'Other' ? 'Activities' : g);
      items.set(`inc:${x.id}`, { kind: 'included', id: x.id, date: p.date, time: p.time, title: x.title, category: cat, venueName: x.venueName || '', address: x.address || '', guestNotes: x.why, why: x.why, suggestionKind: x.kind, role: x.kind === 'bridge' ? 'bridge' : x.kind === 'touch' ? 'checkin' : roleOf(cat) });
    }
    return items;
  };
  // read-back note under a scheduled item: what the guest said, matched to the item's role (English only: the guest sees it on the portal)
  const noteFor = (role) => {
    const A = (stage, tiers) => entries(stage).filter((en) => en.done && !hasCyr(en.answer) && (!tiers || tiers.includes(en.tier))).map((en) => String(en.answer).trim());
    const generic = (arr) => arr.filter((x) => !/^(no restrictions|see stop-list|not needed|no preference|no transfer needed)$/i.test(x));
    const stop = allergies().filter((x) => !hasCyr(x)), sg = S.signals || {};
    const parts = [];
    const lug = S.luggage ? `Luggage: ${S.luggage}` : '', occ = S.occasion ? `Occasion: ${S.occasion}` : '';
    if (role === 'arrival') parts.push(...A('bridge', [1]), lug, ...generic(A('transfers', [2])), S.kids || S.adults > 1 ? `Party: ${partyText()}` : '');
    else if (role === 'bridge') parts.push(...A('bridge', [2]), early() ? 'Early check-in confirmed' : '');
    else if (role === 'checkin') parts.push(early() ? 'Early check-in confirmed' : 'Standard check-in 15:00–16:00', occ, ...A('bridge', [3, 0]));
    else if (role === 'dining') parts.push(...A('dining', [1]), ...generic(A('dining', [2])), ...A('dining', [3, 0]), occ, stop.length ? `Stop-list: ${stop.join(', ')}` : '');
    else if (role === 'spa') parts.push(...A('wellness', [1]), ...(S.kids > 0 ? A('wellness', [2]) : generic(A('wellness', [2]))), ...A('wellness', [3, 0]));
    else if (role === 'activity') parts.push(...A('culture'), sg.repeatVisit ? 'Repeat visitor: insider favourites' : '', sg.weather && WEATHER[sg.weather] ? WEATHER[sg.weather][1] : '');
    else if (role === 'depart') parts.push(...generic(A('transfers', [1, 3, 0])));
    else if (role === 'transfer') parts.push(...A('bridge', [1]), lug, ...generic(A('transfers', [2])));
    return parts.map((x) => String(x || '').trim()).filter(Boolean).join(' · ').slice(0, 170);
  };
  const buildTripFlowNotes = () => { const m = {}; for (const r of ['arrival', 'bridge', 'checkin', 'dining', 'spa', 'activity', 'depart', 'transfer']) m[r] = noteFor(r); return m; };

  // ---------- per-event transfer: pickup = event start − (drive + VIP buffer) ----------
  const DRIVES = [10, 15, 20, 30, 45], BUFS = [5, 10, 15], XMODES = ['Drop-off', 'Chauffeur waits'];
  const defVehicle = () => { const picked = entries('bridge').filter((en) => en.done && en.tier === 1).flatMap((en) => selOf(en)).find((x) => /mercedes|suv|van/i.test(x) && !/^no transfer/i.test(x)); return picked || lugVehicles()[0] || 'Mercedes S-Class'; };
  const driveFrom = (p) => { const m = /(\d{1,2})\s*(?:min|m)\b[^.]{0,12}(?:drive|by car)/i.exec(`${p.commute_note || ''} ${p.guestNotes || ''}`); const v = m ? +m[1] : 15; return DRIVES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a)); };
  const pickupAt = (time, x) => fmtT(mins(time) - x.drive - x.buf);
  const xferLine = (key, time) => { const x = S.xfer.get(key); return x && time && /^\d\d:\d\d$/.test(time) ? `${pickupAt(time, x)} Pickup · ${x.veh} (${x.drive} min drive + ${x.buf} min buffer · ${x.mode})` : ''; };
  const xferAnswers = () => [...buildPlan(true)].map(([k, it]) => ({ k, it, line: xferLine(k, it.time) })).filter((x) => x.line).map((x) => ({ question: `Timed pickup for ${x.it.title} (${x.it.date} ${x.it.time})`, answer: x.line }));
  const xferHtml = (key, time, role) => {
    if (!/^\d\d:\d\d$/.test(time || '') || role === 'slot' || role === 'arrival' || role === 'depart' || role === 'transfer' || role === 'checkin' || role === 'bridge') return '';
    const saved = S.xfer.get(key), open = S.xo === key, d = S.xd, k = esc(key);
    const chip = (attr, val, label, on) => `<button type="button" class="wl-xc" ${attr}="${esc(val)}" data-xk="${k}" aria-pressed="${on}">${esc(label)}</button>`;
    const line = saved ? `<div class="wl-xl">↳ ${esc(xferLine(key, time))}</div>` : '';
    const acts = open ? '' : `<span class="wl-xa"><button type="button" class="wl-xb" data-xo="${k}">${saved ? 'Edit transfer' : '+ Transfer'}</button>${saved ? `<button type="button" class="wl-xb" data-xx="${k}" aria-label="Remove transfer">×</button>` : ''}</span>`;
    const ed = open && d ? `<div class="wl-xe"><div class="wl-xr"><span>Drive</span>${DRIVES.map((v) => chip('data-xd', v, `${v}m`, d.drive === v)).join('')}</div><div class="wl-xr"><span>Buffer</span>${BUFS.map((v) => chip('data-xb', v, `+${v}m`, d.buf === v)).join('')}</div><div class="wl-xr"><span>Vehicle</span>${[...new Set([d.veh, 'Mercedes S-Class', 'Mercedes V-Class', 'Luxury SUV'])].map((v) => chip('data-xv', v, v, d.veh === v)).join('')}</div><div class="wl-xr"><span>Mode</span>${XMODES.map((v) => chip('data-xm', v, v === 'Chauffeur waits' ? 'Chauffeur waits / Return' : v, d.mode === v)).join('')}</div><div class="wl-xp" aria-live="polite">Pickup at ${esc(pickupAt(time, d))} (${d.drive}m drive + ${d.buf}m buffer)</div><div class="wl-xr"><button type="button" class="wl-xs" data-xs="${k}">Save transfer</button><button type="button" class="wl-xb" data-xcancel="1">Cancel</button></div></div>` : '';
    return `${line}${acts}${ed}`;
  };
  const openWindows = () => { const en = entries('culture').find((e) => e.id === 'culture-c1'); if (!biz() || !en) return []; const sel = selOf(en); return WINDOWS.filter((w) => sel.includes(w.chip)); };
  const flowItems = () => {
    const ds = tripDays(), rows = [], plan = [...buildPlan(true)].map(([key, v]) => ({ ...v, key }));
    ds.forEach((d, i) => {
      const first = i === 0, last = i === ds.length - 1 && ds.length > 1, it = [];
      const suffix = first && last ? '' : first ? (bridge() ? ' · Arrival & Bridge' : ' · Arrival') : last ? ' · Departure' : '';
      if (first) {
        if (arrT()) it.push([arrT(), 'Arrival', 'fixed', 'arrival']);
        if (bridge()) it.push([arrT(), 'Bridge → 15:00 check-in', 'bridge', 'bridge']);
        else if (arrT()) it.push([early() ? arrT() : fmtT(Math.max(mins(arrT()), 15 * 60)), early() ? 'Early check-in' : 'Check-in', 'fixed', 'checkin']);
      }
      for (const p of plan.filter((x) => x.date === d.date)) it.push([p.time, p.title + (p.venueName ? ` · ${p.venueName}` : ''), p.kind === 'included' ? 'inc' : 'anchor', p.role, p.key]);
      for (const w of openWindows()) {
        if ((first && arrT() && mins(arrT()) >= mins(w.to)) || (last && depT() && mins(depT()) - 180 <= mins(w.from))) continue; // window is not available on a travel day
        if (plan.some((x) => x.date === d.date && x.time && mins(x.time) >= mins(w.from) && mins(x.time) <= mins(w.to))) continue; // already filled: the placeholder clears itself
        it.push([w.at, `Open Window · ${w.name} (${w.from} – ${w.to})`, 'slot', 'slot', `${d.date}|${w.at}`]);
      }
      if (last && depT()) { it.push([fmtT(mins(depT()) - 180), 'Airport transfer', 'fixed', 'transfer']); it.push([depT(), 'Departure', 'fixed', 'depart']); }
      else if (last) it.push(['—', 'Departure · time to confirm', 'fixed', 'depart']);
      it.sort((a, c) => String(a[0]).localeCompare(String(c[0])));
      // conflicts: overlaps, too close to landing, colliding with the airport transfer
      const DUR = { dining: 90, spa: 90, activity: 120 }, ev = it.filter((x) => x[2] !== 'slot' && /^\d\d:\d\d$/.test(x[0]) && (x[2] === 'inc' || x[2] === 'anchor')).map((x) => ({ x, a: mins(x[0]), b: mins(x[0]) + (DUR[x[3]] || 60) }));
      for (const e1 of ev) {
        const o = ev.find((e2) => e2 !== e1 && e1.a < e2.b && e2.a < e1.b);
        if (o) e1.x[5] = `Overlaps with ${o.x[1]}`;
        else if (first && arrT() && e1.a < mins(arrT()) + 30) e1.x[5] = `Too close to landing (${arrT()})`;
        else if (last && depT() && e1.b > mins(depT()) - 180) e1.x[5] = `Runs into the airport transfer (${fmtT(mins(depT()) - 180)})`;
      }
      rows.push({ title: `${dateLabel(d.date)}${suffix}`, date: d.date, it });
    });
    return rows;
  };
  // horizontal day track (07:00-24:00): blocks stack into lanes, anchors and included ideas can be dragged to a new time
  const T0 = 7 * 60, T1 = 24 * 60, pct = (m) => Math.max(0, Math.min(100, ((m - T0) / (T1 - T0)) * 100));
  const trackHtml = (r) => {
    // time-only pills have a fixed pixel width: the lane packing assumes the same width in minutes
    const need = Math.ceil(60 / Math.max(280, $('#wl-flow')?.clientWidth || 600) * (T1 - T0)) + 4;
    const arrive = r.it.find((x) => x[2] === 'fixed' && x[3] === 'arrival'), bridgeIt = arrive && r.it.find((x) => x[2] === 'bridge' && x[0] === arrive[0]);
    if (bridgeIt) arrive[1] = `${arrive[1]} · ${bridgeIt[1]}`; // Arrival and its bridge start at the same minute: one pill, not two
    const items = r.it.filter((x) => x !== bridgeIt && /^\d\d:\d\d$/.test(x[0])).map((x) => { const a = mins(x[0]); return { x, a, b: a + need }; }).sort((p, q) => p.a - q.a);
    const lanesEnd = []; items.forEach((i) => { let l = lanesEnd.findIndex((e) => e <= i.a); if (l < 0) { l = lanesEnd.length; lanesEnd.push(0); } lanesEnd[l] = i.b + 8; i.lane = l; });
    const ticks = [8, 12, 16, 20, 24].map((h) => `<i style="left:${pct(h * 60)}%"><b class="tnum">${String(h % 24).padStart(2, '0')}</b></i>`).join('');
    const blocks = items.map(({ x, a, b, lane }) => {
      const [t, l, k, role, key, warn] = x, drag = key && (k === 'inc' || k === 'anchor'), left = pct(a);
      const cls = `wl-tb k-${k}${warn ? ' warn' : ''}${drag ? ' drag' : ''}`, st = `left:min(${left}%, calc(100% - 58px));top:${lane * 34}px`;
      const dot = k === 'slot' ? 'slot' : ({ dining: 'dining', spa: 'spa', activity: 'act' })[role] || (k === 'fixed' || k === 'bridge' ? 'fix' : 'oth');
      const xl = key && drag ? (xferLine(key, t).split(' · ')[0] || '') : '';
      const pd = `data-ptl="${esc(l)}" data-pt="${esc(t)}" data-pk="${esc(k)}" data-pkey="${esc(key || '')}" data-pw="${esc(warn || '')}" data-px="${esc(xl)}"`;
      return k === 'slot' ? `<button type="button" class="${cls}" style="${st}" data-slot="${esc(key)}" ${pd} aria-label="${esc(`Open window ${t}: tap to add`)}"><i class="wl-dot d-${dot}" aria-hidden="true"></i><span class="tnum">${esc(t)}</span></button>`
        : `<button type="button" class="${cls}" style="${st}" ${drag ? `data-tkey="${esc(key)}" data-tdate="${esc(r.date)}" data-tt="${esc(t)}"` : ''} ${pd} aria-label="${esc(`${t} · ${l}${warn ? ' · conflict: ' + warn : ''}`)}"><i class="wl-dot d-${dot}" aria-hidden="true"></i><span class="tnum">${esc(t)}</span></button>`;
    }).join('');
    const gapT = (m) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
    const gaps = items.slice(0, -1).map((p, i) => { const q = items[i + 1], g = q.a - p.a; return g > need ? `<i class="wl-gap" style="left:calc(${pct(p.a)}% + 62px);width:calc(${pct(q.a) - pct(p.a)}% - 66px);top:${p.lane * 34 + 7}px" aria-hidden="true"><em class="wl-gap-p tnum">${gapT(g)} gap · ${esc(p.x[0])} → ${esc(q.x[0])}</em></i>` : ''; }).join('');
    return `<div class="wl-trk" data-date="${esc(r.date)}" style="--lanes:${Math.max(lanesEnd.length, 1)}"><div class="wl-tax" aria-hidden="true">${ticks}</div><div class="wl-tl-lane">${gaps}${blocks}</div><i class="wl-scrub" aria-hidden="true"><b class="tnum"></b></i></div>`;
  };
  const moveItem = (key, date, to) => {
    if (key.startsWith('inc:')) { const id = key.slice(4); S.cur.day[id] = date; S.cur.time[id] = to; S.cur.tEdited.add(id); return true; }
    const i = S.anchors.findIndex((a) => `${a.date}|${a.time}|${a.activity.toLowerCase()}` === key);
    if (i < 0) return false; S.anchors[i].time = to; S.anchors.sort((x, y) => x.date.localeCompare(y.date) || x.time.localeCompare(y.time)); paintAnchors(); return true;
  };
  const paintReady = () => {
    const el = $('#wl-ready'); if (!el) return;
    const done = (k) => entries(k).some((en) => en.done);
    const checks = [['Destination', !!val('wl_dest'), 'dest'], ['Trip dates', !!(arrival() && departure()), 'dates'], ['Goal', !!(val('wl_goal') || S.tags.size), 'goal'], ['Arrival time', !!arrT(), 'arr'], ['Hotel', !!S.hotel, 'hotel'], ['Luggage', !!S.luggage, 'lug'], ['Stop-list', !!(clientId() || allergies().length), 'stop'],
      ...STAGES.map((x) => [x.short, done(x.key), `stage:${x.key}`]), ['Curated picks', S.cur.included.size > 0, 'cur']];
    const ok = checks.filter((c) => c[1]).length, p = Math.round((ok / checks.length) * 100), miss = checks.filter((c) => !c[1]);
    el.style.setProperty('--p', p);
    const RC = 109.96, prevOff = el.querySelector('.wl-ring .rv')?.style.strokeDashoffset; // the ring is rebuilt on every repaint: start from the old value and glide to the new one
    el.innerHTML = `<div class="wl-ring" role="img" aria-label="${p}% ready"><svg viewBox="0 0 40 40" aria-hidden="true"><circle class="rt" cx="20" cy="20" r="17.5"/><circle class="rv" cx="20" cy="20" r="17.5" style="stroke-dashoffset:${prevOff || RC}"/></svg></div><div class="wl-rdy"><span class="wl-rdt">Call readiness · <span class="tnum">${ok}/${checks.length}</span></span>${miss.length ? `<span class="wl-rdm">${miss.slice(0, 4).map((c) => `<button type="button" data-ready="${esc(c[2])}">○ ${esc(c[0])}</button>`).join('')}${miss.length > 4 ? `<small class="tnum">+${miss.length - 4}</small>` : ''}</span>` : '<span class="wl-rdm ok">All set — generate when you are ready ✦</span>'}</div>`;
    { const rv = el.querySelector('.rv'); requestAnimationFrame(() => { if (rv) rv.style.strokeDashoffset = String(RC * (1 - p / 100)); }); }
  };
  // ---------- ✦ Analyze: Jarvis audit of the live trip flow (timing risks, clashes, enhancements) ----------
  const auditBody = () => {
    const tl = flowItems().map((r) => ({ date: r.date, label: r.title, items: r.it.filter((x) => x[2] !== 'slot').map((x) => ({ time: x[0], what: x[1], kind: x[2], note: x[5] || '' })), openWindows: r.it.filter((x) => x[2] === 'slot').map((x) => x[1]) }));
    const approved = [...buildPlan(false).values()].filter((x) => x.kind === 'included').map((x) => ({ kind: x.suggestionKind, title: x.title, venueName: x.venueName, date: x.date, time: x.time }));
    const { guestName, ...rest } = payload(); // the guest's name never leaves the browser
    return { ...rest, kind: 'analyze', timeline: tl, weatherByDate: Object.fromEntries(Object.entries(S.wx || {}).map(([d, w]) => [d, { condition: WX(w.c)[1].split(' · ')[0], tempMaxC: w.t }])), approvedSuggestions: approved, attachedTransfers: xferAnswers().map((x) => x.answer), openWindows: openWindows().map((w) => `${w.name} (${w.from} – ${w.to})`), injuriesOrSensitivities: ansOf('wellness', 2), interests: interestsCtx() };
  };
  const paintAudit = () => {
    const box = f.querySelector('#wl-audit'), a = S.an; if (!box) return;
    if (!a.res && !a.err) { box.innerHTML = ''; return; }
    if (a.err) { box.innerHTML = `<p class="wl-au-err" role="alert">${esc(a.err)}</p>`; return; }
    const r = a.res, cs = r.conflicts.slice(0, 3), es = r.enhancements.slice(0, 3), n = cs.length, min = !!a.min;
    // compact strip: counts + one-line rows (conflicts, then tips) pinned above Track; tap a row to read it in full
    box.innerHTML = `<div class="wl-au ${r.status === 'clear' ? 'ok' : 'bad'}${min ? ' min' : ''}"><div class="wl-au-h"><span class="wl-au-k">${n ? `<span class="wl-ap w">⚠ ${n}</span>` : '<span class="wl-ap g">✓ Clear</span>'}${es.length ? `<span class="wl-ap g">✦ ${es.length}</span>` : ''}</span><span class="tnum">${esc(a.at)}</span><button type="button" class="wl-au-t" data-au-toggle aria-expanded="${!min}" aria-label="${min ? 'Show audit' : 'Collapse audit'}">${min ? '▾' : '▴'}</button></div>
      ${min ? '' : `${n ? `<ul class="wl-au-r wl-au-c">${cs.map((c) => `<li class="${c.severity}" tabindex="0" title="${esc(`${c.title}: ${c.detail}`)}"><i aria-hidden="true">⚠</i><b>${esc(c.title)}</b><span>${esc(c.detail)}</span></li>`).join('')}</ul>` : ''}${es.length ? `<ul class="wl-au-r wl-au-e">${es.map((e) => `<li tabindex="0" title="${esc(`${e.slot}: ${e.suggestion}`)}"><i aria-hidden="true">✦</i><b>${esc(e.slot)}</b><span>${esc(e.suggestion)}</span></li>`).join('')}</ul>` : ''}`}</div>`;
  };
  const runAnalyze = async () => {
    const a = S.an; if (a.busy) return;
    if (!val('wl_dest') || !arrival() || !departure()) { toast('Add a destination and trip dates first'); return; }
    a.busy = true; a.err = ''; setAnalyzeUI(); const ctrl = new AbortController(); a.ctrl = ctrl;
    try { a.res = await api('wellness-analyze', auditBody(), { signal: ctrl.signal }); a.at = hm(); }
    catch (e) { if (e?.name === 'AbortError') return; a.res = null; a.err = e?.message === 'rate_limited' ? 'Gemini limit reached. Try again in a moment.' : 'Could not run the audit. Tap ✦ Analyze to retry.'; }
    finally { a.busy = false; setAnalyzeUI(); paintAudit(); }
  };
  // ---------- daily forecast for the Track day headers (Open-Meteo, keyless; cached in sessionStorage; silent when out of range or offline) ----------
  const WX = (c) => (c === 0 ? ['☀️', 'Clear sky · ideal for terrace or yacht'] : c <= 2 ? ['⛅', 'Partly cloudy · comfortable outdoors'] : c === 3 ? ['☁️', 'Overcast · good for museums and walks']
    : c === 45 || c === 48 ? ['🌫', 'Fog · allow extra transfer time'] : c >= 95 ? ['⛈', 'Storm · keep it indoors'] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['❄️', 'Snow · plan indoor, allow extra transfer time']
    : (c >= 51 && c <= 57) ? ['🌦', 'Drizzle · bring cover for outdoor plans'] : (c >= 61 && c <= 67) || (c >= 80 && c <= 82) ? ['🌧', 'Rain · favour indoor plans'] : ['⛅', 'Mixed weather']);
  const wxBadge = (date) => { const w = S.wx && S.wx[date]; if (!w) return ''; const [ic, tip] = WX(w.c); return `<span class="wl-wx tnum" title="${esc(tip)}" aria-label="${esc(`${tip}, ${w.t} degrees`)}">${ic} ${w.t}°</span>`; };
  let wxTimer = 0;
  const wxSync = () => {
    clearTimeout(wxTimer);
    const dest = val('wl_dest').trim(), a = arrival(), z = departure(), key = `${dest}|${a}|${z}`;
    if (S.wxKey === key) return;
    S.wxKey = key; S.wx = null;
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), from = a > day(0) ? a : day(0), to = z < day(15) ? z : day(15);
    if (!dest || !a || !z || from > to) return; // no dates, or the trip is beyond the 16-day forecast window: no badge
    const ck = `wl_wx:${key}`;
    try { const hit = sessionStorage.getItem(ck); if (hit) { S.wx = JSON.parse(hit); return; } } catch { /* ignore */ }
    wxTimer = setTimeout(async () => {
      let out = {};
      try {
        const g = await lookupEn(dest);
        if (g) {
          const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&daily=weathercode,temperature_2m_max&timezone=auto&start_date=${from}&end_date=${to}`);
          const j = r.ok ? await r.json() : null, d = j?.daily;
          (d?.time || []).forEach((t, i) => { const c = d.weathercode?.[i], x = d.temperature_2m_max?.[i]; if (Number.isFinite(c) && Number.isFinite(x)) out[t] = { c, t: Math.round(x) }; });
        }
      } catch { /* silent */ }
      if (S.wxKey !== key) return;
      try { sessionStorage.setItem(ck, JSON.stringify(out)); } catch { /* ignore */ }
      S.wx = out; if (Object.keys(out).length) paintFlow();
    }, 500);
  };
  const paintFlow = () => {
    const rows = flowItems(), box = $('#wl-flow'); wxSync();
    $('#wl-range').textContent = arrival() && departure() ? `${longDate(arrival())} → ${longDate(departure())}` : '';
    const goal = [val('wl_goal'), ...S.tags].filter(Boolean).join(' · '), notes = val('wl_notes'), caps = answered().length;
    const extra = [`<li class="wl-fx"><b>Party</b><span>${esc(partyText())}</span></li>`, S.occasion && `<li class="wl-fx"><b>Occasion</b><span>${esc(S.occasion)}</span></li>`, S.hotel && `<li class="wl-fx"><b>Hotel</b><span>${S.hotel === 'need' ? 'Recommendations needed' : esc(hotelFull() || 'Already booked')}</span></li>`, goal && `<li class="wl-fx"><b>Goal</b><span>${esc(goal.slice(0, 120))}</span></li>`, notes && `<li class="wl-fx"><b>Notes</b><span>${esc(notes.slice(0, 120))}${notes.length > 120 ? '…' : ''}</span></li>`, caps && `<li class="wl-fx"><b>Captured</b><span class="tnum">${caps} preference${caps === 1 ? '' : 's'}</span></li>`].filter(Boolean).join('');
    hidePop(); saveDraft(); paintReady();
    const notes2 = buildTripFlowNotes();
    box.innerHTML = rows.length ? `<div class="wl-fvt" role="group" aria-label="Timeline view"><button type="button" data-fview="list" aria-pressed="${S.flowView === 'list'}">List</button><button type="button" data-fview="track" aria-pressed="${S.flowView === 'track'}">Track</button></div><ol class="wl-days">${rows.map((r) => `<li class="wl-day"><b class="wl-dt">${esc(r.title)}${wxBadge(r.date)}</b>${r.it.length ? (S.flowView === 'track' ? trackHtml(r) : `<ul>${r.it.map(([t, l, k, role, key, warn]) => k === 'slot' ? `<li class="k-slot"><button type="button" class="wl-slot" data-slot="${esc(key)}"><span class="wl-slt">✦ ${esc(l)}</span><small>Suggested booking: ${esc(t)} · allows 25m transfer buffer — tap to add</small></button></li>` : `<li class="k-${k}"><span class="tnum">${esc(t)}</span><span class="wl-fl"><span class="wl-flt">${esc(l)}${warn ? `<i class="wl-wn" title="${esc(warn)}" aria-label="Conflict: ${esc(warn)}">⚠</i>` : ''}</span>${warn ? `<div class="wl-wnt">${esc(warn)}</div>` : ''}${notes2[role] ? `<div class="wl-flow-note">↳ ${esc(notes2[role])}</div>` : ''}${key ? xferHtml(key, t, role) : ''}</span></li>`).join('')}</ul>`) : ''}</li>`).join('')}</ol><ul class="wl-fxs">${extra}</ul>` : `<p class="wl-empty">${esc(T.flowEmpty)}</p><ul class="wl-fxs">${extra}</ul>`;
    const ec = $('#wl-ecbar'), need = bridge();
    ec.classList.toggle('need', need); ec.classList.toggle('on', early());
    $('#wl-ect').textContent = early() ? 'Early check-in confirmed · straight to the suite' : need ? `Lands ${arrT()} · pre-check-in bridge until 15:00` : 'Standard check-in 15:00–16:00';
  };

  // ---------- signals from the notes ----------
  const paintSignals = () => {
    const s = S.signals, pills = [];
    if (s) {
      if (s.weather && WEATHER[s.weather]) pills.push(`<span class="wl-sg weather">${WEATHER[s.weather][0]} ${WEATHER[s.weather][1]}</span>`);
      if (s.repeatVisit) pills.push('<span class="wl-sg">🏛 Repeat visitor</span>');
      (s.music || []).forEach((x) => pills.push(`<span class="wl-sg">🎵 ${esc(x)}</span>`));
      (s.dishes || []).forEach((x) => pills.push(`<span class="wl-sg">🍽 ${esc(x)}</span>`));
      (s.drinks || []).forEach((x) => pills.push(`<span class="wl-sg">🥂 ${esc(x)}</span>`));
    }
    $('#wl-signals').innerHTML = pills.join('');
  };

  // ---------- guest dossier ----------
  const paintDossier = () => {
    const c = byId('clients', clientId());
    const bits = c ? [['⚠', c.allergies], ['🥗', c.diet], ['🩺', c.health], ['❤️', c.likes], ['🚫', c.dislikes]].filter(([, a]) => (a || []).length) : [];
    $('#wl-dossier').innerHTML = bits.length ? bits.map(([i, a]) => `<span class="wl-d" title="${esc(a.join(', '))}">${i} ${esc(a.slice(0, 2).join(', '))}${a.length > 2 ? ` +${a.length - 2}` : ''}</span>`).join('') : '';
  };
  const hydrateAllergies = () => {
    const c = byId('clients', clientId()), box = $('[data-chips]'), inp = box.querySelector('.chip-in');
    box.querySelectorAll('.chip').forEach((x) => x.remove());
    for (const a of (c?.allergies || [])) { inp.value = a; inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }
  };
  const setStatus = (st, text) => { S.status = st; const el = $('#wl-sync'); el.dataset.s = st; el.querySelector('span').textContent = text || ''; };

  // ---------- 5-stage stepper: 3 progressively deeper questions per stage + own Q&A + captured shelf ----------
  const trig = (x) => { if (!S.trigger.includes(x)) S.trigger = [S.trigger, x].filter(Boolean).join('; ').slice(-400); };
  // hotel name is always anchored to the trip city so distances and neighbourhoods resolve correctly
  const hotelFull = () => { const h = S.hotel === 'booked' ? S.hotelName.trim().slice(0, 80) : '', d = val('wl_dest'); return h && d && !h.toLowerCase().includes(d.toLowerCase()) ? `${h}, ${d}` : h; };
  const biz = () => S.occasion === 'Business + Rest';
  const payload = () => ({
    client_id: clientId(), guestName: val('wl_guest'), destination: val('wl_dest'), durationDays: days(), dateRange: { from: arrival(), to: departure() },
    arrivalTime: arrT(), departureTime: depT(), earlyCheckInConfirmed: early(), goalText: val('wl_goal'), wellnessGoals: [...S.tags], party: party(), occasion: S.occasion, hotelStatus: S.hotel, hotelName: hotelFull(), favoriteRestaurants: S.favRest.trim().slice(0, 160), luggage: S.luggage,
    pet: petInfo()?.kind || null, allergies: allergies(), currentNotes: val('wl_notes'), liveNotes: val('wl_notes'), fixedAnchors: S.anchors,
  });
  // Q1 and Q2 of every stage are fixed and local: 0 ms, never replaced by a network response
  // luggage-aware vehicle sizing: highlight (never force) the class that fits the party and the bags
  const lugVehicles = () => {
    const l = S.luggage, pax = S.adults + S.kids;
    if (l === 'Carry-on only') return pax <= 2 ? ['Mercedes S-Class'] : ['Mercedes V-Class'];
    if (l === '2–3 large suitcases') return ['Mercedes V-Class', 'Luxury SUV'];
    if (l === '4+ bags / stroller or gear') return ['Mercedes V-Class', 'S-Class + luggage van'];
    return [];
  };
  const vehicleChips = () => ['Mercedes S-Class', 'Mercedes V-Class', 'Luxury SUV', ...(S.luggage === '4+ bags / stroller or gear' ? ['S-Class + luggage van'] : []), 'Airport Fast-Track', 'No transfer needed'];
  const EXCLUSIVE = /^(no transfer needed|not needed|no preference|no restrictions|light \/ skip spa|thermal lounge is plenty|pure rest — skip sightseeing|pure rest — no sightseeing|no injuries — full-body reset)$/i;
  const ansOf = (k, tier) => entries(k).find((en) => en.tier === tier && !en.custom && en.done)?.answer || '';
  const coreQs = (k) => {
    const kids = S.kids > 0, dep = depT(), depDay = departure() ? dateLabel(departure()) : 'your departure day';
    const thermal = /thermal/i.test(ansOf('bridge', 2)); // Stage 1 bridge choice shapes the Stage 3 spa question
    return ({
      bridge: [
        ['Would you like a private chauffeur waiting at arrivals, and which vehicle class?', vehicleChips()],
        S.hotel === 'need' ? ['Since your hotel is still open, what kind of stay feels right for your first night?', ['Boutique & quiet', 'Grand palace hotel', 'Resort with spa']]
          : bridge() ? [`Since you land at ${arrT()} before 15:00 check-in, how would you like to ease into the city?`, ['Thermal lounge & breakfast', 'Scenic chauffeur orientation', 'Request early check-in']]
          : ['Would you like to head straight to the hotel to unwind, or stop first?', ['Straight to hotel', 'Light café stop', 'Direct to dinner']],
      ],
      culture: biz() ? [
        ['Where are your main open windows around meetings?', WINDOWS.map((w) => w.chip)],
        ['Between meetings, what would make your day effortless?', ['Executive lounge / quiet workspace', 'Chauffeur on standby', 'Short 45-min walk / reset', 'Private shopping / gift sourcing', 'Pure rest — no sightseeing']],
      ] : [
        ['How many curated experiences per day feel ideal for your energy?', ['1 unhurried highlight/day', '2 balanced/day', 'Flexible & spontaneous']],
        [`Beyond relaxation, what draws you most to ${val('wl_dest') || 'the city'}?`, ['Private art & museums', 'Architecture & hidden quarters', 'Boutique shopping / ateliers', 'Pure rest — skip sightseeing']],
      ],
      wellness: [
        [thermal ? 'Building on your arrival thermal lounge, which treatment would restore you most?' : 'Which wellness modality would restore you most during this stay?', ['Deep-tissue / sports massage', 'Thermal / hammam & sauna', 'Jet-lag / lymphatic recovery', 'In-room treatment']],
        ['Any specific areas of tension, injuries, or sensitivities the therapist should know about?', ['Neck & shoulders', 'Lower back', 'Jet-lag / legs & feet', 'No injuries — full-body reset', 'Sensitive skin / pregnancy / medical note', ...(kids ? ['Kids’ care during treatments'] : [])]],
      ],
      dining: [
        biz() ? ['What dining format do you need — client hosting, quiet solo evenings, or both?', ['Private Dining Room / discreet table', 'High-energy client hosting (Zuma vibe)', 'Quiet solo / in-room dining', 'Seamless pre-settled bill']]
          : ['What restaurant atmosphere and format suits you best on this trip?', ['High-energy luxury (Zuma / Nobu vibe)', 'Michelin / fine dining', 'Intimate hidden gem', 'Refined local classics', 'Light & wellness-forward']],
        ['What cuisines or culinary styles are you most drawn to right now?', ['Contemporary Japanese / Asian', 'Mediterranean / fresh seafood', 'Modern European / French', 'Prime grill / steakhouse', 'Plant-forward / clean wellness']],
      ],
      transfers: [
        !dep ? [`Do you have a preferred departure window on ${depDay}, and should we request a late check-out?`, ['Request late check-out', 'Afternoon flight', 'Evening flight']]
          : mins(dep) >= 17 * 60 ? [`With your ${dep} flight, would a late check-out keep the suite yours until the airport transfer?`, ['Request late check-out', 'Standard check-out + luggage storage', 'Not needed']]
          : [`With your ${dep} flight, how should we make your departure day effortless?`, ['Express check-out the night before', 'Breakfast box for the road', `Chauffeur + Fast Track at ${fmtT(mins(dep) - 180)}`]],
        ['Shall we arrange your private airport transfer, plus Fast Track or VIP lounge?', ['Chauffeur + Fast Track', 'Chauffeur only', 'No transfer needed']],
      ],
    })[k];
  };
  // ---------- pet: a note like "travelling with a dog" adds one pet-specific question to every stage ----------
  const petInfo = () => { const k = `${val('wl_notes')}\u0001${val('wl_goal')}\u0001${S.petManual}`; if (S.petMemo?.k !== k) S.petMemo = { k, v: petOf([val('wl_notes'), val('wl_goal')].join(' . ')) || (S.petManual ? { kind: S.petManual, word: S.petManual } : null) }; return S.petMemo.v; }; // memo: petOf runs the typo fixer over the whole note
  const petQ = (k) => {
    const p = petInfo(); if (!p) return null; const w = p.word, cat = p.kind === 'cat', Cap = w[0].toUpperCase() + w.slice(1);
    return ({
      bridge: [`Where will your ${w} sleep, and what should be ready in the room?`, [cat ? 'Cosy bed & litter tray' : 'Pet bed & blanket', 'Bowls & fresh water', 'Quiet room, no adjoining noise', 'Confirm hotel pet policy']],
      culture: [`Where should your ${w} join you on outings?`, [cat ? 'Stays at the hotel' : 'Dog-friendly parks', 'Pet-friendly terraces', `${cat ? 'Cat' : 'Pet'}-sitter while we tour`, 'Walk before breakfast']],
      wellness: [`Who looks after your ${w} during spa time?`, ['In-room pet-sitter', 'Hotel pet concierge', 'Pet spa & grooming', `${Cap} joins in the room`]],
      dining: [`What should your ${w}’s meals look like?`, ['Usual food, bowls ready', 'Fresh gourmet bowl', 'Special diet or allergies', 'Pet-friendly restaurant table']],
      transfers: [`How should we plan your ${w}’s journey home?`, ['Vet papers & health certificate', 'Pet-friendly chauffeur', 'Airline crate & cabin check', 'Pet-friendly late check-out']],
    })[k];
  };
  const ensureCore = (k) => {
    coreQs(k).forEach(([text, chips], i) => {
      const id = `${k}-c${i + 1}`; let en = entries(k).find((e) => e.id === id);
      if (!en) { en = { id, tier: i + 1, core: true, text, chips, contextTag: '', answer: '', done: false }; entries(k).push(en); }
      else if (!en.done) { en.text = text; en.chips = chips; } // pure local re-interpolation (times, kids), never from the network
    });
    const pq = petQ(k), pid = `${k}-pet`, list = entries(k), pe = list.find((e) => e.id === pid);
    if (pq && !pe) list.push({ id: pid, tier: 4, pet: true, core: true, text: pq[0], chips: pq[1], contextTag: 'RE: PET', answer: '', done: false });
    else if (pq && !pe.done) { pe.text = pq[0]; pe.chips = pq[1]; }
    else if (!pq && pe && !pe.done) list.splice(list.indexOf(pe), 1);
  };
  const std = (k) => { ensureCore(k); return entries(k).filter((en) => !en.custom).sort((a, b) => a.tier - b.tier); };
  const q3Of = (k) => entries(k).find((en) => en.tier === 3 && !en.custom);
  const coreDone = (k) => [1, 2].every((n) => std(k).some((en) => en.tier === n && en.done)); // Q3 fires only when BOTH Q1 and Q2 are answered
  const paintStepper = () => {
    $('#wl-stepper').innerHTML = hasBrief() ? STAGES.map((x, i) => {
      const st = S.steps[x.key], cls = st.state === 'done' ? (x.key === S.active ? 'done on' : 'done') : st.state === 'skipped' ? 'skip' : x.key === S.active ? 'on' : '';
      return `<button type="button" class="wl-st ${cls}" data-stage="${x.key}"${x.key === S.active ? ' aria-current="step"' : ''}><i aria-hidden="true">${st.state === 'done' ? '✓' : i + 1}</i><span>${x.short}</span>${st.state !== 'done' && S.drAll?.[x.key]?.size ? `<b class="wl-stn tnum" aria-label="${S.drAll[x.key].size} heard in notes">${S.drAll[x.key].size}</b>` : ''}</button>`;
    }).join('') : '';
  };
  const selOf = (en) => (en.sel && en.sel.length ? en.sel : String(en.answer || '').split(' · ').map((x) => x.trim()).filter((x) => (en.chips || []).includes(x)));
  const noteOf = (en) => (en.note !== undefined ? en.note : String(en.answer || '').split(' · ').map((x) => x.trim()).filter((x) => x && !(en.chips || []).includes(x)).join(' · '));
  const extras = (en) => {
    if (en.id === 'bridge-c1') {
      const rec = lugVehicles();
      return `<div class="wl-sub"><span class="wl-subl">Luggage</span><div class="wq-chips" role="group" aria-label="Luggage">${['Carry-on only', '2–3 large suitcases', '4+ bags / stroller or gear'].map((c) => `<button type="button" class="wq-c sm" data-lug="${esc(c)}" aria-pressed="${S.luggage === c}">${esc(c)}</button>`).join('')}</div>${rec.length ? `<small class="wl-rec">Recommended for luggage comfort: ${esc(rec.join(' or '))}</small>` : ''}</div>`;
    }
    if (en.id === 'bridge-c2') return `<div class="wl-sub"><span class="wl-subl">Hotel</span><div class="wq-chips" role="group" aria-label="Hotel status">${[['booked', 'Hotel already booked'], ['need', 'Need hotel recommendations']].map(([v, l]) => `<button type="button" class="wq-c sm" data-hotel="${v}" aria-pressed="${S.hotel === v}">${l}</button>`).join('')}</div>${S.hotel === 'booked' ? `<input type="text" class="wl-hn" id="wl_hotelname" maxlength="80" autocomplete="off" placeholder="Hotel name or neighbourhood" aria-label="Hotel name or neighbourhood" value="${esc(S.hotelName)}">` : ''}</div>`;
    if (en.id === 'dining-c2') { const st = allergies().filter((x) => !hasCyr(x)); return `<div class="wl-stopbar"><b>Stop-list confirmed ✓</b><span>${st.length ? esc(st.join(', ')) : 'None recorded'}</span></div><input type="text" class="wl-hn" id="wl_favrest" maxlength="160" autocomplete="off" placeholder="e.g. Zuma, LPM, Cipriani — calibrates vibe &amp; Curate" aria-label="Favorite benchmark restaurants (optional)" value="${esc(S.favRest)}"><small class="wl-rec">Favorite benchmark restaurants (optional)</small>`; }
    return '';
  };
  // soft hints: chips the call so far points to get a dashed emerald ring (never auto-selected)
  const hintFor = (chip) => {
    const sg = S.signals || {}, txt = `${val('wl_notes')} ${val('wl_goal')} ${[...S.tags].join(' ')} ${[...(sg.dishes || []), ...(sg.drinks || []), ...(sg.music || [])].join(' ')} ${S.occasion}`.toLowerCase();
    if (!txt.trim() && !sg.repeatVisit && !sg.weather) return false;
    { const hk = heardKeys(); for (const k of chipKeys(chip)) if (hk.has(k)) return true; }
    if (HINTS.some(([r, c]) => r.test(txt) && c.test(chip))) return true;
    if (sg.repeatVisit && /hidden|insider/i.test(chip)) return true;
    return (sg.weather === 'rain' || sg.weather === 'cold') && /thermal|in-room|pure rest/i.test(chip);
  };
  // ---------- notes → draft answers in the Stage card: local rules at once, Gemini (stageDrafts) on top; nothing counts until tapped ----------
  const draftQs = (k) => std(k).filter((en) => !en.custom).map((en) => ({ id: en.id, chips: (en.chips || []).slice(0, en.id === 'bridge-c1' ? 8 : 6), sel: selOf(en), done: en.done }));
  const localOf = (k) => (k ? localDrafts(draftQs(k), `${val('wl_notes')}\n${val('wl_goal')}`, S.drNo) : new Map()); // only what the notes literally say (bulk confirm uses this alone)
  const draftsOf = (k) => (k ? mergeDrafts(localOf(k), S.drAI, draftQs(k), S.drNo) : new Map());
  const snapQs = (ids) => ids.map((id) => find(id)[1]).filter(Boolean).map((en) => ({ en, v: { answer: en.answer, sel: en.sel, note: en.note, done: en.done } }));
  const undoQs = (sn) => { sn.forEach(({ en, v }) => Object.assign(en, v)); paintQs(); paintFlow(); saveDraft(); };
  const useDraft = (id, quiet, dd) => {
    const [x, en] = find(id); if (!en) return null; const d = dd || draftsOf(x.key).get(id); if (!d) return null;
    const sel = selOf(en), note = noteOf(en); en.sel = applyDraft(sel, d.chips, EXCLUSIVE); en.note = d.note && !note.toLowerCase().includes(d.note.toLowerCase()) ? [note, d.note].filter(Boolean).join(' · ').slice(0, 200) : note; compose(en);
    if (!quiet) afterAnswer(x, en); return en;
  };
  const drafRow = (en, d) => `<div class="wl-drf"><span class="wl-drq">✦ ${d.src === 'ai' ? 'Jarvis heard' : 'From notes'}${d.quote ? `: <q>${esc(d.quote)}</q>` : ''} <span class="wl-drc">→ ${esc([...d.chips, d.note && `“${d.note}”`].filter(Boolean).join(' · '))}</span></span><button type="button" class="wl-drok" data-drf-ok="${esc(en.id)}" aria-label="Use: ${esc([...d.chips, d.note].filter(Boolean).join(', '))}">✓ Use</button><button type="button" class="wl-drno" data-drf-no="${esc(en.id)}" aria-label="Dismiss the suggestion from notes">×</button></div>`;
  const subq = (en, k) => { const sel = selOf(en), rec = en.id === 'bridge-c1' ? lugVehicles() : [], dr = !en.done && S.drCur.get(en.id), isHint = (c) => !en.done && !sel.includes(c) && (hintFor(c) || !!dr?.chips.includes(c));
    // answered questions fold to one line (the one being answered right now stays open for multi-select); tap to reopen
    if (en.done && en.id !== S.lastQ && !S.open.has(en.id)) return `<div class="wl-sq done mini" data-id="${esc(en.id)}"><button type="button" class="wl-sqm" data-sq-open="${esc(en.id)}" aria-expanded="false" aria-label="Edit: ${esc(en.text)}"><span class="wl-sqn" aria-hidden="true">✓</span><span class="wl-sqt">${esc(en.text)}</span><span class="wl-sqa">${esc(en.answer)}</span></button></div>`;
    const stale = en.tier === 3 && !en.done && en.basis && en.basis !== `${ansOf(k, 1)}|${ansOf(k, 2)}`;
    return `<div class="wl-sq${en.done ? ' done' : ''}${en.fresh ? ' fresh' : ''}${en.tier === 3 ? ' deep' : ''}" data-id="${esc(en.id)}"><div class="wl-sqh"><span class="wl-sqn">${en.pet ? '🐾' : en.tier}</span><span class="wl-sqt">${en.tier === 3 ? '<em class="wl-dd">✦ Jarvis Deep-Dive</em>' : ''}${esc(en.text)}</span>${en.done ? '<span class="wq-st">✓</span>' : en.tier === 3 ? `<button type="button" class="wl-rf${stale ? ' stale' : ''}" data-refresh-q3="${esc(k)}" aria-label="Refresh this deep-dive question" title="Refresh"${S.steps[k].q3Busy ? ' disabled' : ''}>↻</button>` : ''}</div>
      ${stale ? '<p class="wl-q3old">Answers changed · tap ↻</p>' : ''}${en.contextTag ? `<span class="wq-tag tnum">${esc(en.contextTag)}</span>` : ''}${extras(en)}
      ${en.id === 'bridge-c1' ? '<span class="wl-subl wl-subv">Vehicle</span>' : ''}<div class="wq-chips" role="group" aria-label="${en.id === 'bridge-c1' ? 'Vehicle class' : 'Select all that apply'}">${(en.chips || []).slice(0, en.id === 'bridge-c1' ? 8 : 6).map((c) => `<button type="button" class="wq-c${rec.includes(c) ? ' rec' : ''}${isHint(c) ? ' hint' : ''}" data-ans="${esc(c)}" data-id="${esc(en.id)}" aria-pressed="${sel.includes(c)}"${isHint(c) ? ' title="Suggested from the call notes"' : ''}>${esc(c)}</button>`).join('')}</div>${dr ? drafRow(en, dr) : ''}
      <input type="text" class="wq-input" data-id="${esc(en.id)}" data-note-in value="${esc(noteOf(en))}" placeholder="Or note the guest’s exact words…" autocomplete="off" enterkeyhint="done" aria-label="Guest answer"></div>`; };
  const q3Slot = (k) => {
    const q3 = q3Of(k), st = S.steps[k];
    if (q3) return subq(q3, k);
    const unlocked = coreDone(k);
    return `<div class="wl-sq deep slot" data-slot="${k}"><div class="wl-sqh"><span class="wl-sqn">3</span><span class="wl-sqt"><em class="wl-dd">✦ Jarvis Deep-Dive</em>${st.q3Busy ? 'Jarvis is writing a personal follow-up…' : unlocked ? 'Preparing your personal follow-up…' : 'Answer questions 1 and 2 to unlock a personal follow-up.'}</span>${unlocked && !st.q3Busy ? '<button type="button" class="wl-rf" data-refresh-q3="' + k + '" aria-label="Generate deep-dive question" title="Generate">↻</button>' : ''}</div>${st.q3Busy ? '<div class="wl-skel" role="status"><span class="sr-only">Jarvis is writing a personal follow-up…</span><i></i><i></i><i></i></div>' : ''}</div>`;
  };
  // what the notes and answers already tell us about each stage; what is still unknown
  const STAGE_FACETS = { culture: ['pace', 'culture', 'active'], wellness: ['wellness', 'avoid'], dining: ['dining', 'vibe'] };
  const gapNote = (k) => {
    const fk = STAGE_FACETS[k]; if (!fk) return ''; const mp = mapData(); if (!mp.filled) return '';
    const gaps = mp.facets.filter((F) => fk.includes(F.key) && F.gap);
    return gaps.length ? `<p class="wl-gn"><b>Not heard yet:</b> ${gaps.map((F) => esc(F.label)).join(' · ')}. Worth a question.</p>` : '<p class="wl-gn ok">✓ Everything for this stage is already in your notes. Confirm and move on.</p>';
  };
  const heardKeys = () => { const mp = mapData(), sig = mp.facets.map((F) => F.items.map((i) => i.key).join()).join(); if (S.hk?.sig !== sig) S.hk = { sig, set: new Set(mp.facets.flatMap((F) => F.items.map((i) => i.key))) }; return S.hk.set; };
  const interestsCtx = () => { const mp = mapData(); return { heard: Object.fromEntries(mp.facets.filter((F) => !F.gap && F.key !== 'own').map((F) => [F.key, F.items.map((i) => i.v)])), gaps: mp.facets.filter((F) => F.gap && F.key !== 'own').map((F) => F.key) }; };
  const activeCard = () => {
    const x = stageOf(S.active);
    if (!x) return `<div class="wl-doneall"><b>All stages covered ✓</b><span>Everything is captured below. Review Curated Suggestions, then build the Gamma prompt or the Live Link.</span></div>`;
    const list = std(x.key).filter((en) => en.tier < 3), idx = STAGES.indexOf(x) + 1, n = std(x.key).filter((en) => en.done).length, petL = std(x.key).filter((en) => en.pet);
    S.drCur = S.drAll?.[x.key] || draftsOf(x.key); const nd = localOf(x.key).size; // bulk confirm counts only literal note matches, never Jarvis guesses
    const body = gapNote(x.key) + list.map((en) => subq(en, x.key)).join('') + q3Slot(x.key) + petL.map((en) => subq(en, x.key)).join('');
    const last = idx === STAGES.length;
    return `<article class="wl-act" data-stage="${x.key}"><div class="wl-ah"><span class="wq-sh">${idx} · ${esc(x.label.toUpperCase())}</span>${nd ? `<button type="button" class="wl-drall" data-drf-stage="${esc(x.key)}">✓ Confirm ${nd} from notes</button>` : ''}<span class="wl-prog tnum">${n} of ${3 + petL.length}</span></div>${body}
      <div class="wl-own"><button type="button" class="wl-ownb" data-own aria-expanded="${S.customOpen}">+ Ask &amp; log your own question</button>
        <div class="wl-fold${S.customOpen ? ' open' : ''}" ${S.customOpen ? '' : 'inert'}><div><div class="wl-owng"><label for="wl-cq">Your question (optional)</label><input type="text" id="wl-cq" placeholder="e.g. Vintage Champagne or a non-alcoholic welcome?" autocomplete="off" maxlength="160"><label for="wl-ca">Guest’s answer</label><input type="text" id="wl-ca" placeholder="What the guest said…" autocomplete="off" maxlength="300" enterkeyhint="done"><button type="button" class="wq-save" data-own-save>Save to Stage ✓</button></div></div></div></div>
      <div class="wl-nav"><button type="button" class="wl-skip" data-skip-stage>Skip Stage</button><button type="button" class="wl-next${std(x.key).length >= 3 && std(x.key).every((en) => en.done) ? ' ok' : ''}" data-next-stage>${last ? 'Finish ✓' : 'Next Stage →'}</button></div></article>`;
  };
  const captured = () => {
    const groups = STAGES.map((x) => [x, entries(x.key).filter((en) => en.done)]).filter(([, l]) => l.length);
    const total = groups.reduce((n, [, l]) => n + l.length, 0);
    if (!total) return `<div class="wl-ch2"><b>Captured Brief</b><span class="tnum">0</span></div><p class="wl-empty small">Answers you capture appear here, grouped by stage.</p>`;
    return `<div class="wl-ch2"><b>Captured Brief</b><span class="tnum">${total}</span></div>${groups.map(([x, l]) => `<div class="wl-cg2"><span class="wq-sh">${esc(x.label.toUpperCase())}</span>${l.map((en) => `<div class="wl-ci" data-id="${esc(en.id)}"><div class="wl-cq">${esc(en.text)}${en.custom ? ' · own question' : ''}</div>
      ${S.edit === en.id ? `<div class="wq-row"><input type="text" class="wq-input" data-id="${esc(en.id)}" data-edit-in value="${esc(en.answer)}" autocomplete="off" aria-label="Edit answer"><button type="button" class="wq-save" data-sv="${esc(en.id)}">Save</button></div>` : `<div class="wl-ca"><span>${esc(en.answer)}</span><button type="button" class="wl-edit" data-edit="${esc(en.id)}">Edit</button></div>`}</div>`).join('')}</div>`).join('')}`;
  };
  // ---------- live guest picture: the call notes are the main input; every stage shows what is confirmed, heard and still open ----------
  const cut = (t, n) => { const x = String(t || ''); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
  const picRows = () => buildPicture(STAGES.map((x) => ({ key: x.key, label: x.short, qs: std(x.key).filter((en) => !en.custom) })), new Map(STAGES.flatMap((x) => [...(S.drAll?.[x.key] || draftsOf(x.key))])), { biz: biz() });
  const paintPic = () => {
    const box = f.querySelector('#wl-pic'); if (!box) return;
    const notes = val('wl_notes').trim(), rows = picRows(), any = rows.some((r) => r.done.length || r.drafts.length);
    if (!notes && !any) { box.innerHTML = '<p class="wl-pic0">✦ Start typing the call notes on the left. The guest picture builds itself here, stage by stage.</p>'; return; }
    const nLoc = STAGES.reduce((n, x) => n + localOf(x.key).size, 0), ask = stillToAsk(rows);
    const pill = (cls, text, title) => `<span class="wl-pp ${cls}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
    const nOk = rows.reduce((n, r) => n + r.done.length, 0), nDr = rows.reduce((n, r) => n + r.drafts.length, 0);
    const head = `<div class="wl-pich"><b>Guest picture</b><span>live from your notes</span>${nLoc ? `<button type="button" class="wl-drall" data-pic-all>✓ Confirm ${nLoc} from notes</button>` : ''}<button type="button" class="wl-picx" data-pic-min aria-expanded="${!S.picMin}">${S.picMin ? 'Show' : 'Hide'}</button></div>`;
    if (S.picMin) { box.innerHTML = `${head}<p class="wl-pica">✓ ${nOk} · ✦ ${nDr}${ask.length ? ` · <b>Still:</b> ${ask.map((a) => esc(a.label)).join(', ')}` : ' · all core questions covered'}</p>`; return; } // one line keeps the stage questions above the fold
    box.innerHTML = `${head}
      <ul class="wl-picl">${rows.map((r) => `<li><button type="button" class="wl-picr" data-pic-stage="${esc(r.key)}" title="Open the ${esc(r.label)} stage"><span class="wl-pick">${esc(r.label)}</span><span class="wl-picv">${
        r.done.map((d) => pill('ok', `✓ ${cut(d.answer, 34)}`, d.answer)).join('') +
        r.drafts.map((d) => pill(d.src === 'ai' ? 'dr ai' : 'dr', `✦ ${cut([...d.chips, d.note].filter(Boolean).join(' · '), 38)}`, d.quote ? `From notes: “${d.quote}”` : '')).join('') +
        r.gaps.map((g) => pill('gap', `○ ${g.label}`)).join('') || pill('gap', '○ not heard yet')}</span></button></li>`).join('')}</ul>
      ${ask.length ? `<p class="wl-pica"><b>Still to ask:</b> ${ask.map((a) => esc(a.label)).join(' · ')}</p>` : '<p class="wl-pica ok">✓ Every core question is covered. Confirm the drafts and move on.</p>'}`;
  };
  const confirmAllNotes = () => {
    const per = STAGES.map((x) => [x.key, localOf(x.key)]).filter(([, l]) => l.size), sn = snapQs(per.flatMap(([, l]) => [...l.keys()]));
    let n = 0; for (const [, l] of per) for (const [id, d] of l) if (useDraft(id, true, d)) n++;
    paintQs(); paintFlow(); for (const [k] of per) if (!q3Of(k) && coreDone(k)) fetchQ3(k);
    toast(`${n} answer${n === 1 ? '' : 's'} confirmed from notes`, '', { label: 'Undo', fn: () => undoQs(sn) }); saveDraft();
  };
  const paintQs = () => {
    ensureActive(); S.drAll = Object.fromEntries(STAGES.map((x) => [x.key, draftsOf(x.key)])); paintPic();
    const box = $('#wl-qs');
    paintStepper(); paintCur(); paintTabs();
    if (!hasBrief()) { box.innerHTML = `<div class="wl-guide"><p>${esc(T.guideMsg)}</p><ul>${gate().map(([l, ok]) => `<li class="${ok ? 'ok' : 'no'}"><i aria-hidden="true">${ok ? '✓' : '○'}</i>${esc(l)}</li>`).join('')}</ul></div>`; $('#wl-capt').innerHTML = ''; return; }
    box.innerHTML = activeCard();
    if (S.rtab === 'capt') $('#wl-capt').innerHTML = captured(); // hidden tab: painted when it is opened
  };
  const find = (id) => { for (const x of STAGES) { const en = entries(x.key).find((e) => e.id === id); if (en) return [x, en]; } return [null, null]; };
  const stageCleanup = () => { S.edit = ''; S.customOpen = false; };
  const closeStage = (key, state) => {
    const st = S.steps[key], act = f.querySelector('#wl-qs .wl-act');
    // after closing a stage go to the NEXT open one after it, not back to the earliest unanswered stage (that sent the concierge to page 1 after jumping around)
    const finish = () => { st.state = state; stageCleanup(); const i = STAGES.findIndex((x) => x.key === key), nxt = STAGES.slice(i + 1).find((x) => S.steps[x.key].state === 'open')?.key; S.active = nxt || nextStage(); S.manual = !!nxt; paintQs(); paintFlow(); };
    if (act && !matchMedia('(prefers-reduced-motion: reduce)').matches) { act.classList.add('leaving'); setTimeout(finish, 260); } else finish();
  };
  const compose = (en) => { en.answer = [...(en.sel || []), en.note].map((x) => String(x || '').trim()).filter(Boolean).join(' · ').slice(0, 300); en.done = !!en.answer; };
  const afterAnswer = (x, en, was) => {
    paintQs(); paintFlow();
    if (en.done && en.tier < 3 && !q3Of(x.key) && coreDone(x.key)) fetchQ3(x.key); // Q3 only once Q1 AND Q2 are answered
  };
  // chips are multi-select ("Chip A · Chip B"); an exclusive chip (No transfer needed, Not needed…) clears the others, and vice versa
  const toggleChip = (id, chip) => {
    const [x, en] = find(id); if (!en) return; S.lastQ = id;
    en.sel = selOf(en); en.note = noteOf(en);
    if (en.sel.includes(chip)) en.sel = en.sel.filter((c) => c !== chip);
    else en.sel = EXCLUSIVE.test(chip) ? [chip] : [...en.sel.filter((c) => !EXCLUSIVE.test(c)), chip];
    compose(en); afterAnswer(x, en); if (id === 'culture-c1') paintFlow();
  };
  const saveNote = (id, text) => { const [x, en] = find(id); if (!en) return; S.lastQ = id; en.sel = selOf(en); en.note = String(text || '').trim().slice(0, 200); compose(en); afterAnswer(x, en); };
  // editing in the Captured shelf replaces the whole answer text
  const answer = (id, text) => {
    const [x, en] = find(id); if (!en) return;
    const ans = String(text || '').trim().slice(0, 300); if (!ans) return;
    const parts = ans.split(' · ').map((p) => p.trim()).filter(Boolean);
    en.sel = parts.filter((p) => (en.chips || []).includes(p)); en.note = parts.filter((p) => !(en.chips || []).includes(p)).join(' · '); compose(en); S.edit = '';
    afterAnswer(x, en);
  };
  const saveOwn = () => {
    const x = stageOf(S.active); if (!x) return;
    const q = ($('#wl-cq')?.value || '').trim(), a = ($('#wl-ca')?.value || '').trim();
    if (!a) { $('#wl-ca')?.focus(); return; }
    entries(x.key).push({ id: `own-${x.key}-${Date.now()}`, tier: 0, custom: true, text: q || 'Guest note', chips: [], contextTag: '', answer: a.slice(0, 300), done: true });
    S.customOpen = false; paintQs(); paintFlow(); toast('Saved to ' + x.label);
  };
  // Q3 deep-dive: one personalised question per stage, only after Q1/Q2; once shown it is LOCKED until the concierge taps ↻
  const fetchQ3 = async (k, force) => {
    const st = S.steps[k]; if (st.q3Busy || (q3Of(k) && !force) || !hasBrief() || !coreDone(k)) return;
    if (force && q3Of(k)?.done) return;
    st.q3Busy = true; setStatus('loading', T.tailoring); paintQs();
    try {
      const idx = STAGES.findIndex((x) => x.key === k), all = answered();
      const priorStagesCaptured = STAGES.slice(0, idx).map((x) => ({ stage: x.key, label: x.label, answers: all.filter((a) => a.stage === x.key).map((a) => ({ question: a.text, answer: a.answer })) })).filter((g) => g.answers.length);
      const xa = xferAnswers(); if (xa.length) priorStagesCaptured.push({ stage: 'transfers', label: 'Timed transfers', answers: xa });
      const r = await api('discovery-questions', { kind: 'discovery', stageId: k, focusStage: k, stageQ1Answer: ansOf(k, 1), stageQ2Answer: ansOf(k, 2), priorStagesCaptured, ...payload(), interests: interestsCtx(), answered: all.map((a) => ({ stage: a.stage, tier: a.tier, question: a.text, answer: a.answer })) }, { signal: m.signal });
      if (r.signals) { S.signals = r.signals; paintSignals(); }
      const q = (r.questions || [])[0];
      if (q) { st.qs = st.qs.filter((en) => en.tier !== 3 || en.custom); st.qs.push({ id: `${k}-q3`, tier: 3, text: q.text, chips: q.chips, contextTag: q.contextTag, answer: '', done: false, fresh: true, basis: `${ansOf(k, 1)}|${ansOf(k, 2)}` }); st.q3Locked = true; }
      setStatus('ready', `Deep-dive ready · ${hm()}`);
    } catch (e) { if (e.name === 'AbortError') return; setStatus('error', e.message === 'rate_limited' ? 'Gemini limit — try again shortly' : 'Could not load the deep-dive — tap ↻'); }
    finally { st.q3Busy = false; paintQs(); setTimeout(() => { entries(k).forEach((en) => { en.fresh = false; }); f.querySelectorAll('.wl-sq.fresh').forEach((el) => el.classList.remove('fresh')); }, 900); maybeCurate(); }
  };
  // free-form notes → signal pills (weather, repeat visit, music, dishes); the questions themselves are never touched
  const loadSignals = async () => {
    const notes = val('wl_notes').replace(/\s+/g, ' ').trim(); if (notes === S.sigNotes) return; S.sigNotes = notes; // spaces and line breaks alone never cost a Gemini call
    if (!notes) { S.signals = null; S.drAI = []; paintSignals(); paintQs(); return; }
    S.ctrl?.abort(); const ctrl = (S.ctrl = new AbortController());
    try {
      const r = await api('discovery-questions', { kind: 'discovery', signalsOnly: true, currentNotes: val('wl_notes'), questions: STAGES.flatMap((x) => draftQs(x.key).filter((q) => !q.done).map((q) => ({ id: q.id, text: find(q.id)[1]?.text || '', chips: q.chips }))).slice(0, 15) }, { signal: ctrl.signal });
      if (ctrl === S.ctrl && Array.isArray(r.stageDrafts)) { S.drAI = r.stageDrafts; paintQs(); } // Gemini drafts join the local ones in the Stage card
      if (ctrl === S.ctrl && r.signals) { S.signals = r.signals; paintSignals(); }
      if (ctrl === S.ctrl && r.extract) { S.af.state = 'ok'; runExtract(cleanExtract(r.extract)); }
    } catch (e) { if (e?.name !== 'AbortError') { S.af.state = e?.message === 'rate_limited' ? 'rest' : 'err'; paintAF(); } /* signals are optional: the local reader keeps working */ }
  };
  // ---------- notes → fields: a free-form note is sorted into the cockpit (local rules always, Gemini on top) ----------
  const afKey = (t, v) => `${t}:${String(v).toLowerCase()}`;
  const stopHas = (n) => allergies().some((a) => a.toLowerCase().includes(String(n).toLowerCase().split(/[ /]/)[0]));
  const setVisTime = (name, v) => { if (f.elements[name]) f.elements[name].value = v; const vis = document.getElementById(`f-${name}`); if (vis) vis.value = v; };
  const syncOcc = () => f.querySelectorAll('[data-occ]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.occ === S.occasion)));
  const addAllergy = (a) => { const inp = f.querySelector('#f-wl_allergies-in'); if (!inp) return; inp.value = a; inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); };
  const applyAuto = (ex) => { // safe facts go in at once, only into empty fields, each one with an undo
    let changed = false; const put = (key, label, undo) => { if (S.af.dismissed.has(key) || S.af.applied.some((a) => a.key === key)) return false; S.af.applied.push({ key, label, undo }); changed = true; return true; };
    if (ex.luggage && !S.luggage && !S.af.dismissed.has(afKey('lug', ex.luggage))) { S.luggage = ex.luggage; put(afKey('lug', ex.luggage), `Luggage · ${ex.luggage}`, () => { S.luggage = ''; }); }
    if (ex.hotelName && !S.hotel && !S.hotelName && !S.af.dismissed.has(afKey('hotel', ex.hotelName))) { S.hotel = 'booked'; S.hotelName = ex.hotelName; put(afKey('hotel', ex.hotelName), `Hotel · ${ex.hotelName}`, () => { S.hotel = ''; S.hotelName = ''; }); }
    if (ex.occasion && !S.occasion && !S.af.dismissed.has(afKey('occ', ex.occasion))) { S.occasion = ex.occasion; syncOcc(); put(afKey('occ', ex.occasion), `Occasion · ${ex.occasion}`, () => { S.occasion = ''; syncOcc(); }); }
    if (ex.arrivalTime && !arrT() && !S.af.dismissed.has(afKey('arr', ex.arrivalTime))) { setVisTime('wl_arr_time', ex.arrivalTime); put(afKey('arr', ex.arrivalTime), `Lands · ${ex.arrivalTime}`, () => setVisTime('wl_arr_time', '')); }
    if (ex.departureTime && !depT() && !S.af.dismissed.has(afKey('dep', ex.departureTime))) { setVisTime('wl_dep_time', ex.departureTime); put(afKey('dep', ex.departureTime), `Departs · ${ex.departureTime}`, () => setVisTime('wl_dep_time', '')); }
    if (ex.benchmarkRestaurants && !S.favRest && !S.af.dismissed.has(afKey('fav', ex.benchmarkRestaurants))) { S.favRest = ex.benchmarkRestaurants; put(afKey('fav', ex.benchmarkRestaurants), `Benchmark · ${ex.benchmarkRestaurants}`, () => { S.favRest = ''; }); }
    return changed;
  };
  const buildProps = (ex) => { // anything that needs a judgement call waits for one tap
    const props = [];
    for (const a of ex.allergies) if (!stopHas(a)) props.push({ key: afKey('allergy', a), risk: true, label: `${a} — add to the stop-list?`, ok: () => addAllergy(a) });
    if (ex.vehiclePreference) { ensureCore('bridge'); const en = find('bridge-c1')?.[1], vp = ex.vehiclePreference; if (en && !noteOf(en).toLowerCase().includes(vp.toLowerCase())) props.push({ key: afKey('car', vp), label: `Chauffeur: prefers ${vp}`, ok: () => saveNote('bridge-c1', [noteOf(find('bridge-c1')[1]), `Prefers ${vp} (confirm availability)`].filter(Boolean).join(' · ')) }); }
    // chip suggestions from the notes now live inside each Stage card (✓ Use / ✓ Confirm from notes)
    return props.filter((p) => !S.af.dismissed.has(p.key));
  };
  const paintAF = () => {
    const el = $('#wl-af'); if (!el) return;
    const ap = S.af.applied.map((a, i) => `<span class="wl-afa">✦ ${esc(a.label)}${a.undo ? `<button type="button" data-af-undo="${i}" aria-label="Undo: ${esc(a.label)}">×</button>` : ''}</span>`).join('');
    const pr = S.af.props.map((p, i) => `<span class="wl-afp${p.risk ? ' risk' : ''}"><span>${p.risk ? '⚠ ' : ''}${esc(p.label)}</span><button type="button" data-af-ok="${i}" aria-label="Accept: ${esc(p.label)}">✓</button><button type="button" data-af-no="${i}" aria-label="Dismiss: ${esc(p.label)}">×</button></span>`).join('');
    const calm = S.af.props.filter((p) => !p.risk).length;
    el.innerHTML = `${ap ? `<div class="wl-afh">Filled from your notes — please check</div><div class="wl-afr">${ap}</div>` : ''}${pr ? `<div class="wl-afh">Jarvis suggests</div><div class="wl-afr">${pr}</div>${calm > 1 ? '<button type="button" class="wl-afall" data-af-all>Accept all suggestions</button>' : ''}` : ''}${S.af.state === 'rest' ? '<div class="wl-afs">Jarvis is resting (Gemini limit) — basic recognition is on</div>' : S.af.state === 'err' ? '<div class="wl-afs">Jarvis could not read the notes just now — basic recognition is on, it retries on your next edit</div>' : ''}`;
  };
  const runExtract = (ai) => {
    if (ai) S.af.ai = ai; if (!val('wl_notes').trim() && !val('wl_goal').trim()) { S.af.ai = null; }
    const ex = mergeExtract(localExtract(val('wl_notes')), S.af.ai);
    if (applyAuto(ex)) { paintQs(); paintFlow(); saveDraft(); }
    S.af.props = buildProps(ex); paintAF();
  };
  const aiWait = () => (/[.!?;\n]\s*$/.test(val('wl_notes')) ? 450 : 900); // a finished phrase goes to Gemini at once, unpunctuated dictation waits a little longer
  const schedule = (wait = DEBOUNCE) => { paintQs(); clearTimeout(S.timer); S.timer = setTimeout(loadSignals, wait); }; // core questions re-interpolate locally; notes feed the signal pills

  // ---------- ✦ Curated Suggestions (before the Gamma export) ----------
  const KIND = { bridge: 'Morning bridge', culture: 'City & culture', wellness: 'Signature wellness', dining: 'Culinary gem', touch: 'Service touch', venue: 'Signature venue' };
  const FILTERS = [['all', 'All'], ['culture', 'Culture & City'], ['wellness', 'Wellness'], ['dining', 'Dining'], ['touch', 'Touches']];
  const groupOf = (kind) => (kind === 'bridge' ? 'touch' : kind === 'venue' ? 'culture' : kind); // the morning bridge is an arrival touch
  // smartest open day: arrival touches on Day 1; everything else on the least-booked middle day so no day stays blank
  const assignDays = (list) => {
    const ds = tripDays().map((x) => x.date); if (!ds.length) return;
    const mid = ds.length > 2 ? ds.slice(1, -1) : ds.length === 2 ? [ds[1]] : ds;
    const load = Object.fromEntries(ds.map((d) => [d, 0]));
    S.anchors.forEach((a) => { if (a.date in load) load[a.date]++; });
    S.cur.items.forEach((x) => { const d = S.cur.day[x.id]; if (d in load && !list.includes(x)) load[d]++; });
    for (const x of list) {
      if (S.cur.day[x.id] in load) continue;
      const d = x.kind === 'bridge' || x.kind === 'touch' ? ds[0] : [...mid].sort((p, q) => load[p] - load[q] || ds.indexOf(p) - ds.indexOf(q))[0];
      S.cur.day[x.id] = d; load[d]++;
    }
  };
  // sensible default time per card: never on top of an anchor or another card that day, never before landing or after the departure transfer
  const DEF_T = { culture: 690, wellness: 990, dining: 1170, venue: 690 };
  const defTime = (x, d) => {
    const ds = tripDays().map((y) => y.date), arrM = arrT() ? mins(arrT()) : null, depM = depT() ? mins(depT()) : null;
    let m = x.kind === 'bridge' ? Math.min(Math.max((arrM ?? 540) + 30, 540), 810) : x.kind === 'touch' ? (early() && arrM !== null ? arrM + 45 : Math.max(900, (arrM ?? 0) + 60)) : DEF_T[x.kind] ?? 840;
    if (x.kind === 'wellness' && /morning/i.test(ansOf('wellness', 2))) m = 600;
    if (d === ds[0] && arrM !== null && x.kind !== 'bridge') m = Math.max(m, arrM + 60);
    const busy = [...S.anchors.filter((a) => a.date === d).map((a) => mins(a.time)), ...S.cur.items.filter((y) => y.id !== x.id && S.cur.day[y.id] === d && S.cur.time[y.id]).map((y) => mins(S.cur.time[y.id]))];
    for (let k = 0; k < 8 && busy.some((b) => Math.abs(b - m) < 90); k++) m += 90;
    if (d === ds[ds.length - 1] && ds.length > 1 && depM !== null) m = Math.min(m, depM - 240);
    return fmtT(Math.min(1350, Math.max(420, Math.round(m / 15) * 15)));
  };
  const timeIn = (x) => {
    if (!tripDays().length) return '';
    if (!S.cur.time[x.id]) S.cur.time[x.id] = defTime(x, S.cur.day[x.id]);
    return `<input type="text" class="wl-ctime tnum" data-ctime="${esc(x.id)}" value="${esc(S.cur.time[x.id])}" maxlength="5" placeholder="HH:MM" autocomplete="off" aria-label="Time for ${esc(x.title)}">`;
  };
  const daySel = (x) => {
    const ds = tripDays(); if (!ds.length) return '';
    if (!ds.some((d) => d.date === S.cur.day[x.id])) assignDays([x]);
    return `<label class="wl-daysel"><span class="sr-only">Day for ${esc(x.title)}</span><select data-day="${esc(x.id)}">${ds.map((d, i) => `<option value="${esc(d.date)}"${d.date === S.cur.day[x.id] ? ' selected' : ''}>Day ${i + 1} · ${esc(dateLabel(d.date))}</option>`).join('')}</select></label>`;
  };
  const paintCur = () => {
    const box = $('#wl-cur'), c = S.cur;
    if (!hasBrief()) { box.innerHTML = ''; return; }
    paintTabs(); if (S.rtab !== 'cur') return; // hidden tab: painted when it is opened
    const shown = c.items.filter((x) => c.filter === 'all' || groupOf(x.kind) === c.filter), fl = FILTERS.find(([k]) => k === c.filter)?.[1] || 'All';
    const label = c.busy ? 'Jarvis is curating…' : !c.items.length ? '✦ Curate the Full Trip' : c.filter === 'all' ? '↻ Re-curate' : `↻ Re-curate ${fl}`;
    box.innerHTML = `<div class="wl-curh"><b>✦ Curated Suggestions</b><button type="button" class="wl-pill" data-curate ${c.busy ? 'disabled' : ''}>${esc(label)}</button></div>
      ${c.items.length ? `<div class="wl-curf" role="group" aria-label="Filter suggestions">${FILTERS.map(([k, l]) => { const n = k === 'all' ? c.items.length : c.items.filter((x) => groupOf(x.kind) === k).length; return `<button type="button" class="wl-cfp" data-cf="${k}" aria-pressed="${c.filter === k}">${esc(l)}${n ? ` <span class="tnum">${n}</span>` : ''}</button>`; }).join('')}</div>` : ''}
      ${shown.length ? `<div class="wl-curl">${shown.map((x) => { const inc = c.included.has(x.id), busy = c.replacing.has(x.id); return `<article class="wl-cc${inc ? ' inc' : ''}${busy ? ' busy' : ''}" data-card="${esc(x.id)}" aria-busy="${busy}"><div class="wl-cck"><span class="wq-tag">${esc(KIND[x.kind] || 'Idea')}</span>${inc ? '' : `<button type="button" class="wl-rf wl-crf" data-replace="${esc(x.id)}" title="Replace this suggestion" aria-label="Replace this suggestion: ${esc(x.title)}"${busy || c.busy ? ' disabled' : ''}>↻</button>`}</div>
        ${busy ? '<div class="wl-skel" role="status"><span class="sr-only">Jarvis is finding an alternative…</span><i></i><i></i><i></i></div>' : `<h5>${esc(x.title)}</h5>${x.venueName ? `<div class="wl-cv">${esc(x.venueName)}</div>` : ''}${x.about || x.pitch ? `<div class="wl-say">${x.about ? `<p><b>What it is</b>${esc(x.about)}</p>` : ''}${x.pitch ? `<p><b>Why I suggest it</b>${esc(x.pitch)}</p>` : ''}</div>` : `<p>${esc(x.why)}</p>`}`}
        <div class="wl-cslot">${daySel(x)}${timeIn(x)}</div><button type="button" class="wl-inc" data-inc="${esc(x.id)}" aria-pressed="${inc}"${busy ? ' disabled' : ''}>${inc ? '✓ Included' : '+ Add to Proposal'}</button></article>`; }).join('')}</div>`
        : c.busy && !c.items.length ? `<div class="wl-curl">${[1, 2, 3, 4].map(() => '<article class="wl-cc busy" aria-busy="true"><div class="wl-skel" role="status"><span class="sr-only">Jarvis is curating…</span><i></i><i></i><i></i></div></article>').join('')}</div>`
        : c.items.length ? `<p class="wl-empty small">Nothing in ${esc(fl)} yet. Re-curate to explore.</p>` : '<p class="wl-empty small">City, wellness, dining and service ideas for the whole trip. Approve what you like — only included ideas go into the Gamma proposal.</p>'}`;
  };
  const curate = async () => {
    if (S.cur.busy || !val('wl_dest')) return;
    const focus = S.cur.filter === 'all' || !S.cur.items.length ? '' : S.cur.filter;
    S.cur.busy = true; S.cur.auto = true; paintCur();
    try {
      const r = await api('ideas', { kind: 'curate', focusCategory: focus, exclude: [...S.cur.items.map((x) => x.title), ...S.cur.dismissed].slice(-20), ...payload(), signals: S.signals, answers: answered().map((a) => ({ category: a.category, question: a.text, answer: a.answer })) }, { signal: m.signal });
      const fresh = r.suggestions || [];
      // a category re-curate replaces only that category's not-yet-included ideas; everything approved stays
      S.cur.items = focus ? [...S.cur.items.filter((x) => groupOf(x.kind) !== focus || S.cur.included.has(x.id)), ...fresh.filter((x) => groupOf(x.kind) === focus)] : [...S.cur.items.filter((x) => S.cur.included.has(x.id)), ...fresh];
      const ids = new Set(S.cur.items.map((x) => x.id));
      S.cur.included = new Set([...S.cur.included].filter((id) => ids.has(id)));
      S.cur.day = Object.fromEntries(Object.entries(S.cur.day).filter(([id]) => ids.has(id))); S.cur.time = Object.fromEntries(Object.entries(S.cur.time).filter(([id]) => ids.has(id)));
      assignDays(S.cur.items);
      if (focus && !fresh.length) toast('No fresh ideas in this category — try again shortly');
    } catch (e) { if (e.name !== 'AbortError') toast(e.message === 'rate_limited' ? 'Gemini limit — try again shortly' : 'Could not curate suggestions — please retry', 'err'); }
    finally { S.cur.busy = false; paintCur(); paintFlow(); }
  };
  // ↻ on one card: only that card is swapped for a fresh idea of the same kind; its day and time stay, nothing else moves
  const replaceOne = async (id) => {
    const x = S.cur.items.find((y) => y.id === id); if (!x || S.cur.busy || S.cur.replacing.has(id) || S.cur.included.has(id)) return;
    S.cur.replacing.add(id); paintCur();
    try {
      const r = await api('ideas', { kind: 'curate', count: 1, slotType: x.kind, excludeTitles: [...S.cur.items.map((y) => y.title), ...S.cur.dismissed].slice(-20), ...payload(), signals: S.signals, answers: answered().map((a) => ({ category: a.category, question: a.text, answer: a.answer })) }, { signal: m.signal });
      const nx = (r.suggestions || [])[0], i = S.cur.items.findIndex((y) => y.id === id);
      if (!nx || i < 0) { toast('No fresh alternative right now — try again shortly'); return; }
      S.cur.dismissed.push(x.title); S.cur.items[i] = nx;
      S.cur.day[nx.id] = S.cur.day[id]; if (S.cur.tEdited.has(id)) { S.cur.time[nx.id] = S.cur.time[id]; S.cur.tEdited.add(nx.id); }
      delete S.cur.day[id]; delete S.cur.time[id]; S.cur.tEdited.delete(id);
    } catch (e) { if (e.name !== 'AbortError') toast(e.message === 'rate_limited' ? 'Gemini limit — try again shortly' : 'Could not replace it — please retry', 'err'); }
    finally { S.cur.replacing.delete(id); paintCur(); }
  };
  const maybeCurate = () => { // automatically once at least two stages have captured answers
    if (S.cur.auto || S.cur.items.length) return;
    if (STAGES.filter((x) => entries(x.key).some((en) => en.done)).length >= 2) curate();
  };

  // ---------- Gamma prompt / guest email ----------
  const emailText = () => {
    const r = S.out; if (!r) return '';
    const link = S.liveUrl || '[your live itinerary link]';
    let body = String(r.emailBody || '').replace(/\{\{\s*LIVE_LINK\s*\}\}/g, link);
    if (!S.liveUrl && !/live itinerary link/i.test(body)) body = body.replace(/\n*(Warm regards,?)/i, '\n\n$1');
    return `Subject: ${r.emailSubject}\n\n${body}`;
  };
  const setBusy = (on, text) => { S.busy = on; const b = $('#wl-go-gen'); b.disabled = on; b.textContent = on ? (text || 'Generating…') : GEN_LABEL; };
  const buildOut = async () => {
    const approved = [...buildPlan(false).values()].filter((x) => x.kind === 'included').map((x) => ({ kind: x.suggestionKind, title: x.title, venueName: x.venueName, address: x.address, why: x.why, date: x.date, time: x.time }));
    const key = JSON.stringify([payload(), answered().map((q) => q.answer), S.signals, approved, xferAnswers()]);
    if (S.out && S.outKey === key) return true;
    try { S.out = await api('gamma-prompt', { kind: 'gamma', ...payload(), signals: S.signals, approvedSuggestions: approved, answers: [...answered().map((q) => ({ category: q.category, question: q.text, answer: q.answer })), ...xferAnswers().map((x) => ({ category: 'Transfers', ...x }))] }, { signal: m.signal }); S.outKey = key; S.studio.edited = false; paintFlow(); return true; }
    catch (e) { if (e.name !== 'AbortError') toast(e.message === 'rate_limited' ? 'Gemini limit — try again shortly' : 'Could not build it — please retry', 'err'); return false; }
  };

  // ---------- ✦ Delivery Studio: one blurred modal with the live link, the Gamma prompt and the guest email ----------
  const studioEl = () => document.getElementById('ds-ov');
  const flash = (btn, label) => { const was = btn.dataset.label || btn.textContent; btn.dataset.label = was; btn.textContent = '✓ Copied'; btn.classList.add('done'); setTimeout(() => { btn.textContent = was; btn.classList.remove('done'); }, 1800); };
  const copyText = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
  const paintStudio = () => {
    const el = studioEl(); if (!el) return;
    const st = S.studio, r = S.out;
    const linkBox = el.querySelector('#ds-link');
    linkBox.innerHTML = S.liveUrl ? `<span class="ds-lk"><i aria-hidden="true">🔗</i><code id="ds-url"></code></span><button type="button" class="ds-b primary" data-ds="link">🔗 Copy Link</button><a class="ds-b" href="${esc(S.liveUrl)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
      : st.loading ? '<span class="ds-sk" aria-live="polite">Creating your live itinerary…</span>' : `<span class="ds-err">The live link could not be created.</span><button type="button" class="ds-b" data-ds="retry">Try again</button>`;
    const u = linkBox.querySelector('#ds-url'); if (u) u.textContent = S.liveUrl;
    const mail = st.tab === 'mail', body = el.querySelector('#ds-body');
    el.querySelectorAll('[data-ds-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.dsTab === st.tab)));
    if (!r) { body.innerHTML = `<div class="ds-skel" aria-hidden="true"><i></i><i></i><i></i><i></i></div>`; return; }
    const warn = (r.warnings || []).length ? `<p class="ds-warn">⚠ Please review manually: ${esc(r.warnings.join('; '))}</p>` : '';
    if (!mail) body.innerHTML = `${warn}<pre class="ds-pre" id="ds-pre" tabindex="0"></pre><div class="ds-act"><button type="button" class="ds-b primary" data-ds="prompt">Copy Gamma Prompt</button><a class="ds-b" href="https://gamma.app" target="_blank" rel="noopener noreferrer">Open Gamma ↗</a></div>${GAMMA_API ? `<div class="wl-deck" id="wl-deck" role="status" aria-live="polite">${deckHtml()}</div>` : ''}`;
    else body.innerHTML = `<textarea class="ds-ta" id="ds-ta" spellcheck="false" aria-label="Guest email"></textarea><div class="ds-act"><button type="button" class="ds-b primary" data-ds="mail">Copy Email</button><span class="ds-hint">${S.liveUrl ? 'The live itinerary link is embedded.' : 'The link is added once it is created.'}</span></div>`;
    if (!mail) body.querySelector('#ds-pre').textContent = r.gammaPrompt;
    else { const ta = body.querySelector('#ds-ta'); ta.value = st.edited ? st.draft : emailText(); ta.oninput = () => { st.edited = true; st.draft = ta.value; }; }
  };
  const closeStudio = () => {
    const el = studioEl(); if (!el || el.dataset.closing) return;
    el.dataset.closing = '1'; el.classList.remove('in'); S.studio.open = false;
    window.removeEventListener('keydown', studioKeys, true);
    setTimeout(() => { el.remove(); f.querySelector('#wl-go-gen')?.focus({ preventScroll: true }); }, 270);
  };
  // ESC closes the studio first, never the whole cockpit underneath
  function studioKeys(e) { if (e.key === 'Escape' && studioEl()) { e.stopImmediatePropagation(); e.preventDefault(); closeStudio(); } }
  const openStudio = () => {
    if (!document.querySelector('link[data-ds-font]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&display=swap'; l.dataset.dsFont = '1'; document.head.append(l); }
    S.studio = { ...S.studio, open: true, loading: true, tab: 'prompt' };
    const el = document.createElement('div'); el.className = 'ds-ov'; el.id = 'ds-ov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'ds-t');
    el.innerHTML = `<div class="ds-card"><header class="ds-h"><h2 id="ds-t">Delivery Studio</h2><button type="button" class="ds-x" data-ds="close" aria-label="Close">×</button></header>
      <div class="ds-link" id="ds-link"></div>
      <div class="ds-tabs" role="tablist" aria-label="Deliverables"><button type="button" role="tab" data-ds-tab="prompt" aria-selected="true">Gamma Master Prompt</button><button type="button" role="tab" data-ds-tab="mail" aria-selected="false">Guest Email</button></div>
      <div class="ds-body" id="ds-body"></div></div>`;
    el.addEventListener('click', async (e) => {
      if (e.target === el) return closeStudio();
      const tab = e.target.closest('[data-ds-tab]'); if (tab) { S.studio.tab = tab.dataset.dsTab; return paintStudio(); }
      const b = e.target.closest('[data-ds]'); if (!b) return;
      const k = b.dataset.ds;
      if (k === 'close') return closeStudio();
      if (k === 'retry') return generate();
      const text = k === 'link' ? S.liveUrl : k === 'prompt' ? S.out?.gammaPrompt : (el.querySelector('#ds-ta')?.value || emailText());
      if (!(await copyText(text || ''))) { toast('Could not copy — select the text manually'); return; }
      flash(b);
    });
    document.body.append(el);
    window.addEventListener('keydown', studioKeys, true);
    requestAnimationFrame(() => { el.classList.add('in'); el.querySelector('.ds-x').focus({ preventScroll: true }); });
    paintStudio();
  };
  const generate = async () => {
    if (S.busy) return;
    if (!val('wl_dest')) { toast('Add a destination first'); $('#wl_dest').focus(); return; }
    if (!(arrival() && departure())) { toast('Set arrival and departure dates first'); $('[data-pick="from"]').focus(); return; }
    if (!clientId() && !val('wl_guest')) { toast('Choose a guest or add a new one'); $('#wl_client').focus(); return; }
    setBusy(true, 'Generating…'); S.studio.loading = true;
    if (!studioEl()) openStudio(); else paintStudio();
    try { if (await buildOut() && S.out) { paintStudio(); await createLive(); } }
    finally { S.studio.loading = false; setBusy(false); paintStudio(); }
  };

  // ---------- ✦ Gamma Generate API: prompt → presentation + PDF (server holds the key; we poll every 5 s) ----------
  const deckHtml = () => {
    const d = S.deck;
    if (d.status === 'pending') return `<div class="wl-dk-bar"><i style="width:${Math.max(6, d.pct)}%"></i></div><span class="wl-dk-t">Gamma is building the deck and PDF · usually 1–3 minutes. You can keep working.</span>`;
    if (d.status === 'completed' && d.url) return `<span class="wl-ok">Presentation ready ✓</span><a class="wl-pill" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Open in Gamma ↗</a>${d.pdf ? `<a class="wl-pill" href="${esc(d.pdf)}" target="_blank" rel="noopener noreferrer">Download PDF ↓</a>` : ''}${d.key !== S.out?.gammaPrompt ? '<span class="wl-dk-t">The prompt has changed since — regenerate to refresh.</span>' : ''}`;
    if (d.err) return `<span class="wl-warn">⚠ ${esc(d.err)}</span>`;
    return '';
  };
  const paintDeck = () => { const el = $('#wl-deck'); if (el) el.innerHTML = deckHtml(); const b = $('[data-deck]'); if (b) { b.disabled = S.deck.status === 'pending'; b.textContent = S.deck.status === 'pending' ? 'Gamma is designing…' : S.deck.url && S.deck.key === S.out?.gammaPrompt ? '↻ Regenerate Presentation' : '✦ Generate Presentation'; } };
  const DECK_ERR = { no_gamma_key: 'Gamma is not connected yet — add GAMMA_API_KEY in the hosting settings.', gamma_bad_key: 'Gamma rejected the API key — please check it.', gamma_no_credits: 'Not enough Gamma credits for this presentation.', gamma_busy: 'Gamma is busy — try again in a minute.', gamma_timeout: 'Gamma did not answer in time — try again.' };
  const pollDeck = async (started) => {
    const d = S.deck; if (d.status !== 'pending' || m.signal.aborted) return;
    if (Date.now() - started > 25 * 60e3) { Object.assign(d, { status: 'failed', err: 'Gamma is taking unusually long — open gamma.app to check.' }); return paintDeck(); }
    try {
      const r = await api('gamma-deck', { kind: 'gamma-deck', action: 'status', id: d.id }, { signal: m.signal });
      if (r.status === 'completed') { Object.assign(d, { status: 'completed', url: r.gammaUrl, pdf: r.exportUrl, pct: 100 }); toast('Gamma presentation ready ✓'); return paintDeck(); }
      if (r.status === 'failed') { Object.assign(d, { status: 'failed', err: `Gamma could not build it: ${r.error}` }); return paintDeck(); }
      d.pct = Math.min(92, d.pct + 7);
    } catch (e) { if (e.name === 'AbortError') return; d.pct = Math.min(92, d.pct + 2); } // a transient status error: keep polling
    paintDeck(); d.timer = setTimeout(() => pollDeck(started), 5000);
  };
  const genDeck = async () => {
    if (S.deck.status === 'pending' || !S.out?.gammaPrompt) return;
    clearTimeout(S.deck.timer);
    Object.assign(S.deck, { id: '', status: 'pending', url: '', pdf: '', err: '', pct: 4, key: S.out.gammaPrompt }); paintDeck();
    try {
      const r = await api('gamma-deck', { kind: 'gamma-deck', action: 'start', prompt: S.out.gammaPrompt, title: val('wl_dest') && !hasCyr(val('wl_dest')) ? `Wellness Journey · ${val('wl_dest')}` : 'Your Wellness Journey' }, { signal: m.signal });
      S.deck.id = r.generationId; paintDeck(); S.deck.timer = setTimeout(() => pollDeck(Date.now()), 5000);
    } catch (e) { if (e.name === 'AbortError') return; Object.assign(S.deck, { status: 'failed', err: DECK_ERR[e.message] || 'Could not start Gamma — please retry.' }); paintDeck(); }
  };

  // ---------- Interests: everything heard on the call, sorted by area; gaps show the next question; one tap fills an area ----------
  const heardText = () => [val('wl_notes'), val('wl_goal'), [...S.tags].join(' '), S.occasion, answered().map((a) => a.answer).join(' . ')].join(' . ');
  const mapData = () => { // one buildMap per actual change, not dozens per keystroke (every chip hint asks for it)
    const text = heardText(), al = allergies(), goal = val('wl_goal'), pet = petInfo(), k = [text, al.join('|'), goal, [...S.imap.on].join(), [...S.imap.off].join(), pet?.kind || ''].join('\u0001');
    if (S.mapMemo?.k !== k) S.mapMemo = { k, v: buildMap({ text, allergies: al, goal, on: S.imap.on, off: S.imap.off, pet }) };
    return S.mapMemo.v;
  };
  let setAnalyzeUI = () => {}, hidePop = () => {};
  const paintMap = () => {
    const box = f.querySelector('#wl-map'); if (!box) return;
    const mp = mapData(), qs = searchQueries(mp, val('wl_dest')), ae = document.activeElement;
    const badge = f.querySelector('#rt-map-n'); if (badge) badge.textContent = mp.filled ? `(${mp.filled}/${mp.total})` : '';
    if (S.rtab !== 'map' || (ae && ae.id === 'wl-imap-own' && ae.value)) return;
    const chip = (F, v, it) => `<button type="button" class="wl-mc${it ? ' on' : ''}${it?.src === 'heard' ? ' heard' : ''}" data-imap="${esc(keyOf(F.key, v))}" aria-pressed="${!!it}">${esc(v)}${it?.src === 'heard' ? '<i aria-hidden="true"> ✦</i>' : ''}</button>`;
    const rows = mp.facets.map((F) => `<div class="wl-mf${F.gap ? ' gap' : ''}${mp.next === F ? ' next' : ''}"><div class="wl-mfh"><b>${esc(F.label)}</b>${F.gap ? `<span>${mp.next === F ? 'Ask next · ' : ''}${esc(F.ask)}</span>` : '<i aria-hidden="true">✓</i>'}</div>
      <div class="wl-chips">${F.opts.map((o) => chip(F, o, F.items.find((i) => i.v === o))).join('')}${F.items.filter((i) => !F.opts.includes(i.v)).map((i) => chip(F, i.v, i)).join('')}</div>${F.key === 'own' ? '<input type="text" id="wl-imap-own" class="wq-input" maxlength="80" placeholder="Add in the guest’s own words, press Enter" autocomplete="off" enterkeyhint="done" aria-label="Add an interest in the guest’s own words">' : ''}</div>`).join('');
    const pi = petInfo(), petRow = `<div class="wl-mf"><div class="wl-mfh"><b>Travelling with a pet?</b><span>${pi ? 'A pet question is added to every stage' : 'Tap if the guest brings one'}</span></div><div class="wl-chips">${[['dog', 'Dog'], ['cat', 'Cat'], ['pet', 'Other pet']].map(([k, l]) => `<button type="button" class="wl-mc" data-petm="${k}" aria-pressed="${pi?.kind === k}">${l}</button>`).join('')}</div></div>`;
    const focusKey = S.mapFocus; S.mapFocus = '';
    box.innerHTML = `<div class="wl-mh"><b>${mp.filled} of ${mp.total} areas covered</b><span class="wl-mbar" aria-hidden="true"><i style="width:${Math.round((mp.filled / mp.total) * 100)}%"></i></span></div>
      <p class="wl-mhint">✦ heard in your notes and answers · tap a chip to add it, tap again to remove</p>${petRow}${rows}
      <div class="wl-mq"><div class="wl-mfh"><b>Search queries</b>${qs.length ? '<button type="button" class="wl-pill" data-imap-copy>Copy all</button>' : ''}</div>${qs.length ? `<ul>${qs.map((x) => `<li>${esc(x.q)}</li>`).join('')}</ul>` : `<p class="wl-empty small">${val('wl_dest') ? 'Tap a few interests above to get ready-made searches.' : 'Add a destination and a few interests to get ready-made searches.'}</p>`}</div>`;
    if (focusKey) [...box.querySelectorAll('[data-imap]')].find((b) => b.dataset.imap === focusKey)?.focus();
  };
  // sliding indicator: measured from the active tab, so it also follows resizes (CSS falls back to the --i grid maths until measured)
  const placeInd = () => { const tb = $('.wl-rtabs'), act = $(`#rt-${S.rtab}`); if (!tb || !act || !act.offsetWidth) return; tb.style.setProperty('--ix', `${act.offsetLeft - 4}px`); tb.style.setProperty('--iw', `${act.offsetWidth}px`); };
  const paintTabs = () => {
    const tabs = ['disc', 'map', 'capt', 'cur'];
    tabs.forEach((k) => { const on = S.rtab === k; $(`#rt-${k}`).setAttribute('aria-selected', String(on)); $(`#rp-${k}`).hidden = !on; });
    const i = tabs.indexOf(S.rtab); $('.wl-rtabs').style.setProperty('--i', i); placeInd();
    const nCap = answered().length, nInc = S.cur.included.size;
    paintMap();
    $('#rt-capt-n').textContent = nCap ? `(${nCap})` : ''; $('#rt-cur-n').textContent = nInc ? `(${nInc})` : '';
  };
  const showTab = (k) => { S.rtab = k; paintTabs(); if (k === 'capt' || k === 'cur') paintQs(); };

  // ---------- 🔗 Live Link: client → trip → portal link → requests ----------
  const confirmedKey = () => (statusOf('confirmed') ? 'confirmed' : (state.statuses.find((s) => /подтвержд|confirm/i.test(s.label))?.key || firstKey()));
  const createLive = async () => {
    try {
      const sb = await getSupabase();
      // 1) client
      const sg = S.signals || {};
      const patch = { allergies: allergies() };
      const cur = byId('clients', S.ids.client || clientId());
      if (cur) {
        const music = mergeCsv(cur.pref_music, [...(sg.music || [])]), food = mergeCsv(cur.pref_food, [...(sg.dishes || []), ...(sg.drinks || [])]);
        Object.assign(patch, music && music !== cur.pref_music ? { pref_music: music } : {}, food && food !== cur.pref_food ? { pref_food: food } : {});
        const row = await save('clients', cur.id, patch); S.ids.client = row.id;
      } else {
        const row = await save('clients', null, { name: val('wl_guest'), language: 'EN', allergies: allergies(), ...(sg.music?.length ? { pref_music: sg.music.join(', ') } : {}), ...(sg.dishes?.length || sg.drinks?.length ? { pref_food: [...(sg.dishes || []), ...(sg.drinks || [])].join(', ') } : {}) });
        S.ids.client = row.id;
      }
      const cid = S.ids.client, client = byId('clients', cid);
      // 2) trip
      const place = await lookupEn(val('wl_dest')), tz = place?.tz || client?.home_tz || 'Europe/Paris';
      const tripRow = await save('trips', S.ids.trip, {
        client_id: cid, city: place?.name || (/[А-Яа-яЁё]/.test(val('wl_dest')) ? 'Destination' : val('wl_dest')), country: place?.country || null, country_code: place?.cc || null, start_date: arrival(), end_date: departure(), tz,
        flight_in_at: arrT() ? zonedIso(arrival(), arrT(), tz) : null, flight_out_at: depT() ? zonedIso(departure(), depT(), tz) : null, lat: place?.lat ?? null, lon: place?.lon ?? null,
        companions: partyText(), notes: S.out.notesEnglish || (val('wl_notes') && !/[А-Яа-яЁё]/.test(val('wl_notes')) ? val('wl_notes') : null),
      });
      S.ids.trip = tripRow.id;
      // 3) portal link (the guest portal is per guest)
      let token = client?.portal_token;
      if (!token) { const { data, error } = await sb.rpc('client_portal_share', { p_client: cid, p_mode: 'on' }); if (error) throw error; token = data; patchLocal('clients', cid, { portal_token: token || null }); }
      if (!token) throw new Error('no portal link');
      // 4) requests. ONLY confirmed facts reach the Board, Calendar and portal: fixed anchors, bookings stated in the notes/answers and ✓ Included suggestions. Everything is stored in English,
      // and every request carries the same read-back note shown under it in Live Trip Flow.
      const status = confirmedKey(), items = buildPlan(true), flowNotes = buildTripFlowNotes();
      let n = 0;
      for (const [k, it] of items) {
        const xl = xferLine(k, it.time), guestNote = [[it.guestNotes, flowNotes[it.role]].filter(Boolean).join(' ').slice(0, 579 - xl.length), xl].filter(Boolean).join(' ') || null;
        const data = { client_id: cid, trip_id: S.ids.trip, summary: it.title, category: it.category || 'Other', status, urgency: 'normal', deadline: zonedIso(it.date, it.time, tz), guest_visible: true,
          venue: it.venueName ? { name: it.venueName, address: it.address || '' } : null, guest_note: guestNote, original_message: 'Jarvis: Wellness itinerary' };
        const row = await save('requests', S.ids.items.get(k) || null, data); S.ids.items.set(k, row.id); n++;
      }
      // 5) link: clipboard + portal pill + into the guest email
      S.liveUrl = `${location.origin}/t/${token}`;
      let ok = true; try { await navigator.clipboard.writeText(S.liveUrl); } catch { ok = false; }
      toast(n ? `${n} confirmed item${n === 1 ? '' : 's'} synced to Board, Calendar & Portal ✓` : 'Live link ready · no confirmed items yet (add Fixed Time Anchors or include suggestions)');
      return true;
    } catch (e) {
      toast('Could not create the live link: ' + (e.message || e), 'err');
      return false;
    }
  };

  // ---------- events (delegated on the form) ----------
  f.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('#wl-analyze')) return runAnalyze();
    const pm = t.closest('[data-petm]'); if (pm) { const kind = pm.dataset.petm; S.petManual = petInfo()?.kind === kind && !S.petManual ? '' : S.petManual === kind ? '' : kind; paintQs(); paintFlow(); return saveDraft(); }
    const im = t.closest('[data-imap]'); if (im) {
      const k = im.dataset.imap, { on, off } = S.imap, shown = im.getAttribute('aria-pressed') === 'true';
      if (shown) { on.delete(k); if (im.classList.contains('heard')) off.add(k); } else { on.add(k); off.delete(k); }
      S.mapFocus = k; paintMap(); return saveDraft();
    }
    if (t.closest('[data-imap-copy]')) { const q = searchQueries(mapData(), val('wl_dest')).map((x) => x.q).join('\n'); try { await navigator.clipboard.writeText(q); toast('Copied ✓'); } catch { toast('Copy failed'); } return; }
    const rt = t.closest('[data-rtab]'); if (rt) return showTab(rt.dataset.rtab);
    const pk = t.closest('[data-pick]'); if (pk) return openCal(pk.dataset.pick);
    const cd = t.closest('[data-cd]'); if (cd) return pickDay(cd.dataset.cd);
    const cn = t.closest('[data-cn]'); if (cn) { const [y, mo] = (S.cal.month || ymd(new Date()).slice(0, 7)).split('-').map(Number); S.cal.month = new Date(Date.UTC(y, mo - 1 + +cn.dataset.cn, 1)).toISOString().slice(0, 7); return paintCal(); }
    if (S.cal.open && !t.closest('.wl-range-f')) { S.cal.open = false; paintCal(); }
    if (t.closest('#wl-a-add')) return addAnchor();
    const st = t.closest('.wl-step [data-d]');
    if (st) { const k = st.closest('.wl-step').dataset.step, min = +st.closest('.wl-step').dataset.min; S[k] = Math.min(20, Math.max(min, S[k] + +st.dataset.d)); paintParty(); paintFlow(); if (k === 'kids' && S.kids) setTimeout(() => $('#wl_ages').focus({ preventScroll: true }), 450); trig(`Party changed: ${partyText()}`); return schedule(); }
    const stp = t.closest('.wl-st');
    if (stp) {
      const k = stp.dataset.stage, st = S.steps[k];
      if (st.state === 'skipped') st.state = 'open'; // a skipped stage has nothing to lose; a finished one (✓) keeps its tick when you only look back at it
      S.active = k; S.manual = true; stageCleanup(); paintQs();
      if (!q3Of(k) && coreDone(k)) fetchQ3(k);
      return;
    }
    const ax = t.closest('[data-ax]'); if (ax) { const gone = S.anchors.splice(+ax.dataset.ax, 1)[0]; paintAnchors(); paintFlow(); trig(`Anchor removed: ${gone.activity}`); return schedule(); }
    const dur = t.closest('[data-dur]'); if (dur) { pickDuration(+dur.dataset.dur); dayOptions(); paintFlow(); return schedule(); }
    const tag = t.closest('[data-tag]'); if (tag) { const k = tag.dataset.tag; S.tags.has(k) ? S.tags.delete(k) : S.tags.add(k); tag.setAttribute('aria-pressed', String(S.tags.has(k))); paintFlow(); return schedule(); }
    if (t.closest('#wl-oneoff')) {
      const inp = $('#wl_guest'), on = inp.hidden; inp.hidden = !on; $('#wl-oneoff').setAttribute('aria-expanded', String(on));
      if (on) { f.elements.wl_client.value = ''; paintDossier(); hydrateAllergies(); inp.focus(); }
      return;
    }
    if (t.closest('#wl-go-gen')) return generate();
    const sl = t.closest('[data-slot*="|"]'); if (sl) { const [d, at] = sl.dataset.slot.split('|'); const sel = $('#wl_a_day'); if (sel) sel.value = d; f.elements.wl_a_time.value = at; const ti = $('#f-wl_a_time'); if (ti) ti.value = at; const ai = $('#wl_a_act'); ai.scrollIntoView({ block: 'center', behavior: 'smooth' }); ai.focus({ preventScroll: true }); toast(`Add what happens on ${dateLabel(d)} at ${at}, or open Curate & Export`); return; }
    if (t.closest('[data-reset-draft]')) return resetDraft();
    const au = t.closest('[data-af-undo]'); if (au) { const a = S.af.applied[+au.dataset.afUndo]; if (a) { a.undo?.(); S.af.dismissed.add(a.key); S.af.applied.splice(+au.dataset.afUndo, 1); paintQs(); paintFlow(); runExtract(); saveDraft(); } return; }
    const aok = t.closest('[data-af-ok]'); if (aok) { S.af.props[+aok.dataset.afOk]?.ok(); runExtract(); saveDraft(); return; }
    const ano = t.closest('[data-af-no]'); if (ano) { const p = S.af.props[+ano.dataset.afNo]; if (p) { S.af.dismissed.add(p.key); runExtract(); saveDraft(); } return; }
    if (t.closest('[data-af-all]')) { S.af.props.filter((p) => !p.risk).forEach((p) => p.ok()); runExtract(); saveDraft(); return; }
    const fv = t.closest('[data-fview]'); if (fv) { S.flowView = fv.dataset.fview; try { localStorage.setItem('wl_fview', S.flowView); } catch { /* ignore */ } return paintFlow(); }
    const rd = t.closest('[data-ready]'); if (rd) {
      const k = rd.dataset.ready, goto = (stage) => { S.rtab = 'disc'; paintTabs(); f.querySelector(`.wl-st[data-stage="${stage}"]`)?.click(); f.querySelector('#rp-disc')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
      if (k === 'dest') $('#wl_dest').focus(); else if (k === 'goal') $('#wl_goal').focus(); else if (k === 'dates') $('[data-pick="from"]').click(); else if (k === 'arr') $('#f-wl_arr_time')?.focus();
      else if (k === 'hotel' || k === 'lug' || k === 'stop') { if (k === 'stop') $('#f-wl_allergies-in')?.focus(); else goto('bridge'); }
      else if (k === 'cur') showTab('cur'); else if (k.startsWith('stage:')) goto(k.slice(6));
      return;
    }
    const xo = t.closest('[data-xo]'); if (xo) { const key = xo.dataset.xo, it = buildPlan(true).get(key); S.xo = key; S.xd = { ...(S.xfer.get(key) || { drive: it ? driveFrom(it) : 15, buf: 10, veh: defVehicle(), mode: 'Drop-off' }) }; return paintFlow(); }
    const xx = t.closest('[data-xx]'); if (xx) { S.xfer.delete(xx.dataset.xx); S.xo = null; return paintFlow(); }
    if (t.closest('[data-xcancel]')) { S.xo = null; return paintFlow(); }
    if (t.closest('[data-xs]')) { S.xfer.set(S.xo, { ...S.xd }); S.xo = null; return paintFlow(); }
    const xc = t.closest('.wl-xc'); if (xc && S.xd) { const d = xc.dataset; if (d.xd) S.xd.drive = +d.xd; if (d.xb) S.xd.buf = +d.xb; if (d.xv) S.xd.veh = d.xv; if (d.xm) S.xd.mode = d.xm; return paintFlow(); }
    const sqo = t.closest('[data-sq-open]'); if (sqo) { S.open.add(sqo.dataset.sqOpen); S.lastQ = sqo.dataset.sqOpen; paintQs(); f.querySelector(`.wl-sq[data-id="${CSS.escape(sqo.dataset.sqOpen)}"] .wq-c`)?.focus(); return; }
    if (t.closest('[data-pic-all]')) return confirmAllNotes();
    if (t.closest('[data-pic-min]')) { S.picMin = !S.picMin; try { localStorage.setItem('wl_picmin', S.picMin ? '1' : '0'); } catch { /* ignore */ } return paintPic(); }
    const pst = t.closest('[data-pic-stage]'); if (pst) { const b = f.querySelector(`.wl-st[data-stage="${CSS.escape(pst.dataset.picStage)}"]`); if (b) { b.click(); f.querySelector('#wl-qs')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); } else toast('Add destination, dates and the goal to open the stages'); return; }
    const dok = t.closest('[data-drf-ok]'); if (dok) { const sn = snapQs([dok.dataset.drfOk]); if (useDraft(dok.dataset.drfOk)) toast('Answer filled from notes', '', { label: 'Undo', fn: () => undoQs(sn) }); return saveDraft(); }
    const dno = t.closest('[data-drf-no]'); if (dno) { const id = dno.dataset.drfNo; { const d = S.drCur.get(id) || draftsOf(find(id)[0]?.key).get(id); (d?.chips || []).forEach((c) => S.drNo.add(`${id}|${c}`)); if (d?.note) S.drNo.add(`${id}|note:${d.note}`); } paintQs(); return saveDraft(); }
    const dall = t.closest('[data-drf-stage]'); if (dall) { const k = dall.dataset.drfStage; const loc = localOf(k), sn = snapQs([...loc.keys()]); for (const [id, d] of loc) useDraft(id, true, d); paintQs(); paintFlow(); if (!q3Of(k) && coreDone(k)) fetchQ3(k); toast(`${loc.size} answer${loc.size === 1 ? '' : 's'} confirmed from notes`, '', { label: 'Undo', fn: () => undoQs(sn) }); return saveDraft(); }
    const ans = t.closest('[data-ans]'); if (ans) return toggleChip(ans.dataset.id, ans.dataset.ans);
    const lug = t.closest('[data-lug]'); if (lug) { S.luggage = S.luggage === lug.dataset.lug ? '' : lug.dataset.lug; paintQs(); paintFlow(); return; }
    const hot = t.closest('[data-hotel]'); if (hot) { S.hotel = S.hotel === hot.dataset.hotel ? '' : hot.dataset.hotel; paintQs(); paintFlow(); if (S.hotel === 'booked') $('#wl_hotelname')?.focus(); return; }
    const occ = t.closest('[data-occ]'); if (occ) { S.occasion = occ.dataset.occ; paintQs(); f.querySelectorAll('[data-occ]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.occ === S.occasion))); paintFlow(); return; }
    const sv = t.closest('[data-sv]'); if (sv) return answer(sv.dataset.sv, f.querySelector(`#wl-capt .wq-input[data-id="${CSS.escape(sv.dataset.sv)}"]`)?.value || '');
    const ed = t.closest('[data-edit]'); if (ed) { S.edit = ed.dataset.edit; paintQs(); f.querySelector('#wl-capt .wq-input')?.focus(); return; }
    const rq = t.closest('[data-refresh-q3]'); if (rq) return fetchQ3(rq.dataset.refreshQ3, true);
    if (t.closest('[data-own]')) { S.customOpen = !S.customOpen; paintQs(); if (S.customOpen) setTimeout(() => $('#wl-cq')?.focus({ preventScroll: true }), 400); return; }
    if (t.closest('[data-own-save]')) return saveOwn();
    if (t.closest('[data-skip-stage]')) return closeStage(S.active, 'skipped');
    if (t.closest('[data-next-stage]')) { const st = S.steps[S.active]; return closeStage(S.active, entries(S.active).some((en) => en.done) ? 'done' : 'skipped'); }
    if (t.closest('[data-curate]')) return curate();
    if (GAMMA_API && t.closest('[data-deck]')) return genDeck();
    const rp = t.closest('[data-replace]'); if (rp) return replaceOne(rp.dataset.replace);
    const cf = t.closest('[data-cf]'); if (cf) { S.cur.filter = cf.dataset.cf; return paintCur(); }
    const inc = t.closest('[data-inc]'); if (inc) { const id = inc.dataset.inc; S.cur.included.has(id) ? S.cur.included.delete(id) : S.cur.included.add(id); paintCur(); paintTabs(); paintFlow(); return; }
  });
  f.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'wl_notes' || id === 'wl_goal') { clearTimeout(S.afT); S.afT = setTimeout(() => runExtract(), 500); }
    if (id === 'wl_favrest') { S.favRest = e.target.value; return; }
    if (id === 'wl_hotelname') { S.hotelName = e.target.value; paintFlow(); return; }
    if (id === 'wl_notes' || id === 'wl_goal') { trig(id === 'wl_notes' ? 'New spontaneous call notes' : 'Goal changed'); clearTimeout(S.typeT); S.typeT = setTimeout(() => { paintFlow(); schedule(aiWait()); }, 160); return; } // one repaint per pause, not per key
    if (id === 'wl_dest' || id === 'wl_ages') { paintFlow(); trig(id === 'wl_notes' ? 'New spontaneous call notes' : id === 'wl_ages' ? 'Kids ages changed' : id === 'wl_goal' ? 'Goal changed' : 'Destination changed'); schedule(); }
  });
  f.addEventListener('change', (e) => {
    const id = e.target.id;
    if (id === 'wl_client') { if (e.target.value) { $('#wl_guest').hidden = true; $('#wl-oneoff').setAttribute('aria-expanded', 'false'); } paintDossier(); hydrateAllergies(); schedule(); }
    else if (id === 'wl_from' || id === 'wl_to') { datesChanged(); dayOptions(); paintFlow(); trig(`Trip dates changed to ${arrival()} - ${departure()}`); schedule(); }
    else if (id === 'f-wl_arr_time' || id === 'f-wl_dep_time' || id === 'wl_early') { paintFlow(); schedule(); }
    else if (e.target.dataset?.day) {
      const cid = e.target.dataset.day, x = S.cur.items.find((y) => y.id === cid); S.cur.day[cid] = e.target.value;
      if (x && !S.cur.tEdited.has(cid)) { S.cur.time[cid] = defTime(x, e.target.value); const ti = f.querySelector(`[data-ctime="${CSS.escape(cid)}"]`); if (ti) ti.value = S.cur.time[cid]; }
      paintFlow(); if (S.cur.included.has(cid)) toast(`Moved to ${dateLabel(e.target.value)} · ${S.cur.time[cid]} ✓`);
    } else if (e.target.dataset?.ctime) {
      const cid = e.target.dataset.ctime, t2 = normTime(e.target.value);
      if (!t2) { e.target.value = S.cur.time[cid] || ''; toast('Use a time like 11:30'); return; }
      S.cur.time[cid] = t2; S.cur.tEdited.add(cid); e.target.value = t2; paintFlow();
      if (S.cur.included.has(cid)) toast(`Set for ${dateLabel(S.cur.day[cid])} · ${t2} ✓`);
    }
  });
  f.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'wl-imap-own') { e.preventDefault(); const v = e.target.value.replace(/\s+/g, ' ').trim().slice(0, 80); if (v) { S.imap.on.add(keyOf('own', v)); e.target.value = ''; paintMap(); saveDraft(); f.querySelector('#wl-imap-own')?.focus(); } return; }
    if (e.key === 'Escape' && S.cal.open) { e.stopPropagation(); e.preventDefault(); S.cal.open = false; paintCal(); f.querySelector(`[data-pick="${S.cal.field}"]`)?.focus(); return; }
    if (e.key === 'Enter' && e.target.dataset?.ctime) { e.preventDefault(); e.target.blur(); return; }
    if (e.key === 'Enter' && e.target.classList?.contains('wq-input')) { e.preventDefault(); if (e.target.hasAttribute('data-note-in')) saveNote(e.target.dataset.id, e.target.value); else answer(e.target.dataset.id, e.target.value); }
    else if (e.key === 'Enter' && (e.target.id === 'wl-ca' || e.target.id === 'wl-cq')) { e.preventDefault(); saveOwn(); }
    else if (e.key === 'Enter' && (e.target.id === 'wl_a_act' || e.target.id === 'f-wl_a_time')) { e.preventDefault(); addAnchor(); }
    else if (e.key === 'Enter' && (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'submit'))) { e.preventDefault(); e.stopPropagation(); } // Enter in any other field never submits (= closes) the cockpit
  });
  f.addEventListener('submit', (e) => { if (!e.submitter || e.submitter.id !== 'ok') { e.preventDefault(); e.stopImmediatePropagation(); } }, true); // only the Close button may submit

  // ---------- draft autosave: nothing is lost on an accidental close or refresh ----------
  const FIELDS = ['wl_client', 'wl_guest', 'wl_dest', 'wl_from', 'wl_to', 'wl_goal', 'wl_notes', 'wl_ages', 'wl_arr_time', 'wl_dep_time'];
  const dKey = () => `wl_draft_${clientId() || val('wl_guest').toLowerCase() || 'active'}`;
  const snapshot = () => ({ v: 1, at: Date.now(), fields: Object.fromEntries(FIELDS.map((n) => [n, f.elements[n]?.value || ''])), early: early(),
    S: { occasion: S.occasion, hotel: S.hotel, hotelName: S.hotelName, favRest: S.favRest, luggage: S.luggage, anchors: S.anchors, tags: [...S.tags], dur: S.dur, adults: S.adults, kids: S.kids, signals: S.signals, afDismissed: [...S.af.dismissed], drNo: [...S.drNo], active: S.active, rtab: S.rtab, petManual: S.petManual, imap: { on: [...S.imap.on], off: [...S.imap.off] },
      steps: Object.fromEntries(Object.entries(S.steps).map(([k, v]) => [k, { state: v.state, qs: v.qs, q3Locked: v.q3Locked }])), xfer: [...S.xfer],
      cur: { items: S.cur.items, included: [...S.cur.included], day: S.cur.day, time: S.cur.time, tEdited: [...S.cur.tEdited], dismissed: S.cur.dismissed, filter: S.cur.filter } } });
  let dTimer = 0;
  const saveDraft = () => { clearTimeout(dTimer); dTimer = setTimeout(() => { try { const k = dKey(); if (!(val('wl_dest') || val('wl_guest') || val('wl_notes') || S.anchors.length)) return; if (S.dk && S.dk !== k) localStorage.removeItem(S.dk); S.dk = k; localStorage.setItem(k, JSON.stringify(snapshot())); const sv = $('#wl-saved'); if (sv) sv.textContent = `Saved ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; } catch { /* storage unavailable: the cockpit still works */ } }, 350); };
  const loadDraft = () => { try { return JSON.parse(localStorage.getItem(`wl_draft_${presetClient || 'active'}`) || 'null'); } catch { return null; } };
  const resetDraft = () => { clearTimeout(dTimer); try { localStorage.removeItem(S.dk || dKey()); } catch { /* ignore */ } m.close?.(); setTimeout(() => openWellness(presetClient), 300); };
  const d0 = loadDraft();
  if (d0 && d0.v === 1) {
    try {
      for (const [n, v] of Object.entries(d0.fields)) { if (f.elements[n] && v) { f.elements[n].value = v; const vis = f.elements[`f-${n}`] || document.getElementById(`f-${n}`); if (vis && vis !== f.elements[n]) vis.value = v; } }
      f.elements.wl_early.checked = !!d0.early;
      const r = d0.S; Object.assign(S, { occasion: r.occasion || '', hotel: r.hotel || '', hotelName: r.hotelName || '', favRest: r.favRest || '', luggage: r.luggage || '', anchors: r.anchors || [], tags: new Set(r.tags || []), dur: r.dur || null, adults: r.adults || 1, kids: r.kids || 0, signals: r.signals || null, active: r.active || '', rtab: r.rtab || 'disc', petManual: r.petManual || '', imap: { on: new Set(r.imap?.on || []), off: new Set(r.imap?.off || []) }, xfer: new Map(r.xfer || []) });
      for (const [k, v] of Object.entries(r.steps || {})) if (S.steps[k]) Object.assign(S.steps[k], { state: v.state, qs: v.qs || [], q3Locked: !!v.q3Locked });
      Object.assign(S.cur, { items: r.cur.items || [], included: new Set(r.cur.included), day: r.cur.day || {}, time: r.cur.time || {}, tEdited: new Set(r.cur.tEdited), dismissed: r.cur.dismissed || [], filter: r.cur.filter || 'all' });
      f.querySelectorAll('[data-occ]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.occ === S.occasion)));
      f.querySelectorAll('[data-tag]').forEach((b) => b.setAttribute('aria-pressed', String(S.tags.has(b.dataset.tag))));
      S.af.dismissed = new Set(r.afDismissed || []); S.drNo = new Set(r.drNo || []);
      S.restored = true;
    } catch { S.restored = false; }
  }
  // visual only: emerald cursor spotlight on the right-hand cards (mouse only) and a pop on a chip when it is selected
  let spotRaf = 0;
  f.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || calm.matches) return;
    const el = e.target.closest('.wl-qs, .wl-flowd, .wl-cc'); if (!el) return;
    cancelAnimationFrame(spotRaf);
    spotRaf = requestAnimationFrame(() => { const r = el.getBoundingClientRect(); el.style.setProperty('--x', `${e.clientX - r.left}px`); el.style.setProperty('--y', `${e.clientY - r.top}px`); });
  });
  f.addEventListener('click', (e) => {
    const b = e.target.closest('.wl-chip, .wl-tag, .wq-c'); if (!b || calm.matches) return;
    const key = b.textContent; requestAnimationFrame(() => f.querySelectorAll('.wl-chip[aria-pressed="true"], .wl-tag[aria-pressed="true"], .wq-c[aria-pressed="true"]').forEach((x) => { if (x.textContent === key) { x.classList.remove('pop'); void x.offsetWidth; x.classList.add('pop'); setTimeout(() => x.classList.remove('pop'), 400); } }));
  });
  // live preview of the stay while choosing the departure date, with a floating nights pill (class toggles only, no repaint)
  const clearPreview = () => { f.querySelectorAll('#wl-cal .is-preview-range, #wl-cal .is-preview-end').forEach((c) => c.classList.remove('is-preview-range', 'is-preview-end')); f.querySelector('#wl-cal .wl-nt')?.remove(); };
  f.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const cell = e.target.closest('#wl-cal [data-cd]'), a = arrival();
    if (!cell || S.cal.field !== 'to' || !a || cell.dataset.cd <= a) return clearPreview();
    const hv = cell.dataset.cd; clearPreview();
    f.querySelectorAll('#wl-cal [data-cd]').forEach((c) => { const d = c.dataset.cd; if (d > a && d < hv) c.classList.add('is-preview-range'); });
    cell.classList.add('is-preview-end');
    const n = diff(a, hv), grid = cell.parentElement, tip = document.createElement('i');
    tip.className = 'wl-nt'; tip.setAttribute('aria-hidden', 'true'); tip.textContent = `${n} night${n === 1 ? '' : 's'}`;
    tip.style.left = `${cell.offsetLeft + cell.offsetWidth / 2}px`; tip.style.top = `${cell.offsetTop}px`; grid.append(tip);
  });
  f.addEventListener('pointerout', (e) => { if (!e.relatedTarget?.closest?.('#wl-cal [data-cd]')) clearPreview(); });
  // drag a block along the day track (15 min snap); arrow keys nudge the focused block
  const commitMove = (b, to) => { const from = b.dataset.tt; if (to === from || !moveItem(b.dataset.tkey, b.dataset.tdate, to)) return false; toast(`Moved to ${to}`); paintFlow(); paintCur(); return true; };
  f.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.wl-tb.drag'); if (!b || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const lane = b.parentElement, W = lane.getBoundingClientRect().width, a0 = mins(b.dataset.tt), x0 = e.clientX; let moved = false, to = b.dataset.tt;
    b.setPointerCapture?.(e.pointerId);
    const lbl = b.querySelector('.tnum'); let hud = null;
    const mv = (ev) => {
      const dx = ev.clientX - x0; if (!moved && Math.abs(dx) < 4) return;
      if (!moved) { moved = true; hidePop(); b.classList.add('moving'); hud = document.createElement('i'); hud.className = 'wl-hud'; hud.setAttribute('aria-hidden', 'true'); hud.innerHTML = `<b class="tnum" style="top:${b.offsetTop - 30}px"></b>`; lane.append(hud); }
      to = fmtT(Math.max(T0, Math.min(T1 - 15, Math.round((a0 + (dx / W) * (T1 - T0)) / 15) * 15))); // 15 min snap
      const sx = ((mins(to) - a0) / (T1 - T0)) * W; b.style.transform = `translate3d(${sx}px,0,0)`; b.dataset.nt = to; if (lbl) lbl.textContent = to;
      hud.style.transform = `translate3d(${b.offsetLeft + sx + b.offsetWidth / 2}px,0,0)`; hud.firstChild.textContent = to; hud.classList.add('on');
    };
    const up = () => { b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); if (hud) { const h = hud; h.classList.remove('on'); setTimeout(() => h.remove(), calm.matches ? 0 : 180); } if (moved) { suppressTrackClick = true; setTimeout(() => { suppressTrackClick = false; }, 0); if (!commitMove(b, to)) paintFlow(); } };
    b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  });
  let suppressTrackClick = false;
  f.addEventListener('click', (e) => { if (suppressTrackClick && e.target.closest('.wl-tb')) { e.stopPropagation(); e.preventDefault(); } }, true);
  f.addEventListener('keydown', (e) => { const b = e.target.closest?.('.wl-tb.drag'); if (!b || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return; e.preventDefault(); const to = fmtT(Math.max(T0, Math.min(T1 - 15, mins(b.dataset.tt) + (e.key === 'ArrowRight' ? 15 : -15)))); const key = b.dataset.tkey, date = b.dataset.tdate; if (commitMove(b, to)) f.querySelector(`.wl-tb[data-tkey="${CSS.escape(key)}"]`)?.focus(); });
  // Track: hover-intent frosted popover (mouse only, 180 ms) and a magnetic time scrubber; absolute + transform/opacity only, so nothing shifts
  { let popT = 0, popHide = 0, pop = null, scrubRaf = 0;
    hidePop = () => { clearTimeout(popT); clearTimeout(popHide); pop?.remove(); pop = null; };
    const showPop = (b) => {
      hidePop(); const d = b.dataset, lane = b.parentElement, [ttl, ...ven] = String(d.ptl || '').split(' · '), can = d.pkey && (d.pk === 'inc' || d.pk === 'anchor');
      const p = document.createElement('div'); p.className = 'wl-pop'; p.setAttribute('role', 'group'); p.setAttribute('aria-label', 'Event details');
      p.innerHTML = `<b>${esc(ttl.replace(/^Open Window · /, '✦ '))}</b><span class="wl-pop-t tnum">${esc(d.pt)}</span>${ven.length ? `<span class="wl-pop-v">${esc(ven.join(' · '))}</span>` : ''}${d.pw ? `<span class="wl-pop-w">⚠ ${esc(d.pw)}</span>` : ''}${d.px ? `<span class="wl-pop-x tnum">↳ ${esc(d.px)}</span>` : ''}${can ? `<span class="wl-pop-a"><button type="button" data-pedit="${esc(d.pkey)}">Edit</button><button type="button" data-xo="${esc(d.pkey)}">${d.px ? 'Transfer' : '+ Transfer'}</button></span>` : d.pk === 'slot' ? '<span class="wl-pop-v">Tap to add a booking</span>' : ''}`;
      lane.append(p); pop = p; p._for = b;
      p.style.left = `${Math.max(0, Math.min(b.offsetLeft, lane.clientWidth - p.offsetWidth))}px`; p.style.top = `${b.offsetTop - p.offsetHeight - 6}px`; p.classList.add('on');
    };
    f.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const b = e.target.closest('.wl-tb');
      if (b) { clearTimeout(popHide); if (pop && pop._for === b) return; clearTimeout(popT); popT = setTimeout(() => showPop(b), 180); }
      else if (e.target.closest('.wl-pop')) clearTimeout(popHide);
    });
    f.addEventListener('pointerout', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (e.target.closest?.('.wl-tb, .wl-pop') && !e.relatedTarget?.closest?.('.wl-tb, .wl-pop')) { clearTimeout(popT); popHide = setTimeout(hidePop, 120); }
      if (e.target.closest?.('.wl-trk') && !e.relatedTarget?.closest?.('.wl-trk')) f.querySelectorAll('.wl-scrub.on').forEach((x) => x.classList.remove('on'));
    });
    f.addEventListener('pointerdown', (e) => { if (e.target.closest?.('.wl-tb')) hidePop(); }, true);
    f.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const trk = e.target.closest?.('.wl-trk'); if (!trk) return;
      const sc = trk.querySelector('.wl-scrub'), lane = trk.querySelector('.wl-tl-lane'); if (!sc || !lane) return;
      if (e.target.closest('.wl-pop, .wl-gap, .wl-tb')) { cancelAnimationFrame(scrubRaf); sc.classList.remove('on'); return; } // scrubber only on empty track space
      const cx = e.clientX; cancelAnimationFrame(scrubRaf);
      scrubRaf = requestAnimationFrame(() => {
        const r = lane.getBoundingClientRect(), x = Math.max(0, Math.min(r.width, cx - r.left)), m = Math.round((T0 + (x / r.width) * (T1 - T0)) / 5) * 5;
        sc.style.transform = `translate3d(${x}px,0,0)`; sc.firstChild.textContent = fmtT(Math.min(T1 - 5, m)); sc.classList.add('on');
      });
    });
    f.addEventListener('click', (e) => {
      const ed = e.target.closest('[data-pedit]'); if (ed) { const key = ed.dataset.pedit; hidePop(); const b = [...f.querySelectorAll('.wl-tb.drag')].find((x) => x.dataset.tkey === key); b?.focus(); toast('Drag the time, or press ← → to shift 15 min'); return; }
      const xo = e.target.closest('.wl-pop [data-xo]'); if (xo) { S.flowView = 'list'; try { localStorage.setItem('wl_fview', 'list'); } catch {} return; } // the transfer editor lives in the list view
      if (e.target.closest('[data-au-toggle]')) { S.an.min = !S.an.min; paintAudit(); return; }
      const li = e.target.closest('.wl-au-r li'); if (li) li.classList.toggle('open');
    }, true);
  }
  f.addEventListener('input', saveDraft, true); f.addEventListener('change', saveDraft, true); f.addEventListener('click', saveDraft, true);
  if (S.restored) { datesChanged(); toast('Draft restored · Reset draft to start fresh'); }
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => placeInd()); const tb = $('.wl-rtabs'); if (tb) ro.observe(tb); m.signal.addEventListener?.('abort', () => ro.disconnect()); }
  paintDossier(); dayOptions(); paintAnchors(); paintDur(); paintParty(); paintFlow(); paintTabs(); runExtract(); setStatus('idle', 'Waiting for the call brief'); paintQs();
  { // dual-beam border: two opposite arcs orbit the pill; hover speeds the orbit up, analysing keeps it fast (zero-jump playbackRate)
    const btn = f.querySelector('#wl-analyze'), bm = btn?.querySelector('.wl-an-bm'), lbl = btn?.querySelector('.wl-an-in');
    const anim = bm && !calm.matches && bm.animate ? bm.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 4800, iterations: Infinity }) : null;
    let raf = 0, hover = false;
    const rateTo = (to) => { if (!anim) return; cancelAnimationFrame(raf); const from = anim.playbackRate, t0 = performance.now(); const step = (now) => { const k = Math.min(1, (now - t0) / 320), e = 1 - (1 - k) * (1 - k); anim.playbackRate = from + (to - from) * e; if (k < 1) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step); };
    setAnalyzeUI = () => { if (!btn) return; btn.disabled = S.an.busy; btn.setAttribute('aria-busy', String(S.an.busy)); btn.classList.toggle('busy', S.an.busy); lbl.textContent = S.an.busy ? '✦ Analyzing…' : '✦ Analyze'; rateTo(S.an.busy ? 4 : hover ? 3.2 : 1); };
    btn?.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; hover = true; btn.classList.add('hot'); if (!S.an.busy) rateTo(3.2); });
    btn?.addEventListener('pointerleave', () => { hover = false; btn.classList.remove('hot'); if (!S.an.busy) rateTo(1); });
    m.signal.addEventListener?.('abort', () => { cancelAnimationFrame(raf); anim?.cancel(); S.an.ctrl?.abort(); });
  }
  m.signal.addEventListener?.('abort', () => { clearTimeout(S.timer); clearTimeout(S.typeT); clearTimeout(S.afT); clearTimeout(S.deck.timer); S.ctrl?.abort(); });
}

// Standalone cockpit (?cockpit=1): the desktop "Wellness Cockpit" app opens this page in a frameless window.
// Loaded from app.js only when the flag is present. Opens the cockpit once data is ready; ESC / × cannot close it.
if (new URLSearchParams(window.location.search).get('cockpit') === '1') {
  document.body.classList.add('is-standalone-cockpit');
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // let the studio and the date picker use ESC for themselves
    if (document.getElementById('ds-ov') || document.getElementById('wl-cal-fold')?.hasAttribute('inert') === false) return;
    e.stopImmediatePropagation(); e.preventDefault();
  }, true);
  const wait = setInterval(() => {
    if (!state.loaded) return;
    clearInterval(wait);
    openWellness('');
  }, 250);
}
