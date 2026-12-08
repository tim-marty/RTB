# Reading Time Budget

A lightweight browser extension (Chrome / Edge / Brave) that:
1. **Shows estimated read time on links before you click** (hover over any link for ~220ms).
2. **Tracks how much reading time you've spent this week** against a configurable weekly budget.

## Tech Stack
- **Manifest V3** (`manifest.json`)
- **Vanilla JavaScript (ES2022)** — zero build tools, zero npm dependencies
- **HTML5 + CSS3** — clean popup UI and Shadow DOM hover pill
- **Chrome Extension APIs**: `chrome.storage.local`, `chrome.runtime` messaging, Service Worker `fetch`

## File Structure
- `manifest.json` — Extension permissions, background worker, content script, and popup config.
- `background.js` — Service worker that fetches hovered URLs (bypassing page CORS), estimates word count at 200 WPM, caches results, and stores weekly reading seconds safely.
- `content.js` — Runs on web pages to show the floating read-time pill on link hover (in an isolated Shadow DOM) and track active reading seconds (pauses after 45s of inactivity or when tab is hidden).
- `popup.html` / `popup.css` / `popup.js` — Toolbar popup showing weekly budget progress, top sites read this week, budget settings, and link-preview toggle.
- `icons/` — `16x16`, `48x48`, and `128x128` extension icons.

## How to Load Locally
1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `reading-time-budget` folder (`e:\Projects\reading-time-budget`).
4. Hover over any article link to see its read time, and click the extension icon in your toolbar to view your weekly reading budget.
