// BLONDA MASTER – kärnan: en låt i minnet, en kedja med upp till åtta pluggar, mätare, A/B mot originalet
// (med samma ljudstyrka om man vill) och rendering utanför realtid för export och analys.
// Samma kod körs i Mac-appen (JUCE) och på webben (WebAssembly). Inget här allokerar minne medan ljudet går.
#pragma once
#include <atomic>
#include <cstdint>
#include <limits>
#include "pluggar.h"

namespace blonda { namespace master {

class Motor {
public:
    static constexpr int kPlatser = 8;
    static constexpr int kBlock = 256;
    // mätvärdenas platser i matvarden()
    enum { mLage, mSpelar, mMom, mKort, mInt, mLra, mTp, mTpMax, mPkL, mPkR, mKorr, mMatch, mLatens, mKlipp, mSlut, mKortFull,
           mGr, mAntal = mGr + kPlatser };

    Motor() {
        for (int i = 0; i < kPlatser; ++i) for (int k = 0; k < kMaxParam; ++k) pl[i].p[k].store(0.0);
        ordning.store(standardOrdning());
        for (auto& v : mv) v.store(0.0);
        torr.assign(2 * (size_t)kTorr, 0.0);
    }

    void forbered(double fs_) {
        fs = fs_;
        for (auto& s : pl) { s.ton.forbered(fs); s.tryck.forbered(fs); s.bredd.forbered(fs); s.tak.forbered(fs); s.klipp.forbered(fs); s.band.forbered(fs); s.varme.forbered(fs); s.lugn.forbered(fs); s.dyn.forbered(fs); s.ess.forbered(fs); s.aktivTyp = s.typ.load(); s.vat.satt(s.pa.load() ? 1.0 : 0.0); }
        mat.forbered(fs); lsTorr.forbered(fs); lsMaster.forbered(fs);
        vk = 1.0 - std::exp(-kDel / (fs * 0.008));
        mk = 1.0 - std::exp(-(double)kBlock / (fs * 0.8));
        nollaLjud();
        publicera(0.0);   // mätvärdena ska vara rimliga (tyst) redan innan ljudet har gått en första gång
    }
    double samplingsfrekvens() const { return fs; }

    // tömmer filter, fördröjningar och mätare (t.ex. vid ny låt eller före en rendering)
    void nollaLjud() {
        for (auto& s : pl) { s.ton.nolla(); s.tryck.nolla(); s.bredd.nolla(); s.tak.nolla(); s.klipp.nolla(); s.band.nolla(); s.varme.nolla(); s.lugn.nolla(); s.dyn.nolla(); s.ess.nolla(); }
        std::fill(torr.begin(), torr.end(), 0.0); tw = 0;
        mat.nolla(); lsTorr.nolla(); lsMaster.nolla();
        gA = gB = gR = 1.0;
    }
    void nollaMatare() { nollaM.store(true); }

    // ------------------------------------------------------------------ låten (pekarna ägs av den som anropar)
    void sattLjud(const float* l, const float* r, long long n) { ljL = l; ljR = r ? r : l; ljN = (l && n > 0) ? n : 0; trA.store(0); trB.store(0); lage.store(0); spelar.store(false); slut.store(false); }
    void spela(bool on) { if (on && (lage.load() >= slutLage() || lage.load() < trA.load())) lage.store(trA.load()); if (on) slut.store(false); spelar.store(on && ljN > 0); }
    void sok(long long p) { lage.store(std::max(trA.load(), std::min(p, slutLage()))); slut.store(false); }
    // Utsnitt (trim): uppspelningen håller sig till [a, b), precis som den exporterade filen. b <= a betyder till låtens slut.
    void sattUtsnitt(long long a, long long b) {
        a = std::max(0LL, std::min(a, ljN)); b = (b > a && b < ljN) ? b : 0;
        trA.store(a); trB.store(b);
        const long long p = lage.load(); if (p < a || p > slutLage()) lage.store(a);
    }
    // Toning i uppspelningen av mastern (sekunder): samma kurva som bm::tona lägger på den exporterade filen.
    void sattToning(double inSek, double utSek) { toIn.store(std::max(0.0, inSek) * fs); toUt.store(std::max(0.0, utSek) * fs); }
    long long slutLage() const { const long long b = trB.load(); return b > 0 ? std::min(b, ljN) : ljN; }
    long long position() const { return lage.load(); }
    void sattSlinga(long long a, long long b) { slB.store(0); slA.store(std::max(0LL, a)); slB.store(b > a ? std::min(b, ljN) : 0); }

    // ------------------------------------------------------------------ kedjan
    void sattPlugg(int plats, int typ) {
        if (plats < 0 || plats >= kPlatser || typ < 0 || typ >= kAntalTyper) return;
        const auto& d = pluggDef(typ);
        for (int k = 0; k < kMaxParam; ++k) pl[plats].p[k].store(k < d.antal ? d.p[k].std : 0.0);
        pl[plats].pa.store(true);
        pl[plats].typ.store(typ);
    }
    void sattPa(int plats, bool on) { if (plats >= 0 && plats < kPlatser) pl[plats].pa.store(on); }
    void sattParam(int plats, int i, double v) {
        if (plats < 0 || plats >= kPlatser || i < 0 || i >= kMaxParam) return;
        const auto& d = pluggDef(pl[plats].typ.load());
        if (i < d.antal) v = std::min(d.p[i].max, std::max(d.p[i].min, v));
        pl[plats].p[i].store(v);
    }
    double param(int plats, int i) const { return (plats >= 0 && plats < kPlatser && i >= 0 && i < kMaxParam) ? pl[plats].p[i].load() : 0.0; }
    int typ(int plats) const { return (plats >= 0 && plats < kPlatser) ? pl[plats].typ.load() : 0; }
    bool pa(int plats) const { return plats >= 0 && plats < kPlatser && pl[plats].pa.load(); }
    // ordn[i] = vilken plats som ligger på läge i i kedjan (alla åtta, var och en en gång)
    void sattOrdning(const int* ordn) {
        uint32_t o = 0, sedd = 0;
        for (int i = 0; i < kPlatser; ++i) { const int s = ordn[i] & 7; o |= (uint32_t)s << (3 * i); sedd |= 1u << s; }
        if (sedd == 0xFF) ordning.store(o);
    }
    int platsPa(int lageIKedjan) const { return (int)((ordning.load() >> (3 * (lageIKedjan & 7))) & 7); }
    void lyssnaOriginal(bool on) { original.store(on); }
    // referenslåt: en färdig låt att jämföra med (samma samplingsfrekvens som låten; pekarna ägs av den som anropar).
    // Den spelas från samma ställe som låten (går runt om den är kortare) och går aldrig genom kedjan.
    void sattReferens(const float* l, const float* r, long long n) { refN = 0; refL = l; refR = r ? r : l; refN = (l && n > 0) ? n : 0; }
    void lyssnaReferens(bool on) { referens.store(on); }
    // referensens nivå vid lika ljudstyrka (dB, högst 0): sätts av den som känner allas ljudstyrka
    void sattRefNiva(double db) { refDb.store(std::min(0.0, std::max(-30.0, db))); }
    // match: originalet och mastern spelas lika starkt vid A/B (påverkar aldrig export eller mätare).
    // skillnad = masterns integrerade ljudstyrka minus originalets (LU). NaN = uppskatta medan det spelar.
    void sattMatch(bool on) { match.store(on); }
    void sattMatchSkillnad(double lu) { matchLu.store(lu); }
    int latens() const {
        int d = 0;
        for (const auto& s : pl) { const int t = s.typ.load(); d += t == kTak ? s.tak.latens() : t == kKlipp ? s.klipp.latens() : t == kVarme ? s.varme.latens() : t == kLugn ? s.lugn.latens() : 0; }
        return d;
    }

    // samma inställningar som en annan motor (för export och analys)
    void kopieraInstallningar(const Motor& o) {
        for (int i = 0; i < kPlatser; ++i) {
            for (int k = 0; k < kMaxParam; ++k) pl[i].p[k].store(o.pl[i].p[k].load());
            pl[i].pa.store(o.pl[i].pa.load()); pl[i].typ.store(o.pl[i].typ.load());
        }
        ordning.store(o.ordning.load());
    }

    // ------------------------------------------------------------------ realtid: n sampel ut
    void process(float* ul, float* ur, int n) {
        if (nollaM.exchange(false)) { mat.nolla(); }
        int gjort = 0;
        while (gjort < n) {
            const int m = std::min(kBlock, n - gjort);
            // läs låten
            const long long start = lage.load();
            long long p = start;
            const bool sp = spelar.load() && ljN > 0;
            const long long a = slA.load(), b = slB.load();
            const bool ref = referens.load() && refN > 0;
            const long long u0 = trA.load(), u1 = slutLage();
            // toningen: längderna krymps som i bm::tona om de inte ryms i utsnittet; läget räknas på det som hörs (fördröjt av kedjan)
            double tIn = toIn.load(), tUt = toUt.load();
            const double uL = (double)(u1 - u0);
            if (tIn + tUt > uL && tIn + tUt > 0) { const double k = uL / (tIn + tUt); tIn *= k; tUt *= k; }
            const bool tonar = sp && (tIn >= 1 || tUt >= 1);
            const long long fordr = tonar ? latens() : 0;
            for (int i = 0; i < m; ++i) {
                tg[i] = 1.0f;
                if (sp && p < u1) {
                    if (tonar) {
                        const double x = (double)(p - fordr - u0);
                        if (x < 0) { if (tIn >= 1) tg[i] = 0.0f; }
                        else if (x < tIn) tg[i] = (float)(0.5 - 0.5 * std::cos(kPi * x / tIn));
                        else if (tUt >= 1 && uL - 1 - x < tUt) tg[i] = (float)(0.5 - 0.5 * std::cos(kPi * std::max(0.0, uL - 1 - x) / tUt));
                    }
                    xl[i] = ljL[p]; xr[i] = ljR[p];
                    if (ref) { const long long q = p % refN; rl[i] = refL[q]; rr[i] = refR[q]; }
                    ++p; if (b > a && p >= b) p = a;
                }
                else { xl[i] = 0; xr[i] = 0; rl[i] = 0; rr[i] = 0; }
            }
            if (sp) {
                // har någon sökt under tiden gäller det nya läget (bytet misslyckas då med flit)
                long long forv = start;
                if (lage.compare_exchange_strong(forv, p) && p >= u1) { spelar.store(false); slut.store(true); }
            }
            const int lat = latens();
            for (int i = 0; i < m; ++i) {
                torr[2 * (size_t)tw] = xl[i]; torr[2 * (size_t)tw + 1] = xr[i];
                const int rd = (tw - lat) & (kTorr - 1);
                dl[i] = torr[2 * (size_t)rd]; dr[i] = torr[2 * (size_t)rd + 1];
                tw = (tw + 1) & (kTorr - 1);
            }
            kedja(xl, xr, m);
            for (int i = 0; i < m; ++i) { lsTorr.tick(dl[i], dr[i]); lsMaster.tick(xl[i], xr[i]); }
            // A/B och lika ljudstyrka
            const bool orig = original.load();
            double malA = 1, malB = 1;   // A = mastern, B = originalet
            double skillnad = 0;
            if (match.load()) {
                skillnad = matchLu.load();
                if (std::isnan(skillnad)) {
                    const double a1 = lsMaster.kortvarig(), b1 = lsTorr.kortvarig();
                    skillnad = (a1 > -60 && b1 > -60) ? a1 - b1 : 0.0;
                }
                skillnad = std::min(24.0, std::max(-24.0, skillnad));
                if (skillnad > 0) malA = db2lin(-skillnad); else malB = db2lin(skillnad);
            }
            gA += mk * (malA - gA); gB += mk * (malB - gB);
            gR += mk * ((match.load() ? db2lin(refDb.load()) : 1.0) - gR);
            const double g = ref ? gR : orig ? gB : gA;
            const double* hl = ref ? rl : orig ? dl : xl; const double* hr = ref ? rr : orig ? dr : xr;
            const bool mastern = !ref && !orig;   // toningen hör till mastern (den exporterade filen), inte till originalet eller referensen
            for (int i = 0; i < m; ++i) {
                mat.tick(hl[i], hr[i]);
                const double gi = mastern ? g * tg[i] : g;
                ul[gjort + i] = (float)(hl[i] * gi); ur[gjort + i] = (float)(hr[i] * gi);
            }
            gjort += m;
        }
        publicera(lin2db(referens.load() && refN > 0 ? gR : original.load() ? gB : gA));
    }

    // ------------------------------------------------------------------ utanför realtid: kedjan på givet ljud
    // in får vara null (tystnad), ut får vara null (bara mätning). mata = false: mät inte de här samplen.
    void rendera(const float* il, const float* ir, float* ul, float* ur, int n, bool mata = true) {
        int gjort = 0;
        while (gjort < n) {
            const int m = std::min(kBlock, n - gjort);
            for (int i = 0; i < m; ++i) { xl[i] = il ? il[gjort + i] : 0.0; xr[i] = ir ? ir[gjort + i] : (il ? il[gjort + i] : 0.0); }
            kedja(xl, xr, m);
            for (int i = 0; i < m; ++i) {
                if (mata) mat.tick(xl[i], xr[i]);
                if (ul) ul[gjort + i] = (float)xl[i];
                if (ur) ur[gjort + i] = (float)xr[i];
            }
            gjort += m;
        }
    }

    // det som en plugg gör just nu, per frekvens (dB i 96 band, 20 Hz – 20 kHz): LUGN:s dämpning, DYN:s kurva. Annars nollor.
    void bild(int plats, float* ut) const {
        for (int b = 0; b < Lugn::kVisa; ++b) ut[b] = 0;
        if (plats < 0 || plats >= kPlatser) return;
        const Plats& s = pl[plats];
        if (s.aktivTyp == kLugn) { const float* v = s.lugn.bild(); for (int b = 0; b < Lugn::kVisa; ++b) ut[b] = v[b]; }
        else if (s.aktivTyp == kDyn && s.pa.load()) s.dyn.bild(ut);
    }
    void matvarden(double* ut) const { for (int i = 0; i < mAntal; ++i) ut[i] = mv[i].load(); }
    Matare mat;

private:
    struct Plats {
        std::atomic<int> typ {0};
        std::atomic<bool> pa {true};
        std::atomic<double> p[kMaxParam];
        int aktivTyp = 0;
        Glid vat;            // 0 = förbi, 1 = på (glider, så att av/på inte knäpper)
        Ton ton; Tryck tryck; Bredd bredd; Tak tak; Klipp klipp; Band band; Varme varme; Lugn lugn; Dyn dyn; Ess ess;
    };
    static uint32_t standardOrdning() { uint32_t o = 0; for (int i = 0; i < kPlatser; ++i) o |= (uint32_t)i << (3 * i); return o; }

    void kedja(double* l, double* r, int n) {
        const uint32_t o = ordning.load();
        for (int k = 0; k < kPlatser; ++k) {
            Plats& s = pl[(o >> (3 * k)) & 7];
            const int t = s.typ.load();
            if (t != s.aktivTyp) {
                s.aktivTyp = t;
                if (t == kTon) s.ton.forbered(fs); else if (t == kTryck) s.tryck.forbered(fs); else if (t == kBredd) s.bredd.forbered(fs); else if (t == kTak) s.tak.forbered(fs);
                else if (t == kKlipp) s.klipp.forbered(fs); else if (t == kBand) s.band.forbered(fs); else if (t == kVarme) s.varme.forbered(fs);
                else if (t == kLugn) s.lugn.forbered(fs); else if (t == kDyn) s.dyn.forbered(fs); else if (t == kEss) s.ess.forbered(fs);
                s.vat.satt(s.pa.load() ? 1.0 : 0.0);
            }
            if (t == kTom) continue;
            double p[kMaxParam];
            for (int i = 0; i < kMaxParam; ++i) p[i] = s.p[i].load();
            const bool on = s.pa.load();
            if (t == kTak) { s.tak.kor(l, r, n, p, on); continue; }
            if (t == kKlipp) { s.klipp.kor(l, r, n, p, on); continue; }
            if (t == kVarme) { s.varme.kor(l, r, n, p, on); continue; }
            if (t == kLugn) { s.lugn.kor(l, r, n, p, on); continue; }
            if (!on && s.vat.v <= 0.0) { s.vat.mal = 0.0; continue; }
            for (int i = 0; i < n; ++i) { yl[i] = l[i]; yr[i] = r[i]; }
            if (t == kTon) s.ton.kor(yl, yr, n, p); else if (t == kTryck) s.tryck.kor(yl, yr, n, p); else if (t == kBand) s.band.kor(yl, yr, n, p); else if (t == kDyn) s.dyn.kor(yl, yr, n, p); else if (t == kEss) s.ess.kor(yl, yr, n, p); else s.bredd.kor(yl, yr, n, p);
            for (int i = 0; i < n; i += kDel) {
                double w = s.vat.v;
                s.vat.steg(on ? 1.0 : 0.0, vk);
                if (!on && s.vat.v < 1e-4) s.vat.satt(0.0);
                const int e = std::min(n, i + kDel);
                const double steg = (s.vat.v - w) / (e - i);     // övergången glider sampel för sampel
                for (int j = i; j < e; ++j) { w += steg; l[j] += w * (yl[j] - l[j]); r[j] += w * (yr[j] - r[j]); }
            }
            if (!on && s.vat.v <= 0.0) { if (t == kTon) s.ton.nolla(); else if (t == kTryck) s.tryck.nolla(); else if (t == kBand) s.band.nolla(); else if (t == kDyn) s.dyn.nolla(); else if (t == kEss) s.ess.nolla(); else s.bredd.nolla(); }
        }
    }

    void publicera(double matchDb) {
        mv[mLage].store((double)lage.load()); mv[mSpelar].store(spelar.load() ? 1.0 : 0.0);
        mv[mMom].store(mat.ls.momentan()); mv[mKort].store(mat.ls.kortvarig()); mv[mInt].store(mat.ls.integrerad()); mv[mLra].store(mat.ls.lra());
        mv[mTp].store(lin2db(mat.tpNu)); mv[mTpMax].store(lin2db(mat.tpMax)); mv[mPkL].store(lin2db(mat.pkL)); mv[mPkR].store(lin2db(mat.pkR));
        mv[mKorr].store(mat.korrelation()); mv[mMatch].store(matchDb); mv[mLatens].store((double)latens()); mv[mKlipp].store((double)mat.klipp);
        mv[mSlut].store(slut.load() ? 1.0 : 0.0); mv[mKortFull].store(mat.ls.kortFull() ? 1.0 : 0.0);
        for (int i = 0; i < kPlatser; ++i) {
            Plats& s = pl[i];
            double g = 0;
            if (s.aktivTyp == kTryck) g = s.pa.load() ? s.tryck.tagGr() : 0.0; else if (s.aktivTyp == kTak) g = s.tak.tagGr();
            else if (s.aktivTyp == kKlipp) g = s.klipp.tagGr(); else if (s.aktivTyp == kBand) g = s.pa.load() ? s.band.tagGr() : 0.0;
            else if (s.aktivTyp == kLugn) g = s.lugn.tagGr(); else if (s.aktivTyp == kDyn) g = s.pa.load() ? s.dyn.tagGr() : 0.0; else if (s.aktivTyp == kEss) g = s.pa.load() ? s.ess.tagGr() : 0.0;
            mv[mGr + i].store(g);
        }
    }

    static constexpr int kTorr = 65536;   // räcker för åtta pluggar med fördröjning, också vid 192 kHz (LUGN: 8192 sampel där)
    double fs = 48000;
    Plats pl[kPlatser];
    std::atomic<uint32_t> ordning {0};
    const float* ljL = nullptr; const float* ljR = nullptr; long long ljN = 0;
    std::atomic<long long> lage {0}, slA {0}, slB {0}, trA {0}, trB {0};
    std::atomic<double> toIn {0.0}, toUt {0.0};
    float tg[kBlock];
    static constexpr double kPi = 3.14159265358979323846;
    std::atomic<bool> spelar {false}, slut {false}, original {false}, referens {false}, match {false}, nollaM {false};
    const float* refL = nullptr; const float* refR = nullptr; long long refN = 0;
    std::atomic<double> refDb {0.0};
    std::atomic<double> matchLu {std::numeric_limits<double>::quiet_NaN()};
    double xl[kBlock], xr[kBlock], yl[kBlock], yr[kBlock], dl[kBlock], dr[kBlock], rl[kBlock], rr[kBlock];
    std::vector<double> torr; int tw = 0;
    Ljudstyrka lsTorr, lsMaster;
    double vk = 0.1, mk = 0.01, gA = 1, gB = 1, gR = 1;
    std::atomic<double> mv[mAntal];
};

// ---------------------------------------------------------------------------------------- hela låten utanför realtid
// Kör kedjan över hela låten i steg (så att den som anropar kan visa hur långt det har gått och avbryta).
// Kedjans fördröjning tas bort, så att resultatet ligger exakt i takt med originalet och är lika långt.
class Offline {
public:
    Motor m;
    void start(const float* l, const float* r, long long n, float* utL, float* utR) {
        il = l; ir = r ? r : l; N = n; ul = utL; ur = utR; i = 0; lat = m.latens();
        tb = nullptr; tw = 0; snittPa = false;
        m.nollaLjud();
    }
    // bearbetar högst 'max' sampel; ger hur många som är klara av totalt()
    long long steg(long long max) {
        float sl[Motor::kBlock], sr[Motor::kBlock];
        long long kvar = std::min(max, totalt() - i);
        while (kvar > 0) {
            const int c = (int)std::min<long long>(Motor::kBlock, kvar);
            // in: låten, sedan tystnad medan fördröjningen töms
            const long long inKvar = N - i;
            const float* a = nullptr; const float* b = nullptr;
            float tl[Motor::kBlock], tr[Motor::kBlock];
            if (inKvar >= c) { a = il + i; b = ir + i; }
            else if (inKvar > 0) { for (int k = 0; k < c; ++k) { tl[k] = k < inKvar ? il[i + k] : 0.0f; tr[k] = k < inKvar ? ir[i + k] : 0.0f; } a = tl; b = tr; }
            // de första 'lat' samplen ut är bara fördröjningen: de mäts inte och skrivs inte
            if (i >= lat) {
                m.rendera(a, b, sl, sr, c, true);
                ut(i - lat, sl, sr, c);
            } else {
                const int forst = (int)std::min<long long>(c, lat - i);   // dela blocket vid gränsen
                m.rendera(a, b, nullptr, nullptr, forst, false);
                if (c > forst) {
                    m.rendera(a ? a + forst : nullptr, b ? b + forst : nullptr, sl, sr, c - forst, true);
                    ut(0, sl, sr, c - forst);
                }
            }
            i += c; kvar -= c;
        }
        return i;
    }
    // vågformens översikt av det som kommer ut: min och max per kolumn (mono), W kolumner i buf (2*W värden).
    // Anropas efter start(); buf ägs av den som anropar.
    void sattToppar(float* buf, int W) { tb = buf; tw = buf ? W : 0; for (int k = 0; k < tw; ++k) { tb[2 * k] = 1.0f; tb[2 * k + 1] = -1.0f; } }
    // låtens genomsnittliga spektrum (hela låten), i samma 96 band och med samma skala som spektrumet på skärmen.
    // Slås på efter start(); läses med snitt() när körningen är klar.
    void sattSnitt(bool on) { snittPa = on; snittN = 0; snittR = 0; for (double& v : snittE) v = 0; }
    void snitt(float* ut) const { for (int b = 0; b < Matare::kBand; ++b) ut[b] = (float)(snittN ? Matare::bandDb(snittE[b] / snittN, b) : kTyst); }
    long long totalt() const { return N + lat; }
    bool klar() const { return i >= totalt(); }
private:
    void ut(long long pos, const float* sl, const float* sr, int c) {
        if (ul) for (int k = 0; k < c; ++k) { ul[pos + k] = sl[k]; ur[pos + k] = sr[k]; }
        if (snittPa) { snittR += c; if (snittR >= Matare::kFft / 2) { snittR = 0; double e[Matare::kBand]; m.mat.rutaBand(e); for (int b = 0; b < Matare::kBand; ++b) snittE[b] += e[b]; ++snittN; } }
        if (tw > 0) for (int k = 0; k < c; ++k) {
            const int x = (int)std::min<long long>(tw - 1, (pos + k) * tw / std::max(1LL, N));
            const float v = 0.5f * (sl[k] + sr[k]);
            if (v < tb[2 * x]) tb[2 * x] = v;
            if (v > tb[2 * x + 1]) tb[2 * x + 1] = v;
        }
    }
    float* tb = nullptr; int tw = 0;
    bool snittPa = false; int snittN = 0, snittR = 0; double snittE[Matare::kBand] = {};
    const float* il = nullptr; const float* ir = nullptr; float* ul = nullptr; float* ur = nullptr;
    long long N = 0, i = 0; int lat = 0;
};

// ---------------------------------------------------------------------------------------- omsampling vid export
// Byter samplingsfrekvens på en hel låt (t.ex. 48 -> 44,1 kHz) med ett långt fönstrat sinc-filter (Kaiser, ca 110 dB
// spärrdämpning, 96 nollgenomgångar åt varje håll). Passbandet går till ungefär 20 kHz vid 44,1 kHz. Görs FÖRE kedjan,
// så att limitern arbetar i den frekvens filen får och taket för toppar gäller även efter omsamplingen.
class Omsamplare {
public:
    static constexpr int kNoll = 96, kUppl = 512;
    Omsamplare() {
        tabell.resize((size_t)kNoll * kUppl + 2);
        const double beta = 0.1102 * (110.0 - 8.7);
        auto i0 = [](double x) { double s = 1, t = 1; for (int k = 1; k < 60; ++k) { t *= (x / (2.0 * k)) * (x / (2.0 * k)); s += t; if (t < 1e-18 * s) break; } return s; };
        const double i0b = i0(beta);
        for (size_t i = 0; i < tabell.size(); ++i) {
            const double v = (double)i / kUppl, r = std::min(1.0, v / kNoll);
            const double sinc = v < 1e-12 ? 1.0 : std::sin(kPi * v) / (kPi * v);
            tabell[i] = sinc * i0(beta * std::sqrt(std::max(0.0, 1.0 - r * r))) / i0b;
        }
    }
    static long long langd(long long n, double fsIn, double fsUt) { return std::max<long long>(1, (long long)std::llround((double)n * fsUt / fsIn)); }
    // räknar ut[fran .. till) av den omsamplade signalen (så att anroparen kan visa förlopp och avbryta mellan bitarna)
    void bit(const float* in, long long n, double fsIn, double fsUt, float* ut, long long fran, long long till) const {
        // gränsfrekvensen läggs en halv övergångsbredd under den lägsta Nyquist-frekvensen, så att spärrbandet börjar där
        const double lagst = std::min(fsIn, fsUt);
        const double fc = 0.5 * lagst * (1.0 - 0.5 * 7.1 / kNoll);          // övergången är ca 7,1/kNoll av gränsfrekvensen
        const double s = 2.0 * fc / fsIn;                                   // sinc-ens skala i insampel
        const double halv = kNoll / s;                                      // filtrets halva bredd i insampel
        const double steg = fsIn / fsUt;
        for (long long j = fran; j < till; ++j) {
            const double t = (double)j * steg;
            long long a = (long long)std::ceil(t - halv), b = (long long)std::floor(t + halv);
            if (a < 0) a = 0;
            if (b > n - 1) b = n - 1;
            double sum = 0;
            for (long long i = a; i <= b; ++i) {
                const double v = std::abs((double)i - t) * s * kUppl;
                const size_t k = (size_t)v;
                const double fr = v - (double)k;
                sum += (double)in[i] * (tabell[k] + fr * (tabell[k + 1] - tabell[k]));
            }
            ut[j] = (float)(sum * s);
        }
    }
private:
    std::vector<double> tabell;
};

// ---------------------------------------------------------------------------------------- toning vid export
// Tonar in början och ut slutet av den färdiga mastern (mjuk S-kurva, halv cosinus). Längderna är i sekunder;
// 0 = ingen toning. In- och uttoning får tillsammans aldrig bli längre än låten: då kortas båda lika mycket.
inline void tona(float* l, float* r, long long n, double fs, double inSek, double utSek) {
    if (n <= 0 || fs <= 0) return;
    long long a = (long long)(std::max(0.0, inSek) * fs + 0.5), b = (long long)(std::max(0.0, utSek) * fs + 0.5);
    if (a + b > n) { const double k = (double)n / (double)(a + b); a = (long long)(a * k); b = (long long)(b * k); }
    const double pi = 3.14159265358979323846;
    for (long long i = 0; i < a; ++i) { const float g = (float)(0.5 - 0.5 * std::cos(pi * (double)i / (double)a)); l[i] *= g; r[i] *= g; }
    for (long long i = 0; i < b; ++i) { const float g = (float)(0.5 - 0.5 * std::cos(pi * (double)i / (double)b)); l[n - 1 - i] *= g; r[n - 1 - i] *= g; }
}

// ---------------------------------------------------------------------------------------- 16 bitar med dither
// TPDF-dither (triangelfördelat brus, ±1 steg) och avrundning till 16-bitarssteg. Resultatet är flyttal på rutnätet.
inline void ditra16(float* x, long long n, uint32_t& tillstand) {
    auto slump = [&]() { tillstand = tillstand * 1664525u + 1013904223u; return (double)(tillstand >> 8) / 16777216.0; };
    for (long long i = 0; i < n; ++i) {
        const double d = slump() - slump();
        double v = std::floor((double)x[i] * 32768.0 + d + 0.5);
        v = std::min(32767.0, std::max(-32768.0, v));
        x[i] = (float)(v / 32768.0);
    }
}

}}  // namespace
