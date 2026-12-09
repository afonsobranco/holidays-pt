import assert from 'node:assert/strict';
import * as C from '../core.js';
import * as G from '../gcal.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n  ${e.stack || e.message}`); }
}
const sleeps = [];
const FAST = { sleep: async (ms) => { sleeps.push(ms); }, gap: 0, random: () => 0 };
const sync = (o) => G.syncCalendar({ client: FAST, ...o });
const RATE = { error: { code: 403, message: 'Rate Limit Exceeded', errors: [{ reason: 'rateLimitExceeded', domain: 'usageLimits' }] } };
const data = (leave, settings = {}) => C.normData({ settings: { ...C.DEFAULT_SETTINGS, ...settings }, leave });

/* A fake Google Calendar API behind a mocked fetch. */
function fakeCalendar() {
  const cals = new Map(); let seq = 0;
  const cal = { cals, calls: [], token: 'tok', deletedIds: new Set(), failNext: [] };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  cal.fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method || 'GET';
    const line = `${method} ${u.pathname.replace('/calendar/v3', '')}`;
    cal.calls.push(line);
    const f = cal.failNext.findIndex((x) => x.match.test(line));
    if (f >= 0) { const x = cal.failNext[f]; if (!--x.times) cal.failNext.splice(f, 1); return json(x.status, x.body); }
    if ((init.headers || {}).Authorization !== 'Bearer ' + cal.token) return json(401, { error: { message: 'Invalid Credentials' } });
    let m;
    if (u.pathname === '/calendar/v3/calendars' && method === 'POST') {
      const body = JSON.parse(init.body); const id = `c${++seq}@group.calendar.google.com`;
      cals.set(id, { id, ...body, events: new Map() });
      return json(200, { id, summary: body.summary, timeZone: body.timeZone });
    }
    if ((m = u.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)$/)) && method === 'DELETE') {
      return cals.delete(decodeURIComponent(m[1])) ? new Response(null, { status: 204 }) : json(404, { error: { message: 'Not Found' } });
    }
    if ((m = u.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)$/)) && method === 'GET') {
      const c = cals.get(decodeURIComponent(m[1])); return c ? json(200, { id: c.id, summary: c.summary }) : json(404, { error: { message: 'Not Found' } });
    }
    if ((m = u.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/))) {
      const c = cals.get(decodeURIComponent(m[1])); if (!c) return json(404, { error: { message: 'Not Found' } });
      const id = m[2] && decodeURIComponent(m[2]);
      if (method === 'GET') {
        const tagged = u.searchParams.get('privateExtendedProperty') === 'app=holidays-pt';
        const items = [...c.events.values()].filter((e) => e.status !== 'cancelled' && (!tagged || e.extendedProperties?.private?.app === 'holidays-pt'));
        return json(200, { items });
      }
      if (method === 'POST') {
        const ev = JSON.parse(init.body);
        assert.match(ev.id, /^[a-v0-9]{5,1024}$/, 'valid event id');
        if (c.events.has(ev.id)) return json(409, { error: { message: 'The requested identifier already exists.' } });
        c.events.set(ev.id, { ...ev, status: 'confirmed' });
        return json(200, ev);
      }
      if (method === 'PUT') {
        if (!c.events.has(id)) return json(404, { error: { message: 'Not Found' } });
        c.events.set(id, { ...JSON.parse(init.body) });
        return json(200, c.events.get(id));
      }
      if (method === 'DELETE') {
        const e = c.events.get(id); if (!e || e.status === 'cancelled') return json(410, { error: { message: 'Resource has been deleted' } });
        e.status = 'cancelled'; // Google keeps deleted events with status "cancelled"
        return new Response(null, { status: 204 });
      }
    }
    return json(400, { error: { message: 'unexpected ' + method + ' ' + url } });
  };
  cal.live = (id) => [...cals.get(id).events.values()].filter((e) => e.status !== 'cancelled');
  return cal;
}

await test('event ids are valid base32hex and stable', () => {
  const id = G.eventId('l', '2026-12-07', '2026-12-11');
  assert.match(id, /^[a-v0-9]+$/);
  assert.equal(id, G.eventId('l', '2026-12-07', '2026-12-11'));
  assert.notEqual(id, G.eventId('p', '2026-12-07', '2026-12-11'));
});

await test('desiredEvents: one all-day event per leave block, holidays optional and transparent', () => {
  const d = data({ '2026-12-07': { s: 'booked' }, '2026-12-09': { s: 'booked' }, '2026-12-28': { s: 'planned' }, '2026-12-30': { s: 'booked', h: 'am' } });
  const ev = G.desiredEvents(d, { years: [2026], holidays: false });
  const list = [...ev.values()];
  assert.equal(list.length, 3);
  const block = list.find((e) => e.start.date === '2026-12-07');
  assert.equal(block.end.date, '2026-12-10', 'end date is exclusive');
  assert.equal(block.summary, 'Férias');
  assert.equal(list.find((e) => e.start.date === '2026-12-28').summary, 'Férias (planeadas)');
  assert.equal(list.find((e) => e.start.date === '2026-12-30').summary, 'Férias (meio dia)');
  assert.match(list.find((e) => e.start.date === '2026-12-30').description, /manhã/);
  const withHol = G.desiredEvents(d, { years: [2026], holidays: true, holidayYears: [2026, 2027] });
  assert.equal(withHol.size, 3 + 13 + 13);
  assert.ok([...withHol.values()].filter((e) => e.transparency === 'transparent').length === 26);
});

await test('diffEvents: create / update / delete / unchanged', () => {
  const d1 = data({ '2026-12-07': { s: 'booked' }, '2026-12-14': { s: 'booked' } });
  const want1 = G.desiredEvents(d1, { years: [2026], holidays: false });
  const existing = [...want1.values()].map((e) => ({ ...e, status: 'confirmed' }));
  assert.deepEqual(Object.values(G.diffEvents(existing, want1)).map((x) => x.length), [0, 0, 0]);
  const d2 = data({ '2026-12-07': { s: 'planned' }, '2026-12-21': { s: 'booked' } }); // 7 Dec planned now (new id), 14 gone, 21 new
  const r = G.diffEvents(existing, G.desiredEvents(d2, { years: [2026], holidays: false }));
  assert.equal(r.create.length, 2); assert.equal(r.remove.length, 2); assert.equal(r.update.length, 0);
  const tampered = existing.map((e) => ({ ...e, extendedProperties: { private: { app: 'holidays-pt', h: 'old' } } }));
  assert.equal(G.diffEvents(tampered, want1).update.length, 2, 'content hash differs -> update');
});

await test('syncCalendar: creates the calendar, adds events, then only applies changes', async () => {
  const cal = fakeCalendar();
  let d = data({ '2026-12-07': { s: 'booked' } }, { municipality: 'Lisboa' });
  const r1 = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], holidays: true });
  assert.ok(r1.calendarId);
  const c = cal.cals.get(r1.calendarId);
  assert.equal(c.summary, 'Férias & Pontes'); assert.equal(c.timeZone, 'Europe/Lisbon');
  assert.equal(r1.created, 1 + 13 + 1, 'leave + national + municipal (Lisboa)');
  assert.ok(!cal.calls.some((x) => x.startsWith('GET /calendars/' + encodeURIComponent(r1.calendarId) + '/events')), 'fresh calendar: no listing');
  // nothing changed -> no writes
  cal.calls.length = 0;
  const r2 = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], calendarId: r1.calendarId });
  assert.deepEqual([r2.created, r2.updated, r2.deleted], [0, 0, 0]);
  assert.ok(cal.calls.every((x) => x.startsWith('GET')));
  // extend the leave to Mon 7 – Wed 9 Dec: old event deleted, new one created
  d = data({ '2026-12-07': { s: 'booked' }, '2026-12-09': { s: 'booked' } }, { municipality: 'Lisboa' });
  const r3 = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], calendarId: r1.calendarId });
  assert.deepEqual([r3.created, r3.updated, r3.deleted], [1, 0, 1]);
  const leave = cal.live(r1.calendarId).filter((e) => e.transparency === 'opaque');
  assert.equal(leave.length, 1); assert.equal(leave[0].start.date, '2026-12-07'); assert.equal(leave[0].end.date, '2026-12-10');
  // turn holidays off: 14 deleted
  const r4 = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], holidays: false, calendarId: r1.calendarId });
  assert.equal(r4.deleted, 14);
  assert.equal(cal.live(r1.calendarId).length, 1);
});

await test('syncCalendar: re-adding a deleted event (409) brings it back with PUT', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false });
  await sync({ fetch: cal.fetch, token: 'tok', data: data({}), years: [2026], holidays: false, calendarId });
  assert.equal(cal.live(calendarId).length, 0);
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false, calendarId });
  assert.equal(r.created, 1);
  assert.equal(cal.live(calendarId).length, 1);
  assert.ok(cal.calls.includes(`PUT /calendars/${encodeURIComponent(calendarId)}/events/${G.eventId('l', '2026-12-07', '2026-12-07')}`));
});

await test('syncCalendar: calendar deleted by the user -> a new one is created', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false, calendarId: 'gone@group.calendar.google.com' });
  assert.notEqual(r.calendarId, 'gone@group.calendar.google.com');
  assert.equal(r.created, 1);
});

await test('syncCalendar: events the user added by hand are left alone', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false });
  cal.cals.get(calendarId).events.set('mine12345', { id: 'mine12345', summary: 'Dentist', status: 'confirmed', start: { date: '2026-12-10' } });
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: data({}), years: [2026], holidays: false, calendarId });
  assert.equal(r.deleted, 1);
  assert.ok(cal.cals.get(calendarId).events.get('mine12345').status === 'confirmed');
});

await test('repeated and concurrent runs never duplicate events', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } }, { municipality: 'Lisboa' });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026] });
  const want = G.desiredEvents(d, { years: [2026], holidayYears: [2026] }).size;
  // a lost local state: the same events are inserted again (409) by two runs at once, then a third
  const d2 = data({ '2026-12-07': { s: 'booked' }, '2026-12-21': { s: 'booked' } }, { municipality: 'Lisboa' });
  await Promise.all([1, 2].map(() => sync({ fetch: cal.fetch, token: 'tok', data: d2, years: [2026], holidayYears: [2026], calendarId })));
  await sync({ fetch: cal.fetch, token: 'tok', data: d2, years: [2026], holidayYears: [2026], calendarId });
  assert.equal(cal.cals.size, 1, 'one calendar');
  assert.equal(cal.live(calendarId).length, want + 1, 'one event per item');
  assert.equal(new Set(cal.live(calendarId).map((e) => e.summary + e.start.date)).size, want + 1);
});

await test('409 "already exists" on insert is treated as success (updated in place)', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false });
  const id = G.eventId('l', '2026-12-07', '2026-12-07');
  cal.failNext.push({ match: /^GET .*\/events$/, times: 1, status: 200, body: { items: [] } }); // listing misses it
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false, calendarId });
  assert.equal(r.created, 1);
  assert.ok(cal.calls.includes(`PUT /calendars/${encodeURIComponent(calendarId)}/events/${id}`));
  assert.equal(cal.live(calendarId).length, 1);
});

await test('403 rateLimitExceeded -> exponential backoff -> success; never mistaken for "calendar gone"', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false });
  sleeps.length = 0;
  cal.failNext.push({ match: /^GET \/calendars\/[^/]+$/, times: 2, status: 403, body: RATE });
  cal.failNext.push({ match: /^DELETE .*\/events\//, times: 1, status: 429, body: { error: { code: 429, message: 'Too many requests' } } });
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: data({}), years: [2026], holidays: false, calendarId });
  assert.equal(r.calendarId, calendarId, 'same calendar');
  assert.equal(cal.cals.size, 1, 'no new calendar');
  assert.equal(r.deleted, 1, 'the removed leave day is gone');
  assert.deepEqual(sleeps, [1000, 2000, 1000], 'backoff 1 s, 2 s (+ jitter), then 1 s for the 429');
});

await test('rate limit that outlasts the retries: typed error, and the calendar was already handed back', async () => {
  const cal = fakeCalendar();
  const seen = [];
  cal.failNext.push({ match: /^POST .*\/events$/, times: 5, status: 403, body: RATE });
  await assert.rejects(sync({ fetch: cal.fetch, token: 'tok', data: data({ '2026-12-07': { s: 'booked' } }), years: [2026], holidayYears: [2026], onCalendar: (id) => seen.push(id) }), (e) => e.kind === 'ratelimit');
  assert.equal(seen.length, 1, 'calendar ID saved before any event was written');
  // next run with that ID: no second calendar, everything filled in
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: data({ '2026-12-07': { s: 'booked' } }), years: [2026], holidayYears: [2026], calendarId: seen[0] });
  assert.equal(r.calendarId, seen[0]);
  assert.equal(cal.cals.size, 1);
  assert.equal(cal.live(seen[0]).length, 1 + 13);
});

await test('cleanup: 3 duplicate copies per holiday and an orphaned leave event are removed; own events kept', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026] });
  const evs = cal.cals.get(calendarId).events;
  const hols = [...evs.values()].filter((e) => e.transparency === 'transparent');
  assert.equal(hols.length, 13);
  let n = 0;
  for (const h of hols) for (let i = 0; i < 3; i++) { const id = 'dup' + (n++).toString(32).padStart(4, '0'); evs.set(id, { ...h, id, ...(i === 2 ? { extendedProperties: undefined } : {}) }); } // 2 tagged + 1 untagged copy each
  evs.set('orphan001', { id: 'orphan001', summary: 'Férias', status: 'confirmed', start: { date: '2026-11-02' }, end: { date: '2026-11-03' }, extendedProperties: { private: { app: 'holidays-pt', h: 'x' } } });
  evs.set('mine12345', { id: 'mine12345', summary: 'Dentist', status: 'confirmed', start: { date: '2026-12-10' }, end: { date: '2026-12-11' } });
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], calendarId });
  assert.equal(r.deleted, 13 * 3 + 1);
  const live = cal.live(calendarId);
  assert.equal(live.length, 1 + 13 + 1, 'leave + one per holiday + the user\'s own event');
  assert.equal(new Set(live.map((e) => e.summary + e.start.date)).size, live.length, 'no duplicates left');
  assert.ok(live.some((e) => e.id === 'mine12345'));
});

await test('extra calendars the app created are emptied and deleted; one with the user\'s own events is kept', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const a = (await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026] })).calendarId;
  const b = (await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026] })).calendarId; // a forgotten duplicate
  const c = (await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026] })).calendarId;
  cal.cals.get(c).events.set('mine12345', { id: 'mine12345', summary: 'Dentist', status: 'confirmed', start: { date: '2026-12-10' }, end: { date: '2026-12-11' } });
  assert.equal(cal.cals.size, 3);
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], calendarId: a, knownCalendars: [a, b, c] });
  assert.equal(r.calendarId, a);
  assert.deepEqual(r.removedCalendars, [b]);
  assert.ok(!cal.cals.has(b));
  assert.equal(cal.live(c).length, 1, 'only the user\'s event is left in c');
  assert.equal(cal.live(a).length, 14);
  assert.deepEqual(r.calendars, [a]);
});

await test('stored calendar gone -> a known one from an earlier run is reused instead of creating another', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' } });
  const a = (await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false })).calendarId;
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidays: false, calendarId: 'gone@group.calendar.google.com', knownCalendars: ['gone@group.calendar.google.com', a] });
  assert.equal(r.calendarId, a);
  assert.equal(cal.cals.size, 1);
});

await test('events from the English version are renamed in place (same IDs, PUT, no duplicates)', async () => {
  const cal = fakeCalendar();
  const d = data({ '2026-12-07': { s: 'booked' }, '2026-12-30': { s: 'booked', h: 'am' } }, { municipality: 'Lisboa' });
  const { calendarId } = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026] });
  const evs = cal.cals.get(calendarId).events;
  const n = cal.live(calendarId).length;
  // what 1.0 wrote: English titles, old content hash
  for (const e of evs.values()) { e.summary = e.transparency === 'opaque' ? 'On leave' : 'Immaculate Conception'; e.extendedProperties = { private: { app: 'holidays-pt', h: 'old' } }; }
  cal.calls.length = 0;
  const r = await sync({ fetch: cal.fetch, token: 'tok', data: d, years: [2026], holidayYears: [2026], calendarId });
  assert.deepEqual([r.created, r.updated, r.deleted], [0, n, 0]);
  assert.ok(cal.calls.filter((c) => c.startsWith('PUT')).length === n && !cal.calls.some((c) => c.startsWith('POST')));
  const live = cal.live(calendarId);
  assert.equal(live.length, n);
  assert.ok(live.some((e) => e.summary === 'Férias') && live.some((e) => e.summary === 'Férias (meio dia)'));
  assert.ok(live.some((e) => e.summary === 'Imaculada Conceição') && live.some((e) => e.summary === 'Feriado municipal – Lisboa'));
  assert.ok(live.some((e) => e.summary === 'Dia de Portugal, de Camões e das Comunidades Portuguesas'));
});

await test('401 and offline surface as typed errors', async () => {
  const cal = fakeCalendar();
  await assert.rejects(sync({ fetch: cal.fetch, token: 'expired', data: data({}), years: [2026] }), (e) => e.kind === 'auth');
  await assert.rejects(sync({ fetch: async () => { throw new TypeError('Failed to fetch'); }, token: 'tok', data: data({}), years: [2026] }), (e) => e.kind === 'offline');
});

console.log(`gcal: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
