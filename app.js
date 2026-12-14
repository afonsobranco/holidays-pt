import * as C from './core.js';
import * as G from './gcal.js';

/* ---------- Storage (keys prefixed: the origin is shared with the hub and other tools) ---------- */
const K = { data: 'holidays-pt-data', theme: 'holidays-pt-theme', ui: 'holidays-pt-ui', cal: 'holidays-pt-cal', calConnecting: 'holidays-pt-cal-connecting', backup: 'holidays-pt-backup' };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
};
const loadJSON = (k, fb) => { try { const v = JSON.parse(store.get(k)); return v ?? fb; } catch (e) { return fb; } };

let data = C.normData(loadJSON(K.data, null));
const today = () => C.todayISO();
const thisYear = () => +today().slice(0, 4);
let ui = { tab: 'calendar', view: 'year', year: thisYear(), month: +today().slice(5, 7), n: 5, setupDone: false, ...loadJSON(K.ui, {}) };
if (ui.year < 2000 || ui.year > 2100) ui.year = thisYear();
let sel = null; // { a, b } selected days in the month view
let calState = { status: 'off', msg: '', lastSyncAt: 0, hash: '', ...loadJSON(K.cal, {}) };

const TS = () => window.TunaSync && window.TunaSync.register ? window.TunaSync : null;
let saveWarned = false;
function save(notify = true) {
  if (!store.set(K.data, JSON.stringify(data)) && !saveWarned) { saveWarned = true; toast('Não foi possível guardar neste dispositivo (armazenamento cheio ou bloqueado). Exporte uma cópia de segurança.'); }
  if (notify) { TS()?.changed('holidays-pt'); scheduleCal(); }
}
const saveUI = () => store.set(K.ui, JSON.stringify({ view: ui.view, year: ui.year, month: ui.month, n: ui.n, setupDone: ui.setupDone }));
const saveCal = () => store.set(K.cal, JSON.stringify({ lastSyncAt: calState.lastSyncAt, hash: calState.hash, calendarId: calState.calendarId || '', calendars: calState.calendars || [] }));

/* ---------- Helpers ---------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const cal = () => C.makeCalendar(data.settings, data.leave);
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'agora mesmo'; if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24); return d === 1 ? 'ontem' : `há ${d} dias`;
}

/* ---------- Toast + undo ---------- */
let toastTimer;
function toast(msg, undo) {
  const el = $('#toast'), btn = $('#toast-btn');
  const host = [...document.querySelectorAll('dialog[open]')].pop();
  if (host && el.parentNode !== host) host.appendChild(el); else if (!host && el.parentNode !== document.body) document.body.appendChild(el);
  $('#toast-text').textContent = msg;
  btn.hidden = !undo;
  btn.onclick = undo ? () => { el.hidden = true; undo(); } : null;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 5000 : 4000);
}
/* Every change goes through commit(): snapshot, change, save, render, and offer Undo. */
function commit(msg, fn) {
  const snap = JSON.stringify(data);
  fn();
  data = C.normData(data);
  save(); render();
  if (msg) toast(msg, () => { data = C.normData(JSON.parse(snap)); save(); render(); toast('Anulado'); });
}

/* ---------- Confirm ---------- */
function confirmBox(title, text, yes, { danger = false, check = '' } = {}) {
  return new Promise((resolve) => {
    const d = $('#confirm-dlg');
    $('#cf-title').textContent = title; $('#cf-text').textContent = text; $('#cf-yes').textContent = yes;
    $('#cf-yes').className = 'btn ' + (danger ? 'danger' : 'primary');
    $('#cf-check-row').hidden = !check; $('#cf-check-text').textContent = check; $('#cf-check').checked = false;
    const done = (v) => { d.close(); $('#cf-yes').onclick = $('#cf-no').onclick = null; d.onclose = null; resolve(v); };
    $('#cf-yes').onclick = () => done({ ok: true, checked: $('#cf-check').checked });
    $('#cf-no').onclick = () => done(false);
    d.onclose = () => resolve(false);
    d.showModal();
  });
}
$$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); }));

/* ---------- Theme ---------- */
const mq = matchMedia('(prefers-color-scheme: dark)');
const effectiveTheme = () => document.documentElement.dataset.theme || (mq.matches ? 'dark' : 'light');
function paintThemeBtn() {
  const dark = effectiveTheme() === 'dark', b = $('#theme-btn');
  b.innerHTML = icon(dark ? 'sun' : 'moon');
  b.setAttribute('aria-label', dark ? 'Mudar para o modo claro' : 'Mudar para o modo escuro');
  b.title = b.getAttribute('aria-label');
}
$('#theme-btn').addEventListener('click', () => {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  if ((next === 'dark') === mq.matches) { delete document.documentElement.dataset.theme; store.del(K.theme); }
  else { document.documentElement.dataset.theme = next; store.set(K.theme, next); }
  paintThemeBtn();
});
mq.addEventListener?.('change', paintThemeBtn);

/* ---------- Tabs ---------- */
const TABS = ['calendar', 'ideas', 'leave', 'settings'];
function setTab(tab, fromHash) {
  ui.tab = TABS.includes(tab) ? tab : 'calendar';
  $('#toast').hidden = true; clearTimeout(toastTimer);
  for (const t of TABS) $(`#view-${t}`).hidden = t !== ui.tab;
  $$('[data-tab]').forEach((b) => { if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $('#yearbar').hidden = ui.tab === 'settings';
  if (ui.tab !== 'calendar') setSel(null);
  if (ui.tab === 'settings') { const ts = TS(); if (ts && ts.preload) ts.preload(); } // Google's script ready before a Connect tap (popup blockers)
  if (!fromHash) history.replaceState(null, '', ui.tab === 'calendar' ? location.pathname + location.search : '#' + ui.tab);
  window.scrollTo(0, 0);
  if (ui.tab === 'calendar' && !fromHash) focusCurrentMonth();
}
$$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
addEventListener('hashchange', () => setTab(location.hash.slice(1), true));

/* ---------- Year bar ---------- */
function setYear(y) { ui.year = Math.max(2000, Math.min(2100, y)); setSel(null); saveUI(); render(); }
$('#yr-prev').addEventListener('click', () => setYear(ui.year - 1));
$('#yr-next').addEventListener('click', () => setYear(ui.year + 1));
$('#yr-today').addEventListener('click', () => { ui.month = +today().slice(5, 7); setYear(thisYear()); focusCurrentMonth(); });
/* The year grid opens on the current month: scroll it into view if it isn't already. */
function focusCurrentMonth() {
  if (ui.tab !== 'calendar' || ui.view !== 'year' || ui.year !== thisYear()) return;
  const el = document.querySelector(`#year-view .mini[data-m="${+today().slice(5, 7)}"]`);
  if (!el) return;
  const r = el.getBoundingClientRect(), tb = document.querySelector('.tabbar'), bottom = innerHeight - (tb && getComputedStyle(tb).display !== 'none' ? tb.offsetHeight : 0);
  if (r.top < 0 || r.bottom > bottom) el.scrollIntoView({ block: 'center', behavior: 'auto' });
}
function renderYearbar() {
  $('#yr-label').textContent = ui.year;
  $('#yr-today').hidden = ui.year === thisYear();
  const st = C.yearStats(data, ui.year, today());
  $('#yr-left').innerHTML = `<b class="${st.remaining < 0 ? 'neg' : ''}">${C.fmtNum(st.remaining)} de ${C.fmtNum(st.total)}</b>dias de férias por gozar${st.planned ? ` · ${C.fmtNum(st.planned)} planeados` : ''}`;
  const mun = data.settings.municipality;
  $('#brand-sub').textContent = `Portugal${mun ? ' · ' + mun : ''}`;
}

/* ---------- Calendar ---------- */
function dayInfo(d, c, sug) {
  const hols = c.holidays(d);
  const off = hols.filter((h) => h.off), opt = hols.filter((h) => !h.off);
  const l = data.leave[d];
  const free = c.isFreeDay(d);
  const cls = [];
  let tag = '';
  if (C.isWeekend(d)) cls.push('we');
  if (off.length) { cls.push('hol'); tag = '★'; }
  else if (opt.length) cls.push('opt');
  if (l && !free) { cls.push(l.s === 'planned' ? 'plan' : 'leave'); tag = l.h ? '½' : l.s === 'planned' ? 'Plan' : 'Fér'; if (l.h) cls.push('half'); }
  if (sug && sug.has(d) && !l) cls.push('sug');
  if (d === today()) cls.push('today');
  const parts = [C.fmtDay(d)];
  for (const h of off) parts.push(`${h.name} (feriado)`);
  for (const h of opt) parts.push(`${h.name} (facultativo, sem folga)`);
  if (l && !free) parts.push(l.s === 'planned' ? 'férias planeadas' : 'férias marcadas', ...(l.h ? [l.h === 'am' ? 'só de manhã' : 'só à tarde'] : []));
  if (sug && sug.has(d) && !l) parts.push('bom dia para fazer ponte');
  return { cls, tag, label: parts.join(', ') };
}

function suggestionDays() {
  const s = new Set();
  for (const b of C.bestBridges(ui.year, data.settings, data.leave, { today: today(), limit: 8 })) b.leaveDays.forEach((d) => s.add(d));
  return s;
}

function renderCalendar() {
  $$('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === ui.view)));
  $('#year-view').hidden = ui.view !== 'year';
  $('#month-view').hidden = ui.view !== 'month';
  $('#cal-tip').textContent = ui.view === 'year' ? 'Toque num mês e depois nos dias para marcar férias.' : 'Toque num dia, ou em dois para escolher um intervalo.';
  $('#setup-banner').hidden = !!(data.settings.municipality || data.settings.customMunicipal || ui.setupDone);
  const c = cal(), sug = suggestionDays(), t = today();
  if (ui.view === 'year') {
    let html = '';
    for (let m = 1; m <= 12; m++) {
      const n = daysWithLeave(ui.year, m, c);
      const isCur = ui.year === thisYear() && m === +t.slice(5, 7);
      html += `<div class="card mini${isCur ? ' cur' : ''}" data-m="${m}"><button type="button" class="mini-h" data-month="${m}" aria-label="${C.cap(C.MONTHS[m - 1])} de ${ui.year}${n ? `, ${C.leaveDays(n)}` : ''}: abrir">${C.cap(C.MONTHS[m - 1])}${n ? `<small>${C.fmtNum(n)} fér.</small>` : ''}</button><div class="mgrid" aria-hidden="true">`;
      html += ['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((w) => `<span class="wd">${w}</span>`).join('');
      const first = C.iso(ui.year, m, 1), lead = (C.dow(first) + 6) % 7;
      html += '<span></span>'.repeat(lead);
      for (let day = 1; day <= C.daysInMonth(ui.year, m); day++) {
        const d = C.iso(ui.year, m, day), info = dayInfo(d, c, sug);
        if (d < t && !info.cls.includes('hol') && !info.cls.includes('leave') && !info.cls.includes('plan')) info.cls.push('past');
        html += `<span class="d ${info.cls.join(' ')}">${day}</span>`;
      }
      html += '</div></div>';
    }
    $('#year-view').innerHTML = html;
  } else renderMonth(c, sug);
}
function daysWithLeave(y, m, c) {
  let n = 0;
  for (const d of Object.keys(data.leave)) if (+d.slice(0, 4) === y && +d.slice(5, 7) === m) n += c.leaveCost(d);
  return n;
}
function renderMonth(c, sug) {
  const y = ui.year, m = ui.month;
  let html = `<div class="month-h"><button type="button" class="icon-btn sm plain" data-mnav="-1" aria-label="Mês anterior">${icon('left')}</button><h2>${C.cap(C.MONTHS[m - 1])} de ${y}</h2><button type="button" class="icon-btn sm plain" data-mnav="1" aria-label="Mês seguinte">${icon('right')}</button></div>`;
  html += `<div class="bgrid">` + ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((w) => `<span class="wd" aria-hidden="true">${w}</span>`).join('');
  const first = C.iso(y, m, 1), lead = (C.dow(first) + 6) % 7;
  html += '<span class="blank"></span>'.repeat(lead);
  const lo = sel ? (sel.a < sel.b ? sel.a : sel.b) : null, hi = sel ? (sel.a < sel.b ? sel.b : sel.a) : null;
  for (let day = 1; day <= C.daysInMonth(y, m); day++) {
    const d = C.iso(y, m, day), info = dayInfo(d, c, sug);
    const isSel = sel && d >= lo && d <= hi;
    if (isSel) info.cls.push('sel');
    html += `<button type="button" class="d ${info.cls.join(' ')}" data-d="${d}" aria-pressed="${!!isSel}" aria-label="${esc(info.label)}"><span>${day}</span>${info.tag ? `<span class="tag${info.tag === '★' ? ' star' : ''}" aria-hidden="true">${info.tag}</span>` : ''}</button>`;
  }
  html += '</div>';
  // What's in this month
  const items = [];
  for (const h of C.holidaysFor(y, data.settings)) if (+h.date.slice(5, 7) === m) items.push({ d: h.date, html: `<span class="nm">${esc(h.name)}${h.kind === 'municipal' || h.kind === 'carnival' || h.kind === 'regional' ? ` <span class="pill ${h.off ? 'hol' : 'opt'}">${h.kind === 'carnival' ? (h.off ? 'Folga' : 'Facultativo') : h.kind === 'municipal' ? 'Municipal' : 'Regional'}</span>` : ''}<small>${esc(h.pt)}${C.isWeekend(h.date) ? ' · ao fim de semana' : ''}</small></span>` });
  for (const b of C.leaveBlocks(data, { year: y })) if (+b.start.slice(5, 7) === m || +b.end.slice(5, 7) === m) items.push({ d: b.start, html: `<span class="nm">${esc(C.leaveTitle(b))} <span class="pill ${b.status === 'planned' ? 'planned' : b.end < today() ? 'taken' : 'booked'}">${C.plural(b.cost, 'dia')}</span><small>${esc(C.fmtRange(b.start, b.end))}</small></span>` });
  items.sort((a, b) => (a.d < b.d ? -1 : 1));
  html += items.length ? `<ul class="day-list">${items.map((i) => `<li><span class="dt">${esc(`${C.WD3[C.dow(i.d)]} ${+i.d.slice(8)}`)}</span>${i.html}</li>`).join('')}</ul>` : `<p class="hint" style="margin:12px 4px 0">Sem feriados nem férias este mês.</p>`;
  $('#month-view').innerHTML = html;
}
$('#year-view').addEventListener('click', (e) => {
  const b = e.target.closest('[data-month]'); if (!b) return;
  ui.month = +b.dataset.month; ui.view = 'month'; saveUI(); renderCalendar(); $('#month-view').scrollIntoView({ block: 'nearest' });
});
$$('[data-view]').forEach((b) => b.addEventListener('click', () => { ui.view = b.dataset.view; if (ui.view === 'year') setSel(null); saveUI(); renderCalendar(); if (ui.view === 'year') focusCurrentMonth(); }));
$('#month-view').addEventListener('click', (e) => {
  const nav = e.target.closest('[data-mnav]');
  if (nav) {
    let m = ui.month + +nav.dataset.mnav, y = ui.year;
    if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
    ui.month = m; if (y !== ui.year) { ui.year = y; saveUI(); render(); } else { saveUI(); renderCalendar(); }
    return;
  }
  const b = e.target.closest('[data-d]'); if (!b) return;
  const d = b.dataset.d;
  if (!sel) sel = { a: d, b: d };
  else if (sel.a === sel.b) sel = d === sel.a ? null : { a: sel.a, b: d };
  else sel = { a: d, b: d };
  setSel(sel);
  const again = $(`#month-view [data-d="${d}"]`); again && again.focus();
});

/* ---------- Selection + action bar ---------- */
function setSel(s) {
  sel = s;
  if (ui.tab === 'calendar' && ui.view === 'month') renderCalendar();
  renderActbar();
}
function renderActbar() {
  const bar = $('#actbar');
  if (!sel) { bar.hidden = true; document.body.classList.remove('has-actbar'); return; }
  const lo = sel.a < sel.b ? sel.a : sel.b, hi = sel.a < sel.b ? sel.b : sel.a;
  const work = C.workdaysBetween(lo, hi, data.settings, data.leave);
  const existing = [...C.eachDay(lo, hi)].filter((d) => data.leave[d]);
  const c = cal();
  $('#act-title').textContent = C.fmtRange(lo, hi);
  let sub;
  if (!work.length) {
    const h = [...C.eachDay(lo, hi)].flatMap((d) => c.holidays(d).filter((x) => x.off).map((x) => x.name));
    sub = h.length ? `${h[0]}: não precisa de férias` : 'Fim de semana: não precisa de férias';
  } else {
    const booked = existing.filter((d) => !c.isFreeDay(d));
    sub = `${C.leaveDays(work.length)}${booked.length ? ` · ${booked.length} já marcados ou planeados` : ''}`;
    const st = C.yearStats(data, +lo.slice(0, 4), today());
    const newDays = work.filter((d) => !data.leave[d] || data.leave[d].h).length;
    if (newDays && st.remaining - newDays < 0) sub += ` · acima dos dias a que tem direito`;
  }
  $('#act-sub').textContent = sub;
  let btns = '';
  if (work.length) {
    btns += `<button type="button" class="btn ok small" data-act="booked">${icon('check')}Marcar</button><button type="button" class="btn small" data-act="planned">Planear</button>`;
    if (data.settings.halfDays && work.length === 1) btns += `<button type="button" class="btn small" data-act="am" aria-label="Meio dia, de manhã">½ manhã</button><button type="button" class="btn small" data-act="pm" aria-label="Meio dia, à tarde">½ tarde</button>`;
  }
  if (existing.length) btns += `<button type="button" class="btn small danger" data-act="remove">${icon('trash')}Remover</button>`;
  $('#act-btns').innerHTML = btns;
  bar.hidden = false; document.body.classList.add('has-actbar');
}
$('#act-close').addEventListener('click', () => setSel(null));
$('#act-btns').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b || !sel) return;
  const lo = sel.a < sel.b ? sel.a : sel.b, hi = sel.a < sel.b ? sel.b : sel.a;
  const act = b.dataset.act;
  const work = C.workdaysBetween(lo, hi, data.settings, data.leave);
  const range = C.fmtRange(lo, hi);
  if (act === 'remove') {
    const n = [...C.eachDay(lo, hi)].filter((d) => data.leave[d]).length;
    commit(`${n === 1 ? 'Removido 1 dia' : `Removidos ${n} dias`} · ${range}`, () => { for (const d of C.eachDay(lo, hi)) delete data.leave[d]; });
  } else if (act === 'am' || act === 'pm') {
    commit(`Meio dia (${act === 'am' ? 'manhã' : 'tarde'}) · ${C.fmtDay(work[0])}`, () => { data.leave[work[0]] = { s: (data.leave[work[0]] || {}).s || 'booked', h: act }; });
  } else {
    commit(`${(act === 'planned' ? 'Planead' : 'Marcad') + (work.length === 1 ? 'o' : 'os')} ${C.leaveDays(work.length)} · ${range}`, () => { for (const d of work) data.leave[d] = { s: act }; });
    const st = C.yearStats(data, +lo.slice(0, 4), today());
    if (st.remainingIfPlanned < 0) setTimeout(() => toast(`Atenção: são mais ${C.fmtNum(-st.remainingIfPlanned)} do que os dias a que tem direito em ${lo.slice(0, 4)}`), 1800);
  }
  setSel(null);
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && sel && !document.querySelector('dialog[open]')) setSel(null); });

/* ---------- Long weekends ---------- */
function ideaRow(b, c) {
  const names = [...new Set(b.holidays.map((h) => h.name))].slice(0, 2).join(', ');
  return `<li><div class="idea">
    <div class="ratio" aria-hidden="true"><b>${b.length}</b><span>por ${C.fmtNum(b.cost)}</span></div>
    <div class="idea-main"><b>Tirar ${esc(C.fmtLeaveDays(b.leaveDays, c.isFreeDay))}</b><span>${b.length} dias de folga: ${esc(C.fmtRange(b.start, b.end))}</span>${names ? `<span>${esc(names)}</span>` : ''}</div>
    <div class="idea-acts"><button type="button" class="btn small" data-plan="${b.leaveDays.join(',')}" aria-label="Planear férias: ${esc(C.fmtLeaveDays(b.leaveDays, c.isFreeDay))}">Planear</button><button type="button" class="btn small ghost" data-show="${b.start}|${b.end}" aria-label="Ver ${esc(C.fmtRange(b.start, b.end))} no calendário">Ver</button></div>
  </div></li>`;
}
function renderIdeas() {
  const c = cal(), t = today();
  const past = ui.year < thisYear();
  const best = past ? [] : C.bestBridges(ui.year, data.settings, data.leave, { today: t, limit: 12 });
  $('#ideas-count').textContent = best.length ? C.plural(best.length, 'ideia') : '';
  $('#ideas-intro').textContent = past ? `${ui.year} já passou. Escolha este ano ou o próximo com as setas acima.`
    : `Dias de férias que juntam um feriado a um fim de semana, primeiro os que rendem mais. Conta os fins de semana, os feriados${data.settings.municipality && data.settings.municipalOff ? ` (incluindo o de ${data.settings.municipality})` : ''} e as férias que já marcou ou planeou${ui.year === thisYear() ? '; os dias que já passaram ficam de fora' : ''}.`;
  $('#ideas-list').innerHTML = best.length ? best.map((b) => ideaRow(b, c)).join('') : (past ? '' : '<li class="hint" style="padding:8px 0">Já não há pontes este ano com até 4 dias de férias.</li>');
  const n = Math.max(1, Math.min(60, +ui.n || 5));
  if (document.activeElement !== $('#n-days')) $('#n-days').value = n;
  $('#longest-list').style.opacity = '';
  const longest = past ? [] : C.longestBreaks(ui.year, n, data.settings, data.leave, { today: t, limit: 3 });
  $('#longest-list').innerHTML = longest.length ? longest.map((b) => ideaRow(b, c)).join('') : '<li class="hint" style="padding:8px 0">Nada encontrado com esse número de dias.</li>';
}
$('#n-days').addEventListener('input', (e) => {
  const raw = +e.target.value, v = Math.floor(raw);
  if (e.target.value !== '' && Number.isFinite(raw) && v >= 1 && v <= 60 && v === raw) { fieldErr(e.target, $('#n-err'), ''); ui.n = v; saveUI(); renderIdeas(); }
  else { fieldErr(e.target, $('#n-err'), 'Indique um número inteiro de dias entre 1 e 60.'); $('#longest-list').style.opacity = '.4'; }
});
$('#view-ideas').addEventListener('click', (e) => {
  const p = e.target.closest('[data-plan]');
  if (p) {
    const days = p.dataset.plan.split(',');
    commit(`${days.length === 1 ? 'Planeado' : 'Planeados'} ${C.leaveDays(days.length)} · ${C.fmtLeaveDays(days, cal().isFreeDay)}`, () => { for (const d of days) if (!data.leave[d]) data.leave[d] = { s: 'planned' }; });
    return;
  }
  const s = e.target.closest('[data-show]');
  if (s) {
    const [a, b] = s.dataset.show.split('|');
    ui.year = +a.slice(0, 4); ui.month = +a.slice(5, 7); ui.view = 'month'; saveUI();
    setTab('calendar'); render();
    sel = { a, b }; setSel(sel);
  }
});

/* ---------- Leave ---------- */
function renderLeave() {
  const st = C.yearStats(data, ui.year, today());
  $('#kpis').innerHTML = `
    <div class="kpi main"><div class="lbl">Por gozar</div><div class="val${st.remaining < 0 ? ' neg' : ''}">${C.fmtNum(st.remaining)}</div><div class="sub">de ${C.fmtNum(st.total)}${st.carry ? ` (inclui ${C.fmtNum(st.carry)} transitados)` : ''}</div></div>
    <div class="kpi"><div class="lbl">Gozados</div><div class="val">${C.fmtNum(st.taken)}</div><div class="sub">dias já usados</div></div>
    <div class="kpi"><div class="lbl">Marcados</div><div class="val">${C.fmtNum(st.booked)}</div><div class="sub">ainda por vir</div></div>
    <div class="kpi"><div class="lbl">Planeados</div><div class="val">${C.fmtNum(st.planned)}</div><div class="sub">${st.planned ? `ficam ${C.fmtNum(st.remainingIfPlanned)} depois` : 'provisórios'}</div></div>`;
  $('#allow-year').textContent = ui.year;
  const yr = data.years[ui.year] || {};
  if (document.activeElement !== $('#y-allow')) { $('#y-allow').value = yr.allowance ?? ''; $('#y-allow').placeholder = data.settings.allowance; }
  if (document.activeElement !== $('#y-carry')) { $('#y-carry').value = yr.carry ?? ''; $('#y-carry').placeholder = '0'; }
  const tot = Math.max(st.total, st.used + st.planned, 1), w = (v) => `${Math.max(0, (v / tot) * 100).toFixed(2)}%`;
  $('#leave-bar').innerHTML = `<span class="t" style="width:${w(st.taken)}"></span><span class="b" style="width:${w(st.booked)}"></span><span class="p" style="width:${w(st.planned)}"></span>`;

  const blocks = C.leaveBlocks(data, { year: ui.year });
  $('#blocks-count').textContent = blocks.length ? C.plural(st.used + st.planned, 'dia') : '';
  $('#blocks').innerHTML = blocks.length ? blocks.map((b) => {
    const { d, m } = C.parseISO(b.start);
    const status = b.status === 'planned' ? 'planned' : b.end < today() ? 'taken' : 'booked';
    return `<li class="row"><div class="dt"><b>${d}</b><span>${C.MON3[m - 1]}</span></div>
      <div class="row-main"><span class="nm">${esc(C.fmtRange(b.start, b.end))}</span><span class="meta"><span class="pill ${status}">${({ planned: 'Planeadas', taken: 'Gozadas', booked: 'Marcadas' })[status]}</span> ${b.cost ? C.leaveDays(b.cost) : 'sem gastar férias'}${b.half ? ` · ${C.halfLabel(b.half)}` : ''}</span></div>
      <div class="row-acts">
        <button type="button" class="icon-btn sm plain" data-swap="${b.days.join(',')}" aria-label="${b.status === 'planned' ? 'Passar a marcadas' : 'Passar a planeadas'}: ${esc(C.fmtRange(b.start, b.end))}" title="${b.status === 'planned' ? 'Passar a marcadas' : 'Passar a planeadas'}">${icon(b.status === 'planned' ? 'check' : 'swap')}</button>
        <button type="button" class="icon-btn sm plain" data-del="${b.days.join(',')}" aria-label="Remover ${esc(C.fmtRange(b.start, b.end))}" title="Remover">${icon('trash')}</button>
      </div></li>`;
  }).join('') : `<li class="hint" style="padding:6px 0 2px">Ainda não há férias em ${ui.year}. Marque dias no Calendário ou planeie uma das pontes sugeridas.</li>`;

  $('#hol-list').innerHTML = C.holidaysFor(ui.year, data.settings).map((h) => {
    const { d, m } = C.parseISO(h.date);
    const pill = h.kind === 'national' ? '' : `<span class="pill ${h.off ? 'hol' : 'opt'}">${h.kind === 'carnival' ? (h.off ? 'Folga' : 'Facultativo') : h.kind === 'municipal' ? (h.off ? 'Municipal' : 'Municipal, sem folga') : 'Regional'}</span> `;
    return `<li class="row"><div class="dt"><b>${d}</b><span>${C.MON3[m - 1]}</span></div><div class="row-main"><span class="nm">${esc(h.name)}</span><span class="meta">${pill}${C.WD3[C.dow(h.date)]}${C.isWeekend(h.date) ? ' · fim de semana' : ''} · ${esc(h.pt)}</span></div></li>`;
  }).join('');
}
function yearField(key, el) {
  const err = $(`#${el.id}-err`), [lo, hi] = key === 'allowance' ? [0, 99] : [-99, 99];
  el.addEventListener('input', () => fieldErr(el, err, ''));
  el.addEventListener('change', () => {
    const v = el.value.trim();
    if (v !== '' && (!Number.isFinite(+v) || +v < lo || +v > hi)) { fieldErr(el, err, `Indique um valor entre ${lo} e ${hi}, ou deixe vazio.`); return; }
    fieldErr(el, err, '');
    commit(`${key === 'allowance' ? 'Dias de férias' : 'Dias transitados'} de ${ui.year} guardados`, () => {
      const y = data.years[ui.year] = { ...(data.years[ui.year] || {}) };
      if (v === '' || !Number.isFinite(+v)) delete y[key]; else y[key] = Math.round(+v * 2) / 2;
    });
  });
}
yearField('allowance', $('#y-allow'));
yearField('carry', $('#y-carry'));
$('#blocks').addEventListener('click', (e) => {
  const s = e.target.closest('[data-swap]'), d = e.target.closest('[data-del]');
  if (s) {
    const days = s.dataset.swap.split(','); const to = data.leave[days[0]].s === 'planned' ? 'booked' : 'planned';
    commit(`Passou a ${to === 'planned' ? 'planeadas' : 'marcadas'}`, () => { for (const x of days) data.leave[x] = { ...data.leave[x], s: to }; });
  } else if (d) {
    const days = d.dataset.del.split(',');
    commit(`Removido: ${C.fmtRange(days[0], days[days.length - 1])}`, () => { for (const x of days) delete data.leave[x]; });
  }
});
$('#ics-btn').addEventListener('click', () => {
  download(`feriados-${ui.year}.ics`, C.buildICS(data, { years: [ui.year], holidays: true }), 'text/calendar');
  toast(`Ficheiro de calendário de ${ui.year} transferido`);
});

/* ---------- Settings ---------- */
$('#mun-list').innerHTML = C.ALL_MUNICIPALITY_NAMES.map((n) => `<option value="${esc(n)}"></option>`).join('');
$('#s-custom-d').innerHTML = '<option value="">Data habitual</option>' + Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
$('#s-custom-m').innerHTML = '<option value="">Mês</option>' + C.MONTHS.map((m, i) => `<option value="${i + 1}">${C.cap(m)}</option>`).join('');
const plain = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const matchMun = (v) => { const s = plain(v); return C.ALL_MUNICIPALITY_NAMES.find((n) => plain(n) === s) || null; };
/* Inline field errors: text under the field, tied to it with aria-describedby / aria-invalid. */
function fieldErr(input, errEl, msg) {
  errEl.textContent = msg || '';
  if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
}
const MUN_ERR = 'Escolha um concelho da lista: comece a escrever e toque numa sugestão.';

function renderSettings() {
  const s = data.settings;
  if (document.activeElement !== $('#s-mun')) $('#s-mun').value = s.municipality;
  const mun = C.findMunicipality(s.municipality);
  let info = '';
  if (s.customMunicipal) { const dt = C.ruleDate(s.customMunicipal, ui.year); info = `Data escolhida: ${C.ruleLabel(s.customMunicipal)}${dt ? ` · ${ui.year}: ${C.fmtDay(dt)}` : ''}`; }
  else if (mun) { const dt = C.ruleDate(mun.rule, ui.year); info = `${mun.title} · ${C.ruleLabel(mun.rule)} · ${ui.year}: ${C.fmtDay(dt)}`; }
  else if (s.municipality) info = `Não há data confirmada para ${s.municipality}: escolha-a abaixo.`;
  else info = 'Junta o feriado do seu concelho ao calendário.';
  $('#s-mun-info').textContent = info;
  $('#s-custom-d').value = s.customMunicipal ? s.customMunicipal.d : '';
  $('#s-custom-m').value = s.customMunicipal ? s.customMunicipal.m : '';
  $('#s-region').value = s.region;
  $('#s-mun-off').checked = s.municipalOff;
  $('#s-carn').checked = s.carnivalOff;
  $('#s-half').checked = s.halfDays;
  if (document.activeElement !== $('#s-allow')) $('#s-allow').value = s.allowance;
  renderGcal();
  renderDrive();
}
function setMunicipality(v, input, errEl) {
  const name = v.trim() ? matchMun(v) : '';
  if (name === null) { fieldErr(input, errEl, MUN_ERR); return false; } // keep what was typed
  fieldErr(input, errEl, '');
  if (name) input.value = name;
  if (name === data.settings.municipality) return true;
  commit(name ? `Concelho: ${name}` : 'Concelho removido', () => { data.settings.municipality = name; data.settings.customMunicipal = null; });
  return true;
}
$('#s-mun').addEventListener('change', (e) => setMunicipality(e.target.value, e.target, $('#s-mun-err')));
$('#s-mun').addEventListener('input', (e) => fieldErr(e.target, $('#s-mun-err'), ''));
function setCustom() {
  const d = +$('#s-custom-d').value, m = +$('#s-custom-m').value;
  if (!d && !m) { if (data.settings.customMunicipal) commit('Voltou à data habitual do feriado municipal', () => { data.settings.customMunicipal = null; }); return; }
  if (!d || !m) return; // wait for both
  if (d > C.daysInMonth(2028, m)) { toast('Essa data não existe'); return; }
  commit(`Feriado municipal a ${d} de ${C.MONTHS[m - 1]}`, () => { data.settings.customMunicipal = { m, d }; });
}
$('#s-custom-d').addEventListener('change', setCustom);
$('#s-custom-m').addEventListener('change', setCustom);
$('#s-region').addEventListener('change', (e) => commit(`Região: ${C.REGIONS[e.target.value]}`, () => { data.settings.region = e.target.value; }));
$('#s-mun-off').addEventListener('change', (e) => commit(e.target.checked ? 'O feriado municipal conta como folga' : 'O feriado municipal não é folga', () => { data.settings.municipalOff = e.target.checked; }));
$('#s-carn').addEventListener('change', (e) => commit(e.target.checked ? 'O Carnaval conta como folga' : 'O Carnaval não é folga', () => { data.settings.carnivalOff = e.target.checked; }));
$('#s-half').addEventListener('change', (e) => commit(null, () => { data.settings.halfDays = e.target.checked; }));
$('#s-allow').addEventListener('change', (e) => {
  const v = +e.target.value;
  if (e.target.value.trim() === '' || !Number.isFinite(v) || v < 0 || v > 99) { fieldErr(e.target, $('#s-allow-err'), 'Indique entre 0 e 99 dias (meios dias contam).'); return; }
  fieldErr(e.target, $('#s-allow-err'), '');
  commit(`Dias de férias por ano: ${C.fmtNum(v)}`, () => { data.settings.allowance = Math.round(v * 2) / 2; });
});
$('#setup-save').addEventListener('click', () => { if (setMunicipality($('#setup-mun').value, $('#setup-mun'), $('#setup-err'))) { ui.setupDone = true; saveUI(); render(); } });
$('#setup-mun').addEventListener('input', (e) => { $('#setup-save').disabled = !matchMun(e.target.value); fieldErr(e.target, $('#setup-err'), ''); });
$('#setup-mun').addEventListener('blur', (e) => { if (e.target.value.trim() && !matchMun(e.target.value)) fieldErr(e.target, $('#setup-err'), MUN_ERR); });
$('#setup-mun').addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; if (matchMun(e.target.value)) $('#setup-save').click(); else fieldErr(e.target, $('#setup-err'), e.target.value.trim() ? MUN_ERR : 'Escreva o nome do seu concelho.'); });
$('#setup-skip').addEventListener('click', () => { ui.setupDone = true; saveUI(); render(); });

/* Backup */
$('#export-json').addEventListener('click', () => {
  download(`feriados-e-pontes-copia-${today()}.json`, C.backupJSON(data), 'application/json');
  store.set(K.backup, String(Date.now()));
  toast('Cópia de segurança transferida');
});
$('#import-json').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const next = C.parseBackup(await f.text());
    const r = await confirmBox('Substituir por esta cópia?', `A cópia tem ${C.summarize(next)}. Substitui o que está agora na app (pode anular logo a seguir).`, 'Substituir');
    if (r && r.ok) commit('Cópia de segurança importada', () => { data = next; });
  } catch (err) { toast(err.message); }
});
$('#wipe').addEventListener('click', async () => {
  const r = await confirmBox('Apagar tudo?', 'Apaga as suas férias, os dias a que tem direito e as definições deste dispositivo. Se a sincronização com o Drive estiver ligada, a cópia no Drive também é atualizada. Na dúvida, exporte primeiro uma cópia de segurança.', 'Apagar tudo', { danger: true });
  if (r && r.ok) commit('Tudo apagado', () => { const keep = data.settings.gcal; data = C.emptyData(); data.settings.gcal = keep; });
});
$('#info-btn').addEventListener('click', () => $('#info-dlg').showModal());
$('#info-btn2').addEventListener('click', () => $('#info-dlg').showModal());
$('#drive-btn').addEventListener('click', () => { if (TS()) TS().open('holidays-pt'); else toast('Não foi possível carregar a sincronização (sem ligação?). Tente mais tarde.'); });

function renderDrive() {
  const t = $('#drive-btn-text');
  if (!TS()) { t.textContent = 'Sincronização indisponível (sem ligação)'; return; }
  const s = TS().status('holidays-pt');
  const map = { unconfigured: 'A sincronização ainda não está configurada', off: 'Ligar ao Google Drive', connecting: 'A ligar…', syncing: 'A sincronizar…', pending: 'A guardar…', offline: 'Sem ligação: sincroniza mais tarde', paused: 'Retomar sincronização', conflict: 'Escolher a versão a manter', error: 'Erro de sincronização: ver detalhes' };
  t.textContent = map[s.state] || (s.connected ? `Sincronizado${s.lastSyncAt ? ' ' + ago(s.lastSyncAt) : ''} · definições` : 'Ligar ao Google Drive');
}

/* ---------- Google Calendar ---------- */
const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
let calTimer = null, calRunning = null, calAgain = false, calForce = false;
const calYears = () => {
  const ys = new Set([thisYear(), thisYear() + 1]);
  for (const d of Object.keys(data.leave)) ys.add(+d.slice(0, 4));
  return [...ys].sort();
};
const calHash = () => JSON.stringify(['v3', data.leave, data.settings.municipality, data.settings.customMunicipal, data.settings.municipalOff, data.settings.carnivalOff, data.settings.region, data.settings.gcal.holidays, thisYear()]);
function setCal(status, msg = '') { calState.status = status; calState.msg = msg; renderGcal(); }

function scheduleCal(delay = 1500) {
  if (!data.settings.gcal.on) return;
  clearTimeout(calTimer);
  calTimer = setTimeout(() => syncCal(), delay);
}
/* One run at a time: calRunning (this tab) + a Web Lock (other tabs/windows of the app). Triggers that arrive
   during a run are coalesced into one more run. The calendar ID is saved locally and in the synced data the
   moment it's known, before any event is written. Rate limits and server errors: the client retries with
   backoff; if Google still says "slow down", the run is retried later (and on the next load, since the
   change isn't marked done), with a calm "Will retry" status. */
const uniq = (a) => [...new Set(a.filter(Boolean))];
let calRetryN = 0, calRetryTimer = null;
const withCalLock = (fn) => (navigator.locks && navigator.locks.request ? navigator.locks.request('holidays-pt-gcal', fn) : fn());
function rememberCalendar(id, others = []) {
  const g = data.settings.gcal;
  const list = uniq([id, ...others]).slice(0, 20);
  calState.calendarId = id; calState.calendars = list; saveCal();
  if (g.calendarId !== id || JSON.stringify(g.calendars) !== JSON.stringify(list)) {
    g.calendarId = id; g.calendars = list; save(false); TS()?.changed('holidays-pt'); // to Drive, without re-triggering a calendar run
  }
}
async function syncCal({ force = false } = {}) {
  if (!data.settings.gcal.on || !TS()) return;
  if (calRunning) { calAgain = true; if (force) calForce = true; return calRunning; }
  calRunning = withCalLock(async () => {
    try {
      do {
        calAgain = false; force = force || calForce; calForce = false;
        if (!navigator.onLine) { setCal('offline'); return; }
        const token = await TS().getAccessToken([CAL_SCOPE], { interactive: false });
        if (!token) { setCal('paused'); return; }
        const h = calHash();
        Object.assign(calState, (({ calendarId, calendars }) => ({ calendarId, calendars }))(loadJSON(K.cal, {}))); // another tab may have created it
        if (!force && h === calState.hash && Date.now() - calState.lastSyncAt < 6 * 3600e3) { setCal('ok'); return; }
        setCal('syncing');
        const g = data.settings.gcal;
        const r = await G.syncCalendar({
          fetch: (...a) => fetch(...a), token, data, years: calYears(), holidayYears: [thisYear(), thisYear() + 1], holidays: g.holidays,
          calendarId: g.calendarId || calState.calendarId || '',
          knownCalendars: uniq([g.calendarId, calState.calendarId, ...(g.calendars || []), ...(calState.calendars || [])]),
          onCalendar: (id, others) => rememberCalendar(id, others),
        });
        rememberCalendar(r.calendarId, r.calendars);
        calState.hash = h; calState.lastSyncAt = Date.now(); saveCal();
        calRetryN = 0; clearTimeout(calRetryTimer);
        const parts = [r.created && `${r.created} ${r.created === 1 ? 'adicionado' : 'adicionados'}`, r.updated && `${r.updated} ${r.updated === 1 ? 'atualizado' : 'atualizados'}`, r.deleted && `${r.deleted} ${r.deleted === 1 ? 'removido' : 'removidos'}`, r.removedCalendars.length && C.plural(r.removedCalendars.length, 'calendário duplicado apagado', 'calendários duplicados apagados')].filter(Boolean);
        setCal('ok', parts.join(', '));
        force = false;
      } while (calAgain);
    } catch (e) {
      if (e.kind === 'auth') setCal('paused');
      else if (e.kind === 'offline') setCal('offline');
      else if (e.kind === 'ratelimit' || e.kind === 'transient') {
        const wait = Math.min(15 * 60e3, 60e3 * 2 ** calRetryN++);
        clearTimeout(calRetryTimer); calRetryTimer = setTimeout(() => syncCal({ force: true }), wait);
        setCal('retry', `${Math.round(wait / 60e3)} min`);
      } else setCal('error', e.message || 'Algo correu mal');
    }
  }).finally(() => { calRunning = null; });
  return calRunning;
}

async function connectCalendar() {
  const ts = TS(); if (!ts) return;
  setCal('syncing', 'A ligar…');
  store.set(K.calConnecting, String(Date.now())); // survives the redirect on iPhone/iPad
  let token = null;
  try { token = await ts.getAccessToken([CAL_SCOPE], { interactive: true }); }
  catch (e) { store.del(K.calConnecting); setCal('off', e.message); return; }
  store.del(K.calConnecting);
  if (!token) { setCal('off'); return; }
  finishConnect();
}
function finishConnect() {
  store.del(K.calConnecting);
  if (!data.settings.gcal.on) commit('Google Calendar ligado', () => { data.settings.gcal.on = true; });
  syncCal({ force: true });
}
/* After a redirect sign-in (iPhone/iPad), the module stores the token while starting up; finish here. */
function checkPendingConnect() {
  const ts = TS(); const at = +store.get(K.calConnecting) || 0;
  if (!ts || !at) return;
  if (Date.now() - at > 15 * 60e3) { store.del(K.calConnecting); return; }
  if (ts.hasScopes([CAL_SCOPE], 'holidays-pt')) finishConnect();
}
async function disconnectCalendar() {
  const r = await confirmBox('Desligar o Google Calendar?', 'A app deixa de atualizar o seu calendário.', 'Desligar', { check: 'Apagar também o calendário “Férias & Pontes” do Google Calendar' });
  if (!r || !r.ok) return;
  if (r.checked && data.settings.gcal.calendarId) {
    const token = TS() && await TS().getAccessToken([CAL_SCOPE], { interactive: false });
    if (!token) { toast('Retome primeiro a ligação ao calendário e depois apague'); return; }
    try { const api = G.makeClient((...a) => fetch(...a), token); for (const id of uniq([data.settings.gcal.calendarId, ...(data.settings.gcal.calendars || []), calState.calendarId, ...(calState.calendars || [])])) await api.deleteCalendar(id); }
    catch (e) { toast('Não foi possível apagar o calendário: ' + e.message); return; }
  }
  commit('Google Calendar desligado', () => { data.settings.gcal.on = false; if (r.checked) { data.settings.gcal.calendarId = ''; data.settings.gcal.calendars = []; } });
  if (r.checked) { calState.calendarId = ''; calState.calendars = []; }
  calState.hash = ''; saveCal(); setCal('off');
}

function renderGcal() {
  const g = data.settings.gcal, ts = TS();
  $('#gcal-hol').checked = g.holidays;
  const line = $('#gcal-status'); let tone = '', text = '', btns = '';
  if (!ts) { text = 'Não foi possível carregar o início de sessão da Google (sem ligação?). Entretanto, use a exportação .ics.'; }
  else if (!ts.isConfigured()) { text = 'A sincronização com a Google ainda não está configurada. Entretanto, use a exportação .ics.'; btns = `<button type="button" class="btn primary" disabled>Ligar ao Google Calendar</button>`; }
  else if (!g.on) {
    text = calState.status === 'syncing' ? 'A ligar…' : calState.msg ? `Não ligado: ${calState.msg}` : 'Não ligado';
    btns = `<button type="button" class="btn primary" data-gcal="connect"${navigator.onLine ? '' : ' disabled'}>${icon('cal')}Ligar ao Google Calendar</button>`;
  } else {
    const s = calState.status;
    if (s === 'syncing') { tone = 'ok'; text = calState.msg || 'A atualizar o seu calendário…'; }
    else if (s === 'paused') { tone = 'warn'; text = 'O acesso à Google expirou. Toque em Retomar para atualizar o calendário.'; btns += `<button type="button" class="btn primary" data-gcal="resume">Retomar</button>`; }
    else if (s === 'offline') { tone = 'warn'; text = 'Sem ligação: o calendário é atualizado quando voltar a ter rede.'; }
    else if (s === 'retry') { tone = 'warn'; text = `A Google pediu à app para abrandar. Vai tentar de novo daqui a cerca de ${calState.msg}; as suas alterações ficam guardadas.`; }
    else if (s === 'error') { tone = 'err'; text = `Não foi possível atualizar: ${calState.msg}`; btns += `<button type="button" class="btn primary" data-gcal="sync">Tentar de novo</button>`; }
    else { tone = 'ok'; text = `“${G.CAL_NAME}” está atualizado${calState.lastSyncAt ? ` · ${ago(calState.lastSyncAt)}` : ''}${calState.msg ? ` (${calState.msg})` : ''}`; }
    if (s !== 'error' && s !== 'paused') btns += `<button type="button" class="btn" data-gcal="sync"${navigator.onLine && s !== 'syncing' ? '' : ' disabled'}>Atualizar agora</button>`;
    btns += `<button type="button" class="btn" data-gcal="disconnect">Desligar</button>`;
  }
  line.className = 'status-line ' + tone;
  $('#gcal-status-text').textContent = text;
  $('#gcal-actions').innerHTML = btns;
}
$('#gcal-actions').addEventListener('click', (e) => {
  const b = e.target.closest('[data-gcal]'); if (!b) return;
  const a = b.dataset.gcal;
  if (a === 'connect' || a === 'resume') connectCalendar();
  else if (a === 'sync') syncCal({ force: true });
  else if (a === 'disconnect') disconnectCalendar();
});
$('#gcal-hol').addEventListener('change', (e) => commit(e.target.checked ? 'Os feriados vão ser juntados ao calendário' : 'Os feriados ficam fora do calendário', () => { data.settings.gcal.holidays = e.target.checked; }));

/* ---------- Render ---------- */
function render() {
  renderYearbar();
  renderCalendar();
  renderIdeas();
  renderLeave();
  renderSettings();
  renderActbar();
}

/* ---------- Drive sync (Tuna Sync) ---------- */
function registerSync() {
  const ts = TS(); if (!ts) return;
  ts.register({
    app: 'holidays-pt', title: 'Feriados e Pontes', schemaVersion: 1, locale: 'pt-PT',
    exportData: async () => JSON.parse(JSON.stringify(data)),
    importData: async (d) => { data = d ? C.normData(d) : C.emptyData(); save(false); render(); scheduleCal(500); },
    clearData: async () => { data = C.emptyData(); save(false); render(); },
    isEmpty: (d) => !d || (!Object.keys(d.leave || {}).length && !(d.settings && d.settings.municipality) && !Object.keys(d.years || {}).length),
    summarize: (d) => C.summarize(C.normData(d)),
  });
  ts.on(() => { renderDrive(); checkPendingConnect(); if (data.settings.gcal.on && calState.status === 'paused' && ts.hasScopes([CAL_SCOPE], 'holidays-pt')) syncCal(); }, 'holidays-pt');
  ts.ready().then(() => { renderGcal(); renderDrive(); checkPendingConnect(); if (data.settings.gcal.on) syncCal(); });
}

/* ---------- Start ---------- */
paintThemeBtn();
setTab(location.hash.slice(1) || 'calendar', true);
render();
focusCurrentMonth();
registerSync();
addEventListener('online', () => { renderGcal(); if (data.settings.gcal.on) syncCal(); });
addEventListener('offline', () => renderGcal());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  renderYearbar();
  if (data.settings.gcal.on) syncCal();
});
setInterval(() => { if (document.visibilityState === 'visible' && ui.tab === 'settings') { renderGcal(); renderDrive(); } }, 30e3);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is a bonus */ });
}
