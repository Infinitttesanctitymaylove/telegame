import argparse
import io
import json
import os
import time
import urllib.parse
import uuid
from pathlib import Path

import pandas as pd
import requests
from PIL import Image

CATALOG_XLSX = "GARAGE_CLUB_catalog_350_v1.0.xlsx"
SHEET_NAME = "Каталог 350"
OUT_DIR = Path("static/cars")
COMFY_URL = "http://127.0.0.1:8188"

RARITY_LIGHT = {
    "Common": "subtle cool white studio rim lighting",
    "Uncommon": "subtle emerald green neon rim lighting",
    "Rare": "vibrant electric blue neon rim lighting",
    "Epic": "dramatic purple neon rim lighting",
    "Legendary": "warm golden studio rim lighting",
    "Mythic": "intense crimson red neon rim lighting",
    "Secret": "holographic gold and indigo rim lighting",
}

NEGATIVE_SDXL = (
    "cropped car, cut off wheels, blurry, low quality, text, watermark, logo, "
    "license plate text, people, driver, street, trees, buildings, daylight sky, "
    "duplicate wheels, distorted proportions, cartoon sketch"
)


def build_prompt(brand: str, model: str, body_type: str, rarity: str) -> str:
    light = RARITY_LIGHT.get(rarity, "cool white studio rim lighting")
    return (
        f"3D game asset render of a {brand} {model} ({body_type}), "
        "exact front-left 3/4 view, entire car fully visible and centered with breathing room around wheels, "
        f"parked in a sleek dark matte showroom studio with glossy dark floor reflection, {light}, "
        "stylized realistic mobile racing game garage art style like CSR Racing and Asphalt, "
        "crisp body lines, clean reflections, no text, no watermark, blank license plate"
    )


def build_workflow(ckpt_name: str, prompt: str, mode: str, seed: int, width: int, height: int) -> dict:
    if mode == "flux":
        steps, cfg, sampler, scheduler, neg = 4, 1.0, "euler", "simple", ""
    else:
        steps, cfg, sampler, scheduler, neg = 22, 6.5, "dpmpp_2m", "karras", NEGATIVE_SDXL

    return {
        "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": ckpt_name},
        },
        "2": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": prompt, "clip": ["1", 1]},
        },
        "3": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": neg, "clip": ["1", 1]},
        },
        "4": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": width, "height": height, "batch_size": 1},
        },
        "5": {
            "class_type": "KSampler",
            "inputs": {
                "seed": seed,
                "steps": steps,
                "cfg": cfg,
                "sampler_name": sampler,
                "scheduler": scheduler,
                "denoise": 1.0,
                "model": ["1", 0],
                "positive": ["2", 0],
                "negative": ["3", 0],
                "latent_image": ["4", 0],
            },
        },
        "6": {
            "class_type": "VAEDecode",
            "inputs": {"samples": ["5", 0], "vae": ["1", 2]},
        },
        "7": {
            "class_type": "SaveImage",
            "inputs": {"filename_prefix": "garage_club_tmp", "images": ["6", 0]},
        },
    }


def get_available_checkpoints(session: requests.Session, base_url: str) -> list[str]:
    r = session.get(f"{base_url}/object_info/CheckpointLoaderSimple", timeout=10)
    r.raise_for_status()
    data = r.json()
    return data["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]


def run_prompt(session: requests.Session, base_url: str, workflow: dict) -> bytes:
    client_id = str(uuid.uuid4())
    r = session.post(
        f"{base_url}/prompt",
        json={"prompt": workflow, "client_id": client_id},
        timeout=30,
    )
    r.raise_for_status()
    prompt_id = r.json()["prompt_id"]

    while True:
        hist = session.get(f"{base_url}/history/{prompt_id}", timeout=15).json()
        if prompt_id in hist:
            outputs = hist[prompt_id].get("outputs", {})
            for node_out in outputs.values():
                images = node_out.get("images")
                if images:
                    info = images[0]
                    params = urllib.parse.urlencode(
                        {
                            "filename": info["filename"],
                            "subfolder": info.get("subfolder", ""),
                            "type": info.get("type", "output"),
                        }
                    )
                    img_resp = session.get(f"{base_url}/view?{params}", timeout=30)
                    img_resp.raise_for_status()
                    return img_resp.content
            raise RuntimeError("No output image in ComfyUI history")
        time.sleep(0.6)


def main():
    parser = argparse.ArgumentParser(description="Batch-render 3D game car cards via local ComfyUI API")
    parser.add_argument("--url", default=COMFY_URL, help="ComfyUI server URL")
    parser.add_argument("--checkpoint", default="", help="Exact checkpoint filename in ComfyUI")
    parser.add_argument("--mode", choices=["auto", "flux", "sdxl"], default="auto")
    parser.add_argument("--limit", type=int, default=5, help="Number of cars to render (0 = all 350)")
    parser.add_argument("--start", type=int, default=0, help="Start row index (0-based)")
    parser.add_argument("--files", nargs="*", help="Specific image_slug files to render")
    parser.add_argument("--seed", type=int, default=4201)
    parser.add_argument("--width", type=int, default=1024)
    parser.add_argument("--height", type=int, default=640)
    args = parser.parse_args()

    if not os.path.exists(CATALOG_XLSX):
        print(f"ERROR: {CATALOG_XLSX} not found.")
        return

    session = requests.Session()
    session.trust_env = False

    try:
        ckpts = get_available_checkpoints(session, args.url)
    except Exception as exc:
        print(f"ERROR: Cannot connect to ComfyUI at {args.url}: {exc}")
        print("Make sure ComfyUI Desktop is running.")
        return

    if not ckpts:
        print("ERROR: No checkpoints found in ComfyUI models/checkpoints folder.")
        return

    ckpt = args.checkpoint or ckpts[0]
    if ckpt not in ckpts:
        print(f"ERROR: Checkpoint '{ckpt}' not found. Available: {ckpts}")
        return

    mode = args.mode
    if mode == "auto":
        mode = "flux" if "flux" in ckpt.lower() else "sdxl"

    print(f"Using checkpoint: {ckpt} (mode={mode}, {args.width}x{args.height})")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    df = pd.read_excel(CATALOG_XLSX, sheet_name=SHEET_NAME)

    if args.files:
        wanted = set(args.files)
        df = df[df["image_slug"].astype(str).str.strip().isin(wanted)]
    else:
        df = df.iloc[args.start :]
        if args.limit > 0:
            df = df.iloc[: args.limit]

    total = len(df)
    for i, (_, row) in enumerate(df.iterrows(), 1):
        car_id = str(row["ID"]).strip()
        brand = str(row["Марка"]).strip()
        model = str(row["Модель / поколение"]).strip()
        body_type = str(row["Тип кузова"]).strip()
        rarity = str(row["Редкость"]).strip()
        slug = str(row["image_slug"]).strip()

        prompt = build_prompt(brand, model, body_type, rarity)
        wf = build_workflow(ckpt, prompt, mode, args.seed + i, args.width, args.height)

        t0 = time.time()
        try:
            png_bytes = run_prompt(session, args.url, wf)
            img = Image.open(io.BytesIO(png_bytes)).convert("RGB")
            img = img.resize((640, 400), Image.Resampling.LANCZOS)
            img.save(OUT_DIR / slug, format="WEBP", quality=86, method=4)
            dt = time.time() - t0
            print(f"[{i}/{total}] OK {car_id} {brand} {model} ({rarity}) -> {slug} [{dt:.1f}s]")
        except Exception as exc:
            print(f"[{i}/{total}] ERR {car_id} {brand} {model}: {exc}")


if __name__ == "__main__":
    main()
