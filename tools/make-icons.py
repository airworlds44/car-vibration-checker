"""Draws the PNG icons to match app/icons/icon.svg. Needs Pillow. Run: python3 tools/make-icons.py"""
import math, os
from PIL import Image, ImageDraw
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'icons')
N = 2048  # draw large, then shrink

def draw(pad, corner, edge):
    img = Image.new('RGBA', (N, N), (0, 0, 0, 0)); d = ImageDraw.Draw(img); u = N / 512; k = (256 - pad) / 256; c = 256
    d.rounded_rectangle([0, 0, N - 1, N - 1], corner * u, fill='#0b4ea2')
    if edge: d.rounded_rectangle([16 * u, 16 * u, 496 * u, 496 * u], (corner - 12) * u, outline='white', width=int(12 * u))
    def ring(r, w): d.ellipse([(c - r - w / 2) * u, (c - r - w / 2) * u, (c + r + w / 2) * u, (c + r + w / 2) * u], outline='white', width=int(w * u))
    def line(pts, w):
        d.line([(x * u, y * u) for x, y in pts], fill='white', width=int(w * u), joint='curve')
        for x, y in pts: d.ellipse([(x - w / 2) * u, (y - w / 2) * u, (x + w / 2) * u, (y + w / 2) * u], fill='white')
    ring(136 * k, 34 * k); ring(24 * k, 14 * k)
    for i in range(5):
        a = i * 2 * math.pi / 5
        line([(c + 30 * k * math.sin(a), c - 30 * k * math.cos(a)), (c + 112 * k * math.sin(a), c - 112 * k * math.cos(a))], 18 * k)
    for s in (-1, 1):
        pts = []
        for j in range(161):
            t = j / 160; x = 176 + 2 * (1 - t) * t * 26; y = -62 + 124 * t
            pts.append((c + s * x * k, c + y * k))
        line(pts, 16 * k)
    return img

for name, size, args in [('icon-192', 192, (24, 96, True)), ('icon-512', 512, (24, 96, True)), ('icon-maskable-512', 512, (64, 0, False)), ('icon-180', 180, (40, 0, False))]:
    draw(*args).resize((size, size), Image.LANCZOS).save(os.path.join(OUT, name + '.png'), optimize=True)
