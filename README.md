# Cadence — Simple Habit Tracker

A calm, fast daily habit tracker with one-tap check-ins, real streaks, an 8-week consistency dot grid, and Member AI access so ChatGPT or Claude can log and review your habits directly.

## Customer Journeys

1. **Zero-signup interactive try:** Open Cadence immediately, toggle today's check-ins and the 7-day strip on clearly labeled `Sample habits`, watch streaks and the 56-day consistency grid respond in real time.
2. **Personal habit ledger:** Sign in via email-code flow, add habits with weekly targets and cues, tap daily check-ins (duplicate check-ins for the same habit + day enforced server-side), edit/archive/restore/delete with confirmation, and reload to confirm persistence.
3. **Member AI access (MCP):** Signed-in members click **Connect AI** (`/_wrapflow/connect-ai`) to link their private Cadence habits into ChatGPT, Claude, Grok Build (Cursor), or Codex.

## Visual Identity (Hallmark)

- **Genre:** Nordic dot-grid daily ledger.
- **Palette:** Alabaster paper (`#f7f8f9`) / deep slate dark mode (`#111418`) following `prefers-color-scheme` with manual toggle, emerald check-in accent (`#0f764b` light / `#34d399` dark), neutral 1px hairlines, small category dot chips (no colored card borders).
- **Typography:** Native system sans + tabular numerals for streak counts, dates, and weekly completion totals. Zero external font requests.
- **Accessible & responsive:** Zero overflow at `390px` and `1280px` light/dark, ≥ 4.5:1 contrast including placeholders and dark-mode destructive actions, global `[hidden] { display: none !important; }`, pinned dialog headers/footers, and official `Built with Wrapflow` badge.

## Architecture

- `flow.wf` — `habits` and `checkins` tables (`access: {rows: [creator]}`), `create-habit`, `update-habit`, `delete-habit`, `log-checkin` (server-enforced uniqueness per habit/day), `undo-checkin`, `my-habits`, `my-checkins`, and saved scenario `habit-checkin-and-member-isolation`.
- `ui/` — `index.html`, `style.css`, `app.js` using shared singleton `{ app, subscribe }` from `/_wrapflow/client.mjs`.
