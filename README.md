<div align="center">

<img src="preview.svg" alt="DoseMate preview: patient mode with very large type beside caregiver schedule cards" width="760">

# DoseMate

**A private, offline family medication schedule — caregiver mode plus a very-large-type patient mode. Reminder only, not medical advice.**

![PWA](https://img.shields.io/badge/PWA-installable-0b1020?style=flat-square)
![Offline](https://img.shields.io/badge/offline-after_first_load-067647?style=flat-square)
![EN / فارسی](https://img.shields.io/badge/EN_%2F_%D9%81%D8%A7%D8%B1%D8%B3%DB%8C-bilingual-b45309?style=flat-square)
![MIT](https://img.shields.io/badge/license-MIT-475467?style=flat-square)

[Live app](https://cwrk43.github.io/dosemate/) · [All tools & guides](https://cwrk43.github.io/) · [فارسی](README.fa.md)

</div>

DoseMate is an installable Progressive Web App (PWA) built with vanilla HTML, CSS and
JavaScript. No account, no server, no tracking, no external requests: everything is
stored in your browser on your device and works fully offline after the first load.

> **Safety disclaimer — please read.** DoseMate is a reminder and record-keeping tool
> only. It is **not medical advice**. It does not check drug interactions, doses, or
> whether a medication is suitable for anyone. Always follow your prescriber's
> instructions, and ask a doctor or pharmacist if anything is unclear. In an emergency,
> contact local emergency services.

## Features

- **Caregiver mode** — add medications for multiple family members: person name,
  medication name, free-text dose (e.g. “1 tablet”), clock times per day, stock count,
  low-stock threshold and notes. Edit or delete any entry.
- **Today view** — doses sorted by time with big **Taken** / **Skip** buttons, the time
  each dose was recorded, and **Undo**. Overdue, not-yet-recorded doses are highlighted.
- **Adherence summary** — percentage of due doses marked taken over the last 7 and
  30 days (skipped and not-recorded counts shown too). Doses from before a medication
  was added never count as missed. This reflects what was recorded in the app, not
  proof a dose was swallowed. Note: adherence and the report are computed from the
  *current* schedule, so editing a medication's times reinterprets past days, and
  deleting a medication removes it (and its log) from both.
- **Patient mode** — very large type, high contrast (black background, white/yellow
  text), showing only the next dose and one giant **“I took it”** button, with an easy
  exit back to caregiver mode. Designed for older eyes and shaky taps. An overdue dose
  is always shown before a later one, and the button appears only once a dose is due —
  a future dose cannot be marked taken early from patient mode.
- **Stock counting** — stock decrements by 1 when a dose is marked taken (Undo restores
  exactly what was decremented, even if stock had hit 0), low-stock warnings, an
  estimate of days of stock left at the current schedule, and a refill (+N) action.
- **Doctor report** — a printable summary (medications, schedule, adherence, skipped /
  not-recorded doses) via print styles; use “Print / save as PDF” and take it to the
  appointment.
- **Backup** — export/import your data as JSON, so you can move phones or keep a copy.
- **Reminders** — optional browser notifications while the app is open, behind an
  explicit permission button; a dose notifies at its due minute (or up to 30 minutes
  late if the tab was asleep). Honest note: background PWA notifications vary a lot by
  platform and browser and are **not guaranteed** — don't rely on them as your only
  reminder.
- **Demo data & clear-all** — a clearly labeled demo-data button to explore safely, and
  a clear-all that wipes everything from the device.
- **Bilingual English/Persian** — a clear **EN / فارسی** language switch in both
  caregiver and patient mode. Persian is fully right-to-left with Persian digits,
  times and (Jalali) dates; English is left-to-right. A Persian browser language
  selects Persian on first run. The language choice is stored under its own key,
  separate from health data, so switching language never touches people,
  medications or the log. Names and notes in RTL scripts also render in the right
  direction (`dir="auto"`) in either language.
- **Installable & offline** — web app manifest (192/512px and maskable PNG icons plus
  SVG, Apple touch icon), install-prompt handling with an in-app hint, and a versioned
  stale-while-revalidate service worker for the app shell, so updates are picked up
  without losing offline use. All paths are relative, so it works from a subpath such
  as GitHub Pages' `/dosemate/`.
- **Accessible** — semantic HTML, labels on every control, visible focus, aria-live
  announcements, ≥48px touch targets, and respect for `prefers-reduced-motion`.

## Privacy

- All data lives in `localStorage` on your device. Nothing is sent anywhere.
- Zero external requests: no CDNs, no web fonts, no analytics. A strict
  Content-Security-Policy (`default-src 'self'`) backs this up.
- Honest limit: `localStorage` is **not encrypted**. Anyone with access to your
  unlocked device or browser profile can read the schedule. Deleting a medication
  also deletes its log; clear-all wipes everything. Treat exported JSON backups as
  health data and store them somewhere private.
- Export a JSON backup before changing phones or clearing browser data — clearing site
  data deletes your schedule.

## Install

Open the app in a modern browser, then either tap **Install app** when DoseMate offers
it, or use the browser menu → **“Add to Home screen”** / **“Install app”**. It then runs
full-screen (standalone) and offline, like a native app, on phone and desktop.

## Run locally

No build step and no dependencies. Any static file server works:

```sh
git clone <this-repo>
cd dosemate
python3 -m http.server 8000
# open http://localhost:8000
```

(A server is needed for the service worker and manifest; opening `index.html` as a
`file://` URL still shows the UI but won't install or work offline.)

### Tests

Pure schedule/adherence/stock logic and English/Persian translation coverage
are covered by Node's built-in test runner:

```sh
node --check app.js && node --check sw.js
node --test tests/*.test.js
```

## How it works

| File | Purpose |
| --- | --- |
| `index.html` | Caregiver + patient views, forms, report section |
| `styles.css` | Mobile-first styles, patient mode, print stylesheet |
| `app.js` | Pure logic (schedule, adherence, stock), EN/FA strings + UI, storage, notifications |
| `manifest.webmanifest` | Install metadata (`standalone`, `start_url`/`scope` = `.`) |
| `sw.js` | Versioned stale-while-revalidate offline shell |
| `tests/` | Node tests for the pure logic |

Data model: medications plus a log keyed by `date|medicationId|time` with
`taken`/`skipped` status and a timestamp — small, inspectable, and exactly what the
JSON backup contains. Imported backups are validated and normalized (types coerced,
invalid entries dropped, ids made unique) before they replace your data.

## Roadmap

- [ ] Per-person filter in caregiver mode
- [ ] Snooze / “remind me in 15 minutes” while the app is open
- [ ] Weekly pill-organizer view
- [x] More UI languages (Persian added; English/Persian bilingual)
- [ ] Optional encrypted backup file

Deliberately **not** planned: interaction checking, dose recommendations, or any other
medical advice — that belongs to prescribers and pharmacists, not a reminder app.

## License

[MIT](LICENSE) © CWRK43
