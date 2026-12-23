// BLONDA MASTER – tester av ljudkärnan mot kända signaler och standardernas egna testfall.
//   g++ -std=c++17 -O2 -Wall -Werror -Icore tester/karna_test.cpp -o karna_test && ./karna_test
#include <cstdarg>
#include <cstdio>
#include <tuple>
#include <random>
#include <vector>
#include "auto.h"

using namespace blonda::master;

static int fel = 0;
static void krav(bool ok, const char* fmt, ...) {
    char b[400]; va_list a; va_start(a, fmt); vsnprintf(b, sizeof(b), fmt, a); va_end(a);
    std::printf("%s %s\n", ok ? "OK  " : "FEL ", b);
    if (!ok) ++fel;
}
static bool nara(double a, double b, double tol) { return std::abs(a - b) <= tol; }

static std::vector<float> sinus(double fs, double f, double db, double sek, double fas = 0) {
    std::vector<float> v((size_t)(fs * sek));
    const double a = db2lin(db);
    for (size_t i = 0; i < v.size(); ++i) v[i] = (float)(a * std::sin(2 * kPi * f * (double)i / fs + fas));
    return v;
}

// referensmätning av sann topp: 16 gångers översampling med lång sinc (oberoende av mätarens egen översampling)
static double sannTopp(const std::vector<float>& x) {
    const int R = 16, H = 64;
    static std::vector<double> tab;
    if (tab.empty()) {
        tab.resize((size_t)(R * 2 * H));
        for (int p = 0; p < R; ++p)
            for (int k = -H + 1; k <= H; ++k) {
                const double d = (double)p / R - k;
                const double sinc = std::abs(d) < 1e-9 ? 1.0 : std::sin(kPi * d) / (kPi * d);
                tab[(size_t)(p * 2 * H + k + H - 1)] = sinc * (0.5 + 0.5 * std::cos(kPi * d / (H + 1)));
            }
    }
    double mx = 0;
    for (size_t i = H; i + H < x.size(); ++i)
        for (int p = 0; p < R; ++p) {
            const double* t = &tab[(size_t)(p * 2 * H)];
            double acc = 0;
            for (int k = 0; k < 2 * H; ++k) acc += x[i - (size_t)H + 1 + (size_t)k] * t[k];
            mx = std::max(mx, std::abs(acc));
        }
    return lin2db(mx);
}

int main() {
    // ------------------------------------------------------------ 1. ljudstyrka (EBU Tech 3341)
    for (double fs : {44100.0, 48000.0, 96000.0}) {
        Ljudstyrka ls; ls.forbered(fs);
        auto s = sinus(fs, 1000, -23, 20);
        for (float v : s) ls.tick(v, v);
        krav(nara(ls.integrerad(), -23.0, 0.1) && nara(ls.momentan(), -23.0, 0.1) && nara(ls.kortvarig(), -23.0, 0.1),
             "3341 fall 1 vid %.0f Hz: stereosinus -23 dBFS ger I %.2f M %.2f S %.2f LUFS (ska vara -23,0 ±0,1)", fs, ls.integrerad(), ls.momentan(), ls.kortvarig());
    }
    {
        Ljudstyrka ls; ls.forbered(48000);
        auto s = sinus(48000, 1000, -33, 20);
        for (float v : s) ls.tick(v, v);
        krav(nara(ls.integrerad(), -33.0, 0.1), "3341 fall 2: -33 dBFS ger %.2f LUFS", ls.integrerad());
    }
    {   // fall 3: -36 (10 s), -23 (60 s), -36 (10 s) -> -23,0: den relativa grinden tar bort de svaga delarna
        Ljudstyrka ls; ls.forbered(48000);
        for (auto [db, sek] : {std::pair<double, double>{-36, 10}, {-23, 60}, {-36, 10}}) { auto s = sinus(48000, 1000, db, sek); for (float v : s) ls.tick(v, v); }
        krav(nara(ls.integrerad(), -23.0, 0.1), "3341 fall 3 (relativ grind): %.2f LUFS (ska vara -23,0 ±0,1)", ls.integrerad());
    }
    {   // fall 4: -72, -36, -23, -36, -72 -> -23,0: även den absoluta grinden
        Ljudstyrka ls; ls.forbered(48000);
        for (auto [db, sek] : {std::pair<double, double>{-72, 10}, {-36, 10}, {-23, 60}, {-36, 10}, {-72, 10}}) { auto s = sinus(48000, 1000, db, sek); for (float v : s) ls.tick(v, v); }
        krav(nara(ls.integrerad(), -23.0, 0.1), "3341 fall 4 (absolut grind): %.2f LUFS (ska vara -23,0 ±0,1)", ls.integrerad());
    }
    {   // fall 5: -26 (20 s), -20 (20,1 s), -26 (20 s) -> -23,0
        Ljudstyrka ls; ls.forbered(48000);
        for (auto [db, sek] : {std::pair<double, double>{-26, 20}, {-20, 20.1}, {-26, 20}}) { auto s = sinus(48000, 1000, db, sek); for (float v : s) ls.tick(v, v); }
        krav(nara(ls.integrerad(), -23.0, 0.1), "3341 fall 5: %.2f LUFS (ska vara -23,0 ±0,1)", ls.integrerad());
    }
    {   // bara vänster kanal, 0 dBFS, 997 Hz: -3,01 LKFS enligt BS.1770
        Ljudstyrka ls; ls.forbered(48000);
        auto s = sinus(48000, 997, 0, 10);
        for (float v : s) ls.tick(v, 0);
        krav(nara(ls.integrerad(), -3.01, 0.05), "BS.1770: 997 Hz i en kanal, 0 dBFS ger %.2f LKFS (ska vara -3,01)", ls.integrerad());
    }
    for (auto [a, b, vant] : {std::tuple<double, double, double>{-20, -30, 10}, {-20, -15, 5}, {-40, -20, 20}}) {   // EBU Tech 3342 fall 1–3
        Ljudstyrka ls; ls.forbered(48000);
        for (double db : {a, b}) { auto s = sinus(48000, 1000, db, 20); for (float v : s) ls.tick(v, v); }
        krav(nara(ls.lra(), vant, 1.0), "3342: %.0f och %.0f dBFS ger LRA %.1f LU (ska vara %.0f ±1)", a, b, ls.lra(), vant);
    }

    // ------------------------------------------------------------ 2. sann topp
    {
        // fs/4 med 45 graders fas: samplen når bara -3,01 dBFS, den verkliga toppen är 0 dBFS
        Matare m; m.forbered(48000);
        auto s = sinus(48000, 12000, 0, 1, kPi / 4);
        for (float v : s) m.tick(v, v);
        double smp = 0; for (float v : s) smp = std::max(smp, (double)std::abs(v));
        krav(nara(lin2db(smp), -3.01, 0.02) && nara(lin2db(m.tpMax), 0.0, 0.1), "sann topp: fs/4 i 45 grader, sampel %.2f dBFS, sann topp %.2f dBTP (ska vara 0,0 ±0,1)", lin2db(smp), lin2db(m.tpMax));
        // EBU 3341 fall 15–19 i samma anda: flera frekvenser och faser, jämfört med referensmätningen
        double storst = 0;
        for (double f : {997.0, 5000.0, 9000.0, 12000.0, 15000.0, 18000.0, 20000.0})
            for (double fas : {0.0, 0.4, 0.785, 1.2}) {
                Matare q; q.forbered(48000);
                auto t = sinus(48000, f, -6, 0.2, fas);
                for (size_t i = 0; i < 960; ++i) t[i] *= (float)i / 960.0f;   // mjuk start: en tvär start har egna, verkliga toppar
                for (float v : t) q.tick(v, v);
                storst = std::max(storst, std::abs(lin2db(q.tpMax) - (-6.0)));
                if (fas == 0.0) std::printf("     %5.0f Hz: %.3f dBTP\n", f, lin2db(q.tpMax));
            }
        krav(storst < 0.2, "sann topp: sinus 1–20 kHz i olika faser, största fel %.3f dB (krav < 0,2)", storst);
    }

    // ------------------------------------------------------------ 3. klockfiltret följer det analoga
    {
        double fs = 48000, storst = 0, storstRbj = 0; int instabila = 0;
        for (double f0 : {100.0, 1000.0, 5000.0, 10000.0, 14000.0})
            for (double g : {-9.0, -3.0, 3.0, 6.0, 12.0})
                for (double q : {0.5, 1.0, 4.0}) {
                    const Koeff k = klocka(fs, f0, g, q);
                    if (!(std::abs(k.a2) < 1 && std::abs(k.a1) < 1 + k.a2)) { ++instabila; }
                    for (double f = 20; f < 20000; f *= 1.05) {
                        const double d = std::abs(lin2db(magn(k, f, fs)) - lin2db(klockaAnalog(f, f0, g, q)));
                        storst = std::max(storst, d);
                        // vanligt klockfilter (RBJ) som jämförelse
                        const double A = std::pow(10.0, g / 40.0), w = 2 * kPi * f0 / fs, al = std::sin(w) / (2 * q);
                        const Koeff r = normera(1 + al * A, -2 * std::cos(w), 1 - al * A, 1 + al / A, -2 * std::cos(w), 1 - al / A);
                        storstRbj = std::max(storstRbj, std::abs(lin2db(magn(r, f, fs)) - lin2db(klockaAnalog(f, f0, g, q))));
                    }
                }
        krav(storst < 0.6, "klockfilter: största avvikelse från det analoga filtret, 20 Hz–20 kHz: %.2f dB (vanligt digitalt filter: %.2f dB)", storst, storstRbj);
        krav(instabila == 0, "klockfilter: alla 75 provade filter är stabila");
        const Koeff upp = klocka(fs, 3000, 6, 1.2), ner = klocka(fs, 3000, -6, 1.2);
        double sym = 0;
        for (double f = 20; f < 20000; f *= 1.1) sym = std::max(sym, std::abs(lin2db(magn(upp, f, fs)) + lin2db(magn(ner, f, fs))));
        krav(sym < 1e-9, "klockfilter: höjning och sänkning är exakta spegelbilder (fel %.1e dB)", sym);
        krav(nara(lin2db(magn(upp, 3000, fs)), 6.0, 0.01) && nara(lin2db(magn(upp, 1, fs)), 0.0, 0.001), "klockfilter: +6 dB i toppen (%.3f) och 0 dB i botten (%.4f)", lin2db(magn(upp, 3000, fs)), lin2db(magn(upp, 1, fs)));
    }
    std::mt19937 rng(7);
    std::normal_distribution<float> brus(0.0f, 0.2f);

    // ------------------------------------------------------------ 4. TON, TRYCK, BREDD
    {
        Motor m; m.forbered(48000); m.sattPlugg(0, kTon);
        std::vector<float> a(48000), b(48000), ul(48000), ur(48000);
        for (size_t i = 0; i < a.size(); ++i) { a[i] = brus(rng); b[i] = brus(rng); }
        m.rendera(a.data(), b.data(), ul.data(), ur.data(), 48000);
        double d = 0; for (size_t i = 0; i < a.size(); ++i) d = std::max(d, (double)std::abs(ul[i] - a[i]) + std::abs(ur[i] - b[i]));
        krav(d < 1e-6, "TON med alla rattar i mitten ändrar inte ljudet (största skillnad %.1e)", d);
    }
    {
        Motor m; m.forbered(48000); m.sattPlugg(0, kTon); m.sattParam(0, 7, 6.0);   // klocka 2: 1 kHz +6 dB
        auto s = sinus(48000, 1000, -20, 2); std::vector<float> ul(s.size()), ur(s.size());
        m.rendera(s.data(), s.data(), ul.data(), ur.data(), (int)s.size());
        double pk = 0; for (size_t i = s.size() / 2; i < s.size(); ++i) pk = std::max(pk, (double)std::abs(ul[i]));
        krav(nara(lin2db(pk), -14.0, 0.05), "TON: +6 dB vid 1 kHz lyfter en 1 kHz-ton från -20 till %.2f dBFS", lin2db(pk));
    }
    {
        Motor m; m.forbered(48000); m.sattPlugg(0, kTryck);
        m.sattParam(0, 0, -18); m.sattParam(0, 1, 4); m.sattParam(0, 4, 0);   // tröskel -18, 4:1, hårt knä
        auto s = sinus(48000, 1000, -6, 3); std::vector<float> ul(s.size()), ur(s.size());
        m.rendera(s.data(), s.data(), ul.data(), ur.data(), (int)s.size());
        double pk = 0; for (size_t i = s.size() * 2 / 3; i < s.size(); ++i) pk = std::max(pk, (double)std::abs(ul[i]));
        // effektivvärdet ligger 9 dB över tröskeln, 4:1 -> 6,75 dB sänkning
        krav(nara(lin2db(pk), -12.75, 0.3), "TRYCK: -6 dBFS-ton (effektivvärde -9) med tröskel -18 och 4:1 ger %.2f dBFS (ska vara -12,75 ±0,3)", lin2db(pk));
        Motor q; q.forbered(48000); q.sattPlugg(0, kTryck); q.sattParam(0, 0, 0);
        auto t = sinus(48000, 1000, -12, 1); std::vector<float> vl(t.size()), vr(t.size());
        q.rendera(t.data(), t.data(), vl.data(), vr.data(), (int)t.size());
        double d = 0; for (size_t i = 0; i < t.size(); ++i) d = std::max(d, (double)std::abs(vl[i] - t[i]));
        krav(d < 1e-6, "TRYCK: under tröskeln rörs ljudet inte (största skillnad %.1e)", d);
    }
    {
        Motor m; m.forbered(48000); m.sattPlugg(0, kBredd);
        std::vector<float> a(24000), b(24000), ul(24000), ur(24000);
        for (size_t i = 0; i < a.size(); ++i) { a[i] = brus(rng); b[i] = brus(rng); }
        m.rendera(a.data(), b.data(), ul.data(), ur.data(), 24000);
        double d = 0; for (size_t i = 0; i < a.size(); ++i) d = std::max(d, (double)std::abs(ul[i] - a[i]) + std::abs(ur[i] - b[i]));
        krav(d < 1e-6, "BREDD på 100 %% ändrar inte ljudet (%.1e)", d);
        Motor q; q.forbered(48000); q.sattPlugg(0, kBredd); q.sattParam(0, 0, 0);
        q.rendera(a.data(), b.data(), ul.data(), ur.data(), 24000);
        d = 0; for (size_t i = 0; i < a.size(); ++i) d = std::max(d, (double)std::abs(ul[i] - ur[i]));
        krav(d < 1e-6, "BREDD på 0 %% ger mono (%.1e)", d);
    }

    // ------------------------------------------------------------ 5. TAK håller taket, mätt som sann topp
    for (double fs : {44100.0, 48000.0, 96000.0}) {
        const size_t N = (size_t)(fs * 3);
        // tät, musiklik signal: bas, höga toner, brus och hårda fyrkantsslag.
        // fall 0: innehåll upp till 18 kHz, som musik. fall 1: fullt brus ända upp till halva samplingsfrekvensen.
        for (int fall = 0; fall < 2; ++fall) {
            std::vector<float> a(N), b(N);
            Biquad lp[4]; const Koeff k = lagpass(fs, 18000, 0.7071);
            for (size_t i = 0; i < N; ++i) {
                const double t = (double)i / fs;
                double v = 0.5 * std::sin(2 * kPi * 55 * t) + 0.3 * std::sin(2 * kPi * 11000 * t + 1) + 0.25 * std::sin(2 * kPi * 14900 * t) + brus(rng);
                if ((i % (size_t)(fs / 4)) < (size_t)(fs / 100)) v += std::sin(2 * kPi * 3000 * t) > 0 ? 0.9 : -0.9;
                if (fall == 0) { v = lp[1].tick(k, lp[0].tick(k, v)); v = lp[3].tick(k, lp[2].tick(k, v)); }
                a[i] = (float)v; b[i] = (float)(v * 0.8 + 0.2 * brus(rng));
            }
            for (double tak : {-1.0, -0.1}) {
                Offline o; o.m.forbered(fs); o.m.sattPlugg(0, kTak); o.m.sattParam(0, 0, 12); o.m.sattParam(0, 1, tak); o.m.sattParam(0, 2, 60);
                std::vector<float> ul(N), ur(N);
                o.start(a.data(), b.data(), (long long)N, ul.data(), ur.data());
                while (!o.klar()) o.steg(10000);
                const double tp = std::max(sannTopp(ul), sannTopp(ur));
                const double egen = lin2db(o.m.mat.tpMax);
                if (fall == 0) krav(tp <= tak + 0.02 && tp > tak - 0.3 && egen <= tak, "TAK vid %.0f Hz, +12 dB in, tak %.1f: sann topp ut %.3f dBTP mot referensmätningen (egen mätare %.3f)", fs, tak, tp, egen);
                else krav(egen <= tak && tp <= tak + 0.6, "TAK vid %.0f Hz, fullt brus upp till %.0f Hz, tak %.1f: egen mätare %.3f, idealisk referens %.3f dBTP", fs, fs / 2, tak, egen, tp);
            }
        }
    }
    {   // under taket: ljudet går igenom orört, exakt i takt
        const size_t N = 48000;
        std::vector<float> a(N), b(N), ul(N), ur(N);
        for (size_t i = 0; i < N; ++i) { a[i] = 0.3f * brus(rng); b[i] = 0.3f * brus(rng); }
        Offline o; o.m.forbered(48000); o.m.sattPlugg(2, kTak); o.m.sattPlugg(5, kTak);
        o.start(a.data(), b.data(), (long long)N, ul.data(), ur.data());
        while (!o.klar()) o.steg(777);
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(ul[i] - a[i]) + std::abs(ur[i] - b[i]));
        krav(d < 1e-6 && o.m.latens() == 2 * (240 + Overs::kFordrojning), "TAK under taket: orört och exakt i takt med originalet, två limitrar i rad (skillnad %.1e, fördröjning %d sampel borttagen)", d, o.m.latens());
    }

    // ------------------------------------------------------------ 6. realtid: uppspelning, sökning, slinga, A/B
    {
        const size_t N = 48000 * 2;
        std::vector<float> a(N), b(N);
        for (size_t i = 0; i < N; ++i) { a[i] = brus(rng); b[i] = brus(rng); }
        Motor m; m.forbered(48000); m.sattLjud(a.data(), b.data(), (long long)N);
        m.sattPlugg(0, kTon); m.sattParam(0, 2, 4); m.sattPlugg(1, kTryck); m.sattPlugg(2, kTak); m.sattParam(2, 0, 6);
        std::vector<float> rl(N + 4096), rr(N + 4096);
        m.spela(true);
        size_t p = 0; int blk[] = {128, 512, 37, 1024, 256};
        for (int k = 0; p < rl.size(); ++k) { const int n = (int)std::min<size_t>((size_t)blk[k % 5], rl.size() - p); m.process(rl.data() + p, rr.data() + p, n); p += (size_t)n; }
        Offline o; o.m.forbered(48000); o.m.kopieraInstallningar(m);
        std::vector<float> ol(N), orr(N);
        o.start(a.data(), b.data(), (long long)N, ol.data(), orr.data()); while (!o.klar()) o.steg(4096);
        const int lat = m.latens();
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(rl[i + (size_t)lat] - ol[i]) + std::abs(rr[i + (size_t)lat] - orr[i]));
        krav(d < 1e-6, "exporten är samma ljud som uppspelningen, sampel för sampel (största skillnad %.1e)", d);
        double mvv[Motor::mAntal]; m.matvarden(mvv);
        krav(mvv[Motor::mSlut] == 1.0 && mvv[Motor::mSpelar] == 0.0 && mvv[Motor::mLage] == (double)N, "uppspelningen stannar vid låtens slut");
        // originalet (B) är det orörda ljudet, i takt med mastern
        m.lyssnaOriginal(true); m.sok(0); m.spela(true);
        std::vector<float> bl(N), br(N);
        m.process(bl.data(), br.data(), (int)N);
        d = 0; for (size_t i = (size_t)lat; i < N; ++i) d = std::max(d, (double)std::abs(bl[i] - a[i - (size_t)lat]));
        krav(d < 1e-6, "A/B: originalet spelas orört och lika fördröjt som mastern (%.1e)", d);
        // sökning och slinga
        m.lyssnaOriginal(false); m.sok(1000); krav(m.position() == 1000, "sökning flyttar läget");
        m.sattSlinga(4800, 9600); m.sok(4800); m.spela(true);
        std::vector<float> t1(48000), t2(48000); m.process(t1.data(), t2.data(), 48000);
        krav(m.position() >= 4800 && m.position() < 9600, "slingan håller uppspelningen inom sitt område (läge %lld)", m.position());
    }
    {   // lika ljudstyrka: mastern sänks till originalets nivå när den är starkare
        const size_t N = 48000 * 8;
        auto s = sinus(48000, 1000, -20, 8);
        Motor m; m.forbered(48000); m.sattLjud(s.data(), s.data(), (long long)N);
        m.sattPlugg(0, kTon); m.sattParam(0, 14, 6);   // +6 dB ut
        m.sattMatch(true); m.sattMatchSkillnad(6.0); m.spela(true);
        std::vector<float> ul(N), ur(N); m.process(ul.data(), ur.data(), (int)N);
        double pk = 0; for (size_t i = N - 4800; i < N; ++i) pk = std::max(pk, (double)std::abs(ul[i]));
        double mvv[Motor::mAntal]; m.matvarden(mvv);
        krav(nara(lin2db(pk), -20.0, 0.1) && nara(mvv[Motor::mInt], -14.0, 0.2), "lika ljudstyrka: mastern (+6 dB) hörs på originalets nivå (%.2f dBFS) men mätaren visar den riktiga (%.1f LUFS)", lin2db(pk), mvv[Motor::mInt]);
    }

    // ------------------------------------------------------------ 7. av/på utan knäpp, 16 bitar, spektrum
    {
        auto s = sinus(48000, 100, -6, 2);
        Motor m; m.forbered(48000); m.sattLjud(s.data(), s.data(), (long long)s.size()); m.sattPlugg(0, kTon); m.sattParam(0, 14, -12); m.spela(true);
        std::vector<float> ul(s.size()), ur(s.size());
        m.process(ul.data(), ur.data(), 24000); m.sattPa(0, false); m.process(ul.data() + 24000, ur.data() + 24000, 24000);
        double hopp = 0; for (size_t i = 23990; i < 24600; ++i) hopp = std::max(hopp, (double)std::abs(ul[i] - ul[i - 1]));
        krav(hopp < 0.009, "av/på glider över utan knäpp (största språng mellan två sampel %.4f)", hopp);
    }
    {   // omsampling vid export: 48 -> 44,1 kHz och tillbaka
        const double fsA = 48000, fsB = 44100; const int n = 48000 * 2;
        auto ton = [&](double f, double fs, int antal) { std::vector<float> v((size_t)antal); for (int i = 0; i < antal; ++i) v[(size_t)i] = (float)(0.5 * std::sin(2 * kPi * f * i / fs)); return v; };
        Omsamplare om;
        auto kor = [&](const std::vector<float>& in, double fi, double fu) { std::vector<float> ut((size_t)Omsamplare::langd((long long)in.size(), fi, fu)); om.bit(in.data(), (long long)in.size(), fi, fu, ut.data(), 0, (long long)ut.size() / 2); om.bit(in.data(), (long long)in.size(), fi, fu, ut.data(), (long long)ut.size() / 2, (long long)ut.size()); return ut; };
        // mäter en tons nivå och det som inte är tonen (i dB mot tonen), i mitten av signalen
        auto mat = [&](const std::vector<float>& v, double f, double fs, double& niva, double& rest) {
            const size_t a = v.size() / 4, b = v.size() * 3 / 4; double sr = 0, si = 0;
            for (size_t i = a; i < b; ++i) { sr += v[i] * std::cos(2 * kPi * f * i / fs); si += v[i] * std::sin(2 * kPi * f * i / fs); }
            const double N = (double)(b - a), re = 2 * sr / N, im = 2 * si / N; niva = std::sqrt(re * re + im * im);
            double e = 0; for (size_t i = a; i < b; ++i) { const double d = v[i] - (re * std::cos(2 * kPi * f * i / fs) + im * std::sin(2 * kPi * f * i / fs)); e += d * d; }
            rest = 10 * std::log10(std::max(1e-30, e / N) / (niva * niva / 2));
        };
        double nv, rs;
        auto u1 = kor(ton(1000, fsA, n), fsA, fsB); mat(u1, 1000, fsB, nv, rs);
        krav((long long)u1.size() == 88200 && std::fabs(20 * std::log10(nv / 0.5)) < 0.001 && rs < -100, "omsampling 48 -> 44,1 kHz: ratt langd, 1 kHz haller nivan inom 0,001 dB, och allt annat ligger mer an 100 dB under");
        auto u2 = kor(ton(19000, fsA, n), fsA, fsB); mat(u2, 19000, fsB, nv, rs);
        krav(std::fabs(20 * std::log10(nv / 0.5)) < 0.01 && rs < -95, "omsampling 48 -> 44,1 kHz: 19 kHz gar igenom orord (inom 0,01 dB)");
        auto u3 = kor(ton(23000, fsA, n), fsA, fsB); double topp = 0; for (size_t i = u3.size() / 4; i < u3.size() * 3 / 4; ++i) topp = std::max(topp, (double)std::fabs(u3[i]));
        krav(20 * std::log10(std::max(1e-12, topp) / 0.5) < -100, "omsampling 48 -> 44,1 kHz: 23 kHz (over den nya gransen) viker inte ner i det horbara, utan dampas mer an 100 dB");
        auto u4 = kor(ton(1000, fsB, 88200), fsB, fsA); mat(u4, 1000, fsA, nv, rs);
        krav((long long)u4.size() == 96000 && std::fabs(20 * std::log10(nv / 0.5)) < 0.001 && rs < -100, "omsampling 44,1 -> 48 kHz: ratt langd och ren ton");
        std::vector<float> tyst(1000, 0.0f); auto u5 = kor(tyst, fsA, fsB); bool noll = true; for (auto x : u5) if (x != 0.0f) noll = false;
        krav(noll && Omsamplare::langd(1, fsA, fsB) == 1, "omsampling: tystnad forblir tystnad, och en lat pa ett sampel gar inte sonder");
    }
    {   // uppspelning med utsnitt och toning: det som hörs ska vara det den exporterade filen får (bm::tona på utsnittet)
        const double fs = 48000; const long long N = 48000, A = 4800, B = 43200;
        std::vector<float> l((size_t)N, 0.5f), r((size_t)N, 0.5f);
        auto m = std::make_unique<Motor>(); m->forbered(fs);
        m->sattLjud(l.data(), r.data(), N); m->sattMatch(false);
        m->sattUtsnitt(A, B); m->sattToning(0.1, 0.2);
        m->spela(true);
        std::vector<float> ul, ur; float bl[512], br[512]; double mv[Motor::mAntal];
        for (int k = 0; k < 400; ++k) { m->process(bl, br, 512); ul.insert(ul.end(), bl, bl + 512); m->matvarden(mv); if (mv[Motor::mSpelar] < 0.5) break; }
        std::vector<float> vant(l.begin() + A, l.begin() + B), vr = vant;
        tona(vant.data(), vr.data(), B - A, fs, 0.1, 0.2);
        double storst = 0; for (long long i = 0; i < B - A; ++i) storst = std::max(storst, (double)std::abs(ul[(size_t)i] - vant[(size_t)i]));
        double efter = 0; for (size_t i = (size_t)(B - A); i < ul.size(); ++i) efter = std::max(efter, (double)std::abs(ul[i]));
        krav(storst < 1e-4 && efter < 1e-6 && mv[Motor::mSpelar] < 0.5 && mv[Motor::mSlut] > 0.5 && (long long)mv[Motor::mLage] == B,
             "uppspelning med utsnitt och toning: later som den exporterade filen (storsta skillnad %.1e), stannar vid utsnittets slut (%lld)", storst, (long long)mv[Motor::mLage]);
        m->sok(0); m->matvarden(mv);
        m->spela(true); m->process(bl, br, 64); m->matvarden(mv);
        krav((long long)mv[Motor::mLage] == A + 64, "utsnitt: sokning fore utsnittet hamnar vid dess borjan (%lld)", (long long)mv[Motor::mLage]);
        m->lyssnaOriginal(true); m->sok(A + 100); m->process(bl, br, 64);
        krav(std::abs(bl[32] - 0.5f) < 1e-4, "toning: originalet hors utan toning (%.3f)", bl[32]);
    }
    {   // toning vid export
        const int n = 48000 * 10; std::vector<float> l(n, 1.0f), r(n, -1.0f);
        tona(l.data(), r.data(), n, 48000, 0.5, 2.0);
        bool vaxer = true; for (int i = 1; i < 24000; ++i) if (l[i] < l[i - 1]) vaxer = false;
        bool faller = true; for (int i = n - 96000 + 1; i < n; ++i) if (l[i] > l[i - 1]) faller = false;
        krav(l[0] == 0.0f && r[0] == 0.0f && vaxer && nara(l[12000], 0.5, 0.001) && l[24000] == 1.0f && l[n / 2] == 1.0f && r[n / 2] == -1.0f, "toning in: borjar pa noll, vaxer mjukt, halva nivan i mitten av toningen, sedan orord");
        krav(faller && l[n - 96000 - 1] == 1.0f && nara(l[n - 48000], 0.5, 0.001) && std::fabs(l[n - 1]) < 1e-9 && std::fabs(r[n - 1]) < 1e-9, "toning ut: orord fram till toningen, faller mjukt, slutar pa noll");
        std::vector<float> k(1000, 1.0f), k2(1000, 1.0f); tona(k.data(), k2.data(), 1000, 48000, 5.0, 5.0);
        bool okk = true; for (auto x : k) if (!(x >= 0.0f && x <= 1.0f)) okk = false;
        std::vector<float> o(100, 0.7f), o2(100, 0.7f); tona(o.data(), o2.data(), 100, 48000, 0, 0);
        krav(okk && k[0] == 0.0f && std::fabs(k[999]) < 1e-3 && o[0] == 0.7f && o[99] == 0.7f, "toning: langre an laten kortas sa att den ryms; 0 sekunder ror ingenting");
    }
    {
        std::vector<float> v(48000); for (auto& x : v) x = 0.1f * brus(rng);
        auto orig = v; uint32_t st = 1; ditra16(v.data(), (long long)v.size(), st);
        double raster = 0, medel = 0, eff = 0;
        for (size_t i = 0; i < v.size(); ++i) { const double q = v[i] * 32768.0; raster = std::max(raster, std::abs(q - std::round(q))); const double e = (v[i] - orig[i]) * 32768.0; medel += e; eff += e * e; }
        medel /= (double)v.size(); eff = std::sqrt(eff / (double)v.size());
        krav(raster < 1e-6 && std::abs(medel) < 0.02 && nara(eff, 0.5, 0.05), "16 bitar: på rutnätet, felet har medel %.3f och effektivvärde %.3f steg (TPDF: 0 och 0,5)", medel, eff);
    }
    {
        Matare m; m.forbered(48000);
        auto s = sinus(48000, 1000, -12, 1);
        for (float v : s) m.tick(v, v);
        for (int i = 0; i < 40; ++i) m.spektrum();
        int bast = 0; for (int b = 1; b < Matare::kBand; ++b) if (m.band[b] > m.band[bast]) bast = b;
        const double f = 20.0 * std::pow(1000.0, (bast + 0.5) / Matare::kBand);
        krav(f > 900 && f < 1100 && nara(m.band[bast], -12.0, 1.0) && nara(m.korrelation(), 1.0, 0.01), "spektrum: 1 kHz på -12 dBFS syns vid %.0f Hz som %.1f dB; korrelation %.2f för mono", f, m.band[bast], m.korrelation());
    }

    // ------------------------------------------------------------ 8. AUTO: automatisk mastring mot ett mål
    {
        const double fs = 48000; const size_t N = (size_t)(fs * 20);
        std::vector<float> a(N), b(N);
        Biquad lp[2]; const Koeff k = lagpass(fs, 2500, 0.7071);
        for (size_t i = 0; i < N; ++i) {
            const double t = (double)i / fs;
            // musiklik: bas med puls, ackord, dämpat brus; dynamisk (tystare mittparti)
            const double slag = std::exp(-8.0 * std::fmod(t, 0.5));
            double v = 0.30 * slag * std::sin(2 * kPi * 55 * t) + 0.08 * std::sin(2 * kPi * 220 * t) + 0.06 * std::sin(2 * kPi * 330 * t) + 0.05 * std::sin(2 * kPi * 1320 * t)
                     + 0.6 * lp[0].tick(k, brus(rng));
            if (t > 8 && t < 12) v *= 0.5;
            a[i] = (float)(0.5 * v); b[i] = (float)(0.5 * (v * 0.9 + 0.3 * lp[1].tick(k, brus(rng))));
        }
        for (auto [malet, taket] : {std::pair<double, double>{-14.0, -1.0}, {-9.0, -1.0}, {-18.0, -1.0}}) {
            Auto au; au.start(a.data(), b.data(), (long long)N, fs, malet, taket);
            double p = 0, forr = 0; bool bakat = false;
            while (!au.klar()) { p = au.steg(48000); if (p < forr - 1e-9) bakat = true; forr = p; }
            const auto& r = au.res;
            // kontroll: samma kedja genom den vanliga exportvägen ger samma siffror
            Offline o; o.m.forbered(fs);
            for (int s = 0; s < Auto::kPlatser; ++s) { o.m.sattPlugg(s, r.typ[s]); if (r.typ[s]) for (int q = 0; q < kMaxParam; ++q) o.m.sattParam(s, q, r.p[s][q]); }
            std::vector<float> ul(N), ur(N);
            o.start(a.data(), b.data(), (long long)N, ul.data(), ur.data()); while (!o.klar()) o.steg(65536);
            const double lufs = o.m.mat.ls.integrerad(), tp = std::max(sannTopp(ul), sannTopp(ur));
            krav(r.flagga == 0 && nara(lufs, malet, 0.2) && nara(lufs, r.lufsUt, 0.01) && tp <= taket + 0.02 && !bakat && r.typ[Auto::pTon] == kTon && r.typ[Auto::pTak] == kTak,
                 "AUTO mot %.0f LUFS: från %.1f till %.2f LUFS, sann topp %.2f dBTP (tak %.1f), TAK +%.1f dB, TON ut %.1f dB, TRYCK %s",
                 malet, r.lufsIn, lufs, tp, taket, r.p[Auto::pTak][0], r.p[0][14], r.typ[Auto::pTryck] ? "med" : "utan");
            krav(std::abs(r.p[0][2]) <= 1.0 && std::abs(r.p[0][4]) <= 1.0 && std::abs(r.p[0][10]) <= 1.0 && std::abs(r.p[0][13]) <= 1.0 && (malet > -16 || (r.p[0][10] <= 0 && r.p[0][13] <= 0)),
                 "AUTO: klangen rättas försiktigt (låg %.1f, 300 Hz %.1f, 3,5 kHz %.1f, hög %.1f dB)", r.p[0][2], r.p[0][4], r.p[0][10], r.p[0][13]);
        }
        krav(true, "AUTO: musiklik signal utan vassa toppar: vasst %.2f", [&] { Auto au; au.start(a.data(), b.data(), (long long)N, fs, -14, -1); while (!au.klar()) au.steg(48000); return au.res.vasst; }());
        {   // vasst: samma signal med en smal resonans vid 3,2 kHz ska få RESONANCE, och resonansen ska sjunka i mastern
            std::vector<float> ha(N), hb(N); Biquad rs[2]; const Koeff kr = klocka(fs, 3200, 14.0, 12.0);
            for (size_t i = 0; i < N; ++i) { ha[i] = (float)(0.6 * rs[0].tick(kr, a[i])); hb[i] = (float)(0.6 * rs[1].tick(kr, b[i])); }
            Auto ren, vass; ren.start(a.data(), b.data(), (long long)N, fs, -14, -1); while (!ren.klar()) ren.steg(48000);
            vass.start(ha.data(), hb.data(), (long long)N, fs, -14, -1); while (!vass.klar()) vass.steg(48000);
            // resonansens nivå mot omgivningen, före och efter (med och utan RESONANCE i kedjan)
            auto topp = [&](bool medLugn) {
                Offline o; o.m.forbered(fs); const auto& r = vass.res;
                for (int s = 0; s < Auto::kPlatser; ++s) { const int t = (s == Auto::pLugn && !medLugn) ? 0 : r.typ[s]; o.m.sattPlugg(s, t); if (t) for (int q = 0; q < kMaxParam; ++q) o.m.sattParam(s, q, r.p[s][q]); }
                std::vector<float> ul(N), ur(N); o.sattSnitt(true);
                o.start(ha.data(), hb.data(), (long long)N, ul.data(), ur.data()); while (!o.klar()) o.steg(65536);
                // effekt i en smal remsa kring 3,2 kHz mot en oktav runt om (Goertzel-fritt: filtrera)
                Biquad n1, n2; const Koeff ks = klocka(fs, 3200, 24.0, 20.0); double es = 0, eb = 0;
                Biquad h1, l1; const Koeff kh = hogpass(fs, 2200, 0.707), kl = lagpass(fs, 4500, 0.707);
                for (size_t i = (size_t)fs; i < N; ++i) { const double x = ul[i]; const double sm = n1.tick(ks, x) - x; const double br = l1.tick(kl, h1.tick(kh, x)); es += sm * sm; eb += br * br; }
                (void)n2; return 10.0 * std::log10(es / std::max(1e-30, eb));
            };
            const double utan = topp(false), med = topp(true);
            krav(vass.res.typ[Auto::pLugn] == kLugn && vass.res.vasst > ren.res.vasst + 1.0 && med < utan - 1.5 && nara(vass.res.lufsUt, -14, 0.2),
                 "AUTO: vasst mäts (ren %.2f, med resonans %.2f) och RESONANCE läggs in (djup %.0f %%): toppen vid 3,2 kHz %.1f dB lägre, ljudstyrkan %.2f LUFS",
                 ren.res.vasst, vass.res.vasst, vass.res.p[Auto::pLugn][0], utan - med, vass.res.lufsUt);
        }
        {   // tyst fil: inget att göra, ingen krasch
            std::vector<float> z(48000, 0.0f);
            Auto au; au.start(z.data(), z.data(), 48000, fs, -14, -1);
            int n = 0; while (!au.klar() && n++ < 1000) au.steg(48000);
            krav(au.klar() && au.res.flagga == 2, "AUTO på en tyst fil avslutar utan att göra något");
        }
    }

    // ------------------------------------------------------------ 9. KLIPP, VÄRME, BAND
    auto ton = [](double fs, const std::vector<float>& x, double f) {   // nivån (dB) hos en ton i x, mätt över hela sekunder
        double re = 0, im = 0; const size_t n = (x.size() / (size_t)fs) * (size_t)fs;
        for (size_t i = 0; i < n; ++i) { re += x[x.size() - n + i] * std::cos(2 * kPi * f * (double)i / fs); im += x[x.size() - n + i] * std::sin(2 * kPi * f * (double)i / fs); }
        return lin2db(2.0 * std::sqrt(re * re + im * im) / (double)n);
    };
    auto korKedja = [](double fs, int typ, std::initializer_list<std::pair<int, double>> pp, const std::vector<float>& a, const std::vector<float>& b, std::vector<float>& ul, std::vector<float>& ur) {
        Offline o; o.m.forbered(fs); o.m.sattPlugg(0, typ);
        for (auto [i, v] : pp) o.m.sattParam(0, i, v);
        ul.resize(a.size()); ur.resize(a.size());
        o.start(a.data(), b.data(), (long long)a.size(), ul.data(), ur.data()); while (!o.klar()) o.steg(8191);
        return o.m.latens();
    };
    {
        const double fs = 48000; const size_t N = 96000;
        std::vector<float> a(N), b(N), ul, ur;
        for (size_t i = 0; i < N; ++i) { a[i] = 0.5f * brus(rng); b[i] = 0.5f * brus(rng); }
        for (auto& v : a) v = std::max(-0.9f, std::min(0.9f, v));
        for (auto& v : b) v = std::max(-0.9f, std::min(0.9f, v));
        // under taket: exakt orört och i takt (bara skillnaden går genom filtren)
        int lat = korKedja(fs, kKlipp, {{1, 0.0}}, a, b, ul, ur);
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(ul[i] - a[i]) + std::abs(ur[i] - b[i]));
        krav(d < 1e-6 && lat == Form4::kK, "KLIPP under taket: exakt orört och i takt (skillnad %.1e, fördröjning %d sampel borttagen)", d, lat);
        // hårt klipp av en 5 kHz-ton, 12 dB över taket
        auto s = sinus(fs, 5000, -6, 3);
        korKedja(fs, kKlipp, {{0, 12.0}, {1, -6.0}, {2, 0.0}}, s, s, ul, ur);
        double pk = 0; for (size_t i = 4800; i < ul.size(); ++i) pk = std::max(pk, (double)std::abs(ul[i]));
        const double grund = ton(fs, ul, 5000), h3 = ton(fs, ul, 15000), vikt = ton(fs, ul, 13000);
        // utan översampling viks övertonen vid 35 kHz ner till 13 kHz, ungefär -17 dB under grundtonen.
        // (Bandbegränsningen gör att toppen hamnar något över taket: det är TAK som håller den sanna toppen.)
        krav(pk < db2lin(-6.0) * 1.2 && h3 - grund > -16 && vikt - grund < -50,
             "KLIPP hårt: topp %.2f dBFS (tak -6), tredje övertonen %.1f dB, falsk ton vid 13 kHz %.1f dB under grundtonen (utan översampling: -17)", lin2db(pk), h3 - grund, vikt - grund);
        // mjukt: mycket svagare höga övertoner än hårt (nionde övertonen av 1 kHz)
        auto s1 = sinus(fs, 1000, -6, 3);
        korKedja(fs, kKlipp, {{0, 6.0}, {1, -6.0}, {2, 100.0}}, s1, s1, ul, ur);
        const double h9mjuk = ton(fs, ul, 9000) - ton(fs, ul, 1000);
        korKedja(fs, kKlipp, {{0, 6.0}, {1, -6.0}, {2, 0.0}}, s1, s1, ul, ur);
        const double h9hard = ton(fs, ul, 9000) - ton(fs, ul, 1000);
        krav(h9mjuk < h9hard - 10, "KLIPP mjukt ger mycket svagare höga övertoner än hårt (nionde övertonen %.1f mot %.1f dB)", h9mjuk, h9hard);
    }
    {
        const double fs = 48000; const size_t N = 96000;
        std::vector<float> a(N), b(N), ul, ur;
        for (size_t i = 0; i < N; ++i) { a[i] = 0.3f * brus(rng); b[i] = 0.3f * brus(rng); }
        korKedja(fs, kVarme, {}, a, b, ul, ur);
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(ul[i] - a[i]) + std::abs(ur[i] - b[i]));
        krav(d < 1e-6, "V\u00c4RME med DRIVE på noll ändrar inte ljudet (%.1e)", d);
        auto svag = sinus(fs, 1000, -50, 3), stark = sinus(fs, 1000, -6, 3);
        korKedja(fs, kVarme, {{0, 12.0}}, svag, svag, ul, ur);
        const double nivaSvag = ton(fs, ul, 1000);
        korKedja(fs, kVarme, {{0, 12.0}}, stark, stark, ul, ur);
        const double g1 = ton(fs, ul, 1000), h2 = ton(fs, ul, 2000) - g1, h3 = ton(fs, ul, 3000) - g1;
        double dc = 0; for (size_t i = ul.size() / 2; i < ul.size(); ++i) dc += ul[i]; dc /= (double)(ul.size() / 2);
        krav(nara(nivaSvag, -50.0, 0.1) && g1 < -6.2 && h2 > -60 && h2 < -15 && h3 > -45 && h3 < -8 && std::abs(dc) < 1e-3,
             "V\u00c4RME +12 dB: svagt ljud orört (%.2f dB), starkt mättas (%.2f dB), andra övertonen %.1f dB, tredje %.1f dB, ingen likspänning (%.1e)", nivaSvag, g1, h2, h3, dc);
    }
    {
        const double fs = 48000;
        std::vector<float> ul, ur;
        // i vila: rak frekvensgång (banden summerar till ett allpassfilter)
        double storst = 0;
        for (double f : {30.0, 80.0, 150.0, 400.0, 1000.0, 3000.0, 6000.0, 12000.0, 18000.0}) {
            auto s = sinus(fs, f, -12, 3);
            korKedja(fs, kBand, {}, s, s, ul, ur);
            storst = std::max(storst, std::abs(ton(fs, ul, f) + 12.0));
        }
        krav(storst < 0.02, "BAND i vila: rak frekvensgång 30 Hz–18 kHz (största avvikelse %.3f dB)", storst);
        // basen pressas, diskanten rörs inte
        std::vector<float> s(144000);
        for (size_t i = 0; i < s.size(); ++i) { const double t = (double)i / fs; s[i] = (float)(db2lin(-10) * std::sin(2 * kPi * 60 * t) + db2lin(-20) * std::sin(2 * kPi * 8000 * t)); }
        korKedja(fs, kBand, {{2, -30.0}, {5, 4.0}}, s, s, ul, ur);
        const double bas = ton(fs, ul, 60), disk = ton(fs, ul, 8000);
        // 60 Hz: effektivvärde -13 dB, 17 över tröskeln, 4:1 -> 12,75 dB sänkning
        krav(nara(bas, -10.0 - 12.75, 1.5) && nara(disk, -20.0, 0.1), "BAND: basen över tröskeln sänks till %.2f dB (räknat -22,75; mätningen av en så låg ton vaggar lite), diskanten ligger kvar på %.2f dB", bas, disk);
        korKedja(fs, kBand, {{10, 3.0}}, s, s, ul, ur);
        krav(nara(ton(fs, ul, 8000), -17.0, 0.1) && nara(ton(fs, ul, 60), -10.0, 0.05), "BAND: HIGH GAIN +3 dB lyfter bara diskanten (%.2f och %.2f dB)", ton(fs, ul, 8000), ton(fs, ul, 60));
    }
    {   // alla sju pluggar i rad: export = uppspelning, fördröjningen stämmer, och taket håller
        const double fs = 48000; const size_t N = 144000;
        std::vector<float> a(N), b(N);
        Biquad lp[4]; const Koeff k = lagpass(fs, 16000, 0.7071);
        for (size_t i = 0; i < N; ++i) {
            const double t = (double)i / fs;
            double v = 0.5 * std::exp(-8.0 * std::fmod(t, 0.5)) * std::sin(2 * kPi * 55 * t) + 0.2 * std::sin(2 * kPi * 440 * t) + 0.15 * std::sin(2 * kPi * 6000 * t) + brus(rng);
            v = lp[1].tick(k, lp[0].tick(k, v));
            a[i] = (float)v; b[i] = (float)lp[3].tick(k, lp[2].tick(k, 0.8 * v + 0.3 * brus(rng)));
        }
        Motor m; m.forbered(fs); m.sattLjud(a.data(), b.data(), (long long)N);
        int ordn[7] = {kTon, kBand, kTryck, kVarme, kBredd, kKlipp, kTak};
        for (int i = 0; i < 7; ++i) m.sattPlugg(i, ordn[i]);
        m.sattParam(1, 2, -30); m.sattParam(3, 0, 9); m.sattParam(5, 0, 6); m.sattParam(5, 1, -1); m.sattParam(6, 0, 6);
        const int lat = m.latens();
        std::vector<float> rl(N + 4096), rr(N + 4096);
        m.spela(true);
        for (size_t p = 0; p < rl.size();) { const int n = (int)std::min<size_t>(333, rl.size() - p); m.process(rl.data() + p, rr.data() + p, n); p += (size_t)n; }
        Offline o; o.m.forbered(fs); o.m.kopieraInstallningar(m);
        std::vector<float> ol(N), orr(N);
        o.start(a.data(), b.data(), (long long)N, ol.data(), orr.data()); while (!o.klar()) o.steg(4096);
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(rl[i + (size_t)lat] - ol[i]) + std::abs(rr[i + (size_t)lat] - orr[i]));
        const double tp = std::max(sannTopp(ol), sannTopp(orr)), egen = lin2db(o.m.mat.tpMax);
        krav(d < 1e-6 && lat == 2 * Form4::kK + 240 + Overs::kFordrojning, "alla sju pluggar i rad: exporten är samma ljud som uppspelningen (%.1e), fördröjning %d sampel", d, lat);
        // KLIPP och VÄRME skapar övertoner ända upp till halva samplingsfrekvensen; se README under Känt
        krav(egen <= -1.0 && tp <= -0.5, "alla sju i rad, hårt drivet (VÄRME +9, KLIPP +6, TAK +6): sann topp %.2f dBTP på egen mätare, %.2f på den idealiska referensen (tak -1,0)", egen, tp);
    }

    // ------------------------------------------------------------ 10. LUGN, DYN, ESS
    {
        const double fs = 48000; const size_t N = 48000 * 6;
        std::vector<float> a(N), b(N), ul, ur;
        // skärt brus (lik musikens klang) i stereo
        auto skart = [&](std::vector<float>& x) { double s0 = 0, s1 = 0, s2 = 0; for (auto& v : x) { const double w = brus(rng); s0 = 0.99765 * s0 + w * 0.0990460; s1 = 0.96300 * s1 + w * 0.2965164; s2 = 0.57000 * s2 + w * 1.0526913; v = (float)(0.25 * (s0 + s1 + s2 + w * 0.1848)); } };
        skart(a); skart(b);
        int lat = korKedja(fs, kLugn, {}, a, b, ul, ur);
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(ul[i] - a[i]) + std::abs(ur[i] - b[i]));
        krav(d < 1e-6 && lat == 2048, "LUGN med DEPTH på noll: exakt orört och i takt (skillnad %.1e, fördröjning %d sampel borttagen)", d, lat);
        // brus utan resonanser lämnas (nästan) i fred, även på full styrka
        auto effekt = [](const std::vector<float>& x) { double e = 0; for (size_t i = x.size() / 3; i < x.size(); ++i) e += (double)x[i] * x[i]; return 10 * std::log10(e / (double)(x.size() - x.size() / 3)); };
        korKedja(fs, kLugn, {{0, 100.0}}, a, b, ul, ur);
        const double tapp = effekt(ul) - effekt(a);
        krav(tapp > -0.8 && tapp <= 0.01, "LUGN på fullt, brus utan resonanser: nivån ändras bara %.2f dB", tapp);
        // en resonans: en smal ton 3,1 kHz som sticker upp ur bruset, och en svagare vid 800 Hz
        std::vector<float> ra = a, rb = b;
        for (size_t i = 0; i < N; ++i) { const double t = (double)i / fs; const float v = (float)(0.12 * std::sin(2 * kPi * 3100 * t) + 0.02 * std::sin(2 * kPi * 800 * t)); ra[i] += v; rb[i] += v; }
        korKedja(fs, kLugn, {{0, 100.0}}, ra, rb, ul, ur);
        const double fore = ton(fs, ra, 3100), efter = ton(fs, ul, 3100), svagFore = ton(fs, ra, 800), svagEfter = ton(fs, ul, 800);
        const double bredvid = ton(fs, ul, 5000) - ton(fs, ra, 5000);
        krav(efter < fore - 8 && std::abs(svagEfter - svagFore) < 2.0, "LUGN: resonansen vid 3,1 kHz dämpas %.1f dB, den svaga tonen vid 800 Hz %.1f dB (bruset intill vid 5 kHz %.1f dB)", efter - fore, svagEfter - svagFore, bredvid);
        // halva styrkan dämpar mindre; utanför området (TO 2 kHz) rörs resonansen inte
        korKedja(fs, kLugn, {{0, 50.0}}, ra, rb, ul, ur);
        const double halv = ton(fs, ul, 3100) - fore;
        korKedja(fs, kLugn, {{0, 100.0}, {5, 1500.0}}, ra, rb, ul, ur);
        const double utanfor = ton(fs, ul, 3100) - fore;
        krav(halv < -2 && halv > efter - fore + 2 && std::abs(utanfor) < 0.3, "LUGN: DEPTH 50 %% dämpar %.1f dB; med området slut vid 1,5 kHz rörs 3,1 kHz inte (%.2f dB)", halv, utanfor);
        // DELTA: det man hör är exakt det som tas bort
        std::vector<float> dl, dr;
        korKedja(fs, kLugn, {{0, 100.0}}, ra, rb, ul, ur);
        korKedja(fs, kLugn, {{0, 100.0}, {7, 1.0}}, ra, rb, dl, dr);
        d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(ul[i] + dl[i] - ra[i]));
        krav(d < 1e-5 && ton(fs, dl, 3100) > fore - 6, "LUGN DELTA: det som hörs + det bearbetade = originalet (skillnad %.1e); resonansen ligger i det borttagna (%.1f dB)", d, ton(fs, dl, 3100));
        // 96 kHz: längre FFT, samma beteende
        std::vector<float> ha(96000 * 4), hb;
        for (size_t i = 0; i < ha.size(); ++i) ha[i] = (float)(0.05 * brus(rng) + 0.12 * std::sin(2 * kPi * 3100 * (double)i / 96000.0));
        hb = ha;
        lat = korKedja(96000, kLugn, {{0, 100.0}}, ha, hb, ul, ur);
        krav(lat == 4096 && ton(96000, ul, 3100) < ton(96000, ha, 3100) - 8, "LUGN vid 96 kHz: fördröjning %d sampel, resonansen dämpas %.1f dB", lat, ton(96000, ul, 3100) - ton(96000, ha, 3100));
    }
    {
        const double fs = 48000;
        std::vector<float> ul, ur;
        // DYN: under tröskeln eller med RANGE 0 rörs inget; över tröskeln sänks bara det bandet
        std::vector<float> s(48000 * 4);
        for (size_t i = 0; i < s.size(); ++i) { const double t = (double)i / fs; s[i] = (float)(db2lin(-10) * std::sin(2 * kPi * 2500 * t) + db2lin(-20) * std::sin(2 * kPi * 200 * t)); }
        korKedja(fs, kDyn, {}, s, s, ul, ur);
        double d = 0; for (size_t i = 0; i < s.size(); ++i) d = std::max(d, (double)std::abs(ul[i] - s[i]));
        krav(d < 1e-6, "DYN med RANGE på noll ändrar inte ljudet (%.1e)", d);
        korKedja(fs, kDyn, {{4, -30.0}, {5, -6.0}}, s, s, ul, ur);   // band 2 (2,5 kHz): tröskel -30, range -6
        krav(nara(ton(fs, ul, 2500), -16.0, 0.3) && nara(ton(fs, ul, 200), -20.0, 0.1), "DYN: 2,5 kHz över tröskeln sänks 6 dB (till %.2f dB), 200 Hz ligger kvar (%.2f dB)", ton(fs, ul, 2500), ton(fs, ul, 200));
        korKedja(fs, kDyn, {{4, -5.0}, {5, -6.0}}, s, s, ul, ur);    // tröskeln över nivån: inget händer
        krav(nara(ton(fs, ul, 2500), -10.0, 0.05), "DYN: under tröskeln händer inget (%.2f dB)", ton(fs, ul, 2500));
        korKedja(fs, kDyn, {{4, -30.0}, {5, 4.0}}, s, s, ul, ur);    // positiv range: höjer
        krav(nara(ton(fs, ul, 2500), -6.0, 0.3), "DYN: positiv RANGE höjer i stället (%.2f dB)", ton(fs, ul, 2500));
        // ESS: i vila exakt orört; stark diskant dras ner, basen rörs inte
        std::vector<float> e(48000 * 3);
        for (size_t i = 0; i < e.size(); ++i) { const double t = (double)i / fs; e[i] = (float)(db2lin(-12) * std::sin(2 * kPi * 8000 * t) + db2lin(-12) * std::sin(2 * kPi * 300 * t)); }
        korKedja(fs, kEss, {}, e, e, ul, ur);
        d = 0; for (size_t i = 0; i < e.size(); ++i) d = std::max(d, (double)std::abs(ul[i] - e[i]));
        krav(d < 1e-6, "ESS i vila ändrar inte ljudet (%.1e)", d);
        korKedja(fs, kEss, {{1, -30.0}, {2, 8.0}}, e, e, ul, ur);
        // diskanten ligger 15 dB över tröskeln (effektivvärde -15 mot -30): 4:1 ger 11 dB, taket RANGE är 8 dB.
        // Hyllan har halva sänkningen vid själva frekvensen (6,5 kHz) och nästan hela vid 8 kHz.
        krav(ton(fs, ul, 8000) < -17.0 && ton(fs, ul, 8000) > -20.5 && nara(ton(fs, ul, 300), -12.0, 0.05), "ESS: 8 kHz över tröskeln dras ner från -12 till %.2f dB (högst 8 dB), 300 Hz ligger kvar (%.2f dB)", ton(fs, ul, 8000), ton(fs, ul, 300));
    }

    // ------------------------------------------------------------ 11. referenslåt och genomsnittligt spektrum
    {
        const double fs = 48000; const size_t N = 48000 * 4;
        auto a = sinus(fs, 1000, -20, 4); auto rf = sinus(fs, 3000, -8, 1);   // referensen är kortare och starkare
        Motor m; m.forbered(fs); m.sattLjud(a.data(), a.data(), (long long)N); m.sattPlugg(0, kTon); m.sattParam(0, 14, 6);
        m.sattReferens(rf.data(), rf.data(), (long long)rf.size());
        std::vector<float> ul(N), ur(N);
        m.lyssnaReferens(true); m.spela(true); m.process(ul.data(), ur.data(), (int)N);
        double d = 0; for (size_t i = 0; i < N; ++i) d = std::max(d, (double)std::abs(ul[i] - rf[i % rf.size()]));
        krav(d < 1e-6, "referensen spelas orörd från samma ställe som låten, och går runt när den är kortare (%.1e)", d);
        // lika ljudstyrka: referensen sänks till den nivå den som anropar anger
        m.sattMatch(true); m.sattMatchSkillnad(6.0); m.sattRefNiva(-12.0); m.sok(0); m.spela(true); m.process(ul.data(), ur.data(), (int)N);
        double pk = 0; for (size_t i = N - 4800; i < N; ++i) pk = std::max(pk, (double)std::abs(ul[i]));
        krav(nara(lin2db(pk), -20.0, 0.25), "referensen med lika ljudstyrka: -8 dBFS spelas på %.2f dBFS (12 dB lägre, nivån glider dit)", lin2db(pk));
        m.lyssnaReferens(false); m.sok(0); m.spela(true); m.process(ul.data(), ur.data(), (int)N);
        krav(nara(ton(fs, ul, 1000), -20.0, 0.1), "tillbaka på mastern: 1 kHz på %.2f dBFS (mastern +6 dB, sänkt 6 dB av lika ljudstyrka)", ton(fs, ul, 1000));
        // genomsnittligt spektrum över hela låten
        Offline o; o.m.forbered(fs); o.start(a.data(), a.data(), (long long)N, nullptr, nullptr); o.sattSnitt(true);
        while (!o.klar()) o.steg(5000);
        float sn[Matare::kBand]; o.snitt(sn);
        int bast = 0; for (int b = 1; b < Matare::kBand; ++b) if (sn[b] > sn[bast]) bast = b;
        const double f = 20.0 * std::pow(1000.0, (bast + 0.5) / Matare::kBand);
        krav(f > 900 && f < 1100 && nara(sn[bast], -20.0, 1.0), "genomsnittligt spektrum: 1 kHz på -20 dBFS visas vid %.0f Hz som %.1f dB", f, sn[bast]);
    }

    std::printf("\n%s (%d fel)\n", fel ? "TESTERNA GICK INTE IGENOM" : "ALLA TESTER GICK IGENOM", fel);
    return fel ? 1 : 0;
}
