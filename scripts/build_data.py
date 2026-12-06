#!/usr/bin/env python3
"""Build data/poaps.json and art/<drop_id>.webp for one wallet.

Sources (all public snapshots, none of them live wallet data):

  1. POAPin export  (required, --export)
     JSON exported from https://poap.in/address/<address> ("Download JSON").
     Lists every token held, INCLUDING POAPs from private drops, with basic
     metadata and an artwork URL.
  2. POAP Archive   (https://poaparchive.com/, optional but recommended)
     A ~15 GB ZIP with a SQLite database and one WebP per public drop. This
     script never downloads the whole ZIP: it reads the index and the single
     entries it needs with HTTP range requests (~0.6 GB for the database, then
     a few MB per badge). It adds description, supply and other fields for the
     public drops. The archive does not contain private drops at all.

Usage:
    python3 scripts/build_data.py --export path/to/poapin-export.json
    python3 scripts/build_data.py --export export.json --db path/to/poap.sqlite

Only the Python standard library is used.
"""
import argparse, io, json, os, shutil, sqlite3, subprocess, sys, tempfile, time, urllib.request, zipfile
from datetime import datetime, timezone

ZIP_URL = "https://downloads.poaparchive.com/archive.zip"
UA = {"User-Agent": "personal-poap-collection-builder/1.0 (builds my own POAP collection page)"}
ART_HOST = "https://media.poap.in/"
MAX_ART_BYTES = 20 * 1024 * 1024
ARCHIVE_FIELDS = ["fancy_id", "description", "year", "is_virtual", "platform", "channel",
                  "location_type", "timezone", "created_at"]


class HTTPRangeFile(io.RawIOBase):
    """Seekable read-only file backed by HTTP range requests (so zipfile can use it)."""

    def __init__(self, url, block=512 * 1024):
        self.url, self.block = url, block
        with urllib.request.urlopen(urllib.request.Request(url, method="HEAD", headers=UA), timeout=60) as r:
            self.size = int(r.headers["Content-Length"])
        self.pos, self._buf_start, self._buf, self.bytes_fetched = 0, 0, b"", 0

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def _fetch(self, start, end):
        end = min(end, self.size - 1)
        for attempt in range(5):
            try:
                req = urllib.request.Request(self.url, headers={**UA, "Range": f"bytes={start}-{end}"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    data = r.read()
                self.bytes_fetched += len(data)
                return data
            except Exception:
                if attempt == 4:
                    raise
                time.sleep(2 * (attempt + 1))

    def readinto(self, b):
        n = len(b)
        if self.pos >= self.size:
            return 0
        lo, hi = self._buf_start, self._buf_start + len(self._buf)
        if not (lo <= self.pos and self.pos + n <= hi):
            self._buf = self._fetch(self.pos, self.pos + max(n, self.block) - 1)
            self._buf_start = self.pos
        off = self.pos - self._buf_start
        chunk = self._buf[off:off + n]
        b[:len(chunk)] = chunk
        self.pos += len(chunk)
        return len(chunk)


def iso(ts):
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if ts else None


def sniff(data):
    """Return (extension, is_animated_possible) from magic bytes, or None if not an image we accept."""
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
    """Convert a static PNG/JPEG to WebP with cwebp, shrinking anything wider than max_px.
    Skipped if cwebp is missing (the original is kept). GIF/WebP files are kept as delivered.
    Returns the final extension."""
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
    """Fetch one artwork file from the POAPin media CDN (https + known host only).
    Writes <dest_base>.<ext> and returns the extension."""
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--export", required=True, help="POAPin address export JSON")
    ap.add_argument("--db", help="path to an already-downloaded poap.sqlite (otherwise downloaded)")
    ap.add_argument("--no-archive", action="store_true", help="skip POAP Archive (basic fields only)")
    ap.add_argument("--ens", default="luksgrin.eth")
    ap.add_argument("--root", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    a = ap.parse_args()
    root = os.path.abspath(a.root)
    art_dir = os.path.join(root, "art")
    os.makedirs(art_dir, exist_ok=True)
    os.makedirs(os.path.join(root, "data"), exist_ok=True)

    with open(a.export, encoding="utf-8") as f:
        exp = json.load(f)
    tokens = exp["tokens"]
    address = exp["queried_address"]
    print(f"{len(tokens)} tokens in export for {address}")

    # --- POAP Archive (extra fields + artwork for public drops) -----------------------------
    zip_names, z, rf, con, snap = set(), None, None, None, {}
    archive_drops, supply, order, emails = {}, {}, {}, {}
    if not a.no_archive:
        rf = HTTPRangeFile(ZIP_URL)
        z = zipfile.ZipFile(rf)
        zip_names = {i.filename for i in z.infolist()}
        db_path, tmp = a.db, None
        if not db_path:
            tmp = tempfile.mkdtemp(prefix="poap-db-")
            db_path = os.path.join(tmp, "poap.sqlite")
            print("downloading dist/poap.sqlite (~0.6 GB compressed)...", flush=True)
            with z.open("dist/poap.sqlite") as src, open(db_path, "wb") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        snap = {r["key"]: r["value"] for r in con.execute("select key, value from snapshot_metadata")}
        ids = sorted({t["drop_id"] for t in tokens})
        con.execute("create temp table my_drops(drop_id integer primary key)")
        con.executemany("insert into my_drops values (?)", [(i,) for i in ids])
        sub = "select drop_id from my_drops"
        archive_drops = {r["drop_id"]: dict(r) for r in con.execute(f"select * from drops where drop_id in ({sub})")}
        emails = {r["drop_id"]: dict(r) for r in con.execute(
            f"select * from email_reservation_stats where drop_id in ({sub})")}
        supply = {r["drop_id"]: (r["n"], r["holders"]) for r in con.execute(
            f"select drop_id, count(*) n, count(distinct owner_address) holders from tokens "
            f"where drop_id in ({sub}) group by drop_id")}
        order = {r["poap_id"]: r["o"] for r in con.execute(
            "select poap_id, o from (select poap_id, owner_address, row_number() over "
            f"(partition by drop_id order by minted_on, poap_id) as o from tokens where drop_id in ({sub})) "
            "where lower(owner_address) = ?", (address.lower(),))}
        print(f"archive knows {len(archive_drops)} of {len(ids)} drops")

    # --- assemble ----------------------------------------------------------------------------
    poaps, n_zip, n_cdn, art_missing = [], 0, 0, []
    for i, t in enumerate(sorted(tokens, key=lambda t: (t["minted_on"] or 0, t["poap_id"]), reverse=True), 1):
        did = t["drop_id"]
        drop = {
            "drop_id": did, "title": t.get("title"), "start_date": t.get("start_date"),
            "end_date": t.get("end_date"), "city": t.get("city"), "country": t.get("country"),
            "event_url": t.get("event_url"),
        }
        for k in ARCHIVE_FIELDS:
            drop[k] = None
        ad = archive_drops.get(did)
        if ad:
            for k in ARCHIVE_FIELDS:
                drop[k] = ad.get(k)
        if drop["year"] is None and drop["start_date"]:
            drop["year"] = int(drop["start_date"][:4])

        art = existing_art(art_dir, did)
        if art:
            ext = art.rsplit(".", 1)[1]
            if ext in ("png", "jpg"):  # downloaded by an earlier run before optimisation existed
                art = f"art/{did}.{optimise(os.path.join(art_dir, f'{did}.{ext}'), ext)}"
        elif f"dist/artwork/{did}.webp" in zip_names:
            with z.open(f"dist/artwork/{did}.webp") as src, open(os.path.join(art_dir, f"{did}.webp"), "wb") as dst:
                shutil.copyfileobj(src, dst)
            art, n_zip = f"art/{did}.webp", n_zip + 1
        elif t.get("artwork_url"):
            try:
                ext = download_art(t["artwork_url"], os.path.join(art_dir, str(did)))
                art, n_cdn = f"art/{did}.{ext}", n_cdn + 1
                time.sleep(0.15)
            except Exception as e:
                art_missing.append((did, str(e)[:60]))
        poaps.append({
            "poap_id": t["poap_id"], "source_uid": t["source_uid"], "network": t["network"],
            "minted_on": t["minted_on"], "minted_at": iso(t["minted_on"]),
            "transfer_count": t["transfer_count"], "drop_id": did,
            "is_private": bool(t.get("is_private")), "is_hidden": bool(t.get("is_hidden")),
            "drop": drop, "email_reservations": emails.get(did),
            "stats": {"minted_supply": supply.get(did, (None, None))[0],
                      "distinct_holders": supply.get(did, (None, None))[1],
                      "mint_order": order.get(t["poap_id"])},
            "art": art,
        })
        if i % 50 == 0:
            print(f"  {i}/{len(tokens)}", flush=True)

    out = {
        "owner": {"ens": a.ens, "address": address},
        "sources": {
            "holdings": {"name": "POAPin Archive export", "url": "https://poap.in/",
                         "schema": exp.get("schema_version"), "holdings_snapshot_at": exp.get("snapshot_at"),
                         "catalog_snapshot": exp.get("catalog_snapshot_id")},
            "archive": ({"name": "POAP Archive", "url": "https://poaparchive.com/",
                         "snapshot_at": snap.get("snapshot_at")} if snap else None),
        },
        "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(poaps),
        "poaps": poaps,
    }
    with open(os.path.join(root, "data", "poaps.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"wrote data/poaps.json: {len(poaps)} POAPs | artwork new: {n_zip} from archive zip, {n_cdn} from POAPin CDN"
          + (f" | archive bytes {rf.bytes_fetched/1e6:.0f} MB" if rf else ""))
    if art_missing:
        print("artwork FAILED for:", art_missing)
    if not a.db and not a.no_archive and "tmp" in dir():
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
