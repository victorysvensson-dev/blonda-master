// BLONDA MASTER – arbetaren (Web Worker): läser ljudfiler, analyserar och exporterar utanför realtid.
// Kör samma ljudkärna (master.wasm) som ljudtråden, så exporten blir exakt det som hörs.
"use strict";

let e = null;           // wasm-exporterna
let fs = 0;             // den inlästa låtens samplingsfrekvens
let pl = 0, pr = 0, N = 0;
let omgang = 0;         // ökas när ett nytt jobb startar: äldre jobb avbryts

const vila = () => new Promise((r) => setTimeout(r, 0));
const f32 = (p, n) => new Float32Array(e.memory.buffer, p, n);

async function start(wasm) {
  const noop = () => 0;
  const { instance } = await WebAssembly.instantiate(wasm, { wasi_snapshot_preview1: { fd_close: noop, fd_seek: noop, fd_write: noop } });
  e = instance.exports; e._initialize(); e.mm_init(48000);
}

// ---------------------------------------------------------------------------------------- WAV in
// Läser PCM 8/16/24/32 bitar och flyttal 32/64 bitar, även WAVE_FORMAT_EXTENSIBLE. Ger null om filen inte är WAV.
function lasWav(buf) {
  const d = new DataView(buf);
  const txt = (o) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
  if (buf.byteLength < 44 || txt(0) !== "RIFF" || txt(8) !== "WAVE") return null;
  let o = 12, fmt = null, data = null;
  while (o + 8 <= buf.byteLength) {
    const id = txt(o), len = d.getUint32(o + 4, true);
    if (id === "fmt ") {
      let tag = d.getUint16(o + 8, true);
      const ch = d.getUint16(o + 10, true), sr = d.getUint32(o + 12, true), bits = d.getUint16(o + 22, true);
      if (tag === 0xfffe && len >= 26) tag = d.getUint16(o + 32, true);   // extensible: riktiga formatet i GUID:ens början
      fmt = { tag, ch, sr, bits };
    } else if (id === "data") { data = { o: o + 8, len: Math.min(len, buf.byteLength - o - 8) }; break; }
    o += 8 + len + (len & 1);
  }
  if (!fmt || !data) throw new Error("The WAV file has no audio in it.");
  if (!(fmt.tag === 1 || fmt.tag === 3)) throw new Error("This WAV uses a compressed format. Use PCM or float WAV.");
  const bps = fmt.bits >> 3, ch = fmt.ch;
  if (ch < 1 || bps < 1) throw new Error("The WAV header is damaged.");
  const n = Math.floor(data.len / (bps * ch));
  const l = new Float32Array(n), r = new Float32Array(n);
  const u8 = new Uint8Array(buf, data.o, n * bps * ch);
  const c2 = ch > 1 ? 1 : 0;   // höger = kanal 2 om den finns, annars samma som vänster
  let las;
  if (fmt.tag === 3 && fmt.bits === 32) las = (p) => d.getFloat32(data.o + p, true);
  else if (fmt.tag === 3 && fmt.bits === 64) las = (p) => d.getFloat64(data.o + p, true);
  else if (fmt.bits === 16) las = (p) => ((u8[p] | (u8[p + 1] << 8)) << 16 >> 16) / 32768;
  else if (fmt.bits === 24) las = (p) => ((u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16)) << 8 >> 8) / 8388608;
  else if (fmt.bits === 32) las = (p) => (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) / 2147483648;
  else if (fmt.bits === 8) las = (p) => (u8[p] - 128) / 128;
  else throw new Error("Unsupported bit depth: " + fmt.bits);
  const steg = bps * ch;
  for (let i = 0, p = 0; i < n; i++, p += steg) { l[i] = las(p); r[i] = las(p + c2 * bps); }
  return { l, r, fs: fmt.sr, bits: fmt.bits, flyt: fmt.tag === 3, ch };
}

// AIFF och AIFF-C utan komprimering (stor eller liten byteordning). Ger null om filen inte är AIFF.
function lasAiff(buf) {
  const d = new DataView(buf);
  const txt = (o) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
  if (buf.byteLength < 54 || txt(0) !== "FORM" || (txt(8) !== "AIFF" && txt(8) !== "AIFC")) return null;
  let o = 12, comm = null, ssnd = null;
  while (o + 8 <= buf.byteLength) {
    const id = txt(o), len = d.getUint32(o + 4, false);
    if (id === "COMM") {
      const ch = d.getInt16(o + 8, false), n = d.getUint32(o + 10, false), bits = d.getInt16(o + 14, false);
      const exp = d.getUint16(o + 16, false) & 0x7fff, hi = d.getUint32(o + 18, false), lo = d.getUint32(o + 22, false);
      const sr = (hi * 4294967296 + lo) * Math.pow(2, exp - 16383 - 63);   // 80-bitars flyttal
      const typ = txt(8) === "AIFC" && len >= 22 ? txt(o + 26) : "NONE";
      comm = { ch, n, bits, sr: Math.round(sr), typ };
    } else if (id === "SSND") { ssnd = { o: o + 16 + d.getUint32(o + 8, false), len: len - 8 }; }
    o += 8 + len + (len & 1);
  }
  if (!comm || !ssnd) throw new Error("The AIFF file has no audio in it.");
  const liten = comm.typ === "sowt";
  if (!(comm.typ === "NONE" || liten || comm.typ === "twos")) throw new Error("This AIFF uses a compressed format. Use plain PCM.");
  const bps = (comm.bits + 7) >> 3, ch = comm.ch;
  if (ch < 1 || bps < 1 || bps > 4) throw new Error("Unsupported AIFF bit depth: " + comm.bits);
  const n = Math.min(comm.n, Math.floor((buf.byteLength - ssnd.o) / (bps * ch)));
  const l = new Float32Array(n), r = new Float32Array(n), u8 = new Uint8Array(buf, ssnd.o, n * bps * ch);
  const skala = 1 / Math.pow(2, 8 * bps - 1), skift = 32 - 8 * bps;
  const las = liten
    ? (p) => { let v = 0; for (let k = bps - 1; k >= 0; k--) v = (v << 8) | u8[p + k]; return ((v << skift) >> skift) * skala; }
    : (p) => { let v = 0; for (let k = 0; k < bps; k++) v = (v << 8) | u8[p + k]; return ((v << skift) >> skift) * skala; };
  const steg = bps * ch, c2 = ch > 1 ? bps : 0;
  for (let i = 0, p = 0; i < n; i++, p += steg) { l[i] = las(p); r[i] = las(p + c2); }
  return { l, r, fs: comm.sr, bits: comm.bits, flyt: false, ch };
}

// ---------------------------------------------------------------------------------------- WAV ut
function skrivWav(l, r, sr, bits) {
  const n = l.length, bps = bits >> 3, len = n * 2 * bps;
  const buf = new ArrayBuffer(44 + len), d = new DataView(buf), u8 = new Uint8Array(buf);
  const txt = (o, s) => { for (let i = 0; i < 4; i++) u8[o + i] = s.charCodeAt(i); };
  txt(0, "RIFF"); d.setUint32(4, 36 + len, true); txt(8, "WAVE"); txt(12, "fmt "); d.setUint32(16, 16, true);
  d.setUint16(20, 1, true); d.setUint16(22, 2, true); d.setUint32(24, sr, true); d.setUint32(28, sr * 2 * bps, true);
  d.setUint16(32, 2 * bps, true); d.setUint16(34, bits, true); txt(36, "data"); d.setUint32(40, len, true);
  let p = 44;
  if (bits === 16) {
    for (let i = 0; i < n; i++) {   // redan avrundat till 16-bitarssteg av kärnans dither
      let a = Math.round(l[i] * 32768), b = Math.round(r[i] * 32768);
      a = a > 32767 ? 32767 : a < -32768 ? -32768 : a; b = b > 32767 ? 32767 : b < -32768 ? -32768 : b;
      u8[p++] = a & 255; u8[p++] = (a >> 8) & 255; u8[p++] = b & 255; u8[p++] = (b >> 8) & 255;
    }
  } else {
    for (let i = 0; i < n; i++) {
      let a = Math.round(l[i] * 8388608), b = Math.round(r[i] * 8388608);
      a = a > 8388607 ? 8388607 : a < -8388608 ? -8388608 : a; b = b > 8388607 ? 8388607 : b < -8388608 ? -8388608 : b;
      u8[p++] = a & 255; u8[p++] = (a >> 8) & 255; u8[p++] = (a >> 16) & 255; u8[p++] = b & 255; u8[p++] = (b >> 8) & 255; u8[p++] = (b >> 16) & 255;
    }
  }
  return buf;
}

// ---------------------------------------------------------------------------------------- kedjan och jobben
function sattKedja(k) {
  for (let i = 0; i < 8; i++) {
    const s = k && k.slots[i] ? k.slots[i] : { typ: 0, on: true, p: [] };
    e.mm_plugg(i, s.typ | 0);
    for (let j = 0; j < s.p.length; j++) e.mm_param(i, j, s.p[j]);
    e.mm_pa(i, s.on ? 1 : 0);
  }
  e.mm_ordning(...(k ? k.order : [0, 1, 2, 3, 4, 5, 6, 7]));
}

// kör hela låten genom kedjan i bitar; ger null om ett nyare jobb tog över
async function kor(kedja, ul, ur, min, framsteg, kalla) {
  sattKedja(kedja);
  if (kalla) e.mm_off_start(kalla.l, kalla.r, kalla.n, 0, 0); else e.mm_off_start(pl, pr, N, ul, ur);
  const tp = e.mm_off_toppar();
  const tot = e.mm_off_totalt(), bit = Math.max(4096, Math.round(fs / 2));
  let klart = 0, senast = 0;
  while (klart < tot) {
    klart = e.mm_off_steg(bit);
    const nu = performance.now();
    if (nu - senast > 40) { senast = nu; framsteg(klart / tot); await vila(); if (min !== omgang) return null; }
  }
  const r = new Float64Array(e.memory.buffer, e.mm_off_resultat(), 4);
  return { lufs: r[0], tp: r[1], lra: r[2], klipp: r[3], peaks: new Float32Array(e.memory.buffer, tp, 12000).slice(), snitt: new Float32Array(e.memory.buffer, e.mm_off_snitt(), 96).slice() };
}

function fria() { if (pl) e.mm_free(pl); if (pr) e.mm_free(pr); pl = pr = 0; N = 0; }

// läser in ljudet i kärnans minne (ersätter det som låg där) och ställer samplingsfrekvensen
function laddaLjud(ljud) {
  if (!ljud.l.length) throw new Error("The file is empty.");
  fria();
  fs = ljud.fs; N = ljud.l.length;
  e.mm_init(fs);
  pl = e.mm_alloc(N); pr = e.mm_alloc(N);
  if (!pl || !pr) { fria(); throw new Error("Not enough memory for this file."); }
  f32(pl, N).set(ljud.l); f32(pr, N).set(ljud.r);
}

// AUTO: ger kedjan som en lista pluggar + mätvärden; null om ett nyare jobb tog över
async function auto(lufs, tak, min, framsteg) {
  e.mm_auto_start(pl, pr, N, lufs, tak);
  const bit = Math.max(4096, Math.round(fs / 2));
  let senast = 0;
  while (!e.mm_auto_klar()) {
    const p = e.mm_auto_steg(bit), nu = performance.now();
    if (nu - senast > 40) { senast = nu; framsteg(p); await vila(); if (min !== omgang) return null; }
  }
  const r = new Float64Array(e.memory.buffer, e.mm_auto_res(), 6 + 6 * 17);
  const mods = [];
  for (let s = 0; s < 6; s++) { const o = 6 + s * 17; if (r[o]) mods.push({ typ: r[o], on: true, p: Array.from(r.subarray(o + 1, o + 17)) }); }
  return { mods, lufsIn: r[0], tpIn: r[1], lufs: r[2], tp: r[3], lra: r[4], flagga: r[5] };
}
// en lista pluggar (i ordning) som kedja för kärnan; rattarna kortas till det pluggen har
function modsTillKedja(mods) {
  const slots = mods.slice(0, 8).map((m) => ({ typ: m.typ, on: m.on !== false, p: m.p.slice() }));
  while (slots.length < 8) slots.push({ typ: 0, on: true, p: [] });
  return { slots, order: [0, 1, 2, 3, 4, 5, 6, 7] };
}
// kör kedjan och ger en färdig WAV; null om ett nyare jobb tog över
let fadeIn = 0, fadeUt = 0;   // toning vid export, i sekunder (0 = ingen); sätts av meddelandet som startar exporten
let utFs = 0;                 // samplingsfrekvens vid export (0 = samma som låten)
// Export i en annan samplingsfrekvens: en omsamplad kopia av låten körs genom kedjan (före kedjan, så att limiterns
// tak gäller i den frekvens filen får). Efteråt ställs allt tillbaka, så att den öppna låten är orörd.
let trimA = 0, trimB = 0;     // sekunder som sk\u00e4rs bort i b\u00f6rjan och slutet av den exporterade filen (0 = inget)
// Utsnittet (trim) tas f\u00f6rst: l\u00e5tens pekare och l\u00e4ngd flyttas tillf\u00e4lligt, s\u00e5 att omsampling, kedja och toning g\u00e4ller det som blir kvar.
async function exportera(kedja, bits, min, framsteg) {
  const gl = { pl, pr, N };
  const a = Math.max(0, Math.round(trimA * fs)), b = N - Math.max(0, Math.round(trimB * fs));
  if ((a > 0 || b < N) && b - a >= 16) { pl += 4 * a; pr += 4 * a; N = b - a; }
  try { return await exporteraFs(kedja, bits, min, framsteg); }
  finally { pl = gl.pl; pr = gl.pr; N = gl.N; }
}
async function exporteraFs(kedja, bits, min, framsteg) {
  if (utFs >= 8000 && Math.abs(utFs - fs) > 0.5) {
    const gl = { pl, pr, N, fs }, n2 = e.mm_oms_langd(N, fs, utFs);
    const ql = e.mm_alloc(n2), qr = e.mm_alloc(n2);
    if (!ql || !qr) { if (ql) e.mm_free(ql); if (qr) e.mm_free(qr); throw new Error("Not enough memory to export this file."); }
    try {
      let senast = 0;
      for (let a = 0; a < n2; a += 8192) {
        const b = Math.min(n2, a + 8192);
        e.mm_omsampla(gl.pl, gl.N, gl.fs, utFs, ql, a, b); e.mm_omsampla(gl.pr, gl.N, gl.fs, utFs, qr, a, b);
        const nu = performance.now();
        if (nu - senast > 40) { senast = nu; framsteg(0.4 * b / n2); await vila(); if (min !== omgang) return null; }
      }
      pl = ql; pr = qr; N = n2; fs = utFs; e.mm_init(fs);
      return await exportera1(kedja, bits, min, (p) => framsteg(0.4 + 0.6 * p));
    } finally {
      pl = gl.pl; pr = gl.pr; N = gl.N; fs = gl.fs; e.mm_init(fs);
      e.mm_free(ql); e.mm_free(qr);
    }
  }
  return exportera1(kedja, bits, min, framsteg);
}
async function exportera1(kedja, bits, min, framsteg) {
  const ul = e.mm_alloc(N), ur = e.mm_alloc(N);
  if (!ul || !ur) { if (ul) e.mm_free(ul); if (ur) e.mm_free(ur); throw new Error("Not enough memory to export this file."); }
  try {
    const res = await kor(kedja, ul, ur, min, framsteg);
    if (!res) return null;
    if (fadeIn > 0 || fadeUt > 0) e.mm_tona(ul, ur, N, fs, fadeIn, fadeUt);
    if (bits === 16) { e.mm_ditra16(ul, N); e.mm_ditra16(ur, N); }
    const wav = skrivWav(f32(ul, N), f32(ur, N), fs, bits === 16 ? 16 : 24);
    return { wav, res, fs };
  } finally { e.mm_free(ul); e.mm_free(ur); }
}

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.t === "start") { await start(m.wasm); postMessage({ t: "redo" }); return; }
    if (m.t === "fil") {
      // läs filen; WAV tolkas här (exakt, utan omsampling), annat skickas tillbaka för avkodning i webbläsaren
      const min = ++omgang;
      const buf = m.buf || (await m.fil.arrayBuffer());
      let ljud = m.ljud || lasWav(buf) || lasAiff(buf);
      if (!ljud) { postMessage({ t: "avkoda", id: m.id, buf }, [buf]); return; }
      laddaLjud(ljud);
      const orig = await kor(null, 0, 0, min, () => {});
      if (!orig) return;
      postMessage({ t: "inlast", id: m.id, fs, n: N, bits: ljud.bits, flyt: !!ljud.flyt, ch: ljud.ch, orig: { lufs: orig.lufs, tp: orig.tp, lra: orig.lra }, peaks: orig.peaks, l: ljud.l, r: ljud.r }, [ljud.l.buffer, ljud.r.buffer]);
      return;
    }
    if (m.t === "analys") {
      if (!N) return;
      const min = ++omgang;
      const res = await kor(m.kedja, 0, 0, min, (p) => postMessage({ t: "full", id: m.id, state: "run", p }));
      if (res) postMessage({ t: "full", id: m.id, state: "done", p: 1, ...res });
      return;
    }
    if (m.t === "export" || m.t === "batch1") { fadeIn = +m.fadeIn || 0; fadeUt = +m.fadeUt || 0; utFs = +m.utFs || 0; trimA = +m.trimA || 0; trimB = +m.trimB || 0; }
    if (m.t === "export") {
      if (!N) return;
      const min = ++omgang;
      const ut = await exportera(m.kedja, m.bits, min, (p) => postMessage({ t: "exp", id: m.id, state: "run", p }));
      if (ut) postMessage({ t: "exp", id: m.id, state: "done", p: 1, wav: ut.wav, bits: m.bits === 16 ? 16 : 24, fs: ut.fs, lufs: ut.res.lufs, tp: ut.res.tp, lra: ut.res.lra }, [ut.wav]);
      return;
    }
    if (m.t === "auto") {
      if (!N) return;
      const min = ++omgang;
      const r = await auto(m.lufs, m.tak, min, (p) => postMessage({ t: "auto", id: m.id, state: "run", p }));
      if (r) postMessage({ t: "auto", id: m.id, state: "done", p: 1, ...r });
      return;
    }
    if (m.t === "batch1") {
      // en låt i en batch: läs in, ställ kedjan (given, eller AUTO mot ett mål) och exportera
      const min = ++omgang;
      const buf = m.buf || (m.ljud ? null : await m.fil.arrayBuffer());
      const ljud = m.ljud || lasWav(buf) || lasAiff(buf);
      if (!ljud) { postMessage({ t: "avkoda", id: m.id, buf, batch: { kedjaMods: m.kedjaMods, auto: m.auto, bits: m.bits, fadeIn: m.fadeIn, fadeUt: m.fadeUt, utFs: m.utFs, trimA: m.trimA, trimB: m.trimB } }, [buf]); return; }
      laddaLjud(ljud);
      const steg = (a, b) => (p) => postMessage({ t: "batch1", id: m.id, state: "run", p: a + (b - a) * p });
      let mods = m.kedjaMods, lufsIn = null;
      if (m.auto) {
        const r = await auto(m.auto.lufs, m.auto.tak, min, steg(0, 0.75));
        if (!r) return;
        mods = r.mods; lufsIn = r.lufsIn;
      } else {
        const o = await kor(null, 0, 0, min, steg(0, 0.3));
        if (!o) return;
        lufsIn = o.lufs;
      }
      const ut = await exportera(modsTillKedja(mods), m.bits, min, steg(m.auto ? 0.75 : 0.3, 1));
      if (ut) postMessage({ t: "batch1", id: m.id, state: "done", p: 1, wav: ut.wav, bits: m.bits === 16 ? 16 : 24, fs: ut.fs, lufsIn, mods, auto: !!m.auto, lufs: ut.res.lufs, tp: ut.res.tp, lra: ut.res.lra, snitt: ut.res.snitt }, [ut.wav]);
      fria();
      return;
    }
    if (m.t === "refFil") {   // läs referenslåten och skicka tillbaka ljudet (omsampling görs i webbläsaren om det behövs)
      const buf = await m.fil.arrayBuffer();
      const ljud = lasWav(buf) || lasAiff(buf);
      if (!ljud) { postMessage({ t: "avkoda", id: m.id, buf, ref: true }, [buf]); return; }
      postMessage({ t: "refLjud", id: m.id, l: ljud.l, r: ljud.r, fs: ljud.fs }, [ljud.l.buffer, ljud.r.buffer]);
      return;
    }
    if (m.t === "refAnalys") {   // referensens ljudstyrka och genomsnittliga spektrum (i låtens samplingsfrekvens)
      if (!fs) return;
      const min = ++omgang, n = m.l.length;
      const a = e.mm_alloc(n), b = e.mm_alloc(n);
      if (!a || !b) { if (a) e.mm_free(a); if (b) e.mm_free(b); throw new Error("Not enough memory for the reference."); }
      f32(a, n).set(m.l); f32(b, n).set(m.r);
      const r = await kor(null, 0, 0, min, () => {}, { l: a, r: b, n });
      e.mm_free(a); e.mm_free(b);
      postMessage(r ? { t: "ref", id: m.id, state: "done", lufs: r.lufs, tp: r.tp, snitt: r.snitt } : { t: "ref", id: m.id, state: "avbrutet" });
      return;
    }
    if (m.t === "tom") { ++omgang; fria(); return; }
  } catch (err) {
    postMessage({ t: "fel", id: m.id, jobb: m.t, fel: String((err && err.message) || err) });
  }
};
