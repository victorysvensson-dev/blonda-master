// BLONDA MASTER – AUTO: automatisk mastring mot ett mål (integrerad ljudstyrka och tak för sann topp).
// 1. Lyssnar igenom låten: ljudstyrka, sann topp, klangbalans i fem band, och hur mycket bas som ligger i sidorna.
// 2. Ställer en kedja: TON (försiktig klangkorrigering), TRYCK (bara om låten är mycket mer dynamisk än målet
//    tillåter), BREDD (mono i basen, bara om det behövs) och TAK. Sticker diskanten ut (vasst, skarpa toppar
//    i 2–10 kHz) läggs RESONANCE in efter TON och dämpar det som sticker ut, bara när det gör det.
// 3. Kör hela låten genom kedjan och justerar nivån tills ljudstyrkan träffar målet (högst fem varv).
// Resultatet är en vanlig kedja: en utgångspunkt som man sedan justerar för hand.
// Körs i steg (som Offline), så att den som anropar kan visa hur långt det har gått och avbryta.
#pragma once
#include "master_core.h"

namespace blonda { namespace master {

class Auto {
public:
    static constexpr int kPlatser = 6;   // TON, LUGN, TRYCK, BREDD, KLIPP, TAK i den ordningen (typ 0 = används inte)
    enum { pTon, pLugn, pTryck, pBredd, pKlipp, pTak };
    struct Resultat {
        double lufsIn = kTyst, tpIn = kTyst, lufsUt = kTyst, tpUt = kTyst, lraUt = 0;
        double vasst = 0;                // hur mycket diskanten sticker ut (dB; under ca 1 = inget att göra)
        int flagga = 0;                  // 0 = målet nått, 1 = stannade före målet (annars krossas dynamiken), 2 = nivåratten i botten/toppen
        int typ[kPlatser] = {0, 0, 0, 0, 0, 0};
        double p[kPlatser][kMaxParam] = {};
    };
    Resultat res;

    void start(const float* l, const float* r, long long n, double fs_, double malLufs, double takDb) {
        il = l; ir = r ? r : l; N = n; fs = fs_; mal = malLufs; tak = std::min(0.0, std::max(-3.0, takDb));
        res = Resultat {};
        accM.assign(kFft / 2, 0.0); accS.assign(kFft / 2, 0.0);
        bm.assign(kFft, 0.0f); bs.assign(kFft, 0.0f); re.assign(kFft, 0.0f); im.assign(kFft, 0.0f);
        bn = 0; pos = 0; varv = 0; fas = kAnalys;
        off.m.forbered(fs);
        for (int i = 0; i < Motor::kPlatser; ++i) off.m.sattPlugg(i, kTom);
        off.start(il, ir, N, nullptr, nullptr);
    }
    bool klar() const { return fas == kKlar; }

    // bearbetar högst 'max' sampel; ger hur långt det har gått, 0–1
    double steg(long long max) {
        if (fas == kKlar || N <= 0) { fas = kKlar; return 1.0; }
        if (fas == kAnalys) {
            const long long a = pos, b = std::min(N, pos + max);
            for (long long i = a; i < b; ++i) {
                bm[(size_t)bn] = 0.5f * (il[i] + ir[i]); bs[(size_t)bn] = 0.5f * (il[i] - ir[i]);
                if (++bn == kFft) { samla(bm, accM); samla(bs, accS); bn = 0; }
            }
            pos = b;
            off.steg(max);
            if (off.klar()) {
                res.lufsIn = off.m.mat.ls.integrerad(); res.tpIn = lin2db(off.m.mat.tpMax);
                if (!(res.lufsIn > -70.0)) { fas = kKlar; res.flagga = 2; return 1.0; }   // tyst fil: inget att göra
                stallKedja();
                nyttVarv();
                return 0.2;
            }
            return 0.2 * (double)off.steg(0) / (double)std::max(1LL, off.totalt());
        }
        // fas kVarv: hela låten genom kedjan
        const double gjort = (double)off.steg(max) / (double)std::max(1LL, off.totalt());
        if (off.klar()) {
            res.lufsUt = off.m.mat.ls.integrerad(); res.tpUt = lin2db(off.m.mat.tpMax); res.lraUt = off.m.mat.ls.lra();
            const double felet = mal - res.lufsUt;
            const bool nara = std::abs(felet) <= 0.08;
            // går det inte längre? (under 7 LU mellan topp och ljudstyrka är dynamiken redan hårt pressad)
            const bool krossas = felet > 0.15 && (res.tpUt - res.lufsUt) < 7.0;
            if (nara) { res.flagga = 0; fas = kKlar; return 1.0; }
            if (krossas || varv >= kMaxVarv) { res.flagga = 1; fas = kKlar; return 1.0; }
            const double forr = niva;
            niva = std::min(18.0, std::max(-12.0, niva + felet));
            if (!(niva < forr || niva > forr)) { res.flagga = 2; fas = kKlar; return 1.0; }   // ratten står redan i ändläget
            skrivNiva();
            nyttVarv();
            return std::min(0.99, 0.2 + 0.8 * (varv - 1) / (double)kMaxVarv);
        }
        return std::min(0.99, 0.2 + 0.8 * ((varv - 1) + gjort) / (double)kMaxVarv);
    }

private:
    enum { kAnalys, kVarv, kKlar };
    static constexpr int kFft = 4096, kMaxVarv = 5;

    void samla(std::vector<float>& x, std::vector<double>& acc) {
        for (int i = 0; i < kFft; ++i) { re[(size_t)i] = x[(size_t)i] * (float)(0.5 - 0.5 * std::cos(2 * kPi * i / (kFft - 1))); im[(size_t)i] = 0; }
        fft.kor(re.data(), im.data());
        for (int i = 0; i < kFft / 2; ++i) acc[(size_t)i] += (double)re[(size_t)i] * re[(size_t)i] + (double)im[(size_t)i] * im[(size_t)i];
    }
    double effekt(const std::vector<double>& acc, double f0, double f1) const {
        const int i0 = std::max(1, (int)(f0 * kFft / fs)), i1 = std::min(kFft / 2 - 1, (int)(f1 * kFft / fs));
        double s = 0; for (int i = i0; i <= i1; ++i) s += acc[(size_t)i];
        return s;
    }
    // bandets nivå i dB per oktav
    double bandDb(double f0, double f1) const { const double e = effekt(accM, f0, f1); return (e > 1e-30 ? 10.0 * std::log10(e) : -300.0) - 10.0 * std::log10(std::log2(f1 / f0)); }

    void stallKedja() {
        static const int typer[kPlatser] = {kTon, kLugn, kTryck, kBredd, kKlipp, kTak};
        for (int s = 0; s < kPlatser; ++s) {
            const int t = typer[s]; const PluggDef& d = pluggDef(t);
            for (int i = 0; i < kMaxParam; ++i) res.p[s][i] = i < d.antal ? d.p[i].std : 0.0;
        }
        // ---- TON: klangbalansen mot en typisk färdig master (dB per oktav, relativt mellanregistret)
        static const double kant[5][2] = {{40, 120}, {150, 500}, {500, 2000}, {2000, 6000}, {6000, 16000}};
        static const double onskat[5] = {6.5, 2.1, 0.0, -16.7, -15.3};   // medianen av 45 färdiga mastrar i 16 stilar (dec 2026)
        double d[5], medel = 0;
        const double f1max = fs * 0.45;
        for (int b = 0; b < 5; ++b) d[b] = bandDb(kant[b][0], std::min(kant[b][1], f1max)) - onskat[b];
        for (int b = 1; b <= 3; ++b) medel += d[b] / 3.0;
        // Stilarna skiljer sig mycket (en sömnlåt är 15 dB mörkare än en klubblåt), så klangen rättas bara lite och bara
        // när avvikelsen ser ut som ett fel och inte som en stil: inget under 4 dB, mest (1 dB) vid 7 dB, och inget
        // över 10 dB – så långt från det vanliga är det ett val, inte ett misstag.
        auto ratta = [&](int b) { const double a = d[b] - medel, x = std::abs(a); if (x < 4.0 || x > 10.0) return 0.0; const double k = x <= 7.0 ? (x - 4.0) / 3.0 : (10.0 - x) / 3.0; return a > 0 ? -k : k; };
        res.typ[pTon] = kTon;
        double* t = res.p[pTon];
        t[0] = 25;                                   // low cut 25 Hz
        t[1] = 100; t[2] = ratta(0);                 // låg hylla
        t[3] = 300; t[4] = ratta(1); t[5] = 0.8;     // klocka 1: nedre mellanregistret
        t[9] = 3500; t[10] = ratta(3); t[11] = 0.8;  // klocka 3: övre mellanregistret
        t[12] = 9000; t[13] = ratta(4);              // hög hylla
        if (mal < -16.0) { t[10] = std::min(0.0, t[10]); t[13] = std::min(0.0, t[13]); }   // lugn/sömnmusik görs aldrig ljusare
        // ---- RESONANCE: tar ner det vassa. Två mått på låtens medelspektrum i 2–10 kHz:
        //  toppar = hur mycket smala toppar står över sin omgivning (medel av det som sticker upp, dB)
        //  overskott = hur mycket övre mellanregistret (2–6 kHz) ligger över en normal klangbalans (dB)
        {
            const double f0 = 2000.0, f1 = std::min(10000.0, f1max);
            double sum = 0, storst = 0; int antal = 0;
            auto medelDb = [&](double fa, double fb) { const int i0 = std::max(1, (int)(fa * kFft / fs)), i1 = std::max(i0, std::min(kFft / 2 - 1, (int)(fb * kFft / fs))); double e = 0; for (int i = i0; i <= i1; ++i) e += accM[(size_t)i]; e /= (i1 - i0 + 1); return e > 1e-30 ? 10.0 * std::log10(e) : -300.0; };
            for (double f = f0; f < f1; f *= std::pow(2.0, 1.0 / 12.0)) {
                const double smal = medelDb(f * std::pow(2.0, -1.0 / 24.0), f * std::pow(2.0, 1.0 / 24.0));
                const double bred = medelDb(f * std::pow(2.0, -0.5), f * std::pow(2.0, 0.5));
                const double upp = std::max(0.0, smal - bred - 1.0);   // 1 dB räknas som vanlig ojämnhet
                sum += upp; storst = std::max(storst, upp); ++antal;
            }
            const double toppar = antal ? sum / antal : 0.0;
            const double overskott = std::max(0.0, d[3] - medel - 2.0);
            res.vasst = 4.0 * toppar + 0.25 * std::max(0.0, storst - 2.0) + std::min(1.0, 0.2 * overskott);   // en ljus stil är inte vass: överskottet väger lätt   // många små toppar, en stor, eller för mycket övre mellanregister
            if (res.vasst >= 0.4 && f1 > f0 * 1.5) {   // 0,4: ungefär varannan färdig master i mätningen
                res.typ[pLugn] = kLugn;
                double* q = res.p[pLugn];
                q[0] = std::min(60.0, 15.0 + 15.0 * res.vasst);   // djup: försiktigt, pluggen dämpar ändå bara det som sticker ut
                q[4] = 1500; q[5] = std::min(12000.0, f1max);     // bara där det vassa sitter
            }
        }
        // ---- TRYCK: alltid lite lim (1,5:1 strax över låtens medelnivå, ungefär 1–2 dB på de starka partierna).
        // Är låten mycket mer dynamisk än målet ger plats för tar den i mer. Sömnmusik får den lättaste handen.
        const double over = (res.tpIn - res.lufsIn) - (tak - mal);
        {
            res.typ[pTryck] = kTryck;
            double* c = res.p[pTryck];
            const bool lugn = mal < -16.0;
            c[0] = std::min(0.0, std::max(-40.0, res.lufsIn + (over > 3.0 ? 3.0 : 5.0)));
            c[1] = over > 3.0 ? std::min(2.5, 1.5 + 0.12 * (over - 3.0)) : (lugn ? 1.3 : 1.5);
            c[2] = 30; c[3] = 200; c[4] = 8; c[5] = 0; c[6] = 100; c[7] = 80;
        }
        // ---- BREDD: mono i basen om sidorna har mycket bas (ger problem på vinyl, klubb och små högtalare)
        const double em = effekt(accM, 30, 120), es = effekt(accS, 30, 120);
        if (em > 1e-30 && es > em * 0.01) { res.typ[pBredd] = kBredd; res.p[pBredd][0] = 100; res.p[pBredd][1] = 110; }   // sidan över -20 dB mot mitten
        // ---- TAK och nivån
        res.typ[pTak] = kTak;
        res.p[pTak][1] = tak; res.p[pTak][2] = 100;
        niva = std::min(18.0, std::max(-12.0, mal - res.lufsIn));
        // ---- KLIPP: måste limitern ta mer än 3 dB av topparna tar en mjuk clipper hand om hälften först (högst 3 dB)
        klippIn = 0;
        const double skava = niva + res.tpIn - tak;
        if (skava > 3.0) {
            const double tar = std::min(3.0, skava / 2.0), c = -1.0;
            klippIn = std::min(12.0, std::max(0.0, c + tar - res.tpIn));
            if (klippIn + res.tpIn - c > 0.5) { res.typ[pKlipp] = kKlipp; res.p[pKlipp][0] = klippIn; res.p[pKlipp][1] = c; res.p[pKlipp][2] = 50; } else klippIn = 0;
        }
        skrivNiva();
    }
    // nivån: uppåt med TAK:s förstärkning, nedåt med TON:s utnivå
    void skrivNiva() { const double rest = niva - klippIn; res.p[pTak][0] = std::max(0.0, rest); res.p[pTon][14] = std::min(0.0, rest); }   // clipperns drivning är redan en del av nivån

    void nyttVarv() {
        ++varv; fas = kVarv;
        off.m.forbered(fs);
        for (int i = 0; i < Motor::kPlatser; ++i) {
            off.m.sattPlugg(i, i < kPlatser ? res.typ[i] : kTom);
            if (i < kPlatser && res.typ[i]) for (int k = 0; k < kMaxParam; ++k) off.m.sattParam(i, k, res.p[i][k]);
        }
        off.start(il, ir, N, nullptr, nullptr);
    }

    const float* il = nullptr; const float* ir = nullptr; long long N = 0, pos = 0;
    double fs = 48000, mal = -14, tak = -1, niva = 0, klippIn = 0;
    int fas = kKlar, varv = 0, bn = 0;
    Offline off;
    Fft fft {kFft};
    std::vector<double> accM, accS;
    std::vector<float> bm, bs, re, im;
};

}}  // namespace
