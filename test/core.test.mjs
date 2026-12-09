import assert from 'node:assert/strict';
import * as C from '../core.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n  ${e.stack || e.message}`); }
}
const S = (o = {}) => ({ ...C.DEFAULT_SETTINGS, ...o });
const data = (o = {}) => C.normData({ settings: S(o.settings), leave: o.leave || {}, years: o.years || {} });

/* ---------- Easter and the national holidays ---------- */
await test('Easter Sunday 2024–2030 and edge years', () => {
  const known = { 2024: '2024-03-31', 2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28', 2028: '2028-04-16', 2029: '2029-04-01', 2030: '2030-04-21', 2038: '2038-04-25', 2285: '2285-03-22', 1818: '1818-03-22' };
  for (const [y, d] of Object.entries(known)) assert.equal(C.easter(+y), d, y);
});

/* Expected lists written out by hand from the Código do Trabalho art. 234 rules and the Easter dates above
   (also matching the national holiday calendars published for 2026 and 2027). */
await test('national holidays 2026–2030', () => {
  const expected = {
    2026: ['01-01', '04-03', '04-05', '04-25', '05-01', '06-04', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'],
    2027: ['01-01', '03-26', '03-28', '04-25', '05-01', '05-27', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'],
    2028: ['01-01', '04-14', '04-16', '04-25', '05-01', '06-10', '06-15', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'],
    2029: ['01-01', '03-30', '04-01', '04-25', '05-01', '05-31', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'],
    2030: ['01-01', '04-19', '04-21', '04-25', '05-01', '06-10', '06-20', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25'],
  };
  for (const [y, list] of Object.entries(expected)) {
    assert.deepEqual(C.nationalHolidays(+y).map((h) => h.date.slice(5)).sort(), list.slice().sort(), y);
  }
});

await test('Carnival (optional, not a day off by default)', () => {
  const carn = (y, o) => C.holidaysFor(y, S(o)).find((h) => h.kind === 'carnival');
  assert.equal(carn(2026).date, '2026-02-17');
  assert.equal(carn(2027).date, '2027-02-09');
  assert.equal(carn(2028).date, '2028-02-29');
  assert.equal(carn(2030).date, '2030-03-05');
  assert.equal(carn(2026).off, false);
  assert.equal(carn(2026, { carnivalOff: true }).off, true);
});

await test('municipal holidays: fixed, Easter-based and "Monday after the n-th Sunday" rules', () => {
  const mun = (name, y) => C.holidaysFor(y, S({ municipality: name })).find((h) => h.kind === 'municipal');
  assert.equal(mun('Lisboa', 2026).date, '2026-06-13'); // Santo António
  assert.equal(mun('Porto', 2026).date, '2026-06-24'); // São João
  assert.equal(mun('Coimbra', 2026).date, '2026-07-04'); // Rainha Santa Isabel
  assert.equal(mun('Braga', 2026).date, '2026-06-24');
  assert.equal(mun('Faro', 2026).date, '2026-09-07');
  assert.equal(mun('Loulé', 2026).date, '2026-05-14'); // Ascension: Easter 5 Apr + 39
  assert.equal(mun('Vila Franca de Xira', 2027).date, '2027-05-06'); // Easter 28 Mar + 39
  assert.equal(mun('Matosinhos', 2026).date, '2026-05-26'); // Whit Tuesday: +51
  assert.equal(mun('Maia', 2026).date, '2026-07-13'); // Monday after 2nd Sunday of July (12 Jul)
  assert.equal(mun('Lousada', 2026).date, '2026-07-27'); // Monday after the last Sunday of July (26 Jul)
  assert.equal(mun('Alcoutim', 2026).date, '2026-09-11'); // 2nd Friday of September
  assert.equal(mun('Vieira do Minho', 2026).date, '2026-10-05'); // Monday after the 1st Saturday of October (3 Oct)
  assert.equal(mun('Lisboa', 2026).pt, 'Santo António');
  assert.equal(mun('Lisboa', 2026).off, true);
});

await test('municipality list: 305 with dates + 3 unconfirmed = 308; custom date overrides', () => {
  assert.equal(C.MUNICIPALITIES.length, 305);
  assert.equal(C.ALL_MUNICIPALITY_NAMES.length, 308);
  assert.equal(new Set(C.ALL_MUNICIPALITY_NAMES).size, 308);
  for (const m of C.MUNICIPALITIES) for (const y of [2026, 2027, 2028]) assert.ok(C.isValidISO(C.ruleDate(m.rule, y)), m.name);
  assert.equal(C.holidaysFor(2026, S({ municipality: 'Serpa' })).some((h) => h.kind === 'municipal'), false);
  const custom = C.holidaysFor(2026, S({ municipality: 'Serpa', customMunicipal: { m: 5, d: 21 } })).find((h) => h.kind === 'municipal');
  assert.equal(custom.date, '2026-05-21');
  assert.equal(C.holidaysFor(2026, S({ customMunicipal: { m: 2, d: 30 } })).some((h) => h.kind === 'municipal'), false, 'impossible date ignored');
});

await test('regional holidays', () => {
  assert.ok(C.holidaysFor(2026, S({ region: 'acores' })).some((h) => h.date === '2026-05-25' && h.kind === 'regional'));
  const mad = C.holidaysFor(2026, S({ region: 'madeira' })).filter((h) => h.kind === 'regional').map((h) => h.date);
  assert.deepEqual(mad, ['2026-07-01', '2026-12-26']);
});

await test('nthWeekday', () => {
  assert.equal(C.nthWeekday(2026, 7, 2, 0), '2026-07-12');
  assert.equal(C.nthWeekday(2026, 7, -1, 0), '2026-07-26');
  assert.equal(C.nthWeekday(2026, 8, 4, 0), '2026-08-23');
  assert.equal(C.nthWeekday(2026, 9, 2, 5), '2026-09-11');
});

/* ---------- Leave counting ---------- */
await test('leave counting: weekends and holidays use no leave; half days; planned vs booked vs taken', () => {
  const d = data({
    settings: { municipality: 'Lisboa' },
    leave: {
      '2026-12-07': { s: 'booked' }, // Mon (between Sun and Tue 8 Dec holiday)
      '2026-12-08': { s: 'booked' }, // holiday: free
      '2026-12-12': { s: 'booked' }, // Saturday: free
      '2026-06-13': { s: 'booked' }, // Lisbon municipal holiday, but it's a Saturday anyway
      '2026-06-12': { s: 'booked', h: 'am' }, // Friday half day
      '2026-03-02': { s: 'booked' }, // past
      '2026-12-28': { s: 'planned' },
      '2026-12-29': { s: 'planned' },
    },
  });
  const st = C.yearStats(d, 2026, '2026-12-09');
  assert.equal(st.allowance, 22); assert.equal(st.carry, 0);
  assert.equal(st.taken, 1 + 0.5 + 1, 'past booked days (incl. 7 Dec and the half day)');
  assert.equal(st.booked, 0);
  assert.equal(st.planned, 2);
  assert.equal(st.remaining, 22 - 2.5);
  assert.equal(st.remainingIfPlanned, 22 - 4.5);
});

await test('leave counting: municipal holiday only free when "day off" is on; carry-over and per-year allowance', () => {
  const leave = { '2027-06-24': { s: 'booked' } }; // Thursday, São João in Porto
  assert.equal(C.yearStats(data({ settings: { municipality: 'Porto' }, leave }), 2027, '2027-01-01').booked, 0);
  assert.equal(C.yearStats(data({ settings: { municipality: 'Porto', municipalOff: false }, leave }), 2027, '2027-01-01').booked, 1);
  const st = C.yearStats(data({ leave, years: { 2027: { allowance: 25, carry: 3 } } }), 2027, '2027-01-01');
  assert.equal(st.total, 28); assert.equal(st.remaining, 27);
  assert.equal(C.yearStats(data({ leave, years: { 2027: { carry: 2 } } }), 2027, '2027-01-01').total, 24, 'default allowance + carry');
});

await test('workdaysBetween skips weekends and holidays (range booking)', () => {
  assert.deepEqual(C.workdaysBetween('2026-12-04', '2026-12-11', S()), ['2026-12-04', '2026-12-07', '2026-12-09', '2026-12-10', '2026-12-11']);
  assert.deepEqual(C.workdaysBetween('2026-12-11', '2026-12-07', S()), ['2026-12-07', '2026-12-09', '2026-12-10', '2026-12-11'], 'reversed range');
  assert.deepEqual(C.workdaysBetween('2026-12-24', '2027-01-04', S()), ['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-04'], 'across New Year');
});

await test('leaveBlocks bridge weekends/holidays; half days and planned are separate blocks', () => {
  const d = data({ leave: {
    '2026-12-07': { s: 'booked' }, '2026-12-09': { s: 'booked' }, '2026-12-10': { s: 'booked' }, '2026-12-11': { s: 'booked' }, '2026-12-14': { s: 'booked' },
    '2026-12-15': { s: 'planned' }, '2026-12-16': { s: 'booked', h: 'pm' },
  } });
  const b = C.leaveBlocks(d);
  assert.deepEqual(b.map((x) => [x.start, x.end, x.status, x.half, x.cost]), [
    ['2026-12-07', '2026-12-14', 'booked', null, 5],
    ['2026-12-15', '2026-12-15', 'planned', null, 1],
    ['2026-12-16', '2026-12-16', 'booked', 'pm', 0.5],
  ]);
});

/* ---------- Long-weekend finder ---------- */
await test('best bridges 2026: Mon 7 Dec gives 4 days for 1; ratios sorted; weekends-only spans excluded', () => {
  const best = C.bestBridges(2026, S(), {}, { today: '2026-01-01' });
  assert.ok(best.length >= 5);
  const dec = best.find((b) => b.leaveDays.join() === '2026-12-07');
  assert.ok(dec, 'Monday 7 Dec suggested');
  assert.equal(dec.start, '2026-12-05'); assert.equal(dec.end, '2026-12-08'); assert.equal(dec.length, 4); assert.equal(dec.cost, 1);
  for (let i = 1; i < best.length; i++) assert.ok(best[i - 1].ratio >= best[i].ratio, 'sorted by ratio');
  assert.ok(best.every((b) => b.holidays.length > 0));
  // Corpus Christi Thu 4 Jun 2026 -> take Fri 5 Jun
  assert.ok(best.some((b) => b.leaveDays.join() === '2026-06-05' && b.length === 4));
});

await test('best bridges respect booked leave, today and the municipal holiday', () => {
  const booked = C.bestBridges(2026, S(), { '2026-12-07': { s: 'booked' } }, { today: '2026-01-01' });
  assert.ok(!booked.some((b) => b.leaveDays.includes('2026-12-07')), 'already off: not a suggestion');
  const late = C.bestBridges(2026, S(), {}, { today: '2026-12-09' });
  assert.ok(late.every((b) => b.leaveDays.every((d) => d >= '2026-12-09')));
  // Lisbon: Sat 13 Jun 2026 is the municipal holiday, no extra bridge; Porto: Wed 24 Jun 2026
  const porto = C.bestBridges(2026, S({ municipality: 'Porto' }), {}, { today: '2026-01-01', limit: 50 });
  assert.ok(porto.some((b) => b.holidays.some((h) => h.date === '2026-06-24')));
});

await test('longest break for N days', () => {
  // 2026: Christmas Fri 25 Dec, New Year Fri 1 Jan 2027. Leave 28–31 Dec (4 days) -> Fri 25 Dec … Sun 3 Jan = 10 days
  const r4 = C.longestBreaks(2026, 4, S(), {}, { today: '2026-12-09' });
  assert.equal(r4[0].length, 10);
  assert.deepEqual(r4[0].leaveDays, ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
  assert.equal(r4[0].start, '2026-12-25'); // Christmas Friday
  assert.equal(r4[0].end, '2027-01-03');
  // 1 day in December: Mon 7 Dec (4 days) or Thu 24 Dec (Thu–Sun 4 days)
  const r1 = C.longestBreaks(2026, 1, S(), {}, { today: '2026-12-09' });
  assert.equal(r1[0].length, 4);
  // N bigger than any gap: uses partial extension and never more than N days
  const r12 = C.longestBreaks(2027, 12, S(), {}, { today: '2027-01-01' });
  assert.ok(r12[0].cost <= 12 && r12[0].length >= 20, JSON.stringify(r12[0]));
  for (const r of r12) assert.ok(r.leaveDays.every((d) => d.startsWith('2027')));
});

await test('longest break with 2 days uses an extension after the bridge', () => {
  // 2027: Thu 27 May Corpus Christi. 2 days: Fri 28 May + Mon 31 May -> Thu 27 – Mon 31 = 5 days
  const r = C.longestBreaks(2027, 2, S(), {}, { today: '2027-05-01' });
  assert.ok(r[0].length >= 5);
  assert.ok(r[0].cost <= 2);
});

/* ---------- Data, backup, ics, formatting ---------- */
await test('normData cleans bad input', () => {
  const d = C.normData({ settings: { municipality: 'Atlantis', allowance: -3, region: 'mars', customMunicipal: { m: 13, d: 1 } }, leave: { 'bad': { s: 'x' }, '2026-02-30': {}, '2026-02-03': { s: 'weird', h: 'noon' } }, years: { abc: {}, 2026: { allowance: '25', carry: '2' } } });
  assert.equal(d.settings.municipality, ''); assert.equal(d.settings.allowance, 22); assert.equal(d.settings.region, 'continente'); assert.equal(d.settings.customMunicipal, null);
  assert.deepEqual(d.leave, { '2026-02-03': { s: 'booked' } });
  assert.deepEqual(d.years, { 2026: { allowance: 25, carry: 2 } });
});

await test('backup round trip and rejection', () => {
  const d = data({ settings: { municipality: 'Porto' }, leave: { '2026-12-07': { s: 'planned' } } });
  assert.deepEqual(C.parseBackup(C.backupJSON(d)), d);
  assert.throws(() => C.parseBackup('{"app":"other","data":{}}'), /não é uma cópia de segurança do Feriados e Pontes/);
  assert.throws(() => C.parseBackup('nope'), /JSON válido/);
});

await test('.ics: leave blocks + holidays, stable UIDs, folded lines', () => {
  const d = data({ leave: { '2026-12-07': { s: 'booked' }, '2026-12-09': { s: 'booked' } } });
  const ics = C.buildICS(d, { years: [2026], now: new Date('2026-12-09T10:00:00Z') });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('UID:leave-booked-2026-12-07-2026-12-09@holidays-pt.afonsobranco.github.io'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261207') && ics.includes('DTEND;VALUE=DATE:20261210'));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1 + 13);
  assert.ok(!ics.includes('Carnaval'), 'carnival only when it is a day off');
  assert.ok(ics.includes('SUMMARY:Férias\r\n'), 'leave titled "Férias"');
  assert.ok(ics.includes('SUMMARY:Imaculada Conceição'), 'official pt-PT holiday names');
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
});

await test('pt-PT names: holidays, municipal, leave titles', () => {
  const h = C.holidaysFor(2026, { ...C.DEFAULT_SETTINGS, municipality: 'Lisboa' });
  const names = h.map((x) => x.name);
  for (const n of ['Ano Novo', 'Sexta-Feira Santa', 'Domingo de Páscoa', 'Dia da Liberdade', 'Dia do Trabalhador', 'Corpo de Deus', 'Dia de Portugal, de Camões e das Comunidades Portuguesas', 'Assunção de Nossa Senhora', 'Implantação da República', 'Dia de Todos os Santos', 'Restauração da Independência', 'Imaculada Conceição', 'Natal', 'Carnaval', 'Feriado municipal – Lisboa']) assert.ok(names.includes(n), n);
  assert.equal(h.find((x) => x.kind === 'municipal').pt, 'Santo António');
  assert.equal(C.leaveTitle({ status: 'booked' }), 'Férias');
  assert.equal(C.leaveTitle({ status: 'booked', half: 'am' }), 'Férias (meio dia)');
  assert.equal(C.leaveTitle({ status: 'planned' }), 'Férias (planeadas)');
  assert.equal(C.MONTHS[11], 'dezembro');
});

await test('formatting', () => {
  assert.equal(C.fmtDay('2026-12-07'), 'seg., 7 de dez.');
  assert.equal(C.fmtRange('2026-12-05', '2026-12-08'), 'sáb., 5 – ter., 8 de dez.');
  assert.equal(C.fmtRange('2026-12-26', '2027-01-03'), 'sáb., 26 de dez. – dom., 3 de jan. de 2027');
  assert.equal(C.fmtLeaveDays(['2026-12-07']), 'seg., 7 de dez.');
  assert.equal(C.fmtLeaveDays(['2026-12-28', '2026-12-29', '2026-12-30']), 'seg., 28 – qua., 30 de dez.');
  assert.equal(C.fmtNum(2.5), '2,5');
  assert.equal(C.leaveDays(1), '1 dia de férias');
  assert.equal(C.leaveDays(2.5), '2,5 dias de férias');
  assert.equal(C.ruleLabel('7/2/0/1'), 'segunda-feira a seguir ao segundo domingo de julho');
  assert.equal(C.ruleLabel('10/1/6/2'), 'segunda-feira a seguir ao primeiro sábado de outubro');
  assert.equal(C.ruleLabel('9/2/5/0'), 'segunda sexta-feira de setembro');
  assert.equal(C.ruleLabel('e:39'), 'Quinta-feira da Ascensão (39 dias depois da Páscoa)');
  assert.equal(C.ruleLabel('06-13'), '13/06, todos os anos');
  assert.equal(C.todayISO(new Date('2026-12-31T23:30:00Z')), '2026-12-31');
  assert.equal(C.todayISO(new Date('2026-07-31T23:30:00Z')), '2026-08-01', 'Lisbon summer time');
});

console.log(`core: ${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
