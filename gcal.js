/* One-way sync of leave (and optionally holidays) to a Google calendar the app creates ("Férias & Pontes").
   Scope: https://www.googleapis.com/auth/calendar.app.created (only calendars this app made).
   Idempotent: every event has an ID derived from its content (start, end, kind), so any device can run it,
   nothing needs remembering per event, and running it twice changes nothing. The calendar's own ID is the one
   thing to remember: it is handed back (onCalendar) before any event is written.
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

/* Same summary + dates: used to spot copies of our events that carry another ID. */
const sameKey = (e) => [e.summary || '', (e.start && (e.start.date || e.start.dateTime)) || '', (e.end && (e.end.date || e.end.dateTime)) || ''].join('|');
const isOurs = (e) => !!(e.extendedProperties && e.extendedProperties.private && e.extendedProperties.private.app === APP_TAG);

/* Pure diff. existing: every live event in the app's own calendar.
   - an event whose ID is a desired ID is kept (updated if its content hash differs);
   - any other event the app made (tagged app=holidays-pt) is removed: removed leave, old years, duplicates;
   - an untagged event that is an exact copy (same summary and dates) of a desired event is removed too;
   - anything else (added by hand in this calendar) is left alone. */
export function diffEvents(existing, desired) {
  const have = new Map(existing.filter((e) => e.status !== 'cancelled').map((e) => [e.id, e]));
  const keys = new Set([...desired.values()].map(sameKey));
  const create = [], update = [], remove = [];
  for (const [id, ev] of desired) {
    const cur = have.get(id);
    if (!cur) create.push(ev);
    else if (!isOurs(cur) || cur.extendedProperties.private.h !== ev.extendedProperties.private.h) update.push(ev);
  }
  for (const e of have.values()) {
    if (desired.has(e.id)) continue;
    if (isOurs(e) || keys.has(sameKey(e))) remove.push(e);
  }
  return { create, update, remove };
}

export class CalendarError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RATE = /rateLimitExceeded|userRateLimitExceeded|quotaExceeded|rate limit|usage limits/i;

/* Calendar API client. Writes are spaced out (gap ms) and every call retries Google's "slow down" answers
   (429, 403 rateLimitExceeded/userRateLimitExceeded/quotaExceeded, 5xx) with exponential backoff + jitter. */
export function makeClient(fetchFn, token, { sleep = defaultSleep, retries = 4, gap = 200, random = Math.random } = {}) {
  let lastWrite = 0;
  async function call(path, init = {}, okStatuses = []) {
    const write = init.method && init.method !== 'GET';
    for (let attempt = 0; ; attempt++) {
      if (write) { const wait = lastWrite + gap - Date.now(); if (wait > 0) await sleep(wait); lastWrite = Date.now(); }
      let res;
      try {
        res = await fetchFn(API + path, { ...init, headers: { Authorization: 'Bearer ' + token, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) } });
      } catch (e) { throw new CalendarError('offline', 'No connection'); }
      if (res.ok || okStatuses.includes(res.status)) return res.status === 204 || init.method === 'DELETE' ? { status: res.status } : Object.assign(await res.json().catch(() => ({})), { status: res.status });
      let msg = '', reason = '';
      try { const j = (await res.json()).error || {}; msg = j.message || ''; reason = ((j.errors && j.errors[0] && j.errors[0].reason) || j.status || ''); } catch (e) { /* ignore */ }
      if (res.status === 401) throw new CalendarError('auth', 'Google access expired', 401);
      const slowDown = res.status === 429 || (res.status === 403 && RATE.test(reason + ' ' + msg));
      if (slowDown || res.status >= 500) {
        if (attempt < retries) { await sleep(Math.min(32000, 1000 * 2 ** attempt) + Math.floor(random() * 1000)); continue; }
        throw new CalendarError(slowDown ? 'ratelimit' : 'transient', slowDown ? 'Google asked the app to slow down' : (msg || 'Google Calendar is having trouble'), res.status);
      }
      if (res.status === 403) throw new CalendarError('forbidden', msg || 'Google Calendar refused the request', 403);
      if (res.status === 404 || res.status === 410) throw new CalendarError('notfound', msg || 'Not found', res.status);
      throw new CalendarError('http', msg || 'Google Calendar error ' + res.status, res.status);
    }
  }
  return {
    getCalendar: (id) => call(`/calendars/${encodeURIComponent(id)}`),
    createCalendar: () => call('/calendars', { method: 'POST', body: JSON.stringify({ summary: CAL_NAME, timeZone: 'Europe/Lisbon', description: 'Leave and holidays from Holidays & Long Weekends (afonsobranco.github.io/holidays-pt). Changes made here are overwritten by the app.' }) }),
    /* all=false: only events this app made. all=true: every live event (used in the app's own calendars only). */
    async listEvents(calId, { all = false } = {}) {
      let items = [], pageToken = '';
      do {
        const q = new URLSearchParams({ maxResults: '2500', showDeleted: 'false' });
        if (!all) q.set('privateExtendedProperty', `app=${APP_TAG}`);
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

/* Brings the app's calendar in line with the app, one request at a time.
   calendarId: the calendar to use; knownCalendars: every calendar ID this app has created (any device).
   onCalendar(id) is awaited as soon as the calendar is known or created, BEFORE any event is written, so a run
   that fails half-way never leaves a calendar the app has forgotten (the cause of repeated calendars in 1.0).
   Other known calendars are emptied of this app's events and deleted when nothing else is left in them.
   Returns { calendarId, calendars, created, updated, deleted, removedCalendars }. */
export async function syncCalendar({ fetch: fetchFn, token, data, years, holidayYears, holidays = true, calendarId = '', knownCalendars = [], onCalendar, client = {} }) {
  const api = makeClient(fetchFn, token, client);
  const known = [...new Set([calendarId, ...knownCalendars].filter(Boolean))];
  const gone = new Set();
  let calId = '', fresh = false;
  for (const id of known) { // the preferred one first, then any other calendar a previous run created
    try { const c = await api.getCalendar(id); if (c.deleted) { gone.add(id); continue; } calId = id; break; }
    catch (e) { if (e.kind === 'notfound') gone.add(id); else throw e; } // only "not found" means gone; rate limits are retried/thrown
  }
  if (!calId) { calId = (await api.createCalendar()).id; fresh = true; }
  if (onCalendar) await onCalendar(calId, known.filter((id) => !gone.has(id)));

  const desired = desiredEvents(data, { years, holidays, holidayYears: holidayYears || years });
  const existing = fresh ? [] : await api.listEvents(calId, { all: true });
  const { create, update, remove } = diffEvents(existing, desired);
  let created = 0, updated = 0, deleted = 0;
  for (const e of remove) { await api.remove(calId, e.id); deleted++; }
  for (const ev of create) {
    const r = await api.insert(calId, ev);
    if (r.status === 409) await api.update(calId, ev); // that ID existed (e.g. deleted earlier): bring it back
    created++;
  }
  for (const ev of update) { await api.update(calId, ev); updated++; }

  const removedCalendars = [];
  for (const id of known) {
    if (id === calId || gone.has(id)) continue;
    let items;
    try { items = await api.listEvents(id, { all: true }); }
    catch (e) { if (e.kind === 'notfound' || e.kind === 'forbidden') { gone.add(id); continue; } throw e; }
    const keys = new Set([...desired.values()].map(sameKey));
    let left = 0;
    for (const e of items) {
      if (e.status === 'cancelled') continue;
      if (isOurs(e) || keys.has(sameKey(e))) { await api.remove(id, e.id); deleted++; } else left++;
    }
    if (!left) { await api.deleteCalendar(id); removedCalendars.push(id); }
    gone.add(id); // emptied of our events: no longer the app's business
  }
  return { calendarId: calId, calendars: [calId], created, updated, deleted, removedCalendars };
}
