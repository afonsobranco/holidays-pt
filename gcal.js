/* One-way sync of leave (and optionally holidays) to a Google calendar the app creates ("Férias & Pontes").
   Scope: https://www.googleapis.com/auth/calendar.app.created (only calendars this app made).
   Stateless and idempotent: every event has an ID derived from its content (start, end, kind), so
   any device can run it, nothing needs remembering per event, and running it twice changes nothing.
   No DOM here; tested in Node with a mocked fetch (test/gcal.test.mjs). */
import { leaveBlocks, holidaysFor, addDays, plural, leaveTitle } from './core.js';

const API = 'https://www.googleapis.com/calendar/v3';
export const CAL_NAME = 'Férias & Pontes';
const APP_TAG = 'holidays-pt';

/* Event IDs may use a–v and 0–9 only (base32hex), 5–1024 chars. */
export function eventId(kind, start, end, extra = '') {
  return ('hpt' + kind + start.replace(/-/g, '') + end.replace(/-/g, '') + extra).toLowerCase().replace(/[^a-v0-9]/g, '');
}

function hashStr(s) { // small stable hash to spot changed events (FNV-1a)
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/* What the calendar should contain: Map(id -> event resource). */
export function desiredEvents(data, { years, holidays = true, holidayYears = years } = {}) {
  const out = new Map();
  const put = (id, ev) => {
    const body = { ...ev, extendedProperties: { private: { app: APP_TAG } } };
    body.extendedProperties.private.h = hashStr(JSON.stringify([body.summary, body.description, body.start, body.end, body.transparency, body.colorId || '']));
    out.set(id, { id, ...body });
  };
  for (const y of years) {
    for (const b of leaveBlocks(data, { year: y })) {
      const kind = b.status === 'planned' ? 'p' : 'l';
      put(eventId(kind, b.start, b.end, b.half ? (b.half === 'am' ? 'a' : 'b') : ''), {
        summary: leaveTitle(b),
        description: `${plural(b.cost, 'leave day')}. Added by Holidays & Long Weekends: https://afonsobranco.github.io/holidays-pt/`,
        start: { date: b.start }, end: { date: addDays(b.end, 1) },
        transparency: 'opaque',
        ...(b.status === 'planned' ? { colorId: '5' } : {}),
      });
    }
  }
  if (holidays) for (const y of holidayYears) {
    for (const h of holidaysFor(y, data.settings)) {
      if (h.kind === 'carnival' && !h.off) continue;
      put(eventId('h' + h.kind[0], h.date, h.date), {
        summary: h.name, description: `${h.pt}. Public holiday in Portugal.`,
        start: { date: h.date }, end: { date: addDays(h.date, 1) }, transparency: 'transparent',
      });
    }
  }
  return out;
}

/* Pure diff. existing: events from the API (only ours, i.e. tagged app=holidays-pt). */
export function diffEvents(existing, desired) {
  const have = new Map(existing.map((e) => [e.id, e]));
  const create = [], update = [], remove = [];
  for (const [id, ev] of desired) {
    const cur = have.get(id);
    if (!cur || cur.status === 'cancelled') create.push(ev);
    else if (!cur.extendedProperties || !cur.extendedProperties.private || cur.extendedProperties.private.h !== ev.extendedProperties.private.h) update.push(ev);
  }
  for (const e of existing) if (e.status !== 'cancelled' && !desired.has(e.id)) remove.push(e);
  return { create, update, remove };
}

export class CalendarError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}

export function makeClient(fetchFn, token) {
  async function call(path, init = {}, okStatuses = []) {
    let res;
    try {
      res = await fetchFn(API + path, { ...init, headers: { Authorization: 'Bearer ' + token, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) } });
    } catch (e) { throw new CalendarError('offline', 'No connection'); }
    if (res.ok || okStatuses.includes(res.status)) return res.status === 204 || init.method === 'DELETE' ? { status: res.status } : Object.assign(await res.json().catch(() => ({})), { status: res.status });
    let msg = ''; try { msg = (await res.json()).error.message; } catch (e) { /* ignore */ }
    if (res.status === 401) throw new CalendarError('auth', 'Google access expired', 401);
    if (res.status === 403) throw new CalendarError('forbidden', msg || 'Google Calendar refused the request', 403);
    if (res.status === 404) throw new CalendarError('notfound', msg || 'Not found', 404);
    throw new CalendarError('http', msg || 'Google Calendar error ' + res.status, res.status);
  }
  return {
    getCalendar: (id) => call(`/calendars/${encodeURIComponent(id)}`),
    createCalendar: () => call('/calendars', { method: 'POST', body: JSON.stringify({ summary: CAL_NAME, timeZone: 'Europe/Lisbon', description: 'Leave and holidays from Holidays & Long Weekends (afonsobranco.github.io/holidays-pt). Changes made here are overwritten by the app.' }) }),
    async listEvents(calId) {
      let items = [], pageToken = '';
      do {
        const q = new URLSearchParams({ maxResults: '2500', showDeleted: 'false', privateExtendedProperty: `app=${APP_TAG}` });
        if (pageToken) q.set('pageToken', pageToken);
        const j = await call(`/calendars/${encodeURIComponent(calId)}/events?${q}`);
        items = items.concat(j.items || []);
        pageToken = j.nextPageToken || '';
      } while (pageToken);
      return items;
    },
    insert: (calId, ev) => call(`/calendars/${encodeURIComponent(calId)}/events`, { method: 'POST', body: JSON.stringify(ev) }, [409]),
    update: (calId, ev) => call(`/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(ev.id)}`, { method: 'PUT', body: JSON.stringify({ ...ev, status: 'confirmed' }) }),
    deleteCalendar: (calId) => call(`/calendars/${encodeURIComponent(calId)}`, { method: 'DELETE' }, [404, 410]),
    remove: (calId, id) => call(`/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(id)}`, { method: 'DELETE' }, [404, 410]),
  };
}

/* Brings the calendar in line with the app. Returns { calendarId, created, updated, deleted }.
   calendarId may be '' (first run) or stale (calendar deleted by the user): a new one is created. */
export async function syncCalendar({ fetch: fetchFn, token, data, years, holidayYears, holidays = true, calendarId = '' }) {
  const api = makeClient(fetchFn, token);
  let calId = calendarId, fresh = false;
  if (calId) {
    try { const c = await api.getCalendar(calId); if (c.deleted) calId = ''; }
    catch (e) { if (e.kind === 'notfound' || e.kind === 'forbidden') calId = ''; else throw e; }
  }
  if (!calId) { calId = (await api.createCalendar()).id; fresh = true; }
  const existing = fresh ? [] : await api.listEvents(calId);
  const { create, update, remove } = diffEvents(existing, desiredEvents(data, { years, holidays, holidayYears: holidayYears || years }));
  let created = 0, updated = 0, deleted = 0;
  const queue = [
    ...remove.map((e) => async () => { await api.remove(calId, e.id); deleted++; }),
    ...create.map((ev) => async () => {
      const r = await api.insert(calId, ev);
      if (r.status === 409) await api.update(calId, ev); // ID used before (a deleted event): bring it back
      created++;
    }),
    ...update.map((ev) => async () => { await api.update(calId, ev); updated++; }),
  ];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => { while (queue.length) await queue.shift()(); });
  await Promise.all(workers);
  return { calendarId: calId, created, updated, deleted };
}
