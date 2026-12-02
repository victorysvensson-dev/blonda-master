// BLONDA MASTER – mätare.
//  * Ljudstyrka: ITU-R BS.1770-4 / EBU R 128 (momentan 400 ms, kort 3 s, integrerad med grindar, LRA enligt EBU Tech 3342)
//  * Sann topp (true peak): översampling enligt BS.1770-4 bilaga 2, här åtta gånger i stället för fyra
//  * Korrelation, toppar, spektrum (FFT) och goniometer
#pragma once
#include <cstdint>
#include <cstring>
#include <vector>
#include "filter.h"

namespace blonda { namespace master {

constexpr double kTyst = -100.0;   // "ingen signal" i dB/LUFS

// ---------------------------------------------------------------------------------------- översampling för sann topp
// Polyfas-FIR (fönstrad sinc, Kaiser), åtta gånger – dubbelt så tätt som BS.1770-4 kräver, vilket halverar
// det största mätfelet. tryck() tar ett sampel och ger största beloppet av de åtta mellanliggande värdena.
// Fördröjning: värdena ligger 11,1–11,9 sampel bakom det senast inmatade.
class Overs {
public:
    static constexpr int kR = 8;            // gånger
    static constexpr int kT = 24;           // tappar per fas
    static constexpr int kFordrojning = 12; // avrundat uppåt, i sampel
    Overs() {
        const int N = kR * kT;
        const double c = (N - 1) / 2.0, beta = 6.0;
        std::vector<double> proto((size_t)N);
        for (int n = 0; n < N; ++n) {
            const double t = (n - c) / kR;
            const double sinc = std::abs(t) < 1e-12 ? 1.0 : std::sin(kPi * t) / (kPi * t);
            const double r = (n - c) / c;
            proto[(size_t)n] = sinc * bessel0(beta * std::sqrt(std::max(0.0, 1 - r * r))) / bessel0(beta);
        }
        for (int p = 0; p < kR; ++p) {
            double sum = 0;
            for (int i = 0; i < kT; ++i) { k[p][i] = proto[(size_t)(p + kR * i)]; sum += k[p][i]; }
            for (int i = 0; i < kT; ++i) k[p][i] /= sum;
        }
        nolla();
    }
    void nolla() { for (double& v : h) v = 0; pos = 0; }
    inline double tryck(double x) {
        // historiken ligger dubbelt, så att de senaste kT samplen alltid är ett sammanhängande stycke
        h[pos] = x; h[pos + kT] = x;
        const double* d = h + pos + 1;      // äldst först
        double mx = 0;
        for (int p = 0; p < kR; ++p) {
            const double* kk = k[p];
            double acc = 0;
            for (int i = 0; i < kT; ++i) acc += kk[kT - 1 - i] * d[i];
            const double a = std::abs(acc);
            if (a > mx) mx = a;
        }
        pos = pos + 1 == kT ? 0 : pos + 1;
        return mx;
    }
private:
    static double bessel0(double x) {
        double s = 1, t = 1;
        for (int i = 1; i < 60; ++i) { t *= (x / (2.0 * i)) * (x / (2.0 * i)); s += t; if (t < 1e-15 * s) break; }
        return s;
    }
    double k[kR][kT];
    double h[2 * kT];
    int pos = 0;
};

// ---------------------------------------------------------------------------------------- ljudstyrka
class Ljudstyrka {
public:
    void forbered(double fs_) {
        fs = fs_;
        del = std::max(1, (int)std::lround(fs * 0.1));
        // K-vägning (BS.1770): hyllfilter + högpass, räknade för den aktuella samplingsfrekvensen
        {
            const double f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
            const double K = std::tan(kPi * f0 / fs), Vh = std::pow(10.0, G / 20.0), Vb = std::pow(Vh, 0.4996667741545416);
            const double a0 = 1 + K / Q + K * K;
            k1.b0 = (Vh + Vb * K / Q + K * K) / a0; k1.b1 = 2 * (K * K - Vh) / a0; k1.b2 = (Vh - Vb * K / Q + K * K) / a0;
            k1.a1 = 2 * (K * K - 1) / a0; k1.a2 = (1 - K / Q + K * K) / a0;
        }
        {
            const double f0 = 38.13547087602444, Q = 0.5003270373238773;
            const double K = std::tan(kPi * f0 / fs), a0 = 1 + K / Q + K * K;
            k2.b0 = 1; k2.b1 = -2; k2.b2 = 1; k2.a1 = 2 * (K * K - 1) / a0; k2.a2 = (1 - K / Q + K * K) / a0;
        }
        nolla();
    }
    void nolla() {
        for (auto& f : flt) f.nolla();
        acc = 0; n = 0; ri = 0; antal = 0;
        for (double& v : ring) v = 0;
        hi.nolla(); hk.nolla();
        mom = kort = integ = kTyst; omfang = 0;
    }
    inline void tick(double l, double r) {
        l = flt[1].tick(k2, flt[0].tick(k1, l));
        r = flt[3].tick(k2, flt[2].tick(k1, r));
        acc += l * l + r * r;
        if (++n >= del) { delKlar(acc / del); acc = 0; n = 0; }
    }
    double momentan() const { return mom; }      // LUFS, 400 ms
    double kortvarig() const { return kort; }     // LUFS, 3 s
    double integrerad() const { return integ; }   // LUFS, hela mätningen, med grindar
    double lra() const { return omfang; }         // LU
    bool kortFull() const { return antal >= 30; }

    static double lufs(double p) { return p > 1e-12 ? -0.691 + 10.0 * std::log10(p) : kTyst; }

private:
    struct Hist {   // 0,1 LU per fack från -70 LUFS; antal och summerad effekt per fack
        static constexpr int kN = 800;
        uint32_t cnt[kN]; double sum[kN];
        void nolla() { std::memset(cnt, 0, sizeof(cnt)); for (double& v : sum) v = 0; }
        void lagg(double p) {
            const double l = lufs(p);
            if (l < -70.0) return;
            const int i = std::min(kN - 1, (int)((l + 70.0) * 10.0));
            ++cnt[i]; sum[i] += p;
        }
        // medeleffekt och antal från fack i0 och uppåt
        double medel(int i0, uint64_t* antalUt = nullptr) const {
            double s = 0; uint64_t c = 0;
            for (int i = std::max(0, i0); i < kN; ++i) { s += sum[i]; c += cnt[i]; }
            if (antalUt) *antalUt = c;
            return c ? s / (double)c : 0.0;
        }
        static int fack(double l) { return (int)std::lround((l + 70.0) * 10.0); }
    };

    void delKlar(double p) {
        ring[ri] = p; ri = ri + 1 == 30 ? 0 : ri + 1;
        if (antal < 30) ++antal;
        auto medelSenaste = [&](int k) {
            double s = 0; int j = ri;
            for (int i = 0; i < k; ++i) { j = j == 0 ? 29 : j - 1; s += ring[j]; }
            return s / k;
        };
        if (antal >= 4) {
            const double pm = medelSenaste(4);
            mom = lufs(pm);
            hi.lagg(pm);
            // integrerad: absolut grind -70 LUFS, relativ grind 10 LU under det absolut grindade medlet
            const double pa = hi.medel(0);
            if (pa > 0) {
                const double pr = hi.medel(Hist::fack(lufs(pa) - 10.0));
                integ = pr > 0 ? lufs(pr) : lufs(pa);
            }
        }
        kort = lufs(medelSenaste(std::min(antal, 30)));
        if (antal >= 30) {
            hk.lagg(medelSenaste(30));
            // LRA: absolut grind -70, relativ grind 20 LU under medlet, sedan 10:e till 95:e percentilen
            const double pa = hk.medel(0);
            if (pa > 0) {
                const int i0 = std::max(0, Hist::fack(lufs(pa) - 20.0));
                uint64_t tot = 0;
                for (int i = i0; i < Hist::kN; ++i) tot += hk.cnt[i];
                if (tot > 1) {
                    const double m10 = 0.10 * (double)(tot - 1), m95 = 0.95 * (double)(tot - 1);
                    uint64_t c = 0; int lo = -1, hiI = -1;
                    for (int i = i0; i < Hist::kN; ++i) {
                        c += hk.cnt[i];
                        if (lo < 0 && (double)c > m10) lo = i;
                        if (hiI < 0 && (double)c > m95) { hiI = i; break; }
                    }
                    omfang = (lo >= 0 && hiI >= lo) ? (hiI - lo) * 0.1 : 0.0;
                }
            }
        }
    }

    double fs = 48000;
    Koeff k1, k2;
    Biquad flt[4];
    double acc = 0; int n = 0, del = 4800;
    double ring[30]; int ri = 0, antal = 0;
    Hist hi, hk;
    double mom = kTyst, kort = kTyst, integ = kTyst, omfang = 0;
};

// ---------------------------------------------------------------------------------------- FFT (radix 2)
class Fft {
public:
    explicit Fft(int n_) : n(n_), cosT((size_t)n_ / 2), sinT((size_t)n_ / 2), rev((size_t)n_) {
        for (int i = 0; i < n / 2; ++i) { cosT[(size_t)i] = std::cos(2 * kPi * i / n); sinT[(size_t)i] = std::sin(2 * kPi * i / n); }
        int bits = 0; while ((1 << bits) < n) ++bits;
        for (int i = 0; i < n; ++i) { int r = 0; for (int b = 0; b < bits; ++b) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[(size_t)i] = r; }
    }
    void kor(float* re, float* im) const {
        for (int i = 0; i < n; ++i) { const int j = rev[(size_t)i]; if (j > i) { std::swap(re[i], re[j]); std::swap(im[i], im[j]); } }
        for (int len = 2; len <= n; len <<= 1) {
            const int half = len / 2, step = n / len;
            for (int i = 0; i < n; i += len)
                for (int k = 0; k < half; ++k) {
                    const float c = (float)cosT[(size_t)(k * step)], s = (float)sinT[(size_t)(k * step)];
                    const float tr = re[i + k + half] * c + im[i + k + half] * s;
                    const float ti = im[i + k + half] * c - re[i + k + half] * s;
                    re[i + k + half] = re[i + k] - tr; im[i + k + half] = im[i + k] - ti;
                    re[i + k] += tr; im[i + k] += ti;
                }
        }
    }
    int n;
private:
    std::vector<double> cosT, sinT; std::vector<int> rev;
};

// ---------------------------------------------------------------------------------------- allt det som visas
class Matare {
public:
    static constexpr int kFft = 4096;
    static constexpr int kBand = 96;       // spektrumets staplar, 20 Hz – 20 kHz logaritmiskt
    static constexpr int kGon = 256;       // goniometerns punkter (par)

    Matare() : fft(kFft), ringM((size_t)kFft), re((size_t)kFft), im((size_t)kFft), fonster((size_t)kFft) {
        for (int i = 0; i < kFft; ++i) fonster[(size_t)i] = (float)(0.5 - 0.5 * std::cos(2 * kPi * i / (kFft - 1)));
        for (float& v : band) v = (float)kTyst;
        for (float& v : gon) v = 0;
    }
    void forbered(double fs_) {
        fs = fs_; ls.forbered(fs);
        fall = std::exp(-1.0 / (fs * 0.6));           // topparnas fall, ungefär 14 dB/s
        kk = 1.0 - std::exp(-1.0 / (fs * 0.25));      // korrelationens tröghet
        gonSteg = std::max(1, (int)std::lround(fs / 48000.0 * 4));
        nolla();
    }
    void nolla() {
        ls.nolla(); osL.nolla(); osR.nolla();
        pkL = pkR = 0; tpNu = 0; tpMax = 0; sLR = sLL = sRR = 0; korr = 0;
        std::fill(ringM.begin(), ringM.end(), 0.0f); rw = 0; gw = 0; gn = 0; klipp = 0;
    }
    void nollaMax() { tpMax = 0; klipp = 0; }
    inline void tick(double l, double r) {
        ls.tick(l, r);
        const double al = std::abs(l), ar = std::abs(r);
        pkL = al > pkL ? al : pkL * fall;
        pkR = ar > pkR ? ar : pkR * fall;
        double tp = std::max(osL.tryck(l), osR.tryck(r));
        tp = std::max(tp, std::max(al, ar));
        tpNu = tp > tpNu ? tp : tpNu * fall;
        if (tp > tpMax) tpMax = tp;
        if (al >= 1.0 || ar >= 1.0) ++klipp;
        sLR += kk * (l * r - sLR); sLL += kk * (l * l - sLL); sRR += kk * (r * r - sRR);
        ringM[(size_t)rw] = (float)(0.5 * (l + r)); rw = rw + 1 == kFft ? 0 : rw + 1;
        if (++gn >= gonSteg) { gn = 0; gon[2 * gw] = (float)l; gon[2 * gw + 1] = (float)r; gw = gw + 1 == kGon ? 0 : gw + 1; }
    }
    double korrelation() const { const double d = std::sqrt(sLL * sRR); return d > 1e-12 ? sLR / d : 0.0; }

    // de senaste kFft samplens effekt per band (starkaste frekvensen i varje band), utan utjämning
    void rutaBand(double* ut) {
        for (int i = 0; i < kFft; ++i) { re[(size_t)i] = ringM[(size_t)((rw + i) % kFft)] * fonster[(size_t)i]; im[(size_t)i] = 0; }
        fft.kor(re.data(), im.data());
        for (int b = 0; b < kBand; ++b) {
            const double f0 = 20.0 * std::pow(1000.0, (double)b / kBand), f1 = 20.0 * std::pow(1000.0, (double)(b + 1) / kBand);
            int i0 = (int)std::floor(f0 * kFft / fs), i1 = (int)std::ceil(f1 * kFft / fs);
            i0 = std::max(1, i0); i1 = std::min(kFft / 2 - 1, std::max(i1, i0 + 1));
            double mx = 0;
            for (int i = i0; i < i1; ++i) { const double m = (double)re[(size_t)i] * re[(size_t)i] + (double)im[(size_t)i] * im[(size_t)i]; if (m > mx) mx = m; }
            ut[b] = i0 >= kFft / 2 - 1 ? 0.0 : mx;
        }
    }
    // effekt per band -> dB som de visas: lite lutning (3 dB/oktav) så att musik ser jämn ut, som i de flesta analysatorer
    static double bandDb(double effekt, int b) {
        const double norm = 2.0 / (kFft * 0.5);   // Hann-fönstrets förstärkning är 0,5
        const double fc = 20.0 * std::pow(1000.0, (b + 0.5) / kBand);
        return effekt > 0 ? std::max(kTyst, lin2db(std::sqrt(effekt) * norm) + 3.0 * std::log2(fc / 1000.0)) : kTyst;
    }
    // räknar spektrumets staplar (dB) ur de senaste kFft samplen; anropas av den som visar (inte per sampel)
    void spektrum() {
        double e[kBand];
        rutaBand(e);
        for (int b = 0; b < kBand; ++b) { const double v = bandDb(e[b], b); band[b] = (float)(v > band[b] ? v : band[b] + 0.35 * (v - band[b])); }
    }

    Ljudstyrka ls;
    double pkL = 0, pkR = 0, tpNu = 0, tpMax = 0;
    uint32_t klipp = 0;
    float band[kBand];
    float gon[2 * kGon];
    int gw = 0;
private:
    double fs = 48000, fall = 0.9999, kk = 0.0001;
    Overs osL, osR;
    double sLR = 0, sLL = 0, sRR = 0, korr = 0;
    Fft fft;
    std::vector<float> ringM, re, im, fonster;
    int rw = 0, gn = 0, gonSteg = 4;
};

}}  // namespace
