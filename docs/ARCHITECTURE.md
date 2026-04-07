# Architecture

## Overview

`找OG有力气` is a Chrome MV3 extension that augments the `gmgn.ai` UI with locally indexed OG token matches.

The core idea is:

- sync once in the background
- store locally
- batch lookup inside the extension
- render results directly in the page

This avoids doing one remote request per token card.

## Components

### `manifest.json`

Declares:

- MV3 service worker background
- content script injection for `https://gmgn.ai/*`
- popup UI
- permissions:
  - `storage`
  - `alarms`
  - `unlimitedStorage`

### `background.js`

Responsibilities:

- schedule sync work
- fetch backend payloads
- persist records to IndexedDB
- build in-memory indexes
- answer popup and content-script messages

Important constants:

- `DATA_BASE = https://raw.githubusercontent.com/jb18cmbot/gmgn-og-extension/main/data/`
- `SYNC_INTERVAL_MINUTES = 30`
- IndexedDB:
  - database: `gmgnOgMarker`
  - store: `tokens`

Message handlers:

- `og:getStatus`
- `og:forceSync`
- `og:lookupTickets`

### `content.js`

Responsibilities:

- scan `gmgn.ai` token card DOM
- normalize ticket text
- batch lookup requests
- render `OG` badges
- render hit-list popovers
- navigate with SPA-first behavior

Key behaviors:

- DOM observation via `MutationObserver`
- lookup coalescing with `LOOKUP_DELAY_MS`
- cached results per normalized ticket
- popover sorting by token age

### `popup.*`

Simple control surface for:

- current sync status
- indexed record count
- last sync timestamp
- last error
- manual refresh / force sync

### `export.html` / `export.js`

Maintenance-only extension page for exporting the current local IndexedDB snapshot into a JSON file.

## Data Model

Each normalized record contains:

- `ca`
- `name`
- `ticker`
- `image`
- `marketCap`
- `createTime`
- `twitterUrl`
- `twitterHandle`
- `websiteUrl`
- `telegramUrl`
- `normalizedTicker`
- `normalizedName`

## Lookup Indexes

The background worker builds three maps:

### `ticketMap`

Normalized ticker => array of token records

### `nameMap`

Normalized token name => array of token records

### `caMap`

Lowercased CA => token record

## Sync Strategy

Sync is triggered by:

- extension install
- browser startup
- recurring alarm every 30 minutes
- popup manual force sync

Startup behavior:

- if local data is stale for more than 6 hours, trigger a new sync
- otherwise just rebuild memory indexes from IndexedDB

## Ranking Logic

When multiple records match the same ticket:

1. prefer records with a Twitter handle
2. then prefer larger market cap
3. then prefer newer create time

The top-ranked record drives the badge summary.
The full sorted list is shown in the popover.

## SPA Navigation

The content script attempts navigation in this order:

1. Next.js router candidates if present
2. `window.navigation.navigate`
3. patched `history.pushState`
4. fallback `location.assign`

This is meant to avoid full page reloads on `gmgn.ai` whenever possible.

## Static Dataset Contract

The extension expects:

- `meta.json`
- `og-index.json`

`meta.json` is used as a lightweight version check.
`og-index.json` contains the full extension export payload.

When the local unpacked extension already holds fresher records, `export.html` can dump the current IndexedDB contents so the repository snapshot can be refreshed without the old backend API.

## Operational Assumptions

- GitHub raw content is reachable from the browser
- `meta.json` returns a stable dataset version marker
- dataset size is small enough to fit comfortably in extension IndexedDB
- ticket matching should happen locally for UI responsiveness

## Risks

- hard-coded GitHub raw URL
- DOM selectors may break if `gmgn.ai` changes markup
- extension behavior depends on GMGN SPA internals remaining similar
- no integration tests at the moment

## Suggested Future Hardening

- configurable data source URL
- resilient selector fallback coverage
- explicit schema versioning for extension payloads
- packaging and release scripts
- screenshot-based docs for end users
