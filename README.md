# ToolShelf Neighborhood Lending Hub

Neighborhood tool libraries lose track of reservations, waitlists and damage disputes in group chats. ToolShelf is a zero-dependency Node and JSON lending desk with conflict-free reservations, automatic FIFO waitlist holds, and browser-resized condition photos on every handoff so each tool has a defensible history.

**Stack:** Web Dev - Full Stack  
**Edition:** Public  
**Maintainer:** Alpha Insiders

## Features
- Reservation conflict checks with a FIFO waitlist and automatic next-borrower hold promotion
- Condition photo capture at checkout and return, resized client-side into compact data URLs
- Borrower hold confirmation, hold expiry, overdue tracking and condition-change history
- Node stdlib API, vanilla JS desk UI, atomic JSON persistence and node:test suites

## Quick start
```bash
Run npm start, open http://localhost:4173 and use the lending desk. Run npm test for store and HTTP integration coverage. Set DATA_FILE or PORT to override data/state.json and port 4173.
```

## Project layout
- `.gitignore`
- `CHANGELOG.md`
- `LICENSE`
- `README.md`
- `VERSION`
- `data/seed.json`
- `docs/DEVLOG.md`
- `package.json`
- `public/app.js`
- `public/index.html`
- `src/server.js`
- `src/store.js`
- `test/api.test.js`
- `test/store.test.js`

## Versioning
This repository follows a versioned commit timeline: each commit in the history records a concrete milestone, starting from 0.1.0 up to v1.0.0. See `CHANGELOG.md` for the full release timeline.

## License
MIT © 2026 Alpha Insiders
