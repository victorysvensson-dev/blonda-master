// BLONDA MASTER för webben: ljudkärnan som WebAssembly.
// Samma fil används av ljudtråden (web/worklet.js: uppspelning och mätare) och av arbetaren
// (web/arbetare.js: analys och export utanför realtid). Byggs med wasi-sdk av web/bygg.sh.
#include <cstdlib>
#include <new>
#include "auto.h"

using namespace blonda::master;

#define EXPORT(n) extern "C" __attribute__((export_name(#n)))

namespace {
Motor* motor = nullptr;
Offline* off = nullptr;
Auto* au = nullptr;
constexpr int kBuf = 4096;
float bufL[kBuf], bufR[kBuf];
double mv[Motor::mAntal];
double par[kMaxParam];
float kurva[512];
std::string* defs = nullptr;
uint32_t ditter = 20261201u;
}

EXPORT(mm_init) void mm_init(double fs) {
    if (!motor) motor = new Motor();
    motor->forbered(fs);
}
EXPORT(mm_alloc) float* mm_alloc(int n) { return (float*)std::malloc((size_t)n * sizeof(float)); }
EXPORT(mm_free) void mm_free(float* p) { std::free(p); }
EXPORT(mm_ljud) void mm_ljud(const float* l, const float* r, double n) { motor->sattLjud(l, r, (long long)n); motor->nollaLjud(); }
EXPORT(mm_spela) void mm_spela(int on) { motor->spela(on != 0); }
EXPORT(mm_sok) void mm_sok(double p) { motor->sok((long long)p); }
EXPORT(mm_slinga) void mm_slinga(double a, double b) { motor->sattSlinga((long long)a, (long long)b); }
EXPORT(mm_utsnitt) void mm_utsnitt(double a, double b) { motor->sattUtsnitt((long long)a, (long long)b); }
EXPORT(mm_toning) void mm_toning(double inSek, double utSek) { motor->sattToning(inSek, utSek); }
EXPORT(mm_plugg) void mm_plugg(int plats, int typ) { motor->sattPlugg(plats, typ); }
EXPORT(mm_pa) void mm_pa(int plats, int on) { motor->sattPa(plats, on != 0); }
EXPORT(mm_param) void mm_param(int plats, int i, double v) { motor->sattParam(plats, i, v); }
EXPORT(mm_ordning) void mm_ordning(int a, int b, int c, int d, int e, int f, int g, int h) { const int o[8] = {a, b, c, d, e, f, g, h}; motor->sattOrdning(o); }
EXPORT(mm_original) void mm_original(int on) { motor->lyssnaOriginal(on != 0); }
EXPORT(mm_match) void mm_match(int on) { motor->sattMatch(on != 0); }
EXPORT(mm_match_lu) void mm_match_lu(double lu) { motor->sattMatchSkillnad(lu); }
// referenslåten (samma samplingsfrekvens som låten); 0, 0, 0 tar bort den
EXPORT(mm_ref) void mm_ref(const float* l, const float* r, double n) { motor->sattReferens(l, r, (long long)n); }
EXPORT(mm_lyssna_ref) void mm_lyssna_ref(int on) { motor->lyssnaReferens(on != 0); }
EXPORT(mm_ref_niva) void mm_ref_niva(double db) { motor->sattRefNiva(db); }
EXPORT(mm_nolla_matare) void mm_nolla_matare() { motor->nollaMatare(); }
EXPORT(mm_latens) int mm_latens() { return motor->latens(); }

EXPORT(mm_buf_l) float* mm_buf_l() { return bufL; }
EXPORT(mm_buf_r) float* mm_buf_r() { return bufR; }
EXPORT(mm_process) void mm_process(int n) { motor->process(bufL, bufR, n > kBuf ? kBuf : n); }
EXPORT(mm_matvarden) double* mm_matvarden() { motor->matvarden(mv); return mv; }
EXPORT(mm_antal_mv) int mm_antal_mv() { return Motor::mAntal; }
EXPORT(mm_spektrum) float* mm_spektrum() { motor->mat.spektrum(); return motor->mat.band; }
EXPORT(mm_antal_band) int mm_antal_band() { return Matare::kBand; }
// det en plugg gör just nu per frekvens (LUGN:s dämpning, DYN:s kurva): 96 värden i dB
EXPORT(mm_bild) float* mm_bild(int plats) { static float b[Lugn::kVisa]; motor->bild(plats, b); return b; }
EXPORT(mm_gon) float* mm_gon() { return motor->mat.gon; }
EXPORT(mm_gon_w) int mm_gon_w() { return motor->mat.gw; }
EXPORT(mm_antal_gon) int mm_antal_gon() { return Matare::kGon; }

// pluggarnas rattar som JSON (nollavslutad text)
EXPORT(mm_defs) const char* mm_defs() { if (!defs) defs = new std::string(defsJson()); return defs->c_str(); }
// TON:s kurva: lägg de 15 rattvärdena i mm_par(), få n värden i dB mellan 20 Hz och 20 kHz (logaritmiskt)
EXPORT(mm_par) double* mm_par() { return par; }
EXPORT(mm_kurva) float* mm_kurva(double fs, int n) {
    if (n > 512) n = 512;
    for (int i = 0; i < n; ++i) kurva[i] = (float)Ton::kurva(fs, par, 20.0 * std::pow(1000.0, (double)i / (n - 1)));
    return kurva;
}

// ------------------------------------------------------------------ hela låten utanför realtid (arbetaren)
// Kedjan tas från mm_plugg/mm_param/mm_pa/mm_ordning. ut får vara 0 (bara mätning).
EXPORT(mm_off_start) void mm_off_start(const float* l, const float* r, double n, float* ul, float* ur) {
    if (!off) off = new Offline();
    off->m.forbered(motor->samplingsfrekvens());
    off->m.kopieraInstallningar(*motor);
    off->start(l, r, (long long)n, ul, ur);
    off->sattSnitt(true);
}
// låtens genomsnittliga spektrum efter körningen: 96 band i dB, samma skala som spektrumet på skärmen
EXPORT(mm_off_snitt) float* mm_off_snitt() { static float sn[Matare::kBand]; off->snitt(sn); return sn; }
// vågformens översikt av mastern: 6000 kolumner med min och max (räcker för att zooma in), fylls medan mm_off_steg går
EXPORT(mm_off_toppar) float* mm_off_toppar() { static float t[2 * 6000]; off->sattToppar(t, 6000); return t; }
EXPORT(mm_off_steg) double mm_off_steg(double max) { return (double)off->steg((long long)max); }
EXPORT(mm_off_totalt) double mm_off_totalt() { return (double)off->totalt(); }
// resultat: integrerad LUFS, sann topp dBTP, LRA, antal sampel på eller över full nivå
EXPORT(mm_off_resultat) double* mm_off_resultat() {
    static double r[4];
    r[0] = off->m.mat.ls.integrerad(); r[1] = lin2db(off->m.mat.tpMax); r[2] = off->m.mat.ls.lra(); r[3] = (double)off->m.mat.klipp;
    return r;
}
// omsampling vid export: ut[fran..till) av den omsamplade signalen (anropas i bitar så att förloppet kan visas)
EXPORT(mm_oms_langd) double mm_oms_langd(double n, double fsIn, double fsUt) { return (double)Omsamplare::langd((long long)n, fsIn, fsUt); }
EXPORT(mm_omsampla) void mm_omsampla(const float* in, double n, double fsIn, double fsUt, float* ut, double fran, double till) {
    static const Omsamplare om;
    om.bit(in, (long long)n, fsIn, fsUt, ut, (long long)fran, (long long)till);
}
EXPORT(mm_tona) void mm_tona(float* l, float* r, double n, double fs, double inSek, double utSek) { tona(l, r, (long long)n, fs, inSek, utSek); }
EXPORT(mm_ditra16) void mm_ditra16(float* x, double n) { ditra16(x, (long long)n, ditter); }

// ------------------------------------------------------------------ AUTO: automatisk mastring mot ett mål (arbetaren)
EXPORT(mm_auto_start) void mm_auto_start(const float* l, const float* r, double n, double lufs, double tak) {
    if (!au) au = new Auto();
    au->start(l, r, (long long)n, motor->samplingsfrekvens(), lufs, tak);
}
EXPORT(mm_auto_steg) double mm_auto_steg(double max) { return au->steg((long long)max); }
EXPORT(mm_auto_klar) int mm_auto_klar() { return au->klar() ? 1 : 0; }
// resultat: lufs in, topp in, lufs ut, topp ut, LRA ut, flagga, och sedan per plats (4 st): typ + 16 rattvärden
EXPORT(mm_auto_res) double* mm_auto_res() {
    static double r[6 + Auto::kPlatser * (1 + kMaxParam)];
    const auto& a = au->res;
    r[0] = a.lufsIn; r[1] = a.tpIn; r[2] = a.lufsUt; r[3] = a.tpUt; r[4] = a.lraUt; r[5] = a.flagga;
    for (int s = 0; s < Auto::kPlatser; ++s) { double* q = r + 6 + s * (1 + kMaxParam); q[0] = a.typ[s]; for (int i = 0; i < kMaxParam; ++i) q[1 + i] = a.p[s][i]; }
    return r;
}
