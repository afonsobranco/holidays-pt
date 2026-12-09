# Feriados e Pontes

The app is in European Portuguese only (pt-PT: interface, dates, `.ics` export and Google Calendar events), with no language toggle. This README stays in English.

Portugal's public holidays, including your municipality's, plus the best ways to turn a few leave days into long weekends. It also tracks your leave.

**Live:** https://afonsobranco.github.io/holidays-pt/ · part of [All tools](https://afonsobranco.github.io/)

## What it does

- **Holidays:**
  - The 13 national holidays from Código do Trabalho art. 234; Lei 8/2016 restored four of them. Easter, Good Friday and Corpus Christi are computed.
  - Carnival is optional and off by default: Shrove Tuesday is a common tolerance, not a holiday.
  - The municipal holiday is optional and on by default (art. 235). There are 305 of the 308 municipalities with dates. A custom date is always allowed, and is needed for Carrazeda de Ansiães, Lajes das Flores and Serpa, which the source doesn't list.
  - Regional holidays for the Azores and Madeira.
  - Sources are in the ⓘ sheet.
- **Pontes (bridges):** ranks the leave days that join a holiday to a weekend, best ratio first. It counts what's already booked and skips past days. **"Longest break for N days"** finds the longest run of days off for a given number of leave days.
- **Calendar:** year and month views, with weeks starting on Monday. Tap a day, or tap two days for a range. Then **Book**, **Plan** (tentative), **½ AM** / **½ PM** or **Remove**. Every change can be undone.
- **Leave tracker:**
  - The allowance is 22 working days by default, editable per year, with carry-over.
  - Days count as booked, planned or taken (booked days that have passed).
  - Half days.
  - Only working days cost leave.
- **Google Calendar:**
  - One-way sync into a calendar the app creates, **"Férias & Pontes"**, using the `calendar.app.created` scope. The app can't see your other calendars.
  - Events have stable IDs, so syncing again never makes duplicates. Events you add to that calendar yourself are left alone.
  - One run at a time, across tabs too. Requests are spaced out, and Google's "slow down" answers are retried with backoff; if Google keeps refusing, the app says "Will retry" and tries again later. The calendar's ID is saved before any event is written, and other calendars the app knows it created are emptied and removed.
  - Holidays are optional.
  - `.ics` export works without Google.
- **Drive sync:** through [Tuna Sync](https://github.com/afonsobranco/afonsobranco.github.io/tree/main/sync), the hub's shared module. Your data goes into your own Drive's hidden app folder.
- **PWA:** installable, works offline, light and dark themes, built for 375px first. Includes JSON backup and import.

Data stays in the browser (`localStorage`, keys prefixed `holidays-pt-`) unless you connect Drive or Calendar. The app has no accounts and no tracking.

## Files

| file | what |
|---|---|
| `index.html` | markup and CSS. Accent `#e07a5f` (terracotta) |
| `app.js` | UI, storage, undo, Calendar and Drive wiring |
| `core.js` | pure logic: dates, Easter, holidays, leave maths, pontes, `.ics`, backup |
| `municipal.js` | municipal holiday rules, with source and date in the header |
| `gcal.js` | Google Calendar client and the stateless diff (desired vs existing events) |
| `sw.js` | service worker: network-first with a 3.5 s timeout, precaches the shell and the sync module |

## Develop

```
npm test                       # core (Easter 2026–2030, pontes, leave edge cases…) + gcal (mocked fetch)
node ../afonsobranco.github.io/scripts/serve.mjs <folder containing holidays-pt/ and sync/>
```

The app loads `/sync/v1/tuna-sync.js` from the same origin. Locally, serve a folder that has both `holidays-pt/` and a copy or link of the hub's `sync/`. Google sign-in works on `http://localhost:8116/holidays-pt/` once that origin and redirect URI are in the OAuth client.
