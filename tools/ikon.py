"""Ritar appikonen i BLONDA-familjen (N1, samma som SEQ.3, SOUNDS och AMALGAMATE): vita staplar på svart, en gul.
Motivet: ljudet når upp till taket (den gula linjen). Körs från repots rot: python3 tools/ikon.py
Hela familjen ritas av tools/ikon.py i blonda-sounds."""
from PIL import Image, ImageDraw
V, G, K, W = (247, 247, 245), (255, 212, 0), (15, 15, 17), 78
FORM = [(152, 229, 872, 307, G)] + [(191 + i * 128.4 - W / 2, 358, 191 + i * 128.4 + W / 2, 358 + h, V) for i, h in enumerate((250, 430, 330, 480, 380, 280))]
def rita(mac):
    k = 4; N = 1024 * k; im = Image.new("RGBA", (N, N), (0, 0, 0, 0)); d = ImageDraw.Draw(im); m = 100 if mac else 0; s = (1024 - 2 * m) / 1024
    if mac: d.rounded_rectangle([v * k for v in (m, m, 1024 - m, 1024 - m)], 185 * k, fill=K)
    else: d.rectangle((0, 0, N, N), fill=K)
    for *r, f in FORM: d.rounded_rectangle([(m + v * s) * k for v in r], W / 2 * s * k, fill=f)
    return im.resize((1024, 1024), Image.LANCZOS)
rita(True).save("resurser/ikon.png"); rita(False).convert("RGB").save("resurser/ikon_ios.png")   # App Store tar inte emot genomskinliga ikoner för iOS
