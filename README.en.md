<div align="center">

<p><a href="README.md">简体中文</a> | <strong>English</strong></p>

<h1>Gist Workspace</h1>

<p><strong>A fast, privacy-first GitHub Gist Manager &amp; Multi-File Code Snippet Workspace — Chrome MV3 Extension &amp; Tampermonkey Userscript</strong></p>

<p>
  <a href="https://chromewebstore.google.com/detail/ldlimjfohlmdccjgfcojjkdhdhlhnkkd"><img src="https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Manifest V3 Extension"></a>
  <a href="https://github.com/joeljhou/gist-workspace/releases/latest/download/gist-workspace.user.js"><img src="https://img.shields.io/badge/Tampermonkey-Userscript-00485B?logo=tampermonkey&logoColor=white" alt="Tampermonkey Userscript"></a>
  <a href="https://greasyfork.org/en/scripts/610637"><img src="https://img.shields.io/badge/Greasy%20Fork-Synced-670000" alt="Greasy Fork Userscript"></a>
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Zero%20Backend-16a34a" alt="Privacy-First Zero Backend"></a>
  <a href="docs/third-party.md"><img src="https://img.shields.io/badge/License-Original%20Reserved%20%C2%B7%20Deps%20MIT-4b5563" alt="License and Third-Party MIT Notices"></a>
</p>

</div>

**Gist Workspace** turns GitHub Gist into a modern **code snippet manager**, **multi-file Gist editor**, and **Markdown / Prompt workspace** right inside your browser. Reusing your existing GitHub session with zero third-party backend servers, it brings faceted language search, real-time syntax highlighting, instant Markdown &amp; Prompt preview, comment drafts with image uploads, a site-wide floating launcher, and responsive mobile layouts — with complete feature parity across the **Chrome MV3 Extension** and **Tampermonkey Userscript**.

<p align="center">
  <img src="docs/images/workspace-library-light.png" alt="Gist Workspace desktop library view in light theme: filter GitHub Gist snippets across 52 programming languages and tags, preview multi-file code cards, and search public Gists" width="100%">
</p>

---

## Why Gist Workspace?

Native GitHub Gist is great for hosting snippets, but managing dozens or hundreds of multi-file Gists quickly runs into friction. Gist Workspace fixes those workflows directly on top of GitHub Gist:

| Native GitHub Gist Pain Point | How Gist Workspace Solves It |
| --- | --- |
| **Hard to locate snippets at scale** | Unified **Library, My Gists, Starred, and Public Search** with **52-language faceted filtering**, tag/filename instant search, and concurrent 2-page loading for personal &amp; starred lists |
| **Sluggish startup &amp; heavy paging** | Lazy initialization of the workspace shell, Prism, and Marked on first open; one-shot reuse of the logged-in host page DOM for instant first paint; public search pages only when in-result filters are active |
| **Truncated files &amp; raw Markdown on other users' Gists** | Fetches full Raw files from `gist.githubusercontent.com` via privileged channels (MV3 Service Worker / `GM_xmlhttpRequest`) while skipping redundant Raw requests for complete small DOM files |
| **Plain textarea editing for multi-file Gists** | Live Prism syntax highlighting, soft word-wrap with synchronized line numbers, inline `F2` rename, searchable language picker, unsaved-draft protection, and `⌘ / Ctrl + Enter` quick save |
| **No cross-site capture &amp; cramped mobile view** | Floating orb and right-click **"Create Gist from selection"** on any webpage; crisp `551px` responsive breakpoint with zero horizontal overflow or wasted rail space on narrow screens |
| **Privacy &amp; token security concerns** | **Zero developer backend, zero telemetry, zero separate account** — connects directly from your browser to official GitHub domains with all libraries bundled locally |

---

## Installation

The Chrome Extension and Tampermonkey Userscript are built from the same codebase and version number with identical features. **Install only one version to avoid duplicate UI entries.**

### 1. Chrome Extension (Recommended)

- **Chrome Web Store**: Install directly from the [Chrome Web Store](https://chromewebstore.google.com/detail/ldlimjfohlmdccjgfcojjkdhdhlhnkkd) for automatic updates.
- **Manual Unpacked ZIP**: Download the matching `gist-workspace-chrome-*.zip` from the [latest GitHub Release](https://github.com/joeljhou/gist-workspace/releases/latest), unzip it, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**.

### 2. Tampermonkey Userscript

With [Tampermonkey](https://www.tampermonkey.net/) (or a `GM_*`-compatible userscript manager) installed, pick either source:

- **GitHub Release One-Click Install (Recommended)**: Install [gist-workspace.user.js](https://github.com/joeljhou/gist-workspace/releases/latest/download/gist-workspace.user.js). Tampermonkey automatically checks for updates via the matching `.meta.js` on GitHub Releases.
- **Greasy Fork**: Install from [Greasy Fork](https://greasyfork.org/en/scripts/610637) (periodically synced with the latest GitHub Release).

### 3. Load a Local Dev Build

Clone the repository and run `python3 scripts/build.py`, then load `dist/extension/` in `chrome://extensions` or import `dist/gist-workspace.user.js` into Tampermonkey.

---

## Features in Detail

### Library, 52-Language Facets &amp; Smart Pagination

- **Unified Views**: Switch seamlessly between **Library**, **My Gists**, **Starred**, and **Public Gist Search**, with filters for visibility (Public / Secret), sort order, and `#tags`.
- **Searchable 52-Language Sidebar**: Filter languages by English or Chinese aliases (e.g. `Prompt`, `Plain Text`), with automatic multi-language chip folding that preserves expanded card state across refreshes.
- **Performance-First Data Loading**:
  - Reuses the logged-in GitHub Gist host document as a one-shot first-screen shortcut when URL and account match.
  - Publishes page 1 immediately, then fetches subsequent numeric pages two at a time in order (automatically falling back to serial reads on rate limits or cursor links, with per-item retry).
  - Keeps public GitHub search on the current page by default and scans extra pages on demand—with progress indicator and cancel button—only when in-result filtering is active.

### Full Raw Viewing for Other Users' Gists &amp; Markdown / Prompt Preview

<p align="center">
  <img src="docs/images/workspace-detail-dark.png" alt="Gist Workspace dark theme and English UI: multi-file Gist detail view showing rendered Markdown preview, syntax-highlighted TypeScript code block, and Source, Raw, Copy, and Wrap controls" width="100%">
</p>

- **Smart Raw Fetching with Zero Wasted Requests**: Complete small files already present in the Gist page DOM render with zero extra network calls. Truncated files and Markdown sources fetch full Raw content through privileged platform channels (Chrome MV3 background Service Worker or Tampermonkey `GM_xmlhttpRequest`) to handle `301` redirects to `gist.githubusercontent.com` cleanly under CSP, loading the active file first and prefetching adjacent files with a concurrency cap of 2.
- **Instant Markdown &amp; Prompt Preview**: Bundled Marked 15.0.12 and Prism 1.30.0 let you toggle **Source / Preview** in both detail views and live drafts, with highlighted code fences, one-click copy, word wrap, and link/embed sharing.
- **Fast Owned-Gist Details**: Opening your own Gist renders copyable file bodies from `/edit` first with a short in-memory cache while loading actions and comments in the background.

### Multi-File Editor with Real-Time Syntax Highlighting

<p align="center">
  <img src="docs/images/workspace-editor-light.png" alt="Gist Workspace multi-file code editor with real-time Prism syntax highlighting, soft word wrap, synchronized line numbers, language picker, and keyboard save shortcut" width="100%">
</p>

- **Live Highlighting &amp; Accurate Word Wrap**: Real-time Prism syntax highlighting across 52 languages with coalesced input/scroll rendering and IME composition safety. Soft word wrap keeps logical line numbers aligned and preserves crisp text selection across wrapped lines.
- **Streamlined Multi-File Editing**: Add/remove draft files, rename titles and filenames inline, pick languages from a searchable dropdown, toggle Public / Secret visibility, make Secret Gists public, or delete with confirmation and retry on failure.
- **Keyboard Shortcuts &amp; Draft Safety**:
  - `⌘ / Ctrl + Enter` — Create or save the current Gist
  - `F2` — Inline rename the Gist title or active filename (`Enter` to commit, `Escape` to cancel)
  - `Escape` — Dismiss dialogs, filter popups, or the control panel
  - Confirmation prompts protect against accidentally discarding unsaved edits or removing files, and save responses are reused directly to refresh in-memory summaries.

### Comment Drafts, Image Attachments &amp; Anchor Deep Links

- **Comments &amp; Image Uploads**: Incrementally renders comment threads and supports uploading image attachments via file picker or direct clipboard paste (`⌘ / Ctrl + V`), reporting upload errors clearly without wiping your draft text.
- **Draft Persistence &amp; Deep Links**: Unsent comment drafts and uploaded attachment links survive closing and reopening the workspace on the same native Gist page, and `#comments` / `#gistcomment-*` hash anchors scroll directly to the target comment.

### Floating Launcher, Selection Capture &amp; Mobile Responsive Layout

<p align="center">
  <img src="docs/images/workspace-mobile-light.png" alt="Gist Workspace responsive mobile interface under 550px: compact navigation bar, collapsible filters, full-width code snippet cards, and edge-docked floating orb" width="360">
</p>

- **Site-Wide Floating Orb &amp; Bidirectional Routing**: Click the floating orb on any HTTP/HTTPS page to open your Library, hover to create a Gist or open the Control Panel, and seamlessly switch between Workspace views and native GitHub Gist URLs without losing context.
- **Create Gist from Webpage Selection**: Highlight code or text on any webpage and choose **Create Gist from selection** from the Chrome right-click menu (or **Create Gist** from the Tampermonkey menu). The selection pre-fills a draft in a new tab and is only submitted to GitHub when you save.
- **Responsive Mobile Support (`551px` Breakpoint)**: Cleanly adapts between compact (`≤ 550px`) and desktop (`≥ 551px`) viewports — no blank side rail or horizontal overflow on narrow screens, collapsible filter drawer, `≥ 44px` touch targets, and a draggable touch-friendly orb with vertical shortcut stack.
- **Built-in Bilingual UI &amp; Theme Sync**: Switch **中文 / English**, **System / Light / Dark** themes, and floating orb visibility from the Control Panel; preferences sync automatically across open tabs of the same version. If you hide the floating orb, re-enable it anytime via **Show Gist floating orb** in the browser extension or Tampermonkey menu.

---

## Permissions &amp; Privacy

Gist Workspace is built on a **zero-backend, direct-to-GitHub** privacy model. See [PRIVACY.md](PRIVACY.md) and [docs/store-listing.md](docs/store-listing.md) for full details:

- **No Developer Servers or Telemetry**: No separate account, no analytics, and no proxy servers. Your browsing history, Gist contents, and local settings are never sent to the developer.
- **Official GitHub Domains Only**: Host permissions (`https://gist.github.com/*` and `https://gist.githubusercontent.com/*`; `@connect` in the userscript) are used solely to communicate with GitHub Gist and fetch whitelisted Gist Raw paths using your existing browser GitHub session.
- **Minimal Browser Permissions**:
  - `contextMenus` — Adds workspace toggle and **Create Gist from selection** to page context menus, plus the floating orb toggle in the extension menu.
  - `storage` — Stores UI language, theme, word wrap, floating orb visibility/position locally, and temporary handoff payloads when opening the library or a selection draft in a new tab.
  - HTTP/HTTPS page matching — Renders the optional floating orb and captures user-triggered text selections without reading or transmitting page data in the background.
- **No Remote Code Execution**: Prism 1.30.0 and Marked 15.0.12 are bundled locally inside every release artifact. See [docs/third-party.md](docs/third-party.md) for third-party notices and licensing details.

---

## Development, Build &amp; Testing

### Project Layout

- `src/workspace.js` &amp; `src/launcher.js` — Shared workspace UI and floating launcher used by both targets
- `src/locale.js`, `src/preferences.js`, `src/selection.js` — Bilingual locale resolution, cross-tab preference sync, and selection capture
- `src/extension/` — Chrome MV3 manifest, background Service Worker, and extension platform adapter
- `src/userscript/` — Tampermonkey metadata header and `GM_*` platform adapter
- `version.json` — Single source of truth for the release version; build artifacts go to `dist/`

### Build Commands

```sh
python3 scripts/build.py
node --check dist/gist-workspace.user.js
```

Build outputs in `dist/`:
- `dist/extension/` and `dist/gist-workspace-chrome-<version>.zip` (Chrome MV3 extension)
- `dist/gist-workspace.user.js` and `dist/gist-workspace.meta.js` (GitHub Release userscript &amp; update metadata)
- `dist/gist-workspace-greasyfork.user.js` (Greasy Fork bundle)

### Local Browser Verification

Tests run against a local self-signed HTTPS fixture server simulating GitHub Gist pages, forms, comment attachment uploads, and `301 -> gist.githubusercontent.com` redirects without touching real Gists. See [tests/README.md](tests/README.md) for full details:

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
python3 scripts/build.py
node tests/extension.cjs
node tests/parity.cjs chrome
node tests/userscript.cjs
```

---

## Documentation &amp; Support

- Privacy Policy: [PRIVACY.md](PRIVACY.md)
- Third-Party Code &amp; Notices: [docs/third-party.md](docs/third-party.md)
- Browser Test Guide: [tests/README.md](tests/README.md)
- Bug Reports &amp; Feature Requests: [GitHub Issues](https://github.com/joeljhou/gist-workspace/issues) (please do not post secret Gists, tokens, or sensitive data in public issues)
