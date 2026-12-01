// BLONDA MASTER – AudioWorklet för webben. Kör ljudkärnan (master.wasm) i ljudtråden:
// spelar låten genom kedjan och skickar mätvärden till gränssnittet.
"use strict";

class MasterProcessor extends AudioWorkletProcessor {
  constructor(opt) {
    super();
    const noop = () => 0;
    const mod = new WebAssembly.Module(opt.processorOptions.wasm);
    this.inst = new WebAssembly.Instance(mod, { wasi_snapshot_preview1: { fd_close: noop, fd_seek: noop, fd_write: noop } });
    const e = (this.e = this.inst.exports);
    e._initialize();
    e.mm_init(sampleRate);
    this.nMv = e.mm_antal_mv(); this.nBand = e.mm_antal_band(); this.nGon = e.mm_antal_gon();
    this.pl = 0; this.pr = 0;   // låtens minne i wasm
    this.n = 0;
    this.port.onmessage = (ev) => this.msg(ev.data);
  }

  msg(m) {
    const e = this.e;
    switch (m.t) {
      case "ljud": {
        e.mm_ljud(0, 0, 0);
        if (this.pl) e.mm_free(this.pl);
        if (this.pr) e.mm_free(this.pr);
        this.pl = this.pr = 0;
        if (m.l && m.l.length) {
          const n = m.l.length;
          this.pl = e.mm_alloc(n); this.pr = e.mm_alloc(n);
          if (!this.pl || !this.pr) { this.port.postMessage({ t: "fel", fel: "minne" }); this.pl = this.pr = 0; break; }
          new Float32Array(e.memory.buffer, this.pl, n).set(m.l);
          new Float32Array(e.memory.buffer, this.pr, n).set(m.r || m.l);
          e.mm_ljud(this.pl, this.pr, n);
        }
        this.port.postMessage({ t: "ljudklart", id: m.id });
        break;
      }
      case "kedja":
        m.slots.forEach((s, i) => { e.mm_plugg(i, s.typ | 0); for (let k = 0; k < s.p.length; k++) e.mm_param(i, k, s.p[k]); e.mm_pa(i, s.on ? 1 : 0); });
        e.mm_ordning(...m.order);
        break;
      case "p": e.mm_param(m.s, m.i, m.v); break;
      case "on": e.mm_pa(m.s, m.on ? 1 : 0); break;
      case "ordning": e.mm_ordning(...m.order); break;
      case "play": e.mm_spela(m.on ? 1 : 0); break;
      case "seek": e.mm_sok(m.pos); break;
      case "loop": e.mm_slinga(m.a || 0, m.b || 0); break;
      case "ab": e.mm_original(m.orig ? 1 : 0); break;
      case "match": e.mm_match(m.on ? 1 : 0); break;
      case "matchlu": e.mm_match_lu(m.lu == null ? NaN : m.lu); break;
      case "reset": e.mm_nolla_matare(); break;
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    const e = this.e;
    const n = L.length;
    e.mm_process(n);
    const mem = e.memory.buffer;
    L.set(new Float32Array(mem, e.mm_buf_l(), n));
    if (out[1]) R.set(new Float32Array(mem, e.mm_buf_r(), n));
    if (++this.n >= 8) {   // ungefär 47 gånger i sekunden vid 48 kHz
      this.n = 0;
      const v = new Float64Array(mem, e.mm_matvarden(), this.nMv).slice();
      const spec = new Float32Array(e.memory.buffer, e.mm_spektrum(), this.nBand).slice();
      const gon = new Float32Array(e.memory.buffer, e.mm_gon(), this.nGon * 2).slice();
      this.port.postMessage({ t: "m", v, spec, gon, gw: e.mm_gon_w() }, [v.buffer, spec.buffer, gon.buffer]);
    }
    return true;
  }
}
registerProcessor("blonda-master", MasterProcessor);
