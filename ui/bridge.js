// BLONDA MASTER – bryggan mellan gränssnittet och ljudet.
//  * I Mac-appen (JUCE): meddelanden till och från C++ via window.__JUCE__.backend.
//  * På webben: ljudkärnan som WebAssembly – i en AudioWorklet (uppspelning, mätare) och i en
//    arbetare (filer, analys, export).
// Gränssnittet (app.js) pratar bara med Bridge.send(...) och Bridge.on.*, likadant i båda.
"use strict";

const Bridge = (() => {
  const on = { init: null, tracks: null, loaded: null, m: null, full: null, exp: null, kurva: null, fel: null };
  const juce = !!(window.__JUCE__ && window.__JUCE__.backend);

  // ------------------------------------------------------------------ Mac-appen
  if (juce) {
    const be = window.__JUCE__.backend;
    be.addEventListener("master", (m) => {
      if (!m || !m.t) return;
      if (m.t === "m") { on.m && on.m(m); return; }
      const f = on[m.t];
      if (f) f(m);
    });
    return { mode: "juce", on, send(m) { be.emitEvent("master", m); }, start() { be.emitEvent("master", { t: "hello" }); }, addFiles() {} };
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
  let analysT = 0;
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

  async function fran(m) {
    if (m.t === "avkoda") {   // inte WAV/AIFF: webbläsaren avkodar (MP3, FLAC, M4A …), då med ljudutgångens samplingsfrekvens
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        const tmp = new AC();
        const b = await tmp.decodeAudioData(m.buf);
        tmp.close();
        const l = new Float32Array(b.getChannelData(0)), r = new Float32Array(b.getChannelData(b.numberOfChannels > 1 ? 1 : 0));
        arb.postMessage({ t: "fil", id: m.id, ljud: { l, r, fs: b.sampleRate, bits: 0, ch: b.numberOfChannels } }, [l.buffer, r.buffer]);
      } catch (e) { vantar = null; on.loaded && on.loaded({ t: "loaded", id: m.id, ok: false, err: "This file type cannot be read. Use WAV or AIFF." }); }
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
      on.loaded && on.loaded({ t: "loaded", id: m.id, ok: true, fs: m.fs, n: m.n, bits: m.bits, flyt: m.flyt, ch: m.ch, orig: m.orig, peaks: m.peaks });
    } else if (m.t === "full") {
      if (!nu || m.id !== nu.id) return;
      if (m.state === "done") post({ t: "matchlu", lu: m.lufs > -70 && nu.orig.lufs > -70 ? m.lufs - nu.orig.lufs : null });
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
      if (m.jobb === "fil") { vantar = null; on.loaded && on.loaded({ t: "loaded", id: m.id, ok: false, err: m.fel }); }
      else fel(m.fel, m.id);
    }
  }

  // sparar den färdiga filen. På en vanlig webbsida: en nedladdning. Inne i Claude (där sidor inte får ladda ner
  // själva, och .wav inte är en tillåten filtyp): via Claudes egen spara-ruta, med WAV-filen orörd i en zip.
  async function spara(namn, wav) {
    let dl = null;
    try { dl = window.claude && window.claude.use ? await window.claude.use("downloads") : null; } catch (e) { dl = null; }
    if (dl) {
      try { const z = namn.replace(/\.wav$/, ".zip"); await dl.save({ filename: z, data: new Blob([zip(namn, new Uint8Array(wav))]) }); return { ok: true, namn: z }; }
      catch (e) { return { ok: false, fel: e && e.code === "declined" ? "The save was declined." : "The file could not be saved here (" + ((e && e.code) || "unknown") + ")." }; }
    }
    const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
    const a = document.createElement("a"); a.href = url; a.download = namn; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { ok: true, namn };
  }
  // zip med en enda fil, okomprimerad (WAV-filen ligger orörd i den)
  function zip(namn, data) {
    const tab = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tab[n] = c; }
    let crc = 0xffffffff; for (let i = 0; i < data.length; i++) crc = tab[(crc ^ data[i]) & 255] ^ (crc >>> 8); crc = (crc ^ 0xffffffff) >>> 0;
    const nb = new TextEncoder().encode(namn), ut = new Uint8Array(30 + nb.length + data.length + 46 + nb.length + 22), d = new DataView(ut.buffer);
    let o = 0;
    d.setUint32(o, 0x04034b50, true); d.setUint16(o + 4, 20, true); d.setUint16(o + 6, 0x0800, true); d.setUint32(o + 14, crc, true);
    d.setUint32(o + 18, data.length, true); d.setUint32(o + 22, data.length, true); d.setUint16(o + 26, nb.length, true);
    ut.set(nb, 30); ut.set(data, 30 + nb.length); o = 30 + nb.length + data.length;
    const cd = o;
    d.setUint32(o, 0x02014b50, true); d.setUint16(o + 4, 20, true); d.setUint16(o + 6, 20, true); d.setUint16(o + 8, 0x0800, true); d.setUint32(o + 16, crc, true);
    d.setUint32(o + 20, data.length, true); d.setUint32(o + 24, data.length, true); d.setUint16(o + 28, nb.length, true); ut.set(nb, o + 46); o += 46 + nb.length;
    d.setUint32(o, 0x06054b50, true); d.setUint16(o + 8, 1, true); d.setUint16(o + 10, 1, true); d.setUint32(o + 12, o - cd, true); d.setUint32(o + 16, cd, true);
    return ut;
  }

  function analysera(ms) {
    clearTimeout(analysT);
    if (!nu || !kedja) return;
    analysT = setTimeout(() => { if (nu && kedja) arb.postMessage({ t: "analys", id: nu.id, kedja }); }, ms == null ? 600 : ms);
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
        vantar = m.id; nu = null; kedja = null;
        arb.postMessage({ t: "fil", id: m.id, fil: f.fil });
        break;
      }
      case "remove": filer.delete(m.id); if (nu && nu.id === m.id) { nu = null; post({ t: "play", on: false }); post({ t: "ljud" }); arb.postMessage({ t: "tom" }); } break;
      case "chain": kedja = { slots: m.slots.map((s) => ({ typ: s.typ, on: s.on, p: s.p.slice() })), order: m.order.slice() }; post({ t: "kedja", slots: kedja.slots, order: kedja.order }); analysera(); break;
      case "p": if (kedja) kedja.slots[m.s].p[m.i] = m.v; post(m); analysera(); break;
      case "on": if (kedja) kedja.slots[m.s].on = m.on; post(m); analysera(); break;
      case "play": if (ctx && ctx.state !== "running") ctx.resume(); post(m); break;
      case "seek": case "loop": case "ab": case "match": case "reset": post(m); break;
      case "export": if (nu && kedja) { clearTimeout(analysT); arb.postMessage({ t: "export", id: nu.id, kedja, bits: m.bits }); } break;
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
