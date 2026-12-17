# Eclair setup guide (new PC)

About 10 minutes. You need: Windows 10/11, Google Chrome, an Eclair license key,
and your Yelp proxies (from the provider, e.g. `host:port:username:password`).

---

## Step 1: Copy Eclair to a fixed folder

1. Copy the whole **Eclair** folder to `C:\Eclair`.
2. Do not move or rename it later. Chrome remembers the extension by its folder,
   and moving it loses Eclair's saved leads.

## Step 2: Make a separate Chrome profile for Eclair (recommended)

1. In Chrome, click your profile picture (top right) and choose **Add**.
2. Name it **Eclair** and continue without signing in.
3. Do all scraping in this profile. Do not install VPN or proxy extensions in it,
   because Chrome lets only one extension control the proxy.

## Step 3: Install the Eclair extension

1. In the Eclair profile, open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select `C:\Eclair`.
4. Click the puzzle icon in the toolbar and pin **Eclair's by Pastry Marketing**.
5. Click the Eclair icon to open the side panel. Enter the **license key** and click **Activate**.

## Step 4: Install the proxy bridge (and Python if needed)

The bridge lets Chrome use proxies that need a username and password (SOCKS5 or HTTP).

1. Open `C:\Eclair\proxy-bridge`.
2. Double-click **setup_bridge.bat**.
3. If it says Python is missing, type **Y** to install it automatically.
   - If that is not possible, it opens python.org. Download Python 3.12 or newer,
     tick **"Add python.exe to PATH"**, click **Install Now**, then run
     **setup_bridge.bat** again.
4. Wait for **"Setup complete."** Every step should show **OK**.

The bridge now runs in the background and starts automatically with Windows.
It is installed in `%LOCALAPPDATA%\EclairProxyBridge`.

## Step 5: Add your proxies

1. In the Eclair side panel, open **Yelp Session → Proxies & captcha log**.
2. The top line must say **✅ Proxy bridge running**.
   (If not, close and reopen the side panel.)
3. Paste your proxies exactly as the provider sends them, one per line, for example:
   ```
   host1.example.com:17086:username1:password1
   host2.example.com:25446:username2:password2
   ```
4. Click **Save & test** and wait up to 30 seconds.
5. Each proxy should show 🟢 with an IP and location. A 🔴 shows the reason
   (wrong password, unreachable…). Fix or remove that line and save again.

## Step 6: First run

1. Enter a **Category** and **Area** (use **+ Add Pair** for more).
2. Set **Number of keywords**, add rows, or bulk-paste `keyword | city, state`.
   Each source finishes one keyword's results before moving to the next.
3. Leave **Website Google Queries** empty to search each pair automatically,
   or enter exact custom queries, one per line:
   `Handyman in Dallas, Tx "Phone"` or `site:example.com email`.
   Phone/email contacts come from Google snippets; website visits are off by
   default and must be explicitly enabled for missing phone numbers.
4. Keep **Yelp Tabs: 1 tab (safest)**.
5. Click **Start**.
6. If a captcha appears, a notification pops up. Solve it in the tab; Eclair
   continues by itself.

---

## Weekly proxy change

1. Side panel → **Yelp Session → Proxies & captcha log**.
2. Delete the old lines, paste the new ones, click **Save & test**.
3. Click **Mark all healthy**, then **Start**.

No files or code to edit.

## Buttons in the Yelp Session card

| Button | What it does |
|---|---|
| **New Session** | Switches Yelp to the next proxy and clears Yelp cookies |
| **Reset Yelp Session** | Safely resets Yelp site data/tabs and retries the current page, preserving leads and other sources |
| **Check Yelp access** | Checks Yelp access separately from proxy connectivity |
| **Save & test** | Saves the pasted proxies and tests each one |
| **Test again** | Re-tests the saved proxies (IP, location, errors) |
| **Mark all healthy** | Clears the 45-minute rest on proxies that were blocked |

Configured proxy failures stop Yelp instead of silently using your direct IP.
A session reset does **not** change the complete browser fingerprint or
guarantee an unblock. Use a dedicated Chrome profile for session isolation.

## Troubleshooting

| Problem | Fix |
|---|---|
| "❌ Proxy bridge not running" | Open `%LOCALAPPDATA%\EclairProxyBridge` and double-click **restart_bridge.bat**. Still failing? Run `C:\Eclair\proxy-bridge\setup_bridge.bat` again |
| A proxy shows 🔴 "rejected the username/password" | Check the line with the provider; paste the corrected line and **Save & test** |
| A proxy shows 🔴 "cannot reach the proxy" | The proxy is down or expired; ask the provider for a replacement |
| Yelp shows "You have been blocked" | Eclair switches proxy automatically. Or click **New Session** |
| Captcha keeps appearing | Solve it; if it repeats a lot, click **New Session** or add more proxies |
| Maps / Websites save 0 new | Those businesses are already saved. Use a new Category / Area |
| Side panel says RUNNING but nothing happens | Click **Stop**, then **Start** again (saved businesses are skipped quickly) |

## Updating Eclair

1. Replace the files in `C:\Eclair` with the new version (same folder).
2. Open `chrome://extensions` and click **Reload** on Eclair.
3. If the update includes a new `proxy-bridge` folder, run **setup_bridge.bat**
   again. Your saved proxies are kept.

## Removing the bridge

Double-click `C:\Eclair\proxy-bridge\uninstall_bridge.bat`. It stops the bridge
and deletes its folder and saved proxies. Eclair's leads are not affected.
