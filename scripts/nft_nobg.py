#!/usr/bin/env python3
"""
Убрать фон у картинки NFT-подарка (webp/jpg/png) → PNG с прозрачностью.

Берёт цвет с краёв и заливает связанные пиксели похожего цвета прозрачностью,
затем обрезает пустые поля. Без внешних сервисов — только Pillow.

Usage: python3 nft_nobg.py <input> <output.png> [--fuzz 35] [--pad 8]
Exit 0 on success, non-zero on failure. Prints JSON {w,h,cleared,bytes} to stdout.
"""
from __future__ import annotations

import json
import sys
from collections import deque
from pathlib import Path

from PIL import Image


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: nft_nobg.py <input> <output.png> [--fuzz 35] [--pad 8]", file=sys.stderr)
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    fuzz = 35
    pad = 8
    if "--fuzz" in sys.argv:
        fuzz = int(sys.argv[sys.argv.index("--fuzz") + 1])
    if "--pad" in sys.argv:
        pad = int(sys.argv[sys.argv.index("--pad") + 1])

    im = Image.open(src).convert("RGBA")
    w, h = im.size
    if w < 8 or h < 8:
        im.save(dst, "PNG")
        print(json.dumps({"w": w, "h": h, "cleared": 0, "bytes": Path(dst).stat().st_size}))
        return 0

    pix = im.load()
    # медиана цвета по углам 6×6
    samples: list[tuple[int, int, int]] = []
    for x in range(6):
        for y in range(6):
            for p in ((x, y), (w - 1 - x, y), (x, h - 1 - y), (w - 1 - x, h - 1 - y)):
                r, g, b, a = pix[p]
                if a > 200:
                    samples.append((r, g, b))
    if not samples:
        im.save(dst, "PNG")
        print(json.dumps({"w": w, "h": h, "cleared": 0, "bytes": Path(dst).stat().st_size}))
        return 0
    samples.sort()
    mid = samples[len(samples) // 2]
    tr, tg, tb = mid
    thr = max(8, fuzz) * 3

    def close(r: int, g: int, b: int) -> bool:
        return abs(r - tr) + abs(g - tg) + abs(b - tb) <= thr

    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def seed(x: int, y: int) -> None:
        i = y * w + x
        if visited[i]:
            return
        r, g, b, a = pix[x, y]
        if a < 16 or close(r, g, b):
            visited[i] = 1
            q.append((x, y))

    for x in range(w):
        seed(x, 0)
        seed(x, h - 1)
    for y in range(h):
        seed(0, y)
        seed(w - 1, y)

    cleared = 0
    while q:
        x, y = q.popleft()
        r, g, b, _a = pix[x, y]
        pix[x, y] = (r, g, b, 0)
        cleared += 1
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h and not visited[ny * w + nx]:
                rr, gg, bb, aa = pix[nx, ny]
                if aa < 16 or close(rr, gg, bb):
                    visited[ny * w + nx] = 1
                    q.append((nx, ny))

    bbox = im.getbbox()
    if bbox:
        l, t, r, b = bbox
        l = max(0, l - pad)
        t = max(0, t - pad)
        r = min(w, r + pad)
        b = min(h, b + pad)
        im = im.crop((l, t, r, b))

    # если почти ничего не сняли — сохраняем как есть (фон уже сложный)
    if cleared < (w * h) * 0.05:
        Image.open(src).convert("RGBA").save(dst, "PNG")
    else:
        im.save(dst, "PNG")
    print(json.dumps({"w": im.size[0], "h": im.size[1], "cleared": cleared, "bytes": Path(dst).stat().st_size, "bg": [tr, tg, tb]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
