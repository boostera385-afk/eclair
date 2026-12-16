# Eclair

**New PC? Follow [SETUP.md](SETUP.md) step by step.**

Eclair saves business details from Yelp and Google Maps, plus organic website results from Google Search. Click the extension icon to show or hide the side panel.

Eclair requires a 15-digit license key before searches, saved data, or exports are available. Enter a key on the activation screen. Keys are checked locally, so an internet connection is not needed. The readable key list is kept in the sibling `license-issuer` folder, outside this extension.

Yelp and Google Maps use the repeatable Category + Area rows. The Website source has an optional Google query field. Leave it empty to run one Google search per Category + Area pair (for example `Plumbing companies in Austin, TX`), or type one custom query. Either way it automatically appends `("Phone Number" OR "Call us at")` to focus results on pages whose snippets contain contact details. It records the site name, meta title, phone number found in the Google description, full destination URL, effective query, and Google result page. Descriptions and breadcrumbs are not saved. Sponsored and ad results are skipped. Missing values display as `N/A`.

One Yelp tab runs at a time by default (2 or 3 are available but get blocked more), with random 4-9 second pauses between listings, 8-15 seconds between pages, and a 1-2 minute cooldown every 25-40 listings. Yelp and Maps continue through all available pages unless you select a page limit. Website searches read three Google result pages by default, with options for 1, 3, 5, 10, or 20 pages. Duplicate destination URLs are skipped.

## Captchas, blocks and Yelp sessions

Every Yelp, Google Maps and Google Search page is checked after it loads.

- **Captcha** (Yelp or Google): only that source pauses. Eclair opens the tab, shows a desktop notification with the search, page, session and lead count, puts a `!` on the toolbar icon and shows a banner in the side panel. Solve it in the tab and Eclair resumes the same page automatically. If nobody solves it within 5 minutes, Yelp switches to a new session; Google sources stop for the rest of the run.
- **"You have been blocked"** (Yelp): with proxies saved, Eclair switches to a new session on its own. Without proxies, it asks a human to change network and reload. Three blocked sessions in a row stop Yelp for the run.
- **New Session** (side panel → Yelp Session): moves to the next healthy proxy and clears Yelp cookies and storage. Blocked proxies rest for 45 minutes.

### Changing proxies (weekly)

Proxies are managed only from the side panel: **Yelp Session → Proxies & captcha log**. Delete the old lines, paste the new proxies exactly as the provider sends them (one per line, e.g. `host:port:username:password`), and click **Save & test**. Each proxy shows its type (SOCKS5/HTTP, detected automatically), exit IP and location, or the reason it failed. Proxies that failed the test are skipped when a run starts. **Test again** re-checks them at any time.

This needs the **Eclair Proxy Bridge**: install it with `proxy-bridge\setup_bridge.bat` (see **SETUP.md**). It installs to `%LOCALAPPDATA%\EclairProxyBridge`, uses standard-library Python, starts automatically with Windows, and serves every proxy to Chrome as a local HTTP proxy (`127.0.0.1:8081`, `8082`, ...), because Chrome cannot log in to SOCKS5 proxies. The side panel shows whether the bridge is running. If it is not running when a run starts, Yelp uses your own IP for that run and Eclair shows a notification. Only `yelp.com`, `yelp.ca` and `yelpcdn.com` go through proxies; Google and normal browsing stay direct, and the proxy is removed when a run ends. Use a separate Chrome profile for Eclair and keep other proxy/VPN extensions off, because Chrome allows only one extension to control the proxy.

To update the extension, open `chrome://extensions/` and select **Reload** on Eclair.

Keys may be used on multiple installations. New keys require a rebuilt extension, because its local catalog must include each new key's fingerprint. An unpacked extension can be modified by someone who controls its files.

The Yelp burst icon is based on the [Simple Icons Yelp mark](https://simpleicons.org/?q=yelp).
