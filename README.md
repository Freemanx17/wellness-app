# Wellness — Medication & Care Companion

**Wellness** (`com.bensalem.wellness`) is an offline-first, multilingual (**Arabic RTL**, **French LTR**, **English LTR**) personal medication and health-care companion app. Core features work completely offline with local storage mirrored in IndexedDB, and can be packaged into an Android APK using Capacitor 8.

## Core Features

- **Medication Schedule & Dose Logging**: Daily checklist with swipe actions, morning/noon/night slots, multi-slot scheduling (daily, specific weekdays, monthly, or custom intervals), sensitive-dose confirmations, actual taken-time logs, and skip reasons.
- **Inventory & Expiry Tracking**: Stock counters, low-stock thresholds, expiration alerts, quick refills, and filtering by active or alert items.
- **Calendar, Streaks & Weekly Overview**: Color-coded monthly adherence calendar, streak counter, weekly accordion view, and doctor-ready summaries.
- **Medical Visits, Notes & Optional Modules**: Appointments with local reminders, dated symptom/observation notes, optional hydration tracker, and optional health metrics (blood pressure, glucose, weight, heart rate) disabled by default.
- **Privacy & Backups**: Optional simple privacy lock (PBKDF2 PIN with escalating lockout delays), medical emergency card, plain/copyable backup codes, and optional password-encrypted JSON backups (PBKDF2 + AES-GCM).
- **Local Notifications**: On-device scheduled reminders via `@capacitor/local-notifications` with notification inbox history.

## Project Structure

- `index.html` — Application shell, views, settings accordion, and modals.
- `src/main.js` — Application bootstrap, IndexedDB mirror initialization, and schema migrations.
- `src/lib/` — Domain logic (i18n, schedules, dose actions, backups, migrations, reports, notifications, modules).
- `src/views/` — UI view and modal modules (`daily`, `meds`, `calendar`, `care`, `settings`, `modals`, `shared`).
- `src/styles/input.css` & `dist/styles.css` — Tailwind CSS v4 styles.
- `server.js` — Lightweight Express static server (port `3000`).
- `tests/` — Automated Node test suite (`node:test`).
- `.github/workflows/build.yml` — Android Release APK build workflow via Capacitor 8.

## Prerequisites

- Node.js 22+ and `npm`

## Setup, Build, Run, and Test

```bash
# Install dependencies from package-lock.json
npm ci

# Build minified Tailwind CSS and validate entrypoints
npm run build

# Start local development server (builds CSS then serves on port 3000)
npm run dev

# Or start server directly (if CSS is already built)
npm start

# Run syntax lint checks across server, lib, and views
npm run lint

# Run the automated test suite
npm test
```

## Android Build (Capacitor)

Android native project generation and signed release builds are automated in `.github/workflows/build.yml`, using `npm ci`, `npm run lint`, `npm test`, `npm run build`, Capacitor 8 (`@capacitor/android` & `@capacitor/cli`), and Gradle `assembleRelease`.

## Medical Disclaimer

Wellness is a **personal reminder and organization tool only**. It does not provide medical diagnosis, dosage recommendations, or treatment decisions, and it does not replace a doctor or pharmacist. Always consult qualified healthcare professionals and verify medication packaging before making any health or medication decisions.
