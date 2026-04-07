# 找OG有力气

Chrome MV3 extension for `gmgn.ai` that syncs a local OG token dataset and renders `OG` badges next to matching BSC token tickets.

The extension is designed to keep lookups local in the page after sync:

- fetch OG token records from GitHub static JSON
- persist the dataset into IndexedDB inside the extension
- build in-memory lookup indexes by ticker / token name / CA
- scan `gmgn.ai` token cards and append interactive `OG` badges
- open a compact hit list popover and navigate with SPA-first routing

## Features

- Local matching after sync, no per-card network request
- Background sync on install, browser startup, and every 30 minutes
- Manual refresh and status view from the extension popup
- Ticker and token-name matching with normalized keys
- Multiple-hit support with a popover list
- SPA-first navigation to GMGN token detail pages
- Compact hit card UI:
  - avatar
  - ticker
  - token name
  - age like `3天前`

## Project Structure

```text
gmgn-og-extension/
├── manifest.json
├── background.js
├── content.js
├── export.html
├── export.js
├── popup.html
├── popup.css
├── popup.js
├── README.md
├── data/
│   ├── meta.json
│   └── og-index.json
└── docs/
    └── ARCHITECTURE.md
```

## Load in Chrome

1. Open `chrome://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select `/Users/jb18cm/Desktop/gmgn-og-extension`

## Runtime Flow

1. `background.js` pulls metadata from the repository static dataset
2. Records are normalized and written into IndexedDB
3. Lookup indexes are built in memory:
   - `ticketMap`
   - `nameMap`
   - `caMap`
4. `content.js` observes token cards on `gmgn.ai`
5. Extracted ticket text is normalized and sent to the background worker in batches
6. Matching results are returned and rendered as `OG` badges

## Static Data Source

The extension now reads static JSON files from this repository:

- `data/meta.json`
- `data/og-index.json`
- `export.html`
- `export.js`

Current fetch base:

```text
https://raw.githubusercontent.com/jb18cmbot/gmgn-og-extension/main/data/
```

Expected behavior:

- `meta.json` returns a lightweight version marker
- `og-index.json` returns the full extension dataset payload

The current implementation uses these fields when present:

- `ca`
- `name`
- `ticker` or `symbol`
- `image`
- `marketCap`
- `createTime` or `graduatedAt`
- `twitterUrl`
- `websiteUrl`
- `telegramUrl`

Suggested JSON shape:

```json
{
  "version": "2026-04-07T12:00:00Z",
  "sourcePages": 1,
  "records": [
    {
      "ca": "0x...",
      "name": "Token Name",
      "ticker": "TICKER",
      "image": "",
      "marketCap": 12345,
      "createTime": 1710000000000,
      "twitterUrl": "",
      "websiteUrl": "",
      "telegramUrl": ""
    }
  ]
}
```

## Matching Rules

Ticket text is normalized with:

- trim
- strip leading `#`, `$`, `@`
- Unicode `NFKC`
- uppercase
- remove non-letter / non-number characters

Matching order:

1. normalized ticker
2. normalized token name

When multiple tokens match:

- all matches are preserved
- records are sorted by:
  1. has Twitter handle
  2. higher market cap
  3. newer create time
- the badge shows the count
- the popover displays the full hit list

## Popup

The popup provides:

- sync status
- indexed token count
- last sync time
- source page count
- latest error message
- buttons for:
  - refresh status
  - force sync

## Development Notes

- Manifest version: `3`
- No build step is required
- The extension is currently loaded as plain source files
- Host permissions are intentionally narrow:
  - `https://gmgn.ai/*`
  - `https://raw.githubusercontent.com/*`

## Publishing Data

- Update `data/meta.json`
- Update `data/og-index.json`
- Commit and push to `main`
- The extension will pick up the new version on the next sync window or manual refresh

## Exporting Local Data

If the local extension dataset is already warmer than the repository snapshot, you can export it directly from the unpacked extension:

1. Open `chrome-extension://cjhoecckboeldfbopeajacjfdgockfpl/export.html`
2. The page reads the extension IndexedDB and downloads `gmgn-og-export.json`
3. Replace `data/og-index.json` with that file
4. Update `data/meta.json` to the same `version`
5. Commit and push to `main`

## Limitations

- No icon assets are included yet
- Matching is only as good as the synced dataset
- The current GitHub raw URL is hard-coded

## Next Improvements

- Make API base URL configurable from popup options
- Add extension icons and screenshots
- Add more explicit CA hit routing / rule labeling
- Support richer badge tooltips or card-side actions
- Add automated packaging and release flow
