#!/usr/bin/env python3
"""Build data/poaps.json (and any missing art/<drop_id>.<ext>) for one wallet.

Primary source: the POAPin holdings export page, which holds the COMPLETE metadata of every POAP an address
holds, including POAPs from private drops (description, place, dates, supply, reservations, ...):

    https://poap.in/api/owners/<address>/export/holdings?limit=480        (paginated with nextCursor)

Optional extra source: a local copy of the POAP Archive SQLite (https://poaparchive.com/, `poap.sqlite`),
used only to add "mint number" and "distinct holders" for public drops. It does not contain private drops.

Usage:
    python3 scripts/build_data.py --fetch                              # download the holdings page, then build
    python3 scripts/build_data.py --holdings data/sources/poapin-holdings.json
    python3 scripts/build_data.py --holdings ... --db /path/to/poap.sqlite

Only the Python standard library is used (plus `cwebp` if installed, to shrink big PNG artwork).
"""
import argparse, json, os, re, shutil, sqlite3, subprocess, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone

HOLDINGS_URL = "https://poap.in/api/owners/{address}/export/holdings?{query}"
UA = {"User-Agent": "personal-poap-collection-builder/1.0 (builds my own POAP collection page)"}
ART_HOST = "https://media.poap.in/"
MAX_ART_BYTES = 20 * 1024 * 1024
ADDRESS = "0x64DEfa36Cd321A44ADDDad64414A9060D1D98599"  # luksgrin.eth


def get_json(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return json.loads(r.read())
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))


def fetch_holdings(address):
    """Download every page of the holdings export and merge them into one document."""
    merged, cursor = None, None
    while True:
        q = {"limit": "480"}
        if cursor:
            q["cursor"] = cursor
        page = get_json(HOLDINGS_URL.format(address=address.lower(), query=urllib.parse.urlencode(q)))
        if merged is None:
            merged = page
        else:
            merged["items"] += page["items"]
            seen = {d["dropId"] for d in merged["drops"]}
            merged["drops"] += [d for d in page["drops"] if d["dropId"] not in seen]
            merged["unavailableDropIds"] += page.get("unavailableDropIds", [])
        cursor = page.get("nextCursor")
        if not cursor:
            break
        time.sleep(1)
    merged["nextCursor"] = None
    return merged


COMPASS_URL = "https://public.compass.poap.tech/v1/graphql"


def compass_page(drop_id, offset, limit):
    """One page of a drop's tokens from POAP's public GraphQL service (it allows one query per request and
    silently caps the rows per response). Rows are ordered by mint time, then token id."""
    query = ("{ poaps(where:{drop_id:{_eq:%d}}, order_by:[{minted_on:asc},{id:asc}], limit:%d, offset:%d)"
             " { id minted_on collector_address } }" % (drop_id, limit, offset))
    body = json.dumps({"query": query}).encode()
    for attempt in range(4):
        try:
            req = urllib.request.Request(COMPASS_URL, data=body, headers={**UA, "content-type": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.loads(r.read())
            if "errors" in data:
                raise RuntimeError(data["errors"][0].get("message"))
            return [(p["id"], p["minted_on"], (p["collector_address"] or "").lower()) for p in data["data"]["poaps"]]
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))


def compass_row_cap(drop_id, expected):
    """Learn the server's per-response row cap using one drop with many tokens (None = no cap below `expected`)."""
    rows = compass_page(drop_id, 0, 10000)
    return None if len(rows) >= expected else len(rows)


def compass_tokens(drop_id, page):
    """Every token of a drop as (token_id, minted_on, owner_address), fetched page by page."""
    rows, offset = [], 0
    for _ in range(200):
        chunk = compass_page(drop_id, offset, page)
        rows += chunk
        if len(chunk) < page:
            break
        offset += len(chunk)
        time.sleep(0.4)
    return rows


def iso(ts):
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if ts else None


def sniff(data):
    """Image type from magic bytes, or None if it is not an image we accept."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def png_width(path):
    with open(path, "rb") as f:
        head = f.read(24)
    return int.from_bytes(head[16:20], "big") if head[:8] == b"\x89PNG\r\n\x1a\n" else None


def optimise(path, ext, max_px=640):
    """Convert a static PNG/JPEG to WebP with cwebp (shrinking anything wider than max_px). Returns the extension."""
    if ext not in ("png", "jpg") or not shutil.which("cwebp"):
        return ext
    out = path.rsplit(".", 1)[0] + ".webp"
    cmd = ["cwebp", "-quiet", "-q", "85", "-alpha_q", "90"]
    w = png_width(path) if ext == "png" else None
    if w and w > max_px:
        cmd += ["-resize", str(max_px), "0"]
    r = subprocess.run(cmd + [path, "-o", out], capture_output=True)
    if r.returncode == 0 and os.path.exists(out) and os.path.getsize(out) > 0:
        os.remove(path)
        return "webp"
    if os.path.exists(out):
        os.remove(out)
    return ext


def download_art(url, dest_base):
    if not url.startswith(ART_HOST):
        raise ValueError(f"refusing artwork URL outside {ART_HOST}: {url}")
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                data = r.read(MAX_ART_BYTES + 1)
            ext = sniff(data)
            if len(data) > MAX_ART_BYTES or ext is None:
                raise ValueError("unexpected artwork payload")
            path = f"{dest_base}.{ext}"
            with open(path, "wb") as f:
                f.write(data)
            return optimise(path, ext)
        except Exception:
            if attempt == 3:
                raise
            time.sleep(1.5 * (attempt + 1))


def existing_art(art_dir, did):
    for ext in ("webp", "png", "jpg", "gif"):
        p = os.path.join(art_dir, f"{did}.{ext}")
        if os.path.exists(p) and os.path.getsize(p) > 0:
            return f"art/{did}.{ext}"
    return None


def archive_extras(db_path, drop_ids, address):
    """mint order + distinct holders for public drops, from a local POAP Archive SQLite (read-only)."""
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    con.execute("create temp table my_drops(drop_id integer primary key)")
    con.executemany("insert into my_drops values (?)", [(i,) for i in drop_ids])
    sub = "select drop_id from my_drops"
    holders = {r[0]: r[1] for r in con.execute(
        f"select drop_id, count(distinct owner_address) from tokens where drop_id in ({sub}) group by drop_id")}
    order = {r[0]: r[1] for r in con.execute(
        "select poap_id, o from (select poap_id, owner_address, row_number() over "
        f"(partition by drop_id order by minted_on, poap_id) as o from tokens where drop_id in ({sub})) "
        "where lower(owner_address) = ?", (address.lower(),))}
    snap = {r[0]: r[1] for r in con.execute("select key, value from snapshot_metadata")}
    return holders, order, snap


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--holdings", help="holdings export JSON saved from the POAPin API")
    g.add_argument("--fetch", action="store_true", help="download the holdings export for --address now")
    ap.add_argument("--address", default=ADDRESS)
    ap.add_argument("--db", help="optional local poap.sqlite from poaparchive.com (mint order / holders)")
    ap.add_argument("--compass", action="store_true",
                    help="fill in mint number + holder count for drops the archive lacks (private drops) from POAP's public GraphQL")
    ap.add_argument("--ens", default="luksgrin.eth")
    ap.add_argument("--root", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    a = ap.parse_args()
    root = os.path.abspath(a.root)
    art_dir = os.path.join(root, "art")
    os.makedirs(art_dir, exist_ok=True)
    os.makedirs(os.path.join(root, "data", "sources"), exist_ok=True)

    if a.fetch:
        h = fetch_holdings(a.address)
        with open(os.path.join(root, "data", "sources", "poapin-holdings.json"), "w", encoding="utf-8") as f:
            json.dump(h, f, ensure_ascii=False)
        print("downloaded holdings export -> data/sources/poapin-holdings.json")
    else:
        with open(a.holdings, encoding="utf-8") as f:
            h = json.load(f)
    address = h.get("address") or a.address
    if h.get("schemaVersion") != "poapin-personal-holdings-page-v2" or h.get("nextCursor"):
        sys.exit("unexpected holdings document (wrong schema or still paginated)")
    items, drops = h["items"], {d["dropId"]: d for d in h["drops"]}
    missing = {i["dropId"] for i in items} - set(drops)
    if missing:
        sys.exit(f"{len(missing)} held drops have no metadata in the export: {sorted(missing)[:5]}")
    print(f"{len(items)} tokens, {len(drops)} drops for {address} (holdings {h.get('snapshotId')}, catalogue {h.get('catalogSnapshotId')})")

    holders, order, snap = ({}, {}, {})
    if a.db:
        holders, order, snap = archive_extras(a.db, sorted(drops), address)
        print(f"archive extras for {len(holders)} drops")

    compass_used = False
    if a.compass:
        mine = {i["dropId"]: i["poapId"] for i in items}
        need = [did for did in sorted(drops) if holders.get(did) is None]
        n_ok = n_skip = n_diff = 0
        biggest = max(need, key=lambda x: drops[x].get("tokenCount") or 0)
        cap = compass_row_cap(biggest, drops[biggest].get("tokenCount") or 1)
        page = cap or 1000
        print(f"asking POAP's public GraphQL about {len(need)} drops (server row cap: {cap or 'none seen'}; page size {page})...", flush=True)
        for k, did in enumerate(need, 1):
            if (drops[did].get("tokenCount") or 0) > 5000:      # too big to list politely; leave blank
                n_skip += 1
                continue
            rows = compass_tokens(did, page)
            if mine[did] not in [r[0] for r in rows]:
                n_skip += 1
                continue
            order[mine[did]] = [r[0] for r in rows].index(mine[did]) + 1      # mint number: by mint time, then id
            holders[did] = len({r[2] for r in rows if r[2]})                   # distinct current owners (addresses are not stored)
            if len(rows) != (drops[did].get("tokenCount") or len(rows)):
                n_diff += 1
            n_ok += 1
            time.sleep(0.4)
            if k % 50 == 0:
                print(f"  {k}/{len(need)}", flush=True)
        compass_used = True
        print(f"compass: filled {n_ok} drops, skipped {n_skip}; supply differs from the snapshot's tokenCount for {n_diff}")

    poaps, n_cdn, art_missing = [], 0, []
    for it in sorted(items, key=lambda t: (t["mintedOn"] or 0, t["poapId"]), reverse=True):
        did = it["dropId"]
        d = drops[did]
        country = (d.get("country") or "").strip() or None
        drop = {
            "drop_id": did, "fancy_id": d.get("fancyId"), "title": d.get("title"), "description": d.get("description"),
            "start_date": d.get("startDate"), "end_date": d.get("endDate"), "expiry_date": d.get("expiryDate"),
            "city": (d.get("city") or "").strip() or None, "country": country, "event_url": d.get("eventUrl"),
            "year": d.get("year"), "is_virtual": (1 if d.get("isVirtual") else 0) if d.get("isVirtual") is not None else None,
            "platform": d.get("platform"), "channel": d.get("channel"), "location_type": d.get("locationType"),
            "timezone": d.get("timezone"), "created_at": d.get("createdAt"), "featured_on": d.get("featuredOn"),
            "integrator_id": d.get("integratorId"), "image_url": d.get("imageUrl"), "has_artwork": d.get("hasArtwork"),
        }
        art = existing_art(art_dir, did)
        if art:
            ext = art.rsplit(".", 1)[1]
            if ext in ("png", "jpg"):
                art = f"art/{did}.{optimise(os.path.join(art_dir, f'{did}.{ext}'), ext)}"
        elif d.get("imageUrl"):
            try:
                ext = download_art(d["imageUrl"], os.path.join(art_dir, str(did)))
                art, n_cdn = f"art/{did}.{ext}", n_cdn + 1
                time.sleep(0.15)
            except Exception as e:
                art_missing.append((did, str(e)[:60]))
        poaps.append({
            "poap_id": it["poapId"], "source_uid": it["sourceUid"], "network": it["network"],
            "minted_on": it["mintedOn"], "minted_at": iso(it["mintedOn"]), "transfer_count": it["transferCount"],
            "drop_id": did, "is_private": bool(d.get("isPrivate")), "is_hidden": bool(d.get("isHidden")),
            "drop": drop,
            "email_reservations": {"total": d.get("reservationsTotal"), "minted": d.get("reservationsMinted"),
                                   "unminted": d.get("reservationsUnminted")},
            "stats": {"minted_supply": d.get("tokenCount"), "drop_transfer_count": d.get("dropTransferCount"),
                      "moments_uploaded": d.get("momentsUploaded"),
                      "distinct_holders": holders.get(did), "mint_order": order.get(it["poapId"])},
            "art": art,
        })

    snap_date = re.search(r"\d{4}-\d{2}-\d{2}", h.get("snapshotId") or "")
    out = {
        "owner": {"ens": a.ens, "address": address},
        "sources": {
            "holdings": {"name": "POAPin Archive holdings export", "url": "https://poap.in/",
                         "schema": h.get("schemaVersion"), "snapshot_id": h.get("snapshotId"),
                         "holdings_snapshot_at": f"{snap_date.group(0)}T00:00:00Z" if snap_date else None,
                         "catalog_snapshot": h.get("catalogSnapshotId")},
            "archive": ({"name": "POAP Archive", "url": "https://poaparchive.com/", "snapshot_at": snap.get("snapshot_at")}
                        if snap else None),
            "compass": ({"name": "POAP Compass (public GraphQL)", "url": COMPASS_URL,
                         "queried_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")} if compass_used else None),
        },
        "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(poaps),
        "poaps": poaps,
    }
    with open(os.path.join(root, "data", "poaps.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")
    with_desc = sum(1 for p in poaps if p["drop"]["description"])
    print(f"wrote data/poaps.json: {len(poaps)} POAPs, {with_desc} with a description, "
          f"{sum(1 for p in poaps if p['art'])} with artwork ({n_cdn} newly downloaded)")
    if art_missing:
        print("artwork FAILED for:", art_missing)


if __name__ == "__main__":
    sys.exit(main())
