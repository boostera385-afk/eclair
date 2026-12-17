<div align="center">

# ⚡ Eclair's

### Lead scraping & export for Yelp, Google Maps and Google Search — right inside Chrome.

**by [Pastry Marketing](https://github.com/boostera385-afk)**

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Version](https://img.shields.io/badge/version-1.4.2-2ea043)](manifest.json)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white)](#requirements)
[![Chrome](https://img.shields.io/badge/Chrome-Side%20Panel-4285F4?logo=googlechrome&logoColor=white)](#requirements)
[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](proxy-bridge/)
[![License](https://img.shields.io/badge/license-Proprietary-critical)](#license--activation)
[![Tests](https://img.shields.io/badge/tests-node%20--test-2ea043?logo=nodedotjs&logoColor=white)](tests/)

New PC? **Follow the step-by-step [SETUP.md](SETUP.md).**

</div>

---

## 📖 Table of contents

- [What is Eclair?](#what-is-eclair)
- [Features](#features)
- [Screens & UI](#screens--ui)
- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [How each source works](#how-each-source-works)
- [Exports](#exports)
- [Proxies & the Eclair Proxy Bridge](#proxies--the-eclair-proxy-bridge)
- [Captchas, blocks & Yelp sessions](#captchas-blocks--yelp-sessions)
- [License & activation](#license--activation)
- [Project structure](#project-structure)
- [Development & tests](#development--tests)
- [Troubleshooting](#troubleshooting)
- [Updating & uninstalling](#updating--uninstalling)
- [Tech stack](#tech-stack)
- [FAQ](#faq)
- [Credits & license](#credits--license)

---

## What is Eclair?

**Eclair** is a Chrome extension (Manifest V3) that automates lead collection from
three sources — **Yelp**, **Google Maps** and **Google Search (websites)** — into one
local database you can browse, search, filter and export.

It opens a **side panel** next to the page, works through a list of
**Category + Area** pairs, deduplicates results, avoids blocks with human-like
delays, and exports clean **CSV** files (plus a JSON snapshot) from a live
dashboard.

Eclair needs a valid **license key** before searches, saved data or exports are
available. Keys are verified **locally**, so no internet connection is required
for activation.

> ⚠️ Eclair is proprietary software distributed for use by Pastry Marketing
> customers. See [Credits & license](#credits--license).

---

## Features

| | Feature | Details |
|---|---|---|
| 🔎 | **Three lead sources** | Yelp, Google Maps, and organic Google Search website results in one run |
| 🧩 | **Sequential keyword queues** | Choose 1–500 rows, use **+ Add Pair**, or bulk-paste `keyword \| city, state`; each source completes one keyword before the next |
| 🎯 | **Website contact queries** | One exact custom query per line, or generated `Handyman in Dallas, Tx "Phone"` searches; read phones/emails directly from Google |
| 📥 | **One-click combined export** | Tick Yelp, Google Maps and Websites and export them into one CSV with the same columns, plus per-source CSVs |
| 🖥️ | **Live dashboard** | Real-time streaming, search, filter, copy table and export |
| 🗂️ | **Auto-deduplication** | Duplicate destination URLs and already-saved businesses are skipped |
| 🐢 | **Human-like pacing** | Randomized delays and cooldowns to reduce blocks |
| 🛡️ | **Anti-block engine** | Captcha and "blocked" detection with automatic pause/resume (`anti_block.js`) |
| 🎫 | **Captcha handling** | Desktop notification + toolbar `!` badge + side-panel banner; resumes the same page when solved |
| 🌐 | **Proxy support** | SOCKS5 & HTTP proxies with auth, routed through the local Eclair Proxy Bridge |
| 🔄 | **Yelp sessions** | New Session, safe Reset Yelp Session, live access diagnostics, and 45-minute rest timers for blocked proxies |
| 🌗 | **Light / dark theme** | Theme toggle in the side panel |
| 🔐 | **Offline licensing** | 15-digit license key verified locally against a bundled fingerprint catalog |
| 🧪 | **Test suite** | Node's built-in test runner covers background, license and web-search logic |

---

## Screens & UI

### Side panel — `popup.html`
Opens when you click the toolbar icon.

- **License screen** — 15-digit key entry + **Activate**.
- **Search card** — Category/Area pairs, **+ Add Pair** quick-fill pills
  (e.g. *Garage Doors*, *Plumbing*, *Roofing*, *Electricians*).
- **Sources** — toggle **Yelp**, **Google Maps**, **Websites**.
- **Yelp Session card** — proxy management, **New Session**, bridge status,
  **Proxies & captcha log**.
- **Website query + options** — custom Google query, **Yelp Tabs**, max pages,
  website pages, delay.
- **Live stats** — Saved / Page / Current counters, status badge
  (`IDLE` / `RUNNING` …).
- **Controls** — **Start** / **STOP**.

### Dashboard — `dashboard.html`
A full-page view for reviewing and exporting results, with its own search card,
status badge, live table, search/filter, **copy table** and **export** actions.

---

## Requirements

- **Windows 10 / 11**
- **Google Chrome** (Side Panel API — recent versions)
- **Python 3.12+** — only for the optional **Proxy Bridge** (SOCKS5 / authenticated proxies). The bridge uses the standard library only.
- An **Eclair license key**
- **Yelp proxies** from your provider (only if you want proxy rotation)

---

## Installation

The fast path (full walkthrough in **[SETUP.md](SETUP.md)**):

1. **Copy the Eclair folder** to a fixed path, e.g. `C:\Eclair`. Do not move or
   rename it later — Chrome remembers the extension by folder and moving it
   loses saved leads.
2. **(Recommended)** Create a separate Chrome profile named **Eclair**. Do not
   install VPN/proxy extensions there — Chrome allows only one extension to
   control the proxy.
3. **Load the extension:** `chrome://extensions` → enable **Developer mode** →
   **Load unpacked** → select `C:\Eclair` → pin **Eclair's by Pastry Marketing**.
4. **Install the proxy bridge (optional):** run
   `C:\Eclair\proxy-bridge\setup_bridge.bat`. It installs to
   `%LOCALAPPDATA%\EclairProxyBridge`, starts with Windows, and installs Python
   if missing (type **Y**).
5. **Add proxies:** side panel → **Yelp Session → Proxies & captcha log** →
   paste one per line → **Save & test**.
6. **Run:** enter **Category** + **Area** → **Start**.

---

## Quick start

```
1. Click the Eclair icon            →  side panel opens
2. Enter your 15-digit key          →  Activate
3. Category: Plumbing               →  Area: Austin, TX   (+ Add Pair for more)
4. Tick sources: Yelp / Maps / Websites
5. Website Google Queries: empty = search each pair, or paste one query per line
6. Yelp Tabs: 1 tab (safest)        →  Start
7. Solve any captcha; Eclair resumes automatically
8. Open the dashboard               →  review, filter, export CSV/JSON
```

---

## How each source works

### 🟥 Yelp
- Uses the repeatable **Category + Area** rows.
- One Yelp tab is used by default: the search and business details reuse the
  same tab. The 2–3 worker options use separate detail tabs and may be blocked
  more often.
- Human-like pacing: **4–9 s** between listings, **8–15 s** between pages, and a
  **1–2 minute** cooldown every **25–40 listings**.
- Continues through all available pages unless you set a page limit.
- Uses ready business/search DOM without waiting for slow background resources
  to finish loading. The intended keyword, location/page or business URL is
  checked before using an early document. This does not increase concurrency
  or reduce the existing pacing/cooldowns; no block-free guarantee is made.
- A duplicate discovered after visiting a listing still receives the safety
  delay. Already-saved listings identified before navigation are skipped
  without an unnecessary request.
- Saves: **Company Name, Link, Service, Mobile Number, Get Directions, Website**.

### 🗺️ Google Maps
- Uses the same **Category + Area** rows.
- Scrolls until the results end or stop changing, unless a page limit is set.
  **All** no longer has an implicit 60-scroll cap.
- Saves: **Business Name, Mobile Number, Service, Area, Link, Site**.

### 🌐 Websites (Google Search)
- Optional **Website Google Queries** field, **one query per line**.
  - **Empty** → one search per complete Category + Area pair, e.g.
    `Handyman in Dallas, Tx "Phone"`.
  - **Filled** → custom queries take priority. Quotes, commas, spacing and
    operators such as `site:` are preserved; email queries are not rewritten.
- Reads complete phone numbers and emails from each result's **title/snippet**,
  without opening destination websites by default. Valid US/Canada-format
  numbers are stored as `(XXX) XXX-XXXX`; partial numbers are not guessed.
- **Also visit business websites** is an explicit, off-by-default option for
  missing phones only. It checks the result page, then its homepage, for
  click-to-call links, schema.org phone or page text. Directory sites such as
  Yelp, Facebook or Angi are not opened. Email extraction stays snippet-only.
- Contacts are scoped to a single result card. A later query finding emails or
  additional phones at a saved URL enriches that row instead of duplicating it.
- Reads **3 Google result pages** by default (options: 1, 3, 5, 10, 20).
- Temporary browser error pages (including “Frame with ID 0 is showing error
  page”), VPN/network-change errors and disconnected tabs/scripts get at most
  **two retries on the same query/page**, after **5s and 10s**. Saved results
  are kept, and a closed Website tab is recreated without touching Yelp/Maps.
  CAPTCHA handling stays manual; permission errors are not retried as network
  failures. Exhausted retries mark only the affected keyword as failed.
- **Skips** sponsored/ad results. Duplicate destination URLs are skipped.
- Saves the site/title/URL, first phone and its source, all phones, emails, query
  provenance, service/area when known, and Google page.
- Descriptions and breadcrumbs are **not** saved. Missing values show as `N/A`.

### Keyword queue controls

Both views have **Number of keywords** and **Bulk paste keywords**. Bulk input
accepts one keyword per line using the first row's area, or explicit pairs:

```text
Handyman | Dallas, TX
Plumber | Austin, TX
Roofing | Miami, FL
```

Each source independently finishes all available results (or its configured
limit) for keyword 1 before keyword 2. Yelp, Maps and Websites still run
side-by-side; they do not wait for each other. Progress shows keyword index,
completed/failed task counts and current page/results. Queues are saved when
started and restored when reopening the panel/dashboard. Input edits are not
overwritten by unrelated live broadcasts.

> 💡 Google Maps and Websites may report **0 new** if the businesses were already
> saved. Use a new Category / Area to find fresh leads.

---

## Exports

### Export selected (one sheet, all sources)

Both the **side panel** and the **dashboard** have Yelp, Google Maps and Websites
checkboxes and an **Export selected** button. One click writes every selected
source into **one CSV** where every row has the same columns:

| A | B | C | D | E | F | G | H | I | J |
|---|---|---|---|---|---|---|---|---|---|
| Source | Business Name | Phone Number | Service | Area/Address | Listing Link | Website | Query | Email | All Phones |

- The original first eight columns retain their positions; contact columns are appended.
- Every phone number is written as `(XXX) XXX-XXXX`, whatever source it came from.
- Rows are grouped Yelp, then Google Maps, then Websites.
- UTF-8 BOM, CRLF line endings and fully quoted cells, so Excel and Google
  Sheets keep names with commas or quotes in one column.
- File name: `Eclair_AllSources_<date>.csv` (or e.g. `Eclair_Yelp_Websites_<date>.csv`).

### Per-source exports

Each source can still be exported on its own (with a UTF-8 BOM so Excel opens
it correctly). File names follow `Eclair_<Tag>_<date>.csv`.

| Source | File tag | CSV columns |
|---|---|---|
| **Yelp** | `Businesses` | Company Name, Link, Service, Mobile Number, Get Directions, Website |
| **Google Maps** | `GoogleMaps` | Business Name, Mobile Number, Service, Area, Link, Site |
| **Websites** | `Websites` | Site Name, Meta Title, Phone Number, URL, Query, Google Page, Email, All Phones, All Queries |

The dashboard also supports **copy table** and exports only the **active view**
(so filters are respected).

---

## Proxies & the Eclair Proxy Bridge

Chrome cannot reliably log in to proxies on its own (SOCKS5 with a password is
not supported at all). The **Eclair Proxy Bridge** solves this: it runs locally on
your PC and turns every proxy — SOCKS5 or HTTP, with or without a password — into
a plain **local HTTP proxy** that Eclair uses for **Yelp and its verification service**.

```
Eclair (Yelp + verification) → http://127.0.0.1:8081 → proxy #1
Eclair (Yelp + verification) → http://127.0.0.1:8082 → proxy #2
...
```

**Key points**
- **Standard-library Python only** — nothing to install.
- Listens on **`127.0.0.1` only**; other machines on the network cannot use it.
- The admin API **refuses requests from web pages** (only Eclair/local tools).
- **DNS is resolved by the remote proxy**; passwords are never written to the log.
- `yelp.com`, `yelp.ca`, `yelpcdn.com` and their DataDome verification hosts
  (`captcha-delivery.com`, `datadome.co`) share the selected proxy. This avoids
  sending Yelp via one IP and its human verification via another.
  **Google remains direct**, and the proxy is removed when a run ends.
- Chrome's PAC routing is host-based: DataDome requests from other open sites
  also use this proxy while it is active. Use a dedicated Chrome profile for
  Eclair; other hosts are not proxied.

**Bridge commands**

| Command | Purpose |
|---|---|
| `pythonw bridge.py` | Run in the background (used by auto-start) |
| `python bridge.py` | Run in a console (Ctrl+C to stop) |
| `python bridge.py --test` | Check every proxy and print its exit IP |

**Weekly proxy change (no files or code to edit)**

1. Side panel → **Yelp Session → Proxies & captcha log**.
2. Delete the old lines, paste the new ones, click **Save & test**.
3. Click **Mark all healthy**, then **Start**.

**Yelp Session card buttons**

| Button | What it does |
|---|---|
| **New Session** | Switches Yelp to the next healthy proxy and clears Yelp cookies/storage |
| **Reset Yelp Session** | Drains active Yelp workers, recreates its scraper tabs, resets Yelp site data, and retries the current page; saved leads and other sources are preserved |
| **Check Yelp access** | Classifies current Yelp access separately from proxy connectivity; when idle, uses a temporary Yelp tab and restores proxy settings afterward |
| **Download diagnostics** | Saves Eclair activity, challenge evidence/timing and public session/proxy status as JSON; excludes proxy passwords, cookies and license keys |
| **Save & test** | Saves the pasted proxies and tests each one |
| **Test again** | Re-tests saved proxies (exit IP, location, errors) |
| **Mark all healthy** | Clears the 45-minute rest on proxies that were blocked |

Each proxy shows its detected type (SOCKS5/HTTP), exit IP and location — or the
reason it failed (wrong password, unreachable…). Proxies that fail the test are
skipped when a run starts. Blocked proxies rest for **45 minutes**.
Configured bridge failures and proxy-control conflicts stop Yelp rather than
silently using your direct IP. Session-reset failures are shown as errors,
never as successful resets.

---

## Captchas, blocks & Yelp sessions

Every Yelp, Google Maps and Google Search page is checked after it loads.

- **Embedded hard blocks are distinguished from puzzles.** The detector checks
  visible DataDome frame URL markers, including `t=bv` and `/blocked/`, without
  reading or modifying the cross-origin puzzle. A block is not presented as a
  CAPTCHA a human can solve. No automated CAPTCHA solving is included.
  DataDome documents its [cross-origin response iframe model](https://docs.datadome.co/docs/response-page-custom-javascript)
  and [verification hosts](https://docs.datadome.co/docs/javascript-tag).
- **One-tab mode reuses the same Yelp tab** for search results and business
  details. A normal business page with hidden/background CAPTCHA widgets is not
  treated as an unsolved challenge.
- **Closed Yelp tabs are recovered** on the same URL with bounded retries.
  Closing a verification tab is logged as `tab_closed`, not as a skipped
  CAPTCHA or a proxy failure. Stop/start waits for the previous run to finish
  cleanup before creating the next run's tabs.
- **Proxy test passed does not mean Yelp access is allowed.** The bridge tests
  connectivity and reports the exit IP; Yelp can still reject that connection,
  even seconds after a human solves a CAPTCHA. Repeated tests or **Mark all
  healthy** do not remove a Yelp-side block.
- **Solved pages are not reloaded.** Eclair reads the page the human unlocked.
  Yelp pages are checked again after the reading delay, and verification checks
  that turn into hard blocks are recorded as blocks rather than as solved.
- **Captcha (Yelp or Google)** — only that source pauses. Eclair opens the tab,
  shows a desktop notification with the search/page/session/lead count, puts a
  `!` on the toolbar icon and shows a banner in the side panel. Solve it in the
  tab and Eclair **resumes the same page automatically**.
  If nobody solves it within **5 minutes**, Yelp switches to a new session and
  Google sources **stop for the rest of the run**.
- **"You have been blocked" (Yelp)** — with proxies saved, Eclair switches to a
  new session on its own. Without proxies, it asks a human to change network and
  reload. **Three blocked sessions in a row** stop Yelp for the run.
- **New Session** — moves to the next healthy proxy and clears Yelp cookies and
  storage.
- **Reset Yelp Session** is a separate, stronger tab/site-data recovery path,
  not a complete fingerprint change. During an active Yelp task it waits for
  detail workers to drain and retries the same search page, skipping saved
  listings. If Yelp has already finished or halted while another source is
  active, stop the run before resetting.
- **Fingerprint limits:** changing proxies or clearing site data does not
  replace Chrome's TLS, canvas/WebGL, font or hardware characteristics. No
  full-fingerprint rotation or guaranteed unblock is claimed. A dedicated
  Chrome profile separates sessions, but does not guarantee Yelp access.
- **CAPTCHA completion requires real content.** Two consecutive inspections of
  actual Yelp business/search content are required, even after "I solved it."
  A blank page or failed script inspection cannot count as solved.
- **Post-CAPTCHA blocks:** diagnostics record the session, block evidence, start/
  finish timestamps and seconds since verified completion. If no proxy is
  eligible, the log says **rotation-failed**, not **auto-rotated**, and keeps
  the observed block status. Rest timers are preserved; they are not reset
  automatically. Passing a connectivity/IP test still does not prove Yelp access.

---

## License & activation

- Eclair requires a **15-digit license key** before **searches, saved data, or
  exports** are available.
- Keys are checked **locally** against a bundled fingerprint catalog
  (`license_catalog.js`), so **no internet is needed**.
- The readable key list is kept in the sibling **`license-issuer`** folder,
  **outside this extension**.
- **Keys may be used on multiple installations.**
- Adding a **new key requires a rebuilt extension**, because the local catalog
  must include each new key's fingerprint.
- An unpacked extension can be modified by someone who controls its files.

---

## Project structure

```
Eclair/
├── manifest.json              # MV3 manifest (name, permissions, side panel, SW)
├── background.js              # Service worker: orchestration, tabs, proxy, alarms
├── popup.html / .css / .js    # Side panel UI + controller
├── dashboard.html / .css / .js# Full-page results dashboard (stream/filter/export)
├── anti_block.js              # Captcha & block detection + pause/resume
├── content_search.js          # Content script: Yelp search pages
├── content_detail.js          # Content script: Yelp listing detail pages
├── content_maps.js            # Content script: Google Maps
├── content_web_search.js      # Content script: Google Search (websites)
├── export_utils.js            # Combined export: one column layout for all sources
├── queue_utils.js              # Shared queue parsing and worker validation
├── queue_ui.js / queue_ui.css # Shared queue and Yelp session controls
├── license_catalog.js         # Bundled fingerprint catalog
├── license_verify.js          # Local key verification
├── license_ui.js / license.css# Shared license UI
├── icons/                     # Toolbar + store icons, logo mark
├── proxy-bridge/
│   ├── bridge.py              # Local SOCKS5/HTTP → HTTP proxy bridge (stdlib only)
│   ├── setup_bridge.bat       # One-click installer (installs Python if missing)
│   ├── setup_bridge.ps1       # PowerShell installer
│   └── uninstall_bridge.bat   # Stops + removes the bridge
├── tests/
│   ├── background.test.js
│   ├── content_web_search.test.js
│   └── license.test.js
├── README.md                  # This file
└── SETUP.md                   # Step-by-step setup for a new PC
```

---

## Development & tests

The extension runs unpacked — there is no build step. After changing files, open
`chrome://extensions` and click **Reload** on Eclair.

Run the test suite with **Node's built-in test runner** (no dependencies):

```bash
node --test
```

Covers sequential three-keyword queues on all sources, Maps feeds exceeding
60 scrolls, website-only runs, phone/email snippet extraction, duplicate
enrichment, safe Yelp resets, proxy failures, bounded Google error-page
recovery, Yelp DOM readiness and duplicate pacing, and exports.

Run the portable scraper tests without the private license issuer fixtures:

```bash
node --test tests/background.test.js tests/content_web_search.test.js tests/export.test.js tests/queue.test.js
```

Optional isolated real-Chrome UI smoke tests (PowerShell):

```powershell
$env:ECLAIR_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --test tests/ui.test.js
```

The UI tests use temporary profiles and mocked extension APIs, never personal
profiles or live scraping requests. Without `ECLAIR_CHROME`, they are skipped.
Automated fixture tests do not prove live Google markup or Yelp proxy access;
check your actual installation with **Check Yelp access** and a small test run.

The license tests read keys from a sibling `../license-issuer` folder that is
not part of this repository, so they fail when that folder is absent.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "❌ Proxy bridge not running" | Open `%LOCALAPPDATA%\EclairProxyBridge` and run **restart_bridge.bat**. Still failing? Re-run `C:\Eclair\proxy-bridge\setup_bridge.bat` |
| A proxy shows 🔴 "rejected the username/password" | Check the line with the provider; paste the corrected line and **Save & test** |
| A proxy shows 🔴 "cannot reach the proxy" | The proxy is down or expired; ask the provider for a replacement |
| Yelp shows "You have been blocked" | Eclair switches proxy automatically, or click **New Session** |
| Captcha keeps appearing | Solve it; if it repeats a lot, click **New Session** or add more proxies |
| Maps / Websites save 0 new | Those businesses are already saved — use a new Category / Area |
| Websites shows “Frame with ID 0 is showing error page” | Eclair retries the same page twice. If both fail, inspect the Google tab and VPN/network connection; retry the affected query once connectivity is stable |
| Side panel says RUNNING but nothing happens | Click **Stop**, then **Start** again |

---

## Updating & uninstalling

**Update Eclair**
1. Replace the files in `C:\Eclair` with the new version (**same folder**).
2. Open `chrome://extensions` and click **Reload** on Eclair.
3. If the update includes a new `proxy-bridge`, run **setup_bridge.bat** again.
   Your saved proxies are kept.

**Remove the proxy bridge**
Double-click `C:\Eclair\proxy-bridge\uninstall_bridge.bat`. It stops the bridge
and deletes its folder and saved proxies. Eclair's leads are **not** affected.

---

## Tech stack

![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)
![Chrome Extension](https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4?logo=googlechrome&logoColor=white)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)
![PowerShell](https://img.shields.io/badge/PowerShell-5391FE?logo=powershell&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-tests-339933?logo=nodedotjs&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10%2F11-0078D6?logo=windows&logoColor=white)

- **Manifest V3** service worker, side panel, `scripting`, `proxy`, `webRequest`,
  `notifications`, `alarms`, `browsingData`.
- **Content scripts** per source (Yelp search/detail, Google Maps, Google Search).
- **Vanilla JS / HTML / CSS** UI — no framework, no bundler.
- **Python** standard library proxy bridge (asyncio).

---

## FAQ

<details>
<summary><b>Do I need the proxy bridge?</b></summary>

No. The bridge is only needed for **SOCKS5 or username/password proxies**. Without
configured proxies, Yelp can use your own IP. If you configured bridge proxies
and the bridge is offline, Yelp stops instead of falling back to your IP.
</details>

<details>
<summary><b>Why do I need a separate Chrome profile?</b></summary>

Chrome allows only **one extension to control the proxy**. Using a dedicated
Eclair profile (with no VPN/proxy extensions) keeps proxy switching reliable.
</details>

<details>
<summary><b>Does activation need the internet?</b></summary>

No. License keys are verified **locally** against the bundled catalog.
</details>

<details>
<summary><b>Why does my export say "0 new"?</b></summary>

Those businesses are already saved. Use a **new Category / Area**.
</details>

<details>
<summary><b>Can two tabs scrape at once?</b></summary>

Yes — **Yelp Tabs: 1** is safest; 2–3 are available but get blocked more often.
</details>

<details>
<summary><b>Where are my leads stored?</b></summary>

Locally in Chrome extension storage under the installed folder. **Do not move or
rename** `C:\Eclair`, or the extension loses its data.
</details>

---

## Credits & license

- Built by **Pastry Marketing**.
- The Yelp burst icon is based on the [Simple Icons Yelp mark](https://simpleicons.org/?q=yelp).
- © Pastry Marketing. **Proprietary — all rights reserved.** Eclair is licensed
  software; a valid license key is required to use it.

<div align="center">

**Made with ⚡ by Pastry Marketing**

[⬆ Back to top](#-eclairs)

</div>
