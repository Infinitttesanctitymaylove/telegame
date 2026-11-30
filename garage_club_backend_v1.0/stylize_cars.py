import argparse
import io
import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter
from rembg import new_session, remove

CARS_DIR = Path("static/cars")
RAW_DIR = Path("static/cars_raw")
CANVAS_W, CANVAS_H = 640, 400


def stylize_rgb(rgb_img: Image.Image) -> Image.Image:
    # Smooth photographic noise while keeping body lines crisp
    try:
        import cv2

        arr = np.array(rgb_img)
        smooth = cv2.bilateralFilter(arr, d=7, sigmaColor=45, sigmaSpace=45)
        # Blend 70% smoothed + 30% original so badges/grilles stay legible
        blended = cv2.addWeighted(smooth, 0.7, arr, 0.3, 0)
        img = Image.fromarray(blended)
    except Exception:
        img = rgb_img.filter(ImageFilter.SMOOTH_MORE)

    img = ImageEnhance.Contrast(img).enhance(1.16)
    img = ImageEnhance.Color(img).enhance(1.22)
    img = ImageEnhance.Sharpness(img).enhance(1.35)
    return img


def make_contact_shadow(width: int, height: int, car_box: tuple[int, int, int, int]) -> Image.Image:
    x1, y1, x2, y2 = car_box
    car_w = x2 - x1
    car_h = y2 - y1

    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(shadow)

    pad_x = int(car_w * 0.06)
    sh_h = max(14, int(car_h * 0.16))
    cy = min(height - 14, y2 - int(sh_h * 0.25))
    ellipse_box = (
        max(8, x1 - pad_x),
        cy - sh_h // 2,
        min(width - 8, x2 + pad_x),
        cy + sh_h // 2,
    )
    draw.ellipse(ellipse_box, fill=(0, 0, 0, 145))
    return shadow.filter(ImageFilter.GaussianBlur(radius=12))


def process_one(src_path: Path, dst_path: Path, session) -> bool:
    raw_bytes = src_path.read_bytes()
    cutout_bytes = remove(raw_bytes, session=session)
    cutout = Image.open(io.BytesIO(cutout_bytes)).convert("RGBA")

    alpha = cutout.getchannel("A")
    # Clean faint halo pixels so edges look sharp on dark cards
    alpha_arr = np.array(alpha)
    alpha_arr = np.where(alpha_arr < 24, 0, alpha_arr).astype(np.uint8)
    alpha = Image.fromarray(alpha_arr)
    cutout.putalpha(alpha)

    bbox = alpha.getbbox()
    if not bbox:
        return False

    cropped = cutout.crop(bbox)
    rgb = stylize_rgb(cropped.convert("RGB"))
    cropped = Image.merge("RGBA", (*rgb.split(), cropped.getchannel("A")))

    # Fit nicely inside 640x400 with padding for shadow
    max_w = int(CANVAS_W * 0.86)
    max_h = int(CANVAS_H * 0.78)
    scale = min(max_w / cropped.width, max_h / cropped.height)
    new_w = max(1, int(cropped.width * scale))
    new_h = max(1, int(cropped.height * scale))
    resized = cropped.resize((new_w, new_h), Image.Resampling.LANCZOS)

    x1 = (CANVAS_W - new_w) // 2
    y1 = (CANVAS_H - new_h) // 2 + 8
    car_box = (x1, y1, x1 + new_w, y1 + new_h)

    canvas = make_contact_shadow(CANVAS_W, CANVAS_H, car_box)
    canvas.alpha_composite(resized, dest=(x1, y1))
    canvas.save(dst_path, format="WEBP", quality=86, method=4)
    return True


def restore_originals():
    if not RAW_DIR.exists():
        print("Backup folder static/cars_raw not found.")
        return
    restored = 0
    for f in RAW_DIR.glob("*.webp"):
        shutil.copy2(f, CARS_DIR / f.name)
        restored += 1
    print(f"Restored {restored} original images to {CARS_DIR}.")


def main():
    parser = argparse.ArgumentParser(description="Cut out and stylize car photos into game-like cards")
    parser.add_argument("--limit", type=int, default=10, help="Number of cars to process (0 = all)")
    parser.add_argument("--files", nargs="*", help="Specific filenames (e.g. car_001_toyota_corolla.webp)")
    parser.add_argument("--restore", action="store_true", help="Restore untouched originals from static/cars_raw")
    args = parser.parse_args()

    if args.restore:
        restore_originals()
        return

    if not CARS_DIR.exists():
        print(f"ERROR: {CARS_DIR} not found.")
        return

    RAW_DIR.mkdir(parents=True, exist_ok=True)

    if args.files:
        targets = [CARS_DIR / name for name in args.files if (CARS_DIR / name).exists()]
    else:
        targets = sorted(CARS_DIR.glob("*.webp"))
        if args.limit > 0:
            targets = targets[: args.limit]

    if not targets:
        print("No .webp files found to process.")
        return

    print(f"Loading rembg model (first run downloads ~176 MB u2net.onnx)...")
    session = new_session("u2net")

    ok = 0
    for idx, dst in enumerate(targets, 1):
        backup = RAW_DIR / dst.name
        if not backup.exists():
            shutil.copy2(dst, backup)

        try:
            if process_one(backup, dst, session):
                ok += 1
                print(f"[{idx}/{len(targets)}] OK   {dst.name}")
            else:
                print(f"[{idx}/{len(targets)}] SKIP {dst.name} (empty mask)")
        except Exception as exc:
            print(f"[{idx}/{len(targets)}] ERR  {dst.name}: {exc}")

    print(f"\nDone: {ok}/{len(targets)} stylized. Originals saved in {RAW_DIR}.")


if __name__ == "__main__":
    main()
