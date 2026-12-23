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
  // Kedjan har åtta lägen (pos 0–7) som får stå tomma: ljudet går från vänster till höger genom dem som är fyllda.
  // plats = pluggens plats i ljudkärnan (ändras aldrig medan pluggen finns), pos = var den står i kedjan.
  const def = (typ) => S.defs[typ];
  function nyPlugg(typ, plats, pos) { return { typ, on: true, plats, pos: pos == null ? plats : pos, p: def(typ).p.map((q) => q.std) }; }
  function friPlats(mods) { for (let i = 0; i < 8; i++) if (!mods.some((m) => m.plats === i)) return i; return -1; }
  // lägen för en kedja utan egna lägen: från vänster, men en limiter sist i kedjan ställs längst till höger
  function laggUt(mods) { mods.forEach((m, i) => (m.pos = i)); const s = mods[mods.length - 1]; if (s && s.typ === 4 && mods.length < 8) s.pos = 7; return mods; }
  const sortera = (mods) => mods.sort((a, b) => a.pos - b.pos);
  function standardKedja() { return laggUt([nyPlugg(1, 0), nyPlugg(4, 1)]); }   // EQ och LIMITER, båda i neutralt läge
  function kedjaTillMotor() {
    const t = S.cur; if (!t || !t.ok) return;
    const slots = []; for (let i = 0; i < 8; i++) slots.push({ typ: 0, on: true, p: [] });
    t.mods.forEach((m) => { slots[m.plats] = { typ: m.typ, on: m.on, p: m.p.slice() }; });
    const order = sortera(t.mods.slice()).map((m) => m.plats);
    for (let i = 0; i < 8; i++) if (!order.includes(i)) order.push(i);
    Bridge.send({ t: "chain", slots, order });
  }
  let sparT = 0;
  function spara() {
    const t = S.cur;
    if (t && t.ok) S.spar.kedjor[t.nyckel] = t.mods.map((m) => ({ typ: m.typ, on: m.on, pos: m.pos, p: m.p.slice() }));
    S.spar.match = S.match; S.spar.bits = S.bits;
    clearTimeout(sparT);
    sparT = setTimeout(sparaNu, 500);
  }
  // skriver genast (inst\u00e4llningar som RATE och FADE f\u00e5r inte tappas om sidan laddas om inom en halv sekund)
  function sparaNu() {
    clearTimeout(sparT); sparT = 0;
    {
      const k = Object.keys(S.spar.kedjor);   // håll listan rimlig: de 300 senaste låtarna
      if (k.length > 300) k.slice(0, k.length - 300).forEach((n) => delete S.spar.kedjor[n]);
      if (S.spar.autoK) Object.keys(S.spar.autoK).forEach((n) => { if (!S.spar.kedjor[n]) delete S.spar.autoK[n]; });
      ["kedjorB", "kedjaVal", "trim"].forEach((f) => { if (S.spar[f]) Object.keys(S.spar[f]).forEach((n) => { if (!S.spar.kedjor[n]) delete S.spar[f][n]; }); });
      Bridge.send({ t: "store", json: JSON.stringify(S.spar) });
    }
  }
  window.addEventListener("pagehide", () => { if (sparT) sparaNu(); });
  // Har man sj\u00e4lv r\u00f6rt l\u00e5tens kedja? Nej om ingen finns sparad, om den \u00e4r den enkla kedjan fr\u00e5n b\u00f6rjan, eller om
  // den \u00e4r precis den AUTO senast st\u00e4llde. Bara kedjor man sj\u00e4lv har \u00e4ndrat skyddas n\u00e4r l\u00e5ten l\u00e4ggs till igen.
  const kedjeTxt = (lista) => JSON.stringify((lista || []).map((m) => [m.typ, m.on !== false, m.pos, (m.p || []).map((v) => Math.round(v * 1000) / 1000)]));
  function orord(nyckel) {
    const k = S.spar.kedjor[nyckel];
    if (!Array.isArray(k)) return true;
    const txt = kedjeTxt(k);
    return txt === kedjeTxt(standardKedja()) || (S.spar.autoK && S.spar.autoK[nyckel] === txt);
  }
  function sparadKedja(nyckel) { const k = S.spar.kedjor[nyckel]; return Array.isArray(k) ? modsFran(k) : null; }
  // ändringar i kedjans form (flytta, lägg till, ta bort): håll ordningen, behåll valet, skicka och rita
  function kedjaAndrad(vald) {
    const t = S.cur;
    sortera(t.mods);
    S.vald = vald ? Math.max(0, t.mods.indexOf(vald)) : Math.max(0, Math.min(S.vald, t.mods.length - 1));
    kedjaTillMotor(); spara(); ritaKedja(); ritaPanel();
  }
  // flyttar en plugg till ett läge; står det en annan där byter de plats
  function flyttaTill(m, pos) {
    const t = S.cur; if (pos < 0 || pos > 7 || pos === m.pos) return;
    const annan = t.mods.find((x) => x.pos === pos);
    if (annan) annan.pos = m.pos;
    m.pos = pos;
    kedjaAndrad(m);
  }

  // ---------------------------------------------------------------------------------------- låtlistan
  // Listan byggs inte om n\u00e4r n\u00e5got \u00e4ndras: raderna finns kvar och bara texten byts. (N\u00e4r hela listan revs och byggdes om
  // f\u00f6r varje procent av en analys f\u00f6rsvann knappen mitt i ett klick, och det gick inte att byta l\u00e5t.)
  const listRader = new Map();   // l\u00e5tens id -> { b, n, i }
  function ritaLista() {
    const l = $("#lista");
    const kvar = new Set(S.tracks.map((t) => t.id));
    listRader.forEach((r, id) => { if (!kvar.has(id)) { r.b.remove(); listRader.delete(id); } });
    S.tracks.forEach((t, nr) => {
      let r = listRader.get(t.id);
      if (!r) {
        const b = el("button", "lat"), n = el("div", "n"), i = el("div", "i");
        const x = el("span", "x"); x.innerHTML = '<svg class="ic s" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
        b.appendChild(n); b.appendChild(i); b.appendChild(x);
        r = { b, n, i, t }; listRader.set(t.id, r);
        x.onclick = (e) => { e.stopPropagation(); taBort(r.t); };
        b.onclick = () => { S.klickadLat = true; if (r.t === S.cur && kompakt()) { S.klickadLat = false; sattFlik("mitt"); } valj(r.t); };
      }
      r.t = t;
      const b = r.b, klass = "lat" + (t === S.cur ? " on" : "") + (t.err ? " fel" : "");
      if (b.className !== klass) b.className = klass;
      if (r.n.textContent !== t.name) { r.n.textContent = t.name; b.title = t.name; }
      let info = orord(t.nyckel) ? "NOT OPEN" : "NOT OPEN  \u00b7  YOUR OWN CHAIN IS KEPT";
      const bt = t.batch;
      if (bt && bt.state === "run") info = (S.albumKor ? "MEASURING " : S.torr ? "ANALYZING " : "MASTERING ") + Math.round(bt.p * 100) + " %";
      else if (bt && bt.state === "vantar") info = "WAITING";
      else if (bt && bt.state === "done") info = (bt.torr ? "AUTO  \u00b7  " : "DONE  \u00b7  ") + lu(bt.lufsIn) + " \u2192 " + lu(bt.lufs, "LUFS") + "  \u00b7  " + lu(bt.tp, "dBTP");
      else if (bt && bt.state === "fel") info = "FAILED: " + String(bt.fel || "").toUpperCase();
      else if (t.err) info = t.err.toUpperCase();
      else if (t.laddar) info = "READING \u2026";
      else if (t.fs) info = tidTxt(t.n / t.fs) + " \u00b7 " + (t.fs / 1000).toFixed(t.fs % 1000 ? 1 : 0) + " KHZ" + (t.bits ? " \u00b7 " + t.bits + (t.flyt ? " FLOAT" : " BIT") : "") + (t.orig ? " \u00b7 " + lu(t.orig.lufs) + " LUFS" : "");
      if (S.ref && S.ref.id === t.id && !(bt && bt.state !== "done")) info = (S.ref.state === "done" ? "REFERENCE" : S.ref.state === "fel" ? "REFERENCE FAILED" : "REFERENCE \u2026") + "  \u00b7  " + info;
      if (r.i.textContent !== info) r.i.textContent = info;
      if (l.children[nr] !== b) l.insertBefore(b, l.children[nr] || null);
    });
  }
  function valj(t) {
    if (t === S.cur && (t.ok || t.laddar)) return;
    if (S.cur) S.cur.ok = false;
    const forsta = !S.cur;
    S.cur = t; S.full = null; S.loop = null; S.m = null; S.vald = 0; S.autoPagar = false; S.angra = null;
    if (S.klickadLat || forsta) { S.klickadLat = false; if (kompakt()) sattFlik("mitt"); }
    V.zoom = 1; V.x0 = 0; $("#vzoom").textContent = "ZOOM 100 %";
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
  // namn = kort namn under ratten (gruppen ovanför säger resten)
  function ratt(d, hamta, satt, namn) {
    const r = el("div", "ratt");
    r.innerHTML = '<svg viewBox="-20 -20 40 40"><path class="sp"/><path class="vr"/><line class="vs" x1="0" y1="0" x2="0" y2="0"/><circle class="vp" r="2.2"/></svg>';
    const rv = el("div", "rv"), rn = el("div", "rn", namn || d.namn);
    r.appendChild(rv); r.appendChild(rn);
    r.title = d.namn + "  \u00b7  drag up or down, Shift for fine, double-click to reset, double-click the value to type";
    const A0 = -225, A1 = 45, R = 15;   // 270 grader, öppning nedåt
    const pkt = (a, rr) => [Math.cos((a * Math.PI) / 180) * rr, Math.sin((a * Math.PI) / 180) * rr];
    const bage = (a, b) => { if (b < a) [a, b] = [b, a]; const [x1, y1] = pkt(a, R), [x2, y2] = pkt(b, R); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 ${b - a > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; };
    $(".sp", r).setAttribute("d", bage(A0, A1));
    const tva = !d.log && d.min < 0 && d.max > 0;   // rattar kring noll ritas från mitten
    function rita() {
      const v = hamta(), x = klamp(tillNorm(d, v), 0, 1), a = A0 + x * (A1 - A0);
      const fran = tva ? A0 + tillNorm(d, 0) * (A1 - A0) : A0;
      $(".vr", r).setAttribute("d", Math.abs(a - fran) < 0.5 ? "" : bage(fran, a));
      const [x1, y1] = pkt(a, 6), [x2, y2] = pkt(a, 11.5), [px, py] = pkt(a, R);
      const vs = $(".vs", r); vs.setAttribute("x1", x1); vs.setAttribute("y1", y1); vs.setAttribute("x2", x2); vs.setAttribute("y2", y2);
      const vp = $(".vp", r); vp.setAttribute("cx", px); vp.setAttribute("cy", py);
      if (!rv.firstChild || rv.firstChild.nodeType === 3) rv.textContent = vardeTxt(d, v);
      r.classList.toggle("rord", Math.abs(v - d.std) > 1e-9);
    }
    let y0 = 0, x0 = 0;
    const svg = $("svg", r);
    svg.onpointerdown = (e) => { svg.setPointerCapture(e.pointerId); y0 = e.clientY; x0 = tillNorm(d, hamta()); r.classList.add("drar"); e.preventDefault(); };
    svg.onpointermove = (e) => { if (!svg.hasPointerCapture(e.pointerId)) return; const x = klamp(x0 + ((y0 - e.clientY) / 180) * (e.shiftKey ? 0.2 : 1), 0, 1); satt(franNorm(d, x)); rita(); };
    svg.onpointerup = (e) => { r.classList.remove("drar"); try { svg.releasePointerCapture(e.pointerId); } catch (x) { /* redan sl\u00e4ppt */ } };
    svg.ondblclick = () => { satt(d.std); rita(); };
    r.addEventListener("wheel", (e) => { e.preventDefault(); const x = klamp(tillNorm(d, hamta()) - Math.sign(e.deltaY) * (e.shiftKey ? 0.002 : 0.01), 0, 1); satt(franNorm(d, x)); rita(); }, { passive: false });
    // skriv värdet: dubbelklick på siffran. "2.5k" = 2500
    rv.ondblclick = (e) => {
      e.stopPropagation();
      if (d.id === "delta") { satt(hamta() > 0.5 ? 0 : 1); rita(); return; }
      const inp = el("input", "rin"); inp.value = String(+hamta().toFixed(hamta() >= 100 ? 0 : 2)); inp.spellcheck = false;
      rv.textContent = ""; rv.appendChild(inp); inp.focus(); inp.select();
      let klar = false;
      const slut = (spara) => {
        if (klar) return; klar = true;
        if (spara) { const s = inp.value.trim().toLowerCase().replace(",", "."); const v = parseFloat(s) * (/k\s*(hz)?$/.test(s) ? 1000 : 1); if (isFinite(v)) satt(klamp(v, d.min, d.max)); }
        rv.textContent = ""; rita();
      };
      inp.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === "Enter") slut(true); else if (ev.key === "Escape") slut(false); };
      inp.onblur = () => slut(true);
    };
    r.rita = rita; rita();
    return r;
  }

  // ---------------------------------------------------------------------------------------- kedjans rad och panelen
  const IKON_PA = '<svg class="ic s" viewBox="0 0 24 24"><path d="M12 4v8"/><path d="M7.5 6.8a7 7 0 1 0 9 0"/></svg>';
  function ritaKedja() {
    const k = $("#kedja"); k.textContent = "";
    const t = S.cur, ok = !!(t && t.ok), mods = ok ? t.mods : [];
    $("#kinfo").textContent = ok ? mods.length + " OF 8 SLOTS USED  \u00b7  DRAG TO REORDER" : "";
    for (let i = 0; i < 8; i++) {
      const m = mods.find((x) => x.pos === i);
      if (m) {
        const d = def(m.typ);
        const b = el("div", "pl8 full" + (mods.indexOf(m) === S.vald ? " vald" : "") + (m.on ? "" : " av"));
        b.dataset.pos = i;
        b.appendChild(el("div", "nr", String(i + 1)));
        b.appendChild(el("div", "nm", d.namn));
        b.appendChild(el("div", "vd", d.vad));
        const pa = el("button", "pa"); pa.innerHTML = IKON_PA; pa.title = m.on ? "On \u00b7 click to bypass" : "Bypassed \u00b7 click to turn on";
        pa.onpointerdown = (e) => e.stopPropagation();
        pa.onclick = (e) => { e.stopPropagation(); m.on = !m.on; Bridge.send({ t: "on", s: m.plats, on: m.on }); spara(); ritaKedja(); };
        b.appendChild(pa);
        if (GRTYP.has(m.typ)) { const g = el("div", "gr"); g.appendChild(el("i")); g.dataset.plats = m.plats; b.appendChild(g); }
        dragTile(b, m);
        k.appendChild(b);
      } else if (ok) {
        const b = el("button", "pl8 ny"); b.dataset.pos = i;
        b.appendChild(el("div", "nr", String(i + 1)));
        b.insertAdjacentHTML("beforeend", '<svg class="ic" viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg>');
        b.title = "Add a module here";
        b.onclick = (e) => { e.stopPropagation(); meny(b, i); };
        k.appendChild(b);
      } else k.appendChild(el("div", "pl8 fri"));
    }
  }
  // dra en plugg till ett annat läge (pekaren, inte webbläsarens dra-och-släpp: fungerar likadant i appen)
  function dragTile(b, m) {
    let x0 = 0, drar = false, mal = -1;
    const k = $("#kedja");
    const lage = (e) => { const r = k.getBoundingClientRect(); return e.clientY < r.top - 60 || e.clientY > r.bottom + 60 ? -1 : klamp(Math.floor(((e.clientX - r.left) / r.width) * 8), 0, 7); };
    const markera = (pos) => { k.querySelectorAll(".pl8").forEach((x) => x.classList.toggle("mal", drar && Number(x.dataset.pos) === pos && pos !== m.pos)); };
    b.onpointerdown = (e) => { if (e.button) return; b.setPointerCapture(e.pointerId); x0 = e.clientX; drar = false; mal = -1; };
    b.onpointermove = (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      if (!drar && Math.abs(e.clientX - x0) > 6) { drar = true; b.classList.add("drar"); }
      if (!drar) return;
      b.style.transform = "translateX(" + (e.clientX - x0) + "px)";
      mal = lage(e); markera(mal);
    };
    const slut = (e, avbryt) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      try { b.releasePointerCapture(e.pointerId); } catch (x) { /* redan sl\u00e4ppt */ }
      b.style.transform = ""; b.classList.remove("drar");
      const var_ = drar; drar = false; markera(-1);
      if (!var_) { S.vald = S.cur.mods.indexOf(m); ritaKedja(); ritaPanel(); return; }   // ett vanligt klick: välj
      if (!avbryt && mal >= 0 && mal !== m.pos) flyttaTill(m, mal); else ritaKedja();
    };
    b.onpointerup = (e) => slut(e, false);
    b.onpointercancel = (e) => slut(e, true);
  }
  // meny vid en knapp. rader: { rubrik } | { t, s, f, bort } | { inmatning, knapp, f(text) }
  function oppnaMeny(vid, rader, tat) {
    const m = $("#meny"); m.textContent = ""; m.classList.toggle("tat", !!tat);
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
      const b = el("button", r.pa ? "pa" : "", r.t); if (r.s) b.appendChild(el("span", "", r.s));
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
  function meny(vid, pos) {   // lägg till en plugg på ett läge i kedjan
    const rader = [{ rubrik: "ADD TO SLOT " + (pos + 1) }];
    for (let typ = 1; typ < S.defs.length; typ++) {
      const d = def(typ);
      rader.push({ t: d.namn, s: d.vad, f: () => { const t = S.cur, pl = friPlats(t.mods); if (pl < 0 || t.mods.some((x) => x.pos === pos)) return; const m = nyPlugg(typ, pl, pos); t.mods.push(m); kedjaAndrad(m); } });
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
    { namn: "SPOTIFY", lufs: -14 }, { namn: "APPLE MUSIC", lufs: -16 }, { namn: "YOUTUBE", lufs: -14 }, { namn: "LOUD", lufs: -11 }, { namn: "CLUB", lufs: -9 }, { namn: "SLEEP", lufs: -18 },
  ];
  const TAK_DB = -1;
  const fabrikMods = (f) => laggUt(f.mods.map(([typ, andr], i) => { const m = nyPlugg(typ, i); Object.keys(andr).forEach((k) => (m.p[Number(k)] = klamp(andr[k], def(typ).p[Number(k)].min, def(typ).p[Number(k)].max))); return m; }));
  // en sparad eller automatiskt ställd lista { typ, on, p } som kedja med platser; ogiltiga värden rättas
  function modsFran(lista) {
    const mods = [];
    (lista || []).slice(0, 8).forEach((m) => {
      const d = def(m.typ); if (!d || !m.typ) return;
      mods.push({ typ: m.typ, on: m.on !== false, plats: mods.length, pos: m.pos, p: d.p.map((q, j) => (m.p && typeof m.p[j] === "number" && isFinite(m.p[j]) ? klamp(m.p[j], q.min, q.max) : q.std)) });
    });
    // lägena: som de sparades om de är hela och olika, annars läggs kedjan ut på nytt
    const sedda = new Set(mods.map((m) => m.pos));
    const hela = mods.every((m) => Number.isInteger(m.pos) && m.pos >= 0 && m.pos < 8) && sedda.size === mods.length;
    return sortera(hela ? mods : laggUt(mods));
  }
  const kopia = (mods) => mods.map((m) => ({ typ: m.typ, on: m.on, plats: m.plats, pos: m.pos, p: m.p.slice() }));
  // byter hela kedjan på den öppna låten (preset eller AUTO); den gamla sparas så att UNDO tar tillbaka den
  function bytKedja(mods) {
    const t = S.cur; if (!t || !t.ok) return;
    S.angra = { id: t.id, mods: kopia(t.mods) };
    t.mods = mods; S.vald = Math.min(S.vald, Math.max(0, mods.length - 1));
    kedjaTillMotor(); spara(); ritaAllt();
  }
  // Tv\u00e5 kedjor p\u00e5 samma l\u00e5t (A och B) att j\u00e4mf\u00f6ra. Den valda \u00e4r alltid l\u00e5tens vanliga kedja (den som sparas, exporteras och
  // f\u00f6ljer med i sessioner); den andra ligger vilande bredvid. F\u00f6rsta g\u00e5ngen man g\u00e5r till B b\u00f6rjar den som en kopia av A.
  const kabNu = (nyckel) => (S.spar.kedjaVal && S.spar.kedjaVal[nyckel] === "B" ? "B" : "A");
  function kabByt(till) {
    const t = S.cur; if (!t || !t.ok || S.autoPagar || kabNu(t.nyckel) === till) return;
    S.spar.kedjorB = S.spar.kedjorB || {}; S.spar.kedjaVal = S.spar.kedjaVal || {};
    const vilande = Array.isArray(S.spar.kedjorB[t.nyckel]) ? modsFran(S.spar.kedjorB[t.nyckel]) : kopia(t.mods);
    S.spar.kedjorB[t.nyckel] = modsUt(t.mods);
    if (till === "B") S.spar.kedjaVal[t.nyckel] = "B"; else delete S.spar.kedjaVal[t.nyckel];
    t.mods = vilande; S.angra = null; S.vald = Math.min(S.vald, Math.max(0, t.mods.length - 1));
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
      S.spar.presets[n] = S.cur.mods.map((m) => ({ typ: m.typ, on: m.on, pos: m.pos, p: m.p.slice() }));
      spara(); toast("Preset " + n + (fanns ? " replaced." : " saved."));
    } });
    oppnaMeny(vid, rader);
  }
  const flaggTxt = (f) => (f === 1 ? "  \u00b7  STOPPED BEFORE THE TARGET: GOING LOUDER WOULD CRUSH THE DYNAMICS" : f === 2 ? "  \u00b7  THE LEVEL IS AT ITS LIMIT" : "");
  function autoMeny(vid) {
    const rader = [{ rubrik: "AUTO MASTER TO" }];
    MAL.forEach((m) => rader.push({ t: m.namn, s: m.lufs + " LUFS  \u00b7  " + TAK_DB + " dBTP", f: () => { if (!S.cur || !S.cur.ok || S.autoPagar) return; S.autoPagar = true; S.autoP = 0; Bridge.send({ t: "auto", lufs: m.lufs, tak: TAK_DB }); ritaAllt(); } }));
    rader.push({ rubrik: "WHEN TRACKS ARE ADDED: AUTO MASTER THEM TO" });
    const vald = autoIn();
    [{ namn: "OFF" }].concat(MAL).forEach((m) => rader.push({ t: m.namn, s: (m.lufs ? m.lufs + " LUFS" : "KEEP THE PLAIN CHAIN") + ((vald ? vald.namn : "OFF") === m.namn ? "  \u00b7  SELECTED" : ""), f: () => { S.spar.autoIn = m.namn; spara(); toast(m.namn === "OFF" ? "New tracks are left as they are." : "New tracks are analyzed and auto mastered for " + m.namn + "."); } }));
    oppnaMeny(vid, rader);
  }
  // F\u00f6rbered: AUTO st\u00e4ller kedjan f\u00f6r en eller flera l\u00e5tar i bakgrunden, utan att exportera n\u00e5got.
  // L\u00e5tarna k\u00f6as, s\u00e5 att nya kan l\u00e4ggas till medan andra r\u00e4knas.
  // Toning vid export: tonar in b\u00f6rjan och ut slutet av den f\u00e4rdiga filen. G\u00e4ller EXPORT och BATCH EXPORT, inte uppspelningen.
  const FADE = [
    { namn: "OFF", kort: "FADE OFF", s: "THE FILE STARTS AND ENDS EXACTLY AS THE MIX", fin: 0, fut: 0 },
    { namn: "SHORT", kort: "FADE SHORT", s: "IN 0.01 S  \u00b7  OUT 0.05 S  \u00b7  ONLY REMOVES CLICKS", fin: 0.01, fut: 0.05 },
    { namn: "GENTLE", kort: "FADE GENTLE", s: "IN 0.1 S  \u00b7  OUT 2 S", fin: 0.1, fut: 2 },
    { namn: "LONG", kort: "FADE LONG", s: "IN 0.5 S  \u00b7  OUT 5 S", fin: 0.5, fut: 5 },
  ];
  // Samplingsfrekvens vid export: samma som l\u00e5ten, eller omsamplad till 44,1 / 48 kHz (f\u00f6re kedjan, s\u00e5 att taket f\u00f6r toppar h\u00e5ller).
  const RATE = [
    { namn: "SAME", kort: "RATE SAME", s: "THE FILE KEEPS THE TRACK'S OWN SAMPLE RATE", fs: 0 },
    { namn: "44.1", kort: "RATE 44.1", s: "CD AND MOST DISTRIBUTORS", fs: 44100 },
    { namn: "48", kort: "RATE 48", s: "VIDEO AND BROADCAST", fs: 48000 },
  ];
  const rateNu = () => RATE.find((r) => r.namn === S.spar.rate) || RATE[0];
  const fadeEgen = () => { const e = S.spar.fadeEgen || {}; const tal = (v) => (typeof v === "number" && isFinite(v) ? klamp(v, 0, 30) : 0); return { namn: "CUSTOM", kort: "FADE CUSTOM", fin: tal(e.fin), fut: tal(e.fut) }; };
  const fadeNu = () => (S.spar.fade === "CUSTOM" ? fadeEgen() : FADE.find((f) => f.namn === S.spar.fade) || FADE[0]);
  // Utsnitt (trim): sekunder som sk\u00e4rs bort i b\u00f6rjan och slutet, per l\u00e5t. G\u00e4ller den exporterade filen och uppspelningen.
  const trimFor = (t) => { const v = t && S.spar.trim && S.spar.trim[t.nyckel]; return Array.isArray(v) ? [Math.max(0, +v[0] || 0), Math.max(0, +v[1] || 0)] : [0, 0]; };
  const sekTxt = (v) => (v >= 10 ? v.toFixed(1) : v.toFixed(2)) + " S";
  // talar om f\u00f6r ljudmotorn vad som ska h\u00f6ras: utsnittet och toningen, s\u00e5 att uppspelningen l\u00e5ter som filen kommer att l\u00e5ta
  function skickaKlipp() {
    const t = S.cur; if (!t || !t.ok) return;
    const [a, b] = trimFor(t), f = fadeNu();
    const sa = Math.round(a * t.fs), sb = t.n - Math.round(b * t.fs);
    const hel = sb - sa < 16;
    Bridge.send({ t: "cut", a: hel ? 0 : sa, b: hel || sb >= t.n ? 0 : sb, fadeIn: f.fin, fadeUt: f.fut });
  }
  function sattTrim(t, a, b) {
    S.spar.trim = S.spar.trim || {};
    const dur = t.n / t.fs; a = klamp(a, 0, dur); b = klamp(b, 0, dur);
    if (dur - a - b < 0.05) { toast("That would leave nothing of the track."); return; }
    if (a < 0.0005 && b < 0.0005) delete S.spar.trim[t.nyckel]; else S.spar.trim[t.nyckel] = [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000];
    spara(); sparaNu(); skickaKlipp(); ritaAllt();
  }
  function trimMeny(vid) {
    const t = S.cur; if (!t || !t.ok) return;
    const [a, b] = trimFor(t), dur = t.n / t.fs, pos = S.m ? S.m.v[MV.LAGE] / t.fs : 0;
    const rader = [{ rubrik: a || b ? "TRIM  \u00b7  " + sekTxt(a) + " OFF THE START  \u00b7  " + sekTxt(b) + " OFF THE END" : "TRIM  \u00b7  THE EXPORTED FILE AND WHAT YOU HEAR" }];
    rader.push({ t: "TRIM SILENCE", s: "CUTS THE SILENCE BEFORE AND AFTER THE MUSIC", f: () => {
      const pk = t.peaks, n = pk.length / 2, thr = 0.001; let i0 = -1, i1 = -1;
      for (let i = 0; i < n; i++) if (Math.max(Math.abs(pk[2 * i]), Math.abs(pk[2 * i + 1])) > thr) { if (i0 < 0) i0 = i; i1 = i; }
      if (i0 < 0) { toast("The whole track is silent."); return; }
      const na = (Math.max(0, i0 - 1) / n) * dur, nb = (Math.max(0, n - 2 - i1) / n) * dur;
      if (na < 0.02 && nb < 0.02) { toast("No silence to cut: the music starts and ends at the edges."); return; }
      sattTrim(t, na, nb); toast("TRIM  \u00b7  " + sekTxt(na) + " off the start, " + sekTxt(nb) + " off the end.");
    } });
    rader.push({ t: "START AT THE PLAYHEAD", s: "CUTS EVERYTHING BEFORE " + tidTxt(pos, true), f: () => sattTrim(t, pos, pos >= dur - b ? 0 : b) });
    rader.push({ t: "END AT THE PLAYHEAD", s: "CUTS EVERYTHING AFTER " + tidTxt(pos, true), f: () => sattTrim(t, pos <= a ? 0 : a, dur - pos) });
    if (a || b) rader.push({ t: "NO TRIM", s: "THE WHOLE TRACK AGAIN", f: () => sattTrim(t, 0, 0) });
    oppnaMeny(vid, rader);
  }
  function fadeEgenMeny(vid) {
    const e = fadeEgen(), las = (v) => { const x = parseFloat(String(v).replace(",", ".")); return isFinite(x) && x >= 0 && x <= 30 ? x : null; };
    const satt = (falt) => (v) => {
      const x = las(v); if (x == null) { toast("Type the length in seconds, from 0 to 30."); return; }
      S.spar.fadeEgen = { fin: e.fin, fut: e.fut }; S.spar.fadeEgen[falt] = x; S.spar.fade = "CUSTOM";
      spara(); sparaNu(); skickaKlipp(); ritaAllt(); fadeEgenMeny(vid);
    };
    oppnaMeny(vid, [{ rubrik: "CUSTOM FADE  \u00b7  IN " + sekTxt(e.fin) + "  \u00b7  OUT " + sekTxt(e.fut) },
      { inmatning: "FADE IN, SECONDS", knapp: "SET IN", f: satt("fin") }, { inmatning: "FADE OUT, SECONDS", knapp: "SET OUT", f: satt("fut") }]);
  }
  const filKort = () => S.bits + " BIT" + (rateNu().fs ? " \u00b7 " + rateNu().namn : "") + (fadeNu().fin + fadeNu().fut > 0 ? " \u00b7 FADE" : "");
  const fadeMed = (o) => { const f = fadeNu(); o.fadeIn = f.fin; o.fadeUt = f.fut; o.fs = rateNu().fs; if (o.t === "export") { const tr = trimFor(S.cur); o.trimA = tr[0]; o.trimB = tr[1]; } return o; };
  const KO = [];
  const malMed = (namn) => MAL.find((m) => m.namn === namn) || null;
  const autoIn = () => (S.spar.autoIn === "OFF" ? null : malMed(S.spar.autoIn) || MAL[0]);   // m\u00e5let f\u00f6r nya l\u00e5tar (fr\u00e5n b\u00f6rjan SPOTIFY)
  function forbered(lista, mal) {
    lista.forEach((t) => { if (t.err || KO.some((k) => k.t === t)) return; t.batch = { state: "vantar", p: 0 }; KO.push({ t, mal }); });
    pumpa(); ritaLista();
  }
  function pumpa() {
    if (S.batchPagar || !KO.length) return;
    S.batchPagar = true; S.torr = true;
    const items = KO.splice(0).map((k) => ({ id: k.t.id, auto: { lufs: k.mal.lufs, tak: TAK_DB }, mods: null }));
    S.torrAntal = items.length;
    Bridge.send({ t: "batch", items, bits: S.bits, torr: true });
    ritaAllt();
  }
  // BATCH IMPORT (i l\u00e5tlistan): AUTO analyserar alla l\u00e5tar och s\u00e4tter deras kedjor. Inget exporteras.
  function importMeny(vid) {
    const rader = [{ rubrik: "AUTO SETS EVERY TRACK'S CHAIN  \u00b7  NOTHING IS EXPORTED" }];
    MAL.forEach((m) => rader.push({ t: m.namn, s: m.lufs + " LUFS  \u00b7  LISTEN AND TWEAK AFTERWARDS", f: () => forbered(S.tracks.filter((t) => !t.err), m) }));
    oppnaMeny(vid, rader);
  }
  // ---------------------------------------------------------------- ALBUM
  // Alla l\u00e5tar m\u00e4ts genom sina kedjor (ingen fil skrivs) och visas bredvid varandra: ljudstyrka, topp, dynamik och ton.
  // EVEN OUT flyttar varje l\u00e5ts LIMITER-gain s\u00e5 att alla hamnar p\u00e5 albumets niv\u00e5 (medianen), och m\u00e4ter sedan om.
  const kedjaFor = (t) => (t === S.cur && t.ok ? t.mods : sparadKedja(t.nyckel) || standardKedja());
  const kedjaUt = (mods) => mods.slice().sort((x, y) => x.pos - y.pos).map((m) => ({ typ: m.typ, on: m.on, p: m.p.slice() }));
  function tonAv(sn) {   // bas (under 200 Hz) och topp (\u00f6ver 4 kHz) mot mellanregistret, ur l\u00e5tens genomsnittliga spektrum (96 band)
    if (!sn || sn.length < 96) return null;
    const md = (a, b) => { let x = 0, n = 0; for (let i = a; i < b; i++) if (sn[i] > -100) { x += sn[i]; n++; } return n ? x / n : null; };
    const lo = md(0, 32), mi = md(32, 74), hi = md(74, 96);
    return lo == null || mi == null || hi == null ? null : { low: lo - mi, high: hi - mi };
  }
  const median = (v) => { v = v.slice().sort((a, b) => a - b); return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2; };
  const albumUpptagen = () => S.batchPagar || KO.length > 0 || S.exporterar || S.autoPagar || S.sessP;
  function albumMat() {
    if (albumUpptagen()) { toast("Wait until the current job is done."); return; }
    const lista = S.tracks.filter((t) => !t.err); if (!lista.length) return;
    spara();
    S.batchPagar = true; S.torr = true; S.albumKor = true; S.torrAntal = lista.length;
    lista.forEach((t) => { t.batch = { state: "vantar", p: 0 }; t.albTxt = kedjeTxt(kedjaFor(t)); });
    Bridge.send({ t: "batch", items: lista.map((t) => ({ id: t.id, auto: null, mods: kedjaUt(kedjaFor(t)) })), bits: S.bits, torr: true });
    ritaAllt();
  }
  function albumJamna() {
    if (albumUpptagen()) { toast("Wait until the current job is done."); return; }
    const rader = S.tracks.filter((t) => !t.err && t.alb && t.alb.lufs > TYST && t.alb.txt === kedjeTxt(kedjaFor(t)));
    if (rader.length < 2 || rader.length < S.tracks.filter((t) => !t.err).length) { toast("MEASURE first: every track needs fresh numbers."); return; }
    const mal = median(rader.map((t) => t.alb.lufs)), q = def(4).p[0], fore = {};
    let andrade = 0, utan = 0, fullt = 0;
    rader.forEach((t) => {
      const d = mal - t.alb.lufs; if (Math.abs(d) < 0.15) return;
      const mods = kedjaFor(t), lim = mods.find((m) => m.typ === 4 && m.on);
      if (!lim) { utan++; return; }
      // LIMITER-gain g\u00e5r bara upp\u00e5t fr\u00e5n 0: det som inte ryms d\u00e4r tas p\u00e5 OUTPUT i en EQ som ligger f\u00f6re limitern
      const ny = klamp(lim.p[0] + d, q.min, q.max);
      let rest = lim.p[0] + d - ny;
      const eq = mods.find((m) => m.typ === 1 && m.on && m.pos < lim.pos), iUt = def(1).p.findIndex((x) => (x.namn || x.name) === "OUTPUT");
      fore[t.nyckel] = modsUt(mods);
      lim.p[0] = ny;
      if (Math.abs(rest) > 0.01 && eq && iUt >= 0) { const u = klamp(eq.p[iUt] + rest, def(1).p[iUt].min, def(1).p[iUt].max); rest -= u - eq.p[iUt]; eq.p[iUt] = u; }
      if (Math.abs(rest) > 0.05) fullt++;
      S.spar.kedjor[t.nyckel] = modsUt(mods);
      if (S.spar.autoK) delete S.spar.autoK[t.nyckel];   // nu \u00e4r kedjan ens egen: AUTO skriver inte \u00f6ver den n\u00e4r l\u00e5ten l\u00e4ggs till igen
      andrade++;
    });
    if (!andrade) { toast(utan ? "Nothing to move: the tracks that differ have no LIMITER in their chain." : "The tracks are already even (within 0.15 LU)."); return; }
    S.albumFore = fore; S.angra = null;
    if (S.cur && S.cur.ok && fore[S.cur.nyckel]) kedjaTillMotor();
    S.albumNot = "EVEN OUT  \u00b7  " + andrade + " track" + (andrade === 1 ? "" : "s") + " moved to " + mal.toFixed(1) + " LUFS" + (utan ? "  \u00b7  " + utan + " without LIMITER left alone" : "") + (fullt ? "  \u00b7  " + fullt + " could not be moved all the way" : "") + ". UNDO takes it back.";
    albumMat();
  }
  function albumAngra() {
    if (albumUpptagen() || !S.albumFore) return;
    Object.keys(S.albumFore).forEach((n) => {
      S.spar.kedjor[n] = S.albumFore[n];
      if (S.cur && S.cur.ok && S.cur.nyckel === n) { S.cur.mods = modsFran(S.albumFore[n]); S.vald = Math.min(S.vald, Math.max(0, S.cur.mods.length - 1)); kedjaTillMotor(); }
    });
    S.albumFore = null; S.albumNot = "";
    albumMat();
  }
  function albumPlats() {
    const a = $("#album"); if (a.hidden) return;
    const r = document.querySelector("main").getBoundingClientRect();
    a.style.left = r.left + "px"; a.style.top = r.top + "px"; a.style.width = r.width + "px"; a.style.height = r.height + "px";
  }
  function albumVisa(pa) {
    $("#album").hidden = !pa;
    if (!pa) return;
    albumPlats(); ritaAlbum();
    const lista = S.tracks.filter((t) => !t.err);
    if (!albumUpptagen() && lista.some((t) => !t.alb || t.alb.txt !== kedjeTxt(kedjaFor(t)))) albumMat();   // saknas f\u00e4rska siffror: m\u00e4t direkt
  }
  function ritaAlbum() {
    const a = $("#album"); if (a.hidden) return;
    const lista = S.tracks.filter((t) => !t.err), tab = $("#altab");
    const farsk = (t) => t.alb && t.alb.lufs > TYST && t.alb.txt === kedjeTxt(kedjaFor(t));
    const ok = lista.filter(farsk);
    const mal = ok.length ? median(ok.map((t) => t.alb.lufs)) : null;
    const tonOk = ok.filter((t) => t.alb.ton);
    const snitt = (f) => (tonOk.length ? tonOk.reduce((x, t) => x + t.alb.ton[f], 0) / tonOk.length : 0);
    const lo0 = snitt("low"), hi0 = snitt("high");
    const pm = (v) => (v >= 0.05 ? "+" : v <= -0.05 ? "\u2212" : "") + Math.abs(v).toFixed(1);
    tab.textContent = "";
    const hu = el("div", "alr hu");
    ["", "TRACK", "LUFS", "VS", "PEAK", "LRA", "LOW", "HIGH"].forEach((x) => hu.appendChild(el("span", "", x)));
    tab.appendChild(hu);
    lista.forEach((t, i) => {
      const r = el("button", "alr" + (t === S.cur ? " on" : "") + (t.alb && !farsk(t) ? " gammal" : ""));
      r.appendChild(el("span", "nr", String(i + 1))); r.appendChild(el("span", "", t.name));
      const bt = t.batch;
      if (S.albumKor && bt && (bt.state === "run" || bt.state === "vantar")) r.appendChild(el("span", "gar", bt.state === "run" ? "MEASURING " + Math.round((bt.p || 0) * 100) + " %" : "WAITING"));
      else if (bt && bt.state === "fel") r.appendChild(el("span", "gar", "FAILED: " + String(bt.fel || "").toUpperCase()));
      else if (!t.alb) r.appendChild(el("span", "gar", "NOT MEASURED"));
      else {
        const d = mal != null && farsk(t) ? t.alb.lufs - mal : null;
        r.appendChild(el("span", "", lu(t.alb.lufs)));
        r.appendChild(el("span", d != null && Math.abs(d) >= 0.5 ? "av" : "", d == null ? "\u2013" : pm(d)));
        r.appendChild(el("span", "", lu(t.alb.tp)));
        r.appendChild(el("span", "", t.alb.lra != null ? t.alb.lra.toFixed(1) : "\u2013"));
        const lo = t.alb.ton && farsk(t) ? t.alb.ton.low - lo0 : null, hi = t.alb.ton && farsk(t) ? t.alb.ton.high - hi0 : null;
        r.appendChild(el("span", lo != null && Math.abs(lo) >= 2 ? "av" : "", lo == null ? "\u2013" : pm(lo)));
        r.appendChild(el("span", hi != null && Math.abs(hi) >= 2 ? "av" : "", hi == null ? "\u2013" : pm(hi)));
      }
      r.onclick = () => { albumVisa(false); if (kompakt()) sattFlik("mitt"); valj(t); };
      tab.appendChild(r);
    });
    const gamla = lista.some((t) => !farsk(t));
    let sum = "";
    if (S.albumKor) sum = "MEASURING \u2026";
    else if (ok.length) {
      const v = ok.map((t) => t.alb.lufs), tp = Math.max.apply(null, ok.map((t) => t.alb.tp));
      sum = "LEVEL " + mal.toFixed(1) + " LUFS  \u00b7  SPREAD " + (Math.max.apply(null, v) - Math.min.apply(null, v)).toFixed(1) + " LU  \u00b7  HIGHEST PEAK " + lu(tp, "dBTP") + (gamla ? "  \u00b7  CHAINS HAVE CHANGED: MEASURE AGAIN" : "");
    }
    $("#alsum").textContent = sum;
    const upp = !!albumUpptagen();
    $("#almat").disabled = upp || !lista.length; $("#aljamna").disabled = upp || ok.length < 2 || gamla; $("#alangra").hidden = !S.albumFore; $("#alangra").disabled = upp;
  }
  // BATCH EXPORT (bredvid EXPORT): alla l\u00e5tar skrivs till en mapp
  function exportMeny(vid) {
    const start = (hur) => {
      const lista = S.tracks.filter((t) => !t.err);
      if (!lista.length) return;
      S.batchPagar = true; S.torr = false;
      lista.forEach((t) => (t.batch = { state: "vantar", p: 0 }));
      const items = lista.map((t) => ({ id: t.id, trimA: trimFor(t)[0], trimB: trimFor(t)[1], auto: hur.auto || null, mods: hur.auto ? null : (hur.mods ? hur.mods() : t === S.cur && t.ok ? kopia(t.mods) : sparadKedja(t.nyckel) || standardKedja()).slice().sort((x, y) => x.pos - y.pos).map((m) => ({ typ: m.typ, on: m.on, p: m.p.slice() })) }));
      Bridge.send(fadeMed({ t: "batch", items, bits: S.bits }));
      ritaAllt();
    };
    const n = S.tracks.filter((t) => !t.err).length;
    const rader = [{ rubrik: "EXPORT ALL " + n + " TRACKS  \u00b7  " + S.bits + " BIT  \u00b7  " + rateNu().kort + "  \u00b7  " + fadeNu().kort }];
    rader.push({ t: "EACH TRACK'S OWN CHAIN", s: "AS SET BY AUTO OR TWEAKED PER TRACK", f: () => start({}) });
    rader.push({ rubrik: "OR EXPORT WITH THE SAME PRESET ON ALL" });
    FABRIK.forEach((f) => rader.push({ t: f.namn, s: f.vad, f: () => start({ mods: () => fabrikMods(f) }) }));
    Object.keys(S.spar.presets || {}).sort().forEach((k) => rader.push({ t: k, s: "YOURS", f: () => start({ mods: () => modsFran(S.spar.presets[k]) }) }));
    oppnaMeny(vid, rader);
  }
  // ---------------------------------------------------------------------------------------- sessioner
  // En session \u00e4r l\u00e5tlistan, varje l\u00e5ts kedja och inst\u00e4llningarna, sparade i en fil. Utan ljud (det vanliga): filen \u00e4r liten
  // och pekar p\u00e5 l\u00e5tarna d\u00e4r de ligger. Med ljud: l\u00e5tarna ligger i filen, s\u00e5 att den g\u00e5r att flytta till en annan enhet.
  const modsUt = (mods) => mods.map((m) => ({ typ: m.typ, on: m.on, pos: m.pos, p: m.p.slice() }));
  function sessionData() {
    spara();
    return {
      app: "BLONDA MASTER", v: 1, saved: new Date().toISOString(),
      settings: { bits: S.bits, fade: fadeNu().namn, fadeEgen: S.spar.fade === "CUSTOM" ? { fin: fadeEgen().fin, fut: fadeEgen().fut } : null, rate: rateNu().namn, autoIn: S.spar.autoIn || "SPOTIFY", vagVisa: S.spar.vagVisa || "b", match: S.match },
      cur: S.cur ? S.tracks.filter((t) => !t.err).indexOf(S.cur) : -1,
      tracks: S.tracks.filter((t) => !t.err).map((t) => ({ id: t.id, name: t.name, nyckel: t.nyckel, egen: !orord(t.nyckel),
        mods: modsUt(t === S.cur && t.ok ? t.mods : sparadKedja(t.nyckel) || standardKedja()),
        trim: trimFor(t)[0] + trimFor(t)[1] > 0 ? trimFor(t) : null, ab: kabNu(t.nyckel), alt: S.spar.kedjorB && Array.isArray(S.spar.kedjorB[t.nyckel]) ? S.spar.kedjorB[t.nyckel] : null })),
    };
  }
  // ny session: listan t\u00f6ms. Kedjorna ligger kvar per l\u00e5t (som alltid), s\u00e5 en l\u00e5t som l\u00e4ggs till igen f\u00e5r tillbaka sin.
  function nySession() {
    spara();
    const n = S.tracks.length;
    if (S.spelar || (S.m && S.m.v[MV.SPELAR])) Bridge.send({ t: "play", on: false });
    Bridge.send({ t: "ref", id: null }); Bridge.send({ t: "ab", orig: S.orig, ref: false });
    S.tracks.slice().forEach((t) => Bridge.send({ t: "remove", id: t.id }));
    S.tracks = []; S.cur = null; S.full = null; S.m = null; S.loop = null; S.ref = null; S.refHor = false; KO.length = 0; S.albumFore = null; $("#album").hidden = true;
    S.sessNamn = ""; S.sessSkydd = {}; S.sessCur = null;
    if (typeof sattFlik === "function" && kompakt()) sattFlik("lat");
    ritaAllt();
    toast("New session  \u00b7  " + n + " track" + (n === 1 ? "" : "s") + " removed from the list. Nothing on disk was touched.", 7000);
  }
  function sessionMeny(vid) {
    const n = S.tracks.filter((t) => !t.err).length;
    const ledig = () => { if (S.batchPagar || S.exporterar || S.sessP) { toast("Wait until what is running is finished (see the top of the window)."); return false; } return true; };
    const rader = [{ rubrik: "SESSION" + (S.sessNamn ? "  \u00b7  " + S.sessNamn : "") }];
    if (n) rader.push({ t: "NEW SESSION", s: "EMPTIES THE LIST  \u00b7  EACH TRACK'S CHAIN IS REMEMBERED IF YOU ADD IT AGAIN", f: () => { if (ledig()) nySession(); } });
    rader.push({ t: "OPEN SESSION", s: n ? "REPLACES THE " + n + " TRACK" + (n === 1 ? "" : "S") + " IN THE LIST" : "TRACKS, CHAINS AND SETTINGS COME BACK", f: () => { if (ledig()) Bridge.send({ t: "session_open" }); } });
    if (n) {
      rader.push({ t: "SAVE SESSION", s: "SMALL FILE  \u00b7  THE AUDIO STAYS WHERE IT IS", f: () => { if (ledig()) Bridge.send({ t: "session_save", audio: false, data: sessionData() }); } });
      rader.push({ t: "SAVE SESSION WITH AUDIO", s: "ONE FILE WITH THE TRACKS INSIDE  \u00b7  CAN BE MOVED TO ANOTHER DEVICE", f: () => { if (ledig()) Bridge.send({ t: "session_save", audio: true, data: sessionData() }); } });
    }
    oppnaMeny(vid, rader);
  }
  // en session \u00f6ppnas: listan t\u00f6ms (bryggan har redan sl\u00e4ppt sina filer), inst\u00e4llningar och kedjor l\u00e4ggs p\u00e5 plats, sedan kommer l\u00e5tarna in som vanligt
  function sessionIn(d, namn) {
    S.tracks = []; S.cur = null; S.full = null; S.m = null; S.loop = null; S.ref = null; S.refHor = false; KO.length = 0; S.albumFore = null; $("#album").hidden = true;
    S.sessNamn = namn || ""; S.sessSkydd = {}; S.sessCur = null;
    const st = d.settings || {};
    S.bits = st.bits === 16 ? 16 : 24; S.spar.bits = S.bits;
    if (FADE.some((f) => f.namn === st.fade)) S.spar.fade = st.fade;
    if (st.fade === "CUSTOM" && st.fadeEgen && typeof st.fadeEgen === "object") { S.spar.fadeEgen = { fin: +st.fadeEgen.fin || 0, fut: +st.fadeEgen.fut || 0 }; S.spar.fade = "CUSTOM"; }
    if (RATE.some((r) => r.namn === st.rate)) S.spar.rate = st.rate;
    if (st.autoIn === "OFF" || malMed(st.autoIn)) S.spar.autoIn = st.autoIn;
    if (st.vagVisa === "m" || st.vagVisa === "o" || st.vagVisa === "b") S.spar.vagVisa = st.vagVisa;
    if (typeof st.match === "boolean") { S.match = st.match; S.spar.match = st.match; }
    S.spar.autoK = S.spar.autoK || {};
    (Array.isArray(d.tracks) ? d.tracks : []).forEach((t, i) => {
      if (!t || typeof t.nyckel !== "string" || !Array.isArray(t.mods)) return;
      const mods = modsFran(t.mods);
      S.spar.kedjor[t.nyckel] = modsUt(mods);
      if (t.egen) delete S.spar.autoK[t.nyckel]; else S.spar.autoK[t.nyckel] = kedjeTxt(S.spar.kedjor[t.nyckel]);
      S.spar.kedjorB = S.spar.kedjorB || {}; S.spar.kedjaVal = S.spar.kedjaVal || {};
      if (Array.isArray(t.alt)) S.spar.kedjorB[t.nyckel] = modsUt(modsFran(t.alt)); else delete S.spar.kedjorB[t.nyckel];
      if (t.ab === "B") S.spar.kedjaVal[t.nyckel] = "B"; else delete S.spar.kedjaVal[t.nyckel];
      S.spar.trim = S.spar.trim || {};
      if (Array.isArray(t.trim) && t.trim.length === 2 && t.trim.every((v) => typeof v === "number" && isFinite(v) && v >= 0)) S.spar.trim[t.nyckel] = t.trim.slice(); else delete S.spar.trim[t.nyckel];
      S.sessSkydd[t.nyckel] = true;   // l\u00e5tar ur en session f\u00e5r inte AUTO n\u00e4r de kommer in: de har redan sin kedja
      if (i === d.cur) S.sessCur = t.nyckel;
    });
    spara(); vagKnappar(); ritaAllt();
  }
  // Det som p\u00e5g\u00e5r visas i huvudet, oavsett vilken vy man st\u00e5r i: vad som g\u00f6rs, vilken l\u00e5t i ordningen och hur l\u00e5ngt det kommit.
  function jobbVisa() {
    let txt = "", p = 0;
    if (S.batchPagar) {
      const b = S.tracks.filter((t) => t.batch && (t.batch.state === "vantar" || t.batch.state === "run" || t.batch.state === "done" || t.batch.state === "fel"));
      const kvar = b.filter((t) => t.batch.state === "vantar" || t.batch.state === "run");
      const n = S.torr ? Math.max(S.torrAntal || 0, kvar.length) : b.length, klara = Math.max(0, n - kvar.length);
      const nu = kvar.find((t) => t.batch.state === "run");
      p = n ? Math.min(1, (klara + (nu ? nu.batch.p || 0 : 0)) / n) : 0;
      txt = (S.albumKor ? "MEASURING" : S.torr ? "ANALYZING" : "BATCH EXPORT") + "  \u00b7  " + Math.min(n, klara + 1) + " / " + n + "  \u00b7  " + Math.round(p * 100) + " %";
    } else if (S.sessP) { p = S.sessP.p || 0; txt = S.sessP.txt + "  \u00b7  " + Math.round(p * 100) + " %"; }
    else if (S.exporterar) { p = S.expP || 0; txt = "EXPORTING  \u00b7  " + Math.round(p * 100) + " %"; }
    const j = $("#jobb");
    j.hidden = !txt; document.documentElement.toggleAttribute("data-jobb", !!txt);
    if (txt) { j.querySelector("b").textContent = txt; j.querySelector("i").style.width = (p * 100).toFixed(1) + "%"; }
    const e2 = $("#exp2");
    if (S.batchPagar && !S.torr) e2.textContent = Math.round(p * 100) + " %";
  }
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#meny")) $("#meny").classList.remove("on"); });

  // ---------------------------------------------------------------------------------------- panelen: den valda modulen
  // rattarna i grupper: [rubrik, [korta namn i pluggens ordning]]
  const GRUPP = {
    ton: [["LOW CUT", ["FREQ"]], ["LOW SHELF", ["FREQ", "GAIN"]], ["BAND 1", ["FREQ", "GAIN", "Q"]], ["BAND 2", ["FREQ", "GAIN", "Q"]], ["BAND 3", ["FREQ", "GAIN", "Q"]], ["HIGH SHELF", ["FREQ", "GAIN"]], ["OUT", ["GAIN"]]],
    tryck: [["LEVEL", ["THRESHOLD", "RATIO"]], ["TIME", ["ATTACK", "RELEASE"]], ["SHAPE", ["KNEE"]], ["OUT", ["MAKEUP", "MIX"]], ["SIDECHAIN", ["LOW CUT"]]],
    bredd: [["STEREO", ["WIDTH", "MONO BELOW"]]],
    tak: [["LIMITER", ["GAIN", "CEILING", "RELEASE"]]],
    klipp: [["CLIPPER", ["DRIVE", "CEILING", "SOFT"]]],
    band: [["SPLIT", ["LOW", "HIGH"]], ["THRESHOLD", ["LOW", "MID", "HIGH"]], ["DYNAMICS", ["RATIO", "ATTACK", "RELEASE"]], ["BAND LEVEL", ["LOW", "MID", "HIGH"]], ["OUT", ["MIX"]]],
    varme: [["SATURATION", ["DRIVE", "MIX", "OUTPUT"]]],
    lugn: [["AMOUNT", ["DEPTH"]], ["DETECTION", ["SHARPNESS", "SELECTIVITY", "SPEED"]], ["RANGE", ["FROM", "TO"]], ["OUT", ["MIX", "DELTA"]]],
    dyn: [["BAND 1", ["FREQ", "THRESHOLD", "RANGE"]], ["BAND 2", ["FREQ", "THRESHOLD", "RANGE"]], ["BAND 3", ["FREQ", "THRESHOLD", "RANGE"]], ["SHAPE", ["Q"]], ["TIME", ["ATTACK", "RELEASE"]]],
    ess: [["DE-ESSER", ["FREQ", "THRESHOLD", "RANGE"]]],
  };
  // sänkningens historia per plugg (de senaste sekunderna), för bilderna
  const HN = 360, hist = {};
  function histIn() {
    const t = S.cur; if (!t || !t.ok || !S.m) return;
    t.mods.forEach((m) => { if (!GRTYP.has(m.typ)) return; const h = hist[m.plats] || (hist[m.plats] = { v: new Float32Array(HN), i: 0 }); h.v[h.i] = S.m.v[MV.GR + m.plats]; h.i = (h.i + 1) % HN; });
  }

  // en av/p\u00e5-knapp d\u00e4r en ratt inte passar (DELTA)
  function vaxel(hamta, satt, namn, vad) {
    const r = el("div", "rvaxel"), b = el("button", "kn"), n = el("div", "rn", "OFF");
    b.textContent = namn; b.title = vad;
    r.rita = () => { const pa = hamta() > 0.5; b.classList.toggle("on", pa); b.setAttribute("aria-pressed", pa); n.textContent = pa ? "ON" : "OFF"; };
    b.onclick = () => { satt(hamta() > 0.5 ? 0 : 1); r.rita(); };
    r.appendChild(b); r.appendChild(n); r.rita(); return r;
  }
  let panel = null;   // { m, rattar, bild, grm, kurva, drag }
  function ritaPanel() {
    const p = $("#panel"); p.textContent = ""; panel = null;
    const t = S.cur;
    if (!t || !t.ok) { p.appendChild(el("div", "ptom", t && t.laddar ? "READING THE FILE \u2026" : "")); return; }
    const m = t.mods[S.vald];
    if (!m) { p.appendChild(el("div", "ptom", "THE CHAIN IS EMPTY  \u00b7  PRESS + IN A SLOT TO ADD A MODULE")); Bridge.send({ t: "visa", s: null }); return; }
    const d = def(m.typ);
    const ph = el("div", "ph" + (m.on ? "" : " av"));
    ph.appendChild(el("span", "nr", "SLOT " + (m.pos + 1)));
    ph.appendChild(el("span", "t", d.namn)); ph.appendChild(el("span", "v", d.vad)); ph.appendChild(el("span", "fj"));
    const ikn = (svg, title, f, av) => { const b = el("button", "ikn"); b.innerHTML = svg; b.title = title; b.disabled = !!av; b.onclick = f; ph.appendChild(b); return b; };
    const pa = ikn(IKON_PA, m.on ? "On \u00b7 click to bypass" : "Bypassed \u00b7 click to turn on", () => { m.on = !m.on; Bridge.send({ t: "on", s: m.plats, on: m.on }); spara(); ritaKedja(); ritaPanel(); });
    pa.classList.add("pa"); pa.classList.toggle("on", m.on);
    ikn('<svg class="ic s" viewBox="0 0 24 24"><path d="M14 6l-6 6 6 6"/></svg>', "Move one slot earlier", () => flyttaTill(m, m.pos - 1), m.pos === 0);
    ikn('<svg class="ic s" viewBox="0 0 24 24"><path d="M10 6l6 6-6 6"/></svg>', "Move one slot later", () => flyttaTill(m, m.pos + 1), m.pos === 7);
    const nol = el("button", "kn", "DEFAULTS"); nol.onclick = () => { m.p = d.p.map((q) => q.std); kedjaTillMotor(); spara(); ritaPanel(); }; ph.appendChild(nol);
    const bort = el("button", "kn", "REMOVE"); bort.onclick = () => { t.mods.splice(S.vald, 1); kedjaAndrad(null); }; ph.appendChild(bort);
    p.appendChild(ph);

    const pk = el("div", "pk"), ov = el("div", "ov"), rl = el("div", "rattar");
    panel = { m, rattar: [], bild: null, grm: null, kurva: null, drag: null };
    const andra = (i, v) => { m.p[i] = v; Bridge.send({ t: "p", s: m.plats, i, v }); spara(); if (m.typ === 1) begarKurva(); };
    let i = 0;
    (GRUPP[d.id] || [[d.namn, d.p.map((q) => q.namn)]]).forEach(([rubrik, namn]) => {
      const grp = el("div", "grp"), gk = el("div", "gk"); grp.style.flexGrow = namn.length;
      grp.appendChild(el("div", "gl", rubrik));
      namn.forEach((kort) => { const k = i++, q = d.p[k]; if (!q) return; const r = q.id === "delta" ? vaxel(() => m.p[k], (v) => andra(k, v), kort, "LISTEN TO WHAT IS REMOVED") : ratt(q, () => m.p[k], (v) => andra(k, v), kort); panel.rattar.push(r); gk.appendChild(r); });
      grp.appendChild(gk); rl.appendChild(grp);
    });
    rl.classList.toggle("fa", d.p.length <= 4);
    const b = el("div", "bild"), c = el("canvas"); b.appendChild(c); ov.appendChild(b); panel.bild = c;
    if (GRTYP.has(m.typ)) { const g = el("div", "grm"), gc = el("canvas"); g.appendChild(gc); ov.appendChild(g); panel.grm = gc; }
    pk.appendChild(ov); pk.appendChild(rl); p.appendChild(pk);
    Bridge.send({ t: "visa", s: m.typ === 8 || m.typ === 9 ? m.plats : null });
    if (m.typ === 1) { tonDrag(c, m); begarKurva(); }
    else if (m.typ === 9) dynDrag(c, m);
    else if (m.typ === 6) bandDrag(c, m);
    else if (m.typ === 8) kantDrag(c, m, [4, 5]);
    else if (m.typ === 10) kantDrag(c, m, [0]);
  }
  // sätter en ratt från en bild (klämmer, skickar, ritar om ratten)
  function sattFran(m, i, v) {
    const q = def(m.typ).p[i]; v = klamp(v, q.min, q.max);
    m.p[i] = v; Bridge.send({ t: "p", s: m.plats, i, v }); if (panel && panel.rattar[i]) panel.rattar[i].rita();
  }

  // gemensamt för bilderna
  const fX = (f, w) => (Math.log(f / 20) / Math.log(1000)) * w;
  const xF = (x, w) => 20 * Math.pow(1000, klamp(x / w, 0, 1));
  const DB = 15;   // EQ-kurvornas skala, ±15 dB
  const TYP8 = '8px "BLONDA Mono", monospace', TYP9 = '500 9px "BLONDA Mono", monospace';
  const frekNat = (g, w, h) => { g.lineWidth = 1; g.strokeStyle = farg("--line"); g.fillStyle = farg("--mute"); g.font = TYP8; g.textBaseline = "top"; g.textAlign = "left"; [50, 100, 200, 500, 1000, 2000, 5000, 10000].forEach((f) => { const x = Math.round(fX(f, w)) + 0.5; g.globalAlpha = 0.6; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.globalAlpha = 1; g.fillText(f >= 1000 ? f / 1000 + "k" : String(f), x + 4, 5); }); };
  const spekBak = (g, w, h) => { if (!(S.m && S.m.spec)) return; g.fillStyle = farg("--svag"); g.beginPath(); g.moveTo(0, h); const n = S.m.spec.length; for (let i = 0; i < n; i++) g.lineTo(((i + 0.5) / n) * w, h - klamp((S.m.spec[i] + 84) / 84, 0, 1) * h); g.lineTo(w, h); g.fill(); };
  const dbNat = (g, w, y, lista) => { g.strokeStyle = farg("--line"); g.fillStyle = farg("--mute"); g.font = TYP8; g.textBaseline = "top"; g.textAlign = "left"; lista.forEach((db) => { const yy = Math.round(y(db)) + 0.5; g.globalAlpha = db === 0 ? 1 : 0.6; g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke(); g.globalAlpha = 1; if (db) g.fillText((db > 0 ? "+" : "") + db, 5, yy + 3); }); };
  function handtag(g, x, y, txt, aktiv) {
    g.beginPath(); g.arc(x, y, 9.5, 0, 7); g.fillStyle = aktiv ? farg("--a") : farg("--bg"); g.fill(); g.strokeStyle = farg("--ink"); g.lineWidth = 1.4; g.stroke();
    g.fillStyle = aktiv ? farg("--a-ink") : farg("--ink"); g.font = TYP9; g.textBaseline = "middle"; g.textAlign = "center"; g.fillText(txt, x, y + 0.5); g.textAlign = "left";
  }
  // dra i en bild: traff(x, y, w, h) -> vad som ligger där (eller -1), flytta(vad, x, y, w, h), hjul(vad, uppåt), dubbel(vad)
  function dragBild(c, o) {
    const lage = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, r.width, r.height]; };
    c.onpointerdown = (e) => { const i = o.traff(...lage(e)); if (i < 0) return; panel.drag = i; c.setPointerCapture(e.pointerId); c.style.cursor = "grabbing"; };
    c.onpointermove = (e) => {
      const l = lage(e);
      if (panel.drag == null || !c.hasPointerCapture(e.pointerId)) { c.style.cursor = o.traff(...l) >= 0 ? "grab" : "default"; return; }
      o.flytta(panel.drag, ...l, e); spara();
    };
    c.onpointerup = (e) => { panel.drag = null; c.style.cursor = "default"; try { c.releasePointerCapture(e.pointerId); } catch (x) { /* redan sl\u00e4ppt */ } };
    c.ondblclick = (e) => { const i = o.traff(...lage(e)); if (i >= 0 && o.dubbel) { o.dubbel(i); spara(); } };
    c.addEventListener("wheel", (e) => { const i = o.traff(...lage(e)); if (i < 0 || !o.hjul) return; e.preventDefault(); o.hjul(i, e.deltaY < 0); spara(); }, { passive: false });
  }
  const nara2 = (dx, dy, r) => dx * dx + dy * dy < r * r;

  // ---------------- EQ: kurvan räknas av ljudkärnan själv (samma filter som hörs)
  const KN = 240;
  let kurvaNr = 0;
  function begarKurva() { const t = S.cur; if (!panel || panel.m.typ !== 1 || !t) return; Bridge.send({ t: "kurva", id: ++kurvaNr, p: panel.m.p.concat([0]).slice(0, 16), fs: t.fs, n: KN }); }
  // handtagen: [frekvensratt, nivåratt, Q-ratt, tecken]
  const TON_H = [[1, 2, -1, "L"], [3, 4, 5, "1"], [6, 7, 8, "2"], [9, 10, 11, "3"], [12, 13, -1, "H"]];
  const eqY = (db, h) => h / 2 - (db / DB) * (h / 2 - 10);
  function ritaTon() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), a = farg("--a");
    frekNat(g, w, h); spekBak(g, w, h); dbNat(g, w, (db) => eqY(db, h), [-12, -6, 0, 6, 12]);
    if (panel.kurva) {
      const k = panel.kurva;
      g.beginPath(); for (let i = 0; i < k.length; i++) { const x = (i / (k.length - 1)) * w, yy = eqY(klamp(k[i], -DB * 1.2, DB * 1.2), h); if (i) g.lineTo(x, yy); else g.moveTo(x, yy); }
      g.strokeStyle = ink; g.lineWidth = 1.8; g.stroke();
      g.lineTo(w, eqY(0, h)); g.lineTo(0, eqY(0, h)); g.closePath(); g.fillStyle = a; g.globalAlpha = 0.25; g.fill(); g.globalAlpha = 1;
    }
    if (m.p[0] > 10.5) { const x = Math.round(fX(m.p[0], w)) + 0.5; g.strokeStyle = ink; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.setLineDash([]); }
    TON_H.forEach((q, i) => handtag(g, fX(m.p[q[0]], w), eqY(m.p[q[1]], h), q[3], panel.drag === i));
  }
  function tonDrag(c, m) {
    dragBild(c, {
      traff: (x, y, w, h) => { let b = -1, bd = 1e9; TON_H.forEach((q, i) => { const dx = fX(m.p[q[0]], w) - x, dy = eqY(m.p[q[1]], h) - y, dd = dx * dx + dy * dy; if (dd < 18 * 18 && dd < bd) { bd = dd; b = i; } }); return b; },
      flytta: (i, x, y, w, h) => { const q = TON_H[i]; sattFran(m, q[0], xF(x, w)); sattFran(m, q[1], ((h / 2 - y) / (h / 2 - 10)) * DB); begarKurva(); },
      hjul: (i, upp) => { const qi = TON_H[i][2]; if (qi < 0) return; sattFran(m, qi, m.p[qi] * (upp ? 1.087 : 0.92)); begarKurva(); },
      dubbel: (i) => { sattFran(m, TON_H[i][1], 0); begarKurva(); },
    });
  }

  // ---------------- in mot ut (kompressor, clipper) och sänkningens historia
  function ritaInUt(g, x0, y0, s, LO, HI, ut, lodratt, vagratt) {
    const line = farg("--line"), mute = farg("--mute"), ink = farg("--ink"), a = farg("--a");
    const X = (db) => x0 + ((db - LO) / (HI - LO)) * s, Y = (db) => y0 + s - ((db - LO) / (HI - LO)) * s;
    g.strokeStyle = line; g.lineWidth = 1; g.fillStyle = mute; g.font = TYP8; g.textBaseline = "top"; g.textAlign = "left";
    const steg = HI - LO > 40 ? 12 : 6;
    for (let db = Math.ceil(LO / steg) * steg; db <= HI; db += steg) { const x = Math.round(X(db)) + 0.5, y = Math.round(Y(db)) + 0.5; g.globalAlpha = 0.6; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + s); g.moveTo(x0, y); g.lineTo(x0 + s, y); g.stroke(); g.globalAlpha = 1; if (db > LO && db < HI) g.fillText(String(db), x + 3, y0 + s - 11); }
    g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(s), Math.round(s));
    g.setLineDash([3, 3]); g.strokeStyle = mute; g.beginPath(); g.moveTo(X(LO), Y(LO)); g.lineTo(X(HI), Y(HI)); g.stroke(); g.setLineDash([]);
    g.beginPath(); for (let db = LO; db <= HI; db += 0.25) { const x = X(db), y = klamp(Y(ut(db)), y0, y0 + s); if (db === LO) g.moveTo(x, y); else g.lineTo(x, y); }
    g.strokeStyle = ink; g.lineWidth = 1.8; g.stroke();
    g.lineTo(X(HI), y0 + s); g.lineTo(X(LO), y0 + s); g.closePath(); g.fillStyle = svagFarg(); g.fill();
    g.lineWidth = 1.2; g.strokeStyle = a;
    if (lodratt != null) { const x = Math.round(X(lodratt)) + 0.5; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + s); g.stroke(); }
    if (vagratt != null) { const y = Math.round(Y(vagratt)) + 0.5; g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + s, y); g.stroke(); }
    g.fillStyle = mute; g.fillText("IN", x0 + s - 16, y0 + s + 4); g.fillText("OUT", x0 + 4, y0 + 4);
  }
  const svagFarg = () => farg("--svag");
  // sänkningen över tiden: nyast till höger, ju längre ner desto mer
  function ritaHist(g, x0, y0, w, h, plats, R, rubrik) {
    const line = farg("--line"), mute = farg("--mute"), ink = farg("--ink"), a = farg("--a");
    const Y = (db) => y0 + (klamp(Math.abs(db), 0, R) / R) * h;
    g.strokeStyle = line; g.lineWidth = 1; g.fillStyle = mute; g.font = TYP8; g.textBaseline = "top"; g.textAlign = "left";
    g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(w), Math.round(h));
    for (let db = 3; db < R; db += R > 12 ? 6 : 3) { const y = Math.round(Y(db)) + 0.5; g.globalAlpha = 0.6; g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + w, y); g.stroke(); g.globalAlpha = 1; g.fillText("-" + db, x0 + 5, y + 3); }
    g.textAlign = "right"; g.fillText(rubrik || "GAIN REDUCTION  \u00b7  LAST 8 SECONDS", x0 + w - 6, y0 + 5); g.textAlign = "left";
    const hh = hist[plats]; if (!hh) return;
    g.beginPath(); g.moveTo(x0, y0);
    for (let i = 0; i < HN; i++) g.lineTo(x0 + (i / (HN - 1)) * w, Y(hh.v[(hh.i + i) % HN]));
    g.lineTo(x0 + w, y0); g.closePath(); g.fillStyle = a; g.globalAlpha = 0.9; g.fill(); g.globalAlpha = 1;
    g.beginPath(); for (let i = 0; i < HN; i++) { const x = x0 + (i / (HN - 1)) * w, y = Y(hh.v[(hh.i + i) % HN]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.strokeStyle = ink; g.lineWidth = 1.3; g.stroke();
  }
  // kurva till vänster, historia till höger
  function ritaKurvaHist(ut, LO, HI, lodratt, vagratt, R) {
    const c = panel.bild, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const s = Math.max(60, Math.min(h - 36, w * 0.36)), y0 = (h - s) / 2 - 4;
    ritaInUt(g, 18, y0, s, LO, HI, ut, lodratt, vagratt);
    ritaHist(g, 18 + s + 22, y0, w - s - 58, s, panel.m.plats, R);
  }
  function ritaTryck() {
    const m = panel.m, thr = m.p[0], slope = 1 - 1 / Math.max(1, m.p[1]), kna = m.p[4], upp = m.p[5];
    ritaKurvaHist((db) => { const o = db - thr; let gr = 0; if (kna > 0.01 && o > -kna / 2 && o < kna / 2) { const x = o + kna / 2; gr = (-slope * x * x) / (2 * kna); } else if (o > 0) gr = -slope * o; return db + gr + upp; }, -48, 0, thr, null, 12);
  }
  function ritaKlipp() {
    const m = panel.m, drive = m.p[0], C = Math.pow(10, m.p[1] / 20), t = C * (1 - 0.6 * m.p[2] * 0.01);
    ritaKurvaHist((db) => { const a = Math.pow(10, (db + drive) / 20); const y = a <= t ? a : C - t > 1e-9 ? t + (C - t) * Math.tanh((a - t) / (C - t)) : C; return 20 * Math.log10(y); }, -24, 6, null, m.p[1], 12);
  }
  function ritaTak() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    ritaHist(g, 18, 16, w - 36, h - 40, m.plats, 12, "GAIN REDUCTION  \u00b7  LAST 8 SECONDS  \u00b7  CEILING " + m.p[1].toFixed(1) + " dBTP");
  }
  // SATURATOR: vågens form in mot ut (linjärt), samma kurva som ljudkärnan använder
  function ritaVarme() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const line = farg("--line"), mute = farg("--mute"), ink = farg("--ink");
    const s = Math.min(h - 36, w - 36), x0 = (w - s) / 2, y0 = (h - s) / 2 - 2, X = (v) => x0 + ((v + 1) / 2) * s, Y = (v) => y0 + s - ((v + 1) / 2) * s;
    g.strokeStyle = line; g.lineWidth = 1; g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(s), Math.round(s));
    g.globalAlpha = 0.6; g.beginPath(); g.moveTo(X(0), y0); g.lineTo(X(0), y0 + s); g.moveTo(x0, Y(0)); g.lineTo(x0 + s, Y(0)); g.stroke(); g.globalAlpha = 1;
    g.setLineDash([3, 3]); g.strokeStyle = mute; g.beginPath(); g.moveTo(X(-1), Y(-1)); g.lineTo(X(1), Y(1)); g.stroke(); g.setLineDash([]);
    const k = 0.5 * (Math.pow(10, m.p[0] / 20) - 1), mix = m.p[1] * 0.01, b = 0.15 * Math.min(1, k), tb = Math.tanh(b), norm = k > 1e-6 ? 1 / (k * (1 - tb * tb)) : 0;
    const f = (v) => (k > 1e-4 ? v + mix * ((Math.tanh(k * v + b) - tb) * norm - v) : v) * Math.pow(10, m.p[2] / 20);
    g.beginPath(); for (let i = 0; i <= 200; i++) { const v = -1 + i / 100, x = X(v), y = klamp(Y(f(v)), y0, y0 + s); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.strokeStyle = ink; g.lineWidth = 1.8; g.stroke();
    g.fillStyle = mute; g.font = TYP8; g.textBaseline = "top"; g.fillText("OUT", x0 + 5, y0 + 5); g.textAlign = "right"; g.fillText("IN", x0 + s - 5, y0 + s - 13); g.textAlign = "left";
  }
  // WIDTH: stereobilden efter kedjan, med bredden och monogränsen
  function ritaBredd() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const line = farg("--line"), mute = farg("--mute"), ink = farg("--ink"), a = farg("--a");
    const R = Math.min(w * 0.3, h / 2 - 22), cx = w / 2, cy = h / 2 + 4;
    g.strokeStyle = line; g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx, cy - R); g.lineTo(cx + R, cy); g.lineTo(cx, cy + R); g.lineTo(cx - R, cy); g.closePath(); g.stroke();
    g.beginPath(); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.stroke();
    // bredden som en stapel under bilden: 0 = mono, 100 = som det är, 200 = dubbelt
    const bw = R * 2, bx = cx - R, by = cy + R + 10;
    g.fillStyle = svagFarg(); g.fillRect(bx, by, bw, 4); g.fillStyle = a; g.fillRect(cx - (m.p[0] / 200) * R, by, (m.p[0] / 100) * R, 4);
    g.fillStyle = mute; g.font = TYP8; g.textBaseline = "middle"; g.textAlign = "center";
    g.fillText("MID", cx, cy - R - 9); g.fillText("L", cx - R * 0.6, cy - R * 0.6); g.fillText("R", cx + R * 0.6, cy - R * 0.6);
    g.textAlign = "left"; g.fillText(m.p[1] > 20.5 ? "MONO BELOW " + m.p[1].toFixed(0) + " Hz" : "FULL RANGE STEREO", 18, 18);
    const gn = S.m && S.m.gon; if (!gn) return;
    g.fillStyle = ink; const n = gn.length / 2, k = R * 0.7071;
    for (let i = 0; i < n; i++) { const l = gn[2 * i], r = gn[2 * i + 1]; g.fillRect(cx + klamp((r - l) * k, -R, R) - 0.8, cy - klamp((l + r) * k, -R, R) - 0.8, 1.6, 1.6); }
  }

  // ---------------- MULTIBAND: banden över låtens spektrum; dra delningarna i sidled och trösklarna i höjdled
  const bandY = (db, h) => 22 + ((0 - db) / 40) * (h - 44);
  const bandKant = (m, w) => { const x1 = fX(m.p[0], w), x2 = fX(Math.max(m.p[1], m.p[0] * 1.5), w); return [0, x1, x2, w]; };
  function ritaBand() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a"), line = farg("--line");
    frekNat(g, w, h); spekBak(g, w, h);
    const kant = bandKant(m, w), namn = ["LOW", "MID", "HIGH"];
    g.font = TYP9; g.textBaseline = "middle";
    for (let b = 0; b < 3; b++) {
      const thr = m.p[2 + b], y = Math.round(bandY(thr, h)) + 0.5, pa = thr < -0.05, mx = (kant[b] + kant[b + 1]) / 2;
      if (pa) { g.fillStyle = a; g.globalAlpha = 0.16; g.fillRect(kant[b], y, kant[b + 1] - kant[b], h - y); g.globalAlpha = 1; }
      g.strokeStyle = pa ? ink : line; g.lineWidth = pa ? 1.8 : 1; g.beginPath(); g.moveTo(kant[b] + 5, y); g.lineTo(kant[b + 1] - 5, y); g.stroke();
      g.fillStyle = pa ? ink : mute; g.textAlign = "center";
      // den l\u00e5nga texten bara d\u00e4r bandet \u00e4r brett nog, annars krockar texterna i smala f\u00f6nster
      const lang = namn[b] + "  \u00b7  DRAG DOWN TO COMPRESS";
      g.fillText(pa ? namn[b] + "  " + thr.toFixed(0) + " dB" : g.measureText(lang).width < kant[b + 1] - kant[b] - 34 ? lang : namn[b], mx, y + 12);
      const gn = m.p[8 + b]; if (Math.abs(gn) > 0.05) g.fillText("LEVEL " + (gn > 0 ? "+" : "") + gn.toFixed(1) + " dB", mx, h - 12);
    }
    g.textAlign = "left"; g.lineWidth = 1.4; g.strokeStyle = ink;
    [1, 2].forEach((i) => { const x = Math.round(kant[i]) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); handtag(g, x, 34, "\u2194", panel.drag === i - 1); });
  }
  function bandDrag(c, m) {
    dragBild(c, {   // 0, 1 = delningarna; 2, 3, 4 = bandens trösklar
      traff: (x, y, w, h) => { const k = bandKant(m, w); if (Math.abs(x - k[1]) < 9) return 0; if (Math.abs(x - k[2]) < 9) return 1; for (let b = 0; b < 3; b++) if (x > k[b] && x < k[b + 1] && Math.abs(y - bandY(m.p[2 + b], h)) < 10) return 2 + b; return -1; },
      flytta: (i, x, y, w, h) => { if (i < 2) sattFran(m, i, xF(x, w)); else sattFran(m, i, -((y - 22) / (h - 44)) * 40); },
      dubbel: (i) => { if (i >= 2) sattFran(m, i, 0); },
    });
  }

  // ---------------- RESONANCE: låtens spektrum, och ovanifrån det som dämpas just nu (ju längre ner, desto mer)
  function ritaLugn() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a");
    frekNat(g, w, h); spekBak(g, w, h);
    const x1 = fX(m.p[4], w), x2 = fX(Math.max(m.p[5], m.p[4] * 1.5), w);
    g.fillStyle = svagFarg(); g.fillRect(0, 0, x1, h); g.fillRect(x2, 0, w - x2, h);   // utanför området
    const red = S.m && S.m.red, Y = (db) => 20 + (klamp(-db, 0, 18) / 18) * (h - 34);
    g.strokeStyle = farg("--line"); g.fillStyle = mute; g.font = TYP8; g.textBaseline = "top";
    [-6, -12, -18].forEach((db) => { const y = Math.round(Y(db)) + 0.5; g.globalAlpha = 0.6; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.globalAlpha = 1; g.fillText(String(db), 5, y + 3); });
    if (red) {
      const n = red.length;
      g.beginPath(); g.moveTo(0, Y(0)); for (let i = 0; i < n; i++) g.lineTo(((i + 0.5) / n) * w, Y(red[i])); g.lineTo(w, Y(0)); g.closePath();
      g.fillStyle = a; g.globalAlpha = 0.9; g.fill(); g.globalAlpha = 1;
      g.beginPath(); for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n) * w, y = Y(red[i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.strokeStyle = ink; g.lineWidth = 1.5; g.stroke();
    }
    g.strokeStyle = ink; g.lineWidth = 1.4;
    [x1, x2].forEach((x, i) => { const xx = Math.round(x) + 0.5; g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, h); g.stroke(); handtag(g, xx, h - 22, "\u2194", panel.drag === i); });
    if (m.p[7] > 0.5) { g.fillStyle = ink; g.font = TYP9; g.textAlign = "right"; g.textBaseline = "top"; g.fillText("DELTA  \u00b7  YOU HEAR WHAT IS REMOVED", w - 10, 22); g.textAlign = "left"; }
    else if (m.p[0] < 0.5) { g.fillStyle = mute; g.font = TYP9; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("TURN UP DEPTH TO START", w / 2, h / 2); g.textAlign = "left"; }
  }
  // lodräta kanter som dras i sidled: rattarna i 'vilka' är frekvenser
  function kantDrag(c, m, vilka) {
    dragBild(c, {
      traff: (x, y, w) => { for (let i = 0; i < vilka.length; i++) { const f = i === 1 ? Math.max(m.p[vilka[1]], m.p[vilka[0]] * 1.5) : m.p[vilka[i]]; if (Math.abs(x - fX(f, w)) < 10) return i; } return -1; },
      flytta: (i, x, y, w) => sattFran(m, vilka[i], xF(x, w)),
    });
  }

  // ---------------- DYNAMIC EQ: kurvan just nu (rör sig med musiken); dra banden dit du vill ha dem
  function ritaDyn() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a");
    frekNat(g, w, h); spekBak(g, w, h); dbNat(g, w, (db) => eqY(db, h), [-12, -6, 0, 6, 12]);
    // så långt varje band kan gå (streckat), och kurvan just nu (heldragen, fylld)
    const Q = m.p[9];
    g.setLineDash([3, 3]); g.strokeStyle = mute; g.lineWidth = 1;
    for (let b = 0; b < 3; b++) {
      const f0 = m.p[3 * b], r = m.p[3 * b + 2]; if (Math.abs(r) < 0.05) continue;
      g.beginPath();
      for (let i = 0; i <= 120; i++) { const f = 20 * Math.pow(1000, i / 120), x = fX(f, w), A = Math.pow(10, r / 40), xx = f / f0, re = 1 - xx * xx, nn = (xx * A) / Q, dd = xx / (A * Q); const db = 10 * Math.log10((re * re + nn * nn) / (re * re + dd * dd)); if (i) g.lineTo(x, eqY(db, h)); else g.moveTo(x, eqY(db, h)); }
      g.stroke();
    }
    g.setLineDash([]);
    const red = S.m && S.m.red;
    if (red) {
      const n = red.length;
      g.beginPath(); for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n) * w, yy = eqY(red[i], h); if (i) g.lineTo(x, yy); else g.moveTo(x, yy); }
      g.strokeStyle = ink; g.lineWidth = 1.8; g.stroke();
      g.lineTo(w, eqY(0, h)); g.lineTo(0, eqY(0, h)); g.closePath(); g.fillStyle = a; g.globalAlpha = 0.45; g.fill(); g.globalAlpha = 1;
    }
    for (let b = 0; b < 3; b++) {
      const x = fX(m.p[3 * b], w), yy = eqY(m.p[3 * b + 2], h);
      handtag(g, x, yy, String(b + 1), panel.drag === b);
      g.fillStyle = mute; g.font = TYP8; g.textBaseline = "middle"; g.textAlign = "center"; g.fillText("THR " + m.p[3 * b + 1].toFixed(0), x, yy + (m.p[3 * b + 2] > 0 ? (yy < 30 ? 19 : -19) : (yy > h - 30 ? -19 : 19))); g.textAlign = "left";
    }
    if (!m.p[2] && !m.p[5] && !m.p[8]) { g.fillStyle = mute; g.font = TYP9; g.textAlign = "center"; g.textBaseline = "top"; g.fillText("DRAG A BAND DOWN TO CUT OR UP TO BOOST WHEN IT GETS LOUD  \u00b7  SCROLL FOR Q  \u00b7  SHIFT-DRAG FOR THRESHOLD", w / 2, h - 18); g.textAlign = "left"; }
  }
  function dynDrag(c, m) {
    let y0 = 0, t0 = 0;
    dragBild(c, {
      traff: (x, y, w, h) => { let b = -1, bd = 1e9; for (let i = 0; i < 3; i++) { const dx = fX(m.p[3 * i], w) - x, dy = eqY(m.p[3 * i + 2], h) - y, dd = dx * dx + dy * dy; if (dd < 18 * 18 && dd < bd) { bd = dd; b = i; } } if (b >= 0) { y0 = y; t0 = m.p[3 * b + 1]; } return b; },
      flytta: (i, x, y, w, h, e) => {
        if (e && e.shiftKey) { sattFran(m, 3 * i + 1, t0 + (y0 - y) * 0.25); return; }   // Shift: tröskeln
        sattFran(m, 3 * i, xF(x, w)); sattFran(m, 3 * i + 2, ((h / 2 - y) / (h / 2 - 10)) * DB);
      },
      hjul: (i, upp) => sattFran(m, 9, m.p[9] * (upp ? 1.087 : 0.92)),
      dubbel: (i) => sattFran(m, 3 * i + 2, 0),
    });
  }

  // ---------------- DE-ESSER: diskanten som mäts, och hyllan som sänks
  function ritaEss() {
    const c = panel.bild, m = panel.m, [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), a = farg("--a");
    frekNat(g, w, h); spekBak(g, w, h); dbNat(g, w, (db) => eqY(db, h), [-12, -6, 0]);
    const x0 = fX(m.p[0], w), nu = S.m ? S.m.v[MV.GR + m.plats] : 0;
    g.fillStyle = a; g.globalAlpha = 0.14; g.fillRect(x0, 0, w - x0, h); g.globalAlpha = 1;
    // hyllan just nu: halva sänkningen vid frekvensen, hela ovanför
    const hylla = (f, db) => { const A = Math.pow(10, db / 40), x = f / m.p[0], x2 = x * x, n = (A * x2 - 1) * (A * x2 - 1) + A * x2 * 2, d = (x2 - A) * (x2 - A) + A * x2 * 2; return 10 * Math.log10((A * A * n) / d); };
    const kurva = (db, stil) => { g.beginPath(); for (let i = 0; i <= 160; i++) { const f = 20 * Math.pow(1000, i / 160), x = fX(f, w), y = eqY(Math.abs(db) < 0.01 ? 0 : hylla(f, db), h); if (i) g.lineTo(x, y); else g.moveTo(x, y); } stil(); };
    kurva(-m.p[2], () => { g.setLineDash([3, 3]); g.strokeStyle = mute; g.lineWidth = 1; g.stroke(); g.setLineDash([]); });
    kurva(nu, () => { g.strokeStyle = ink; g.lineWidth = 1.8; g.stroke(); g.lineTo(w, eqY(0, h)); g.lineTo(0, eqY(0, h)); g.closePath(); g.fillStyle = a; g.globalAlpha = 0.45; g.fill(); g.globalAlpha = 1; });
    g.strokeStyle = ink; g.lineWidth = 1.4; const xx = Math.round(x0) + 0.5; g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, h); g.stroke(); handtag(g, xx, h - 22, "\u2194", panel.drag === 0);
    g.fillStyle = mute; g.font = TYP9; g.textBaseline = "top"; g.textAlign = "left"; g.fillText(m.p[1] > -0.05 ? "LOWER THE THRESHOLD TO START" : "LISTENS ABOVE " + (m.p[0] / 1000).toFixed(1) + " kHz", x0 + 12, 22);
  }

  // sänkningen som stapel uppifrån (0 till 18 dB)
  function ritaGr(c, db) {
    const [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    const ink = farg("--ink"), mute = farg("--mute"), top = 34, bot = h - 12, R = 18;
    g.fillStyle = svagFarg(); g.fillRect(w / 2 - 6, top, 12, bot - top);
    const d = klamp(Math.abs(db), 0, R); g.fillStyle = ink; g.fillRect(w / 2 - 6, top, 12, (d / R) * (bot - top));
    g.fillStyle = mute; g.font = TYP8; g.textAlign = "center"; g.textBaseline = "top"; g.fillText("GR", w / 2, 6);
    [6, 12].forEach((v) => { const y = top + (v / R) * (bot - top); g.fillRect(w / 2 + 9, Math.round(y), 4, 1); });
    g.fillStyle = ink; g.font = TYP9; g.fillText(d < 0.05 ? "0.0" : (db > 0 ? "+" : "-") + d.toFixed(1), w / 2, 18);
    g.textAlign = "left";
  }

  // ---------------------------------------------------------------------------------------- vågformen
  // Två lager, som i en riktig masteringsvy: mastern i mörk ton, originalet i ljus. Den med större utslag ligger
  // bakom, så att båda alltid syns. Mastern räknas om för hela låten efter varje ändring.
  // Streckade linjer: limiterns tak (gult) och -6 dB. Zoom i sidled (hjulet eller knappen) och i höjdled (AMP).
  const V = { zoom: 1, amp: 1, x0: 0 };   // x0 = vyns vänsterkant som andel av låten
  const blanda = (a, b, k) => { const p = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(c.trim()); const n = m ? parseInt(m[1], 16) : 0x808080; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }; const x = p(a), y = p(b); return "rgb(" + x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(",") + ")"; };
  function vagVy() { const bredd = 1 / V.zoom; V.x0 = klamp(V.x0, 0, 1 - bredd); return [V.x0, bredd]; }
  function ritaVag() {
    const c = $("#vag canvas"), [g, w, h] = duk(c);
    g.clearRect(0, 0, w, h);
    $("#vloop").hidden = !S.loop;
    const t = S.cur; if (!t || !t.ok || !t.peaks) return;
    const mp = S.full && S.full.peaks && S.full.peaks.length === t.peaks.length ? S.full.peaks : null;
    const pos = S.m ? S.m.v[MV.LAGE] / t.n : 0, n = t.peaks.length / 2, mid = h / 2, amp = (h / 2 - 10) * V.amp;
    // följ med när uppspelningen lämnar vyn
    let [v0, vb] = vagVy();
    if (V.zoom > 1 && S.m && S.m.v[MV.SPELAR] && !V.drar && (pos < v0 || pos > v0 + vb)) { V.x0 = pos - vb * 0.1; [v0, vb] = vagVy(); }
    const X = (andel) => ((andel - v0) / vb) * w;
    const ink = farg("--ink"), bg = farg("--bg"), mute = farg("--mute"), a = farg("--a"), line = farg("--line");
    // vad som visas: bara mastern, bara originalet, eller b\u00e5da ovanp\u00e5 varandra (valet g\u00f6rs med knapparna uppe till v\u00e4nster)
    const visa = S.spar.vagVisa === "m" || S.spar.vagVisa === "o" ? S.spar.vagVisa : "b";
    $("#vval").hidden = !mp;
    // tre toner: det b\u00e5da har gemensamt, det mastern har ut\u00f6ver originalet, och det originalet hade som mastern tagit bort
    const fK = blanda(bg, ink, 0.45), fM = ink, fO = blanda(bg, ink, 0.2);
    // nivålinjer
    g.lineWidth = 1; g.font = TYP8; g.textBaseline = "middle";
    const niva = (db, f, txt) => { const y = Math.pow(10, db / 20) * amp; if (y > h / 2 - 2) return; g.strokeStyle = f; g.setLineDash([5, 4]); [mid - y, mid + y].forEach((yy) => { g.beginPath(); g.moveTo(0, Math.round(yy) + 0.5); g.lineTo(w, Math.round(yy) + 0.5); g.stroke(); }); g.setLineDash([]); if (txt) { g.fillStyle = f === a ? ink : mute; g.textAlign = "right"; g.fillText(txt, w - 6, mid - y - 7); g.textAlign = "left"; } };
    g.strokeStyle = line; g.beginPath(); g.moveTo(0, Math.round(mid) + 0.5); g.lineTo(w, Math.round(mid) + 0.5); g.stroke();
    niva(-6, line, "-6 dB");
    const lim = t.mods.filter((m) => m.typ === 4 && m.on).sort((p, q) => q.pos - p.pos)[0];
    // vågorna
    const px = X(pos);
    const kol = (pk, i, j) => { let mn = 1, mx = -1; for (let k = i; k < j; k++) { if (pk[2 * k] < mn) mn = pk[2 * k]; if (pk[2 * k + 1] > mx) mx = pk[2 * k + 1]; } return [mid - klamp(mx * amp, -mid, mid), mid - klamp(mn * amp, -mid, mid)]; };
    const bit = (f, y1, y2) => { if (y2 > y1) { g.fillStyle = f; g.fillRect(x, y1, 1, y2 - y1); } };
    let x = 0;
    for (x = 0; x < w; x++) {
      const i = klamp(Math.floor((v0 + (x / w) * vb) * n), 0, n - 1), j = klamp(Math.floor((v0 + ((x + 1) / w) * vb) * n), i + 1, n);
      const [o1, o2] = kol(t.peaks, i, j);
      if (!mp || visa === "o") { bit(fK, o1, Math.max(o1 + 1, o2)); continue; }
      const [m1, m2] = kol(mp, i, j);
      if (visa === "m") { bit(fK, m1, Math.max(m1 + 1, m2)); continue; }
      const k1 = Math.max(o1, m1), k2 = Math.max(k1 + 1, Math.min(o2, m2));
      bit(m1 < o1 ? fM : fO, Math.min(o1, m1), k1);   // \u00f6ver k\u00e4rnan
      bit(fK, k1, k2);
      bit(m2 > o2 ? fM : fO, k2, Math.max(o2, m2));   // under k\u00e4rnan
    }
    // utsnitt och toning: det som sk\u00e4rs bort t\u00e4cks \u00f6ver, och toningens kurva ritas d\u00e4r den ligger
    {
      const [ta, tb] = trimFor(t), dur = t.n / t.fs, fd = fadeNu();
      const u0 = ta / dur, u1 = 1 - tb / dur, x0 = X(u0), x1 = X(u1);
      if (ta > 0 || tb > 0) {
        g.fillStyle = bg; g.globalAlpha = 0.78;
        if (x0 > 0) g.fillRect(0, 0, Math.min(w, x0), h);
        if (x1 < w) g.fillRect(Math.max(0, x1), 0, w - Math.max(0, x1), h);
        g.globalAlpha = 1; g.fillStyle = ink;
        if (ta > 0 && x0 >= 0 && x0 <= w) g.fillRect(Math.round(x0), 0, 1, h);
        if (tb > 0 && x1 >= 0 && x1 <= w) g.fillRect(Math.round(x1) - 1, 0, 1, h);
      }
      let fi = fd.fin, fu = fd.fut; const ul = Math.max(0, dur - ta - tb);
      if (fi + fu > ul && fi + fu > 0) { const k = ul / (fi + fu); fi *= k; fu *= k; }
      if ((fi > 0 || fu > 0) && visa !== "o") {
        g.strokeStyle = a; g.lineWidth = 1.5; g.setLineDash([]);
        const kurva = (xa, xb, upp) => { if (Math.abs(xb - xa) < 2 || Math.max(xa, xb) < 0 || Math.min(xa, xb) > w) return; [-1, 1].forEach((sida) => { g.beginPath(); for (let k = 0; k <= 24; k++) { const q = k / 24, gg = 0.5 - 0.5 * Math.cos(Math.PI * (upp ? q : 1 - q)); const yy = mid + sida * gg * (h / 2 - 4); if (k) g.lineTo(xa + (xb - xa) * q, yy); else g.moveTo(xa, yy); } g.stroke(); }); };
        if (fi > 0) kurva(x0, X(u0 + fi / dur), true);
        if (fu > 0) kurva(X(u1 - fu / dur), x1, false);
        g.lineWidth = 1;
      }
    }
    if (lim) niva(lim.p[1], a, "CEILING " + lim.p[1].toFixed(1) + " dB");
    if (S.loop) { const l0 = X(S.loop[0] / t.n), l1 = X(S.loop[1] / t.n); g.fillStyle = a; g.globalAlpha = 0.22; g.fillRect(l0, 0, l1 - l0, h); g.globalAlpha = 1; g.fillStyle = a; g.fillRect(l0, 0, 1, h); g.fillRect(l1 - 1, 0, 1, h); }
    if (px >= 0 && px <= w) { g.fillStyle = a; g.fillRect(Math.round(px) - 1, 0, 2, h); }
    // förklaring uppe till vänster: den man hör är understruken
    const hor = S.refHor && S.ref && S.ref.state === "done" ? 2 : S.orig ? 1 : 0;
    g.font = TYP8; g.textBaseline = "middle";
    x = 10;
    if (mp && visa === "b") { x = $("#vval").offsetWidth + 20; }
    const rad = (f, txt, aktiv) => { g.fillStyle = f; g.fillRect(x, 8, 8, 8); g.strokeStyle = mute; g.lineWidth = 0.5; g.strokeRect(x + 0.25, 8.25, 7.5, 7.5); g.fillStyle = aktiv ? ink : mute; g.fillText(txt, x + 13, 12.5); const tw = g.measureText(txt).width; if (aktiv) g.fillRect(x + 13, 18, tw, 1); x += 13 + tw + 16; };
    if (mp) { if (visa === "b" && w - x > 330) { rad(fM, "MASTER ONLY", false); rad(fO, "ORIGINAL ONLY", false); rad(fK, "SHARED", false); } } else rad(fK, S.full && S.full.state === "run" ? "ORIGINAL  \u00b7  RENDERING THE MASTER \u2026" : "ORIGINAL", true);
    // tid i hörnet när man har zoomat in
    if (V.zoom > 1) { g.fillStyle = mute; g.textAlign = "left"; g.fillText(tidTxt((v0 * t.n) / t.fs) + " \u2013 " + tidTxt(((v0 + vb) * t.n) / t.fs), 10, h - 10); }
    // en smal översikt längst ner som visar var i låten vyn ligger
    if (V.zoom > 1) { g.fillStyle = line; g.fillRect(0, h - 3, w, 3); g.fillStyle = ink; g.fillRect(v0 * w, h - 3, Math.max(4, vb * w), 3); }
  }
  function vagKnappar() { const v = S.spar.vagVisa === "m" || S.spar.vagVisa === "o" ? S.spar.vagVisa : "b"; document.querySelectorAll("#vval button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
  // bara v\u00e5gformen: allt annat g\u00f6ms och v\u00e5gformen f\u00e5r hela ytan (Esc eller CLOSE tar tillbaka)
  function sattVagFull(pa) {
    const rot = document.documentElement;
    if (pa) { rot.dataset.vagfull = "1"; if (typeof sattFlik === "function") sattFlik("mitt"); } else delete rot.dataset.vagfull;
    $("#vfull").textContent = pa ? "CLOSE" : "FULL";
    requestAnimationFrame(() => { ritaVag(); requestAnimationFrame(ritaVag); });
  }
  function slappLoop() { if (!S.loop) return; S.loop = null; Bridge.send({ t: "loop", a: 0, b: 0 }); }
  // v\u00e5gformens h\u00f6jd: dra i kanten under den (dubbelklick = som fr\u00e5n b\u00f6rjan)
  function sattVagh(h) { const max = Math.max(160, window.innerHeight - 470); if (h == null) { document.documentElement.style.removeProperty("--vagh"); delete S.spar.vagh; return; } h = Math.round(klamp(h, 110, max)); document.documentElement.style.setProperty("--vagh", h + "px"); S.spar.vagh = h; }
  // l\u00e5tlistans bredd: dra i kanten till h\u00f6ger om den (dubbelklick = som fr\u00e5n b\u00f6rjan)
  function sattLatw(w) { if (w == null) { document.documentElement.style.removeProperty("--latw"); delete S.spar.latw; return; } w = Math.round(klamp(w, 264, Math.max(300, window.innerWidth - 760))); document.documentElement.style.setProperty("--latw", w + "px"); S.spar.latw = w; }
  (function latDrag() {
    const d = $("#ldrag"); let x0 = null, w0 = 0;
    d.onpointerdown = (e) => { d.setPointerCapture(e.pointerId); x0 = e.clientX; w0 = $("#lat").getBoundingClientRect().width; d.classList.add("drar"); };
    d.onpointermove = (e) => { if (x0 != null && d.hasPointerCapture(e.pointerId)) sattLatw(w0 + e.clientX - x0); };
    d.onpointerup = () => { if (x0 == null) return; x0 = null; d.classList.remove("drar"); spara(); };
    d.ondblclick = () => { sattLatw(null); spara(); };
  })();
  (function vagDrag() {
    const d = $("#vdrag"); let y0 = null, h0 = 0;
    d.onpointerdown = (e) => { d.setPointerCapture(e.pointerId); y0 = e.clientY; h0 = $("#vag").getBoundingClientRect().height; d.classList.add("drar"); };
    d.onpointermove = (e) => { if (y0 != null && d.hasPointerCapture(e.pointerId)) sattVagh(h0 + e.clientY - y0); };
    d.onpointerup = () => { if (y0 == null) return; y0 = null; d.classList.remove("drar"); spara(); };
    d.ondblclick = () => { sattVagh(null); spara(); };
  })();
  (function vagMus() {
    const c = $("#vag canvas"); let x0 = null, drog = false;
    const andel = (cx) => { const r = c.getBoundingClientRect(), [v0, vb] = vagVy(); return klamp(v0 + ((cx - r.left) / r.width) * vb, 0, 1); };
    const samp = (cx) => Math.round(andel(cx) * S.cur.n);
    c.onpointerdown = (e) => { if (!S.cur || !S.cur.ok) return; c.setPointerCapture(e.pointerId); x0 = e.clientX; drog = false; V.drar = true; };
    c.onpointermove = (e) => {
      if (x0 == null || !c.hasPointerCapture(e.pointerId)) return;
      if (Math.abs(e.clientX - x0) > 5) drog = true;
      if (drog) { const a = samp(x0), b = samp(e.clientX); S.loop = a < b ? [a, b] : [b, a]; }
    };
    c.onpointerup = (e) => {
      V.drar = false;
      if (x0 == null) return; x0 = null;
      if (drog && S.loop && S.loop[1] - S.loop[0] > S.cur.fs * 0.05) { Bridge.send({ t: "loop", a: S.loop[0], b: S.loop[1] }); Bridge.send({ t: "seek", pos: S.loop[0] }); }
      else { const p = samp(e.clientX); if (drog || (S.loop && (p < S.loop[0] || p > S.loop[1]))) slappLoop(); Bridge.send({ t: "seek", pos: p }); }   // klick utanf\u00f6r slingan sl\u00e4pper den
    };
    c.ondblclick = slappLoop;
    $("#vloop").onclick = slappLoop;
    // hjulet zoomar kring pekaren; i sidled (styrplatta) flyttar det vyn
    c.addEventListener("wheel", (e) => {
      if (!S.cur || !S.cur.ok) return;
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { V.x0 += (e.deltaX / c.getBoundingClientRect().width) / V.zoom; vagVy(); return; }
      sattZoom(V.zoom * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX);
    }, { passive: false });
    function sattZoom(z, cx) {
      const r = c.getBoundingClientRect(), k = cx == null ? 0.5 : klamp((cx - r.left) / r.width, 0, 1);
      const fast = V.x0 + k / V.zoom;   // punkten under pekaren ska ligga kvar
      V.zoom = klamp(z, 1, 6); V.x0 = fast - k / V.zoom; vagVy();
      $("#vzoom").textContent = "ZOOM " + Math.round(V.zoom * 100) + " %";
    }
    $("#vzoom").onclick = () => sattZoom(V.zoom >= 5.9 ? 1 : V.zoom < 2 ? 2 : V.zoom < 4 ? 4 : 6, null);
    document.querySelectorAll("#vval button").forEach((b) => (b.onclick = () => { S.spar.vagVisa = b.dataset.v; spara(); vagKnappar(); ritaVag(); }));
    $("#vfull").onclick = () => sattVagFull(!document.documentElement.dataset.vagfull);
    $("#vplay").onclick = () => $("#play").click();
    vagKnappar();
    $("#vamp").onclick = () => { V.amp = V.amp >= 4 ? 1 : V.amp * 2; $("#vamp").textContent = "AMP " + V.amp * 100 + " %"; };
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
    { const st = document.querySelectorAll("#fmat b"), niva = (db) => Math.max(0, Math.min(100, ((db > TYST ? db : -60) + 48) / 48 * 100));
      if (st.length === 2) { st[0].style.height = niva(v ? v[MV.PKL] : TYST) + "%"; st[1].style.height = niva(v ? v[MV.PKR] : TYST) + "%"; } }
    $("#fnu").textContent = v && v[MV.SPELAR] && v[MV.KORT] > -99 ? v[MV.KORT].toFixed(1) + " LUFS" : S.full && S.full.state === "done" ? S.full.lufs.toFixed(1) + " LUFS" : "";
    document.querySelectorAll("#kedja .gr").forEach((gr) => { const db = v ? v[MV.GR + Number(gr.dataset.plats)] : 0; gr.firstChild.style.width = klamp((Math.abs(db) / 12) * 100, 0, 100) + "%"; });
  }

  function ritaAllt() {
    const t = S.cur, ok = !!(t && t.ok);
    $("#vag").classList.toggle("har", ok || !!(t && t.laddar));
    $("#play").disabled = !ok; $("#exp").disabled = !ok || !!S.exporterar || !!S.autoPagar;
    $("#exp2").disabled = $("#exp").disabled; $("#exp2").textContent = S.exporterar ? Math.round((S.expP || 0) * 100) + " %" : "EXPORT";
    $("#vplay").textContent = S.m && S.m.v[MV.SPELAR] ? "STOP" : "PLAY";
    const ti = $("#titel"); ti.textContent = ""; ti.title = t ? t.name : "";
    if (t) { ti.appendChild(el("span", "nu", "TRACK")); ti.appendChild(document.createTextNode(t.name)); }
    $("#fmt").textContent = ok ? (t.fs / 1000).toFixed(t.fs % 1000 ? 1 : 0) + " KHZ" + (t.bits ? " \u00b7 " + t.bits + (t.flyt ? " BIT FLOAT" : " BIT") : "") + (t.ch === 1 ? " \u00b7 MONO" : "") : "";
    const harRef = !!(S.ref && S.ref.state === "done"), hor = S.refHor && harRef ? 2 : S.orig ? 1 : 0;
    document.querySelectorAll("#ab button").forEach((b) => { b.classList.toggle("on", Number(b.dataset.v) === hor); if (b.dataset.v === "2") b.hidden = !harRef; });
    $("#ref").classList.toggle("on", !!S.ref); $("#ref").disabled = !S.tracks.some((x) => !x.err);
    { const tr = ok ? trimFor(t) : [0, 0]; $("#vtrim").classList.toggle("on", tr[0] + tr[1] > 0); $("#vtrim").disabled = !ok; }
    $("#fil").textContent = filKort(); $("#fil").classList.toggle("on", rateNu().fs > 0 || fadeNu().fin + fadeNu().fut > 0);
    $("#match").classList.toggle("on", S.match);
    $("#preset").disabled = !ok; $("#auto").disabled = !ok || !!S.autoPagar || !!S.exporterar;
    $("#auto").textContent = S.autoPagar ? "AUTO " + Math.round((S.autoP || 0) * 100) + " %" : "AUTO";
    $("#angra").hidden = !(ok && S.angra && S.angra.id === t.id);
    $("#alb").hidden = S.tracks.filter((x) => !x.err).length < 2; ritaAlbum();
    document.querySelectorAll("#kab button").forEach((b) => { b.classList.toggle("on", ok && kabNu(t.nyckel) === b.dataset.k); b.disabled = !ok; });
    $("#batch").disabled = !!S.batchPagar || !S.tracks.some((x) => !x.err);
    $("#bexp").disabled = !!S.batchPagar || !!S.exporterar || !S.tracks.some((x) => !x.err); $("#bexp2").disabled = $("#bexp").disabled;
    jobbVisa();
    $("#exp").textContent = S.exporterar ? "EXPORTING " + Math.round((S.expP || 0) * 100) + " %" : "EXPORT";
    ritaLista(); ritaKedja(); ritaPanel();
  }

  let grVisad = 0;
  function bild() {
    ritaVag(); ritaSpektrum(); ritaStaplar(); ritaGon(); ritaKorr(); ritaTal();
    if (panel && panel.bild) {
      const RITA = { 1: ritaTon, 2: ritaTryck, 3: ritaBredd, 4: ritaTak, 5: ritaKlipp, 6: ritaBand, 7: ritaVarme, 8: ritaLugn, 9: ritaDyn, 10: ritaEss };
      (RITA[panel.m.typ] || (() => {}))();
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
  // EN knapp f\u00f6r den exporterade filen (bitdjup, samplingsfrekvens, toning): transporten ska rymmas p\u00e5 en rad \u00e4ven p\u00e5 Duon
  $("#fil").onclick = (e) => {
    e.stopPropagation();
    const satt = (f) => () => { f(); spara(); sparaNu(); skickaKlipp(); ritaAllt(); };
    oppnaMeny(e.currentTarget, [{ rubrik: "BIT DEPTH" }]
      .concat([24, 16].map((b) => ({ t: b + " BIT", s: b === 16 ? "WITH DITHER  \u00b7  CD" : "STREAMING AND DISTRIBUTORS", pa: S.bits === b, f: satt(() => { S.bits = b; }) })))
      .concat([{ rubrik: "SAMPLE RATE" }], RATE.map((r) => ({ t: r.namn === "SAME" ? "SAME AS THE TRACK" : r.namn + " KHZ", s: r.s, pa: rateNu() === r, f: satt(() => { S.spar.rate = r.namn; }) })))
      .concat([{ rubrik: "FADE IN AND OUT" }], FADE.map((f) => ({ t: f.kort, s: f.s, pa: fadeNu() === f, f: satt(() => { S.spar.fade = f.namn; }) })),
        [{ t: "FADE CUSTOM", s: S.spar.fade === "CUSTOM" ? "IN " + sekTxt(fadeEgen().fin) + "  \u00b7  OUT " + sekTxt(fadeEgen().fut) + "  \u00b7  TAP TO CHANGE" : "YOUR OWN LENGTHS", pa: S.spar.fade === "CUSTOM", f: () => fadeEgenMeny($("#fil")) }]), true);
  };
  $("#match").onclick = () => { S.match = !S.match; Bridge.send({ t: "match", on: S.match }); spara(); ritaAllt(); };
  $("#nolla").onclick = () => Bridge.send({ t: "reset" });
  $("#preset").onclick = (e) => { e.stopPropagation(); if (S.cur && S.cur.ok) presetMeny(e.currentTarget); };
  $("#auto").onclick = (e) => { e.stopPropagation(); if (S.cur && S.cur.ok && !S.autoPagar) autoMeny(e.currentTarget); };
  $("#batch").onclick = (e) => { e.stopPropagation(); if (!S.batchPagar) importMeny(e.currentTarget); };
  $("#sess").onclick = (e) => { e.stopPropagation(); sessionMeny(e.currentTarget); };
  $("#bexp").onclick = (e) => { e.stopPropagation(); if (!S.batchPagar) exportMeny(e.currentTarget); };
  $("#vtrim").onclick = (e) => { e.stopPropagation(); trimMeny(e.currentTarget); };
  $("#alb").onclick = () => albumVisa(true);
  $("#alstang").onclick = () => albumVisa(false);
  $("#almat").onclick = albumMat; $("#aljamna").onclick = albumJamna; $("#alangra").onclick = albumAngra;
  window.addEventListener("resize", albumPlats);
  document.querySelectorAll("#kab button").forEach((b) => (b.onclick = () => kabByt(b.dataset.k)));
  $("#angra").onclick = () => { const t = S.cur, a = S.angra; if (!t || !t.ok || !a || a.id !== t.id) return; S.angra = null; t.mods = a.mods; S.vald = Math.min(S.vald, Math.max(0, t.mods.length - 1)); kedjaTillMotor(); spara(); ritaAllt(); };
  $("#exp").onclick = () => { if (!S.cur || !S.cur.ok || S.exporterar) return; S.exporterar = true; S.expP = 0; Bridge.send(fadeMed({ t: "export", bits: S.bits })); ritaAllt(); };
  function sattTema(t) { document.documentElement.dataset.tema = t; S.spar.tema = t; prickar($("#ver"), "MASTER " + S.version); }
  $("#tema").onclick = () => { sattTema(document.documentElement.dataset.tema === "mork" ? "ljus" : "mork"); spara(); };
  // ---------------------------------------------------------------------------------------- flikarna (kompakt l\u00e4ge)
  // P\u00e5 telefon och utf\u00e4lld iPhone Duo visas en vy i taget. Play och ljudstyrkan finns alltid i flikraden.
  function sattFlik(f) {
    document.documentElement.dataset.flik = f;
    if (!$("#album").hidden) $("#album").hidden = true;
    document.querySelectorAll("#flikar button[data-flik]").forEach((b) => b.classList.toggle("on", b.dataset.flik === f));
  }
  document.querySelectorAll("#flikar button[data-flik]").forEach((b) => (b.onclick = () => sattFlik(b.dataset.flik)));
  $("#play2").onclick = () => $("#play").click();
  $("#exp2").onclick = () => $("#exp").click();
  $("#bexp2").onclick = (e) => { e.stopPropagation(); if (!S.batchPagar) exportMeny(e.currentTarget); };
  const kompakt = () => window.matchMedia("(max-width: 1000px)").matches;
  sattFlik(kompakt() ? "lat" : "mitt");
  // ---------------------------------------------------------------------------------------- sidoremsan (iPhone Duo)
  // iPhone Duo har en remsa l\u00e4ngs ena kanten d\u00e4r systemet visar klocka och wifi h\u00f6gst upp. Resten av remsan
  // \u00e4r till f\u00f6r appens reglage (Apple l\u00e4gger sina egna flikar d\u00e4r). N\u00e4r remsan finns flyttar flikarna, m\u00e4taren och
  // play dit, och raden l\u00e4ngst ner f\u00f6rsvinner s\u00e5 att inneh\u00e5llet f\u00e5r hela h\u00f6jden.
  function matRand() {
    const rot = document.documentElement;
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;visibility:hidden;padding:0 env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px)";
    document.body.append(d);
    const c = getComputedStyle(d); let h = parseFloat(c.paddingRight) || 0, v = parseFloat(c.paddingLeft) || 0;
    d.remove();
    if (rot.dataset.testrand) { h = +rot.dataset.testrand; v = 0; }   // f\u00f6r proven: webbl\u00e4saren har ingen remsa
    const sida = h >= 60 && h >= v ? "h" : v >= 60 ? "v" : "";
    if (sida && kompakt()) { rot.dataset.rand = sida; rot.style.setProperty("--randw", (sida === "h" ? h : v) + "px"); }
    else { delete rot.dataset.rand; rot.style.removeProperty("--randw"); }
  }
  matRand();
  window.addEventListener("resize", matRand);
  window.addEventListener("orientationchange", () => setTimeout(matRand, 300));
  [300, 1200, 3000, 6000].forEach((ms) => setTimeout(matRand, ms));   // marginalerna kommer p\u00e5 plats en stund efter starten
  window.__matRand = matRand;
  // webbl\u00e4sarens egen h\u00f6gerklicksmeny (Reload, Back ...) h\u00f6r inte hemma i ett ljudprogram
  document.addEventListener("contextmenu", (e) => { if (!e.target.closest("input, textarea")) e.preventDefault(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && S.loop) { slappLoop(); return; }
    if (e.key === "Escape" && document.documentElement.dataset.vagfull) { sattVagFull(false); return; }
    if (e.ctrlKey && e.altKey && e.shiftKey && e.code === "KeyR") { location.reload(); return; }   // f\u00f6r testerna: sidan laddas om, appen ska klara det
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
    try { const s = m.store ? JSON.parse(m.store) : null; if (s && typeof s === "object") { S.spar = Object.assign(S.spar, s); vagKnappar(); if (!S.spar.kedjor || typeof S.spar.kedjor !== "object") S.spar.kedjor = {}; if (!S.spar.presets || typeof S.spar.presets !== "object") S.spar.presets = {}; } } catch (e) { /* trasig sparfil: b\u00f6rja om */ }
    S.match = S.spar.match !== false; S.bits = S.spar.bits === 16 ? 16 : 24;
    if (typeof S.spar.vagh === "number") sattVagh(S.spar.vagh);
    if (typeof S.spar.latw === "number") sattLatw(S.spar.latw);
    // Kedjor som sparades f\u00f6re 0.7.2 g\u00e5r inte att skilja fr\u00e5n egna (de flesta kom fr\u00e5n den gamla AUTO eller BATCH):
    // de r\u00e4knas en g\u00e5ng som or\u00f6rda, s\u00e5 att l\u00e5tarna f\u00e5r den nya AUTO n\u00e4r de l\u00e4ggs till igen.
    if (!S.spar.v72) { S.spar.v72 = 1; if (!S.spar.autoK) S.spar.autoK = {}; Object.keys(S.spar.kedjor).forEach((n) => { S.spar.autoK[n] = kedjeTxt(S.spar.kedjor[n]); }); }
    sattTema(S.spar.tema === "mork" || S.spar.tema === "ljus" ? S.spar.tema : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "mork" : "ljus");
    if (!S.web) $("#tips").textContent = "DROP WAV OR AIFF FILES ON THE WINDOW";
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => prickar($("#ver"), "MASTER " + S.version));
    ritaAllt();
  };
  Bridge.on.tracks = (m) => {
    let forsta = null; const nya = [];
    m.list.forEach((f) => {
      if (S.tracks.some((t) => t.id === f.id)) return;
      const t = { id: f.id, name: f.name, nyckel: f.name + "|" + (f.size || ""), ok: false, laddar: false, err: null, mods: [] };
      S.tracks.push(t); if (!forsta) forsta = t;
      if (S.sessSkydd && S.sessSkydd[t.nyckel]) { delete S.sessSkydd[t.nyckel]; if (S.sessCur === t.nyckel) { forsta = t; S.sessCur = "-"; } return; }
      if (orord(t.nyckel)) nya.push(t);   // bara kedjor man sj\u00e4lv har \u00e4ndrat l\u00e4mnas i fred
    });
    if (nya.length && autoIn()) forbered(nya, autoIn());
    if (forsta && (!S.cur || !S.cur.ok || S.sessCur === "-")) { if (S.sessCur === "-") S.sessCur = null; valj(forsta); } else ritaAllt();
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
    skickaKlipp(); Bridge.send({ t: "loop", a: 0, b: 0 }); Bridge.send({ t: "ab", orig: S.orig, ref: S.refHor }); Bridge.send({ t: "match", on: S.match }); Bridge.send({ t: "reset" });
    ritaAllt();
  };
  Bridge.on.m = (m) => { S.m = m; histIn(); };
  Bridge.on.full = (m) => { if (!S.cur || m.id !== S.cur.id) return; S.full = m.state === "done" ? m : Object.assign({}, S.full || {}, { state: "run", p: m.p }); };
  Bridge.on.session = (m) => {
    if (m.state === "run") { S.sessP = { txt: m.vad === "open" ? "OPENING SESSION" : "SAVING SESSION", p: m.p || 0 }; jobbVisa(); return; }
    if (m.state === "open") { S.sessP = null; sessionIn(m.data || {}, m.namn); return; }
    S.sessP = null; jobbVisa();
    if (m.state === "saved") { S.sessNamn = m.namn || S.sessNamn; toast("Session saved  \u00b7  " + (m.namn || "") + (m.audio ? "  \u00b7  with the audio inside" : "  \u00b7  the audio stays where it is"), 8000); }
    else if (m.state === "opened") {
      const s = m.saknas || [];
      toast("Session opened  \u00b7  " + (m.namn || "") + "  \u00b7  " + m.antal + " track" + (m.antal === 1 ? "" : "s") + (s.length ? "  \u00b7  " + s.length + " not found (" + s.slice(0, 3).join(", ") + (s.length > 3 ? ", \u2026" : "") + "). Add " + (s.length === 1 ? "it" : "them") + " again and the chain comes back." : ""), s.length ? 16000 : 8000);
      ritaAllt();
    } else if (m.state === "fel") toast("Session: " + (m.fel || "something went wrong"), 12000);
  };
  Bridge.on.exp = (m) => {
    if (m.state === "run") { S.expP = m.p; $("#exp").textContent = "EXPORTING " + Math.round(m.p * 100) + " %"; $("#exp2").textContent = Math.round(m.p * 100) + " %"; jobbVisa(); return; }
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
      toast("AUTO  \u00b7  " + lu(m.lufsIn) + " \u2192 " + lu(m.lufs, "LUFS") + "  \u00b7  " + lu(m.tp, "dBTP") + ((m.mods || []).some((x) => x.typ === 8) ? "  \u00b7  HARSHNESS TAMED" : "") + flaggTxt(m.flagga) + "  \u00b7  UNDO takes the old chain back", 10000);
    } else { if (m.state === "fel") toast("AUTO failed: " + (m.fel || "")); ritaAllt(); }
  };
  Bridge.on.batch = (m) => {
    if (m.state === "klar") {
      S.batchPagar = false;
      if (S.albumKor) {   // ALBUM: m\u00e4tningen \u00e4r klar
        S.albumKor = false; S.torr = false;
        S.tracks.forEach((t) => { if (t.batch && t.batch.state !== "fel") t.batch = null; });
        ritaAllt();
        if (S.albumNot) { toast(S.albumNot, 10000); S.albumNot = ""; }
        pumpa(); return;
      }
      if (m.torr || S.torr) { S.torr = false; ritaAllt(); if (m.antal && !KO.length) toast("AUTO  \u00b7  " + m.antal + " track" + (m.antal === 1 ? " is" : "s are") + " analyzed and set. Listen and tweak, then EXPORT or BATCH EXPORT. UNDO takes the old chain back.", 9000); pumpa(); return; }
      if (m.avbrutet) { S.tracks.forEach((t) => { if (t.batch && t.batch.state === "vantar") t.batch = null; }); ritaAllt(); return; }   // man stängde mapprutan
      ritaAllt();
      const fel = S.tracks.filter((t) => t.batch && t.batch.state === "fel").length;
      pumpa();
      toast(m.fel ? "Batch: " + m.fel : m.antal ? "Batch done  \u00b7  " + m.antal + " track" + (m.antal === 1 ? "" : "s") + " in " + m.namn + (fel ? "  \u00b7  " + fel + " failed" : "") : "Batch: nothing was exported.", 12000);
      return;
    }
    const t = S.tracks.find((x) => x.id === m.id); if (!t) return;
    t.batch = m.state === "run" ? { state: "run", p: m.p } : m;
    jobbVisa();
    if (S.albumKor) {
      if (m.state === "done") t.alb = { lufsIn: m.lufsIn, lufs: m.lufs, tp: m.tp, lra: m.lra, ton: tonAv(m.snitt), txt: t.albTxt };
      if (m.state === "run") { ritaLista(); ritaAlbum(); return; }
      ritaAllt(); return;
    }
    if (m.state === "done" && m.mods) {   // AUTO i batch: låten får den kedjan, så att den finns där när man öppnar låten
      S.spar.kedjor[t.nyckel] = modsFran(m.mods).map((x) => ({ typ: x.typ, on: x.on, pos: x.pos, p: x.p.slice() }));
      if (!S.spar.autoK) S.spar.autoK = {};
      S.spar.autoK[t.nyckel] = kedjeTxt(S.spar.kedjor[t.nyckel]);
      if (t === S.cur && t.ok) { S.angra = { id: t.id, mods: kopia(t.mods) }; t.mods = modsFran(m.mods); kedjaTillMotor(); }
      spara();
    }
    if (m.state === "run") { ritaLista(); return; }
    ritaAllt();
  };
  Bridge.on.kurva = (m) => { if (panel && m.id === kurvaNr) panel.kurva = m.v; };
  // ljudutg\u00e5ngen (bara i appen; p\u00e5 webben styr webbl\u00e4saren och systemet)
  Bridge.on.dev = (m) => {
    const forr = S.dev; S.dev = m;
    const b = $("#utg"); b.hidden = !!(m.ios && m.nu);   // iPad har en enda utg\u00e5ng: knappen visas bara om ljudet saknas
    if (m.ios) { document.documentElement.dataset.ios = "1"; $("#tips").textContent = "TAP + TO ADD WAV OR AIFF FILES"; }
    b.textContent = m.nu ? "OUT  \u00b7  " + m.nu.toUpperCase() : "NO AUDIO OUTPUT";
    b.classList.toggle("varn", !m.nu);
    b.title = m.nu ? "Audio output" + (m.fs ? "  \u00b7  " + (m.fs / 1000).toFixed(1) + " kHz" : "") : "No audio output is open. Turn on your audio interface, or click to choose another.";
    // s\u00e4g till n\u00e4r utg\u00e5ngen byts eller f\u00f6rsvinner av sig sj\u00e4lv (ljudkortet st\u00e4ngdes av, datorn sov ...)
    if (forr && forr.nu !== m.nu) toast(m.nu ? "Audio output: " + m.nu + (m.onskad && m.onskad !== m.nu ? "  \u00b7  " + m.onskad + " is not connected, it is used again when it comes back." : "") : "The audio output disappeared. Playback continues when it is back.", 7000);
  };
  $("#utg").onclick = () => {
    if (!S.dev) return;
    const rader = [{ rubrik: "AUDIO OUTPUT" }].concat(S.dev.lista.map((n) => ({ t: n.toUpperCase(), s: n === S.dev.nu ? "IN USE" : n === S.dev.onskad ? "YOUR CHOICE" : "", f: () => Bridge.send({ t: "dev", namn: n }) })));
    if (S.dev.onskad && !S.dev.lista.includes(S.dev.onskad)) rader.push({ t: S.dev.onskad.toUpperCase(), s: "YOUR CHOICE  \u00b7  NOT CONNECTED", f: () => {} });
    if (!S.dev.lista.length) rader.push({ t: "NO OUTPUTS FOUND", s: "TURN ON YOUR AUDIO INTERFACE", f: () => {} });
    oppnaMeny($("#utg"), rader);
  };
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
