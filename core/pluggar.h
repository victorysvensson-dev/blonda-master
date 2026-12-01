// BLONDA MASTER – pluggarna i kedjan:
//   TON   – equalizer: högpass, låg hylla, tre klockor (matchade), hög hylla, utnivå
//   TRYCK – kompressor: mäter effektivvärde, stereolänkad, mjukt knä, sidokedjans högpass, parallellmix
//   BREDD – stereobredd (mitt/sida) och mono under en vald frekvens
//   TAK   – limiter med framförhållning som mäter sann topp (åtta gångers översampling)
//   KLIPP – clipper (hård till mjuk), fyra gångers översampling så att övertonerna inte viks ner som falska toner
//   BAND  – flerbandskompressor: tre band (Linkwitz-Riley, 24 dB/oktav), egen tröskel och nivå per band
//   VÄRME – mättnad (rörlik, jämna och udda övertoner), fyra gångers översampling
// Alla räknar i dubbel precision. Rattarna glider mjukt till sina nya värden.
#pragma once
#include <cstdio>
#include <string>
#include <vector>
#include "filter.h"
#include "matare.h"

namespace blonda { namespace master {

constexpr int kMaxParam = 16;
enum Typ { kTom = 0, kTon = 1, kTryck = 2, kBredd = 3, kTak = 4, kKlipp = 5, kBand = 6, kVarme = 7, kAntalTyper = 8 };

struct ParamDef { const char* id; const char* namn; double min, max, std; const char* enhet; int log; };
struct PluggDef { const char* id; const char* namn; const char* vad; int antal; ParamDef p[kMaxParam]; };

inline const PluggDef& pluggDef(int typ) {
    static const PluggDef defs[kAntalTyper] = {
        {"tom", "", "", 0, {}},
        {"ton", "TON", "EQUALIZER", 15, {
            {"hp", "LOW CUT", 10, 300, 10, "Hz", 1},
            {"lsf", "LOW FREQ", 30, 400, 100, "Hz", 1}, {"lsg", "LOW", -12, 12, 0, "dB", 0},
            {"b1f", "FREQ 1", 40, 1000, 250, "Hz", 1}, {"b1g", "GAIN 1", -12, 12, 0, "dB", 0}, {"b1q", "Q 1", 0.3, 8, 1, "", 1},
            {"b2f", "FREQ 2", 200, 5000, 1000, "Hz", 1}, {"b2g", "GAIN 2", -12, 12, 0, "dB", 0}, {"b2q", "Q 2", 0.3, 8, 1, "", 1},
            {"b3f", "FREQ 3", 1000, 16000, 4000, "Hz", 1}, {"b3g", "GAIN 3", -12, 12, 0, "dB", 0}, {"b3q", "Q 3", 0.3, 8, 1, "", 1},
            {"hsf", "HIGH FREQ", 2000, 16000, 8000, "Hz", 1}, {"hsg", "HIGH", -12, 12, 0, "dB", 0},
            {"ut", "OUTPUT", -12, 12, 0, "dB", 0}}},
        {"tryck", "TRYCK", "COMPRESSOR", 8, {
            {"thr", "THRESHOLD", -40, 0, -12, "dB", 0}, {"rat", "RATIO", 1, 10, 2, ":1", 1},
            {"att", "ATTACK", 0.1, 100, 10, "ms", 1}, {"rel", "RELEASE", 20, 1500, 150, "ms", 1},
            {"kna", "KNEE", 0, 18, 6, "dB", 0}, {"upp", "MAKEUP", 0, 18, 0, "dB", 0},
            {"mix", "MIX", 0, 100, 100, "%", 0}, {"sc", "SC LOW CUT", 20, 300, 20, "Hz", 1}}},
        {"bredd", "BREDD", "STEREO", 2, {
            {"br", "WIDTH", 0, 200, 100, "%", 0}, {"mono", "MONO BELOW", 20, 300, 20, "Hz", 1}}},
        {"tak", "TAK", "LIMITER", 3, {
            {"in", "GAIN", 0, 18, 0, "dB", 0}, {"tak", "CEILING", -3, 0, -1, "dBTP", 0}, {"rel", "RELEASE", 10, 1000, 100, "ms", 1}}},
        {"klipp", "KLIPP", "CLIPPER", 3, {
            {"in", "DRIVE", 0, 12, 0, "dB", 0}, {"tak", "CEILING", -6, 0, -0.3, "dB", 0}, {"mjuk", "SOFT", 0, 100, 50, "%", 0}}},
        {"band", "BAND", "MULTIBAND", 12, {
            {"x1", "LOW SPLIT", 60, 500, 150, "Hz", 1}, {"x2", "HIGH SPLIT", 1000, 10000, 3000, "Hz", 1},
            {"t1", "LOW THR", -40, 0, 0, "dB", 0}, {"t2", "MID THR", -40, 0, 0, "dB", 0}, {"t3", "HIGH THR", -40, 0, 0, "dB", 0},
            {"rat", "RATIO", 1, 6, 2, ":1", 1}, {"att", "ATTACK", 1, 100, 20, "ms", 1}, {"rel", "RELEASE", 20, 1000, 150, "ms", 1},
            {"g1", "LOW GAIN", -6, 6, 0, "dB", 0}, {"g2", "MID GAIN", -6, 6, 0, "dB", 0}, {"g3", "HIGH GAIN", -6, 6, 0, "dB", 0},
            {"mix", "MIX", 0, 100, 100, "%", 0}}},
        {"varme", "VARME", "SATURATION", 3, {   // gränssnittet skriver namnet med Ä (se NAMN i ui/app.js); här bara ASCII
            {"in", "DRIVE", 0, 24, 0, "dB", 0}, {"mix", "MIX", 0, 100, 100, "%", 0}, {"ut", "OUTPUT", -12, 6, 0, "dB", 0}}},
    };
    return defs[typ >= 0 && typ < kAntalTyper ? typ : 0];
}

// pluggarnas rattar som JSON, för gränssnittet (en enda källa: tabellen ovan)
inline std::string defsJson() {
    std::string j = "[";
    char b[256];
    for (int t = 0; t < kAntalTyper; ++t) {
        const PluggDef& d = pluggDef(t);
        std::snprintf(b, sizeof(b), "%s{\"id\":\"%s\",\"namn\":\"%s\",\"vad\":\"%s\",\"p\":[", t ? "," : "", d.id, d.namn, d.vad);
        j += b;
        for (int i = 0; i < d.antal; ++i) {
            const ParamDef& q = d.p[i];
            std::snprintf(b, sizeof(b), "%s{\"id\":\"%s\",\"namn\":\"%s\",\"min\":%g,\"max\":%g,\"std\":%g,\"enhet\":\"%s\",\"log\":%d}", i ? "," : "", q.id, q.namn, q.min, q.max, q.std, q.enhet, q.log);
            j += b;
        }
        j += "]}";
    }
    return j + "]";
}

// ratt som glider: v följer målet med en tidskonstant, uppdateras en gång per delblock
struct Glid {
    double v = 0, mal = 0;
    void satt(double x) { v = mal = x; }
    inline bool steg(double m, double k) {   // true om värdet rörde sig
        mal = m;
        const double d = mal - v;
        if (!(d < 0.0 || d > 0.0)) return false;   // exakt framme
        if (std::abs(d) < 1e-7 * (1.0 + std::abs(mal))) { v = mal; return true; }
        v += d * k; return true;
    }
};

constexpr int kDel = 32;   // rattarna uppdateras var 32:a sampel

// ---------------------------------------------------------------------------------------- TON
class Ton {
public:
    void forbered(double fs_) { fs = fs_; gk = 1.0 - std::exp(-kDel / (fs * 0.02)); forst = true; nolla(); }
    void nolla() { for (auto& b : bq) b.nolla(); }
    void kor(double* l, double* r, int n, const double* p) {
        for (int i = 0; i < n; i += kDel) {
            const bool ny = forst;
            uppdatera(p);
            if (ny) utNu = ut;
            const int m = std::min(kDel, n - i);
            const double utSteg = (ut - utNu) / m;      // nivån glider sampel för sampel
            for (int j = i; j < i + m; ++j) {
                double a = l[j], b = r[j];
                if (hpPa) { a = bq[0].tick(k[0], a); b = bq[1].tick(k[0], b); }
                for (int f = 1; f < 6; ++f) { a = bq[2 * f].tick(k[f], a); b = bq[2 * f + 1].tick(k[f], b); }
                utNu += utSteg;
                l[j] = a * utNu; r[j] = b * utNu;
            }
            utNu = ut;
        }
    }
    // kurvans förstärkning i dB vid frekvensen f (för gränssnittet), med de värden som gäller just nu
    static double kurva(double fs, const double* p, double f) {
        double g = 1;
        if (p[0] > 10.5) g *= magn(hogpass(fs, p[0]), f, fs);
        g *= magn(lagHylla(fs, p[1], p[2]), f, fs);
        for (int b = 0; b < 3; ++b) g *= magn(klocka(fs, p[3 + 3 * b], p[4 + 3 * b], p[5 + 3 * b]), f, fs);
        g *= magn(hogHylla(fs, p[12], p[13]), f, fs);
        return lin2db(g) + p[14];
    }
private:
    void uppdatera(const double* p) {
        bool r[6] = {false, false, false, false, false, false};
        for (int i = 0; i < 15; ++i) {
            const bool flytt = forst ? (g[i].satt(p[i]), true) : g[i].steg(p[i], gk);
            if (!flytt) continue;
            if (i == 0) r[0] = true; else if (i <= 2) r[1] = true; else if (i <= 11) r[2 + (i - 3) / 3] = true; else if (i <= 13) r[5] = true;
        }
        if (r[0]) { const bool pa = g[0].v > 10.5; if (pa && !hpPa) { bq[0].nolla(); bq[1].nolla(); } hpPa = pa; k[0] = hogpass(fs, g[0].v); }
        if (r[1]) k[1] = lagHylla(fs, g[1].v, g[2].v);
        for (int b = 0; b < 3; ++b) if (r[2 + b]) k[2 + b] = klocka(fs, g[3 + 3 * b].v, g[4 + 3 * b].v, g[5 + 3 * b].v);
        if (r[5]) k[5] = hogHylla(fs, g[12].v, g[13].v);
        ut = db2lin(g[14].v);
        forst = false;
    }
    double fs = 48000, gk = 0.03, ut = 1, utNu = 1;
    bool forst = true, hpPa = false;
    Glid g[15];
    Koeff k[6];
    Biquad bq[12];
};

// ---------------------------------------------------------------------------------------- TRYCK
class Tryck {
public:
    void forbered(double fs_) { fs = fs_; gk = 1.0 - std::exp(-kDel / (fs * 0.02)); kRms = 1.0 - std::exp(-1.0 / (fs * 0.015)); forst = true; nolla(); }
    void nolla() { sc[0].nolla(); sc[1].nolla(); gr = 0; grMin = 0; eff = 0; }
    void kor(double* l, double* r, int n, const double* p) {
        for (int i = 0; i < n; i += kDel) {
            const bool ny = forst;
            for (int q = 0; q < 8; ++q) { if (forst) g[q].satt(p[q]); else g[q].steg(p[q], gk); }
            forst = false;
            const double thr = g[0].v, slope = 1.0 - 1.0 / std::max(1.0, g[1].v), kna = g[4].v;
            const double ka = 1.0 - std::exp(-1.0 / (fs * 0.001 * std::max(0.05, g[2].v)));
            const double kr = 1.0 - std::exp(-1.0 / (fs * 0.001 * std::max(1.0, g[3].v)));
            const double upp = db2lin(g[5].v), mix = g[6].v * 0.01;
            if (ny) { uppNu = upp; mixNu = mix; }
            const bool scPa = g[7].v > 20.5;
            if (scPa) { if (!scVar) { sc[0].nolla(); sc[1].nolla(); } kSc = hogpass(fs, g[7].v); }
            scVar = scPa;
            const int m = std::min(kDel, n - i);
            const double uppSteg = (upp - uppNu) / m, mixSteg = (mix - mixNu) / m;
            for (int j = i; j < i + m; ++j) {
                double a = l[j], b = r[j];
                if (scPa) { a = sc[0].tick(kSc, a); b = sc[1].tick(kSc, b); }
                // nivån mäts som effektivvärde (15 ms), den starkaste kanalen styr båda (stereolänk)
                eff += kRms * (std::max(a * a, b * b) - eff);
                const double niva = eff > 1e-12 ? 10.0 * std::log10(eff) : -120.0;
                const double over = niva - thr;
                double mal;   // önskad sänkning i dB (<= 0)
                if (kna > 0.01 && over > -kna / 2 && over < kna / 2) { const double x = over + kna / 2; mal = -slope * x * x / (2 * kna); }
                else mal = over > 0 ? -slope * over : 0.0;
                gr += (mal < gr ? ka : kr) * (mal - gr);
                if (gr < grMin) grMin = gr;
                uppNu += uppSteg; mixNu += mixSteg;
                const double gain = mixNu * db2lin(gr) * uppNu + (1 - mixNu);
                l[j] *= gain; r[j] *= gain;
            }
            uppNu = upp; mixNu = mix;
        }
    }
    // största sänkningen (dB, <= 0) sedan förra anropet
    double tagGr() { const double v = grMin; grMin = gr; return v; }
private:
    double fs = 48000, gk = 0.03, kRms = 0.001, gr = 0, grMin = 0, eff = 0, uppNu = 1, mixNu = 1;
    bool forst = true, scVar = false;
    Glid g[8];
    Koeff kSc;
    Biquad sc[2];
};

// ---------------------------------------------------------------------------------------- BREDD
class Bredd {
public:
    void forbered(double fs_) { fs = fs_; gk = 1.0 - std::exp(-kDel / (fs * 0.02)); forst = true; nolla(); }
    void nolla() { hp.nolla(); }
    void kor(double* l, double* r, int n, const double* p) {
        for (int i = 0; i < n; i += kDel) {
            const bool ny = forst;
            if (forst) { g[0].satt(p[0]); g[1].satt(p[1]); forst = false; } else { g[0].steg(p[0], gk); g[1].steg(p[1], gk); }
            const double br = g[0].v * 0.01;
            if (ny) brNu = br;
            const bool mono = g[1].v > 20.5;
            if (mono) { if (!monoPa) hp.nolla(); k = hogpass(fs, g[1].v); }
            monoPa = mono;
            const int m = std::min(kDel, n - i);
            const double brSteg = (br - brNu) / m;
            for (int j = i; j < i + m; ++j) {
                brNu += brSteg;
                const double mid = 0.5 * (l[j] + r[j]);
                double sida = 0.5 * (l[j] - r[j]) * brNu;
                if (mono) sida = hp.tick(k, sida);
                l[j] = mid + sida; r[j] = mid - sida;
            }
            brNu = br;
        }
    }
private:
    double fs = 48000, gk = 0.03, brNu = 1;
    bool forst = true, monoPa = false;
    Glid g[2];
    Koeff k;
    Biquad hp;
};

// ---------------------------------------------------------------------------------------- TAK
// Limiter med framförhållning. Toppen mäts på den åtta gånger översamplade signalen (sann topp).
// Sänkningen hålls över framförhållningen (glidande minimum) och jämnas sedan ut med två medelvärden
// efter varandra, så att förstärkningen alltid hinner ner i tid och rör sig mjukt.
class Tak {
public:
    void forbered(double fs_) {
        fs = fs_;
        L = std::max(16, (int)std::lround(fs * 0.005));          // 5 ms framförhållning
        La = L / 2; Lb = L - La;
        W = L + 2;
        D = L + Overs::kFordrojning;
        cap = 1; while (cap < D + 8) cap <<= 1;
        dl.assign((size_t)cap, 0.0); dr.assign((size_t)cap, 0.0);
        mv.assign((size_t)(W + 2), 1.0); mi.assign((size_t)(W + 2), 0);
        ba.assign((size_t)La, 1.0); bb.assign((size_t)Lb, 1.0);
        gk = 1.0 - std::exp(-kDel / (fs * 0.02));
        forst = true;
        nolla();
    }
    void nolla() {
        std::fill(dl.begin(), dl.end(), 0.0); std::fill(dr.begin(), dr.end(), 0.0); dw = 0;
        osL.nolla(); osR.nolla();
        e = 1; mh = 0; mt = 0; mn = 0; nr = 0;
        std::fill(ba.begin(), ba.end(), 1.0); std::fill(bb.begin(), bb.end(), 1.0);
        sa = (double)La; sb = (double)Lb; ia = 0; ib = 0; rakna = 0;
        gr = 1; grMin = 1;
    }
    int latens() const { return D; }
    // aktiv = false: bara fördröjningen (så att tiden inte hoppar när pluggen slås av)
    void kor(double* l, double* r, int n, const double* p, bool aktiv) {
        for (int i = 0; i < n; i += kDel) {
            const double inMal = aktiv ? p[0] : 0.0;   // avslagen: förstärkningen glider tillbaka till 0 dB
            const bool ny = forst;
            if (forst) { g[0].satt(inMal); g[1].satt(p[1]); forst = false; } else { g[0].steg(inMal, gk); g[1].steg(p[1], gk); }
            const double in = db2lin(g[0].v);
            if (ny) inNu = in;
            const double tak = db2lin(g[1].v) * kMarginal;
            const double kr = 1.0 - std::exp(-1.0 / (fs * 0.001 * std::max(1.0, p[2])));
            const int m = std::min(kDel, n - i);
            const double inSteg = (in - inNu) / m;
            for (int j = i; j < i + m; ++j) {
                inNu += inSteg;
                const double a = l[j] * inNu, b = r[j] * inNu;
                double topp = std::max(osL.tryck(a), osR.tryck(b));
                topp = std::max(topp, std::max(std::abs(a), std::abs(b)));
                const double krav = (aktiv && topp > tak) ? tak / topp : 1.0;
                e = krav < e ? krav : e + (1.0 - e) * kr;                 // direkt ner, mjukt upp
                // glidande minimum över W sampel
                while (mn > 0 && mv[(size_t)bak()] >= e) { mt = mt == 0 ? (int)mv.size() - 1 : mt - 1; --mn; }
                mv[(size_t)mt] = e; mi[(size_t)mt] = nr; mt = mt + 1 == (int)mv.size() ? 0 : mt + 1; ++mn;
                while (mi[(size_t)mh] <= nr - W) { mh = mh + 1 == (int)mv.size() ? 0 : mh + 1; --mn; }
                const double mn0 = mv[(size_t)mh];
                ++nr;
                // två glidande medelvärden
                sa += mn0 - ba[(size_t)ia]; ba[(size_t)ia] = mn0; ia = ia + 1 == La ? 0 : ia + 1;
                const double ma = sa / La;
                sb += ma - bb[(size_t)ib]; bb[(size_t)ib] = ma; ib = ib + 1 == Lb ? 0 : ib + 1;
                gr = std::min(1.0, sb / Lb);
                if (gr < grMin) grMin = gr;
                // fördröjt ljud gånger förstärkningen
                dl[(size_t)dw] = a; dr[(size_t)dw] = b;
                const int rd = (dw - D) & (cap - 1);
                l[j] = dl[(size_t)rd] * gr; r[j] = dr[(size_t)rd] * gr;
                dw = (dw + 1) & (cap - 1);
            }
            inNu = in;
            if (++rakna >= 256) {   // summorna räknas om ibland, så att avrundningsfel inte kan växa
                rakna = 0;
                double s = 0; for (double v : ba) s += v; sa = s;
                s = 0; for (double v : bb) s += v; sb = s;
            }
        }
    }
    // största sänkningen (dB, <= 0) sedan förra anropet
    double tagGr() { const double v = lin2db(grMin); grMin = gr; return v; }
    static constexpr double kMarginal = 0.9955;   // 0,04 dB under taket: täcker felet i toppmätningens interpolation
private:
    int bak() const { return mt == 0 ? (int)mv.size() - 1 : mt - 1; }
    double fs = 48000, gk = 0.03, inNu = 1;
    int L = 240, La = 120, Lb = 120, W = 242, D = 246, cap = 512;
    bool forst = true;
    Glid g[2];
    Overs osL, osR;
    std::vector<double> dl, dr; int dw = 0;
    double e = 1;
    std::vector<double> mv; std::vector<long long> mi; int mh = 0, mt = 0, mn = 0; long long nr = 0;
    std::vector<double> ba, bb; double sa = 0, sb = 0; int ia = 0, ib = 0, rakna = 0;
    double gr = 1, grMin = 1;
};

// ---------------------------------------------------------------------------------------- fyra gångers översampling
// För pluggar som formar vågen (KLIPP, VÄRME). Bara *skillnaden* som formningen gör går genom filtren och läggs
// sedan till det fördröjda originalet: när formningen inte gör något är ljudet exakt orört.
// Fördröjning: kK sampel (heltal), samma oavsett inställning.
class Form4 {
public:
    static constexpr int kK = 32;               // fördröjning i sampel
    static constexpr int kL = 4 * kK + 1;       // filtrets längd vid fyra gånger samplingsfrekvensen
    Form4() {
        const double c = 2.0 * kK, beta = 7.0;
        double sum = 0;
        for (int n = 0; n < kL; ++n) {
            const double t = (n - c) / 4.0, r = (n - c) / c;
            const double sinc = std::abs(t) < 1e-12 ? 1.0 : std::sin(kPi * t) / (kPi * t);
            h[n] = sinc * i0(beta * std::sqrt(std::max(0.0, 1 - r * r))) / i0(beta);
            sum += h[n];
        }
        for (double& v : h) v /= sum;           // summan 1: nedfiltret. Uppfiltret använder 4*h.
        nolla();
    }
    void nolla() { for (double& v : xin) v = 0; for (double& v : dup) v = 0; for (double& v : torr) v = 0; xi = 0; di = 0; ti = 0; }
    // ett sampel in, ett ut. form(v) ger det formade värdet för ett översamplat värde v.
    template <typename F> inline double tick(double x, F&& form) {
        // upp: fyra värden per sampel (polyfas av 4*h över de senaste insamplen)
        xin[xi] = x; xin[xi + kNx] = x;
        const double* xs = xin + xi + 1;        // äldst först, kNx värden
        double ner = 0;
        for (int p = 0; p < 4; ++p) {
            // värdet vid översamplad tid 4n+p: summa över k av h[p + 4k] * x[n - k]
            double acc = 0;
            for (int k = 0; p + 4 * k < kL; ++k) acc += h[p + 4 * k] * xs[kNx - 1 - k];
            const double v = 4.0 * acc;
            const double d = form(v) - v;       // bara skillnaden går vidare
            dup[di] = d; dup[di + kL] = d;
            di = di + 1 == kL ? 0 : di + 1;
            if (p == 0) {
                // ner: filtrera skillnaden vid tiden 4n (då blir hela fördröjningen ett helt antal sampel)
                const double* ds = dup + di;    // äldst först, kL värden
                for (int n = 0; n < kL; ++n) ner += h[n] * ds[n];
            }
        }
        xi = xi + 1 == kNx ? 0 : xi + 1;
        // originalet, fördröjt lika mycket
        torr[ti] = x;
        const int rd = ti - kK < 0 ? ti - kK + kNt : ti - kK;
        const double ut = torr[rd] + ner;
        ti = ti + 1 == kNt ? 0 : ti + 1;
        return ut;
    }
private:
    static double i0(double x) { double s = 1, t = 1; for (int i = 1; i < 60; ++i) { t *= (x / (2.0 * i)) * (x / (2.0 * i)); s += t; if (t < 1e-15 * s) break; } return s; }
    static constexpr int kNx = kK + 1;          // insampel som uppfiltret behöver
    static constexpr int kNt = 64;
    double h[kL];
    double xin[2 * kNx]; int xi = 0;
    double dup[2 * kL]; int di = 0;
    double torr[kNt]; int ti = 0;
};

// ---------------------------------------------------------------------------------------- KLIPP
class Klipp {
public:
    void forbered(double fs_) { fs = fs_; gk = 1.0 - std::exp(-kDel / (fs * 0.02)); forst = true; nolla(); }
    void nolla() { fl.nolla(); fr.nolla(); minG = 1; }
    int latens() const { return Form4::kK; }
    // aktiv = false: bara fördröjningen (så att tiden inte hoppar när pluggen slås av)
    void kor(double* l, double* r, int n, const double* p, bool aktiv) {
        for (int i = 0; i < n; i += kDel) {
            const bool ny = forst;
            const double inMal = aktiv ? p[0] : 0.0;
            if (forst) { g[0].satt(inMal); g[1].satt(p[1]); g[2].satt(p[2]); pa.satt(aktiv ? 1.0 : 0.0); forst = false; }
            else { g[0].steg(inMal, gk); g[1].steg(p[1], gk); g[2].steg(p[2], gk); pa.steg(aktiv ? 1.0 : 0.0, gk); }
            const double in = db2lin(g[0].v), C = db2lin(g[1].v), t = C * (1.0 - 0.6 * g[2].v * 0.01), w = pa.v;
            if (ny) inNu = in;
            const int m = std::min(kDel, n - i);
            const double inSteg = (in - inNu) / m;
            auto form = [C, t, w, this](double v) {
                const double a = std::abs(v);
                if (a <= t) return v;
                const double y = (C - t) > 1e-9 ? t + (C - t) * std::tanh((a - t) / (C - t)) : C;   // mjukt knä upp mot taket
                if (y < a * minG) minG = y / a;
                const double k = v < 0 ? -y : y;
                return v + w * (k - v);
            };
            for (int j = i; j < i + m; ++j) {
                inNu += inSteg;
                l[j] = fl.tick(l[j] * inNu, form); r[j] = fr.tick(r[j] * inNu, form);
            }
            inNu = in;
        }
    }
    // största sänkningen (dB, <= 0) sedan förra anropet
    double tagGr() { const double v = lin2db(minG); minG = 1; return v; }
private:
    double fs = 48000, gk = 0.03, inNu = 1, minG = 1;
    bool forst = true;
    Glid g[3], pa;
    Form4 fl, fr;
};

// ---------------------------------------------------------------------------------------- VÄRME
// Mättnad: y = tanh(k·x + b), rättad så att svaga ljud går igenom med oförändrad nivå. b ger jämna övertoner.
class Varme {
public:
    void forbered(double fs_) { fs = fs_; gk = 1.0 - std::exp(-kDel / (fs * 0.02)); kDc = 1.0 - std::exp(-2 * kPi * 5.0 / fs); forst = true; nolla(); }
    void nolla() { fl.nolla(); fr.nolla(); dcL = dcR = 0; }
    int latens() const { return Form4::kK; }
    void kor(double* l, double* r, int n, const double* p, bool aktiv) {
        for (int i = 0; i < n; i += kDel) {
            const bool ny = forst;
            const double m0 = aktiv ? p[0] : 0.0, m1 = aktiv ? p[1] : 0.0, m2 = aktiv ? p[2] : 0.0;
            if (forst) { g[0].satt(m0); g[1].satt(m1); g[2].satt(m2); forst = false; } else { g[0].steg(m0, gk); g[1].steg(m1, gk); g[2].steg(m2, gk); }
            const double k = 0.5 * (db2lin(g[0].v) - 1.0), mix = g[1].v * 0.01, ut = db2lin(g[2].v);
            if (ny) utNu = ut;
            const double b = 0.15 * std::min(1.0, k), tb = std::tanh(b), norm = k > 1e-6 ? 1.0 / (k * (1.0 - tb * tb)) : 0.0;
            const bool gor = k > 1e-4 && mix > 1e-6;
            auto form = [k, b, tb, norm, mix, gor](double v) { return gor ? v + mix * ((std::tanh(k * v + b) - tb) * norm - v) : v; };
            const int m = std::min(kDel, n - i);
            const double utSteg = (ut - utNu) / m;
            for (int j = i; j < i + m; ++j) {
                utNu += utSteg;
                double a = fl.tick(l[j], form), c = fr.tick(r[j], form);
                if (gor) { dcL += kDc * (a - dcL); dcR += kDc * (c - dcR); a -= dcL; c -= dcR; }   // likspänningen från de jämna övertonerna tas bort
                else { dcL *= 1.0 - kDc; dcR *= 1.0 - kDc; a -= dcL; c -= dcR; }
                l[j] = a * utNu; r[j] = c * utNu;
            }
            utNu = ut;
        }
    }
private:
    double fs = 48000, gk = 0.03, kDc = 0.001, dcL = 0, dcR = 0, utNu = 1;
    bool forst = true;
    Glid g[3];
    Form4 fl, fr;
};

// ---------------------------------------------------------------------------------------- BAND
// Tre band med Linkwitz-Riley-delning (24 dB/oktav). Banden summerar till en rak frekvensgång.
// Varje band: kompressor som mäter effektivvärde (stereolänkad, mjukt knä 6 dB) och en egen nivå.
class Band {
public:
    void forbered(double fs_) { fs = fs_; gk = 1.0 - std::exp(-kDel / (fs * 0.02)); forst = true; nolla(); }
    void nolla() { for (auto& b : bq) b.nolla(); for (int i = 0; i < 3; ++i) { eff[i] = 0; gr[i] = 0; } grMin = 0; }
    void kor(double* l, double* r, int n, const double* p) {
        for (int i = 0; i < n; i += kDel) {
            bool x = forst;
            for (int q = 0; q < 12; ++q) { if (forst) g[q].satt(p[q]); else if (g[q].steg(p[q], gk) && q < 2) x = true; }
            const bool ny = forst; forst = false;
            if (x) { const double f1 = g[0].v, f2 = std::max(g[1].v, f1 * 1.5); lp1 = lagpass(fs, f1); hp1 = hogpass(fs, f1); lp2 = lagpass(fs, f2); hp2 = hogpass(fs, f2); }
            const double slope = 1.0 - 1.0 / std::max(1.0, g[5].v), mix = g[11].v * 0.01;
            double ka[3], kr[3], lin[3];
            static const double fart[3] = {2.0, 1.0, 0.5};   // basen långsammare, diskanten snabbare
            for (int b = 0; b < 3; ++b) {
                ka[b] = 1.0 - std::exp(-1.0 / (fs * 0.001 * std::max(0.5, g[6].v * fart[b])));
                kr[b] = 1.0 - std::exp(-1.0 / (fs * 0.001 * std::max(5.0, g[7].v * fart[b])));
                krms[b] = 1.0 - std::exp(-1.0 / (fs * 0.015 * fart[b]));
                lin[b] = db2lin(g[8 + b].v);
                if (ny) linNu[b] = lin[b];
            }
            if (ny) mixNu = mix;
            const int m = std::min(kDel, n - i);
            const double mixSteg = (mix - mixNu) / m;
            double linSteg[3]; for (int b = 0; b < 3; ++b) linSteg[b] = (lin[b] - linNu[b]) / m;
            for (int j = i; j < i + m; ++j) {
                double band[3][2];
                for (int c = 0; c < 2; ++c) {
                    const double in = c ? r[j] : l[j];
                    Biquad* q = bq + c * 12;
                    double lag = q[1].tick(lp1, q[0].tick(lp1, in));
                    const double rest = q[3].tick(hp1, q[2].tick(hp1, in));
                    // basen går också genom den övre delningen (lågpass + högpass = allpass), så att banden är i fas
                    lag = q[5].tick(lp2, q[4].tick(lp2, lag)) + q[7].tick(hp2, q[6].tick(hp2, lag));
                    band[0][c] = lag;
                    band[1][c] = q[9].tick(lp2, q[8].tick(lp2, rest));
                    band[2][c] = q[11].tick(hp2, q[10].tick(hp2, rest));
                }
                mixNu += mixSteg;
                double ul = 0, ur = 0, torrL = 0, torrR = 0;
                for (int b = 0; b < 3; ++b) {
                    const double a = band[b][0], c = band[b][1];
                    eff[b] += krms[b] * (std::max(a * a, c * c) - eff[b]);
                    const double niva = eff[b] > 1e-12 ? 10.0 * std::log10(eff[b]) : -120.0;
                    const double over = niva - g[2 + b].v;
                    double mal;
                    if (over > -3.0 && over < 3.0) { const double z = over + 3.0; mal = -slope * z * z / 12.0; } else mal = over > 0 ? -slope * over : 0.0;
                    gr[b] += (mal < gr[b] ? ka[b] : kr[b]) * (mal - gr[b]);
                    if (gr[b] < grMin) grMin = gr[b];
                    linNu[b] += linSteg[b];
                    const double gain = db2lin(gr[b]) * linNu[b];
                    ul += a * gain; ur += c * gain; torrL += a; torrR += c;
                }
                l[j] = torrL + mixNu * (ul - torrL); r[j] = torrR + mixNu * (ur - torrR);
            }
            for (int b = 0; b < 3; ++b) linNu[b] = lin[b];
            mixNu = mix;
        }
    }
    double tagGr() { const double v = grMin; grMin = std::min(gr[0], std::min(gr[1], gr[2])); return v; }
private:
    double fs = 48000, gk = 0.03, grMin = 0, mixNu = 1;
    bool forst = true;
    Glid g[12];
    Koeff lp1, hp1, lp2, hp2;
    Biquad bq[24];
    double eff[3] = {0, 0, 0}, gr[3] = {0, 0, 0}, krms[3] = {0, 0, 0}, linNu[3] = {1, 1, 1};
};

}}  // namespace
