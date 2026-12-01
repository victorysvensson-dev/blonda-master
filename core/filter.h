// BLONDA MASTER – filter: biquad (TDF2, dubbel precision) och filterkonstruktioner.
// Klockfiltret är "matchat" (Vicanek 2016): kurvan följer det analoga filtret ända upp till halva
// samplingsfrekvensen i stället för att tryckas ihop där, som vanliga digitala klockfilter gör.
#pragma once
#include <algorithm>
#include <cmath>

namespace blonda { namespace master {

constexpr double kPi = 3.14159265358979323846;
inline double db2lin(double d) { return std::pow(10.0, d / 20.0); }
inline double lin2db(double x) { return x > 1e-12 ? 20.0 * std::log10(x) : -240.0; }

struct Koeff { double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0; };

struct Biquad {
    double z1 = 0, z2 = 0;
    inline double tick(const Koeff& k, double x) {
        const double y = k.b0 * x + z1;
        z1 = k.b1 * x - k.a1 * y + z2;
        z2 = k.b2 * x - k.a2 * y;
        return y;
    }
    void nolla() { z1 = z2 = 0; }
};

// förstärkningen (linjärt) vid frekvensen f
inline double magn(const Koeff& k, double f, double fs) {
    const double w = 2.0 * kPi * f / fs;
    const double c1 = std::cos(w), s1 = std::sin(w), c2 = std::cos(2 * w), s2 = std::sin(2 * w);
    const double nr = k.b0 + k.b1 * c1 + k.b2 * c2, ni = -(k.b1 * s1 + k.b2 * s2);
    const double dr = 1.0 + k.a1 * c1 + k.a2 * c2, di = -(k.a1 * s1 + k.a2 * s2);
    return std::sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}

inline double klampF(double f, double fs) { return std::min(std::max(f, 5.0), fs * 0.49); }

inline Koeff normera(double b0, double b1, double b2, double a0, double a1, double a2) {
    Koeff k; k.b0 = b0 / a0; k.b1 = b1 / a0; k.b2 = b2 / a0; k.a1 = a1 / a0; k.a2 = a2 / a0; return k;
}

inline Koeff hogpass(double fs, double f, double q = 0.70710678) {
    const double w = 2 * kPi * klampF(f, fs) / fs, c = std::cos(w), al = std::sin(w) / (2 * q);
    return normera((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
}
inline Koeff lagpass(double fs, double f, double q = 0.70710678) {
    const double w = 2 * kPi * klampF(f, fs) / fs, c = std::cos(w), al = std::sin(w) / (2 * q);
    return normera((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
}
inline Koeff lagHylla(double fs, double f, double gdb, double q = 0.70710678) {
    const double A = std::pow(10.0, gdb / 40.0), w = 2 * kPi * klampF(f, fs) / fs, c = std::cos(w);
    const double al = std::sin(w) / (2 * q), s = 2 * std::sqrt(A) * al;
    return normera(A * ((A + 1) - (A - 1) * c + s), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - s),
                   (A + 1) + (A - 1) * c + s, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - s);
}
inline Koeff hogHylla(double fs, double f, double gdb, double q = 0.70710678) {
    const double A = std::pow(10.0, gdb / 40.0), w = 2 * kPi * klampF(f, fs) / fs, c = std::cos(w);
    const double al = std::sin(w) / (2 * q), s = 2 * std::sqrt(A) * al;
    return normera(A * ((A + 1) + (A - 1) * c + s), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - s),
                   (A + 1) - (A - 1) * c + s, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - s);
}

// Matchat klockfilter. Analog förebild: H(s) = (s² + s·A·w0/Q + w0²) / (s² + s·w0/(A·Q) + w0²), A = 10^(dB/40),
// alltså samma kurva som det vanliga (RBJ) klockfiltret har långt under halva samplingsfrekvensen.
// Sänkningar är exakta spegelbilder av höjningar (höjningens filter, inverterat).
inline Koeff klocka(double fs, double f, double gdb, double q) {
    if (std::abs(gdb) < 1e-6) return Koeff{};
    const bool sank = gdb < 0;
    const double G = db2lin(std::abs(gdb));           // toppens förstärkning, >= 1
    const double A = std::sqrt(G);
    const double w0 = 2 * kPi * klampF(f, fs) / fs;
    const double qq = 1.0 / (2.0 * std::max(0.05, q) * A);      // dämpningen i nämnaren
    const double a2 = std::exp(-2 * qq * w0);
    const double a1 = qq <= 1.0 ? -2 * std::exp(-qq * w0) * std::cos(std::sqrt(1 - qq * qq) * w0)
                                : -2 * std::exp(-qq * w0) * std::cosh(std::sqrt(qq * qq - 1) * w0);
    const double s = std::sin(w0 / 2), p1 = s * s, p0 = 1 - p1, p2 = 4 * p0 * p1;
    const double A0 = (1 + a1 + a2) * (1 + a1 + a2), A1 = (1 - a1 + a2) * (1 - a1 + a2), A2 = -4 * a2;
    const double R1 = (A0 * p0 + A1 * p1 + A2 * p2) * G * G;
    const double R2 = (-A0 + A1 + 4 * (p0 - p1) * A2) * G * G;
    const double B0 = A0;
    const double B2 = (R1 - R2 * p1 - B0) / (4 * p1 * p1);
    const double B1 = R2 + B0 + 4 * (p1 - p0) * B2;
    Koeff k;
    if (B1 < 0 || !(B0 > 0)) {
        // matchningen går inte (kan hända allra närmast halva samplingsfrekvensen): vanligt klockfilter
        const double c = std::cos(w0), al = std::sin(w0) / (2 * std::max(0.05, q));
        k = normera(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A);
    } else {
        const double W = 0.5 * (std::sqrt(B0) + std::sqrt(B1));
        const double b0 = 0.5 * (W + std::sqrt(std::max(0.0, W * W + B2)));
        const double b1 = 0.5 * (std::sqrt(B0) - std::sqrt(B1));
        const double b2 = -B2 / (4 * b0);
        k.b0 = b0; k.b1 = b1; k.b2 = b2; k.a1 = a1; k.a2 = a2;
    }
    if (sank) {   // invertera: täljare och nämnare byter plats
        Koeff i; i.b0 = 1 / k.b0; i.b1 = k.a1 / k.b0; i.b2 = k.a2 / k.b0; i.a1 = k.b1 / k.b0; i.a2 = k.b2 / k.b0; return i;
    }
    return k;
}

// den analoga förebildens förstärkning (för tester och för kurvan i gränssnittet)
inline double klockaAnalog(double f, double f0, double gdb, double q) {
    const double A = std::pow(10.0, gdb / 40.0), x = f / f0;
    const double re = 1 - x * x, n = x * A / q, d = x / (A * q);
    return std::sqrt((re * re + n * n) / (re * re + d * d));
}

}}  // namespace
