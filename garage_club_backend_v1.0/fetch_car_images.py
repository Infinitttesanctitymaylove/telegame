import argparse
import io
import os
import re
import time
from pathlib import Path

import pandas as pd
import requests
from PIL import Image, ImageOps

CATALOG_XLSX = "GARAGE_CLUB_catalog_350_v1.0.xlsx"
SHEET_NAME = "Каталог 350"
OUT_DIR = Path("static/cars")
MISSING_LOG = Path("missing_cars.txt")

USER_AGENT = "GarageClubMiniApp/1.0 (https://github.com/garage-club; contact@garageclub.local)"

BAD_KEYWORDS = (
    "logo", "emblem", "badge", "interior", "cockpit", "dashboard",
    "engine", "wheel", "steering", "key", "diagram", "blueprint",
    "sketch", "map", "flag", "icon", "stub", "poster", "brochure",
)

WIKI_API = "https://en.wikipedia.org/w/api.php"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"


def clean_query(brand: str, model: str) -> str:
    text = f"{brand} {model}"
    text = re.sub(r"[()/]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def is_bad_filename(url_or_title: str) -> bool:
    low = url_or_title.lower()
    if low.endswith((".svg", ".svg.png", ".gif", ".pdf", ".ogg", ".webm")):
        return True
    return any(word in low for word in BAD_KEYWORDS)


def search_wikipedia_image(session: requests.Session, query: str) -> str | None:
    params = {
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrsearch": query,
        "gsrlimit": 5,
        "prop": "pageimages",
        "piprop": "thumbnail",
        "pithumbsize": 800,
    }
    r = session.get(WIKI_API, params=params, timeout=15)
    if r.status_code != 200:
        return None
    pages = r.json().get("query", {}).get("pages", {})
    if not pages:
        return None

    # Sort by search index so the most relevant article comes first
    ordered = sorted(pages.values(), key=lambda p: p.get("index", 999))
    for page in ordered:
        thumb = page.get("thumbnail", {}).get("source")
        if thumb and not is_bad_filename(thumb):
            return thumb
    return None


def search_commons_image(session: requests.Session, query: str) -> str | None:
    params = {
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrnamespace": 6,  # File: namespace
        "gsrsearch": f"{query} filetype:bitmap",
        "gsrlimit": 8,
        "prop": "imageinfo",
        "iiprop": "url|mime",
        "iiurlwidth": 800,
    }
    r = session.get(COMMONS_API, params=params, timeout=15)
    if r.status_code != 200:
        return None
    pages = r.json().get("query", {}).get("pages", {})
    if not pages:
        return None

    ordered = sorted(pages.values(), key=lambda p: p.get("index", 999))
    for page in ordered:
        title = page.get("title", "")
        if is_bad_filename(title):
            continue
        infos = page.get("imageinfo", [])
        if not infos:
            continue
        info = infos[0]
        mime = info.get("mime", "")
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            continue
        url = info.get("thumburl") or info.get("url")
        if url and not is_bad_filename(url):
            return url
    return None


def download_and_save_webp(session: requests.Session, url: str, dest: Path) -> bool:
    for attempt in range(3):
        r = session.get(url, timeout=20)
        if r.status_code == 429:
            time.sleep(2.5 * (attempt + 1))
            continue
        if r.status_code != 200:
            return False
        try:
            img = Image.open(io.BytesIO(r.content)).convert("RGB")
            img = ImageOps.fit(img, (640, 400), method=Image.Resampling.LANCZOS, centering=(0.5, 0.55))
            img.save(dest, format="WEBP", quality=82, method=4)
            return True
        except Exception:
            return False
    return False


def main():
    parser = argparse.ArgumentParser(description="Fetch car images from Wikipedia/Wikimedia Commons")
    parser.add_argument("--limit", type=int, default=0, help="Download only first N missing cars (0 = all)")
    parser.add_argument("--delay", type=float, default=0.35, help="Delay between requests in seconds")
    parser.add_argument("--no-proxy", action="store_true", help="Ignore system proxy env vars")
    args = parser.parse_args()

    if not os.path.exists(CATALOG_XLSX):
        print(f"ERROR: {CATALOG_XLSX} not found in current directory.")
        return

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    df = pd.read_excel(CATALOG_XLSX, sheet_name=SHEET_NAME)

    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})
    if args.no_proxy:
        session.trust_env = False

    total = len(df)
    ok_count = 0
    skipped = 0
    missing = []
    processed_now = 0

    for idx, row in df.iterrows():
        car_id = str(row["ID"]).strip()
        brand = str(row["Марка"]).strip()
        model = str(row["Модель / поколение"]).strip()
        slug = str(row["image_slug"]).strip()
        dest = OUT_DIR / slug

        if dest.exists() and dest.stat().st_size > 1000:
            skipped += 1
            continue

        if args.limit and processed_now >= args.limit:
            break
        processed_now += 1

        query = clean_query(brand, model)
        # Fallback simplified query (brand + first 2 words of model)
        short_model = " ".join(re.sub(r"[()/]", " ", model).split()[:2])
        short_query = f"{brand} {short_model}".strip()

        url = None
        try:
            url = search_wikipedia_image(session, query)
            if not url:
                url = search_commons_image(session, query)
            if not url and short_query != query:
                url = search_wikipedia_image(session, short_query)
            if not url and short_query != query:
                url = search_commons_image(session, short_query)
        except Exception as exc:
            print(f"[{idx + 1}/{total}] ERR {car_id} {brand} {model}: {exc}")

        if url and download_and_save_webp(session, url, dest):
            ok_count += 1
            print(f"[{idx + 1}/{total}] OK   {car_id} {brand} {model} -> {slug}")
        else:
            missing.append(f"{car_id}\t{brand} {model}\t{slug}")
            print(f"[{idx + 1}/{total}] MISS {car_id} {brand} {model}")

        time.sleep(args.delay)

    if missing:
        MISSING_LOG.write_text("\n".join(missing), encoding="utf-8")

    print("\n--- DONE ---")
    print(f"Downloaded: {ok_count} | Already existed: {skipped} | Missing: {len(missing)}")
    if missing:
        print(f"Missing list saved to: {MISSING_LOG}")


if __name__ == "__main__":
    main()
