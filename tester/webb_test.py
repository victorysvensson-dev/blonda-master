#!/usr/bin/env python3
"""Testar webbversionen i Chrome (Playwright): filen läses exakt, mätarna visar rätt, kedjan hörs,
exporten är rätt ljud. Skärmdumpar till dist/skärmdumpar/.   python3 tester/webb_test.py [dist/web]"""
import http.server, os, socketserver, struct, sys, threading, math, tempfile
import numpy as np
from playwright.sync_api import sync_playwright

ROT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROT, "dist/web"))
UT = os.path.join(ROT, "dist/skärmdumpar"); os.makedirs(UT, exist_ok=True)
TMP = tempfile.mkdtemp()

def skriv_wav(path, x, fs, bits):
    n, ch = x.shape
    if bits == 24:
        q = np.clip(np.round(x * 8388608), -8388608, 8388607).astype("<i4")
        data = q.reshape(-1, 1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    else:
        data = np.clip(np.round(x * 32768), -32768, 32767).astype("<i2").tobytes()
    bps = bits // 8
    with open(path, "wb") as f:
        f.write(b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, ch, fs, fs * ch * bps, ch * bps, bits) + b"data" + struct.pack("<I", len(data)) + data)

def las_wav(path):
    b = open(path, "rb").read()
    assert b[:4] == b"RIFF" and b[8:12] == b"WAVE"
    tag, ch, fs, _, _, bits = struct.unpack("<HHIIHH", b[20:36])
    assert b[36:40] == b"data"
    n = struct.unpack("<I", b[40:44])[0]
    raw = np.frombuffer(b[44:44 + n], dtype=np.uint8)
    if bits == 24:
        r = raw.reshape(-1, 3).astype(np.int32)
        v = (r[:, 0] | (r[:, 1] << 8) | (r[:, 2] << 16)); v = np.where(v >= 1 << 23, v - (1 << 24), v) / 8388608.0
    else:
        v = np.frombuffer(b[44:44 + n], dtype="<i2") / 32768.0
    return v.reshape(-1, ch), fs, bits, tag

FS = 48000
t = np.arange(FS * 12) / FS
ton = 10 ** (-20 / 20) * np.sin(2 * np.pi * 1000 * t)
skriv_wav(f"{TMP}/Ton 1k -20.wav", np.stack([ton, ton], 1), FS, 24)
rng = np.random.default_rng(3)
mus = 0.25 * np.sin(2 * np.pi * 55 * t) + 0.12 * np.sin(2 * np.pi * 440 * t) * (1 + np.sin(2 * np.pi * 2 * t)) + 0.05 * rng.standard_normal(len(t))
skriv_wav(f"{TMP}/Musik 44k.wav", np.stack([mus, 0.8 * mus + 0.03 * rng.standard_normal(len(t))], 1)[: 44100 * 8], 44100, 16)

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=WEB, **k)
    def log_message(s, *a): pass
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript"}
srv = socketserver.TCPServer(("127.0.0.1", 0), H); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{port}/index.html"

fel = []
def krav(c, msg):
    print(("OK   " if c else "FEL  ") + msg)
    if not c: fel.append(msg)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2, accept_downloads=True, color_scheme="light")
    pg = ctx.new_page()
    logs = []
    pg.on("console", lambda m: logs.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: logs.append(f"pageerror: {e}"))
    pg.goto(URL); pg.wait_for_timeout(800)
    V = open(os.path.join(ROT, "VERSION")).read().strip()
    krav(pg.evaluate("__master.S.version") == V, f"versionen syns ({V})")
    krav(len(pg.evaluate("__master.S.defs")) == 11, "pluggarnas rattar kommer från ljudkärnan (tio pluggar)")
    pg.screenshot(path=f"{UT}/01_tom.png")

    pg.evaluate("__master.S.spar.autoIn = 'OFF'")   # testerna nedan utgår från den enkla kedjan; AUTO vid inläsning testas sist
    with pg.expect_file_chooser() as fc: pg.click("#add")
    fc.value.set_files([f"{TMP}/Ton 1k -20.wav", f"{TMP}/Musik 44k.wav"])
    pg.wait_for_function("__master.S.cur && __master.S.cur.ok", timeout=20000)
    c = pg.evaluate("({fs: __master.S.cur.fs, n: __master.S.cur.n, bits: __master.S.cur.bits, o: __master.S.cur.orig, mods: __master.S.cur.mods.map(m => m.typ)})")
    krav(c["fs"] == 48000 and c["n"] == FS * 12 and c["bits"] == 24, f"WAV läses exakt: {c['fs']} Hz, {c['n']} sampel, {c['bits']} bitar")
    krav(abs(c["o"]["lufs"] + 20.0) < 0.1 and abs(c["o"]["tp"] + 20.0) < 0.1, f"originalet mäts: {c['o']['lufs']:.2f} LUFS, {c['o']['tp']:.2f} dBTP (ska vara -20,0 och -20,0)")
    krav(c["mods"] == [1, 4], "ny låt får kedjan EQ + LIMITER")
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done'", timeout=20000)
    f = pg.evaluate("__master.S.full")
    krav(abs(f["lufs"] + 20.0) < 0.1, f"orörd kedja: mastern mäter som originalet ({f['lufs']:.2f} LUFS)")

    # spela
    pg.evaluate("Bridge.send({t:'loop', a:0, b:__master.S.cur.n})")   # tonen går runt, så att mätningarna nedan hinner klart
    pg.click("#play"); pg.wait_for_timeout(4500)
    m = pg.evaluate("Array.from(__master.S.m.v)")
    krav(m[1] == 1 and m[0] > FS * 3, f"uppspelningen går (läge {m[0] / FS:.1f} s)")
    krav(abs(m[2] + 20) < 0.2 and abs(m[3] + 20) < 0.2, f"mätarna medan det spelar: M {m[2]:.2f}, S {m[3]:.2f} LUFS")
    krav(abs(m[7] + 20) < 0.1 and abs(m[10] - 1) < 0.01, f"sann topp {m[7]:.2f} dBTP, korrelation {m[10]:.2f}")
    sp = pg.evaluate("Array.from(__master.S.m.spec)")
    bast = int(np.argmax(sp)); fb = 20 * 1000 ** ((bast + 0.5) / len(sp))
    krav(900 < fb < 1100, f"spektrum: toppen ligger vid {fb:.0f} Hz")
    pg.screenshot(path=f"{UT}/02_spelar_ton.png")

    # TAK: +6 dB in -> mastern 6 dB starkare, i hela-låten-analysen och i ljudet
    pg.evaluate("(() => { const t = __master.S.cur, m = t.mods[1]; m.p[0] = 6; Bridge.send({t:'p', s:m.plats, i:0, v:6}); })()")
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done' && Math.abs(__master.S.full.lufs + 14) < 0.2", timeout=20000)
    f = pg.evaluate("__master.S.full")
    krav(abs(f["lufs"] + 14.0) < 0.1 and abs(f["tp"] + 14.0) < 0.1, f"TAK +6 dB: hela mastern {f['lufs']:.2f} LUFS, {f['tp']:.2f} dBTP")
    pk = pg.evaluate("({m: Math.max(...__master.S.full.peaks), o: Math.max(...__master.S.cur.peaks)})")
    krav(abs(pk["o"] - 0.1) < 0.002 and abs(pk["m"] - 0.2) < 0.004, f"vågformen visar mastern bredvid originalet: topp {pk['o']:.3f} blir {pk['m']:.3f} med +6 dB")
    pg.wait_for_timeout(3600)
    m = pg.evaluate("Array.from(__master.S.m.v)")
    krav(abs(m[3] + 14) < 0.3 and abs(m[11] + 6) < 0.3, f"LEVEL MATCH: mätaren visar {m[3]:.2f} LUFS, lyssningen sänks {m[11]:.2f} dB")
    pg.click("#ab button[data-v='1']"); pg.wait_for_timeout(3600)
    m = pg.evaluate("Array.from(__master.S.m.v)")
    krav(abs(m[3] + 20) < 0.3 and abs(m[11]) < 0.3, f"ORIGINAL: mätaren visar {m[3]:.2f} LUFS, ingen sänkning ({m[11]:.2f} dB)")
    pg.click("#ab button[data-v='0']")

    # export 24 bitar
    with pg.expect_download(timeout=30000) as dl: pg.click("#exp")
    ut = f"{TMP}/ut24.wav"; dl.value.save_as(ut)
    krav(dl.value.suggested_filename == "Ton 1k -20_MASTER.wav", f"exporten heter {dl.value.suggested_filename}")
    x, fs2, bits2, tag = las_wav(ut)
    vant = np.stack([ton, ton], 1) * 10 ** (6 / 20)
    d = float(np.max(np.abs(x[2000:] - vant[2000:])))
    krav(fs2 == FS and bits2 == 24 and tag == 1 and x.shape == vant.shape, f"exporten: {fs2} Hz, {bits2} bitar, {x.shape[0]} sampel (lika lång som originalet)")
    krav(d < 2e-6, f"exporten är originalet + 6 dB, i takt, sampel för sampel (största skillnad {d:.1e})")
    pg.wait_for_timeout(300)

    # TON: handtag och kurva
    pg.click("#kedja .pl8:nth-child(1)"); pg.wait_for_timeout(200)
    pg.evaluate("(() => { const m = __master.S.cur.mods[0]; m.p[7] = 6; Bridge.send({t:'p', s:m.plats, i:7, v:6}); })()")
    pg.click("#kedja .pl8:nth-child(1)"); pg.wait_for_timeout(500)
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done' && Math.abs(__master.S.full.lufs + 8) < 0.3", timeout=20000)
    krav(True, "TON +6 dB vid 1 kHz ovanpå TAK +6 dB: mastern -8 LUFS")
    pg.screenshot(path=f"{UT}/03_ton.png")
    # kedjan har åtta lägen: ny låt har EQ i läge 1 och LIMITER längst till höger, i läge 8
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.pos).join()") == "0,7", "ny låt: EQ i läge 1 och LIMITER i läge 8, tomt emellan")
    pg.click("#kedja .pl8.ny"); pg.wait_for_timeout(150); pg.screenshot(path=f"{UT}/04_meny.png")
    pg.click("#meny button:has-text('COMPRESSOR') >> nth=0"); pg.wait_for_timeout(300)
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ + '@' + m.pos).join()") == "1@0,2@1,4@7", "COMPRESSOR läggs i det första tomma läget (2)")
    # dra en modul till ett tomt läge, och till ett upptaget (då byter de plats)
    def dra(fran, till):
        a = pg.locator(f"#kedja .pl8:nth-child({fran})").bounding_box(); b = pg.locator(f"#kedja .pl8:nth-child({till})").bounding_box()
        pg.mouse.move(a["x"] + a["width"] / 2, a["y"] + a["height"] / 2); pg.mouse.down()
        pg.mouse.move(a["x"] + a["width"] / 2 + 20, a["y"] + a["height"] / 2, steps=3); pg.mouse.move(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2, steps=8)
        pg.wait_for_timeout(80); pg.screenshot(path=f"{UT}/04b_drar.png") if till == 5 else None
        pg.mouse.up(); pg.wait_for_timeout(250)
    dra(2, 5)
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ + '@' + m.pos).join()") == "1@0,2@4,4@7", "dra COMPRESSOR till det tomma läget 5: den står där, med tomt före och efter")
    dra(8, 5)
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ + '@' + m.pos).join()") == "1@0,4@4,2@7", "dra LIMITER till det upptagna läget 5: de byter plats")
    dra(5, 8)
    pg.click("#kedja .pl8:nth-child(5)"); pg.wait_for_timeout(150)
    pg.click(".ph .ikn:nth-of-type(2)"); pg.wait_for_timeout(200)   # pilen: ett läge tidigare
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ + '@' + m.pos).join()") == "1@0,2@3,4@7", "pilen flyttar COMPRESSOR ett läge åt vänster")
    pg.wait_for_timeout(1500); pg.screenshot(path=f"{UT}/05_tryck.png")
    pg.click("#kedja .pl8:nth-child(8)"); pg.wait_for_timeout(1200); pg.screenshot(path=f"{UT}/06_tak.png")

    # andra låten: 44,1 kHz, 16 bitar; sparad kedja per låt
    pg.click("#lista .lat:nth-child(2)")
    pg.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.fs === 44100", timeout=20000)
    c = pg.evaluate("({n: __master.S.cur.n, bits: __master.S.cur.bits, mods: __master.S.cur.mods.map(m => m.typ).join()})")
    krav(c["n"] == 44100 * 8 and c["bits"] == 16 and c["mods"] == "1,4", f"låt två: 44,1 kHz, {c['bits']} bitar, egen kedja ({c['mods']})")
    pg.click("#play"); pg.wait_for_timeout(2500)
    m = pg.evaluate("Array.from(__master.S.m.v)")
    krav(m[1] == 1 and m[0] > 44100, "uppspelningen går i 44,1 kHz")
    pg.click("#tema"); pg.wait_for_timeout(700); pg.screenshot(path=f"{UT}/07_mork_musik.png")
    # export 16 bitar med dither
    pg.click("#fil"); pg.click("#meny button:has-text('16 BIT')")
    with pg.expect_download(timeout=30000) as dl: pg.click("#exp")
    ut = f"{TMP}/ut16.wav"; dl.value.save_as(ut)
    x, fs2, bits2, tag = las_wav(ut)
    orig, _, _, _ = las_wav(f"{TMP}/Musik 44k.wav")
    e = (x - orig) * 32768
    krav(fs2 == 44100 and bits2 == 16 and x.shape == orig.shape, f"export 16 bitar: {fs2} Hz, {x.shape[0]} sampel")
    krav(abs(float(np.sqrt(np.mean(e ** 2))) - 0.5) < 0.05 and float(np.max(np.abs(e))) <= 1.01, f"16 bitar: orörd kedja + dither, felet {float(np.sqrt(np.mean(e ** 2))):.3f} steg effektivt (TPDF: 0,5)")
    # toning vid export: FADE GENTLE tonar in 0,1 s och ut 2 s i den exporterade filen, resten är orört
    pg.click("#fil"); pg.wait_for_timeout(150); pg.screenshot(path=f"{UT}/07b_filmeny.png"); pg.click("#meny button:has-text('FADE GENTLE')")
    with pg.expect_download(timeout=30000) as dl: pg.click("#exp")
    utf = f"{TMP}/utfade.wav"; dl.value.save_as(utf)
    xf, fsf, _, _ = las_wav(utf)
    nf = xf.shape[0]; a1, b1 = int(0.1 * fsf), int(2 * fsf)
    mitt = slice(a1 + 10, nf - b1 - 10)
    rms = lambda v: float(np.sqrt(np.mean(v.astype(np.float64) ** 2)))
    krav(pg.inner_text("#fil") == "16 BIT \u00b7 FADE" and xf.shape == x.shape and float(np.max(np.abs(xf[:3]))) < 2 / 32768 and float(np.max(np.abs(xf[-3:]))) < 2 / 32768
         and float(np.max(np.abs(xf[mitt] - x[mitt]))) <= 2.01 / 32768 and rms(xf[nf - b1 // 4:]) < 0.25 * rms(x[nf - b1 // 4:]) and 0.3 * rms(x[nf - b1:nf - b1 // 2]) < rms(xf[nf - b1:nf - b1 // 2]) < rms(x[nf - b1:nf - b1 // 2]),
         f"FADE GENTLE: filen börjar och slutar på noll, tonar ut över 2 s, och mitten är orörd ({nf / fsf:.1f} s)")
    pg.click("#fil"); pg.wait_for_timeout(150); pg.click("#meny button:has-text('FADE OFF')")
    krav(pg.inner_text("#fil") == "16 BIT", "FADE OFF: toningen stängs av igen")
    # samplingsfrekvens vid export: låten är 44,1 kHz, filen ska bli 48 kHz, lika lång i tid, lika stark och under taket
    pg.click("#fil"); pg.wait_for_timeout(150); pg.click("#meny button:has-text('48 KHZ')")
    with pg.expect_download(timeout=120000) as dl: pg.click("#exp")
    utr = f"{TMP}/utrate.wav"; dl.value.save_as(utr)
    xr, fsr, _, _ = las_wav(utr)
    def lufs_ungefar(v, f):   # grov jämförelse av ljudstyrka: effektvärdet i dB (samma signal i två frekvenser ska ge samma)
        return 20 * np.log10(max(1e-9, float(np.sqrt(np.mean(v.astype(np.float64) ** 2)))))
    krav(pg.inner_text("#fil") == "16 BIT \u00b7 48" and fsf == 44100 and fsr == 48000 and abs(xr.shape[0] - round(x.shape[0] * 48000 / 44100)) <= 1
         and abs(lufs_ungefar(xr, fsr) - lufs_ungefar(x, fsf)) < 0.3 and float(np.max(np.abs(xr))) <= 10 ** (-0.9 / 20),
         f"RATE 48: en låt i 44,1 kHz exporteras i 48 kHz, lika lång i tid, lika stark ({lufs_ungefar(xr, fsr) - lufs_ungefar(x, fsf):+.2f} dB) och under taket ({20 * np.log10(float(np.max(np.abs(xr)))):.2f} dBFS)")
    pg.click("#fil"); pg.wait_for_timeout(150); pg.click("#meny button:has-text('SAME AS THE TRACK')")
    krav(pg.inner_text("#fil") == "16 BIT", "RATE SAME: filen får låtens egen frekvens igen")
    # tillbaka till låt ett: kedjan minns
    pg.click("#lista .lat:nth-child(1)")
    pg.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.fs === 48000", timeout=20000)
    c = pg.evaluate("({mods: __master.S.cur.mods.map(m => m.typ + '@' + m.pos).join(), g: __master.S.cur.mods[2].p[0]})")
    krav(c["mods"] == "1@0,2@3,4@7" and c["g"] == 6, f"låt ett minns sin kedja och var modulerna står ({c['mods']}, LIMITER +{c['g']:.0f} dB)")
    pg.reload(); pg.wait_for_timeout(800)
    krav(pg.evaluate("document.documentElement.dataset.tema") == "mork", "temat sparas")
    # ---------------------------------------------------------------- 0.2: presets, AUTO, batch
    pg.click("#tema"); pg.wait_for_timeout(200)
    with pg.expect_file_chooser() as fc: pg.click("#add")
    fc.value.set_files([f"{TMP}/Ton 1k -20.wav", f"{TMP}/Musik 44k.wav"])
    pg.wait_for_function("__master.S.cur && __master.S.cur.ok", timeout=20000)
    pg.click("#lista .lat:nth-child(2)")
    pg.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.fs === 44100", timeout=20000)
    # preset från fabriken
    pg.click("#preset"); pg.wait_for_timeout(200); pg.screenshot(path=f"{UT}/08_presetmeny.png")
    pg.click("#meny button:has-text('CLUB')"); pg.wait_for_timeout(300)
    c = pg.evaluate("({mods: __master.S.cur.mods.map(m => m.typ).join(), tak: __master.S.cur.mods[3].p[1], undo: !document.querySelector('#angra').hidden})")
    krav(c["mods"] == "1,2,3,4" and c["tak"] == -0.5 and c["undo"], f"preset CLUB ställer kedjan ({c['mods']}, tak {c['tak']}) och UNDO visas")
    # spara eget preset, ångra, ladda det egna
    pg.click("#preset"); pg.fill("#meny input", "min test"); pg.click("#meny .inm button"); pg.wait_for_timeout(200)
    pg.click("#angra"); pg.wait_for_timeout(200)
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ).join()") == "1,4", "UNDO tar tillbaka kedjan som var")
    pg.click("#preset"); pg.click("#meny button:has-text('MIN TEST')"); pg.wait_for_timeout(300)
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ).join()") == "1,2,3,4" and pg.evaluate("__master.S.cur.mods[3].p[1]") == -0.5, "eget preset MIN TEST sparas och laddas")
    # AUTO mot -14
    pg.click("#angra"); pg.wait_for_timeout(200)
    pg.click("#auto"); pg.wait_for_timeout(200); pg.screenshot(path=f"{UT}/09_automeny.png")
    pg.click("#meny button:has-text('SPOTIFY')")
    pg.wait_for_function("!__master.S.autoPagar", timeout=60000)
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done' && Math.abs(__master.S.full.lufs + 14) < 0.3", timeout=30000)
    f = pg.evaluate("__master.S.full")
    krav(abs(f["lufs"] + 14) < 0.2 and f["tp"] <= -0.98, f"AUTO mot -14 LUFS: hela mastern {f['lufs']:.2f} LUFS, {f['tp']:.2f} dBTP")
    pg.wait_for_timeout(400); pg.screenshot(path=f"{UT}/10_auto_klar.png")
    # 0.3: SATURATOR, MULTIBAND och CLIPPER läggs till via menyn och syns i mastern
    pg.click("#angra"); pg.wait_for_timeout(300)
    for namn, typ in (("SATURATOR", 7), ("MULTIBAND", 6), ("CLIPPER", 5)):
        pg.click("#kedja .pl8.ny"); pg.click(f"#meny button:has-text('{namn}')"); pg.wait_for_timeout(200)
    krav(pg.evaluate("__master.S.cur.mods.map(m => m.typ).join()") == "1,7,6,5,4", "SATURATOR, MULTIBAND och CLIPPER läggs i lägena före limitern")
    pg.evaluate("(() => { const t = __master.S.cur; const k = t.mods[3]; k.p[0] = 9; k.p[1] = -6; Bridge.send({t:'p', s:k.plats, i:0, v:9}); Bridge.send({t:'p', s:k.plats, i:1, v:-6}); })()")
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done' && Math.max(...__master.S.full.peaks) < 0.62", timeout=30000)
    pk = pg.evaluate("({m: Math.max(...__master.S.full.peaks), o: Math.max(...__master.S.cur.peaks)})")
    krav(pk["m"] < 0.62 and pk["m"] > 0.4, f"CLIPPER med taket -6 dB syns i vågformen: mastern når {pk['m']:.2f} (originalet {pk['o']:.2f})")
    pg.wait_for_timeout(500); pg.screenshot(path=f"{UT}/13_klipp.png")
    pg.click("#kedja .pl8:nth-child(3)"); pg.evaluate("(() => { const b = __master.S.cur.mods[2]; b.p[2] = -24; Bridge.send({t:'p', s:b.plats, i:2, v:-24}); })()"); pg.click("#kedja .pl8:nth-child(3)")
    pg.click("#play"); pg.wait_for_timeout(1500); pg.screenshot(path=f"{UT}/14_band.png"); pg.click("#play")
    # 0.4: LUGN hittar tonen som sticker ut (440 Hz i testlåten) och visar dämpningen per frekvens
    pg.click("#kedja .pl8.ny"); pg.click("#meny button:has-text('RESONANCE')"); pg.wait_for_timeout(200)
    pg.evaluate("(() => { const l = __master.S.cur.mods[4]; l.p[0] = 100; l.p[4] = 100; Bridge.send({t:'p', s:l.plats, i:0, v:100}); Bridge.send({t:'p', s:l.plats, i:4, v:100}); })()")
    pg.click("#kedja .pl8:nth-child(5)"); pg.evaluate("Bridge.send({t:'loop', a:0, b:__master.S.cur.n})"); pg.click("#play"); pg.wait_for_timeout(2500)
    rd = pg.evaluate("Array.from(__master.S.m.red || [])")
    bast = int(np.argmin(rd)) if rd else 0; fb = 20 * 1000 ** ((bast + 0.5) / max(1, len(rd)))
    krav(len(rd) == 96 and min(rd) < -3 and 380 < fb < 520, f"RESONANCE: dämpar {min(rd):.1f} dB vid {fb:.0f} Hz (tonen i testlåten ligger på 440 Hz)" if rd else "RESONANCE: ingen bild kom")
    pg.screenshot(path=f"{UT}/15_lugn.png"); pg.click("#play"); pg.evaluate("Bridge.send({t:'loop', a:0, b:0})")
    pg.click("#kedja .pl8.ny"); pg.click("#meny button:has-text('DYNAMIC EQ')"); pg.wait_for_timeout(200)
    pg.evaluate("(() => { const d = __master.S.cur.mods[5]; d.p[0] = 440; d.p[1] = -40; d.p[2] = -8; [0,1,2].forEach(i => Bridge.send({t:'p', s:d.plats, i, v:d.p[i]})); })()")
    pg.click("#kedja .pl8:nth-child(6)"); pg.click("#play"); pg.wait_for_timeout(1500)
    rd = pg.evaluate("Array.from(__master.S.m.red || [])")
    krav(len(rd) == 96 and min(rd) < -3, f"DYNAMIC EQ: kurvan rör sig med musiken ({min(rd):.1f} dB som mest)" if rd else "DYNAMIC EQ: ingen bild kom")
    pg.screenshot(path=f"{UT}/16_dyn.png"); pg.click("#play")
    pg.click("#angra") if not pg.evaluate("document.querySelector('#angra').hidden") else None
    pg.evaluate("(() => { const t = __master.S.cur; t.mods = t.mods.filter(m => m.typ === 1 || m.typ === 4); })()"); pg.click("#kedja .pl8:nth-child(1)"); pg.evaluate("Bridge.send({t:'reset'})")
    pg.evaluate("(() => { const t = __master.S.cur; const slots = []; for (let i = 0; i < 8; i++) slots.push({typ:0,on:true,p:[]}); t.mods.forEach(m => slots[m.plats] = {typ:m.typ,on:m.on,p:m.p.slice()}); const order = t.mods.map(m => m.plats); for (let i = 0; i < 8; i++) if (!order.includes(i)) order.push(i); Bridge.send({t:'chain', slots, order}); })()")
    # 0.4: referenslåt (48 kHz-tonen som referens till 44,1 kHz-låten: samplas om)
    pg.click("#ref"); pg.wait_for_timeout(200); pg.screenshot(path=f"{UT}/17_refmeny.png")
    pg.click("#meny button:has-text('Ton 1k')")
    pg.wait_for_function("__master.S.ref && __master.S.ref.state === 'done'", timeout=30000)
    rf = pg.evaluate("({lufs: __master.S.ref.lufs, n: __master.S.ref.snitt.length, knapp: !document.querySelector('#ab button[data-v=\"2\"]').hidden})")
    krav(abs(rf["lufs"] + 20.0) < 0.1 and rf["n"] == 96 and rf["knapp"], f"referensen läses, samplas om och mäts: {rf['lufs']:.2f} LUFS, knappen REFERENCE visas")
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done' && __master.S.full.snitt", timeout=30000)
    pg.click("#ab button[data-v='2']"); pg.evaluate("Bridge.send({t:'loop', a:0, b:__master.S.cur.n})"); pg.click("#play"); pg.wait_for_timeout(4200)
    m = pg.evaluate("Array.from(__master.S.m.v)"); sp = pg.evaluate("Array.from(__master.S.m.spec)")
    bast = int(np.argmax(sp)); fb = 20 * 1000 ** ((bast + 0.5) / len(sp))
    krav(abs(m[3] + 20) < 0.3 and 900 < fb < 1100, f"lyssnar på referensen: {m[3]:.2f} LUFS, toppen vid {fb:.0f} Hz (1 kHz-tonen, rätt tonhöjd efter omsamplingen)")
    pg.screenshot(path=f"{UT}/18_referens.png")
    pg.click("#play"); pg.click("#ab button[data-v='0']"); pg.evaluate("Bridge.send({t:'loop', a:0, b:0})")
    pg.click("#ref"); pg.click("#meny button:has-text('NO REFERENCE')"); pg.wait_for_timeout(200)
    krav(pg.evaluate("__master.S.ref === null && document.querySelector('#ab button[data-v=\"2\"]').hidden"), "referensen tas bort igen")
    # batch: AUTO mot -11 på båda låtarna -> en zip med två WAV och en rapport
    import zipfile, io
    pg.click("#batch"); pg.wait_for_timeout(200); pg.screenshot(path=f"{UT}/11_batchmeny.png")
    pg.click("#meny button:has-text('LOUD') >> nth=0")   # steg 1: förbered (AUTO ställer kedjorna)
    pg.wait_for_function("!__master.S.batchPagar && __master.S.tracks.every(t => t.batch && t.batch.state === 'done' && t.batch.torr)", timeout=90000)
    krav(pg.evaluate("document.querySelector('#add').getBoundingClientRect().right <= document.querySelector('#lat .rub').getBoundingClientRect().right - 8"), "knapparna i låtlistans huvud ryms: + ligger inte under dragkanten")
    krav(pg.inner_text("#batch") == "BATCH IMPORT" and pg.inner_text("#bexp") == "BATCH EXPORT" and pg.evaluate("document.querySelector('#bexp').previousElementSibling.id") == "exp", "BATCH IMPORT ligger i låtlistan och BATCH EXPORT bredvid EXPORT")
    pg.wait_for_timeout(600); pg.click("#bexp"); pg.wait_for_timeout(200); pg.screenshot(path=f"{UT}/11b_exportmeny.png")
    pg.evaluate("window.__jobb = []; new MutationObserver(() => { const j = document.querySelector('#jobb'); if (!j.hidden) window.__jobb.push(j.textContent + ' | ' + j.querySelector('i').style.width); }).observe(document.querySelector('#jobb'), { subtree: true, childList: true, attributes: true, characterData: true })")
    with pg.expect_download(timeout=120000) as dl: pg.click("#meny button:has-text(\"EACH TRACK'S OWN CHAIN\")")   # steg 2: exportera
    jobb = pg.evaluate("window.__jobb")
    krav(any("BATCH EXPORT" in x and "1 / 2" in x for x in jobb) and any("2 / 2" in x for x in jobb) and pg.evaluate("document.querySelector('#jobb').hidden"), f"batchexporten syns i huvudet medan den pågår (låt i ordningen och procent) och försvinner när den är klar [{len(jobb)} uppdateringar, t.ex. {jobb[len(jobb)//2] if jobb else '-'}]")
    zp = f"{TMP}/batch.zip"; dl.value.save_as(zp)
    z = zipfile.ZipFile(zp)
    krav(z.testzip() is None and sorted(z.namelist()) == ["BLONDA MASTER report.csv", "Musik 44k_MASTER.wav", "Ton 1k -20_MASTER.wav"], f"batch: zip med {', '.join(sorted(z.namelist()))}")
    rapport = z.read("BLONDA MASTER report.csv").decode().strip().splitlines()
    ut = [r.split(",") for r in rapport[1:]]
    krav(len(ut) == 2 and all(abs(float(r[2]) + 11) < 0.25 and float(r[3]) <= -0.9 for r in ut), "batch: rapporten visar " + " | ".join(f"{r[0]} {r[1]} -> {r[2]} LUFS, {r[3]} dBTP" for r in ut))
    open(f"{TMP}/b1.wav", "wb").write(z.read("Musik 44k_MASTER.wav"))
    x, fs2, bits2, _ = las_wav(f"{TMP}/b1.wav")
    krav(fs2 == 44100 and x.shape[0] == 44100 * 8 and float(np.max(np.abs(x))) <= 10 ** (-1 / 20) + 1e-4, f"batch: WAV-filen i zip:en är hel ({fs2} Hz, {x.shape[0]} sampel, topp {20 * math.log10(float(np.max(np.abs(x)))):.2f} dBFS)")
    pg.wait_for_function("!__master.S.batchPagar", timeout=20000)
    krav(pg.evaluate("__master.S.tracks.every(t => t.batch && t.batch.state === 'done')"), "batch: båda låtarna står som klara i listan")
    pg.wait_for_timeout(300); pg.screenshot(path=f"{UT}/12_batch_klar.png")
    # slingan: dra i vågformen gör en, och den ska gå lätt att ta bort
    vb = pg.locator("#vag canvas").bounding_box(); vy = vb["y"] + vb["height"] / 2
    def slinga():
        pg.mouse.move(vb["x"] + vb["width"] * 0.3, vy); pg.mouse.down(); pg.mouse.move(vb["x"] + vb["width"] * 0.6, vy, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
        return pg.evaluate("!!__master.S.loop") and pg.locator("#vloop").is_visible()
    ok1 = slinga(); pg.screenshot(path=f"{UT}/19_slinga.png"); pg.click("#vloop"); pg.wait_for_timeout(150)
    krav(ok1 and pg.evaluate("!__master.S.loop") and not pg.locator("#vloop").is_visible(), "slinga: knappen CLEAR LOOP syns och tar bort den")
    ok2 = slinga(); pg.keyboard.press("Escape"); pg.wait_for_timeout(150)
    krav(ok2 and pg.evaluate("!__master.S.loop"), "slinga: Esc tar bort den")
    ok3 = slinga(); pg.mouse.click(vb["x"] + vb["width"] * 0.45, vy); pg.wait_for_timeout(150); inne = pg.evaluate("!!__master.S.loop")
    pg.mouse.click(vb["x"] + vb["width"] * 0.85, vy); pg.wait_for_timeout(150)
    krav(ok3 and inne and pg.evaluate("!__master.S.loop"), "slinga: klick inuti behåller den, klick utanför tar bort den")
    # vågformens höjd: dra i kanten under den
    h0 = pg.locator("#vag").bounding_box()["height"]; d = pg.locator("#vdrag").bounding_box()
    pg.mouse.move(d["x"] + d["width"] / 2, d["y"] + 5); pg.mouse.down(); pg.mouse.move(d["x"] + d["width"] / 2, d["y"] + 125, steps=5); pg.mouse.up(); pg.wait_for_timeout(200)
    h1 = pg.locator("#vag").bounding_box()["height"]
    krav(abs(h1 - h0 - 120) < 3 and pg.evaluate("__master.S.spar.vagh") == round(h1), f"vågformen går att dra större ({h0:.0f} -> {h1:.0f} px) och höjden sparas")
    pg.screenshot(path=f"{UT}/20_hog_vag.png")
    # DELTA är en knapp
    pg.click("#kedja .pl8.ny >> nth=0"); pg.click("#meny button:has-text('RESONANCE')"); pg.wait_for_timeout(300)
    kn = pg.locator(".rvaxel .kn"); fore = pg.evaluate("__master.S.cur.mods[__master.S.vald].p[7]"); kn.click(); pg.wait_for_timeout(100)
    krav(fore == 0 and pg.evaluate("__master.S.cur.mods[__master.S.vald].p[7]") == 1 and "on" in kn.get_attribute("class"), "DELTA är en av/på-knapp")
    kn.click(); pg.screenshot(path=f"{UT}/21_delta.png")
    # AUTO när låtar läggs till (inställning; SPOTIFY från början): kedjan ställs i bakgrunden, inget exporteras
    krav(pg.evaluate("delete __master.S.spar.autoIn, 1") == 1 and True, "inställningen nollställd")
    import shutil; shutil.copy(f"{TMP}/Musik 44k.wav", f"{TMP}/Ny 44k.wav")
    ned = []; pg.on("download", lambda d: ned.append(d))
    with pg.expect_file_chooser() as fc: pg.click("#add")
    fc.value.set_files([f"{TMP}/Ny 44k.wav"])
    pg.wait_for_function("(() => { const t = __master.S.tracks.find(t => t.name === 'Ny 44k.wav'); return t && t.batch && t.batch.state === 'done' && !__master.S.batchPagar; })()", timeout=60000)
    pg.click("#lista >> text=Ny 44k.wav")
    pg.wait_for_function("__master.S.cur && __master.S.cur.name === 'Ny 44k.wav' && __master.S.full && __master.S.full.state === 'done'", timeout=30000)
    f = pg.evaluate("({lufs: __master.S.full.lufs, torr: __master.S.cur.batch.torr, typer: __master.S.cur.mods.map(m => m.typ).join()})")
    krav(f["torr"] and abs(f["lufs"] + 14) < 0.25 and not ned, f"ny låt får AUTO direkt (SPOTIFY): kedjan {f['typer']} ger {f['lufs']:.2f} LUFS, inget exporteras")
    pg.screenshot(path=f"{UT}/22_auto_in.png")
    # BATCH: förbered alla mot APPLE MUSIC utan att exportera
    pg.click("#batch"); pg.wait_for_timeout(150); pg.screenshot(path=f"{UT}/23_batchmeny.png")
    pg.click("#meny button:has-text('APPLE MUSIC') >> nth=0")
    pg.wait_for_function("!__master.S.batchPagar && __master.S.tracks.every(t => t.batch && t.batch.state === 'done' && t.batch.torr)", timeout=90000)
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done' && Math.abs(__master.S.full.lufs + 16) < 0.3", timeout=30000)
    krav(not ned and pg.evaluate("__master.S.tracks.length") == 3, f"BATCH förbereder alla tre mot APPLE MUSIC: den öppna låten ger {pg.evaluate('__master.S.full.lufs'):.2f} LUFS, inget exporteras")
    # en låt som har öppnats förr (enkla kedjan sparad) eller fått AUTO förr ska få AUTO igen; en kedja man själv ändrat lämnas
    stl = os.path.getsize(f"{TMP}/Musik 44k.wav")
    for namn in ("Oppnad.wav", "Egen.wav"): shutil.copy(f"{TMP}/Musik 44k.wav", f"{TMP}/{namn}")
    pg.evaluate("(n) => { const S = __master.S, std = [{typ:1,on:true,pos:0,p:__master.S.defs[1].p.map(q=>q.std)},{typ:4,on:true,pos:7,p:__master.S.defs[4].p.map(q=>q.std)}]; S.spar.kedjor['Oppnad.wav|' + n] = std; const egen = JSON.parse(JSON.stringify(std)); egen[1].p[0] = 4; S.spar.kedjor['Egen.wav|' + n] = egen; }", stl)
    with pg.expect_file_chooser() as fc: pg.click("#add")
    fc.value.set_files([f"{TMP}/Oppnad.wav", f"{TMP}/Egen.wav"])
    pg.wait_for_function("(() => { const t = __master.S.tracks.find(t => t.name === 'Oppnad.wav'); return t && t.batch && t.batch.state === 'done' && !__master.S.batchPagar; })()", timeout=60000)
    r = pg.evaluate("({egen: !!__master.S.tracks.find(t => t.name === 'Egen.wav').batch, gain: __master.S.spar.kedjor['Egen.wav|' + %d][1].p[0], txt: [...document.querySelectorAll('#lista .lat')].map(b => b.textContent).filter(x => x.startsWith('Egen')).join()})" % stl)
    krav(not r["egen"] and r["gain"] == 4 and "YOUR OWN CHAIN" in r["txt"], "tidigare öppnad låt får AUTO när den läggs till igen; en kedja man själv ändrat lämnas i fred och det står i listan")
    # långa namn: hela namnet ska gå att läsa, i listan och för den öppna låten; listan går att dra bredare
    LANG = "Celestial Mosaic \u2014 Take 2 \u2014 Gentle Master Fades \u2014 ab112a13.wav"
    shutil.copy(f"{TMP}/Musik 44k.wav", f"{TMP}/{LANG}")
    with pg.expect_file_chooser() as fc: pg.click("#add")
    fc.value.set_files([f"{TMP}/{LANG}"]); pg.wait_for_timeout(400)
    pg.click("#lista .lat >> nth=-1"); pg.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.name.startsWith('Celestial')", timeout=30000)
    r = pg.evaluate("(() => { const n = [...document.querySelectorAll('#lista .lat .n')].pop(), t = document.querySelector('#titel'); return { lista: n.textContent, hel: n.scrollWidth <= n.clientWidth + 1 && n.scrollHeight <= n.clientHeight + 1, titel: t.textContent, thel: t.scrollWidth <= t.clientWidth + 1 }; })()")
    krav(r["lista"] == LANG and r["hel"] and LANG in r["titel"] and r["thel"], "långt låtnamn syns helt i listan (flera rader) och överst för den öppna låten")
    w0 = pg.locator("#lat").bounding_box()["width"]; d = pg.locator("#ldrag").bounding_box()
    pg.mouse.move(d["x"] + 5, d["y"] + 300); pg.mouse.down(); pg.mouse.move(d["x"] + 125, d["y"] + 300, steps=5); pg.mouse.up(); pg.wait_for_timeout(200)
    w1 = pg.locator("#lat").bounding_box()["width"]
    krav(abs(w1 - w0 - 120) < 3 and pg.evaluate("__master.S.spar.latw") == round(w1), f"låtlistan går att dra bredare ({w0:.0f} -> {w1:.0f} px) och bredden sparas")
    hela = pg.evaluate("[...document.querySelectorAll('#kedja .pl8.full .nm')].every(n => n.scrollWidth <= n.clientWidth + 1)")
    krav(hela, "modulnamnen i kedjan syns hela även när rutorna är smala")
    pg.wait_for_timeout(1500); pg.screenshot(path=f"{UT}/24_langa_namn.png")
    # medan en analys pågår ska man kunna byta låt: raderna i listan får inte bytas ut under musen
    rad1 = pg.locator("#lista .lat >> nth=0").element_handle(); rad2 = pg.locator("#lista .lat >> nth=1")
    forst = pg.evaluate("__master.S.tracks[1].id"); pg.click("#lista .lat >> nth=0"); pg.wait_for_timeout(600)
    pg.click("#batch"); pg.wait_for_timeout(150); pg.click("#meny button:has-text('SPOTIFY') >> nth=0")
    bb = rad2.bounding_box(); pg.mouse.move(bb["x"] + 60, bb["y"] + 12); pg.mouse.down(); pg.wait_for_timeout(700)   # ett långsamt klick, mitt i analysen
    pagick = pg.evaluate("__master.S.batchPagar"); pg.mouse.up(); pg.wait_for_timeout(300)
    bytt = pg.evaluate("__master.S.cur.id") == forst
    pg.wait_for_function("!__master.S.batchPagar", timeout=120000)
    krav(pagick and bytt and rad1.evaluate("n => n.isConnected"), "man kan byta låt medan analysen pågår (raderna i listan byts inte ut)")
    krav(not logs, "inga fel eller varningar i konsolen" + ("" if not logs else ": " + " | ".join(logs[:6])))
    # vågformen: välj vad som visas (bara mastern, bara originalet, båda) och visa den ensam över hela ytan
    pg.wait_for_function("__master.S.full && __master.S.full.state === 'done'", timeout=60000)
    def vagbild(): return pg.evaluate("(() => { const c = document.querySelector('#vag canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s = (s * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) % 1000000007; return s; })()")
    bilder = {}
    for v in ("b", "m", "o"):
        pg.click(f"#vval button[data-v={v}]"); pg.wait_for_timeout(250); bilder[v] = vagbild()
    krav(len(set(bilder.values())) == 3 and pg.evaluate("__master.S.spar.vagVisa") == "o", "vågformen: MASTER, ORIGINAL och BOTH ger tre olika bilder, och valet sparas")
    pg.click("#vval button[data-v=b]")
    fore = pg.evaluate("document.querySelector('#vag').getBoundingClientRect().height")
    pg.click("#vfull"); pg.wait_for_timeout(300)
    full = pg.evaluate("(() => { const v = document.querySelector('#vag').getBoundingClientRect(); return [v.width, v.height, innerWidth, innerHeight, getComputedStyle(document.querySelector('#kedja')).display]; })()")
    krav(full[0] == full[2] and full[1] == full[3] and full[4] == "none", f"vågformen: FULL visar bara vågformen över hela fönstret {full}")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
    krav(pg.evaluate("document.querySelector('#vag').getBoundingClientRect().height") == fore and pg.evaluate("getComputedStyle(document.querySelector('#kedja')).display") != "none", "vågformen: Esc tar tillbaka den vanliga vyn")
    # sessioner: spara utan och med ljud, öppna i en tom sida, kedjorna ska komma tillbaka och AUTO ska inte köras om
    import zipfile as _zf, json as _json
    sp = b.new_context(viewport={"width": 1440, "height": 900}).new_page(); sl = []
    sp.on("console", lambda m: sl.append(m.text) if m.type in ("error", "warning") else None); sp.on("pageerror", lambda e: sl.append(str(e)))
    sp.goto(URL); sp.evaluate("localStorage.clear()"); sp.reload(); sp.wait_for_function("window.__master && __master.S.defs")
    with sp.expect_file_chooser() as fc: sp.click("#add")
    fc.value.set_files([f"{TMP}/Musik 44k.wav", f"{TMP}/Ton 1k -20.wav"])
    KLAR = "__master.S.tracks.length === 2 && __master.S.cur && __master.S.cur.ok && !__master.S.batchPagar && __master.S.full && __master.S.full.state === 'done'"
    sp.wait_for_function(KLAR, timeout=90000); sp.wait_for_timeout(800)
    sp.click("#lista .lat:nth-child(2)"); sp.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.name.startsWith('Ton')", timeout=30000)
    sp.click("#fil"); sp.click("#meny button:has-text('FADE LONG')"); sp.click("#fil"); sp.click("#meny button:has-text('16 BIT')")
    KEDJOR = "JSON.stringify(__master.S.tracks.map(t => [t.name, JSON.stringify(__master.S.spar.kedjor[t.nyckel])]).sort())"
    fore = sp.evaluate(KEDJOR)
    sp.click("#sess"); sp.wait_for_timeout(150); sp.screenshot(path=f"{UT}/30_sessionmeny.png")
    with sp.expect_download(timeout=30000) as dl: sp.click("#meny button:has-text('SAVE SESSION') >> nth=0")
    latt = f"{TMP}/latt.blondamaster.zip"; dl.value.save_as(latt)
    sp.click("#sess"); sp.wait_for_timeout(150)
    with sp.expect_download(timeout=30000) as dl: sp.click("#meny button:has-text('SAVE SESSION WITH AUDIO')")
    ljud = f"{TMP}/ljud.blondamaster.zip"; dl.value.save_as(ljud)
    zl, zj = _zf.ZipFile(latt), _zf.ZipFile(ljud); dj = _json.loads(zj.read("session.json"))
    krav(zl.testzip() is None and zl.namelist() == ["session.json"] and os.path.getsize(latt) < 20000, f"session utan ljud: en liten fil med bara session.json ({os.path.getsize(latt)} byte)")
    krav(zj.testzip() is None and sorted(zj.namelist()) == ["audio/01 Musik 44k.wav", "audio/02 Ton 1k -20.wav", "session.json"] and zj.read("audio/01 Musik 44k.wav") == open(f"{TMP}/Musik 44k.wav", "rb").read() and dj["settings"]["fade"] == "LONG" and dj["settings"]["bits"] == 16 and dj["cur"] == 1, "session med ljud: låtarna ligger orörda i filen, med inställningarna och vilken låt som var öppen")
    def oppna(fil):
        sp.evaluate("localStorage.clear()"); sp.reload(); sp.wait_for_function("window.__master && __master.S.defs")
        sp.click("#sess"); sp.wait_for_timeout(150)
        with sp.expect_file_chooser() as fc: sp.click("#meny button:has-text('OPEN SESSION')")
        fc.value.set_files([fil]); sp.wait_for_function("document.querySelector('#toast').textContent.includes('Session opened')", timeout=30000)
    oppna(ljud)
    sp.wait_for_function("__master.S.tracks.length === 2 && __master.S.cur && __master.S.cur.ok", timeout=60000); sp.wait_for_timeout(1500)
    r = sp.evaluate("({ k: " + KEDJOR + ", auto: !!__master.S.batchPagar || __master.S.tracks.some(t => !!t.batch), cur: __master.S.cur.name, fade: 'FADE ' + __master.S.spar.fade, bits: __master.S.bits })")
    krav(r["k"] == fore and not r["auto"] and r["cur"].startswith("Ton") and r["fade"] == "FADE LONG" and r["bits"] == 16, f"session med ljud öppnad i en tom sida: båda låtarna, samma kedjor, samma öppna låt och inställningar, och AUTO körs inte om ({r['cur']}, {r['fade']}, {r['bits']} bit)")
    oppna(latt)
    krav(sp.evaluate("__master.S.tracks.length") == 0 and "2 not found" in sp.inner_text("#toast"), "session utan ljud i webbläsaren: säger att låtarna behöver läggas till igen")
    with sp.expect_file_chooser() as fc: sp.click("#add")
    fc.value.set_files([f"{TMP}/Musik 44k.wav", f"{TMP}/Ton 1k -20.wav"])
    sp.wait_for_function("__master.S.tracks.length === 2 && __master.S.cur && __master.S.cur.ok", timeout=60000); sp.wait_for_timeout(1500)
    r = sp.evaluate("({ k: " + KEDJOR + ", auto: !!__master.S.batchPagar || __master.S.tracks.some(t => !!t.batch) })")
    krav(r["k"] == fore and not r["auto"], "session utan ljud: när låtarna läggs till igen får de tillbaka sina kedjor, och AUTO körs inte om")
    # en session som appen har skrivit (zip utan komprimering, gjord av ett annat program) ska också gå att öppna
    with _zf.ZipFile(f"{TMP}/app.blondamaster", "w", _zf.ZIP_STORED) as z2:
        z2.writestr("session.json", zj.read("session.json")); z2.write(f"{TMP}/Musik 44k.wav", "audio/01 Musik 44k.wav"); z2.write(f"{TMP}/Ton 1k -20.wav", "audio/02 Ton 1k -20.wav")
    oppna(f"{TMP}/app.blondamaster")
    sp.wait_for_function("__master.S.tracks.length === 2 && __master.S.cur && __master.S.cur.ok", timeout=60000)
    krav(sp.evaluate(KEDJOR) == fore, "en session skriven av ett annat program (som appens) öppnas likadant")
    # NEW SESSION tömmer listan; kedjorna ligger kvar per låt och kommer tillbaka när låten läggs till igen
    sp.click("#sess"); sp.wait_for_timeout(150); sp.click("#meny button:has-text('NEW SESSION')"); sp.wait_for_timeout(300)
    tom = sp.evaluate("({ n: __master.S.tracks.length, cur: !!__master.S.cur, lista: document.querySelectorAll('#lista .lat').length, exp: document.querySelector('#exp').disabled, toast: document.querySelector('#toast').textContent })")
    sp.click("#sess"); sp.wait_for_timeout(150); utanNy = sp.locator("#meny button:has-text('NEW SESSION')").count() == 0 and sp.locator("#meny button:has-text('SAVE SESSION')").count() == 0; sp.keyboard.press("Escape"); sp.mouse.click(700, 500)
    krav(tom["n"] == 0 and not tom["cur"] and tom["lista"] == 0 and tom["exp"] and "New session" in tom["toast"] and utanNy, "NEW SESSION tömmer låtlistan (och i en tom lista finns bara OPEN SESSION i menyn)")
    with sp.expect_file_chooser() as fc: sp.click("#add")
    fc.value.set_files([f"{TMP}/Musik 44k.wav", f"{TMP}/Ton 1k -20.wav"])
    sp.wait_for_function("__master.S.tracks.length === 2 && __master.S.cur && __master.S.cur.ok", timeout=60000); sp.wait_for_timeout(1200)
    krav(sp.evaluate(KEDJOR) == fore, "efter NEW SESSION: låtar som läggs till igen får tillbaka sina kedjor")
    sp.wait_for_function("!__master.S.batchPagar", timeout=90000)
    with open(f"{TMP}/skrap.blondamaster", "wb") as f2: f2.write(b"inte en session" * 50)
    sp.click("#sess"); sp.wait_for_timeout(150)
    with sp.expect_file_chooser() as fc: sp.click("#meny button:has-text('OPEN SESSION')")
    fc.value.set_files([f"{TMP}/skrap.blondamaster"]); sp.wait_for_function("document.querySelector('#toast').textContent.includes('not a BLONDA MASTER session')", timeout=20000)
    krav(sp.evaluate("__master.S.tracks.length") == 2 and not sl, "en fil som inte är en session ändrar ingenting och ger ett tydligt besked" + ("" if not sl else ": " + " | ".join(sl[:3])))
    sp.close()
    pg.goto("about:blank")   # den stora sidan ritar annars vidare och tar processorn från sidorna nedan
    # kompakt läge: telefon, hopfälld och utfälld iPhone Duo. En vy i taget, flikar längst ner, inget utanför skärmen.
    for namn, w, h in (("hopfalld Duo", 466, 678), ("utfalld Duo, hog", 626, 890), ("utfalld Duo, bred", 890, 626), ("iPhone", 393, 852)):
        c2 = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, has_touch=True)
        p2 = c2.new_page(); l2 = []
        p2.on("console", lambda m: l2.append(m.text) if m.type in ("error", "warning") else None); p2.on("pageerror", lambda e: l2.append(str(e)))
        p2.goto(URL); p2.wait_for_function("window.__master && __master.S.defs")
        start = p2.evaluate("document.documentElement.dataset.flik")
        try:
            with p2.expect_file_chooser(timeout=8000) as fc: p2.click("#add")
        except Exception:
            print("OBS  filväljaren kom inte vid första trycket:", p2.evaluate("(() => { const r = document.querySelector('#add').getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [document.documentElement.dataset.flik, innerWidth, Math.round(r.x), Math.round(r.y), e && (e.id || e.tagName), e && e.closest('button') && e.closest('button').id, document.querySelector('#meny').className, navigator.userActivation && navigator.userActivation.isActive]; })()"), l2[:3])
            p2.screenshot(path=f"{UT}/miss_{w}.png")
            with p2.expect_file_chooser(timeout=20000) as fc: p2.click("#add")
        fc.value.set_files([f"{TMP}/Musik 44k.wav"])
        p2.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.full && __master.S.full.state === 'done' && !__master.S.batchPagar", timeout=90000)
        p2.wait_for_timeout(600)
        efter = p2.evaluate("document.documentElement.dataset.flik")
        def utanfor():
            return p2.evaluate("""() => { const W = innerWidth, ut = []; document.querySelectorAll('#app *').forEach(e => { if (e.closest('canvas, svg') && e.tagName !== 'CANVAS') return; const r = e.getBoundingClientRect(); if (r.width && r.height && (r.right > W + 1 || r.left < -1)) ut.push(e.id || e.className); }); return ut.slice(0, 5).join(','); }""")
        ute = [utanfor()]
        bred = w >= 820
        if not bred:
            p2.click("#flikar button[data-flik=mat]"); p2.wait_for_timeout(200); ute.append(utanfor())
            ensam = p2.evaluate("getComputedStyle(document.querySelector('#mitt')).display === 'none' && getComputedStyle(document.querySelector('#mat')).display !== 'none'")
        else:
            ensam = p2.evaluate("getComputedStyle(document.querySelector('#mitt')).display !== 'none' && getComputedStyle(document.querySelector('#mat')).display !== 'none'")
        p2.click("#flikar button[data-flik=lat]"); p2.wait_for_timeout(200); ute.append(utanfor())
        p2.click("#lista .lat"); p2.wait_for_timeout(300)
        tillbaka = p2.evaluate("document.documentElement.dataset.flik")
        p2.click("#play2"); p2.wait_for_function("document.querySelector('#app').classList.contains('spelar')", timeout=10000); p2.click("#play2")
        sidan = p2.evaluate("document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight")
        krav(start == "lat" and efter == "mitt" and tillbaka == "mitt", f"kompakt ({namn}): börjar på TRACKS, går till MASTER när en låt kommer in eller väljs")
        krav(not any(ute) and sidan, f"kompakt ({namn}): inget hamnar utanför skärmen" + ("" if not any(ute) else ": " + " / ".join(ute)))
        krav(ensam, f"kompakt ({namn}): " + ("mastern och mätarna bredvid varandra" if bred else "en vy i taget"))
        krav(not l2, f"kompakt ({namn}): inga fel i konsolen" + ("" if not l2 else ": " + " | ".join(l2[:3])))
        if namn.startswith("hopfalld") or namn.endswith("bred"):
            # iPhone Duos sidoremsa: flikar, mätare och play flyttar dit, raden längst ner försvinner
            p2.evaluate("document.documentElement.dataset.testrand = 84; __matRand()"); p2.wait_for_timeout(200)
            r = p2.evaluate("""() => { const f = document.querySelector('#flikar').getBoundingClientRect(), m = document.querySelector('main').getBoundingClientRect(), k = document.querySelector('#flikar button[data-flik]').getBoundingClientRect(), pl = document.querySelector('#play2').getBoundingClientRect();
                return { rand: document.documentElement.dataset.rand, fw: Math.round(f.width), fh: Math.round(f.height), fr: Math.round(f.right), mr: Math.round(m.right), mb: Math.round(m.bottom), ktop: Math.round(k.top), plb: Math.round(pl.bottom), mat: getComputedStyle(document.querySelector('#fmat')).display }; }""")
            krav(r["rand"] == "h" and r["fw"] == 84 and r["fr"] == w and r["fh"] == h and r["mr"] == w - 84 and r["mb"] == h, f"sidoremsa ({namn}): flikarna ligger i remsan och innehållet får hela höjden" + f" {r}")
            ordn = p2.evaluate("(() => { const t = (q) => document.querySelector(q).getBoundingClientRect().top; return [t('#exp2'), t('#bexp2'), t('#flikar .fs'), t('#flikar button[data-flik]'), t('#play2')]; })()")
            krav(p2.evaluate("getComputedStyle(document.querySelector('#transport #exp')).display + getComputedStyle(document.querySelector('#transport #bexp')).display") == "nonenone" and p2.evaluate("getComputedStyle(document.querySelector('#bexp2')).display") != "none", f"sidoremsa ({namn}): EXPORT och BATCH EXPORT ligger i remsan och inte i transporten")
            krav(p2.evaluate("getComputedStyle(document.querySelector('#exp2')).display") != "none" and ordn[0] >= 160 and ordn[0] < ordn[1] < ordn[2] < ordn[3] < ordn[4], f"sidoremsa ({namn}): EXPORT högst upp, sedan BATCH EXPORT, ett streck och flikarna {ordn}")
            krav(r["ktop"] >= 240 and r["plb"] <= h and r["mat"] != "none", f"sidoremsa ({namn}): klockans plats lämnas fri, mätare och play syns")
            p2.click("#play2"); p2.wait_for_function("document.querySelector('#app').classList.contains('spelar')", timeout=10000)
            p2.wait_for_function("parseFloat(document.querySelector('#fmat b').style.height) > 0", timeout=10000); p2.click("#play2")
            krav(True, f"sidoremsa ({namn}): mätaren rör sig när låten spelar")
            p2.evaluate("delete document.documentElement.dataset.testrand; __matRand()"); p2.wait_for_timeout(100)
            krav(p2.evaluate("!document.documentElement.dataset.rand && document.querySelector('#flikar').getBoundingClientRect().height < 80"), f"sidoremsa ({namn}): utan remsa ligger flikarna längst ner igen")
        if namn.endswith("bred") or namn.endswith("hog"):
            # utfälld iPhone Duo, på tvären och på höjden: allt ska få plats utan att rulla, med varje sorts modul vald
            bredd = namn.endswith("bred")
            p2.evaluate("document.documentElement.dataset.testrand = 84; __matRand()")
            p2.set_viewport_size({"width": 951, "height": 635} if bredd else {"width": 669, "height": 917}); p2.wait_for_timeout(300)
            MAT = """() => { const m = document.querySelector('#mitt'), a = document.querySelector('#mat'), o = document.querySelector('.ov'), ra = document.querySelector('.rattar');
              let krock = 0; if (ra) { const v = [...ra.querySelectorAll('.rv')].map(e => e.getBoundingClientRect()).sort((x, y) => x.left - y.left); for (let k = 1; k < v.length; k++) if (v[k].left < v[k-1].right - 0.5 && Math.abs(v[k].top - v[k-1].top) < 4) krock++; }
              return { namn: document.querySelector('.ph .t').textContent, rull: Math.max(m.scrollHeight - m.clientHeight, a.scrollHeight - a.clientHeight, ra ? ra.scrollWidth - ra.clientWidth : 0), ov: o ? Math.round(o.getBoundingClientRect().height) : 0, krock, gon: Math.round(document.querySelector('#gon').getBoundingClientRect().height) }; }"""
            illa = []
            under = p2.evaluate("""() => [...document.querySelectorAll('#kedja .pl8')].filter(t => t.querySelector('.gr') && t.querySelector('.vd')).map(t => Math.round((t.querySelector('.gr').getBoundingClientRect().top - t.querySelector('.vd').getBoundingClientRect().bottom) * 10) / 10)""")
            if bredd:
                # längsta tänkbara text på filknappen: 16 BIT, 44.1 och FADE
                p2.evaluate("(() => { const S = __master.S, g = [S.bits, S.spar.rate, S.spar.fade]; S.bits = 16; S.spar.rate = '44.1'; S.spar.fade = 'LONG'; document.querySelector('#fil').click(); document.querySelector('#meny .pa').click(); window.__g = g; })()"); p2.wait_for_timeout(150)
                krav(p2.inner_text("#fil") == "16 BIT \u00b7 44.1 \u00b7 FADE" and p2.evaluate("document.querySelector('#transport').getBoundingClientRect().height") < 64, "utfälld Duo på tvären: transporten får plats på en rad även med längsta texten på filknappen (16 BIT, 44.1, FADE)")
                p2.evaluate("(() => { const S = __master.S, g = window.__g; S.bits = g[0]; S.spar.rate = g[1]; S.spar.fade = g[2]; document.querySelector('#fil').click(); document.querySelector('#meny .pa').click(); })()"); p2.wait_for_timeout(100)
            krav(len(under) >= 1 and min(under) >= 1, f"utfälld Duo {'på tvären' if bredd else 'på höjden'}: mätaren i kedjans brickor ligger under texten, inte på den {under}")
            for i in range(p2.locator("#kedja .pl8:not(.ny)").count()):
                p2.locator("#kedja .pl8:not(.ny)").nth(i).click(); p2.wait_for_timeout(150); r = p2.evaluate(MAT)
                if r["rull"] > 0 or r["krock"] or r["ov"] < 120 or (bredd and r["gon"] < 90): illa.append(r)
            for typ in ("CLIPPER", "MULTIBAND", "SATURATOR", "DYNAMIC EQ", "DE-ESSER"):
                p2.locator("#kedja .pl8.ny").first.click(); p2.wait_for_timeout(150)
                p2.locator("#meny button", has_text=typ).first.click(); p2.wait_for_timeout(250); r = p2.evaluate(MAT)
                if r["namn"] != typ or r["rull"] > 0 or r["krock"] or r["ov"] < 120 or (bredd and r["gon"] < 90): illa.append(r)
                p2.locator(".ph button", has_text="REMOVE").click(); p2.wait_for_timeout(150)
            if not bredd:
                p2.click("#flikar button[data-flik=mat]"); p2.wait_for_timeout(200)
                r = p2.evaluate("(() => { const a = document.querySelector('#mat'); return { rull: a.scrollHeight - a.clientHeight, gon: Math.round(document.querySelector('#gon').getBoundingClientRect().height) }; })()")
                if r["rull"] > 0 or r["gon"] < 150: illa.append(r)
                p2.click("#flikar button[data-flik=mitt]"); p2.wait_for_timeout(150)
            krav(not illa, f"utfälld Duo {'på tvären' if bredd else 'på höjden'}: allt får plats utan att rulla, för alla tio moduler" + ("" if not illa else f" {illa}"))
            p2.evaluate("delete document.documentElement.dataset.testrand; __matRand()")
        p2.screenshot(path=f"{UT}/kompakt_{w}x{h}.png"); c2.close()
    # ---------------------------------------------------------------- 0.15: kedja A/B och ALBUM
    al = b.new_context(viewport={"width": 1280, "height": 800}).new_page(); afel = []
    al.on("console", lambda m: afel.append(m.text) if m.type == "error" else None); al.on("pageerror", lambda e: afel.append(str(e)))
    al.goto(URL); al.wait_for_function("window.__master && __master.S.defs")
    al.evaluate("__master.S.spar.autoIn = 'OFF'")
    for forsok in range(2):
        try:
            with al.expect_file_chooser(timeout=15000) as fc: al.click("#add")
            break
        except Exception:
            if forsok: raise
    fc.value.set_files([f"{TMP}/Musik 44k.wav", f"{TMP}/Ton 1k -20.wav"])
    al.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.tracks.length === 2 && !__master.S.batchPagar", timeout=60000); al.wait_for_timeout(800)
    LIM = "__master.S.cur.mods.find(m => m.typ === 4).p[0]"
    al.evaluate(f"(() => {{ __master.S.cur.mods.find(m => m.typ === 4).p[0] = 4; }})()"); al.click("#kab button[data-k=B]"); al.wait_for_timeout(200)
    g_b0 = al.evaluate(LIM)
    al.evaluate(f"(() => {{ __master.S.cur.mods.find(m => m.typ === 4).p[0] = 9; }})()"); al.click("#kab button[data-k=A]"); al.wait_for_timeout(200)
    g_a = al.evaluate(LIM); al.click("#kab button[data-k=B]"); al.wait_for_timeout(200); g_b = al.evaluate(LIM)
    krav(g_b0 == 4 and g_a == 4 and g_b == 9 and al.evaluate("document.querySelector('#kab button.on').dataset.k") == "B", f"kedja A/B: B börjar som en kopia av A, och varje kedja minns sitt (A +{g_a:.0f} dB, B +{g_b:.0f} dB)")
    al.click("#lista .lat:nth-child(2)"); al.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.name.startsWith('Ton')", timeout=20000)
    krav(al.evaluate("document.querySelector('#kab button.on').dataset.k") == "A", "kedja A/B: valet hör till låten (den andra låten står på A)")
    al.click("#lista .lat:nth-child(1)"); al.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.name.startsWith('Musik')", timeout=20000)
    krav(al.evaluate("document.querySelector('#kab button.on').dataset.k") == "B" and al.evaluate(LIM) == 9, "kedja A/B: låten kommer tillbaka på B med B:s kedja")
    al.click("#kab button[data-k=A]"); al.wait_for_timeout(200)
    al.evaluate(f"(() => {{ __master.S.cur.mods.find(m => m.typ === 4).p[0] = 0; }})()"); al.click("#kab button[data-k=B]"); al.click("#kab button[data-k=A]"); al.wait_for_timeout(200)
    # ALBUM: mäter alla låtar genom sina kedjor, EVEN OUT lägger dem på samma nivå, UNDO tar tillbaka
    krav(al.is_visible("#alb"), "ALBUM-knappen visas när det finns minst två låtar")
    al.click("#alb"); al.wait_for_function("!__master.S.batchPagar && __master.S.tracks.every(t => t.alb)", timeout=120000); al.wait_for_timeout(300)
    r0 = al.evaluate("__master.S.tracks.map(t => t.alb.lufs)")
    krav(abs(r0[1] + 20.0) < 0.2 and r0[0] > -30 and "SPREAD" in al.inner_text("#alsum") and al.evaluate("__master.S.tracks[0].alb.ton !== null"), f"ALBUM mäter alla låtar ({r0[0]:.1f} och {r0[1]:.1f} LUFS) och visar spridningen")
    al.screenshot(path=f"{UT}/album.png")
    al.click("#aljamna"); al.wait_for_timeout(300); al.wait_for_function("!__master.S.batchPagar", timeout=120000); al.wait_for_timeout(300)
    r1 = al.evaluate("__master.S.tracks.map(t => t.alb.lufs)"); mal = (r0[0] + r0[1]) / 2
    krav(abs(r1[0] - mal) < 0.3 and abs(r1[1] - mal) < 0.3 and al.is_visible("#alangra"), f"ALBUM EVEN OUT: båda låtarna hamnar på albumets nivå ({r1[0]:.1f} och {r1[1]:.1f} mot {mal:.1f} LUFS)")
    al.click("#alangra"); al.wait_for_timeout(300); al.wait_for_function("!__master.S.batchPagar", timeout=120000); al.wait_for_timeout(300)
    r2 = al.evaluate("__master.S.tracks.map(t => t.alb.lufs)")
    krav(abs(r2[0] - r0[0]) < 0.05 and abs(r2[1] - r0[1]) < 0.05 and not al.is_visible("#alangra"), "ALBUM UNDO: kedjorna och siffrorna är som före")
    al.click("#altab button.alr:nth-of-type(2)"); al.wait_for_function("__master.S.cur && __master.S.cur.ok && __master.S.cur.name.startsWith('Ton')", timeout=20000)
    krav(not al.is_visible("#album"), "ALBUM: ett tryck på en rad öppnar låten och stänger vyn")
    # ---------------------------------------------------------------- utsnitt (TRIM) och egen toning: hörs, syns och exporteras
    al.wait_for_function("__master.S.full && __master.S.full.state === 'done'", timeout=60000)
    al.click("#vtrim"); al.click("#meny button:has-text('TRIM SILENCE')")
    krav("No silence" in al.inner_text("#toast") and not al.evaluate("!!(__master.S.spar.trim && __master.S.spar.trim[__master.S.cur.nyckel])"), "TRIM SILENCE på en låt utan tystnad: säger det och rör ingenting")
    vr = al.evaluate("(() => { const r = document.querySelector('#vag canvas').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()")
    def sok(andel):
        al.mouse.click(vr[0] + vr[2] * andel, vr[1] + vr[3] * 0.5); al.wait_for_timeout(350)
    sok(0.25); al.click("#vtrim"); al.click("#meny button:has-text('START AT THE PLAYHEAD')")
    sok(0.75); al.click("#vtrim"); al.click("#meny button:has-text('END AT THE PLAYHEAD')"); al.wait_for_timeout(200)
    tr = al.evaluate("__master.S.spar.trim[__master.S.cur.nyckel]"); info = al.evaluate("({ n: __master.S.cur.n, fs: __master.S.cur.fs })"); dur = info["n"] / info["fs"]
    krav(abs(tr[0] - 0.25 * dur) < 0.02 * dur and abs(tr[1] - 0.25 * dur) < 0.02 * dur and al.evaluate("document.querySelector('#vtrim').classList.contains('on')"), f"TRIM vid spelhuvudet: {tr[0]:.2f} s bort i början och {tr[1]:.2f} s i slutet av {dur:.1f} s")
    al.click("#fil"); al.click("#meny button:has-text('FADE CUSTOM')")
    al.fill("#meny .inm:nth-of-type(2) input", "0,5"); al.click("#meny button:has-text('SET IN')")
    al.fill("#meny .inm:nth-of-type(3) input", "1"); al.click("#meny button:has-text('SET OUT')"); al.wait_for_timeout(150)
    al.mouse.click(5, 5); al.wait_for_timeout(100)
    krav(al.evaluate("JSON.stringify(__master.S.spar.fadeEgen)") == '{"fin":0.5,"fut":1}' and al.inner_text("#fil") == "24 BIT \u00b7 FADE", "FADE CUSTOM: egna längder (0,5 s in, 1 s ut) skrivs in och gäller")
    al.screenshot(path=f"{UT}/trim_fade.png")
    # uppspelningen stannar vid utsnittets slut och börjar vid dess början
    sok(0.74); al.click("#play"); al.wait_for_function("__master.S.m && __master.S.m.v[__master.MV.SLUT] > 0.5", timeout=15000)
    slutl = al.evaluate("__master.S.m.v[__master.MV.LAGE]")
    krav(abs(slutl - (info["n"] - round(tr[1] * info["fs"]))) <= 1, f"uppspelningen stannar där utsnittet slutar ({slutl / info['fs']:.2f} s)")
    al.context.set_default_timeout(30000)
    with al.expect_download(timeout=60000) as dl: al.click("#exp")
    utt = f"{TMP}/uttrim.wav"; dl.value.save_as(utt)
    xt, fst, _, _ = las_wav(utt)
    vant = info["n"] - round(tr[0] * info["fs"]) - round(tr[1] * info["fs"])
    toppar = lambda v: float(np.max(np.abs(v.astype(np.float64))))
    krav(fst == info["fs"] and xt.shape[0] == vant and toppar(xt[:8]) < 1e-3 and toppar(xt[-8:]) < 1e-3 and toppar(xt[int(0.6 * fst):-int(1.1 * fst)]) > 0.05,
         f"export med TRIM och FADE CUSTOM: filen är utsnittet ({xt.shape[0]} sampel, väntat {vant}), tonad i båda ändar")
    al.click("#vtrim"); al.click("#meny button:has-text('NO TRIM')"); al.wait_for_timeout(150)
    krav(not al.evaluate("!!__master.S.spar.trim[__master.S.cur.nyckel]") and not al.evaluate("document.querySelector('#vtrim').classList.contains('on')"), "NO TRIM: hela låten gäller igen")
    krav(not afel, "kedja A/B, ALBUM, TRIM och FADE CUSTOM: inga fel i konsolen" + ("" if not afel else f" {afel[:3]}"))
    b.close()

print("\n" + ("WEBBTESTERNA GICK INTE IGENOM" if fel else "ALLA WEBBTESTER GICK IGENOM") + f" ({len(fel)} fel)")
sys.exit(1 if fel else 0)
