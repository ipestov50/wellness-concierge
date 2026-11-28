import { CATEGORIES, URGENCY_LABEL, TZ } from '../const.js';
import { setStatus, toggleDone, isDone, archiveRequests } from '../actions.js';
import { optionsBadge, openOptions } from '../options.js';
import { birthdayInfo } from '../birthday.js';
import { smartBar, bindSmart } from '../smart.js';
import { suggestionsBlock, refreshSuggestions } from '../suggest.js';
import { precheckBlock } from '../precheck.js';
import { viewSkeleton } from '../router.js';
// календарь — отдельный модуль, грузится при первом открытии
let cal$ = null, calLoading = null;
let arc$ = null, arcLoading = null;
const loadArc = () => arcLoading || (arcLoading = import('./archive.js').then((m) => { arc$ = m; render(); }).catch(() => { arcLoading = null; }));
const loadCal = () => calLoading || (calLoading = import('./calendar.js').then((m) => { cal$ = m; render(); }).catch(() => { calLoading = null; }));
import { dayView, bindDay } from './myday.js';
import { backupDue, daysSinceBackup } from '../backup.js';
import { columns, statusLabel, isClosed, effectiveStatus, KINDS } from '../statuses.js';
import { esc, fmtDeadline, fmtMoney, toast, field, options, openModal } from '../ui.js';
import { state, byId, save, remove, updateWhere } from '../data.js';
import { ui, render, smoothRender, registerView } from '../router.js';
import { editRequest } from '../lazy.js';

const isLate = (r) => r.deadline && !isClosed(r.status) && new Date(r.deadline) < new Date();
const clientName = (id) => byId('clients', id)?.name || 'Без клиента';

export function requestCard(r, { showClient = true } = {}) {
  const c = byId('clients', r.client_id);
  const p = byId('partners', r.partner_id);
  const late = isLate(r);
  const allergic = c && (c.allergies?.length || c.diet?.length || c.health?.length);
  const done = isDone(r);
  const closed = isClosed(r.status);
  return `<div class="card-wrap${done ? ' is-done' : closed ? ' is-closed' : ''}"><button class="card" data-req="${r.id}" type="button">
    <div class="who"><span class="cat" title="${esc(r.category)}">${CATEGORIES[r.category] || '📌'}</span>${showClient ? esc(clientName(r.client_id)) : esc(r.summary)}${c?.vip && showClient ? ' <span class="vip">★</span>' : ''}</div>
    ${showClient ? `<div class="sum">${esc(r.summary)}</div>` : ''}
    <div class="meta">
      ${r.urgency && r.urgency !== 'normal' ? `<span class="pill u-${esc(r.urgency)}">${esc(URGENCY_LABEL[r.urgency] || '')}</span>` : ''}
      ${r.deadline ? `<span class="${late ? 'late' : ''}">${late ? 'Просрочено · ' : ''}${esc(fmtDeadline(r.deadline))}</span>` : ''}
      ${r.budget_amount != null ? `<span>${esc(fmtMoney(r.budget_amount, r.currency))}</span>` : ''}
      ${p ? `<span>· ★ ${esc(p.name)}</span>` : ''}${r.venue?.name ? `<span class="card-venue">· 📍 ${esc(r.venue.name)}</span>` : ''}
    </div>
    ${optionsBadge(r) ? `<div class="flags">${optionsBadge(r)}</div>` : ''}
    ${allergic || r.needs_review || r.needs_approval ? `<div class="flags">
      ${allergic ? '<span class="flag warn">⚠ ограничения</span>' : ''}
      ${r.needs_review ? '<span class="flag">проверить</span>' : ''}
      ${r.needs_approval ? '<span class="flag">одобрение гостя</span>' : ''}</div>` : ''}
    ${(r.checklist?.items || []).length ? `<span class="card-cl"><i style="width:${(r.checklist.items.filter((x) => x.done).length / r.checklist.items.length) * 100}%"></i></span>` : ''}
  </button><button class="card-check${done ? ' on' : ''}" data-complete="${r.id}" type="button" title="${done ? 'Вернуть в работу' : 'Отметить «Сделано»'}" aria-pressed="${done}" aria-label="${done ? 'Вернуть в работу' : 'Сделано'}: ${esc(r.summary)}">${CHECK}</button><button class="card-menu" data-cardmenu="${r.id}" type="button" aria-label="Действия с запросом" aria-haspopup="menu">⋯</button></div>`;
}

// ---------- пакет поездки: 2+ запроса одного гостя в колонке — одна сворачиваемая карточка ----------
const collapsedBundles = new Set();
const pluralPoints = (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'пункт' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'пункта' : 'пунктов'}`;
const dayLabel = (iso) => new Date(iso).toLocaleDateString('ru-RU', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const timeLabel = (iso) => { const t = new Date(iso).toLocaleTimeString('ru-RU', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }); return t === '00:00' ? '' : t; };
// ключ группы: ссылка гостя (share_token = portal_token клиента), иначе клиент, иначе имя
const bundleKey = (r) => { const c = byId('clients', r.client_id); return c?.portal_token ? `t:${c.portal_token}` : r.client_id ? `c:${r.client_id}` : ''; };
let lastToggled = '';
function bundleRow(r, bcol) {
  const done = isDone(r), closed = isClosed(r.status), late = isLate(r);
  const when = r.deadline ? `${dayLabel(r.deadline)}${timeLabel(r.deadline) ? ' · ' + timeLabel(r.deadline) : ''} — ` : '';
  return `<div class="card-wrap brow${done ? ' is-done' : closed ? ' is-closed' : ''}${r.id === lastToggled ? ' pop' : ''}"><button class="card" data-req="${r.id}" type="button"><span class="brow-t${late ? ' late' : ''}">${esc(when)}${esc(r.summary)}${r.venue?.name ? ` · ${esc(r.venue.name)}` : ''}</span>${r.urgency && r.urgency !== 'normal' ? `<span class="pill u-${esc(r.urgency)}">${esc(URGENCY_LABEL[r.urgency] || '')}</span>` : ''}</button><button class="card-check${done ? ' on' : ''}" data-complete="${r.id}"${bcol ? ` data-bcol="${esc(bcol)}"` : ''} type="button" title="${done ? 'Вернуть в работу' : 'Отметить «Сделано»'}" aria-pressed="${done}" aria-label="${done ? 'Вернуть в работу' : 'Сделано'}: ${esc(r.summary)}">${CHECK}</button><button class="card-menu" data-cardmenu="${r.id}" type="button" aria-label="Действия с запросом" aria-haspopup="menu">⋯</button></div>`;
}
function bundleCard(colKey, key, rows, bcol) {
  const nDone = rows.filter(isDone).length, c = byId('clients', rows[0].client_id), id = `${colKey}|${key}`, open = !collapsedBundles.has(id);
  const sorted = [...rows].sort((a, b) => String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
  const dated = sorted.filter((r) => r.deadline), span = dated.length ? (dayLabel(dated[0].deadline) === dayLabel(dated.at(-1).deadline) ? dayLabel(dated[0].deadline) : `${dayLabel(dated[0].deadline)} – ${dayLabel(dated.at(-1).deadline)}`) : '';
  return `<div class="bundle${open ? ' open' : ''}" data-bundle="${esc(id)}"><div class="bundle-h"><button type="button" class="bundle-tg" data-bundle-toggle="${esc(id)}" aria-expanded="${open}"><span class="bundle-ch" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="bundle-n">${esc(c?.name || 'Гость')}${c?.vip ? ' <span class="vip">★</span>' : ''}</span>${span ? `<span class="bundle-d">${esc(span)}</span>` : ''}<span class="bundle-c${nDone && nDone < rows.length ? ' prog' : ''}">${nDone && nDone < rows.length ? `${nDone} / ${rows.length} выполнено` : esc(pluralPoints(rows.length))}</span></button>${c?.portal_token ? `<button type="button" class="bundle-ll" data-bundle-link="${esc(c.portal_token)}" title="Скопировать ссылку гостя">🔗 Live Link</button>` : ''}</div>${open ? `<div class="bundle-b">${sorted.map((r) => bundleRow(r, bcol)).join('')}</div>` : ''}</div>`;
}
// Раскладка доски: пакет — единый чек-лист. Пока в нём есть хоть один не выполненный пункт, весь пакет
// (вместе с уже отмеченными) лежит в рабочей колонке; когда выполнено всё — переезжает в «Выполнено».
function planBoard(list) {
  const cols = columns(), order = new Map(cols.map((c, i) => [c.key, i])), plan = new Map(cols.map((c) => [c.key, []]));
  const colOf = (r) => effectiveStatus(r.status), pos = (rows) => Math.min(...rows.map((r) => r.position ?? 0));
  const loose = [], groups = new Map();
  for (const r of list) {
    const k = bundleKey(r), kind = isDone(r) ? 'done' : isClosed(r.status) ? 'closed' : 'active';
    if (!k || kind === 'closed') { loose.push(r); continue; }
    (groups.get(k) || groups.set(k, []).get(k)).push(r);
  }
  const put = (col, unit) => (plan.get(col) || plan.get(cols[0]?.key))?.push(unit);
  for (const [k, rows] of groups) {
    if (rows.length < 2) { loose.push(...rows); continue; }
    const active = rows.filter((r) => !isDone(r)), done = rows.filter(isDone);
    if (!active.length) { // всё выполнено: пакеты по колонкам «Выполнено»
      const byCol = new Map(); for (const r of done) (byCol.get(colOf(r)) || byCol.set(colOf(r), []).get(colOf(r))).push(r);
      for (const [c, rs] of byCol) rs.length > 1 ? put(c, { type: 'bundle', key: k, col: c, rows: rs, bcol: '' }) : loose.push(...rs);
      continue;
    }
    const byCol = new Map(); for (const r of active) (byCol.get(colOf(r)) || byCol.set(colOf(r), []).get(colOf(r))).push(r);
    const home = [...byCol].sort((x, y) => y[1].length - x[1].length || order.get(x[0]) - order.get(y[0]))[0][0];
    for (const [c, rs] of byCol) {
      const mine = c === home ? [...rs, ...done] : rs;
      mine.length > 1 ? put(c, { type: 'bundle', key: k, col: c, rows: mine, bcol: c }) : loose.push(...mine);
    }
  }
  for (const r of loose) put(colOf(r), { type: 'card', col: colOf(r), rows: [r] });
  for (const u of [...plan.values()].flat()) u.pos = pos(u.rows);
  for (const arr of plan.values()) arr.sort((a, b) => a.pos - b.pos);
  return plan;
}
const columnCards = (colKey, units) => (units.length ? units.map((u) => (u.type === 'bundle' ? bundleCard(colKey, u.key, u.rows, u.bcol) : requestCard(u.rows[0]))).join('') : '<div class="col-empty">Пока ничего нет</div>');

// ---------- меню карточки: изменить, статус, удалить ----------
function closeCardMenu() { document.getElementById('cardmenu')?.remove(); document.getElementById('cardmenu-bg')?.remove(); }
function openCardMenu(id, anchor) {
  closeCardMenu();
  const r = byId('requests', id);
  if (!r) return;
  const m = document.createElement('div');
  m.id = 'cardmenu'; m.className = 'popover'; m.setAttribute('role', 'menu');
  m.innerHTML = `<div class="pop-title">${esc(r.summary)}</div>
    <button type="button" role="menuitem" data-act="edit">✎ Изменить</button>
    ${!isClosed(r.status) ? `<button type="button" role="menuitem" data-act="options">✦ Варианты для гостя</button>` : ''}
    <div class="pop-label">Перенести в</div>
    <div class="pop-statuses">${columns().map(({ key: s, label: l }) =>
      `<button type="button" role="menuitem" data-act="status" data-status="${esc(s)}"${s === r.status ? ' aria-current="true" disabled' : ''}>${s === r.status ? '✓ ' : ''}${esc(l)}</button>`).join('')}</div>
    ${isClosed(r.status) && !r.archived_at ? '<button type="button" role="menuitem" data-act="archive">🗄 В архив</button>' : ''}
    <button type="button" role="menuitem" data-act="delete" class="pop-danger">Удалить</button>`;
  document.body.append(m);
  const a = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  // телефон (или любой сенсорный экран): нижняя шторка — статус меняется одним касанием, без перетаскивания
  if (innerWidth < 768 || matchMedia('(pointer: coarse)').matches) {
    m.classList.add('sheet');
    const bg = document.createElement('div');
    bg.id = 'cardmenu-bg'; bg.className = 'sheet-bg';
    bg.addEventListener('click', closeCardMenu);
    m.before(bg);
    requestAnimationFrame(() => bg.classList.add('open'));
  }
  else {
    m.style.left = Math.max(8, Math.min(a.right - w, innerWidth - w - 8)) + 'px';
    m.style.top = (a.bottom + 6 + h > innerHeight - 8 ? Math.max(8, a.top - h - 6) : a.bottom + 6) + 'px';
  }
  requestAnimationFrame(() => m.classList.add('open'));
  let armed = false;
  m.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    if (b.dataset.act === 'edit') { closeCardMenu(); editRequest(id); }
    else if (b.dataset.act === 'options') { closeCardMenu(); openOptions(id); }
    else if (b.dataset.act === 'archive') { closeCardMenu(); archiveRequests([id]).catch(() => {}); }
    else if (b.dataset.act === 'status') {
      closeCardMenu();
      setStatus(id, b.dataset.status).catch(() => {});
    } else if (b.dataset.act === 'delete') {
      if (!armed) { armed = true; b.textContent = 'Точно удалить? Нажмите ещё раз'; b.classList.add('armed'); return; }
      closeCardMenu();
      try { await remove('requests', id); toast('Запрос удалён'); }
      catch (err) { toast('Не удалось удалить: ' + (err.message || err), 'err'); }
    }
  });
}
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7.2 12.4l3.2 3.2 6.4-6.6"/></svg>';
document.addEventListener('click', (e) => {
  const ck = e.target.closest('[data-complete]');
  if (ck) { e.stopPropagation(); e.preventDefault(); const id = ck.dataset.complete; lastToggled = id; setTimeout(() => { lastToggled = ''; }, 600); (ck.dataset.bcol && isDone(byId('requests', id)) ? setStatus(id, ck.dataset.bcol) : toggleDone(id))?.catch?.(() => {}); return; }
  const bt = e.target.closest('[data-bundle-toggle]');
  if (bt) { e.stopPropagation(); const id = bt.dataset.bundleToggle; collapsedBundles.has(id) ? collapsedBundles.delete(id) : collapsedBundles.add(id); render(); return; }
  const bl = e.target.closest('[data-bundle-link]');
  if (bl) { e.stopPropagation(); e.preventDefault(); const url = `${location.origin}/t/${bl.dataset.bundleLink}`; navigator.clipboard?.writeText(url).then(() => toast('Ссылка гостя скопирована ✓'), () => toast(url)); return; }
  const t = e.target.closest('[data-cardmenu]');
  if (t) { e.stopPropagation(); openCardMenu(t.dataset.cardmenu, t); return; }
  const cm = e.target.closest('[data-colmenu]');
  if (cm) { e.stopPropagation(); openColumnMenu(cm.dataset.colmenu, cm); return; }
  if (e.target.closest('#colAdd')) { editColumn(null); return; }
  const ac = e.target.closest('[data-archive-col]');
  if (ac) { e.stopPropagation(); ac.disabled = true; archiveRequests(state.requests.filter((r) => !r.archived_at && effectiveStatus(r.status) === ac.dataset.archiveCol).map((r) => r.id)).catch(() => { ac.disabled = false; }); return; }
  if (!e.target.closest('#cardmenu')) closeCardMenu();
  const bo = e.target.closest('[data-cl-open]');
  if (bo) { ui.tab = 'clients'; ui.client = bo.dataset.clOpen; ui.q = ''; render(); scrollTo(0, 0); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCardMenu(); });
addEventListener('resize', closeCardMenu);

function boardView(list) {
  const cols = columns(), plan = planBoard(list);
  return `<div class="board" id="board">${cols.map((c) => {
      const units = plan.get(c.key) || [], items = units.flatMap((u) => u.rows);
      return `<section class="col${c.kind === 'done' ? ' col-done' : c.kind !== 'active' ? ' archived' : ''}" data-status="${esc(c.key)}">
        <h3><span class="col-name">${esc(c.label)}</span><span class="col-count">${items.length}</span>
          ${c.kind !== 'active' && items.length ? `<button class="col-arc" data-archive-col="${esc(c.key)}" type="button" title="Убрать выполненные с доски в архив — история гостя сохранится">🗄 В архив</button>` : ''}
          <button class="col-menu" data-colmenu="${c.id}" type="button" aria-label="Настроить колонку «${esc(c.label)}»">⋯</button></h3>
        <div class="col-body">${columnCards(c.key, units)}</div>
      </section>`;
    }).join('')}
    <button class="col-add" id="colAdd" type="button"><span>＋</span>Новая колонка</button></div>
    <p class="hint board-hint">Карточки перетаскиваются между колонками (на телефоне — нажмите и подержите). Кружок ✓ на карточке или перенос в «Выполнено» — одно и то же: запрос закрывается везде. Колонки настраиваются кнопкой ⋯.</p>`;
}

// ---------- настройка колонок ----------
function editColumn(id) {
  const c = id ? state.statuses.find((x) => x.id === id) : { label: '', kind: 'active' };
  if (!c) return;
  const count = id ? state.requests.filter((r) => effectiveStatus(r.status) === c.key).length : 0;
  const others = columns().filter((x) => x.id !== id);
  const body =
    field('label', 'Название колонки', `<input id="f-label" name="label" type="text" required value="${esc(c.label)}" placeholder="Например: Ждём партнёра" autocomplete="off">`) +
    field('kind', 'Тип', `<select id="f-kind" name="kind">${options(KINDS, c.kind)}</select>`,
      'Запросы в рабочих колонках попадают в «Мой день». «Выполнено» и «Архив» закрывают запрос во всём приложении.') +
    (id && count ? field('move_to', `При удалении перенести карточки (${count}) в`, `<select id="f-move_to" name="move_to">${options(others.map((x) => [x.key, x.label]), others.find((x) => x.kind === 'active')?.key)}</select>`) : '');
  openModal({
    title: id ? 'Колонка' : 'Новая колонка',
    body,
    onSave: async (v) => {
      if (id) await save('statuses', id, { label: v.label.trim(), kind: v.kind });
      else {
        const last = columns().filter((x) => x.kind === 'active').at(-1);
        const after = columns().find((x) => x.position > (last?.position ?? 0));
        const position = last ? (after ? (last.position + after.position) / 2 : last.position + 1) : 1;
        await save('statuses', null, { key: 'c_' + Math.random().toString(36).slice(2, 10), label: v.label.trim(), kind: v.kind, position });
      }
      toast(id ? 'Колонка сохранена' : 'Колонка добавлена');
    },
    onDelete: id ? async () => {
      if (columns().length <= 1) throw new Error('нужна хотя бы одна колонка');
      if (count) {
        const target = document.getElementById('f-move_to')?.value;
        if (!target) throw new Error('выберите, куда перенести карточки');
        await updateWhere('requests', 'status', c.key, { status: target });
      }
      await remove('statuses', id);
      toast(`Колонка «${c.label}» удалена${count ? ', карточки перенесены' : ''}`);
    } : null,
  });
}

async function moveColumn(id, dir) {
  const list = columns();
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const a = list[i], b = list[j];
  const pa = a.position, pb = b.position;
  Object.assign(a, { position: pb }); Object.assign(b, { position: pa }); render();
  try { await Promise.all([save('statuses', a.id, { position: pb }), save('statuses', b.id, { position: pa })]); }
  catch (err) { toast('Не удалось переставить: ' + (err.message || err), 'err'); }
}

function openColumnMenu(id, anchor) {
  closeCardMenu();
  const c = state.statuses.find((x) => x.id === id);
  if (!c) return;
  const list = columns(), i = list.findIndex((x) => x.id === id);
  const m = document.createElement('div');
  m.id = 'cardmenu'; m.className = 'popover'; m.setAttribute('role', 'menu');
  m.innerHTML = `<div class="pop-title">${esc(c.label)}</div>
    <button type="button" data-act="edit">✎ Переименовать или изменить тип</button>
    <button type="button" data-act="left"${i === 0 ? ' disabled' : ''}>← Сдвинуть левее</button>
    <button type="button" data-act="right"${i === list.length - 1 ? ' disabled' : ''}>Сдвинуть правее →</button>
    <button type="button" data-act="add">＋ Новая колонка</button>
    <button type="button" data-act="delete" class="pop-danger">Удалить колонку…</button>`;
  placePopover(m, anchor);
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    closeCardMenu();
    if (b.dataset.act === 'edit' || b.dataset.act === 'delete') editColumn(id);
    else if (b.dataset.act === 'add') editColumn(null);
    else moveColumn(id, b.dataset.act === 'left' ? -1 : 1);
  });
}

function placePopover(m, anchor) {
  document.body.append(m);
  const a = anchor.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  if (innerWidth <= 520) m.classList.add('sheet');
  else {
    m.style.left = Math.max(8, Math.min(a.right - w, innerWidth - w - 8)) + 'px';
    m.style.top = (a.bottom + 6 + h > innerHeight - 8 ? Math.max(8, a.top - h - 6) : a.bottom + 6) + 'px';
  }
  requestAnimationFrame(() => m.classList.add('open'));
}

// заметки дня: резервная копия и ближайшие дни рождения
function dayNotes() {
  const bdays = state.clients.map((c) => ({ c, b: birthdayInfo(c.birthday) })).filter(({ b }) => b && b.days <= 7).sort((x, y) => x.b.days - y.b.days);
  const backup = backupDue();
  if (!backup && !bdays.length) return '';
  return `<section class="day-notes">
    ${backup ? `<div class="hero-note">💾 ${daysSinceBackup() == null ? 'Копию ещё не делали' : `Последняя копия ${daysSinceBackup()} дн. назад`} · <button type="button" data-backup>Сохранить копию</button></div>` : ''}
    ${bdays.length ? `<div class="hero-bdays">🎂 ${bdays.map(({ c, b }) =>
      `<button type="button" data-cl-open="${c.id}">${esc(c.name.replace(/\s*\(.*?\)/g, ''))} — ${b.days === 0 ? 'сегодня' : b.days === 1 ? 'завтра' : esc(b.day + ' ' + b.text.split(' ')[1])}</button>`).join(', ')}</div>` : ''}
  </section>`;
}

function view(app) {
  const q = ui.q.trim().toLowerCase();
  const list = state.requests.filter((r) => !q ||
    [r.summary, clientName(r.client_id), r.original_message, r.category].join(' ').toLowerCase().includes(q));
  const open = state.requests.filter((r) => !isClosed(r.status)).length;
  const archivedN = state.requests.filter((r) => r.archived_at).length;
  if (!['day', 'board', 'calendar', 'archive'].includes(ui.reqView)) ui.reqView = 'day';
  const arc = ui.reqView === 'archive';
  const board = ui.reqView === 'board' || arc;
  const cal = ui.reqView === 'calendar';
  const myday = ui.reqView === 'day';
  const toolbar = `<div class="bar toolbar">
      <div class="seg" role="tablist" aria-label="Вид">
        <button type="button" data-view="day" aria-selected="${myday}">Мой день</button>
        <button type="button" data-view="board" aria-selected="${board}">Доска</button>
        <button type="button" data-view="calendar" aria-selected="${cal}">Календарь</button>
      </div>
      ${myday ? '' : `<div class="grow search"><input type="search" id="q" placeholder="Поиск по запросам и гостям" value="${esc(ui.q)}" autocomplete="off"></div>`}
      ${board && !arc ? `<span class="count">Открытых: ${open}</span>` : ''}
      ${board ? `<button type="button" class="btn small arc-btn${arc ? ' on' : ''}" data-arc-toggle aria-pressed="${arc}">${arc ? '← Доска' : `🗄 Архив${archivedN ? ' · ' + archivedN : ''}`}</button>` : ''}
    </div>`;
  app.innerHTML = myday
    ? `<div class="stack daystack">${dayNotes()}${precheckBlock()}${suggestionsBlock()}${smartBar()}${toolbar}${dayView()}</div>`
    : `<div class="board-top">${precheckBlock()}${smartBar()}${toolbar}</div>${cal ? (cal$ ? cal$.calendarView(list) : (loadCal(), viewSkeleton())) : arc ? (arc$ ? arc$.archiveView(list) : (loadArc(), viewSkeleton())) : boardView(list.filter((r) => !r.archived_at))}`;
  if (myday) refreshSuggestions();
  app.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => {
    ui.reqView = b.dataset.view;
    try { localStorage.setItem('reqView', ui.reqView); } catch {}
    smoothRender();
  });
  app.querySelector('[data-arc-toggle]')?.addEventListener('click', () => { ui.reqView = arc ? 'board' : 'archive'; smoothRender(); scrollTo(0, 0); });
  if (board && !arc) { enableDrag(app.querySelector('#board')); enableGlass(app.querySelector('#board')); }
  if (cal && cal$) cal$.bindCalendar(app);
  if (myday) bindDay(app);
  bindSmart(app);
}
registerView('requests', view);

// ---------- Warm Glass: прожектор, микро-наклон, всплеск счётчиков (только мышь) ----------
const colCounts = new Map();
function popCounters(board) {
  board.querySelectorAll('.col').forEach((col) => {
    const k = col.dataset.status, n = col.querySelector('.col-count'); if (!n) return;
    if (colCounts.has(k) && colCounts.get(k) !== n.textContent) { n.classList.add('pop'); setTimeout(() => n.classList.remove('pop'), 400); }
    colCounts.set(k, n.textContent);
  });
}
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let glRaf = 0;
function enableGlass(board) {
  const hit = (t) => t.closest('.card-wrap:not(.brow), .bundle');
  board.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || dragActive || calm.matches) return;
    const el = hit(e.target); if (!el) return;
    cancelAnimationFrame(glRaf);
    glRaf = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      el.style.setProperty('--x', `${e.clientX - r.left}px`); el.style.setProperty('--y', `${e.clientY - r.top}px`);
      if (el.classList.contains('open')) return; // раскрытый пакет не наклоняем: ○, ⋯ и Live Link остаются неподвижными
      el.style.setProperty('--ry', `${((px - .5) * 6).toFixed(2)}deg`); el.style.setProperty('--rx', `${((.5 - py) * 5).toFixed(2)}deg`);
    });
  });
  board.addEventListener('pointerout', (e) => { const el = hit(e.target); if (el && !el.contains(e.relatedTarget)) { el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); } });
  board.addEventListener('pointerdown', (e) => { const el = hit(e.target); if (el) { el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); } });
  popCounters(board);
}

// ---------- перетаскивание (мышь и палец) ----------
let suppressClick = false;
document.addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; } }, true);
let dragActive = false;
document.addEventListener('touchmove', (e) => { if (dragActive) e.preventDefault(); }, { passive: false });

function enableDrag(board) {
  board.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.card[data-req]');
    if (!card || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const touch = e.pointerType !== 'mouse';
    const sx = e.clientX, sy = e.clientY;
    let x = sx, y = sy, ghost = null, timer = null, raf = null, overCol = null;
    const rect = card.getBoundingClientRect();
    const dx = sx - rect.left, dy = sy - rect.top;

    const start = () => {
      dragActive = true;
      card.classList.add('dragging');
      ghost = card.cloneNode(true);
      ghost.classList.add('ghost');
      ghost.style.width = rect.width + 'px';
      document.body.append(ghost);
      document.body.classList.add('is-dragging');
      if (navigator.vibrate && touch) navigator.vibrate(15);
      move();
      tick();
    };
    const move = () => {
      if (!ghost) return;
      ghost.style.transform = `translate(${x - dx}px, ${y - dy}px) rotate(1.5deg)`;
      const el = document.elementFromPoint(x, y)?.closest('.col');
      if (el !== overCol) { overCol?.classList.remove('over'); overCol = el; overCol?.classList.add('over'); }
    };
    const tick = () => {
      const b = board.getBoundingClientRect();
      const edge = 48;
      if (x < b.left + edge) board.scrollLeft -= 12; else if (x > b.right - edge) board.scrollLeft += 12;
      if (y < 60) window.scrollBy(0, -10); else if (y > innerHeight - 60) window.scrollBy(0, 10);
      raf = requestAnimationFrame(tick);
    };
    const onMove = (ev) => {
      x = ev.clientX; y = ev.clientY;
      const dist = Math.hypot(x - sx, y - sy);
      if (!ghost) {
        if (touch) { if (dist > 10) cleanup(); return; } // палец двигается — это прокрутка
        if (dist > 6) start();
        return;
      }
      move();
    };
    const cleanup = () => {
      clearTimeout(timer); cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      ghost?.remove(); card.classList.remove('dragging'); overCol?.classList.remove('over');
      document.body.classList.remove('is-dragging');
      dragActive = false;
    };
    const onCancel = () => cleanup();
    const onUp = () => {
      const wasDragging = !!ghost;
      const col = overCol;
      cleanup();
      if (!wasDragging) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 50);
      if (col) drop(card.dataset.req, col, y);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    if (touch) timer = setTimeout(start, 350);
  });
}

async function drop(id, col, y) {
  const r = byId('requests', id);
  if (!r) return;
  const status = col.dataset.status;
  const cards = [...col.querySelectorAll('.card[data-req]')].filter((c) => c.dataset.req !== id);
  let idx = cards.findIndex((c) => { const b = c.getBoundingClientRect(); return y < b.top + b.height / 2; });
  if (idx < 0) idx = cards.length;
  const pos = (el) => byId('requests', el.dataset.req)?.position;
  const prev = cards[idx - 1] && pos(cards[idx - 1]);
  const next = cards[idx] && pos(cards[idx]);
  const position = prev != null && next != null ? (prev + next) / 2 : prev != null ? prev + 1 : next != null ? next - 1 : Date.now() / 1000;
  if (status === r.status && position === r.position) return;
  // тот же путь, что у «Сделано» в «Моём дне» и в профиле: статус меняется сразу везде
  setStatus(id, status, { position, quiet: status === r.status }).catch(() => {});
}

export { editRequest };

