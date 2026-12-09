/* Feriados e Pontes (holidays-pt): dates, holidays, leave counting, long-weekend finder, .ics and backup.
   No DOM here, so it's tested in Node (test/core.test.mjs). Dates are ISO strings (YYYY-MM-DD),
   with arithmetic in UTC so daylight-saving changes never shift a day. */
import { MUNICIPAL, UNCONFIRMED } from './municipal.js';

export const pad = (n) => String(n).padStart(2, '0');
export const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export const parseISO = (s) => { const [y, m, d] = String(s).split('-').map(Number); return { y, m, d }; };
export const isValidISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && (() => { const { y, m, d } = parseISO(s); const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d; })();
const toDate = (s) => { const { y, m, d } = parseISO(s); return new Date(Date.UTC(y, m - 1, d)); };
const fromDate = (t) => iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
export const addDays = (s, n) => { const t = toDate(s); t.setUTCDate(t.getUTCDate() + n); return fromDate(t); };
export const dow = (s) => toDate(s).getUTCDay(); // 0 = Sunday
export const diffDays = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isWeekend = (s) => { const w = dow(s); return w === 0 || w === 6; };
export function* eachDay(a, b) { for (let d = a; d <= b; d = addDays(d, 1)) yield d; }

/* Today in Lisbon, whatever the device's time zone. */
export function todayISO(now = new Date(), timeZone = 'Europe/Lisbon') {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const g = (t) => p.find((x) => x.type === t).value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch (e) { return iso(now.getFullYear(), now.getMonth() + 1, now.getDate()); }
}

/* Easter Sunday (Gregorian calendar), the "anonymous Gregorian algorithm" (Meeus/Jones/Butcher). */
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

/* n-th weekday wd (0 = Sunday) of month m; n = -1 for the last one. */
export function nthWeekday(y, m, n, wd) {
  if (n > 0) { const first = iso(y, m, 1); return addDays(first, ((wd - dow(first) + 7) % 7) + (n - 1) * 7); }
  const last = iso(y, m, daysInMonth(y, m));
  return addDays(last, -((dow(last) - wd + 7) % 7));
}

/* A municipal rule ("06-13", "e:39", "7/2/0/1") or a custom {m, d} -> date in year y. */
export function ruleDate(rule, y) {
  if (!rule) return null;
  if (typeof rule === 'object') return rule.m && rule.d && rule.d <= daysInMonth(y, rule.m) ? iso(y, rule.m, rule.d) : null;
  if (rule.startsWith('e:')) return addDays(easter(y), +rule.slice(2));
  if (/^\d\d-\d\d$/.test(rule)) { const [m, d] = rule.split('-').map(Number); return d <= daysInMonth(y, m) ? iso(y, m, d) : null; }
  const [m, n, wd, add] = rule.split('/').map(Number);
  return addDays(nthWeekday(y, m, n, wd), add);
}

export const MUNICIPALITIES = MUNICIPAL.map(([name, rule, title]) => ({ name, rule, title }));
export const UNCONFIRMED_MUNICIPALITIES = UNCONFIRMED;
export const ALL_MUNICIPALITY_NAMES = [...MUNICIPALITIES.map((m) => m.name), ...UNCONFIRMED].sort((a, b) => a.localeCompare(b, 'pt'));
export const findMunicipality = (name) => MUNICIPALITIES.find((m) => m.name === name) || null;

/* Plain-language description of a municipal rule, in pt-PT. */
const WFULL = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export function ruleLabel(rule) {
  if (!rule) return '';
  if (typeof rule === 'object') return `${pad(rule.d)}/${pad(rule.m)}, todos os anos`;
  if (/^\d\d-\d\d$/.test(rule)) { const [m, d] = rule.split('-'); return `${d}/${m}, todos os anos`; }
  if (rule.startsWith('e:')) {
    const n = +rule.slice(2);
    return ({ 1: 'Segunda-feira de Páscoa', 8: 'segunda-feira uma semana depois da Páscoa', 9: 'terça-feira 9 dias depois da Páscoa', 15: 'terceira segunda-feira depois da Páscoa', 36: 'quinta segunda-feira depois da Páscoa', 39: 'Quinta-feira da Ascensão (39 dias depois da Páscoa)', 50: 'Segunda-feira do Espírito Santo (50 dias depois da Páscoa)', 51: 'terça-feira do Espírito Santo (51 dias depois da Páscoa)', 61: 'sexta-feira a seguir ao Corpo de Deus' })[n] || `${n} dias depois da Páscoa`;
  }
  const [m, n, wd, add] = rule.split('/').map(Number);
  const fem = wd >= 1 && wd <= 5; // "-feira" days are feminine; domingo and sábado masculine
  const nth = n === -1 ? (fem ? 'última' : 'último') : ['', 'primeir', 'segund', 'terceir', 'quart', 'quint'][n] + (fem ? 'a' : 'o');
  const base = `${nth} ${WFULL[wd]} de ${MONTHS[m - 1]}`;
  return add ? `${WFULL[(wd + add) % 7]} a seguir ${fem ? 'à' : 'ao'} ${base}` : base;
}

/* ---------- Holidays ---------- */
export const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const MON3 = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
export const WD3 = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];
export const WD1 = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']; // calendar column heads
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/* Código do Trabalho, art. 234.º (feriados obrigatórios), na redação da Lei n.º 8/2016. name = official pt-PT name. */
export function nationalHolidays(y) {
  const e = easter(y);
  return [
    { date: iso(y, 1, 1), name: 'Ano Novo' },
    { date: addDays(e, -2), name: 'Sexta-Feira Santa' },
    { date: e, name: 'Domingo de Páscoa' },
    { date: iso(y, 4, 25), name: 'Dia da Liberdade' },
    { date: iso(y, 5, 1), name: 'Dia do Trabalhador' },
    { date: addDays(e, 60), name: 'Corpo de Deus' },
    { date: iso(y, 6, 10), name: 'Dia de Portugal, de Camões e das Comunidades Portuguesas' },
    { date: iso(y, 8, 15), name: 'Assunção de Nossa Senhora' },
    { date: iso(y, 10, 5), name: 'Implantação da República' },
    { date: iso(y, 11, 1), name: 'Dia de Todos os Santos' },
    { date: iso(y, 12, 1), name: 'Restauração da Independência' },
    { date: iso(y, 12, 8), name: 'Imaculada Conceição' },
    { date: iso(y, 12, 25), name: 'Natal' },
  ].map((h) => ({ ...h, pt: 'Feriado nacional', kind: 'national', off: true }));
}

export const REGIONS = { continente: 'Continente', acores: 'Açores', madeira: 'Madeira' };
export function regionalHolidays(y, region) {
  if (region === 'acores') return [{ date: addDays(easter(y), 50), name: 'Dia da Região Autónoma dos Açores', pt: 'Feriado regional (Açores), Segunda-feira do Espírito Santo', kind: 'regional', off: true }];
  if (region === 'madeira') return [
    { date: iso(y, 7, 1), name: 'Dia da Região Autónoma da Madeira', pt: 'Feriado regional (Madeira)', kind: 'regional', off: true },
    { date: iso(y, 12, 26), name: 'Primeira Oitava', pt: 'Feriado regional (Madeira)', kind: 'regional', off: true },
  ];
  return [];
}

export const DEFAULT_SETTINGS = {
  municipality: '', customMunicipal: null, municipalOff: true, carnivalOff: false, region: 'continente',
  allowance: 22, halfDays: true,
  gcal: { on: false, calendarId: '', calendars: [], holidays: true },
};

/* Every holiday in year y for these settings: [{date, name, pt, kind, off}], sorted by date. name: official pt-PT
   name (municipal: "Feriado municipal – <concelho>"); pt: short note (kind, or the municipal holiday's own name).
   kind: national | regional | municipal | carnival. off = counts as a day off (doesn't use leave). */
export function holidaysFor(y, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const list = [...nationalHolidays(y), ...regionalHolidays(y, s.region)];
  list.push({ date: addDays(easter(y), -47), name: 'Carnaval', pt: 'Terça-feira de Carnaval (facultativo)', kind: 'carnival', off: !!s.carnivalOff });
  const mun = s.municipality && findMunicipality(s.municipality);
  const rule = s.customMunicipal || (mun && mun.rule);
  const date = rule && ruleDate(rule, y);
  if (date) list.push({ date, name: `Feriado municipal${s.municipality ? ` – ${s.municipality}` : ''}`, pt: (!s.customMunicipal && mun && mun.title) || 'Feriado municipal', kind: 'municipal', off: !!s.municipalOff });
  return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/* Fast lookups over a range of years. */
export function makeCalendar(settings, leave = {}) {
  const cache = new Map();
  const byYear = (y) => {
    if (!cache.has(y)) { const m = new Map(); for (const h of holidaysFor(y, settings)) { if (!m.has(h.date)) m.set(h.date, []); m.get(h.date).push(h); } cache.set(y, m); }
    return cache.get(y);
  };
  const holidays = (d) => byYear(+d.slice(0, 4)).get(d) || [];
  const isHolidayOff = (d) => holidays(d).some((h) => h.off);
  const isFreeDay = (d) => isWeekend(d) || isHolidayOff(d); // free without using leave
  const leaveCost = (d) => { const l = leave[d]; if (!l || isFreeDay(d)) return 0; return l.h ? 0.5 : 1; };
  const isOff = (d, { withLeave = true } = {}) => isFreeDay(d) || (withLeave && !!leave[d] && !leave[d].h);
  return { holidays, isHolidayOff, isFreeDay, leaveCost, isOff };
}

/* ---------- Leave ---------- */
export function normLeave(raw) {
  const out = {};
  if (raw && typeof raw === 'object') for (const [d, v] of Object.entries(raw)) {
    if (!isValidISO(d) || !v) continue;
    out[d] = { s: v.s === 'planned' ? 'planned' : 'booked', ...(v.h === 'am' || v.h === 'pm' ? { h: v.h } : {}) };
  }
  return out;
}

/* Working days in [a, b] that would use leave (weekends and days-off holidays excluded). */
export function workdaysBetween(a, b, settings, leave = {}) {
  if (a > b) [a, b] = [b, a];
  const cal = makeCalendar(settings, leave);
  return [...eachDay(a, b)].filter((d) => !cal.isFreeDay(d));
}

export function yearAllowance(data, y) {
  const yr = (data.years && data.years[y]) || {};
  const allowance = Number.isFinite(+yr.allowance) && yr.allowance !== '' && yr.allowance != null ? +yr.allowance : +data.settings.allowance || 0;
  const carry = +yr.carry || 0;
  return { allowance, carry, total: allowance + carry };
}

export function yearStats(data, y, today) {
  const cal = makeCalendar(data.settings, data.leave);
  const st = { ...yearAllowance(data, y), taken: 0, booked: 0, planned: 0, days: 0 };
  for (const [d, l] of Object.entries(data.leave)) {
    if (+d.slice(0, 4) !== y) continue;
    const c = cal.leaveCost(d);
    if (!c) continue;
    if (l.s === 'planned') st.planned += c;
    else if (d <= today) st.taken += c;
    else st.booked += c;
  }
  st.used = st.taken + st.booked;
  st.remaining = st.total - st.used;
  st.remainingIfPlanned = st.remaining - st.planned;
  return st;
}

/* Groups leave days into blocks for lists and the calendar: consecutive leave days of the same status
   (and half-day-ness) belong together, bridging weekends and holidays in between. */
export function leaveBlocks(data, { year = null } = {}) {
  const cal = makeCalendar(data.settings, data.leave);
  const days = Object.keys(data.leave).filter((d) => year == null || +d.slice(0, 4) === year).sort();
  const blocks = [];
  for (const d of days) {
    const l = data.leave[d];
    const key = l.s + (l.h ? ':' + l.h : '');
    const last = blocks[blocks.length - 1];
    const bridge = last && !l.h && !last.half && last.key === key && [...eachDay(addDays(last.end, 1), addDays(d, -1))].every((x) => cal.isFreeDay(x));
    if (bridge) { last.end = d; last.days.push(d); last.cost += cal.leaveCost(d); }
    else blocks.push({ key, status: l.s, half: l.h || null, start: d, end: d, days: [d], cost: cal.leaveCost(d) });
  }
  return blocks;
}

/* ---------- Long-weekend finder ---------- */
/* Runs of consecutive days off (weekends, days-off holidays, full leave days) and the working days between them,
   over [from, to]. */
function runsBetween(from, to, cal) {
  const runs = []; let cur = null;
  for (const d of eachDay(from, to)) {
    const off = cal.isOff(d);
    if (!cur || cur.off !== off) { cur = { off, start: d, end: d, len: 1, days: [d] }; runs.push(cur); }
    else { cur.end = d; cur.len++; cur.days.push(d); }
  }
  return runs;
}

/* All ways to join off-runs by taking every working day between them.
   Each: {start, end, length, cost, leaveDays[], holidays[]}. Only leave days inside year y (and not before `today`). */
export function bridgeCandidates(y, settings, leave, { maxCost = 25, today = null, extend = 0 } = {}) {
  const cal = makeCalendar(settings, leave);
  const runs = runsBetween(iso(y - 1, 12, 1), iso(y + 1, 1, 31), cal);
  const offIdx = runs.map((r, i) => (r.off ? i : -1)).filter((i) => i >= 0);
  const lo = today && today > iso(y, 1, 1) ? today : iso(y, 1, 1), hi = iso(y, 12, 31);
  const okDay = (d) => d >= lo && d <= hi;
  const out = [];
  for (let a = 0; a < offIdx.length; a++) {
    let cost = 0; const leaveDays = [];
    for (let b = a; b < offIdx.length; b++) {
      if (b > a) { const gap = runs[offIdx[b] - 1]; cost += gap.len; leaveDays.push(...gap.days); }
      if (cost > maxCost) break;
      if (!leaveDays.every(okDay)) { if (leaveDays.some((d) => d > hi)) break; continue; }
      const start = runs[offIdx[a]].start, end = runs[offIdx[b]].end;
      let c = { start, end, length: diffDays(start, end) + 1, cost, leaveDays: leaveDays.slice() };
      if (extend) c = extendCandidate(c, extend - cost, runs, offIdx[a], offIdx[b], okDay);
      if (!c) continue;
      if (c.end < iso(y, 1, 1) || c.start > hi) continue;
      c.holidays = [...eachDay(c.start, c.end)].flatMap((d) => cal.holidays(d).filter((h) => h.off).map((h) => ({ date: d, name: h.name })));
      out.push(c);
    }
  }
  return out;
}

/* Spend r more leave days at the edges of a candidate without reaching the next day off (that case is its own candidate):
   after the break first, then before it. */
function extendCandidate(c, r, runs, ia, ib, okDay) {
  if (r <= 0) return c;
  const after = runs[ib + 1] && !runs[ib + 1].off ? runs[ib + 1].days : [];
  const before = runs[ia - 1] && !runs[ia - 1].off ? runs[ia - 1].days : [];
  const take = [];
  for (const d of after) { if (take.length >= Math.min(r, after.length - 1) || !okDay(d)) break; take.push(d); }
  const left = r - take.length, takeB = [];
  for (const d of before.slice().reverse()) { if (takeB.length >= Math.min(left, before.length - 1) || !okDay(d)) break; takeB.unshift(d); }
  const leaveDays = [...takeB, ...c.leaveDays, ...take];
  if (!take.length && !takeB.length) return c;
  const start = takeB.length ? takeB[0] : c.start, end = take.length ? take[take.length - 1] : c.end;
  return { start, end, length: diffDays(start, end) + 1, cost: leaveDays.length, leaveDays };
}

/* "Best uses of leave": up to maxCost leave days that join a holiday to a weekend (or other days off),
   ranked by days off per leave day, then by length. */
export function bestBridges(y, settings, leave, { maxCost = 4, today = null, limit = 12 } = {}) {
  const c = bridgeCandidates(y, settings, leave, { maxCost, today })
    .filter((x) => x.cost >= 1 && x.holidays.length && x.length / x.cost >= 2);
  c.sort((a, b) => b.length / b.cost - a.length / a.cost || b.length - a.length || (a.start < b.start ? -1 : 1));
  const seen = new Set(), out = [];
  for (const x of c) {
    const k = x.leaveDays.join(',');
    if (seen.has(k)) continue;
    seen.add(k); out.push({ ...x, ratio: x.length / x.cost });
    if (out.length >= limit) break;
  }
  return out;
}

/* "Longest break for N leave days": the longest stretch off using at most n leave days. */
export function longestBreaks(y, n, settings, leave, { today = null, limit = 3 } = {}) {
  n = Math.max(1, Math.min(60, Math.floor(+n || 0)));
  const c = bridgeCandidates(y, settings, leave, { maxCost: n, today, extend: n }).filter((x) => x.cost >= 1 && x.cost <= n);
  c.sort((a, b) => b.length - a.length || a.cost - b.cost || (a.start < b.start ? -1 : 1));
  const out = [];
  for (const x of c) {
    if (out.some((o) => !(x.end < o.start || x.start > o.end))) continue; // one per period
    out.push(x);
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------- Formatting (pt-PT) ---------- */
export const fmtDate = (d) => { const { y, m, d: dd } = parseISO(d); return `${pad(dd)}/${pad(m)}/${y}`; };
export const fmtShort = (d) => { const { m, d: dd } = parseISO(d); return `${dd} de ${MON3[m - 1]}`; };   // "7 de dez."
export const fmtDay = (d) => `${WD3[dow(d)]}, ${fmtShort(d)}`;                                           // "seg., 7 de dez."
export function fmtRange(a, b) {
  if (a === b) return fmtDay(a);
  const A = parseISO(a), B = parseISO(b);
  if (A.y === B.y && A.m === B.m) return `${WD3[dow(a)]}, ${A.d} – ${WD3[dow(b)]}, ${B.d} de ${MON3[B.m - 1]}`; // "sáb., 5 – ter., 8 de dez."
  return `${fmtDay(a)} – ${fmtDay(b)}${A.y !== B.y ? ' de ' + B.y : ''}`;
}
export const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(n).replace('.', ','));
export const plural = (n, w, ws = w + 's') => `${fmtNum(n)} ${n === 1 ? w : ws}`;
export const leaveDays = (n) => plural(n, 'dia de férias', 'dias de férias');
/* "seg., 7 de dez." / "seg., 7 – qua., 9 de dez." / "seg., 7 de dez., sex., 11 de dez." */
export function fmtLeaveDays(days, isFree = () => false) {
  if (!days.length) return '';
  // contiguous, or only free days (weekends, holidays) in between
  const contiguous = days.every((d, i) => i === 0 || [...eachDay(addDays(days[i - 1], 1), addDays(d, -1))].every(isFree));
  if (days.length === 1 || contiguous) return fmtRange(days[0], days[days.length - 1]);
  if (days.length <= 3) return days.map(fmtDay).join(', ');
  return `${days.length} dias entre ${fmtShort(days[0])} e ${fmtShort(days[days.length - 1])}`;
}

/* ---------- Data ---------- */
export function emptyData() {
  return { v: 1, settings: structuredCloneSafe(DEFAULT_SETTINGS), years: {}, leave: {} };
}
function structuredCloneSafe(o) { return JSON.parse(JSON.stringify(o)); }

export function normData(raw) {
  const d = emptyData();
  if (!raw || typeof raw !== 'object') return d;
  const s = raw.settings || {};
  const all = new Set(ALL_MUNICIPALITY_NAMES);
  d.settings = {
    ...d.settings,
    municipality: typeof s.municipality === 'string' && all.has(s.municipality) ? s.municipality : '',
    customMunicipal: s.customMunicipal && +s.customMunicipal.m >= 1 && +s.customMunicipal.m <= 12 && +s.customMunicipal.d >= 1 && +s.customMunicipal.d <= 31 ? { m: +s.customMunicipal.m, d: +s.customMunicipal.d } : null,
    municipalOff: s.municipalOff !== false,
    carnivalOff: !!s.carnivalOff,
    region: REGIONS[s.region] ? s.region : 'continente',
    allowance: Number.isFinite(+s.allowance) && +s.allowance >= 0 && +s.allowance <= 99 ? +s.allowance : 22,
    halfDays: s.halfDays !== false,
    gcal: { on: !!(s.gcal && s.gcal.on), calendarId: (s.gcal && typeof s.gcal.calendarId === 'string' && s.gcal.calendarId) || '', calendars: (s.gcal && Array.isArray(s.gcal.calendars) ? s.gcal.calendars.filter((x) => typeof x === 'string' && x) : []).slice(0, 20), holidays: !(s.gcal && s.gcal.holidays === false) },
  };
  if (raw.years && typeof raw.years === 'object') for (const [y, v] of Object.entries(raw.years)) {
    if (!/^\d{4}$/.test(y) || !v) continue;
    const e = {};
    if (v.allowance !== undefined && v.allowance !== null && v.allowance !== '' && Number.isFinite(+v.allowance)) e.allowance = Math.max(0, Math.min(99, +v.allowance));
    if (Number.isFinite(+v.carry) && +v.carry) e.carry = Math.max(-99, Math.min(99, +v.carry));
    if (Object.keys(e).length) d.years[y] = e;
  }
  d.leave = normLeave(raw.leave);
  return d;
}

export function summarize(data) {
  const n = Object.keys(data.leave || {}).length;
  const where = data.settings && data.settings.municipality ? `, ${data.settings.municipality}` : '';
  return `${leaveDays(n)}${where}`;
}

export function backupJSON(data, now = new Date()) {
  return JSON.stringify({ app: 'holidays-pt', version: 1, exportedAt: now.toISOString(), data }, null, 2);
}
export function parseBackup(text) {
  let j; try { j = JSON.parse(text); } catch (e) { throw new Error('Esse ficheiro não é um JSON válido.'); }
  if (!j || j.app !== 'holidays-pt' || !j.data) throw new Error('Esse ficheiro não é uma cópia de segurança do Feriados e Pontes.');
  return normData(j.data);
}

/* ---------- .ics ---------- */
function icsEscape(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
export function icsFold(line) {
  const out = []; let cur = '', bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const icsDate = (d) => d.replace(/-/g, '');
/* Calendar/.ics titles: "Férias", "Férias (meio dia)"; planned ones say so. */
export function leaveTitle(b) {
  if (b.half) return b.status === 'planned' ? 'Férias (meio dia, planeado)' : 'Férias (meio dia)';
  return b.status === 'planned' ? 'Férias (planeadas)' : 'Férias';
}
export const halfLabel = (h) => (h === 'am' ? 'manhã' : h === 'pm' ? 'tarde' : '');
/* Event description for a leave block. */
export function leaveDescription(b) {
  return `${leaveDays(b.cost)}${b.half ? ` (${halfLabel(b.half)})` : ''}${b.status === 'planned' ? ', planeadas' : ''}. Adicionado por Feriados e Pontes: https://afonsobranco.github.io/holidays-pt/`;
}
/* Event description for a holiday. */
export function holidayDescription(h) {
  if (h.kind === 'national') return 'Feriado nacional em Portugal (Código do Trabalho, art. 234.º).';
  if (h.kind === 'regional') return `${h.pt}.`;
  if (h.kind === 'municipal') return h.pt && h.pt !== 'Feriado municipal' ? `Feriado municipal: ${h.pt}.` : 'Feriado municipal.';
  return 'Terça-feira de Carnaval: tolerância, não é feriado obrigatório.';
}

/* One all-day event per leave block (and optionally per holiday) for the given years. Stable UIDs, so
   importing again replaces events instead of duplicating them. */
export function buildICS(data, { years, holidays = true, now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//afonsobranco//Feriados e Pontes//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Férias & Pontes', 'X-WR-TIMEZONE:Europe/Lisbon'];
  const ev = (uid, start, endExcl, summary, desc, transparent) => {
    lines.push('BEGIN:VEVENT', `UID:${uid}@holidays-pt.afonsobranco.github.io`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${icsDate(start)}`, `DTEND;VALUE=DATE:${icsDate(endExcl)}`,
      icsFold(`SUMMARY:${icsEscape(summary)}`), icsFold(`DESCRIPTION:${icsEscape(desc)}`), `TRANSP:${transparent ? 'TRANSPARENT' : 'OPAQUE'}`, 'END:VEVENT');
  };
  for (const y of years) {
    for (const b of leaveBlocks(data, { year: y })) {
      ev(`leave-${b.status}-${b.start}-${b.end}${b.half ? '-' + b.half : ''}`, b.start, addDays(b.end, 1), leaveTitle(b), leaveDescription(b), false);
    }
    if (holidays) for (const h of holidaysFor(y, data.settings)) {
      if (h.kind === 'carnival' && !h.off) continue;
      ev(`holiday-${h.kind}-${h.date}`, h.date, addDays(h.date, 1), h.name, holidayDescription(h), true);
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
