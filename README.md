# luksgrin-collected-poaps

A personal, mobile-first gallery of the **POAPs** (Proof of Attendance Protocol badges) collected by **[luksgrin.eth](https://app.ens.domains/luksgrin.eth)**.

**Live site: <https://luksgrin.xyz/luksgrin-collected-poaps/>**

It is a plain static site (HTML + CSS + vanilla JS, no framework and no build step) served by GitHub Pages. The collection data and every badge image live in this repository, so the page makes no calls to third-party APIs when you open it.

## What you get

- Round badge grid, grouped by the month each POAP was minted (or by event year), in the spirit of the POAP app.
- Search across title, place and description; filter by year and network; sort by mint date, event date or title; grid and list layouts.
- Detail sheet for every POAP: artwork, description, event dates, location, network, token and drop IDs, mint time, mint number, supply and holders (where the data exists) and links.
- Deep links: `#poap-<token id>` opens a specific badge. Swipe or use ← → inside the sheet to move between badges.
- Light and dark themes (follows the system), keyboard accessible, works without any third-party requests.

## Data and its limits

The page shows a **snapshot**, not a live wallet view. POAPs minted, moved or burned after the snapshot dates are not reflected.

| Source | Used for | Snapshot |
|---|---|---|
| [POAPin Archive](https://poap.in/) address export | The list of held POAPs (409, **including POAPs from private drops**), basic metadata, artwork | holdings 2026-07-28, catalogue 2026-07-02 |
| [POAP Archive](https://poaparchive.com/) SQLite + artwork | Descriptions, supply, holders and mint order for **public** drops (159 of the 409), and their artwork | 2026-08-20 |

The POAP Archive does not contain private drops, so for those POAPs only the basic fields from the POAPin export are available (no description or supply).

Artwork and descriptions belong to their original creators and event organisers. This repository only archives them for personal display.

## Repository layout

```
index.html            page shell
css/styles.css        styles (light/dark, responsive)
js/app.js             rendering, search, filters, detail sheet (no dependencies)
data/poaps.json       the merged collection data used by the page
data/sources/         the raw POAPin export the data was built from
art/                  one image per drop: art/<drop id>.webp (a few are .gif)
scripts/build_data.py rebuilds data/poaps.json and art/ from the sources
```

## Preview locally

Browsers block loading the data file from `file://`, so serve the folder:

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

## Refresh the data

1. Download a fresh JSON export for the address from `https://poap.in/address/<address>` ("Download JSON") and save it as `data/sources/poapin-export.json`.
2. Rebuild:

   ```sh
   python3 scripts/build_data.py --export data/sources/poapin-export.json
   ```

   The script reads the POAP Archive ZIP with HTTP range requests, so it downloads about 0.6 GB (the SQLite file) plus a few MB of artwork, not the full ~15 GB. Pass `--db path/to/poap.sqlite` to reuse a database you already have, or `--no-archive` to skip it. It needs only the Python standard library; if `cwebp` is installed, large PNG artwork is converted to 640 px WebP to keep the page light.
3. Commit `data/` and `art/`.

## Notes

- All data is inserted into the page with `textContent` / DOM nodes (never `innerHTML`), and external links are limited to `http(s)`.
- The page has no analytics, no cookies and no external fonts or scripts.
