# luksgrin-collected-poaps

A personal, mobile-first gallery of the **POAPs** (Proof of Attendance Protocol badges) collected by **[luksgrin.eth](https://app.ens.domains/luksgrin.eth)**.

**Live site: <https://luksgrin.xyz/luksgrin-collected-poaps/>**

It is a plain static site (HTML + CSS + vanilla JS, no framework and no build step) served by GitHub Pages. The collection data and every badge image live in this repository, so the page makes no calls to third-party APIs when you open it.

## What you get

- Round badge grid, grouped by the month each POAP was minted (or by event year), in the spirit of the POAP app.
- Search across title, place and description; filter by year and network; sort by mint date, event date or title; grid and list layouts.
- Detail sheet for every POAP: artwork, description, event dates, location, network, token and drop IDs, mint time, mint number, supply and holders (where the data exists) and links.
- Deep links: `#poap-<token id>` opens a specific badge. Swipe or use ← → inside the sheet to move between badges.
- A late-2000s MySpace / emo look to match [luksgrin.xyz](https://luksgrin.xyz) (dark neon, glitter title, pixel fonts), keyboard accessible, works without any third-party requests (the two fonts are self-hosted in `fonts/`).
- A collections strip and filter for the POAP collections I curate ([web3 friends](https://poap.in/collections/2832), [Secureum Bootcamp](https://poap.in/collections/2831), [Cantina](https://poap.in/collections/21937)); each POAP's sheet shows which collection it belongs to. The 8 badges I animated myself ([luksgrin-made-poaps](https://github.com/luksgrin/luksgrin-made-poaps)) carry a "Designed by me" tag.
- A [stats page](https://luksgrin.xyz/luksgrin-collected-poaps/stats/): minted-per-month timeline, countries, "I met X at Y" ranking, early-minter score, rarest and biggest drops, networks, virtual/private split, year-in-review cards and a mint calendar, plus a section on the drops I released (mints per drop, how many different people collected them, how many times people met me). All of it is computed in the browser from `data/poaps.json`.

## Data and its limits

The page shows a **snapshot**, not a live wallet view. POAPs minted, moved or burned after the snapshot dates are not reflected.

| Source | Used for | Snapshot |
|---|---|---|
| [POAPin Archive](https://poap.in/) holdings export | The list of held POAPs (409, **including POAPs from private drops**) with the **complete metadata of every drop**: description, place, dates, supply, reservations, transfers, Moments, artwork URL | holdings 2026-07-28, catalogue 2026-07-02 |
| [POAP Archive](https://poaparchive.com/) SQLite (optional) | "Mint number" and holder counts for **public** drops (160 of the 409) | 2026-08-20 |
| POAP's public GraphQL service ([Compass](https://public.compass.poap.tech/v1/graphql), no key needed) | "Mint number" and holder counts for the **private** drops the archive lacks (249), computed from each drop's token list; owner addresses are used only to count and are never stored | queried 2026-12-08 |

With all three, every one of the 409 POAPs has complete metadata. The Compass service allows one query per request and caps each response at 100 rows, so the script pages through each drop slowly. Run it with `--compass` (add `--db` for the archive part).

Artwork and descriptions belong to their original creators and event organisers. This repository only archives them for personal display.

## Repository layout

```
index.html            page shell
css/styles.css        styles (dark neon, responsive)
fonts/                self-hosted VT323 and UnifrakturMaguntia (SIL OFL)
stats/index.html      stats page shell
stats/stats.js        stats page: computes and draws every chart (no dependencies)
js/app.js             rendering, search, filters, detail sheet (no dependencies)
data/poaps.json       the merged collection data used by the page
data/collections.json my POAP collections + stats of the drops I released (no addresses)
data/sources/         the raw POAPin holdings export the data was built from
art/                  one image per drop: art/<drop id>.webp (a few are .gif)
scripts/build_data.py rebuilds data/poaps.json and art/ from the sources
scripts/build_collections.py rebuilds data/collections.json (POAP Compass; collector addresses are only counted, never stored)
```

## Preview locally

Browsers block loading the data file from `file://`, so serve the folder:

```sh
python3 -m http.server 8000
# open http://localhost:8000/
```

## Refresh the data

1. Rebuild from the latest POAPin holdings export (one request, about 0.5 MB):

   ```sh
   python3 scripts/build_data.py --fetch
   ```

   or from a copy you already saved: `python3 scripts/build_data.py --holdings data/sources/poapin-holdings.json`.
   Add `--compass` to fill mint number and holder counts for private drops, and `--db path/to/poap.sqlite` (from [poaparchive.com](https://poaparchive.com/)) for the public ones. The script needs only the Python standard library; missing artwork is downloaded, and if `cwebp` is installed large PNGs are converted to 640 px WebP to keep the page light.
2. Commit `data/` and `art/`.

> The "Build personal-site ZIP" button on poap.in could not be used for this address: its own consistency check compares the drop-detail snapshot (`2026-07-02-v1`, the catalogue) with the holdings snapshot (`compass-holdings-2026-07-28-v1`) and always fails while they differ. The holdings export used here already contains the same drop metadata.

## Notes

- All data is inserted into the page with `textContent` / DOM nodes (never `innerHTML`), and external links are limited to `http(s)`.
- The page has no analytics, no cookies and no external fonts or scripts.
