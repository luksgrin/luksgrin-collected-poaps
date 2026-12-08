#!/usr/bin/env python3
"""Build data/collections.json: the POAP collections curated by luksgrin.eth, plus stats for the drops he offered.

Source: POAP's public GraphQL service (Compass, no key needed). Collections handled (see COLLECTIONS):
  2832   luksgrin's web3 friends  -> the drops luksgrin RELEASED ("you've met luksgrin ..."); stats are computed for them
  2831   Secureum Bootcamp        -> drops luksgrin HOLDS
  21937  Cantina                  -> drops luksgrin HOLDS

For the offered drops the script pages through each drop's token list to count mints and distinct collectors.
Collector addresses are only used to count and are NEVER written to disk; luksgrin's own address is left out of
the "collectors" numbers. Missing artwork (a drop luksgrin does not hold) and collection logos go to art/.

Usage:  python3 scripts/build_collections.py
Only the Python standard library is used (plus `cwebp` if installed, via build_data.optimise).
"""
import json, os, sys, time, urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_data as bd  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COMPASS = "https://public.compass.poap.tech/v1/graphql"
OWNER = bd.ADDRESS.lower()
COLLECTIONS = {2832: "offered", 2831: "collected", 21937: "collected"}
# Animated badges luksgrin designed (repo luksgrin-made-poaps) -> the drop that uses the same artwork.
# Matched by comparing every frame of each GIF with the drop's artwork (RMS <= 2.3 on 48x48; other drops >= 42).
DESIGNED = {80038: "ETHGathering 2022", 125998: "ETHLisbon 2023", 111333: "ZKHack Lisbon 2023", 141589: "ETHBarcelona 2023",
            109691: "ETHPorto 2023", 143053: "DeFi Security Summit 2023", 117643: "ETH Tokyo 2023", 158760: "DevConnect 2023"}
ASSET_HOSTS = ("https://collections-assets.poap.xyz/", "https://assets.poap.xyz/", "https://media.poap.in/")


def gql(query):
    for attempt in range(4):
        try:
            req = urllib.request.Request(COMPASS, data=json.dumps({"query": query}).encode(),
                                         headers={**bd.UA, "content-type": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                out = json.load(r)
            if "errors" in out:
                raise RuntimeError(out["errors"])
            return out["data"]
        except Exception:
            if attempt == 3:
                raise
            time.sleep(1.5 * (attempt + 1))


def fetch_asset(url, dest_base):
    """Download an image (allowed hosts only), sniff it, shrink it, return the relative path."""
    if not url or not url.startswith(ASSET_HOSTS):
        return None
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=bd.UA), timeout=60) as r:
            data = r.read(bd.MAX_ART_BYTES + 1)
    except OSError as e:  # e.g. POAP's old collections-assets host no longer resolves
        print(f"warning: could not download {url}: {e}")
        return None
    ext = bd.sniff(data)
    if ext is None or len(data) > bd.MAX_ART_BYTES:
        return None
    os.makedirs(os.path.dirname(dest_base), exist_ok=True)
    path = f"{dest_base}.{ext}"
    with open(path, "wb") as f:
        f.write(data)
    ext = bd.optimise(path, ext, max_px=400)
    return os.path.relpath(f"{dest_base}.{ext}", ROOT)


def main():
    ids = ",".join(str(i) for i in COLLECTIONS)
    cols = gql("{ collections(where:{id:{_in:[%s]}}, order_by:{id:asc}) { id title description slug created_by year "
               "logo_image_url collections_items(order_by:{drop_id:asc}) { drop_id } } }" % ids)["collections"]
    drop_ids = sorted({it["drop_id"] for c in cols for it in c["collections_items"]})
    drops = {d["id"]: d for d in gql(
        "{ drops(where:{id:{_in:[%s]}}) { id name start_date end_date city country virtual private year image_url } }"
        % ",".join(map(str, drop_ids)))["drops"]}

    # artwork: reuse art/<id>.* when luksgrin holds the drop, otherwise download it
    art_dir = os.path.join(ROOT, "art")
    for did in drop_ids:
        if not bd.existing_art(art_dir, did):
            fetch_asset(drops[did]["image_url"], os.path.join(art_dir, str(did)))

    out_cols, out_drops = [], {}
    for c in cols:
        base = os.path.join(ROOT, "art", "collections", str(c["id"]))
        logo = next((os.path.relpath(f"{base}.{e}", ROOT) for e in ("webp", "png", "jpg", "gif") if os.path.exists(f"{base}.{e}")), None) \
            or fetch_asset(c["logo_image_url"], base)
        out_cols.append({"id": c["id"], "title": c["title"], "description": c["description"], "slug": c["slug"],
                         "created_by": c["created_by"], "year": c["year"], "role": COLLECTIONS[c["id"]],
                         "url": f"https://poap.in/collections/{c['id']}", "logo": logo,
                         "drop_ids": [it["drop_id"] for it in c["collections_items"]]})
    for did in drop_ids:
        d = drops[did]
        out_drops[str(did)] = {"drop_id": did, "title": d["name"], "start_date": d["start_date"], "end_date": d["end_date"],
                               "city": d["city"], "country": d["country"], "is_virtual": 1 if d["virtual"] else 0,
                               "is_private": bool(d["private"]), "art": bd.existing_art(art_dir, did)}

    # stats for the offered drops
    offered_ids = [i for c in out_cols if c["role"] == "offered" for i in c["drop_ids"]]
    per_drop, met = [], defaultdict(set)
    for did in offered_ids:
        rows, offset = [], 0
        while True:
            page = gql("{ poaps(where:{drop_id:{_eq:%d}}, order_by:[{minted_on:asc},{id:asc}], limit:100, offset:%d) "
                       "{ collector_address minted_on } }" % (did, offset))["poaps"]
            rows += page
            if len(page) < 100:
                break
            offset += 100
        others = [r for r in rows if (r["collector_address"] or "").lower() != OWNER]
        monthly = Counter(bd.iso(r["minted_on"])[:7] for r in others if r["minted_on"])
        for r in others:
            met[(r["collector_address"] or "").lower()].add(did)  # kept in memory only
        ts = [r["minted_on"] for r in others if r["minted_on"]]
        per_drop.append({"drop_id": did, "minted": len(rows), "minted_by_others": len(others),
                         "collectors": len({(r["collector_address"] or "").lower() for r in others}),
                         "first_minted_at": bd.iso(min(ts)) if ts else None, "last_minted_at": bd.iso(max(ts)) if ts else None,
                         "monthly": dict(sorted(monthly.items()))})
        print(f"drop {did}: {len(rows)} minted, {per_drop[-1]['collectors']} collectors besides luksgrin")
    hist = Counter(len(v) for v in met.values())
    offered = {"drops": per_drop,
               "summary": {"drops": len(per_drop), "total_minted_by_others": sum(p["minted_by_others"] for p in per_drop),
                           "distinct_collectors": len(met), "most_drops_met_by_one_person": max(hist) if hist else 0,
                           "met_histogram": {str(k): hist[k] for k in sorted(hist)}}}

    data = {"owner": {"ens": "luksgrin.eth", "address": bd.ADDRESS}, "built_at": bd.iso(int(time.time())),
            "source": {"name": "POAP Compass (public GraphQL)", "url": COMPASS},
            "collections": out_cols, "drops": out_drops, "offered": offered,
            "designed": [{"drop_id": k, "event": v} for k, v in sorted(DESIGNED.items())]}
    with open(os.path.join(ROOT, "data", "collections.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("wrote data/collections.json", offered["summary"])


if __name__ == "__main__":
    main()
