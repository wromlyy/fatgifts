#!/usr/bin/env python3
"""
NFT -> MP4 for giveaways (sent to Telegram as a GIF via sendAnimation).
Renderer: rlottie (rlottie-python) + Pillow, frames go to ffmpeg through stdin (rawvideo rgb24),
nothing written to disk. No Chromium needed; fits 1 CPU (Colab / Bothost).
Output: H.264 yuv420p, 720x720, Lottie fps, full cycle (op-ip), no audio, crf 18, +faststart.
Backdrop: radial gradient from large.jpg colours (centre / corners), the Lottie in the centre, '#num' caption.

Usage: python3 nft_render.py <lottie.json> <large.jpg|-> <num> <out.mp4> [--size 720] [--crf 18]
Prints JSON {frames, fps, seconds, bytes, center, edge} to stdout.
"""
import json, os, subprocess, sys, time
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from rlottie_python import LottieAnimation


def arg(name, default):
    if name in sys.argv:
        i = sys.argv.index(name)
        return type(default)(sys.argv[i + 1])
    return default


def colours(poster_path):
    if not poster_path or poster_path == '-' or not os.path.exists(poster_path):
        return (70, 70, 80), (20, 20, 26)
    im = Image.open(poster_path).convert('RGB').resize((64, 64))
    px = im.load()
    def avg(points):
        r = g = b = 0
        for x, y in points:
            c = px[x, y]; r += c[0]; g += c[1]; b += c[2]
        n = len(points)
        return (r // n, g // n, b // n)
    corners = [(x, y) for x in (0, 1, 2, 61, 62, 63) for y in (0, 1, 2, 61, 62, 63)]
    ring = [(x, y) for x in range(6, 58) for y in (6, 7, 56, 57)]
    edge = avg(corners)
    centre = avg(ring)
    # The centre of the backdrop is lighter than the edges, as in Telegram's own gift cards
    centre = tuple(min(255, int(c * 1.35 + 18)) for c in centre)
    return centre, edge


def backdrop(size, centre, edge):
    small = 128
    bg = Image.new('RGB', (small, small))
    p = bg.load()
    c = small / 2
    maxd = (2 * c * c) ** 0.5
    for y in range(small):
        for x in range(small):
            t = min(1.0, (((x - c) ** 2 + (y - c) ** 2) ** 0.5) / maxd * 1.25)
            p[x, y] = tuple(int(centre[i] * (1 - t) + edge[i] * t) for i in range(3))
    return bg.resize((size, size), Image.BICUBIC).filter(ImageFilter.GaussianBlur(2))


def caption(img, text, size):
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', size // 18)
    except OSError:
        font = ImageFont.load_default()
    w = d.textlength(text, font=font)
    x, y = (size - w) / 2, size - size // 10
    d.text((x + 2, y + 2), text, font=font, fill=(0, 0, 0))
    d.text((x, y), text, font=font, fill=(255, 255, 255))


def main():
    lottie_path, poster_path, num, out = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
    size = arg('--size', 720)
    crf = arg('--crf', 18)
    size -= size % 2
    t0 = time.time()
    meta = json.load(open(lottie_path, encoding='utf8'))
    fps = float(meta.get('fr', 60)) or 60
    anim = LottieAnimation.from_file(lottie_path)
    # Ровно op-ip кадров: кадр op совпадает с первым, на повторе GIF он дал бы рывок.
    span = int(round(float(meta.get('op', 0)) - float(meta.get('ip', 0))))
    total = min(anim.lottie_animation_get_totalframe(), span) if span > 0 else anim.lottie_animation_get_totalframe()
    centre, edge = colours(poster_path)
    base = backdrop(size, centre, edge)
    gift = int(size * 0.78)
    off = ((size - gift) // 2, int(size * 0.06))
    cmd = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{size}x{size}', '-r', str(fps), '-i', '-',
           '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', str(crf), '-preset', 'slow', '-movflags', '+faststart', out]
    ff = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    try:
        for i in range(total):
            frame = anim.render_pillow_frame(frame_num=i, width=gift, height=gift).convert('RGBA')
            img = base.copy()
            img.paste(frame, off, frame)
            caption(img, f'#{num}', size)
            ff.stdin.write(img.tobytes())
    finally:
        ff.stdin.close()
    code = ff.wait()
    if code != 0:
        sys.exit(code)
    print(json.dumps({'frames': total, 'fps': fps, 'seconds': round(time.time() - t0, 1), 'bytes': os.path.getsize(out), 'center': centre, 'edge': edge}))


if __name__ == '__main__':
    main()
