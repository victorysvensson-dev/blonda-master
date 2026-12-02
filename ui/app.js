// BLONDA MASTER – gränssnittet. Pratar bara med Bridge (bridge.js), så samma kod körs i Mac-appen och på webben.
"use strict";

(() => {
  const $ = (s, r) => (r || document).querySelector(s);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const klamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // mätvärdenas platser (samma som Motor::m... i core/master_core.h)
  const MV = { LAGE: 0, SPELAR: 1, MOM: 2, KORT: 3, INT: 4, LRA: 5, TP: 6, TPMAX: 7, PKL: 8, PKR: 9, KORR: 10, MATCH: 11, LAT: 12, KLIPP: 13, SLUT: 14, KORTFULL: 15, GR: 16 };
  const TYST = -99;
  const GRTYP = new Set([2, 4, 5, 6, 8, 9, 10]);   // pluggar som visar sin sänkning: TRYCK, TAK, KLIPP, BAND, LUGN, DYN, ESS

  const S = {
    version: "", defs: [], web: false,
    tracks: [], cur: null,            // cur = den valda låten (objektet)
    vald: 0,                          // vald plugg i kedjan (index i cur.mods)
    orig: false, refHor: false, match: true, bits: 24,
    ref: null,                        // referenslåten: { id, state, lufs, snitt }
    m: null,                          // senaste mätvärdena
    full: null,                       // analys av hela mastern
    loop: null,
    spar: { tema: null, match: true, bits: 24, kedjor: {}, presets: {} },
  };

  // ---------------------------------------------------------------------------------------- punktmatris (BLONDA-stil)
  const GLYF = {
    "0": "01110100011000110001100011000101110", "1": "00100011000010000100001000010001110", "2": "01110100010000100010001000100011111",
    "3": "11111000100010000010000011000101110", "4": "00010001100101010010111110001000010", "5": "11111100001111000001000011000101110",
    "6": "00110010001000011110100011000101110", "7": "11111000010001000100010000100001000", "8": "01110100011000101110100011000101110",
    "9": "01110100011000101111000010001001100", "-": "00000000000000011111000000000000000", ".": "00000000000000000000000000110001100",
    "+": "00000001000010011111001000010000000", ":": "00000011000110000000011000110000000", " ": "00000000000000000000000000000000000",
    A: "01110100011000111111100011000110001", B: "11110100011000111110100011000111110", C: "01110100011000010000100001000101110",
    D: "11100100101000110001100011001011100", E: "11111100001000011110100001000011111", F: "11111100001000011110100001000010000",
    G: "01110100011000010111100011000101111", H: "10001100011000111111100011000110001", I: "01110001000010000100001000010001110",
    K: "10001100101010011000101001001010001", L: "10000100001000010000100001000011111", M: "10001110111010110101100011000110001",
    N: "10001110011010110011100011000110001", O: "01110100011000110001100011000101110", P: "11110100011000111110100001000010000",
    R: "11110100011000111110101001001010001", S: "01111100001000001110000010000111110", T: "11111001000010000100001000010000100",
    U: "10001100011000110001100011000101110", V: "10001100011000110001100010101000100", X: "10001100010101000100010101000110001",
    Y: "10001100010101000100001000010000100",
  };
  function farg(namn) { return getComputedStyle(document.documentElement).getPropertyValue(namn).trim(); }
  function duk(c) {   // anpassar dukens upplösning till skärmen; ger [ctx, bredd, höjd] i CSS-punkter
    const r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext("2d"); g.setTransform(d, 0, 0, d, 0, 0);
    return [g, r.width, r.height];
  }
  // text som prickar: tända prickar i textens färg, släckta svagt i samma färg
  function prickar(c, text, o) {
    o = o || {};
    const [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const n = text.length, kol = n * 6 - 1;
    const steg = Math.min(h / 7, w / kol), r = steg * 0.36;
    const x0 = o.mitt ? (w - kol * steg) / 2 : 0, y0 = (h - 7 * steg) / 2;
    const ink = farg(o.farg || "--ink");
    for (let i = 0; i < n; i++) {
      const gl = GLYF[text[i]] || GLYF[" "];
      for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) {
        const pa = gl[y * 5 + x] === "1";
        g.globalAlpha = pa ? 1 : 0.09;
        g.fillStyle = ink;
        g.beginPath(); g.arc(x0 + (i * 6 + x + 0.5) * steg, y0 + (y + 0.5) * steg, r, 0, 7); g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------------------------- hjälp
  const tidTxt = (s, tiondel) => { s = Math.max(0, s); const m = Math.floor(s / 60), r = s - m * 60; return m + ":" + (tiondel ? r.toFixed(1).padStart(4, "0") : String(Math.floor(r)).padStart(2, "0")); };
  const lu = (v, enh) => (v == null || !(v > TYST) ? "\u2013" : v.toFixed(1) + (enh ? " " + enh : ""));
  function vardeTxt(d, v) {
    if (d.id === "delta") return v > 0.5 ? "ON" : "OFF";
    if ((d.id === "hp" && v <= 10.5) || ((d.id === "sc" || d.id === "mono") && v <= 20.5)) return "OFF";
    if (d.enhet === "Hz") return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + " k" : v.toFixed(0) + " Hz";
    if (d.enhet === "dB" || d.enhet === "dBTP") return (v > 0 && d.min < 0 ? "+" : "") + v.toFixed(1) + " dB";
    if (d.enhet === "ms") return v < 10 ? v.toFixed(1) + " ms" : v.toFixed(0) + " ms";
    if (d.enhet === "%") return v.toFixed(0) + " %";
    if (d.enhet === ":1") return v.toFixed(1) + ":1";
    return v.toFixed(2);
  }
  const tillNorm = (d, v) => (d.log ? Math.log(v / d.min) / Math.log(d.max / d.min) : (v - d.min) / (d.max - d.min));
  const franNorm = (d, x) => (d.log ? d.min * Math.pow(d.max / d.min, x) : d.min + x * (d.max - d.min));
  let toastT = 0;
  function toast(text, ms) { const t = $("#toast"); t.textContent = text; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), ms || 6000); }

  // ---------------------------------------------------------------------------------------- kedjan
  const def = (typ) => S.defs[typ];
  // namn med svenska tecken skrivs här (kärnans tabell och allt som skickas från den är ren ASCII)
  const NAMN = { varme: "V\u00c4RME" };
  function nyPlugg(typ, plats) { return { typ, on: true, plats, p: def(typ).p.map((q) => q.std) }; }
  function friPlats(mods) { for (let i = 0; i < 8; i++) if (!mods.some((m) => m.plats === i)) return i; return -1; }
  function standardKedja() { return [nyPlugg(1, 0), nyPlugg(4, 1)]; }   // TON och TAK, båda i neutralt läge
  function kedjaTillMotor() {
    const t = S.cur; if (!t || !t.ok) return;
    const slots = []; for (let i = 0; i < 8; i++) slots.push({ typ: 0, on: true, p: [] });
    t.mods.forEach((m) => { slots[m.plats] = { typ: m.typ, on: m.on, p: m.p.slice() }; });
    const order = t.mods.map((m) => m.plats);
    for (let i = 0; i < 8; i++) if (!order.includes(i)) order.push(i);
    Bridge.send({ t: "chain", slots, order });
  }
  let sparT = 0;
  function spara() {
    const t = S.cur;
    if (t && t.ok) S.spar.kedjor[t.nyckel] = t.mods.map((m) => ({ typ: m.typ, on: m.on, p: m.p.slice() }));
    S.spar.match = S.match; S.spar.bits = S.bits;
    clearTimeout(sparT);
    sparT = setTimeout(() => {
      const k = Object.keys(S.spar.kedjor);   // håll listan rimlig: de 300 senaste låtarna
      if (k.length > 300) k.slice(0, k.length - 300).forEach((n) => delete S.spar.kedjor[n]);
      Bridge.send({ t: "store", json: JSON.stringify(S.spar) });
    }, 500);
  }
  function sparadKedja(nyckel) { const k = S.spar.kedjor[nyckel]; return Array.isArray(k) ? modsFran(k) : null; }

  // ---------------------------------------------------------------------------------------- låtlistan
  function ritaLista() {
    const l = $("#lista"); l.textContent = "";
    S.tracks.forEach((t) => {
      const b = el("button", "lat" + (t === S.cur ? " on" : "") + (t.err ? " fel" : ""));
      b.appendChild(el("div", "n", t.name));
      let info = "NOT LOADED";
      const bt = t.batch;
      if (bt && bt.state === "run") info = "MASTERING " + Math.round(bt.p * 100) + " %";
      else if (bt && bt.state === "vantar") info = "WAITING";
      else if (bt && bt.state === "done") info = "DONE  \u00b7  " + lu(bt.lufsIn) + " \u2192 " + lu(bt.lufs, "LUFS") + "  \u00b7  " + lu(bt.tp, "dBTP");
      else if (bt && bt.state === "fel") info = "FAILED: " + String(bt.fel || "").toUpperCase();
      else if (t.err) info = t.err.toUpperCase();
      else if (t.laddar) info = "READING \u2026";
      else if (t.fs) info = tidTxt(t.n / t.fs) + " \u00b7 " + (t.fs / 1000).toFixed(t.fs % 1000 ? 1 : 0) + " KHZ" + (t.bits ? " \u00b7 " + t.bits + (t.flyt ? " FLOAT" : " BIT") : "") + (t.orig ? " \u00b7 " + lu(t.orig.lufs) + " LUFS" : "");
      if (S.ref && S.ref.id === t.id && !(bt && bt.state !== "done")) info = (S.ref.state === "done" ? "REFERENCE" : S.ref.state === "fel" ? "REFERENCE FAILED" : "REFERENCE \u2026") + "  \u00b7  " + info;
      b.appendChild(el("div", "i", info));
      const x = el("span", "x"); x.innerHTML = '<svg class="ic s" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.onclick = (e) => { e.stopPropagation(); taBort(t); };
      b.appendChild(x);
      b.onclick = () => valj(t);
      l.appendChild(b);
    });
  }
  function valj(t) {
    if (t === S.cur && (t.ok || t.laddar)) return;
    if (S.cur) S.cur.ok = false;
    S.cur = t; S.full = null; S.loop = null; S.m = null; S.vald = 0; S.autoPagar = false; S.angra = null;
    t.laddar = true; t.err = null; t.ok = false;
    Bridge.send({ t: "load", id: t.id });
    ritaAllt();
  }
  function taBort(t) {
    const i = S.tracks.indexOf(t);
    S.tracks.splice(i, 1);
    if (S.ref && S.ref.id === t.id) { S.ref = null; S.refHor = false; Bridge.send({ t: "ref", id: null }); Bridge.send({ t: "ab", orig: S.orig, ref: false }); }
    Bridge.send({ t: "remove", id: t.id });
    if (S.cur === t) { S.cur = null; S.full = null; S.m = null; if (S.tracks.length) valj(S.tracks[Math.min(i, S.tracks.length - 1)]); }
    ritaAllt();
  }

  // ---------------------------------------------------------------------------------------- rattar
  function ratt(d, hamta, satt) {
    const r = el("div", "ratt");
    r.innerHTML = '<svg viewBox="-20 -20 40 40"><path class="sp"/><path class="vr"/><line class="vs" x1="0" y1="0" x2="0" y2="0"/></svg>';
    const rv = el("div", "rv"), rn = el("div", "rn", d.namn);
    r.appendChild(rv); r.appendChild(rn);
    const A0 = -225, A1 = 45, R = 15;   // 270 grader, öppning nedåt
    const pkt = (a, rr) => [Math.cos((a * Math.PI) / 180) * rr, Math.sin((a * Math.PI) / 180) * rr];
    const bage = (a, b) => { if (b < a) [a, b] = [b, a]; const [x1, y1] = pkt(a, R), [x2, y2] = pkt(b, R); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 ${b - a > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };
    $(".sp", r).setAttribute("d", bage(A0, A1));
    const tva = !d.log && d.min < 0 && d.max > 0;   // rattar kring noll ritas från mitten
    function rita() {
      const v = hamta(), x = klamp(tillNorm(d, v), 0, 1), a = A0 + x * (A1 - A0);
      const fran = tva ? A0 + tillNorm(d, 0) * (A1 - A0) : A0;
      $(".vr", r).setAttribute("d", Math.abs(a - fran) < 0.5 ? "" : bage(fran, a));
      const [x1, y1] = pkt(a, 8), [x2, y2] = pkt(a, R);
      const vs = $(".vs", r); vs.setAttribute("x1", x1); vs.setAttribute("y1", y1); vs.setAttribute("x2", x2); vs.setAttribute("y2", y2);
      rv.textContent = vardeTxt(d, v);
      r.classList.toggle("rord", Math.abs(v - d.std) > 1e-9);
    }
    let y0 = 0, x0 = 0;
    r.onpointerdown = (e) => { r.setPointerCapture(e.pointerId); y0 = e.clientY; x0 = tillNorm(d, hamta()); e.preventDefault(); };
    r.onpointermove = (e) => { if (!r.hasPointerCapture(e.pointerId)) return; const x = klamp(x0 + ((y0 - e.clientY) / 180) * (e.shiftKey ? 0.2 : 1), 0, 1); satt(franNorm(d, x)); rita(); };
    r.onpointerup = (e) => { try { r.releasePointerCapture(e.pointerId); } catch (x) { /* redan sl\u00e4ppt */ } };
    r.ondblclick = () => { satt(d.std); rita(); };
    r.addEventListener("wheel", (e) => { e.preventDefault(); const x = klamp(tillNorm(d, hamta()) - Math.sign(e.deltaY) * (e.shiftKey ? 0.002 : 0.01), 0, 1); satt(franNorm(d, x)); rita(); }, { passive: false });
    r.rita = rita; rita();
    return r;
  }

  // ---------------------------------------------------------------------------------------- kedjans rad och panelen
  function ritaKedja() {
    const k = $("#kedja"); k.textContent = "";
    const t = S.cur, mods = t && t.ok ? t.mods : [];
    $("#kinfo").textContent = t && t.ok ? mods.length + " OF 8 MODULES" : "";
    for (let i = 0; i < 8; i++) {
      const m = mods[i];
      if (m) {
        const d = def(m.typ);
        const b = el("button", "pl8" + (i === S.vald ? " vald" : "") + (m.on ? "" : " av"));
        b.appendChild(el("div", "nr", String(i + 1)));
        b.appendChild(el("div", "nm", d.namn));
        b.appendChild(el("div", "vd", d.vad));
        const pa = el("span", "pa"); pa.appendChild(el("i")); pa.title = m.on ? "On" : "Off";
        pa.onclick = (e) => { e.stopPropagation(); m.on = !m.on; Bridge.send({ t: "on", s: m.plats, on: m.on }); spara(); ritaKedja(); };
        b.appendChild(pa);
        if (GRTYP.has(m.typ)) { const g = el("div", "gr"); g.appendChild(el("i")); g.dataset.plats = m.plats; b.appendChild(g); }
        b.onclick = () => { S.vald = i; ritaKedja(); ritaPanel(); };
        k.appendChild(b);
      } else if (i === mods.length && t && t.ok) {
        const b = el("button", "pl8 ny"); b.innerHTML = '<svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'; b.title = "Add a module";
        b.onclick = (e) => { e.stopPropagation(); meny(b); };
        k.appendChild(b);
      } else k.appendChild(el("div", "pl8 fri"));
    }
  }
  // meny vid en knapp. rader: { rubrik } | { t, s, f, bort } | { inmatning, knapp, f(text) }
  function oppnaMeny(vid, rader) {
    const m = $("#meny"); m.textContent = "";
    const stang = () => m.classList.remove("on");
    rader.forEach((r) => {
      if (r.rubrik) { m.appendChild(el("div", "mr", r.rubrik)); return; }
      if (r.inmatning) {
        const d = el("div", "inm"), inp = el("input"), b = el("button", "", r.knapp);
        inp.placeholder = r.inmatning; inp.maxLength = 28; inp.spellcheck = false;
        const kor = () => { const v = inp.value.trim().toUpperCase(); if (!v) { inp.focus(); return; } stang(); r.f(v); };
        b.onclick = kor; inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") kor(); if (e.key === "Escape") stang(); };
        d.appendChild(inp); d.appendChild(b); m.appendChild(d); return;
      }
      const b = el("button", "", r.t); if (r.s) b.appendChild(el("span", "", r.s));
      b.onclick = () => { stang(); r.f(); };
      if (r.bort) {
        const d = el("div", "rad2"), x = el("button", "bort"); x.innerHTML = '<svg class="ic s" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'; x.title = "Delete this preset";
        x.onclick = () => { stang(); r.bort(); };
        d.appendChild(b); d.appendChild(x); m.appendChild(d);
      } else m.appendChild(b);
    });
    const r = vid.getBoundingClientRect();
    m.classList.add("on");
    m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8)) + "px"; m.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8)) + "px";
  }
  function meny(vid) {   // lägg till en plugg i kedjan
    const rader = [];
    for (let typ = 1; typ < S.defs.length; typ++) {
      const d = def(typ);
      rader.push({ t: d.namn, s: d.vad, f: () => { const t = S.cur, pl = friPlats(t.mods); if (pl < 0) return; t.mods.push(nyPlugg(typ, pl)); S.vald = t.mods.length - 1; kedjaTillMotor(); spara(); ritaKedja(); ritaPanel(); } });
    }
    oppnaMeny(vid, rader);
  }

  // ---------------------------------------------------------------------------------------- presets, AUTO, batch
  // Fabrikens presets: rattvärden per plugg, i pluggens egen ordning (se core/pluggar.h). Utgångspunkter, inte facit.
  const FABRIK = [
    { namn: "CLEAN", vad: "FLAT EQ + LIMITER AT -1 dBTP", mods: [[1, {}], [4, {}]] },
    { namn: "GLUE", vad: "GENTLE COMPRESSION, +2 dB", mods: [[1, { 0: 25 }], [2, { 0: -18, 1: 1.6, 2: 30, 3: 200, 4: 8, 5: 1, 7: 80 }], [4, { 0: 2 }]] },
    { namn: "LOUD", vad: "TIGHTER, +5 dB INTO THE LIMITER", mods: [[1, { 0: 30 }], [2, { 0: -20, 1: 2.5, 2: 15, 3: 150, 5: 2, 7: 80 }], [4, { 0: 5, 2: 80 }]] },
    { namn: "CLUB", vad: "LOW AND AIR LIFT, MONO BASS", mods: [[1, { 0: 28, 1: 80, 2: 1, 12: 10000, 13: 1 }], [2, { 0: -16, 1: 2, 2: 20, 3: 120, 5: 1.5, 7: 100 }], [3, { 0: 105, 1: 120 }], [4, { 0: 4, 1: -0.5, 2: 60 }]] },
    { namn: "SLEEP", vad: "SOFT TOP, SLOW LIMITER, NO PUSH", mods: [[1, { 0: 30, 12: 8000, 13: -1.5 }], [4, { 0: 0, 2: 300 }]] },
    { namn: "SMOOTH", vad: "TAMES HARSH RESONANCES", mods: [[1, { 0: 25 }], [8, { 0: 40 }], [4, {}]] },
    { namn: "WARM", vad: "SATURATION INTO THE LIMITER", mods: [[1, { 0: 25 }], [7, { 0: 6 }], [4, { 0: 2 }]] },
    { namn: "PUNCH", vad: "SOFT CLIPPER SHAVES THE PEAKS FIRST", mods: [[1, { 0: 28 }], [5, { 0: 3, 1: -0.5, 2: 50 }], [4, { 0: 3, 2: 80 }]] },
  ];
  const MAL = [   // AUTO:s mål; taket är -1 dBTP för alla
    { namn: "STREAMING", lufs: -14 }, { namn: "LOUD", lufs: -11 }, { namn: "CLUB", lufs: -9 }, { namn: "SLEEP", lufs: -18 },
  ];
  const TAK_DB = -1;
  const fabrikMods = (f) => f.mods.map(([typ, andr], i) => { const m = nyPlugg(typ, i); Object.keys(andr).forEach((k) => (m.p[Number(k)] = klamp(andr[k], def(typ).p[Number(k)].min, def(typ).p[Number(k)].max))); return m; });
  // en sparad eller automatiskt ställd lista { typ, on, p } som kedja med platser; ogiltiga värden rättas
  function modsFran(lista) {
    const mods = [];
    (lista || []).slice(0, 8).forEach((m) => {
      const d = def(m.typ); if (!d || !m.typ) return;
      mods.push({ typ: m.typ, on: m.on !== false, plats: mods.length, p: d.p.map((q, j) => (m.p && typeof m.p[j] === "number" && isFinite(m.p[j]) ? klamp(m.p[j], q.min, q.max) : q.std)) });
    });
    return mods;
  }
  const kopia = (mods) => mods.map((m) => ({ typ: m.typ, on: m.on, plats: m.plats, p: m.p.slice() }));
  // byter hela kedjan på den öppna låten (preset eller AUTO); den gamla sparas så att UNDO tar tillbaka den
  function bytKedja(mods) {
    const t = S.cur; if (!t || !t.ok) return;
    S.angra = { id: t.id, mods: kopia(t.mods) };
    t.mods = mods; S.vald = Math.min(S.vald, Math.max(0, mods.length - 1));
    kedjaTillMotor(); spara(); ritaAllt();
  }
  function presetMeny(vid) {
    const egna = S.spar.presets || {};
    const rader = [{ rubrik: "BLONDA" }];
    FABRIK.forEach((f) => rader.push({ t: f.namn, s: f.vad, f: () => bytKedja(fabrikMods(f)) }));
    const namn = Object.keys(egna).sort();
    if (namn.length) rader.push({ rubrik: "YOURS" });
    namn.forEach((n) => rader.push({ t: n, s: modsFran(egna[n]).map((m) => def(m.typ).namn).join(" \u00b7 "), f: () => bytKedja(modsFran(egna[n])), bort: () => { delete S.spar.presets[n]; spara(); toast("Preset " + n + " deleted."); } }));
    rader.push({ rubrik: "SAVE THIS CHAIN AS" });
    rader.push({ inmatning: "NAME", knapp: "SAVE", f: (n) => {
      if (FABRIK.some((f) => f.namn === n)) { toast(n + " is a BLONDA preset. Pick another name."); return; }
      if (!S.spar.presets) S.spar.presets = {};
      const fanns = !!S.spar.presets[n];
      S.spar.presets[n] = S.cur.mods.map((m) => ({ typ: m.typ, on: m.on, p: m.p.slice() }));
      spara(); toast("Preset " + n + (fanns ? " replaced." : " saved."));
    } });
    oppnaMeny(vid, rader);
  }
  const flaggTxt = (f) => (f === 1 ? "  \u00b7  STOPPED BEFORE THE TARGET: GOING LOUDER WOULD CRUSH THE DYNAMICS" : f === 2 ? "  \u00b7  THE LEVEL IS AT ITS LIMIT" : "");
  function autoMeny(vid) {
    const rader = [{ rubrik: "AUTO MASTER TO" }];
    MAL.forEach((m) => rader.push({ t: m.namn, s: m.lufs + " LUFS  \u00b7  " + TAK_DB + " dBTP", f: () => { if (!S.cur || !S.cur.ok || S.autoPagar) return; S.autoPagar = true; S.autoP = 0; Bridge.send({ t: "auto", lufs: m.lufs, tak: TAK_DB }); ritaAllt(); } }));
    oppnaMeny(vid, rader);
  }
  function batchMeny(vid) {
    const start = (hur) => {
      const lista = S.tracks.filter((t) => !t.err);
      if (!lista.length) return;
      S.batchPagar = true;
      lista.forEach((t) => (t.batch = { state: "vantar", p: 0 }));
      const items = lista.map((t) => ({ id: t.id, auto: hur.auto || null, mods: hur.auto ? null : (hur.mods ? hur.mods() : t === S.cur && t.ok ? kopia(t.mods) : sparadKedja(t.nyckel) || standardKedja()).map((m) => ({ typ: m.typ, on: m.on, p: m.p.slice() })) }));
      Bridge.send({ t: "batch", items, bits: S.bits });
      ritaAllt();
    };
    const n = S.tracks.filter((t) => !t.err).length;
    const rader = [{ rubrik: "MASTER AND EXPORT ALL " + n + " TRACKS  \u00b7  " + S.bits + " BIT" }];
    rader.push({ t: "EACH TRACK'S OWN CHAIN", s: "AS SAVED PER TRACK", f: () => start({}) });
    rader.push({ rubrik: "AUTO MASTER TO" });
    MAL.forEach((m) => rader.push({ t: m.namn, s: m.lufs + " LUFS  \u00b7  " + TAK_DB + " dBTP", f: () => start({ auto: { lufs: m.lufs, tak: TAK_DB } }) }));
    rader.push({ rubrik: "SAME PRESET ON ALL" });
    FABRIK.forEach((f) => rader.push({ t: f.namn, s: f.vad, f: () => start({ mods: () => fabrikMods(f) }) }));
    Object.keys(S.spar.presets || {}).sort().forEach((k) => rader.push({ t: k, s: "YOURS", f: () => start({ mods: () => modsFran(S.spar.presets[k]) }) }));
    oppnaMeny(vid, rader);
  }
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#meny")) $("#meny").classList.remove("on"); });

  let panel = null;   // { m, rattar, bild, grm, kurva }
  function ritaPanel() {
    const p = $("#panel"); p.textContent = ""; panel = null;
    const t = S.cur;
    if (!t || !t.ok) { p.appendChild(el("div", "ptom", t && t.laddar ? "READING THE FILE \u2026" : "")); return; }
    const m = t.mods[S.vald];
    if (!m) { p.appendChild(el("div", "ptom", "THE CHAIN IS EMPTY \u00b7 ADD A MODULE")); return; }
    const d = def(m.typ);
    const ph = el("div", "ph");
    ph.appendChild(el("span", "t", d.namn)); ph.appendChild(el("span", "v", d.vad)); ph.appendChild(el("span", "fj"));
    const ikn = (svg, title, f, av) => { const b = el("button", "ikn"); b.innerHTML = svg; b.title = title; b.disabled = !!av; b.onclick = f; ph.appendChild(b); return b; };
    const flytta = (steg) => { const i = S.vald, j = i + steg; if (j < 0 || j >= t.mods.length) return; [t.mods[i], t.mods[j]] = [t.mods[j], t.mods[i]]; S.vald = j; kedjaTillMotor(); spara(); ritaKedja(); ritaPanel(); };
    ikn('<svg class="ic s" viewBox="0 0 24 24"><path d="M14 6l-6 6 6 6"/></svg>', "Move earlier in the chain", () => flytta(-1), S.vald === 0);
    ikn('<svg class="ic s" viewBox="0 0 24 24"><path d="M10 6l6 6-6 6"/></svg>', "Move later in the chain", () => flytta(1), S.vald === t.mods.length - 1);
    const nol = el("button", "kn", "DEFAULTS"); nol.onclick = () => { m.p = d.p.map((q) => q.std); kedjaTillMotor(); spara(); ritaPanel(); }; ph.appendChild(nol);
    const bort = el("button", "kn", "REMOVE"); bort.onclick = () => { t.mods.splice(S.vald, 1); S.vald = Math.max(0, Math.min(S.vald, t.mods.length - 1)); kedjaTillMotor(); spara(); ritaKedja(); ritaPanel(); }; ph.appendChild(bort);
    p.appendChild(ph);

    const pk = el("div", "pk"), rl = el("div", "rattar");
    panel = { m, rattar: [], bild: null, grm: null, kurva: null };
    d.p.forEach((q, i) => {
      const r = ratt(q, () => m.p[i], (v) => { m.p[i] = v; Bridge.send({ t: "p", s: m.plats, i, v }); spara(); if (m.typ === 1) begarKurva(); });
      panel.rattar.push(r); rl.appendChild(r);
    });
    const stor = m.typ === 1 || m.typ === 8 || m.typ === 9;   // stor bild med rattarna i en rad under
    if (stor) rl.style.gridTemplateColumns = "repeat(" + d.p.length + ", minmax(0, 1fr))";
    Bridge.send({ t: "visa", s: m.typ === 8 || m.typ === 9 ? m.plats : null });
    if (stor || m.typ === 2 || m.typ === 5 || m.typ === 6) {
      pk.classList.add(stor ? "kol" : "sida");
      const b = el("div", "bild"), c = el("canvas"); b.appendChild(c); pk.appendChild(b); panel.bild = c;
      if (m.typ === 1) tonDrag(c, m);
    } else pk.classList.add("bara");
    pk.appendChild(rl);
    if (GRTYP.has(m.typ)) { const g = el("div", "grm"), c = el("canvas"); g.appendChild(c); pk.appendChild(g); panel.grm = c; }
    p.appendChild(pk);
    if (m.typ === 1) begarKurva();
  }

  // TON: kurvan räknas av ljudkärnan själv (samma filter som hörs)
  const KN = 240;
  let kurvaNr = 0;
  function begarKurva() { const t = S.cur; if (!panel || panel.m.typ !== 1 || !t) return; Bridge.send({ t: "kurva", id: ++kurvaNr, p: panel.m.p.concat([0]).slice(0, 16), fs: t.fs, n: KN }); }
  const fX = (f, w) => (Math.log(f / 20) / Math.log(1000)) * w;
  const xF = (x, w) => 20 * Math.pow(1000, klamp(x / w, 0, 1));
  const DB = 15;   // kurvans skala, ±15 dB
  // TON:s handtag: [frekvensratt, nivåratt, Q-ratt]
  const TON_H = [[1, 2, -1, "L"], [3, 4, 5, "1"], [6, 7, 8, "2"], [9, 10, 11, "3"], [12, 13, -1, "H"]];
  function ritaTon() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), line = farg("--line"), mute = farg("--mute"), a = farg("--a");
    const y = (db) => h / 2 - (db / DB) * (h / 2 - 8);
    g.lineWidth = 1; g.strokeStyle = line; g.fillStyle = mute; g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "top";
    [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((f) => { const x = Math.round(fX(f, w)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 4, 4); });
    [-12, -6, 0, 6, 12].forEach((db) => { const yy = Math.round(y(db)) + 0.5; g.globalAlpha = db === 0 ? 1 : 0.5; g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke(); g.globalAlpha = 1; if (db) g.fillText((db > 0 ? "+" : "") + db, 4, yy + 3); });
    // låtens spektrum svagt bakom kurvan
    if (S.m && S.m.spec) { g.fillStyle = farg("--svag"); g.beginPath(); g.moveTo(0, h); const n = S.m.spec.length; for (let i = 0; i < n; i++) g.lineTo(((i + 0.5) / n) * w, h - klamp((S.m.spec[i] + 84) / 84, 0, 1) * h); g.lineTo(w, h); g.fill(); }
    if (panel.kurva) {
      const k = panel.kurva;
      g.beginPath(); for (let i = 0; i < k.length; i++) { const x = (i / (k.length - 1)) * w, yy = y(klamp(k[i], -DB * 1.2, DB * 1.2)); if (i) g.lineTo(x, yy); else g.moveTo(x, yy); }
      g.strokeStyle = ink; g.lineWidth = 1.6; g.stroke();
      g.lineTo(w, y(0)); g.lineTo(0, y(0)); g.closePath(); g.fillStyle = a; g.globalAlpha = 0.22; g.fill(); g.globalAlpha = 1;
    }
    // handtagen
    g.textBaseline = "middle"; g.textAlign = "center"; g.font = '500 9px "BLONDA Mono", monospace';
    TON_H.forEach((q, i) => {
      const x = fX(m.p[q[0]], w), yy = y(m.p[q[1]]);
      g.beginPath(); g.arc(x, yy, 9, 0, 7); g.fillStyle = panel.drag === i ? a : farg("--bg"); g.fill(); g.strokeStyle = ink; g.lineWidth = 1.2; g.stroke();
      g.fillStyle = panel.drag === i ? farg("--a-ink") : ink; g.fillText(q[3], x, yy + 0.5);
    });
    if (m.p[0] > 10.5) { const x = Math.round(fX(m.p[0], w)) + 0.5; g.strokeStyle = ink; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.setLineDash([]); }
    g.textAlign = "left";
  }
  function tonDrag(c, m) {
    const d = def(1).p;
    const traff = (e) => { const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, h = r.height; let b = -1, bd = 18 * 18; TON_H.forEach((q, i) => { const dx = fX(m.p[q[0]], r.width) - x, dy = h / 2 - (m.p[q[1]] / DB) * (h / 2 - 8) - y; const dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; b = i; } }); return b; };
    const satt = (i, v) => { v = klamp(v, d[i].min, d[i].max); m.p[i] = v; Bridge.send({ t: "p", s: m.plats, i, v }); if (panel.rattar[i]) panel.rattar[i].rita(); };
    c.onpointerdown = (e) => { const i = traff(e); if (i < 0) return; panel.drag = i; c.setPointerCapture(e.pointerId); };
    c.onpointermove = (e) => {
      if (panel.drag == null || !c.hasPointerCapture(e.pointerId)) { c.style.cursor = traff(e) >= 0 ? "grab" : "default"; return; }
      const r = c.getBoundingClientRect(), q = TON_H[panel.drag];
      satt(q[0], xF(e.clientX - r.left, r.width)); satt(q[1], ((r.height / 2 - (e.clientY - r.top)) / (r.height / 2 - 8)) * DB);
      spara(); begarKurva();
    };
    c.onpointerup = (e) => { panel.drag = null; try { c.releasePointerCapture(e.pointerId); } catch (x) { /* redan sl\u00e4ppt */ } };
    c.ondblclick = (e) => { const i = traff(e); if (i < 0) return; satt(TON_H[i][1], 0); spara(); begarKurva(); };
    c.addEventListener("wheel", (e) => { const i = traff(e); if (i < 0 || TON_H[i][2] < 0) return; e.preventDefault(); const qi = TON_H[i][2]; satt(qi, m.p[qi] * (e.deltaY > 0 ? 0.92 : 1.087)); spara(); begarKurva(); }, { passive: false });
  }
  // TRYCK: in mot ut (tröskel, ratio och knä), med nivån just nu som en prick
  function ritaTryck() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), line = farg("--line"), mute = farg("--mute");
    const s = Math.min(w, h) - 24, x0 = (w - s) / 2, y0 = (h - s) / 2, LO = -48;
    const X = (db) => x0 + ((db - LO) / -LO) * s, Y = (db) => y0 + s - ((db - LO) / -LO) * s;
    g.strokeStyle = line; g.lineWidth = 1; g.fillStyle = mute; g.font = '8px "BLONDA Mono", monospace';
    for (let db = LO; db <= 0; db += 12) { g.beginPath(); g.moveTo(Math.round(X(db)) + 0.5, y0); g.lineTo(Math.round(X(db)) + 0.5, y0 + s); g.moveTo(x0, Math.round(Y(db)) + 0.5); g.lineTo(x0 + s, Math.round(Y(db)) + 0.5); g.stroke(); if (db > LO) g.fillText(String(db), X(db) + 3, y0 + s - 10); }
    g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(LO), Y(LO)); g.lineTo(X(0), Y(0)); g.stroke(); g.setLineDash([]);
    const thr = m.p[0], slope = 1 - 1 / Math.max(1, m.p[1]), kna = m.p[4], upp = m.p[5];
    const ut = (db) => { const o = db - thr; let gr = 0; if (kna > 0.01 && o > -kna / 2 && o < kna / 2) { const x = o + kna / 2; gr = (-slope * x * x) / (2 * kna); } else if (o > 0) gr = -slope * o; return db + gr + upp; };
    g.beginPath(); for (let db = LO; db <= 0; db += 0.5) { const x = X(db), y = klamp(Y(ut(db)), y0, y0 + s); if (db === LO) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = ink; g.lineWidth = 1.6; g.stroke();
    const xt = Math.round(X(thr)) + 0.5; g.lineWidth = 1; g.strokeStyle = farg("--a"); g.beginPath(); g.moveTo(xt, y0); g.lineTo(xt, y0 + s); g.stroke();
  }
  // KLIPP: in mot ut (taket och det mjuka knät)
  function ritaKlipp() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), line = farg("--line"), mute = farg("--mute");
    const s = Math.min(w, h) - 24, x0 = (w - s) / 2, y0 = (h - s) / 2, LO = -24, HI = 6;
    const X = (db) => x0 + ((db - LO) / (HI - LO)) * s, Y = (db) => y0 + s - ((db - LO) / (HI - LO)) * s;
    g.strokeStyle = line; g.lineWidth = 1; g.fillStyle = mute; g.font = '8px "BLONDA Mono", monospace';
    for (let db = LO; db <= HI; db += 6) { g.beginPath(); g.moveTo(Math.round(X(db)) + 0.5, y0); g.lineTo(Math.round(X(db)) + 0.5, y0 + s); g.moveTo(x0, Math.round(Y(db)) + 0.5); g.lineTo(x0 + s, Math.round(Y(db)) + 0.5); g.stroke(); if (db > LO) g.fillText(String(db), X(db) + 3, y0 + s - 10); }
    g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(LO), Y(LO)); g.lineTo(X(HI), Y(HI)); g.stroke(); g.setLineDash([]);
    const drive = m.p[0], C = Math.pow(10, m.p[1] / 20), t = C * (1 - 0.6 * m.p[2] * 0.01);
    const ut = (db) => { const a = Math.pow(10, (db + drive) / 20); const y = a <= t ? a : C - t > 1e-9 ? t + (C - t) * Math.tanh((a - t) / (C - t)) : C; return 20 * Math.log10(y); };
    g.beginPath(); for (let db = LO; db <= HI; db += 0.25) { const x = X(db), y = klamp(Y(ut(db)), y0, y0 + s); if (db === LO) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = ink; g.lineWidth = 1.6; g.stroke();
    const yc = Math.round(Y(m.p[1])) + 0.5; g.lineWidth = 1; g.strokeStyle = farg("--a"); g.beginPath(); g.moveTo(x0, yc); g.lineTo(x0 + s, yc); g.stroke();
  }
  // BAND: de tre banden över frekvensen, med låtens spektrum bakom och varje bands tröskel som en linje
  function ritaBand() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), line = farg("--line"), mute = farg("--mute"), a = farg("--a");
    g.lineWidth = 1; g.strokeStyle = line; g.fillStyle = mute; g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "top";
    [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((f) => { const x = Math.round(fX(f, w)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 4, 4); });
    if (S.m && S.m.spec) { g.fillStyle = farg("--svag"); g.beginPath(); g.moveTo(0, h); const n = S.m.spec.length; for (let i = 0; i < n; i++) g.lineTo(((i + 0.5) / n) * w, h - klamp((S.m.spec[i] + 84) / 84, 0, 1) * h); g.lineTo(w, h); g.fill(); }
    const x1 = fX(m.p[0], w), x2 = fX(Math.max(m.p[1], m.p[0] * 1.5), w), kant = [0, x1, x2, w], namn = ["LOW", "MID", "HIGH"];
    const Y = (db) => 18 + ((0 - db) / 40) * (h - 30);   // tröskeln: 0 dB uppe, -40 nere
    g.textBaseline = "middle";
    for (let b = 0; b < 3; b++) {
      const thr = m.p[2 + b], y = Math.round(Y(thr)) + 0.5, pa = thr < -0.05;
      g.strokeStyle = pa ? ink : line; g.lineWidth = pa ? 1.6 : 1;
      g.beginPath(); g.moveTo(kant[b] + 4, y); g.lineTo(kant[b + 1] - 4, y); g.stroke();
      g.fillStyle = pa ? ink : mute; g.textAlign = "center";
      g.fillText(namn[b] + (pa ? "  " + thr.toFixed(0) + " dB" : "  OFF"), (kant[b] + kant[b + 1]) / 2, y + (y < h - 20 ? 10 : -10));
      const gn = m.p[8 + b]; if (Math.abs(gn) > 0.05) g.fillText((gn > 0 ? "+" : "") + gn.toFixed(1) + " dB", (kant[b] + kant[b + 1]) / 2, h - 10);
    }
    g.textAlign = "left"; g.lineWidth = 1; g.strokeStyle = a;
    [x1, x2].forEach((x) => { g.beginPath(); g.moveTo(Math.round(x) + 0.5, 0); g.lineTo(Math.round(x) + 0.5, h); g.stroke(); });
  }
  const spekBak = (g, w, h) => { if (!(S.m && S.m.spec)) return; g.fillStyle = farg("--svag"); g.beginPath(); g.moveTo(0, h); const n = S.m.spec.length; for (let i = 0; i < n; i++) g.lineTo(((i + 0.5) / n) * w, h - klamp((S.m.spec[i] + 84) / 84, 0, 1) * h); g.lineTo(w, h); g.fill(); };
  const frekNat = (g, w, h) => { g.lineWidth = 1; g.strokeStyle = farg("--line"); g.fillStyle = farg("--mute"); g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "top"; [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((f) => { const x = Math.round(fX(f, w)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 4, 4); }); };
  // LUGN: låtens spektrum, och ovanifrån det som dämpas just nu (ju längre ner, desto mer)
  function ritaLugn() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a");
    frekNat(g, w, h); spekBak(g, w, h);
    const x1 = fX(m.p[4], w), x2 = fX(Math.max(m.p[5], m.p[4] * 1.5), w);
    g.fillStyle = farg("--svag"); g.fillRect(0, 0, x1, h); g.fillRect(x2, 0, w - x2, h);   // utanför området
    const red = S.m && S.m.red, Y = (db) => 16 + (klamp(-db, 0, 18) / 18) * (h - 28);
    g.strokeStyle = farg("--line"); g.fillStyle = mute;
    [-6, -12, -18].forEach((db) => { const y = Math.round(Y(db)) + 0.5; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.fillText(String(db), 4, y + 3); });
    if (red) {
      const n = red.length;
      g.beginPath(); g.moveTo(0, Y(0)); for (let i = 0; i < n; i++) g.lineTo(((i + 0.5) / n) * w, Y(red[i])); g.lineTo(w, Y(0)); g.closePath();
      g.fillStyle = a; g.globalAlpha = 0.85; g.fill(); g.globalAlpha = 1;
      g.beginPath(); for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n) * w, y = Y(red[i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.strokeStyle = ink; g.lineWidth = 1.4; g.stroke();
    }
    if (m.p[7] > 0.5) { g.fillStyle = ink; g.font = '500 9px "BLONDA Mono", monospace'; g.textAlign = "right"; g.fillText("DELTA: YOU HEAR WHAT IS REMOVED", w - 8, h - 14); g.textAlign = "left"; }
  }
  // DYN: kurvan just nu (rör sig med musiken) och varje bands största rörelse som en ring
  function ritaDyn() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a");
    frekNat(g, w, h); spekBak(g, w, h);
    const y = (db) => h / 2 - (db / DB) * (h / 2 - 8);
    g.strokeStyle = farg("--line"); g.fillStyle = mute;
    [-12, -6, 0, 6, 12].forEach((db) => { const yy = Math.round(y(db)) + 0.5; g.globalAlpha = db === 0 ? 1 : 0.5; g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke(); g.globalAlpha = 1; if (db) g.fillText((db > 0 ? "+" : "") + db, 4, yy + 3); });
    const red = S.m && S.m.red;
    if (red) {
      const n = red.length;
      g.beginPath(); for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n) * w, yy = y(red[i]); if (i) g.lineTo(x, yy); else g.moveTo(x, yy); }
      g.strokeStyle = ink; g.lineWidth = 1.6; g.stroke();
      g.lineTo(w, y(0)); g.lineTo(0, y(0)); g.closePath(); g.fillStyle = a; g.globalAlpha = 0.3; g.fill(); g.globalAlpha = 1;
    }
    g.textBaseline = "middle"; g.textAlign = "center"; g.font = '500 9px "BLONDA Mono", monospace';
    for (let b = 0; b < 3; b++) {
      const x = fX(m.p[3 * b], w), yy = y(m.p[3 * b + 2]);
      g.setLineDash([2, 3]); g.strokeStyle = mute; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y(0)); g.lineTo(x, yy); g.stroke(); g.setLineDash([]);
      g.beginPath(); g.arc(x, yy, 9, 0, 7); g.fillStyle = farg("--bg"); g.fill(); g.strokeStyle = ink; g.lineWidth = 1.2; g.stroke();
      g.fillStyle = ink; g.fillText(String(b + 1), x, yy + 0.5);
    }
    g.textAlign = "left";
  }
  // sänkningen som stapel uppifrån (0 till -18 dB)
  function ritaGr(c, db) {
    const [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), top = 22, bot = h - 10, R = 18;
    g.fillStyle = farg("--svag"); g.fillRect(w / 2 - 5, top, 10, bot - top);
    const d = klamp(Math.abs(db), 0, R); g.fillStyle = ink; g.fillRect(w / 2 - 5, top, 10, (d / R) * (bot - top));
    g.fillStyle = mute; g.font = '7.5px "BLONDA Mono", monospace'; g.textAlign = "center"; g.fillText("GR", w / 2, 8);
    g.fillStyle = ink; g.font = '9px "BLONDA Mono", monospace'; g.fillText(d < 0.05 ? "0.0" : (db > 0 ? "+" : "-") + d.toFixed(1), w / 2, 18);
    g.textAlign = "left";
  }

  // ---------------------------------------------------------------------------------------- vågformen
  // Vågformen visar både originalet och mastern (hela låten, räknad i bakgrunden efter varje ändring).
  // Den man lyssnar på ritas i bläck, den andra i gult bakom eller framför, så att skillnaden syns.
  function ritaVag() {
    const c = $("#vag canvas"), [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const t = S.cur; if (!t || !t.ok || !t.peaks) return;
    const mp = S.full && S.full.peaks && S.full.peaks.length === t.peaks.length ? S.full.peaks : null;
    const pos = S.m ? S.m.v[MV.LAGE] / t.n : 0, px = pos * w, n = t.peaks.length / 2, mid = h / 2, amp = h / 2 - 8;
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a");
    if (S.loop) { g.fillStyle = ink; g.globalAlpha = 0.08; g.fillRect((S.loop[0] / t.n) * w, 0, ((S.loop[1] - S.loop[0]) / t.n) * w, h); g.globalAlpha = 1; }
    const hord = S.orig || !mp ? t.peaks : mp, annan = !mp ? null : S.orig ? mp : t.peaks;
    const kol = (pk, i, j) => { let mn = 1, mx = -1; for (let k = i; k < j; k++) { if (pk[2 * k] < mn) mn = pk[2 * k]; if (pk[2 * k + 1] > mx) mx = pk[2 * k + 1]; } return [mid - klamp(mx, -1, 1) * amp, mid - klamp(mn, -1, 1) * amp]; };
    for (let x = 0; x < w; x++) {
      const i = Math.min(n - 1, Math.floor((x / w) * n)), j = Math.min(n, Math.max(i + 1, Math.floor(((x + 1) / w) * n)));
      const [h1, h2] = kol(hord, i, j);
      const ritaHord = () => { g.fillStyle = x < px ? ink : mute; g.fillRect(x, h1, 1, Math.max(1, h2 - h1)); };
      if (!annan) { ritaHord(); continue; }
      const [a1, a2] = kol(annan, i, j);
      const ritaAnnan = () => { g.fillStyle = a; g.fillRect(x, a1, 1, Math.max(1, a2 - a1)); };
      if (a2 - a1 >= h2 - h1) { ritaAnnan(); ritaHord(); } else { ritaHord(); ritaAnnan(); }   // den större bakom
    }
    g.fillStyle = ink; g.fillRect(Math.round(px), 0, 1, h);
    if (mp) {   // liten förklaring uppe till vänster
      g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "middle";
      const rad = (x, f, txt) => { g.fillStyle = f; g.fillRect(x, 7, 7, 7); g.fillStyle = mute; g.fillText(txt, x + 12, 11); return x + 12 + g.measureText(txt).width + 14; };
      const x2 = rad(10, S.orig ? a : ink, "MASTER"); rad(x2, S.orig ? ink : a, "ORIGINAL");
    }
  }
  (function vagMus() {
    const c = $("#vag canvas"); let x0 = null, drog = false;
    const samp = (e) => { const r = c.getBoundingClientRect(); return Math.round(klamp((e.clientX - r.left) / r.width, 0, 1) * S.cur.n); };
    c.onpointerdown = (e) => { if (!S.cur || !S.cur.ok) return; c.setPointerCapture(e.pointerId); x0 = e.clientX; drog = false; };
    c.onpointermove = (e) => {
      if (x0 == null || !c.hasPointerCapture(e.pointerId)) return;
      if (Math.abs(e.clientX - x0) > 5) drog = true;
      if (drog) { const r = c.getBoundingClientRect(), a = Math.round(klamp((x0 - r.left) / r.width, 0, 1) * S.cur.n), b = samp(e); S.loop = a < b ? [a, b] : [b, a]; }
    };
    c.onpointerup = (e) => {
      if (x0 == null) return; x0 = null;
      if (drog && S.loop && S.loop[1] - S.loop[0] > S.cur.fs * 0.05) { Bridge.send({ t: "loop", a: S.loop[0], b: S.loop[1] }); Bridge.send({ t: "seek", pos: S.loop[0] }); }
      else { if (drog) { S.loop = null; Bridge.send({ t: "loop", a: 0, b: 0 }); } Bridge.send({ t: "seek", pos: samp(e) }); }
    };
    c.ondblclick = () => { S.loop = null; Bridge.send({ t: "loop", a: 0, b: 0 }); };
  })();

  // ---------------------------------------------------------------------------------------- mätarna
  const hall = { spec: null };
  function ritaSpektrum() {
    const c = $("#spek canvas"), [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const line = farg("--line"), mute = farg("--mute"), ink = farg("--ink");
    g.strokeStyle = line; g.fillStyle = mute; g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "top"; g.lineWidth = 1;
    [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((f) => { const x = Math.round(fX(f, w)) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 4, 4); });
    const sp = S.m && S.m.spec; if (!sp) return;
    const n = sp.length, bw = w / n, Y = (db) => h - klamp((db + 84) / 84, 0, 1) * h;
    if (!hall.spec || hall.spec.length !== n) hall.spec = new Float32Array(n).fill(-120);
    g.fillStyle = ink;
    for (let i = 0; i < n; i++) { const y = Y(sp[i]); g.fillRect(i * bw + 0.5, y, Math.max(1, bw - 1), h - y); hall.spec[i] = Math.max(sp[i], hall.spec[i] - 0.25); }
    g.fillStyle = farg("--a");
    for (let i = 0; i < n; i++) { const y = Y(hall.spec[i]); if (y < h - 1) g.fillRect(i * bw + 0.5, y - 1, Math.max(1, bw - 1), 2); }
    ritaSnitt(g, w, h, Y);
  }
  // hela låtens genomsnittliga spektrum som linjer: mastern, och referensen (flyttad till samma nivå, så att formen jämförs)
  function ritaSnitt(g, w, h, Y) {
    const ms = S.full && S.full.snitt, rs = S.ref && S.ref.state === "done" && S.ref.snitt;
    if (!rs || !ms || ms.length !== rs.length) return;
    const n = ms.length;
    let d = 0, k = 0; for (let i = 8; i < n - 6; i++) if (ms[i] > -80 && rs[i] > -80) { d += ms[i] - rs[i]; k++; }
    d = k ? d / k : 0;
    const linje = (v, off, f, lw) => { g.beginPath(); let p = false; for (let i = 0; i < n; i++) { if (v[i] <= -90) continue; const x = ((i + 0.5) / n) * w, y = Y(v[i] + off); if (p) g.lineTo(x, y); else g.moveTo(x, y); p = true; } g.strokeStyle = f; g.lineWidth = lw; g.stroke(); };
    linje(rs, d, farg("--bg"), 4.5); linje(rs, d, farg("--a"), 2.2);
    linje(ms, 0, farg("--bg"), 3.5); linje(ms, 0, farg("--ink"), 1.4);
    g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "middle"; g.textAlign = "right";
    const t2 = "REFERENCE (LEVEL MATCHED)", t1 = "MASTER, WHOLE TRACK";
    let x = w - 10; g.fillStyle = farg("--mute"); g.fillText(t2, x, 25); x -= g.measureText(t2).width + 6; g.fillStyle = farg("--a"); g.fillRect(x - 12, 24, 12, 2.5);
    x -= 26; g.fillStyle = farg("--mute"); g.fillText(t1, x, 25); x -= g.measureText(t1).width + 6; g.fillStyle = farg("--ink"); g.fillRect(x - 12, 24, 12, 1.5);
    g.textAlign = "left";
  }
  function ritaStaplar() {
    const c = $("#staplar"), [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const v = S.m ? S.m.v : null, ink = farg("--ink"), mute = farg("--mute"), svag = farg("--svag"), a = farg("--a");
    const LO = -42, x0 = 34, x1 = w - 16, X = (db) => x0 + klamp((db - LO) / -LO, 0, 1) * (x1 - x0);
    g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "middle";
    const rad = (y, namn, db, hojd) => { g.fillStyle = mute; g.fillText(namn, 16, y + hojd / 2); g.fillStyle = svag; g.fillRect(x0, y, x1 - x0, hojd); if (db > LO) { g.fillStyle = ink; g.fillRect(x0, y, X(db) - x0, hojd); } };
    rad(12, "M", v ? v[MV.MOM] : TYST, 12); rad(28, "S", v ? v[MV.KORT] : TYST, 12);
    rad(50, "L", v ? v[MV.PKL] : TYST, 6); rad(59, "R", v ? v[MV.PKR] : TYST, 6);
    if (v && v[MV.TP] > LO) { g.fillStyle = a; g.fillRect(X(Math.min(0, v[MV.TP])) - 1, 48, 2, 19); }
    g.fillStyle = mute; g.textBaseline = "top";
    [-36, -24, -18, -12, -6, 0].forEach((db) => { const x = X(db); g.fillRect(Math.round(x), 70, 1, 4); g.textAlign = db === 0 ? "right" : "center"; g.fillText(String(db), db === 0 ? x1 : x, 77); });
    g.textAlign = "left";
  }
  function ritaGon() {
    const c = $("#gon"), [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const line = farg("--line"), cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 14;
    g.strokeStyle = line; g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx, cy - R); g.lineTo(cx + R, cy); g.lineTo(cx, cy + R); g.lineTo(cx - R, cy); g.closePath(); g.stroke();
    g.beginPath(); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.stroke();
    g.fillStyle = farg("--mute"); g.font = '8px "BLONDA Mono", monospace'; g.textAlign = "center"; g.fillText("M", cx, cy - R - 4); g.fillText("L", cx - R * 0.56, cy - R * 0.56); g.fillText("R", cx + R * 0.56, cy - R * 0.56); g.textAlign = "left";
    const gn = S.m && S.m.gon; if (!gn) return;
    g.fillStyle = farg("--ink");
    const n = gn.length / 2, k = R * 0.7071;
    for (let i = 0; i < n; i++) {
      const l = gn[2 * i], r = gn[2 * i + 1];
      // mitt uppåt, sida åt sidorna (45 grader vridet)
      const x = cx + klamp((r - l) * k, -R, R), y = cy - klamp((l + r) * k, -R, R);
      g.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
    }
  }
  function ritaKorr() {
    const c = $("#korr"), [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const k = S.m ? S.m.v[MV.KORR] : 0, x0 = 28, x1 = w - 28, mid = (x0 + x1) / 2, y = h / 2 - 3;
    g.fillStyle = farg("--svag"); g.fillRect(x0, y, x1 - x0, 6);
    g.fillStyle = k < 0 ? farg("--a") : farg("--ink");
    const x = mid + (k * (x1 - x0)) / 2; g.fillRect(Math.min(mid, x), y, Math.abs(x - mid), 6);
    g.fillStyle = farg("--ink"); g.fillRect(Math.round(mid), y - 3, 1, 12);
    g.fillStyle = farg("--mute"); g.font = '8px "BLONDA Mono", monospace'; g.textBaseline = "middle"; g.fillText("-1", 10, h / 2); g.textAlign = "right"; g.fillText("+1", w - 10, h / 2); g.textAlign = "left";
  }

  function ritaTal() {
    const t = S.cur, v = S.m ? S.m.v : null, f = S.full;
    prickar($("#dInt"), f && f.lufs != null && f.lufs > TYST ? f.lufs.toFixed(1) : "--.-", { mitt: false });
    $("#oInt").textContent = t && t.ok && t.orig ? lu(t.orig.lufs, "LUFS") + "  \u00b7  " + lu(t.orig.tp, "dBTP") : "\u2013";
    $("#fTp").textContent = f && f.tp != null ? lu(f.tp, "dBTP") : "\u2013";
    $("#fLra").textContent = f && f.lra != null ? f.lra.toFixed(1) + " LU" : "\u2013";
    $("#fProg").classList.toggle("on", !!(f && f.state === "run"));
    if (f) $("#fProg i").style.width = Math.round((f.p || 0) * 100) + "%";
    $("#nMom").textContent = v ? lu(v[MV.MOM]) : "\u2013"; $("#nKort").textContent = v ? lu(v[MV.KORT]) : "\u2013"; $("#nInt").textContent = v ? lu(v[MV.INT]) : "\u2013";
    $("#nTp").textContent = v ? lu(v[MV.TPMAX], "dBTP") + (v[MV.KLIPP] > 0 ? "  \u00b7  OVER" : "") : "\u2013";
    $("#nKorr").textContent = v ? (v[MV.KORR] >= 0 ? "+" : "") + v[MV.KORR].toFixed(2) : "\u2013";
    const harRef = !!(S.ref && S.ref.state === "done");
    $("#horN").textContent = S.refHor && harRef ? "REFERENCE" : S.orig ? "ORIGINAL" : "MASTER";
    $("#refRad").hidden = !harRef; if (harRef) $("#rInt").textContent = lu(S.ref.lufs, "LUFS") + "  \u00b7  " + lu(S.ref.tp, "dBTP");
    $("#tid").innerHTML = "";
    $("#tid").append(tidTxt(t && t.ok && v ? v[MV.LAGE] / t.fs : 0, true) + " ", el("i", "", "/ " + (t && t.ok ? tidTxt(t.n / t.fs) : "0:00")));
    $("#app").classList.toggle("spelar", !!(v && v[MV.SPELAR]));
    document.querySelectorAll("#kedja .gr").forEach((gr) => { const db = v ? v[MV.GR + Number(gr.dataset.plats)] : 0; gr.firstChild.style.width = klamp((Math.abs(db) / 12) * 100, 0, 100) + "%"; });
  }

  function ritaAllt() {
    const t = S.cur, ok = !!(t && t.ok);
    $("#vag").classList.toggle("har", ok || !!(t && t.laddar));
    $("#play").disabled = !ok; $("#exp").disabled = !ok || !!S.exporterar || !!S.autoPagar;
    $("#fmt").textContent = ok ? (t.fs / 1000).toFixed(t.fs % 1000 ? 1 : 0) + " KHZ" + (t.bits ? " \u00b7 " + t.bits + (t.flyt ? " BIT FLOAT" : " BIT") : "") + (t.ch === 1 ? " \u00b7 MONO" : "") : "";
    const harRef = !!(S.ref && S.ref.state === "done"), hor = S.refHor && harRef ? 2 : S.orig ? 1 : 0;
    document.querySelectorAll("#ab button").forEach((b) => { b.classList.toggle("on", Number(b.dataset.v) === hor); if (b.dataset.v === "2") b.hidden = !harRef; });
    $("#ref").classList.toggle("on", !!S.ref); $("#ref").disabled = !S.tracks.some((x) => !x.err);
    $("#bits").textContent = S.bits + " BIT";
    $("#match").classList.toggle("on", S.match);
    $("#preset").disabled = !ok; $("#auto").disabled = !ok || !!S.autoPagar || !!S.exporterar;
    $("#auto").textContent = S.autoPagar ? "AUTO " + Math.round((S.autoP || 0) * 100) + " %" : "AUTO";
    $("#angra").hidden = !(ok && S.angra && S.angra.id === t.id);
    $("#batch").disabled = !!S.batchPagar || !S.tracks.some((x) => !x.err);
    $("#batch").textContent = S.batchPagar ? "BATCH \u2026" : "BATCH";
    $("#exp").textContent = S.exporterar ? "EXPORTING " + Math.round((S.expP || 0) * 100) + " %" : "EXPORT";
    ritaLista(); ritaKedja(); ritaPanel();
  }

  let grVisad = 0;
  function bild() {
    ritaVag(); ritaSpektrum(); ritaStaplar(); ritaGon(); ritaKorr(); ritaTal();
    if (panel) {
      if (panel.m.typ === 1 && panel.bild) ritaTon();
      if (panel.m.typ === 2 && panel.bild) ritaTryck();
      if (panel.m.typ === 5 && panel.bild) ritaKlipp();
      if (panel.m.typ === 6 && panel.bild) ritaBand();
      if (panel.m.typ === 8 && panel.bild) ritaLugn();
      if (panel.m.typ === 9 && panel.bild) ritaDyn();
      if (panel.grm) { const db = S.m ? S.m.v[MV.GR + panel.m.plats] : 0; grVisad = Math.abs(db) > Math.abs(grVisad) ? db : grVisad + (db - grVisad) * 0.25; ritaGr(panel.grm, grVisad); }
    }
    requestAnimationFrame(bild);
  }

  // ---------------------------------------------------------------------------------------- knappar och tangenter
  function spela(on) { const t = S.cur; if (!t || !t.ok) return; Bridge.send({ t: "play", on: on == null ? !(S.m && S.m.v[MV.SPELAR]) : on }); }
  // vad man lyssnar på: 0 = mastern, 1 = originalet, 2 = referensen
  function sattHor(v) { S.refHor = v === 2; if (v !== 2) S.orig = v === 1; Bridge.send({ t: "ab", orig: S.orig, ref: S.refHor }); ritaAllt(); }
  function sattOrig(o) { sattHor(o ? 1 : 0); }
  function refMeny(vid) {
    const rader = [{ rubrik: "COMPARE WITH A FINISHED TRACK" }];
    S.tracks.filter((t) => !t.err).forEach((t) => rader.push({ t: t.name, s: S.ref && S.ref.id === t.id ? "CURRENT REFERENCE" : "USE AS REFERENCE", f: () => { S.ref = { id: t.id, state: "run" }; Bridge.send({ t: "ref", id: t.id }); ritaAllt(); } }));
    if (S.ref) rader.push({ t: "NO REFERENCE", s: "REMOVE THE COMPARISON", f: () => { S.ref = null; S.refHor = false; Bridge.send({ t: "ref", id: null }); Bridge.send({ t: "ab", orig: S.orig, ref: false }); ritaAllt(); } });
    oppnaMeny(vid, rader);
  }
  $("#play").onclick = () => spela();
  $("#add").onclick = () => Bridge.send({ t: "add" });
  document.querySelectorAll("#ab button").forEach((b) => (b.onclick = () => sattHor(Number(b.dataset.v))));
  $("#ref").onclick = (e) => { e.stopPropagation(); refMeny(e.currentTarget); };
  $("#bits").onclick = () => { S.bits = S.bits === 24 ? 16 : 24; spara(); ritaAllt(); };
  $("#match").onclick = () => { S.match = !S.match; Bridge.send({ t: "match", on: S.match }); spara(); ritaAllt(); };
  $("#nolla").onclick = () => Bridge.send({ t: "reset" });
  $("#preset").onclick = (e) => { e.stopPropagation(); if (S.cur && S.cur.ok) presetMeny(e.currentTarget); };
  $("#auto").onclick = (e) => { e.stopPropagation(); if (S.cur && S.cur.ok && !S.autoPagar) autoMeny(e.currentTarget); };
  $("#batch").onclick = (e) => { e.stopPropagation(); if (!S.batchPagar) batchMeny(e.currentTarget); };
  $("#angra").onclick = () => { const t = S.cur, a = S.angra; if (!t || !t.ok || !a || a.id !== t.id) return; S.angra = null; t.mods = a.mods; S.vald = Math.min(S.vald, Math.max(0, t.mods.length - 1)); kedjaTillMotor(); spara(); ritaAllt(); };
  $("#exp").onclick = () => { if (!S.cur || !S.cur.ok || S.exporterar) return; S.exporterar = true; S.expP = 0; Bridge.send({ t: "export", bits: S.bits }); ritaAllt(); };
  function sattTema(t) { document.documentElement.dataset.tema = t; S.spar.tema = t; prickar($("#ver"), "MASTER " + S.version); }
  $("#tema").onclick = () => { sattTema(document.documentElement.dataset.tema === "mork" ? "ljus" : "mork"); spara(); };
  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea")) return;
    if (e.code === "Space") { e.preventDefault(); spela(); }
    else if (e.key === "b" || e.key === "B") sattHor(S.refHor ? 0 : S.orig ? 0 : 1);
    else if ((e.key === "r" || e.key === "R") && S.ref && S.ref.state === "done") sattHor(S.refHor ? 0 : 2);
    else if (e.key === "Home") Bridge.send({ t: "seek", pos: 0 });
  });
  // släpp filer var som helst (webben; i Mac-appen tar appen själv emot dem)
  let dragN = 0;
  const harFiler = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  window.addEventListener("dragenter", (e) => { if (!harFiler(e)) return; e.preventDefault(); dragN++; $("#slapp").classList.add("on"); });
  window.addEventListener("dragover", (e) => { if (harFiler(e)) e.preventDefault(); });
  window.addEventListener("dragleave", (e) => { if (!harFiler(e)) return; if (--dragN <= 0) { dragN = 0; $("#slapp").classList.remove("on"); } });
  window.addEventListener("drop", (e) => { if (!harFiler(e)) return; e.preventDefault(); dragN = 0; $("#slapp").classList.remove("on"); if (e.dataTransfer.files.length) Bridge.addFiles(e.dataTransfer.files); });
  window.addEventListener("resize", () => prickar($("#ver"), "MASTER " + S.version));

  // ---------------------------------------------------------------------------------------- från bryggan
  Bridge.on.init = (m) => {
    S.version = m.version || ""; S.defs = m.defs; S.web = !!m.web;
    S.defs.forEach((d) => { if (NAMN[d.id]) d.namn = NAMN[d.id]; });
    try { const s = m.store ? JSON.parse(m.store) : null; if (s && typeof s === "object") { S.spar = Object.assign(S.spar, s); if (!S.spar.kedjor || typeof S.spar.kedjor !== "object") S.spar.kedjor = {}; if (!S.spar.presets || typeof S.spar.presets !== "object") S.spar.presets = {}; } } catch (e) { /* trasig sparfil: b\u00f6rja om */ }
    S.match = S.spar.match !== false; S.bits = S.spar.bits === 16 ? 16 : 24;
    sattTema(S.spar.tema === "mork" || S.spar.tema === "ljus" ? S.spar.tema : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "mork" : "ljus");
    if (!S.web) $("#tips").textContent = "DROP WAV OR AIFF FILES ON THE WINDOW";
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => prickar($("#ver"), "MASTER " + S.version));
    ritaAllt();
  };
  Bridge.on.tracks = (m) => {
    let forsta = null;
    m.list.forEach((f) => {
      if (S.tracks.some((t) => t.id === f.id)) return;
      const t = { id: f.id, name: f.name, nyckel: f.name + "|" + (f.size || ""), ok: false, laddar: false, err: null, mods: [] };
      S.tracks.push(t); if (!forsta) forsta = t;
    });
    if (forsta && (!S.cur || !S.cur.ok)) valj(forsta); else ritaAllt();
  };
  Bridge.on.loaded = (m) => {
    const t = S.tracks.find((x) => x.id === m.id); if (!t) return;
    t.laddar = false;
    if (!m.ok) { t.err = m.err || "Could not be read"; t.ok = false; toast(t.name + ": " + t.err); ritaAllt(); return; }
    Object.assign(t, { ok: true, fs: m.fs, n: m.n, bits: m.bits, flyt: !!m.flyt, ch: m.ch, orig: m.orig, peaks: m.peaks });
    if (t !== S.cur) { t.ok = false; return; }
    t.mods = sparadKedja(t.nyckel) || standardKedja();
    S.vald = Math.min(S.vald, Math.max(0, t.mods.length - 1));
    kedjaTillMotor();
    Bridge.send({ t: "loop", a: 0, b: 0 }); Bridge.send({ t: "ab", orig: S.orig, ref: S.refHor }); Bridge.send({ t: "match", on: S.match }); Bridge.send({ t: "reset" });
    ritaAllt();
  };
  Bridge.on.m = (m) => { S.m = m; };
  Bridge.on.full = (m) => { if (!S.cur || m.id !== S.cur.id) return; S.full = m.state === "done" ? m : Object.assign({}, S.full || {}, { state: "run", p: m.p }); };
  Bridge.on.exp = (m) => {
    if (m.state === "run") { S.expP = m.p; $("#exp").textContent = "EXPORTING " + Math.round(m.p * 100) + " %"; return; }
    S.exporterar = false; ritaAllt();
    if (m.state === "done") toast("Exported " + m.namn + "  \u00b7  " + m.bits + " bit, " + m.fs / 1000 + " kHz  \u00b7  " + lu(m.lufs, "LUFS") + ", " + lu(m.tp, "dBTP"), 9000);
    else if (m.state === "fel") toast("Export failed: " + (m.fel || ""));   // "avbrutet" (man stängde spara-rutan) säger inget
  };
  Bridge.on.ref = (m) => {
    if (m.state === "none" || !S.ref || m.id !== S.ref.id) return;
    if (m.state === "run") { S.ref.state = "run"; ritaAllt(); return; }
    if (m.state === "fel") { S.ref.state = "fel"; S.refHor = false; toast("Reference: " + (m.fel || "could not be read")); ritaAllt(); return; }
    S.ref = { id: m.id, state: "done", lufs: m.lufs, tp: m.tp, snitt: m.snitt };
    ritaAllt();
  };
  Bridge.on.auto = (m) => {
    if (m.state === "run") { S.autoP = m.p; $("#auto").textContent = "AUTO " + Math.round(m.p * 100) + " %"; return; }
    S.autoPagar = false;
    if (m.state === "done" && S.cur && S.cur.ok && m.id === S.cur.id) {
      bytKedja(modsFran(m.mods));
      toast("AUTO  \u00b7  " + lu(m.lufsIn) + " \u2192 " + lu(m.lufs, "LUFS") + "  \u00b7  " + lu(m.tp, "dBTP") + flaggTxt(m.flagga) + "  \u00b7  UNDO takes the old chain back", 10000);
    } else { if (m.state === "fel") toast("AUTO failed: " + (m.fel || "")); ritaAllt(); }
  };
  Bridge.on.batch = (m) => {
    if (m.state === "klar") {
      S.batchPagar = false;
      if (m.avbrutet) { S.tracks.forEach((t) => { if (t.batch && t.batch.state === "vantar") t.batch = null; }); ritaAllt(); return; }   // man stängde mapprutan
      ritaAllt();
      const fel = S.tracks.filter((t) => t.batch && t.batch.state === "fel").length;
      toast(m.fel ? "Batch: " + m.fel : m.antal ? "Batch done  \u00b7  " + m.antal + " track" + (m.antal === 1 ? "" : "s") + " in " + m.namn + (fel ? "  \u00b7  " + fel + " failed" : "") : "Batch: nothing was exported.", 12000);
      return;
    }
    const t = S.tracks.find((x) => x.id === m.id); if (!t) return;
    t.batch = m.state === "run" ? { state: "run", p: m.p } : m;
    if (m.state === "done" && m.mods) {   // AUTO i batch: låten får den kedjan, så att den finns där när man öppnar låten
      S.spar.kedjor[t.nyckel] = m.mods.map((x) => ({ typ: x.typ, on: x.on !== false, p: x.p.slice() }));
      if (t === S.cur && t.ok) { S.angra = { id: t.id, mods: kopia(t.mods) }; t.mods = modsFran(m.mods); kedjaTillMotor(); }
      spara();
    }
    if (m.state === "run") { ritaLista(); return; }
    ritaAllt();
  };
  Bridge.on.kurva = (m) => { if (panel && m.id === kurvaNr) panel.kurva = m.v; };
  Bridge.on.fel = (m) => { S.exporterar = false; toast(m.fel || "Something went wrong."); ritaAllt(); };

  // fel i gränssnittet ska synas, inte försvinna tyst
  const felSedda = [];   // det första felet är oftast orsaken till de följande: visa dem i ordning
  const visaFel = (text) => { if (felSedda.length < 4 && !felSedda.includes(text)) felSedda.push(text); toast("Something went wrong in the interface: " + felSedda.join("  |  "), 30000); };
  window.addEventListener("error", (e) => visaFel((e.message || "unknown") + (e.lineno ? " (line " + e.lineno + ")" : "")));
  window.addEventListener("unhandledrejection", (e) => visaFel(String((e.reason && e.reason.message) || e.reason)));
  window.__master = { S, MV, FABRIK, MAL };   // för testerna
  ritaAllt();
  requestAnimationFrame(bild);
  Bridge.start();
})();
