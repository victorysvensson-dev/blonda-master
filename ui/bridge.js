// BLONDA MASTER – bryggan mellan gränssnittet och ljudet.
//  * I Mac-appen (JUCE): meddelanden till och från C++ via window.__JUCE__.backend.
//  * På webben: ljudkärnan som WebAssembly – i en AudioWorklet (uppspelning, mätare) och i en
//    arbetare (filer, analys, export).
// Gränssnittet (app.js) pratar bara med Bridge.send(...) och Bridge.on.*, likadant i båda.
"use strict";

const Bridge = (() => {
  const on = { init: null, tracks: null, loaded: null, m: null, full: null, exp: null, kurva: null, fel: null, auto: null, batch: null, ref: null };
  const juce = !!(window.__JUCE__ && window.__JUCE__.backend);

  // ------------------------------------------------------------------ Mac-appen
  if (juce) {
    const be = window.__JUCE__.backend;
    // appen skickar allt som JSON-text i ren ASCII, och hit skickas text med å, ä, ö också kodad (se ascii nedan)
    const ascii = (t) => t.replace(/[\u0080-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    be.addEventListener("master", (m) => {
      if (typeof m === "string") { try { m = JSON.parse(m); } catch (e) { return; } }
      if (!m || !m.t) return;
      if (m.t === "m") { on.m && on.m(m); return; }
      const f = on[m.t];
      if (f) f(m);
    });
    return { mode: "juce", on, send(m) { if (m.t === "store") m = { t: "store", json: ascii(m.json) }; be.emitEvent("master", m); }, start() {
      // m\u00e5tten f\u00f6ljer med, s\u00e5 att bygget kan kontrollera att sidan verkligen syns (iPad-simulatorn)
      let lay = "";
      try { const a = document.querySelector("#app").getBoundingClientRect(), h = document.querySelector("header").getBoundingClientRect(); lay = "win " + innerWidth + "x" + innerHeight + " app " + Math.round(a.left) + "," + Math.round(a.top) + " " + Math.round(a.width) + "x" + Math.round(a.height) + " header " + Math.round(h.width) + "x" + Math.round(h.height) + " flikar " + (getComputedStyle(document.querySelector("#flikar")).display !== "none" ? 1 : 0) + " dpr " + devicePixelRatio + " vis " + document.visibilityState; } catch (e) { lay = "fel " + e; }
      be.emitEvent("master", { t: "hello", lay });
      // en stund senare: var sidan faktiskt hamnade n\u00e4r s\u00e4kerhetsmarginalerna (notch, hemstreck) har kommit p\u00e5 plats
      setTimeout(() => { try { const a = document.querySelector("#app").getBoundingClientRect(), f = document.querySelector("#flikar").getBoundingClientRect(); be.emitEvent("master", { t: "lay", lay: "win " + innerWidth + "x" + innerHeight + " app " + Math.round(a.left) + "," + Math.round(a.top) + " " + Math.round(a.width) + "x" + Math.round(a.height) + " flikrad " + Math.round(f.left) + "," + Math.round(f.top) + " " + Math.round(f.width) + "x" + Math.round(f.height) + " rand " + (document.documentElement.dataset.rand || "-") + " marg " + (() => { const d = document.createElement("div"); d.style.cssText = "position:fixed;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)"; document.body.append(d); const c = getComputedStyle(d), r = [c.paddingTop, c.paddingRight, c.paddingBottom, c.paddingLeft].join(" "); d.remove(); return r; })() + " vv " + (window.visualViewport ? Math.round(visualViewport.width) + "x" + Math.round(visualViewport.height) + " @" + visualViewport.scale : "-") + " skarm " + screen.width + "x" + screen.height }); } catch (e) {} }, 6000);
    }, addFiles() {} };
  }

  // ------------------------------------------------------------------ webben
  const SPAR = "blonda-master-v1";
  let wasm = null, calc = null, arb = null;
  let ctx = null, node = null, ctxFs = 0;
  const filer = new Map();     // id -> { fil, namn }
  let nr = 0;
  let nu = null;               // den inlästa låten: { id, fs, n, orig }
  let vantar = null;           // låt som håller på att läsas in
  let kedja = null;            // senaste kedjan från gränssnittet
  let analysT = 0, autoPagar = false;
  let refId = null, refLufs = null, masterLufs = null;   // referenslåten
  const fel = (text, id) => on.fel && on.fel({ t: "fel", fel: text, id });

  async function start() {
    let store = null;
    try { store = localStorage.getItem(SPAR); } catch (e) { /* privat l\u00e4ge */ }
    try {
      wasm = await (await fetch("master.wasm")).arrayBuffer();
      const noop = () => 0;
      const { instance } = await WebAssembly.instantiate(wasm, { wasi_snapshot_preview1: { fd_close: noop, fd_seek: noop, fd_write: noop } });
      calc = instance.exports; calc._initialize(); calc.mm_init(48000);
    } catch (e) { fel("The audio engine could not be loaded (master.wasm)."); return; }
    arb = new Worker("arbetare.js");
    arb.onmessage = (ev) => fran(ev.data);
    arb.onerror = () => fel("The background worker stopped.");
    arb.postMessage({ t: "start", wasm });
    const p = calc.mm_defs(), u8 = new Uint8Array(calc.memory.buffer);
    let e = p; while (u8[e]) e++;
    const defs = JSON.parse(new TextDecoder().decode(u8.subarray(p, e)));
    on.init && on.init({ t: "init", version: window.BLONDA_MASTER_VERSION || "", defs, web: true, store });
  }

  async function ljudUt(fs) {
    if (ctx && ctxFs === fs) { if (ctx.state !== "running") await ctx.resume(); return; }
    if (ctx) { try { node.disconnect(); await ctx.close(); } catch (e) { /* redan st\u00e4ngd */ } ctx = null; node = null; }
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ sampleRate: fs, latencyHint: "playback" });
    ctxFs = fs;
    await ctx.audioWorklet.addModule("worklet.js");
    node = new AudioWorkletNode(ctx, "blonda-master", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { wasm } });
    node.connect(ctx.destination);
    node.port.onmessage = (ev) => {
      const m = ev.data;
      if (m.t === "m") on.m && on.m(m);
      else if (m.t === "fel") fel("Not enough memory to play this file.");
    };
    if (ctx.state !== "running") ctx.resume();
  }
  const post = (m, tr) => { if (node) node.port.postMessage(m, tr || []); };

  // ------------------------------------------------------------------ referenslåten
  function refStart() {
    const f = refId && filer.get(refId);
    if (!f || !nu) return;
    refLufs = null;
    on.ref && on.ref({ t: "ref", id: refId, state: "run" });
    arb.postMessage({ t: "refFil", id: refId, fil: f.fil });
  }
  async function refLjud(id, l, r, fs) {
    if (id !== refId || !nu) return;
    const till = nu.fs, lat = nu.id;
    if (fs !== till) {   // annan samplingsfrekvens än låten: samplas om (bara för lyssning och jämförelse)
      const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const oc = new OC(2, Math.max(1, Math.round((l.length * till) / fs)), till);
      const buf = oc.createBuffer(2, l.length, fs);
      buf.getChannelData(0).set(l); buf.getChannelData(1).set(r);
      const src = oc.createBufferSource(); src.buffer = buf; src.connect(oc.destination); src.start();
      const ut = await oc.startRendering();
      l = new Float32Array(ut.getChannelData(0)); r = new Float32Array(ut.getChannelData(1));
    }
    if (id !== refId || !nu || nu.id !== lat) return;   // något byttes under tiden
    arb.postMessage({ t: "refAnalys", id, l, r });        // en kopia till analysen
    post({ t: "ref", l, r }, [l.buffer, r.buffer]);       // och ljudet till uppspelningen
  }
  // referensens nivå vid MATCH: samma som det man annars hör (den tystare av master och original)
  function refNiva() {
    if (refLufs == null || !nu) return;
    const hord = Math.min(masterLufs == null ? nu.orig.lufs : masterLufs, nu.orig.lufs);
    post({ t: "refniva", db: hord > -70 && refLufs > -70 ? Math.min(0, hord - refLufs) : 0 });
  }

  async function avkoda(buf) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const tmp = new AC();
    try {
      const b = await tmp.decodeAudioData(buf);
      return { l: new Float32Array(b.getChannelData(0)), r: new Float32Array(b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)), fs: b.sampleRate, bits: 0, ch: b.numberOfChannels };
    } finally { tmp.close(); }
  }

  // ------------------------------------------------------------------ batch: flera låtar i rad, i en egen arbetare
  // (egen arbetare, så att den låt som är öppen kan spelas och analyseras som vanligt under tiden)
  let arbB = null, batchPagar = false, fade = { fadeIn: 0, fadeUt: 0 };
  function batchEn(it, bits) {
    return new Promise((klar) => {
      const f = filer.get(it.id);
      if (!f) { klar({ ok: false, fel: "The file is no longer available." }); return; }
      if (!arbB) { arbB = new Worker("arbetare.js"); arbB.postMessage({ t: "start", wasm }); }
      arbB.onerror = () => { arbB = null; klar({ ok: false, fel: "The background worker stopped." }); };
      arbB.onmessage = async (ev) => {
        const m = ev.data;
        if (m.t === "batch1" && m.state === "run") on.batch && on.batch({ t: "batch", id: it.id, state: "run", p: m.p });
        else if (m.t === "batch1") klar({ ok: true, m });
        else if (m.t === "avkoda") {
          try { const ljud = await avkoda(m.buf); arbB.postMessage({ t: "batch1", id: it.id, ljud, kedjaMods: m.batch.kedjaMods, auto: m.batch.auto, bits: m.batch.bits, fadeIn: m.batch.fadeIn, fadeUt: m.batch.fadeUt, utFs: m.batch.utFs, trimA: m.batch.trimA, trimB: m.batch.trimB }, [ljud.l.buffer, ljud.r.buffer]); }
          catch (e) { klar({ ok: false, fel: "This file type cannot be read. Use WAV or AIFF." }); }
        } else if (m.t === "fel") klar({ ok: false, fel: m.fel });
      };
      arbB.postMessage({ t: "batch1", id: it.id, fil: f.fil, kedjaMods: it.mods, auto: it.auto, bits, fadeIn: fade.fadeIn, fadeUt: fade.fadeUt, utFs: fade.fs, trimA: fade.torr ? 0 : it.trimA, trimB: fade.torr ? 0 : it.trimB });
    });
  }
  async function batch(items, bits, torr) {   // torr = bara analys: AUTO ställer kedjorna, inget exporteras
    if (batchPagar) return;
    batchPagar = true;
    const ut = [], sedda = new Set();
    const rader = ["File,LUFS in,LUFS out,True peak (dBTP),LRA (LU),Bits,Sample rate (Hz)"];
    const tal = (v) => (v > -99 ? v.toFixed(1) : "");
    for (const it of items) {
      const r = await batchEn(it, bits);
      if (!r.ok) { on.batch && on.batch({ t: "batch", id: it.id, state: "fel", fel: r.fel }); continue; }
      if (torr) { ut.push(null); on.batch && on.batch({ t: "batch", id: it.id, state: "done", torr: true, lufsIn: r.m.lufsIn, lufs: r.m.lufs, tp: r.m.tp, lra: r.m.lra, snitt: r.m.auto ? null : Array.from(r.m.snitt || []), mods: r.m.auto ? r.m.mods : null }); continue; }
      const m = r.m, bas = filer.get(it.id).namn.replace(/\.[^.]+$/, "");
      let namn = bas + "_MASTER.wav";
      for (let k = 2; sedda.has(namn.toLowerCase()); k++) namn = bas + "_MASTER " + k + ".wav";
      sedda.add(namn.toLowerCase());
      ut.push({ namn, data: new Uint8Array(m.wav) });
      rader.push(['"' + namn.replace(/"/g, '""') + '"', tal(m.lufsIn), tal(m.lufs), tal(m.tp), m.lra.toFixed(1), m.bits, m.fs].join(","));
      on.batch && on.batch({ t: "batch", id: it.id, state: "done", namn, lufsIn: m.lufsIn, lufs: m.lufs, tp: m.tp, lra: m.lra, mods: m.auto ? m.mods : null });
    }
    let slut = { t: "batch", state: "klar", antal: ut.length, namn: null, torr: !!torr };
    if (ut.length && !torr) {
      ut.push({ namn: "BLONDA MASTER report.csv", data: new TextEncoder().encode(rader.join("\r\n") + "\r\n") });
      const l = await spara("BLONDA_MASTER_batch.zip", zip(ut));
      if (l.ok) slut.namn = l.namn; else slut.fel = l.fel;
    }
    batchPagar = false;
    on.batch && on.batch(slut);
  }

  async function fran(m) {
    if (m.t === "auto") { if (m.state !== "run") autoPagar = false; if (nu && m.id === nu.id) on.auto && on.auto(m); return; }
    if (m.t === "refLjud") { refLjud(m.id, m.l, m.r, m.fs).catch(() => { on.ref && on.ref({ t: "ref", id: m.id, state: "fel", fel: "The reference could not be prepared." }); }); return; }
    if (m.t === "ref") {
      if (m.id !== refId) return;
      if (m.state === "done") { refLufs = m.lufs; refNiva(); on.ref && on.ref(m); analysera(50); }
      else if (m.state === "avbrutet") refStart();   // ett annat jobb kom emellan: börja om
      return;
    }
    if (m.t === "avkoda" && m.ref) {
      try { const ljud = await avkoda(m.buf); await refLjud(m.id, ljud.l, ljud.r, ljud.fs); }
      catch (e) { on.ref && on.ref({ t: "ref", id: m.id, state: "fel", fel: "This file type cannot be read. Use WAV or AIFF." }); }
      return;
    }
    if (m.t === "avkoda") {   // inte WAV/AIFF: webbläsaren avkodar (MP3, FLAC, M4A …), då med ljudutgångens samplingsfrekvens
      try { const ljud = await avkoda(m.buf); arb.postMessage({ t: "fil", id: m.id, ljud }, [ljud.l.buffer, ljud.r.buffer]); }
      catch (e) { vantar = null; on.loaded && on.loaded({ t: "loaded", id: m.id, ok: false, err: "This file type cannot be read. Use WAV or AIFF." }); }
    } else if (m.t === "inlast") {
      if (!vantar || vantar !== m.id) return;   // en annan låt valdes under tiden
      try { await ljudUt(m.fs); }
      catch (e) { vantar = null; on.loaded && on.loaded({ t: "loaded", id: m.id, ok: false, err: "The audio output could not be opened at " + m.fs + " Hz." }); return; }
      if (vantar !== m.id) return;
      vantar = null;
      nu = { id: m.id, fs: m.fs, n: m.n, orig: m.orig };
      post({ t: "play", on: false });
      post({ t: "matchlu", lu: null });
      post({ t: "ljud", id: m.id, l: m.l, r: m.r }, [m.l.buffer, m.r.buffer]);
      masterLufs = null;
      if (refId) refStart();   // referensen läses om för den här låten (samplingsfrekvensen kan vara en annan)
      on.loaded && on.loaded({ t: "loaded", id: m.id, ok: true, fs: m.fs, n: m.n, bits: m.bits, flyt: m.flyt, ch: m.ch, orig: m.orig, peaks: m.peaks });
    } else if (m.t === "full") {
      if (!nu || m.id !== nu.id) return;
      if (m.state === "done") post({ t: "matchlu", lu: m.lufs > -70 && nu.orig.lufs > -70 ? m.lufs - nu.orig.lufs : null });
      if (m.state === "done") { masterLufs = m.lufs; refNiva(); }
      on.full && on.full(m);
    } else if (m.t === "exp") {
      if (m.state === "done") {
        const f = filer.get(m.id);
        const bas = (f ? f.namn : "master").replace(/\.[^.]+$/, "");
        const namn = bas + "_MASTER.wav";
        const lagrat = await spara(namn, m.wav);
        if (!lagrat.ok) { on.exp && on.exp({ t: "exp", id: m.id, state: "fel", fel: lagrat.fel }); analysera(50); return; }
        on.exp && on.exp({ t: "exp", id: m.id, state: "done", p: 1, namn: lagrat.namn, bits: m.bits, fs: m.fs, lufs: m.lufs, tp: m.tp, lra: m.lra });
        analysera(50);   // arbetarens analys avbröts av exporten: kör den igen
      } else on.exp && on.exp(m);
    } else if (m.t === "fel") {
      if (m.jobb === "refFil" || m.jobb === "refAnalys") { on.ref && on.ref({ t: "ref", id: m.id, state: "fel", fel: m.fel }); }
      else if (m.jobb === "auto") { autoPagar = false; on.auto && on.auto({ t: "auto", id: m.id, state: "fel", fel: m.fel }); }
      else if (m.jobb === "fil") { vantar = null; on.loaded && on.loaded({ t: "loaded", id: m.id, ok: false, err: m.fel }); }
      else fel(m.fel, m.id);
    }
  }

  // sparar den färdiga filen. På en vanlig webbsida: en nedladdning. Inne i Claude (där sidor inte får ladda ner
  // själva, och .wav inte är en tillåten filtyp): via Claudes egen spara-ruta, med WAV-filen orörd i en zip.
  async function spara(namn, wav) {
    let dl = null;
    try { dl = window.claude && window.claude.use ? await window.claude.use("downloads") : null; } catch (e) { dl = null; }
    const arZip = /\.zip$/.test(namn);
    if (dl) {
      try { const z = namn.replace(/\.wav$/, ".zip"); await dl.save({ filename: z, data: arZip ? wav : zip([{ namn, data: new Uint8Array(wav) }]) }); return { ok: true, namn: z }; }
      catch (e) { return { ok: false, fel: e && e.code === "declined" ? "The save was declined." : "The file could not be saved here (" + ((e && e.code) || "unknown") + ")." }; }
    }
    const url = URL.createObjectURL(arZip ? wav : new Blob([wav], { type: "audio/wav" }));
    const a = document.createElement("a"); a.href = url; a.download = namn; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { ok: true, namn };
  }
  // zip utan komprimering (filerna ligger orörda i den). Byggs av delar, så att stora filer inte kopieras i minnet.
  function zip(filer) {
    const tab = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tab[n] = c; }
    const delar = [], central = [];
    let o = 0;
    for (const f of filer) {
      const data = f.data, nb = new TextEncoder().encode(f.namn);
      let crc = 0xffffffff; for (let i = 0; i < data.length; i++) crc = tab[(crc ^ data[i]) & 255] ^ (crc >>> 8); crc = (crc ^ 0xffffffff) >>> 0;
      const h = new Uint8Array(30 + nb.length), d = new DataView(h.buffer);
      d.setUint32(0, 0x04034b50, true); d.setUint16(4, 20, true); d.setUint16(6, 0x0800, true); d.setUint32(14, crc, true);
      d.setUint32(18, data.length, true); d.setUint32(22, data.length, true); d.setUint16(26, nb.length, true); h.set(nb, 30);
      const c = new Uint8Array(46 + nb.length), e = new DataView(c.buffer);
      e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint32(16, crc, true);
      e.setUint32(20, data.length, true); e.setUint32(24, data.length, true); e.setUint16(28, nb.length, true); e.setUint32(42, o, true); c.set(nb, 46);
      delar.push(h, data); central.push(c);
      o += h.length + data.length;
    }
    let cl = 0; central.forEach((c) => (cl += c.length));
    const slut = new Uint8Array(22), d = new DataView(slut.buffer);
    d.setUint32(0, 0x06054b50, true); d.setUint16(8, filer.length, true); d.setUint16(10, filer.length, true); d.setUint32(12, cl, true); d.setUint32(16, o, true);
    return new Blob([...delar, ...central, slut]);
  }

  // ------------------------------------------------------------------ sessioner
  // En session är alltid en zip med session.json i, och med låtarna under audio/ när ljudet ska med.
  // Webbläsaren kan inte peka på filer på disken: utan ljud minns sessionen kedjorna, och låtarna läggs till igen.
  async function sessionSpara(medLjud, data) {
    const s = (st, mer) => on.session && on.session(Object.assign({ t: "session", state: st }, mer || {}));
    try {
      const delar = [], spar = data.tracks || [];
      for (let i = 0; i < spar.length; i++) {
        const t = spar[i], f = filer.get(t.id); delete t.id;
        if (medLjud && f) {
          s("run", { vad: "save", p: i / spar.length });
          t.fil = "audio/" + String(i + 1).padStart(2, "0") + " " + f.namn;
          delar.push({ namn: t.fil, data: new Uint8Array(await f.fil.arrayBuffer()) });
        }
      }
      data.audio = !!medLjud;
      delar.unshift({ namn: "session.json", data: new TextEncoder().encode(JSON.stringify(data, null, 1)) });
      const d = new Date(), tva = (n) => String(n).padStart(2, "0");
      const namn = "BLONDA MASTER session " + d.getFullYear() + "-" + tva(d.getMonth() + 1) + "-" + tva(d.getDate()) + " " + tva(d.getHours()) + tva(d.getMinutes()) + ".blondamaster.zip";
      const l = await spara(namn, zip(delar));
      if (l.ok) s("saved", { namn: l.namn, audio: !!medLjud }); else s("fel", { fel: l.fel });
    } catch (e) { s("fel", { fel: (e && e.message) || "The session could not be saved." }); }
  }
  // läser en zip utan att ta in hela filen i minnet: innehållsförteckningen i slutet, sedan varje fil som en bit av zip-filen
  async function zipLas(fil) {
    const svans = new Uint8Array(await fil.slice(Math.max(0, fil.size - 66000)).arrayBuffer()), sd = new DataView(svans.buffer);
    let e = -1; for (let i = svans.length - 22; i >= 0; i--) if (sd.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("This is not a BLONDA MASTER session.");
    const cl = sd.getUint32(e + 12, true), co = sd.getUint32(e + 16, true);
    const c = new Uint8Array(await fil.slice(co, co + cl).arrayBuffer()), cd = new DataView(c.buffer), ut = [];
    for (let o = 0; o + 46 <= c.length && cd.getUint32(o, true) === 0x02014b50;) {
      const metod = cd.getUint16(o + 10, true), storlek = cd.getUint32(o + 20, true), nl = cd.getUint16(o + 28, true), xl = cd.getUint16(o + 30, true), kl = cd.getUint16(o + 32, true), lo = cd.getUint32(o + 42, true);
      const namn = new TextDecoder().decode(c.subarray(o + 46, o + 46 + nl));
      const lh = new DataView(await fil.slice(lo, lo + 30).arrayBuffer());
      ut.push({ namn, metod, bit: () => fil.slice(lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true), lo + 30 + lh.getUint16(26, true) + lh.getUint16(28, true) + storlek) });
      o += 46 + nl + xl + kl;
    }
    return ut;
  }
  async function sessionOppna(fil) {
    const s = (st, mer) => on.session && on.session(Object.assign({ t: "session", state: st }, mer || {}));
    try {
      const poster = await zipLas(fil), sj = poster.find((p) => p.namn === "session.json");
      if (!sj || sj.metod !== 0) throw new Error("This is not a BLONDA MASTER session.");
      const data = JSON.parse(await sj.bit().text());
      if (!data || data.app !== "BLONDA MASTER" || !Array.isArray(data.tracks)) throw new Error("This is not a BLONDA MASTER session.");
      // det gamla släpps: listan, det som spelas, referensen
      filer.clear(); nu = null; refId = null; refLufs = null;
      post({ t: "play", on: false }); post({ t: "ljud" }); post({ t: "ref" }); arb.postMessage({ t: "tom" });
      const namn = fil.name.replace(/\.zip$/i, "").replace(/\.blondamaster$/i, "");
      s("open", { data, namn });
      const in_ = [], saknas = [];
      for (const t of data.tracks) {
        const p = t.fil ? poster.find((x) => x.namn === t.fil && x.metod === 0) : null;
        if (p) in_.push(new File([p.bit()], t.name)); else saknas.push(t.name);
      }
      addFiles(in_);
      s("opened", { namn, antal: in_.length, saknas });
    } catch (e) { s("fel", { fel: (e && e.message) || "The session could not be opened." }); }
  }

  function analysera(ms) {
    clearTimeout(analysT);
    if (!nu || !kedja || autoPagar) return;   // medan AUTO räknar väntar analysen (den körs när AUTO:s kedja kommer)
    analysT = setTimeout(() => { if (nu && kedja) arb.postMessage({ t: "analys", id: nu.id, kedja }); }, ms == null ? 300 : ms);
  }

  function addFiles(lista) {
    const ut = [];
    for (const fil of lista) { const id = "f" + ++nr; filer.set(id, { fil, namn: fil.name }); ut.push({ id, name: fil.name, size: fil.size }); }
    if (ut.length) on.tracks && on.tracks({ t: "tracks", list: ut });
  }

  function send(m) {
    switch (m.t) {
      case "hello": break;
      case "add": {
        const inp = document.createElement("input");
        inp.type = "file"; inp.multiple = true; inp.accept = ".wav,.wave,.aif,.aiff,.aifc,.flac,.mp3,.m4a,audio/*";
        inp.onchange = () => addFiles(inp.files);
        inp.click();
        break;
      }
      case "load": {
        const f = filer.get(m.id);
        if (!f) { on.loaded && on.loaded({ t: "loaded", id: m.id, ok: false, err: "The file is no longer available." }); break; }
        clearTimeout(analysT);
        post({ t: "play", on: false });
        vantar = m.id; nu = null; kedja = null; autoPagar = false;
        arb.postMessage({ t: "fil", id: m.id, fil: f.fil });
        break;
      }
      case "remove": filer.delete(m.id); if (nu && nu.id === m.id) { nu = null; post({ t: "play", on: false }); post({ t: "ljud" }); arb.postMessage({ t: "tom" }); } break;
      case "chain": kedja = { slots: m.slots.map((s) => ({ typ: s.typ, on: s.on, p: s.p.slice() })), order: m.order.slice() }; post({ t: "kedja", slots: kedja.slots, order: kedja.order }); analysera(); break;
      case "p": if (kedja) kedja.slots[m.s].p[m.i] = m.v; post(m); analysera(); break;
      case "on": if (kedja) kedja.slots[m.s].on = m.on; post(m); analysera(); break;
      case "play": if (ctx && ctx.state !== "running") ctx.resume(); post(m); break;
      case "seek": case "loop": case "cut": case "ab": case "match": case "reset": case "visa": post(m); break;
      case "ref": refId = m.id && filer.get(m.id) ? m.id : null; refLufs = null; if (!refId) { post({ t: "ref" }); on.ref && on.ref({ t: "ref", id: null, state: "none" }); } else refStart(); break;
      case "auto": if (nu) { clearTimeout(analysT); autoPagar = true; arb.postMessage({ t: "auto", id: nu.id, lufs: m.lufs, tak: m.tak }); } break;
      case "batch": fade = m.torr ? { fadeIn: 0, fadeUt: 0, fs: 0, torr: true } : { fadeIn: +m.fadeIn || 0, fadeUt: +m.fadeUt || 0, fs: +m.fs || 0 }; batch(m.items, m.bits, !!m.torr); break;
      case "export": if (nu && kedja) { clearTimeout(analysT); arb.postMessage({ t: "export", id: nu.id, kedja, bits: m.bits, fadeIn: m.fadeIn, fadeUt: m.fadeUt, utFs: m.fs, trimA: m.trimA, trimB: m.trimB }); } break;
      case "session_save": sessionSpara(!!m.audio, JSON.parse(JSON.stringify(m.data))); break;
      case "session_open": {
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = ".blondamaster,.zip,application/zip";
        inp.onchange = () => { if (inp.files && inp.files[0]) sessionOppna(inp.files[0]); };
        inp.click();
        break;
      }
      case "kurva": {
        if (!calc) break;
        new Float64Array(calc.memory.buffer, calc.mm_par(), 16).set(m.p);
        const v = new Float32Array(calc.memory.buffer, calc.mm_kurva(m.fs || 48000, m.n || 200), m.n || 200).slice();
        on.kurva && on.kurva({ t: "kurva", id: m.id, v });
        break;
      }
      case "store": try { localStorage.setItem(SPAR, m.json); } catch (e) { /* privat l\u00e4ge */ } break;
    }
  }

  return { mode: "web", on, send, start, addFiles };
})();
