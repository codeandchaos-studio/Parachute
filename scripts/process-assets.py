import os
import shutil
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
UPLOADS = Path(r"C:\Users\Dharshan.V\.gemini\antigravity\brain\eab66234-0e80-4c17-8ebb-4019a862d3c5\.user_uploaded")
SRC_WORDMARK = UPLOADS / "media_1797850397638_147164bd.jpg"
SRC_SYMBOL = UPLOADS / "media_1797850397647_af5f1499.jpg"
SRC_LOCKUP = UPLOADS / "media_1797850397687_af87d9b6.jpg"
SRC_AVATARS = Path(r"j:\Lumora Island\crates\lumora-core\assets\avatars")

BRAND = ROOT / "assets" / "brand"
UI_BRAND = ROOT / "ui" / "public" / "brand"
UI_AVATARS = ROOT / "ui" / "public" / "avatars"
AVATARS_ARCHIVE = ROOT / "assets" / "avatars"

for d in (BRAND, UI_BRAND, UI_AVATARS, AVATARS_ARCHIVE):
    d.mkdir(parents=True, exist_ok=True)


def find_content_bbox(img: Image.Image, thresh: int = 242, sat_thresh: int = 12):
    rgb = img.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            mx = max(r, g, b)
            mn = min(r, g, b)
            if mx < thresh or (mx - mn) > sat_thresh:
                if x < min_x: min_x = x
                if y < min_y: min_y = y
                if x > max_x: max_x = x
                if y > max_y: max_y = y
    if max_x < min_x:
        return (0, 0, w, h)
    return (min_x, min_y, max_x + 1, max_y + 1)


def make_exterior_transparent(img: Image.Image, white_thresh: int = 238, sat_thresh: int = 16) -> Image.Image:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    visited = bytearray(w * h)
    q = deque()

    def is_bg(r, g, b):
        mx = max(r, g, b)
        mn = min(r, g, b)
        return mn >= white_thresh and (mx - mn) <= sat_thresh

    for x in range(w):
        for y in (0, h - 1):
            idx = y * w + x
            if not visited[idx] and is_bg(*px[x, y][:3]):
                visited[idx] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx] and is_bg(*px[x, y][:3]):
                visited[idx] = 1
                q.append((x, y))

    while q:
        x, y = q.popleft()
        r, g, b, _ = px[x, y]
        px[x, y] = (r, g, b, 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    nr, ng, nb, _ = px[nx, ny]
                    if is_bg(nr, ng, nb):
                        visited[idx] = 1
                        q.append((nx, ny))

    # Feather 1px fringe around exterior transparent pixels for smooth curves
    to_soften = []
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if px[x, y][3] == 0:
                continue
            r, g, b, a = px[x, y]
            mx = max(r, g, b)
            mn = min(r, g, b)
            if mn >= 220 and (mx - mn) <= 24:
                if (px[x - 1, y][3] == 0 or px[x + 1, y][3] == 0 or
                        px[x, y - 1][3] == 0 or px[x, y + 1][3] == 0):
                    alpha = int(max(0, min(255, (242 - mn) * 10)))
                    to_soften.append((x, y, r, g, b, alpha))
    for x, y, r, g, b, alpha in to_soften:
        px[x, y] = (r, g, b, alpha)
    return rgba


def process_symbol():
    src = Image.open(SRC_SYMBOL).convert("RGB")
    w, h = src.size
    # Detect the pure squircle bounds using rows/columns that have strong purple presence
    px = src.load()
    row_counts = [0] * h
    col_counts = [0] * w
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            # Actual squircle pixels have meaningful saturation or darker tone than background/shadow
            if (b - r) > 10 or max(r, g, b) < 210:
                row_counts[y] += 1
                col_counts[x] += 1
    y_min = next(i for i, c in enumerate(row_counts) if c > 25)
    y_max = h - 1 - next(i for i, c in enumerate(reversed(row_counts)) if c > 25)
    x_min = next(i for i, c in enumerate(col_counts) if c > 25)
    x_max = w - 1 - next(i for i, c in enumerate(reversed(col_counts)) if c > 25)

    # Expand 2px only and make square centered on squircle
    cw = x_max - x_min + 1
    ch = y_max - y_min + 1
    side = max(cw, ch)
    cx = (x_min + x_max) / 2.0
    cy = (y_min + y_max) / 2.0
    half = side / 2.0 + 4
    box = (
        max(0, int(round(cx - half))),
        max(0, int(round(cy - half))),
        min(w, int(round(cx + half))),
        min(h, int(round(cy + half))),
    )
    cropped = src.crop(box)
    # Apply clean smooth rounded-squircle alpha mask so corners are spotless and zero cast shadow remains
    rgba = cropped.convert("RGBA")
    from PIL import ImageDraw
    mask = Image.new("L", rgba.size, 0)
    draw = ImageDraw.Draw(mask)
    mw, mh = rgba.size
    radius = int(round(min(mw, mh) * 0.255))
    draw.rounded_rectangle([2, 2, mw - 3, mh - 3], radius=radius, fill=255)
    rgba.putalpha(mask)

    # Fill 96% of 512x512 canvas so favicon, taskbar, installer, and uninstaller look large and sharp
    canvas = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    scaled = rgba.resize((492, 492), Image.Resampling.LANCZOS)
    canvas.paste(scaled, (10, 10), scaled)

    canvas.save(BRAND / "parachute-symbol.png", "PNG")
    canvas.resize((256, 256), Image.Resampling.LANCZOS).save(BRAND / "parachute-256.png", "PNG")
    canvas.resize((256, 256), Image.Resampling.LANCZOS).save(UI_BRAND / "symbol.png", "PNG")
    canvas.resize((64, 64), Image.Resampling.LANCZOS).save(ROOT / "ui" / "public" / "favicon.png", "PNG")

    # Multi-resolution ICO
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    canvas.save(BRAND / "parachute.ico", format="ICO", sizes=sizes)

    # Android mipmaps (large crisp symbol filling launcher frame cleanly)
    mipmaps = {
        "mipmap-mdpi": 48,
        "mipmap-hdpi": 72,
        "mipmap-xhdpi": 96,
        "mipmap-xxhdpi": 144,
        "mipmap-xxxhdpi": 192,
    }
    for folder, sz in mipmaps.items():
        d = ROOT / "android" / "app" / "src" / "main" / "res" / folder
        d.mkdir(parents=True, exist_ok=True)
        resized = canvas.resize((sz, sz), Image.Resampling.LANCZOS)
        resized.save(d / "ic_launcher.png", "PNG")
        resized.save(d / "ic_launcher_round.png", "PNG")
    print("Processed symbol icon, ICO, favicon, and Android mipmaps.")


def process_wordmark():
    src = Image.open(SRC_WORDMARK).convert("RGB")
    box = find_content_bbox(src, thresh=240, sat_thresh=14)
    pad = 14
    box = (
        max(0, box[0] - pad),
        max(0, box[1] - pad),
        min(src.width, box[2] + pad),
        min(src.height, box[3] + pad),
    )
    cropped = src.crop(box)
    # Convert near-white background to alpha cleanly while keeping purple/white highlights rich
    rgba = cropped.convert("RGBA")
    px = rgba.load()
    for y in range(rgba.height):
        for x in range(rgba.width):
            r, g, b, _ = px[x, y]
            mx, mn = max(r, g, b), min(r, g, b)
            sat = mx - mn
            if mn >= 244 and sat <= 10:
                px[x, y] = (r, g, b, 0)
            elif mn >= 224 and sat <= 20:
                a = int(max(0, min(255, (246 - mn) * 11)))
                px[x, y] = (r, g, b, a)
    target_w = 960
    target_h = int(round(rgba.height * (target_w / rgba.width)))
    resized = rgba.resize((target_w, target_h), Image.Resampling.LANCZOS)
    resized.save(BRAND / "parachute-wordmark.png", "PNG")
    resized.save(UI_BRAND / "wordmark.png", "PNG")
    print("Processed wordmark logo.")


def process_lockup():
    src = Image.open(SRC_LOCKUP).convert("RGB")
    box = find_content_bbox(src, thresh=240, sat_thresh=14)
    pad = 18
    box = (
        max(0, box[0] - pad),
        max(0, box[1] - pad),
        min(src.width, box[2] + pad),
        min(src.height, box[3] + pad),
    )
    cropped = src.crop(box)
    # Keep a clean spotless white card version for README + transparent version for app headers
    target_w = 1100
    target_h = int(round(cropped.height * (target_w / cropped.width)))
    cropped.resize((target_w, target_h), Image.Resampling.LANCZOS).save(BRAND / "parachute-lockup.png", "PNG")

    rgba = make_exterior_transparent(cropped, white_thresh=244, sat_thresh=10)
    rgba.resize((target_w, target_h), Image.Resampling.LANCZOS).save(UI_BRAND / "lockup.png", "PNG")
    print("Processed combined lockup logo.")


def copy_avatars():
    count = 0
    for f in sorted(SRC_AVATARS.glob("*.png")):
        shutil.copy2(f, AVATARS_ARCHIVE / f.name)
        shutil.copy2(f, UI_AVATARS / f.name)
        count += 1
    print(f"Copied {count} avatars to assets/avatars and ui/public/avatars.")


if __name__ == "__main__":
    process_symbol()
    process_wordmark()
    process_lockup()
    copy_avatars()
