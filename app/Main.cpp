// BLONDA MASTER – Mac-appen. Samma gränssnitt som webben (ui/) i en WebView, och samma ljudkärna (core/) direkt i C++.
// Appen läser ljudfiler, spelar dem genom kedjan, analyserar hela låten i bakgrunden och exporterar WAV.
// Meddelandena till och från gränssnittet är desamma som webbens brygga använder (ui/bridge.js).
#include <BinaryData.h>
#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include <juce_audio_utils/juce_audio_utils.h>
#include <juce_gui_extra/juce_gui_extra.h>

#include "auto.h"

#ifndef MASTER_VERSION
 #define MASTER_VERSION "0.0.0"
#endif

static bool gTestLjud = false;   // --test-audio
static bool gUiOk = false;       // gränssnittet har hört av sig
// iOS: filväljaren måste visas från appens eget fönster. Utan förälder skapar JUCE ett eget fönster för den, och
// det fönstret visas inte på nyare iOS - då händer ingenting när man trycker på ADD.
#if JUCE_IOS
 #define VALJARE_I(komp) , true, false, (komp)
#else
 #define VALJARE_I(komp)
#endif
static bool gTestSess = false;   // --test-session (med --test-ui): sparar och öppnar sessioner med två provlåtar och skriver ut hur det gick
static bool gTestValj = false;   // --test-valj (med --test-ui): öppnar filväljaren efter en stund, så att bygget kan ta en bild av den
static bool gTestUi = false;     // --test-ui: avslutar med 0 när gränssnittet har startat (används för att prova sandlådan)
static bool gIngenVakt = false;  // --no-watchdog: bara för att visa att självtestet faller utan vakten
#if JUCE_IOS
bool masterJusteraWebbvy(void* nativeView);   // app/ios_webbvy.mm
#endif
#if JUCE_MAC
// app/mac_webbvy.mm
void masterSlappInstallera(void (*fn)(void*, const char* const*, int), void* vem);
bool masterSlappAnmal(void* nativeView);
int masterSlappSjalvtest();
// Sandlådan (App Store-bygget) får bara läsa filer man själv har valt, och bara tills appen stängs. Ett bokmärke
// låter en sparad session hitta och öppna samma filer igen nästa gång. Svaren är malloc-strängar (eller nullptr).
char* masterBokmarkeSkapa(const char* vag);
char* masterBokmarkeLos(const char* base64);
#endif

namespace bm = blonda::master;

namespace {
const char* mimeFor(const juce::String& file) {
    const auto ext = file.fromLastOccurrenceOf(".", false, false).toLowerCase();
    if (ext == "html") return "text/html; charset=utf-8";
    if (ext == "css") return "text/css; charset=utf-8";
    if (ext == "js") return "text/javascript; charset=utf-8";
    if (ext == "woff2") return "font/woff2";
    if (ext == "svg") return "image/svg+xml";
    if (ext == "png") return "image/png";
    return "application/octet-stream";
}

struct Lat {   // en inläst låt
    juce::String id;
    juce::AudioBuffer<float> buf;   // alltid två kanaler
    double fs = 48000; int bits = 0; bool flyt = false; int ch = 2;
    double oLufs = bm::kTyst, oTp = bm::kTyst, oLra = 0;
};

juce::var tal(double v) { return std::isfinite(v) ? juce::var(v) : juce::var(bm::kTyst); }

// läser en ljudfil till två kanaler; ger null och en feltext om det inte går
std::shared_ptr<Lat> lasFil(juce::AudioFormatManager& format, const juce::File& f, juce::String& felText) {
    auto ny = std::make_shared<Lat>();
    std::unique_ptr<juce::AudioFormatReader> r(format.createReaderFor(f));
    if (r == nullptr) felText = "This file type cannot be read. Use WAV or AIFF.";
    else if (r->lengthInSamples <= 0) felText = "The file is empty.";
    else if (r->lengthInSamples > 0x7fffff00LL) felText = "The file is too long.";
    else {
        const int n = (int)r->lengthInSamples;
        ny->fs = r->sampleRate; ny->bits = (int)r->bitsPerSample; ny->flyt = r->usesFloatingPointData; ny->ch = (int)r->numChannels;
        ny->buf.setSize(2, n);
        if (!r->read(&ny->buf, 0, n, 0, true, true)) felText = "The file could not be read.";
        else if (r->numChannels == 1) ny->buf.copyFrom(1, 0, ny->buf, 0, 0, n);
    }
    return felText.isEmpty() ? ny : nullptr;
}

// skriver en WAV (16 bitar: med dither). Först till en fil bredvid, sedan namnbyte, så att en halv fil aldrig
// ligger kvar under rätt namn. Ger en feltext, eller tomt när det gick bra.
// samplingsfrekvens vid export (0 = samma som låten): sätts av gränssnittet när en export eller batchexport startas
static std::atomic<double> gExpFs { 0.0 };
static double expFsFor(double latFs) { const double v = gExpFs.load(); return (v >= 8000 && v <= 384000 && std::abs(v - latFs) > 0.5) ? v : 0.0; }
// byter samplingsfrekvens på en inläst låt (före kedjan, så att limiterns tak gäller i den frekvens filen får).
// framsteg får 0..1 och svarar falskt om jobbet ska avbrytas; då lämnas låten orörd och svaret är falskt.
// utsnitt (trim) vid export av den öppna låten, i sekunder från början och från slutet (0 = inget)
static std::atomic<double> gTrimA { 0.0 }, gTrimB { 0.0 };
// skär bort början och slutet av en inläst låt (en kopia: den öppna låten rörs inte)
static void beskarLat(Lat& l, double aSek, double bSek) {
    const int n = l.buf.getNumSamples();
    const int a = (int)juce::jlimit(0.0, (double)n, std::round(std::max(0.0, aSek) * l.fs)), b = n - (int)juce::jlimit(0.0, (double)n, std::round(std::max(0.0, bSek) * l.fs));
    if ((a <= 0 && b >= n) || b - a < 16) return;
    juce::AudioBuffer<float> ny(l.buf.getNumChannels(), b - a);
    for (int c = 0; c < ny.getNumChannels(); ++c) ny.copyFrom(c, 0, l.buf, c, a, b - a);
    l.buf = std::move(ny);
}
static bool omsamplaLat(Lat& l, double tillFs, const std::function<bool(double)>& framsteg) {
    static const bm::Omsamplare om;
    const long long n = l.buf.getNumSamples(), nUt = bm::Omsamplare::langd(n, l.fs, tillFs);
    juce::AudioBuffer<float> ut(2, (int)nUt);
    const long long bit = 16384;
    for (long long a = 0; a < nUt; a += bit) {
        const long long b = std::min(nUt, a + bit);
        for (int c = 0; c < 2; ++c) om.bit(l.buf.getReadPointer(c), n, l.fs, tillFs, ut.getWritePointer(c), a, b);
        if (!framsteg((double)b / (double)nUt)) return false;
    }
    l.buf = std::move(ut); l.fs = tillFs;
    return true;
}
// toning vid export, i sekunder (0 = ingen): sätts av gränssnittet när en export eller batchexport startas
static std::atomic<float> gFadeIn { 0.0f }, gFadeUt { 0.0f };
juce::String skrivWav(const juce::File& mal, juce::AudioBuffer<float>& ut, double fs, int bits) {
    if (gFadeIn.load() > 0 || gFadeUt.load() > 0) bm::tona(ut.getWritePointer(0), ut.getWritePointer(1), ut.getNumSamples(), fs, gFadeIn.load(), gFadeUt.load());
    if (bits == 16) { uint32_t st = (uint32_t)juce::Time::currentTimeMillis() | 1u; bm::ditra16(ut.getWritePointer(0), ut.getNumSamples(), st); bm::ditra16(ut.getWritePointer(1), ut.getNumSamples(), st); }
    // I App Store-bygget (sandlådan) får appen bara skriva till just den fil man valde, inte bredvid den:
    // går det inte att skapa filen bredvid skrivs den i temp-mappen och kopieras sedan dit.
    auto tmp = mal.getSiblingFile(mal.getFileName() + ".part");
    tmp.deleteFile();
    bool bredvid = true;
    juce::String felText;
    {
        std::unique_ptr<juce::OutputStream> strom = tmp.createOutputStream();
        if (strom == nullptr) {
            bredvid = false;
            tmp = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("blonda-master-" + juce::Uuid().toString() + ".part");
            strom = tmp.createOutputStream();
        }
        if (strom == nullptr) felText = "The file could not be written there.";
        else {
            juce::WavAudioFormat wav;
            auto skrivare = wav.createWriterFor(strom, juce::AudioFormatWriterOptions {}.withSampleRate(fs).withNumChannels(2).withBitsPerSample(bits));
            if (skrivare == nullptr) felText = "The WAV file could not be created.";
            else if (!skrivare->writeFromAudioSampleBuffer(ut, 0, ut.getNumSamples())) felText = "Writing failed (is the disk full?).";
        }
    }
    if (felText.isEmpty()) {
        const bool ok = bredvid ? tmp.moveFileTo(mal) : tmp.copyFileTo(mal);
        if (!ok) felText = "The file could not be saved under that name.";
        if (!bredvid) tmp.deleteFile();
    }
    if (felText.isNotEmpty()) tmp.deleteFile();
    return felText;
}

// en plugg i en kedja som skickas med ett batchjobb
struct Mod { int typ = 0; bool pa = true; double p[bm::kMaxParam] = {}; };

// AUTO:s kedja som lista för gränssnittet: [{ typ, on, p: [...] }], bara de pluggar som används
juce::var autoMods(const bm::Auto::Resultat& r) {
    juce::Array<juce::var> mods;
    for (int s = 0; s < bm::Auto::kPlatser; ++s) {
        if (!r.typ[s]) continue;
        juce::DynamicObject::Ptr o = new juce::DynamicObject();
        juce::Array<juce::var> p; for (double v : r.p[s]) p.add(v);
        o->setProperty("typ", r.typ[s]); o->setProperty("on", true); o->setProperty("p", p);
        mods.add(o.get());
    }
    return mods;
}
}  // namespace

// ============================================================================================ fönstrets innehåll
class Huvud : public juce::Component, public juce::FileDragAndDropTarget, private juce::AudioIODeviceCallback, private juce::Timer, private juce::ChangeListener {
public:
    Huvud()
        : web(juce::WebBrowserComponent::Options {}
                  .withBackend(juce::WebBrowserComponent::Options::Backend::webview2)
                  .withWinWebView2Options(juce::WebBrowserComponent::Options::WinWebView2 {}.withUserDataFolder(
                      juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("BLONDA MASTER")))
                  .withNativeIntegrationEnabled()
                  .withKeepPageLoadedWhenBrowserIsHidden()
                  .withEventListener("master", [this](juce::var m) { franGranssnittet(m); })
                  .withResourceProvider([this](const juce::String& u) { return resurs(u); })) {
       #if JUCE_IOS
        stadaGammalt(importMapp(), 30); stadaGammalt(sessMapp(), 30);   // kopior som inte rörts på en månad
       #endif
        format.registerBasicFormats();
        motor.forbered(48000);
        inL.resize(kIn); inR.resize(kIn); utL.resize(kUt); utR.resize(kUt);
        addAndMakeVisible(web);
        web.goToURL(juce::WebBrowserComponent::getResourceProviderRoot());
        setSize(1280, 800);
        const auto fel = enheter.initialiseWithDefaultDevices(0, 2);
        if (fel.isNotEmpty()) startFel = fel;
        enheter.addAudioCallback(this);
        const auto sparad = enhetsfil().existsAsFile() ? enhetsfil().loadFileAsString().trim() : juce::String();
        onskadUt = sparad;   // den utgång som valdes förra gången; finns den inte nu tas den i bruk när den dyker upp
        if (sparad.isNotEmpty() && utgangar().contains(sparad)) valjUtgang(sparad, false);
        enheter.addChangeListener(this);
        if (gTestLjud) sjalvtestLjud();
       #if JUCE_MAC
        masterSlappInstallera(&Huvud::slapptPaWebbvyn, this);
       #endif
        startTimerHz(30);
    }
    ~Huvud() override {
       #if JUCE_MAC
        masterSlappInstallera(nullptr, nullptr);
       #endif
        stopTimer();
        ++omgang; stang = true;
        pool.removeAllJobs(true, 8000);
        poolB.removeAllJobs(true, 8000);
        enheter.removeChangeListener(this);
        enheter.removeAudioCallback(this);
    }
    void resized() override { web.setBounds(getLocalBounds()); }
    void paint(juce::Graphics& g) override { g.fillAll(juce::Colour(0xfff5f5f5)); }

    // filer som appen startades med (läggs i listan när gränssnittet är redo)
    void oppnaVidStart(const juce::StringArray& vagar) { if (redo) taEmot(vagar); else vidStart.addArray(vagar); }
    // Filer som kommer utifrån (öppnade i Finder eller Filer, släppta på fönstret): en sessionsfil (.blondamaster) öppnas
    // som session, allt annat läggs i låtlistan. Adresser (file://, från iOS) läses genom adressen, som filer valda i Filer.
    void taEmot(const juce::StringArray& vagar) {
        juce::StringArray ljud; juce::Array<juce::URL> adresser; bool sessionTagen = false;
        for (const auto& v : vagar) {
            const bool adress = v.startsWithIgnoreCase("file://");
            const auto namn = adress ? juce::URL::removeEscapeChars(juce::URL(v).getFileName()) : juce::File(v).getFileName();
            if (namn.endsWithIgnoreCase(".blondamaster")) {
                if (sessionTagen) continue;
                sessionTagen = true;
                if (adress) sessionFranAdress(juce::URL(v));
                else { const juce::File f(v); sessFil = f; sessionLas(f, f.getFileNameWithoutExtension(), false); }
            }
            else if (adress) adresser.add(juce::URL(v));
            else ljud.add(v);
        }
        if (!ljud.isEmpty()) laggTill(ljud);
        if (!adresser.isEmpty()) hamtaIn(adresser);
    }

    // ---------------------------------------------------------------- filer släppta på fönstret
    bool isInterestedInFileDrag(const juce::StringArray&) override { return true; }
    void filesDropped(const juce::StringArray& slappta, int, int) override { taEmot(slappta); }
   #if JUCE_MAC
    // filer som släpps på webbvyn (hela fönstret): kommer från mac_webbvy.mm, på huvudtråden
    static void slapptPaWebbvyn(void* vem, const char* const* vagar, int antal) {
        juce::StringArray s; for (int i = 0; i < antal; i++) s.add(juce::String::fromUTF8(vagar[i]));
        juce::Component::SafePointer<Huvud> h(static_cast<Huvud*>(vem));
        juce::MessageManager::callAsync([h, s] { if (h != nullptr) h->taEmot(s); });
    }
   #endif

private:
    // ---------------------------------------------------------------- ljudet
    void audioDeviceAboutToStart(juce::AudioIODevice* d) override {
        const juce::SpinLock::ScopedLockType l(las);
        enhetFs = d->getCurrentSampleRate();
        rsL.reset(); rsR.reset(); kvar = 0;
    }
    void audioDeviceStopped() override {}
    void audioDeviceIOCallbackWithContext(const float* const*, int, float* const* ut, int antalUt, int n, const juce::AudioIODeviceCallbackContext&) override {
        juce::ScopedNoDenormals ingaDenormaler;
        blockRakna.fetch_add(1, std::memory_order_relaxed);   // vakten ser på den här att ljudet verkligen går
        for (int c = 0; c < antalUt; ++c) if (ut[c]) juce::FloatVectorOperations::clear(ut[c], n);
        const juce::SpinLock::ScopedTryLockType l(las);
        if (!l.isLocked() || antalUt < 1 || enhetFs <= 0) return;   // en låt byts just nu: tyst det här blocket
        const double kvot = motor.samplingsfrekvens() / enhetFs;
        int gjort = 0;
        while (gjort < n) {
            const int m = juce::jmin(kUt, n - gjort);
            if (std::abs(kvot - 1.0) < 1e-9) motor.process(utL.data(), utR.data(), m);
            else {
                // låten har en annan samplingsfrekvens än ljudkortet: lyssningen samplas om (exporten berörs inte)
                const int behov = juce::jmin(kIn - kvar, (int)std::ceil(m * kvot) + 8 - kvar);
                if (behov > 0) { motor.process(inL.data() + kvar, inR.data() + kvar, behov); kvar += behov; }
                const int a = rsL.process(kvot, inL.data(), utL.data(), m);
                rsR.process(kvot, inR.data(), utR.data(), m);
                const int anvant = juce::jlimit(0, kvar, a);
                kvar -= anvant;
                if (kvar > 0) { std::memmove(inL.data(), inL.data() + anvant, (size_t)kvar * sizeof(float)); std::memmove(inR.data(), inR.data() + anvant, (size_t)kvar * sizeof(float)); }
            }
            if (antalUt >= 2 && ut[0] && ut[1]) { std::memcpy(ut[0] + gjort, utL.data(), (size_t)m * sizeof(float)); std::memcpy(ut[1] + gjort, utR.data(), (size_t)m * sizeof(float)); }
            else if (ut[0]) for (int i = 0; i < m; ++i) ut[0][gjort + i] = 0.5f * (utL[(size_t)i] + utR[(size_t)i]);
            gjort += m;
        }
    }

    // ---------------------------------------------------------------- till gränssnittet
    // Allt som skickas till gränssnittet går som JSON-text i ren ASCII (andra tecken som \\uXXXX). Tecken som å, ä, ö
    // i t.ex. filnamn kom annars inte fram: hela meddelandet försvann på vägen till webbvyn.
    void skicka(const juce::var& m) {
        const auto json = juce::JSON::toString(m, true);
        juce::String ascii;
        ascii.preallocateBytes((size_t)json.getNumBytesAsUTF8() + 64);
        for (auto t = json.getCharPointer(); !t.isEmpty();) {
            const auto c = (juce::uint32)t.getAndAdvance();
            if (c < 128) ascii << (char)c;
            else if (c < 0x10000) ascii << "\\u" << juce::String::toHexString((int)c).paddedLeft('0', 4);
            else { const auto v = c - 0x10000; ascii << "\\u" << juce::String::toHexString((int)(0xd800 + (v >> 10))) << "\\u" << juce::String::toHexString((int)(0xdc00 + (v & 0x3ff))); }
        }
        web.emitEventIfBrowserIsVisible("master", juce::var(ascii));
    }
    static juce::DynamicObject::Ptr medd(const char* t) { juce::DynamicObject::Ptr o = new juce::DynamicObject(); o->setProperty("t", t); return o; }
    void fel(const juce::String& text) { auto o = medd("fel"); o->setProperty("fel", text); skicka(o.get()); }

    void timerCallback() override {
       #if JUCE_IOS
        if (!slappAnmald && ++webbvyRakna >= 10) { webbvyRakna = 0; if (auto* p = getPeer()) slappAnmald = masterJusteraWebbvy(p->getNativeHandle()); }
       #endif
       #if JUCE_MAC
        if (!slappAnmald && ++webbvyRakna >= 30) { webbvyRakna = 0; if (auto* p = getPeer()) slappAnmald = masterSlappAnmal(p->getNativeHandle()); }
       #endif
        if (!redo) return;
        if (analysOm > 0 && !exporterar && !autoPagar && --analysOm == 0) analysera();   // medan en export eller AUTO pågår väntar analysen
        double v[bm::Motor::mAntal]; motor.matvarden(v);
        vaktaLjudet(v[bm::Motor::mSpelar] > 0.5);
        juce::Array<juce::var> va, sp, go;
        for (double x : v) va.add(tal(x));
        motor.mat.spektrum();
        for (float x : motor.mat.band) sp.add((double)x);
        for (float x : motor.mat.gon) go.add((double)x);
        auto o = medd("m");
        o->setProperty("v", va); o->setProperty("spec", sp); o->setProperty("gon", go); o->setProperty("gw", motor.mat.gw);
        if (visaPlats >= 0) {   // det den valda pluggen gör just nu per frekvens (LUGN, DYN)
            float b[bm::Lugn::kVisa]; motor.bild(visaPlats, b);
            juce::Array<juce::var> rd; for (float x : b) rd.add((double)x);
            o->setProperty("red", rd);
        }
        skicka(o.get());
    }

    std::optional<juce::WebBrowserComponent::Resource> resurs(const juce::String& url) {
        auto path = url.fromFirstOccurrenceOf(juce::WebBrowserComponent::getResourceProviderRoot(), false, false);
        if (path.isEmpty()) path = url;
        path = path.upToFirstOccurrenceOf("?", false, false).trimCharactersAtStart("/");
        if (path.isEmpty()) path = "index.html";
        const auto fil = path.fromLastOccurrenceOf("/", false, false);
        for (int i = 0; i < BinaryData::namedResourceListSize; ++i) {
            if (fil != BinaryData::originalFilenames[i]) continue;
            int size = 0;
            const char* data = BinaryData::getNamedResource(BinaryData::namedResourceList[i], size);
            if (data == nullptr) break;
            std::vector<std::byte> bytes((size_t)size);
            std::memcpy(bytes.data(), data, (size_t)size);
            return juce::WebBrowserComponent::Resource { std::move(bytes), mimeFor(fil) };
        }
        return std::nullopt;
    }

    // ---- ljudutgången: vilka som finns, vilken som används, och byte
    static juce::File enhetsfil() { return sparfil().getSiblingFile("output.txt"); }
    juce::StringArray utgangar() { if (auto* typ = enheter.getCurrentDeviceTypeObject()) { typ->scanForDevices(); return typ->getDeviceNames(false); } return {}; }
    juce::String utgangNu() { if (auto* d = enheter.getCurrentAudioDevice()) return d->getName(); return {}; }
    void skickaUtgangar() {
        if (!redo) return;
        auto o = medd("dev"); juce::Array<juce::var> v; for (const auto& n : utgangar()) v.add(n);
       #if JUCE_IOS
        o->setProperty("ios", true);
       #endif
        o->setProperty("lista", v); o->setProperty("nu", utgangGar() ? utgangNu() : juce::String()); o->setProperty("onskad", onskadUt); o->setProperty("fs", enheter.getCurrentAudioDevice() ? enheter.getCurrentAudioDevice()->getCurrentSampleRate() : 0.0);
        skicka(o.get());
    }
    // Öppnar en utgång utan att ändra enhetens samplingsfrekvens: den öppnas i den frekvens den redan går i.
    juce::String oppnaUtgang(const juce::String& namn) {
        auto setup = enheter.getAudioDeviceSetup();
        double fs = 0;
       #if ! JUCE_IOS   // på iOS finns en enda utgång och systemet bestämmer frekvensen: inget att fråga om
        if (auto* typ = enheter.getCurrentDeviceTypeObject()) { std::unique_ptr<juce::AudioIODevice> d(typ->createDevice(namn, {})); if (d) fs = d->getCurrentSampleRate(); }
       #endif
        setup.outputDeviceName = namn; setup.inputDeviceName = {}; setup.useDefaultOutputChannels = true; setup.bufferSize = 0;
        setup.sampleRate = fs > 0 ? fs : 0.0;
        return enheter.setAudioDeviceSetup(setup, true);
    }
    // Användaren väljer utgång (eller den sparade tas i bruk vid start)
    void valjUtgang(const juce::String& namn, bool spara) {
        const auto forra = enheter.getAudioDeviceSetup();
        if (forra.outputDeviceName == namn && utgangGar()) { if (spara) onskadUt = namn; return; }
        const auto f = oppnaUtgang(namn);
        if (f.isNotEmpty()) { enheter.setAudioDeviceSetup(forra, true); fel("Could not open " + namn + ": " + f); }
        else if (spara) { onskadUt = namn; enhetsfil().getParentDirectory().createDirectory(); enhetsfil().replaceWithText(namn); }
        skickaUtgangar();
    }
    // Självtest (körs i Mac-bygget, där ljudsystemet startas om mitt i): ljudet ska gå, och gå igen efter avbrottet.
    void sjalvtestLjud() {
        juce::Component::SafePointer<Huvud> h(this);
        auto klart = [](int kod) { fflush(stdout); juce::JUCEApplication::getInstance()->setApplicationReturnValue(kod); juce::JUCEApplication::quit(); };
        juce::Timer::callAfterDelay(4000, [h, klart] {
            if (h == nullptr) return;
            if (!h->utgangGar()) { printf("SKIP  ingen ljudutgang finns att testa med\n"); klart(0); return; }
            h->testBlock = h->blockRakna.load(); printf("LJUD  utgang: %s\n", h->utgangNu().toRawUTF8()); fflush(stdout);
        });
        juce::Timer::callAfterDelay(4700, [h, klart] {
            if (h == nullptr) return;
            if (h->blockRakna.load() == h->testBlock) { printf("FEL   inga ljudblock fran borjan\n"); klart(1); return; }
            printf("REDO\n"); fflush(stdout);
        });
        juce::Timer::callAfterDelay(30000, [h] { if (h != nullptr) h->testBlock = h->blockRakna.load(); });
        juce::Timer::callAfterDelay(30700, [h, klart] {
            if (h == nullptr) return;
            const bool gar = h->utgangGar(), block = h->blockRakna.load() != h->testBlock;
            printf(gar && block ? "OK    ljudet gar efter avbrottet (utgang: %s)\n" : "FEL   ljudet gar inte efter avbrottet (utgang: %s)\n", h->utgangNu().toRawUTF8());
            klart(gar && block ? 0 : 1);
        });
    }
    // ---- vakten: ljudet ska gå, även efter att ljudkortet stängts av och slagits på, eller datorn sovit.
    // JUCE stänger enheten när den försvinner och öppnar den inte igen när den kommer tillbaka; det gör vi här.
    bool utgangGar() { auto* d = enheter.getCurrentAudioDevice(); return d != nullptr && d->isOpen() && d->isPlaying(); }
    bool utgangRatt() { return utgangGar() && (onskadUt.isEmpty() || utgangNu() == onskadUt); }
    // omstart = enheten säger att den går men inget ljud kommer: stäng och öppna
    void sakraUtgang(bool omstart) {
        if (sakrar || gIngenVakt) return;
        const juce::ScopedValueSetter<bool> vakt(sakrar, true);
        if (!omstart && utgangRatt()) return;
        const auto finns = utgangar();
        juce::String mal;
        if (onskadUt.isNotEmpty() && finns.contains(onskadUt)) mal = onskadUt;        // den valda finns (igen): ta den
        else if (utgangGar() && !omstart) { skickaUtgangar(); return; }                // den valda saknas, men en annan går: behåll den
        else if (auto* typ = enheter.getCurrentDeviceTypeObject()) { const int i = typ->getDefaultDeviceIndex(false); if (i >= 0 && i < finns.size()) mal = finns[i]; else if (!finns.isEmpty()) mal = finns[0]; }
        if (mal.isNotEmpty()) {
            if (omstart) enheter.closeAudioDevice();
            oppnaUtgang(mal);
        }
        skickaUtgangar();
    }
    void changeListenerCallback(juce::ChangeBroadcaster*) override { sakraUtgang(false); skickaUtgangar(); }   // en enhet kopplades in eller ur, eller startades om
    // körs 30 gånger i sekunden från timern
    void vaktaLjudet(bool spelar) {
        const int b = blockRakna.load(std::memory_order_relaxed);
        const bool rorSig = b != senastBlock; senastBlock = b;
        if (++vaktTick >= 60) { vaktTick = 0; if (!utgangRatt()) sakraUtgang(false); }   // varannan sekund: saknas utgången, försök igen
        if (!utgangGar() || rorSig) { stilla = 0; if (rorSig) omstarter = 0; return; }
        if (++stilla < 45) return;                                                       // 1,5 s utan ett enda ljudblock fast enheten "går"
        stilla = 0;
        if (omstarter < 3) { ++omstarter; sakraUtgang(true); return; }
        if (spelar) { motor.spela(false); fel("The audio output stopped responding. Check the audio interface, or choose another under OUT."); }
    }

    static juce::File sparfil() {
        return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory)
           #if JUCE_MAC
            .getChildFile("Application Support")
           #endif
            .getChildFile("BLONDA MASTER").getChildFile("session.json");
    }

    // ---------------------------------------------------------------- från gränssnittet
    void franGranssnittet(const juce::var& m) {
        const auto t = m["t"].toString();
        if (t == "lay") { if (gTestUi) { printf("LAY   %s\n", m["lay"].toString().toRawUTF8()); fflush(stdout); } return; }
        if (t == "hello") {
            redo = true;
            auto o = medd("init");
            o->setProperty("version", MASTER_VERSION);
            o->setProperty("defs", juce::JSON::parse(juce::String::fromUTF8(bm::defsJson().c_str())));
            o->setProperty("web", false);
            const auto f = sparfil();
            o->setProperty("store", f.existsAsFile() ? juce::var(f.loadFileAsString()) : juce::var());
            skicka(o.get());
            if (startFel.isNotEmpty()) fel("The audio output could not be opened: " + startFel);
            skickaUtgangar();
            if (gTestUi && gTestSess && !gUiOk) {
                juce::Component::SafePointer<Huvud> h(this);
                juce::Timer::callAfterDelay(1500, [h] { if (h != nullptr) h->sessionSjalvtest(); });
            }
            if (gTestUi && gTestValj && !gUiOk) {
                juce::Component::SafePointer<Huvud> h(this);
               #if JUCE_IOS
                // samma väg som en fil vald i Filer tar: adress -> kopia i appens mapp -> låtlistan
                juce::Timer::callAfterDelay(2500, [h] { if (h == nullptr) return; const auto f = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("prov in.wav"); f.replaceWithText("RIFFprov"); h->hamtaIn({ juce::URL(f) }); });
               #endif
                juce::Timer::callAfterDelay(7000, [h] { if (h == nullptr) return; juce::DynamicObject::Ptr o = new juce::DynamicObject(); o->setProperty("t", "add"); h->franGranssnittet(juce::var(o.get())); printf("VALJ  filvaljaren begard\n"); fflush(stdout); });
            }
            if (gTestUi) {
                gUiOk = true;
                printf("OK    granssnittet startade (utgang: %s) %s | komponent %dx%d, fonster %s\n", utgangNu().toRawUTF8(), m["lay"].toString().toRawUTF8(), getWidth(), getHeight(),
                       getTopLevelComponent() ? getTopLevelComponent()->getBounds().toString().toRawUTF8() : "-");
                fflush(stdout);
                // stanna kvar en stund så att bygget hinner ta en bild av det som faktiskt syns
                juce::Timer::callAfterDelay(gTestSess ? 40000 : 20000, [] { juce::JUCEApplication::getInstance()->setApplicationReturnValue(0); juce::JUCEApplication::quit(); });
            }
            // sidan laddades om (t.ex. Reload i webbvyns meny): den har glömt låtarna, så listan skickas igen.
            // Gränssnittet väljer då den första och läser in den på nytt; kedjorna finns sparade per låt.
            if (!filer.empty()) {
                motor.spela(false);
                std::vector<std::pair<int, std::string>> ordning;
                for (const auto& par : filer) ordning.push_back({ juce::String(par.first).substring(1).getIntValue(), par.first });
                std::sort(ordning.begin(), ordning.end());
                juce::Array<juce::var> lista;
                for (const auto& par : ordning) {
                    const auto& fil = filer[par.second];
                    juce::DynamicObject::Ptr lo = new juce::DynamicObject();
                    lo->setProperty("id", juce::String(par.second)); lo->setProperty("name", fil.getFileName()); lo->setProperty("size", (double)fil.getSize());
                    lista.add(lo.get());
                }
                auto lo = medd("tracks"); lo->setProperty("list", lista); skicka(lo.get());
            }
            if (!vidStart.isEmpty()) { const auto v = vidStart; vidStart.clear(); taEmot(v); }
        } else if (t == "add") {
            valjare = std::make_unique<juce::FileChooser>("Add audio files", juce::File(), "*.wav;*.wave;*.aif;*.aiff;*.aifc;*.flac;*.mp3;*.m4a;*.caf" VALJARE_I(this));
            valjare->launchAsync(juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles | juce::FileBrowserComponent::canSelectMultipleItems,
                                 [this](const juce::FileChooser& fc) {
               #if JUCE_IOS
                hamtaIn(fc.getURLResults());
               #else
                juce::StringArray s; for (const auto& f : fc.getResults()) s.add(f.getFullPathName()); laggTill(s);
               #endif
            });
        } else if (t == "load") las_in(m["id"].toString());
        else if (t == "remove") {
            const auto id = m["id"].toString();
            filer.erase(id.toStdString());
            if (lat && lat->id == id) { ++omgang; bytLat(nullptr); }
        } else if (t == "chain") {
            const auto* slots = m["slots"].getArray(); const auto* order = m["order"].getArray();
            if (slots == nullptr || order == nullptr || order->size() != 8) return;
            for (int i = 0; i < juce::jmin(8, slots->size()); ++i) {
                const auto& s = slots->getReference(i);
                motor.sattPlugg(i, (int)s["typ"]);
                if (const auto* p = s["p"].getArray()) for (int k = 0; k < juce::jmin(bm::kMaxParam, p->size()); ++k) motor.sattParam(i, k, (double)p->getReference(k));
                motor.sattPa(i, (bool)s["on"]);
            }
            int o[8]; for (int i = 0; i < 8; ++i) o[i] = (int)order->getReference(i);
            motor.sattOrdning(o);
            analysOm = 9;
        } else if (t == "p") { motor.sattParam((int)m["s"], (int)m["i"], (double)m["v"]); analysOm = 9; }
        else if (t == "on") { motor.sattPa((int)m["s"], (bool)m["on"]); analysOm = 9; }
        else if (t == "play") {
            const bool on = (bool)m["on"];
            if (on) { sakraUtgang(false); if (!utgangGar()) { fel("No audio output is available. Turn on your audio interface, or choose another under OUT."); return; } }
            motor.spela(on);
        }
        else if (t == "seek") motor.sok((long long)(double)m["pos"]);
        else if (t == "loop") motor.sattSlinga((long long)(double)m["a"], (long long)(double)m["b"]);
        else if (t == "cut") { motor.sattUtsnitt((long long)(double)m["a"], (long long)(double)m["b"]); motor.sattToning((double)m["fadeIn"], (double)m["fadeUt"]); }
        else if (t == "ab") { motor.lyssnaOriginal((bool)m["orig"]); motor.lyssnaReferens((bool)m["ref"]); }
        else if (t == "session_save") sessionSpara((bool)m["audio"], m["data"].clone());
        else if (t == "session_open") sessionOppna();
        else if (t == "ref") {
            const auto id = m["id"].isString() ? m["id"].toString() : juce::String();
            refId = filer.count(id.toStdString()) ? id : juce::String();
            ++refNr;
            if (refId.isEmpty()) { slappRef(); auto o = medd("ref"); o->setProperty("state", "none"); skicka(o.get()); }
            else refStart();
        }
        else if (t == "match") motor.sattMatch((bool)m["on"]);
        else if (t == "reset") motor.nollaMatare();
        else if (t == "visa") visaPlats = m["s"].isVoid() ? -1 : (int)m["s"];
        else if (t == "export") { gFadeIn = (float)(double)m["fadeIn"]; gFadeUt = (float)(double)m["fadeUt"]; gExpFs = (double)m["fs"]; gTrimA = (double)m["trimA"]; gTrimB = (double)m["trimB"]; exportera((int)m["bits"] == 16 ? 16 : 24); }
        else if (t == "auto") korAuto((double)m["lufs"], (double)m["tak"]);
        else if (t == "batch") batch(m);
        else if (t == "kurva") {
            double p[bm::kMaxParam] {};
            if (const auto* a = m["p"].getArray()) for (int i = 0; i < juce::jmin(bm::kMaxParam, a->size()); ++i) p[i] = (double)a->getReference(i);
            const int n = juce::jlimit(2, 512, (int)m["n"]);
            const double fs = juce::jmax(8000.0, (double)m["fs"]);
            juce::Array<juce::var> v;
            for (int i = 0; i < n; ++i) v.add(bm::Ton::kurva(fs, p, 20.0 * std::pow(1000.0, (double)i / (n - 1))));
            auto o = medd("kurva"); o->setProperty("id", m["id"]); o->setProperty("v", v); skicka(o.get());
        } else if (t == "dev") {
            const auto namn = m["namn"].toString();
            if (namn.isNotEmpty()) valjUtgang(namn, true); else skickaUtgangar();
        } else if (t == "store") {
            const auto f = sparfil();
            f.getParentDirectory().createDirectory();
            f.replaceWithText(m["json"].toString());
        }
    }

    // iOS: en fil som väljs i Filer ligger utanför appen och får bara läsas genom den adress väljaren lämnar
    // (JUCE öppnar den med rätt behörighet i createInputStream). En vanlig sökväg går inte att läsa - då hände
    // ingenting när man valt en låt. Därför kopieras de valda filerna in i appens egen mapp och läses därifrån.
    // (mappen ligger kvar mellan starterna, så att en sparad session hittar låtarna igen; det som inte rörts på 30 dagar städas bort)
    static juce::File importMapp() { return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("BLONDA MASTER").getChildFile("Imported"); }
    static void stadaGammalt(const juce::File& mapp, int dagar) {
        const auto grans = juce::Time::getCurrentTime() - juce::RelativeTime::days(dagar);
        for (const auto& f : mapp.findChildFiles(juce::File::findFiles, true))
            if (f.getLastModificationTime() < grans && f.getLastAccessTime() < grans) f.deleteFile();
    }

    // ---------------------------------------------------------------- sessioner
    // En session är en zip (utan komprimering) med session.json i: låtlistan, varje låts kedja och inställningarna.
    // Utan ljud pekar den på låtarna där de ligger (sökväg, och på Mac ett bokmärke som sandlådan godtar).
    // Med ljud ligger låtarna under audio/ i samma fil, och packas upp i appens egen mapp när sessionen öppnas.
    static juce::File sessMapp() { return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("BLONDA MASTER").getChildFile("Sessions"); }
    void sessSkicka(const char* state, const std::function<void(juce::DynamicObject&)>& fyll = {}) {
        auto o = medd("session"); o->setProperty("state", state); if (fyll) fyll(*o); skicka(o.get());
    }
    void sessFel(const juce::String& text) { sessSkicka("fel", [&](juce::DynamicObject& o) { o.setProperty("fel", text); }); }
    // visar hur långt ett bakgrundsjobb har kommit, tills det säger att det är klart
    void sessFramsteg(std::shared_ptr<double> p, std::shared_ptr<std::atomic<bool>> klar, const char* vad) {
        juce::Component::SafePointer<Huvud> jag(this);
        juce::Timer::callAfterDelay(200, [jag, p, klar, vad] {
            if (jag == nullptr || klar->load()) return;
            jag->sessSkicka("run", [&](juce::DynamicObject& o) { o.setProperty("vad", vad); o.setProperty("p", juce::jlimit(0.0, 1.0, *p)); });
            jag->sessFramsteg(p, klar, vad);
        });
    }
    // skriver sessionen till mal (i bakgrunden) och säger till när det är klart: tom text = det gick bra
    void sessionSkriv(const juce::File& mal, bool medLjud, juce::var data, std::function<void(juce::String)> klart) {
        struct Post { juce::File fil; juce::String iZip; };
        auto poster = std::make_shared<std::vector<Post>>();
        double summa = 0;
        if (auto* tr = data["tracks"].getArray()) {
            int nr = 0;
            for (auto& t : *tr) {
                auto* o = t.getDynamicObject(); if (o == nullptr) continue;
                ++nr;
                const auto it = filer.find(t["id"].toString().toStdString());
                o->removeProperty("id");
                if (it == filer.end()) continue;
                const auto& f = it->second;
                o->setProperty("path", f.getFullPathName());
               #if JUCE_MAC
                if (char* b = masterBokmarkeSkapa(f.getFullPathName().toRawUTF8())) { o->setProperty("bokm", juce::String::fromUTF8(b)); std::free(b); }
               #endif
                if (medLjud && f.existsAsFile()) {
                    const auto iZip = "audio/" + juce::String(nr).paddedLeft('0', 2) + " " + f.getFileName();
                    o->setProperty("fil", iZip); poster->push_back({ f, iZip }); summa += (double)f.getSize();
                }
            }
        }
        if (auto* o = data.getDynamicObject()) o->setProperty("audio", medLjud);
        if (summa > 3.9e9) { klart("The tracks are larger than 4 GB together, which is more than a session with audio can hold. Save the session without audio instead."); return; }
        const auto json = juce::JSON::toString(data);
        auto p = std::make_shared<double>(0.0); auto fardig = std::make_shared<std::atomic<bool>>(false);
        sessFramsteg(p, fardig, "save");
        juce::Thread::launch([mal, json, poster, p, fardig, klart] {
            juce::String felText;
            {
                juce::ZipFile::Builder b;
                juce::MemoryBlock mb(json.toRawUTF8(), json.getNumBytesAsUTF8());
                b.addEntry(new juce::MemoryInputStream(mb, true), 0, "session.json", juce::Time::getCurrentTime());
                for (const auto& x : *poster) b.addFile(x.fil, 0, x.iZip);
                mal.deleteFile();
                juce::FileOutputStream ut(mal);
                if (!ut.openedOk()) felText = "Could not write to " + mal.getFileName() + ".";
                else { ut.setPosition(0); ut.truncate(); if (!b.writeToStream(ut, p.get())) felText = "The session could not be written."; ut.flush(); if (felText.isEmpty() && !ut.getStatus().wasOk()) felText = "The session could not be written (is the disk full?)."; }
            }
            fardig->store(true);
            juce::MessageManager::callAsync([klart, felText] { klart(felText); });
        });
    }
    // Självtest: två provlåtar sparas i en session utan ljud och en med ljud, och båda öppnas igen. Sedan tas en låt bort
    // från disken: sessionen utan ljud ska då säga att den saknas, och den med ljud ska ändå ha båda.
    void sessionSjalvtest() {
        const auto mapp = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("sesstest");
        mapp.deleteRecursively(); mapp.createDirectory();
        juce::StringArray vagar;
        for (int i = 0; i < 2; ++i) {
            juce::AudioBuffer<float> b(2, 24000 + i * 1000); juce::Random r(7 + i);
            for (int c = 0; c < 2; ++c) for (int n = 0; n < b.getNumSamples(); ++n) b.setSample(c, n, 0.1f * (r.nextFloat() * 2.0f - 1.0f));
            const auto f = mapp.getChildFile(i == 0 ? "prov ett.wav" : "prov tva.wav");
            const auto e = skrivWav(f, b, 48000, 24);
            if (e.isNotEmpty()) { printf("SESS  FEL: provlaten kunde inte skrivas: %s\n", e.toRawUTF8()); fflush(stdout); return; }
            vagar.add(f.getFullPathName());
        }
        filer.clear(); laggTill(vagar);
        auto gor = [this]() {
            juce::Array<juce::var> tr;
            for (const auto& par : filer) {
                juce::DynamicObject::Ptr o = new juce::DynamicObject();
                o->setProperty("id", juce::String(par.first)); o->setProperty("name", par.second.getFileName());
                o->setProperty("nyckel", par.second.getFileName() + "|" + juce::String(par.second.getSize())); o->setProperty("mods", juce::Array<juce::var>());
                tr.add(o.get());
            }
            juce::DynamicObject::Ptr d = new juce::DynamicObject();
            d->setProperty("app", "BLONDA MASTER"); d->setProperty("v", 1); d->setProperty("tracks", tr);
            return juce::var(d.get());
        };
        const auto latt = mapp.getChildFile("latt.blondamaster"), ljud = mapp.getChildFile("ljud.blondamaster"), ett = juce::File(vagar[0]);
        juce::Component::SafePointer<Huvud> jag(this);
        const auto d1 = gor(), d2 = gor();   // båda beskrivningarna görs nu, medan listan är just de två provlåtarna
        sessionSkriv(latt, false, d1, [jag, d2, latt, ljud, ett](juce::String e1) {
            if (jag == nullptr) return;
            jag->sessionSkriv(ljud, true, d2, [jag, latt, ljud, ett, e1](juce::String e2) {
                if (jag == nullptr) return;
                printf("SESS  sparad utan ljud: %s (%d byte), med ljud: %s (%d byte)\n", e1.isEmpty() ? "ok" : e1.toRawUTF8(), (int)latt.getSize(), e2.isEmpty() ? "ok" : e2.toRawUTF8(), (int)ljud.getSize()); fflush(stdout);
                // Stegen körs i tur och ordning (nästa börjar när det förra är klart), så att en långsam maskin inte kastar om dem.
                auto album = [jag] {   // ALBUM: låtarna mäts genom en kedja med bara en limiter (+6 dB), utan att någon fil skrivs
                    if (jag == nullptr) return;
                    juce::Array<juce::var> items;
                    for (const auto& par : jag->filer) {
                        juce::DynamicObject::Ptr md = new juce::DynamicObject(); md->setProperty("typ", 4); md->setProperty("on", true);
                        juce::Array<juce::var> pp; pp.add(6.0); md->setProperty("p", pp);
                        juce::Array<juce::var> mods; mods.add(md.get());
                        juce::DynamicObject::Ptr it = new juce::DynamicObject(); it->setProperty("id", juce::String(par.first)); it->setProperty("mods", mods);
                        items.add(it.get());
                    }
                    juce::DynamicObject::Ptr o = new juce::DynamicObject(); o->setProperty("t", "batch"); o->setProperty("items", items); o->setProperty("bits", 24); o->setProperty("torr", true);
                    jag->franGranssnittet(juce::var(o.get()));
                };
                // export i annan samplingsfrekvens och med utsnitt: provlåten (48 kHz) ska komma ut i 44,1 kHz, 0,15 s kortare
                auto exportProv = [jag, album] {
                    if (jag == nullptr) return;
                    if (jag->lat == nullptr) { printf("EXP   FEL: ingen lat ar oppen\n"); fflush(stdout); album(); return; }
                    const auto ut = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("sesstest").getChildFile("exp441.wav");
                    const int n0 = jag->lat->buf.getNumSamples(); const double fs0 = jag->lat->fs;
                    gExpFs = 44100.0; gFadeIn = 0; gFadeUt = 0; gTrimA = 0.1; gTrimB = 0.05; jag->exporteraTill(ut, 24, false);
                    juce::Timer::callAfterDelay(4000, [ut, n0, fs0, album] {
                        gExpFs = 0.0; gTrimA = 0.0; gTrimB = 0.0;
                        juce::AudioFormatManager fm; fm.registerBasicFormats();
                        std::unique_ptr<juce::AudioFormatReader> r(fm.createReaderFor(ut));
                        if (r == nullptr) printf("EXP   FEL: filen gick inte att lasa\n");
                        else printf("EXP   %d Hz -> %d Hz, %d -> %d sampel (vantat %d), %d bitar\n", (int)fs0, (int)r->sampleRate, n0, (int)r->lengthInSamples, (int)bm::Omsamplare::langd(n0 - (long long)std::llround(0.15 * fs0), fs0, 44100.0), (int)r->bitsPerSample);
                        fflush(stdout);
                        album();
                    });
                };
                jag->sessEfter = [jag, latt, ljud, ett, exportProv] {
                    if (jag == nullptr) return;
                    jag->sessEfter = [jag, latt, ljud, ett, exportProv] {
                        if (jag == nullptr) return;
                        jag->sessEfter = [jag, ljud, exportProv] {
                            if (jag == nullptr) return;
                            jag->sessEfter = [exportProv] { juce::Timer::callAfterDelay(2500, exportProv); };   // låt den öppna låten läsas in först
                            jag->sessionLas(ljud, "ljud", false);                                              // 2, 0
                        };
                        ett.deleteFile(); jag->sessionLas(latt, "latt", false);                                // 1, 1
                    };
                    jag->sessionLas(ljud, "ljud", false);                                                      // 2, 0
                };
                jag->sessionLas(latt, "latt", false);                                                          // väntat: 2 låtar, 0 saknas
            });
        });
    }
    void sessionSpara(bool medLjud, const juce::var& data) {
        if (filer.empty()) return;
        const auto namn = "BLONDA MASTER session " + juce::Time::getCurrentTime().formatted("%Y-%m-%d %H%M") + ".blondamaster";
        juce::Component::SafePointer<Huvud> jag(this);
        auto klar = [jag, medLjud](const juce::File& f) {
            if (jag == nullptr) return;
            jag->sessSkicka("saved", [&](juce::DynamicObject& o) { o.setProperty("namn", f.getFileNameWithoutExtension()); o.setProperty("audio", medLjud); });
        };
       #if JUCE_IOS
        // iOS: skriv i appens tillfälliga mapp, och låt sedan Filer fråga var sessionen ska ligga
        const auto tmp = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile(namn);
        sessionSkriv(tmp, medLjud, data, [jag, tmp, klar](juce::String felText) {
            if (jag == nullptr) { tmp.deleteFile(); return; }
            if (felText.isNotEmpty()) { tmp.deleteFile(); jag->sessFel(felText); return; }
            jag->valjare = std::make_unique<juce::FileChooser>("Save the session", tmp, "*.blondamaster" VALJARE_I(jag.getComponent()));
            jag->valjare->launchAsync(juce::FileBrowserComponent::saveMode | juce::FileBrowserComponent::canSelectFiles, [jag, tmp, klar](const juce::FileChooser& fc) {
                const bool sparad = !fc.getURLResults().isEmpty();
                tmp.deleteFile();
                if (jag == nullptr) return;
                if (sparad) klar(tmp); else jag->sessSkicka("avbrutet");
            });
        });
       #else
        const auto start = (sessFil.existsAsFile() ? sessFil.getParentDirectory() : juce::File::getSpecialLocation(juce::File::userDocumentsDirectory)).getChildFile(namn);
        valjare = std::make_unique<juce::FileChooser>("Save the session", start, "*.blondamaster");
        valjare->launchAsync(juce::FileBrowserComponent::saveMode | juce::FileBrowserComponent::canSelectFiles | juce::FileBrowserComponent::warnAboutOverwriting,
                             [jag, medLjud, data, klar](const juce::FileChooser& fc) {
            if (jag == nullptr) return;
            auto mal = fc.getResult();
            if (mal == juce::File()) { jag->sessSkicka("avbrutet"); return; }
            if (!mal.hasFileExtension("blondamaster")) mal = mal.withFileExtension("blondamaster");
            jag->sessionSkriv(mal, medLjud, data, [jag, mal, klar](juce::String felText) {
                if (jag == nullptr) return;
                if (felText.isNotEmpty()) { jag->sessFel(felText); return; }
                jag->sessFil = mal; klar(mal);
            });
        });
       #endif
    }
    // en session som kommer som adress (vald i Filer eller öppnad från Filer på iOS): kopieras in i appen och läses sedan
    void sessionFranAdress(const juce::URL& u) {
        juce::Component::SafePointer<Huvud> jag(this);
            auto p = std::make_shared<double>(0.0); auto fardig = std::make_shared<std::atomic<bool>>(false);
            sessFramsteg(p, fardig, "open");
            juce::Thread::launch([jag, u, fardig] {
                auto namn = juce::URL::removeEscapeChars(u.getFileName()); if (namn.isEmpty()) namn = "session.blondamaster";
                const auto tmp = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("oppna " + namn);
                bool ok = false;
                if (auto in = u.createInputStream(juce::URL::InputStreamOptions(juce::URL::ParameterHandling::inAddress))) {
                    tmp.deleteFile(); juce::FileOutputStream ut(tmp);
                    if (ut.openedOk()) { ut.writeFromInputStream(*in, -1); ut.flush(); ok = ut.getStatus().wasOk() && tmp.getSize() > 0; }
                }
                fardig->store(true);
                juce::MessageManager::callAsync([jag, tmp, namn, ok] {
                    if (jag == nullptr) { tmp.deleteFile(); return; }
                    if (!ok) { tmp.deleteFile(); jag->sessFel("Could not read the selected file."); return; }
                    jag->sessionLas(tmp, juce::File::createLegalFileName(namn).upToLastOccurrenceOf(".", false, false), true);
                });
            });
    }
    void sessionOppna() {
        juce::Component::SafePointer<Huvud> jag(this);
        const auto start = sessFil.existsAsFile() ? sessFil.getParentDirectory() : juce::File::getSpecialLocation(juce::File::userDocumentsDirectory);
        valjare = std::make_unique<juce::FileChooser>("Open a session", start, "*.blondamaster;*.zip" VALJARE_I(this));
        valjare->launchAsync(juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles, [jag](const juce::FileChooser& fc) {
            if (jag == nullptr) return;
           #if JUCE_IOS
            // iOS: filen ligger utanför appen och läses genom adressen (som låtarna): kopiera in den först
            const auto adr = fc.getURLResults();
            if (adr.isEmpty()) { jag->sessSkicka("avbrutet"); return; }
            jag->sessionFranAdress(adr[0]);
           #else
            const auto f = fc.getResult();
            if (f == juce::File()) { jag->sessSkicka("avbrutet"); return; }
            jag->sessFil = f;
            jag->sessionLas(f, f.getFileNameWithoutExtension(), false);
           #endif
        });
    }
    // läser en sessionsfil: packar upp ljudet om det ligger i den, letar annars upp låtarna där de låg, och lägger sedan in allt
    void sessionLas(const juce::File& fil, juce::String namn, bool taBortEfter) {
        if (namn.endsWithIgnoreCase(".blondamaster")) namn = namn.dropLastCharacters(13);
        auto p = std::make_shared<double>(0.0); auto fardig = std::make_shared<std::atomic<bool>>(false);
        sessFramsteg(p, fardig, "open");
        juce::Component::SafePointer<Huvud> jag(this);
        juce::Thread::launch([jag, fil, namn, taBortEfter, p, fardig] {
            juce::String felText; juce::var data; juce::StringArray vagar, saknas;
            {
                juce::ZipFile z(fil);
                const int ix = z.getIndexOfFileName("session.json");
                if (ix < 0) felText = "This is not a BLONDA MASTER session.";
                else {
                    if (std::unique_ptr<juce::InputStream> s { z.createStreamForEntry(ix) }) data = juce::JSON::parse(s->readEntireStreamAsString());
                    auto* tr = data["tracks"].getArray();
                    if (data["app"].toString() != "BLONDA MASTER" || tr == nullptr) felText = "This is not a BLONDA MASTER session.";
                    else {
                        const auto mapp = sessMapp().getChildFile(juce::File::createLegalFileName(namn.isEmpty() ? "session" : namn));
                        bool mappKlar = false; int nr = 0;
                        for (auto& t : *tr) {
                            *p = (double)nr++ / (double)juce::jmax(1, tr->size());
                            const auto lnamn = t["name"].toString();
                            juce::File hittad;
                            const int zi = t["fil"].isString() ? z.getIndexOfFileName(t["fil"].toString()) : -1;
                            if (zi >= 0) {   // ljudet ligger i sessionen: packa upp det i appens egen mapp
                                if (!mappKlar) { mapp.deleteRecursively(); mapp.createDirectory(); mappKlar = true; }
                                const auto mal = mapp.getChildFile(juce::File::createLegalFileName(lnamn.isEmpty() ? juce::String("track ") + juce::String(nr) : lnamn));
                                if (std::unique_ptr<juce::InputStream> s { z.createStreamForEntry(zi) }) {
                                    juce::FileOutputStream ut(mal);
                                    if (ut.openedOk()) { ut.writeFromInputStream(*s, -1); ut.flush(); if (ut.getStatus().wasOk()) hittad = mal; }
                                }
                            } else {
                               #if JUCE_MAC
                                if (t["bokm"].isString()) if (char* v = masterBokmarkeLos(t["bokm"].toString().toRawUTF8())) { const juce::File f(juce::String::fromUTF8(v)); std::free(v); if (f.existsAsFile()) hittad = f; }
                               #endif
                                if (hittad == juce::File() && t["path"].isString()) { const auto v = t["path"].toString(); if (juce::File::isAbsolutePath(v)) { const juce::File f(v); if (f.existsAsFile()) hittad = f; } }
                                if (hittad == juce::File() && lnamn.isNotEmpty()) {   // iPhone/iPad: appens mapp kan ha bytt plats; leta efter namnet bland det som lagts in
                                    const auto f = importMapp().getChildFile(juce::File::createLegalFileName(lnamn));
                                    if (f.existsAsFile()) hittad = f;
                                }
                            }
                            if (hittad.existsAsFile()) {
                                hittad.setLastAccessTime(juce::Time::getCurrentTime()); vagar.add(hittad.getFullPathName());
                            } else saknas.add(lnamn);
                        }
                    }
                }
            }
            if (taBortEfter) fil.deleteFile();
            fardig->store(true);
            juce::MessageManager::callAsync([jag, felText, data, vagar, saknas, namn] {
                if (jag == nullptr) return;
                if (felText.isNotEmpty()) { jag->sessFel(felText); return; }
                // det gamla släpps: listan, det som spelas, referensen
                jag->filer.clear(); jag->refId = juce::String(); ++jag->refNr; jag->slappRef();
                if (jag->lat) { ++jag->omgang; jag->bytLat(nullptr); }
                jag->sessSkicka("open", [&](juce::DynamicObject& o) { o.setProperty("data", data); o.setProperty("namn", namn); });
                jag->laggTill(vagar);
                jag->sessSkicka("opened", [&](juce::DynamicObject& o) {
                    o.setProperty("namn", namn); o.setProperty("antal", vagar.size());
                    juce::Array<juce::var> s; for (const auto& x : saknas) s.add(x); o.setProperty("saknas", s);
                });
                if (gTestUi) { printf("SESS  oppnad: %d latar, %d saknas\n", vagar.size(), saknas.size()); fflush(stdout); }
                if (jag->sessEfter) { auto f = std::move(jag->sessEfter); jag->sessEfter = nullptr; juce::Timer::callAfterDelay(300, f); }   // självtestets nästa steg
            });
        });
    }

    void hamtaIn(const juce::Array<juce::URL>& adresser) {
        if (adresser.isEmpty()) return;
        juce::Component::SafePointer<Huvud> jag(this);
        juce::Thread::launch([jag, adresser] {
            juce::StringArray klara; int missade = 0;
            const auto mapp = importMapp(); mapp.createDirectory();
            for (const auto& u : adresser) {
                auto namn = juce::URL::removeEscapeChars(u.getFileName());
                if (namn.isEmpty()) namn = "track.wav";
                const auto mal = mapp.getChildFile(namn);
                bool ok = false;
                if (auto in = u.createInputStream(juce::URL::InputStreamOptions(juce::URL::ParameterHandling::inAddress))) {
                    mal.deleteFile();
                    juce::FileOutputStream ut(mal);
                    if (ut.openedOk()) { ut.writeFromInputStream(*in, -1); ut.flush(); ok = ut.getStatus().wasOk() && mal.getSize() > 0; }
                }
                if (ok) klara.add(mal.getFullPathName()); else { ++missade; mal.deleteFile(); }
            }
            juce::MessageManager::callAsync([jag, klara, missade] {
                if (jag == nullptr) return;
                if (missade > 0) jag->fel(klara.isEmpty() ? "Could not read the selected file. Try moving it to On My iPhone or iCloud Drive first."
                                                          : juce::String(missade) + " of the selected files could not be read.");
                if (gTestUi) { printf("IN    %d filer inlasta, %d missade\n", klara.size(), missade); fflush(stdout); }
                jag->laggTill(klara);
            });
        });
    }
    void laggTill(const juce::StringArray& vagar) {
        juce::Array<juce::var> lista;
        for (const auto& v : vagar) {
            const juce::File f(v);
            if (!f.existsAsFile()) continue;
            const auto id = "f" + juce::String(++filNr);
            filer[id.toStdString()] = f;
            juce::DynamicObject::Ptr o = new juce::DynamicObject();
            o->setProperty("id", id); o->setProperty("name", f.getFileName()); o->setProperty("size", (double)f.getSize());
            lista.add(o.get());
        }
        if (lista.isEmpty()) return;
        auto o = medd("tracks"); o->setProperty("list", lista); skicka(o.get());
    }

    // byter låt i motorn (ljudtråden väntar inte: den spelar tyst medan bytet pågår)
    void bytLat(std::shared_ptr<Lat> ny) {
        const juce::SpinLock::ScopedLockType l(las);
        motor.spela(false);
        if (ny) { motor.forbered(ny->fs); motor.sattLjud(ny->buf.getReadPointer(0), ny->buf.getReadPointer(1), ny->buf.getNumSamples()); }
        else motor.sattLjud(nullptr, nullptr, 0);
        motor.nollaLjud();
        motor.sattMatchSkillnad(std::numeric_limits<double>::quiet_NaN());
        motor.sattReferens(nullptr, nullptr, 0); ref.reset();   // referensen läses om för den nya låten
        masterLufs = std::numeric_limits<double>::quiet_NaN();
        rsL.reset(); rsR.reset(); kvar = 0;
        lat = std::move(ny);
    }

    void inlastFel(const juce::String& id, const juce::String& text) {
        auto o = medd("loaded"); o->setProperty("id", id); o->setProperty("ok", false); o->setProperty("err", text); skicka(o.get());
    }

    void las_in(const juce::String& id) {
        const auto it = filer.find(id.toStdString());
        if (it == filer.end()) { inlastFel(id, "The file is no longer available."); return; }
        const juce::File f = it->second;
        const int min = ++omgang;
        analysOm = 0; autoPagar = false;
        motor.spela(false);
        juce::Component::SafePointer<Huvud> jag(this);
        pool.addJob([this, jag, id, f, min] {
            juce::String felText;
            juce::Array<juce::var> toppar;
            auto ny = lasFil(format, f, felText);
            if (ny) ny->id = id;
            if (felText.isEmpty() && min == omgang.load()) {
                // originalets mätvärden: hela låten genom en tom kedja
                const int n = ny->buf.getNumSamples();
                auto off = std::make_unique<bm::Offline>();
                off->m.forbered(ny->fs);
                off->start(ny->buf.getReadPointer(0), ny->buf.getReadPointer(1), n, nullptr, nullptr);
                std::vector<float> pk(2 * (size_t)kToppar);
                off->sattToppar(pk.data(), kToppar);   // vågformens översikt: min och max per kolumn
                while (!off->klar()) { off->steg(65536); if (min != omgang.load()) return; }
                ny->oLufs = off->m.mat.ls.integrerad(); ny->oTp = bm::lin2db(off->m.mat.tpMax); ny->oLra = off->m.mat.ls.lra();
                for (float v : pk) toppar.add((double)v);
            }
            juce::MessageManager::callAsync([jag, ny, felText, toppar, min, id] {
                if (jag == nullptr || min != jag->omgang.load()) return;
                if (felText.isNotEmpty()) { jag->inlastFel(id, felText); return; }
                jag->bytLat(ny);
                auto o = medd("loaded");
                o->setProperty("id", id); o->setProperty("ok", true); o->setProperty("fs", ny->fs); o->setProperty("n", ny->buf.getNumSamples());
                o->setProperty("bits", ny->bits); o->setProperty("flyt", ny->flyt); o->setProperty("ch", ny->ch);
                juce::DynamicObject::Ptr og = new juce::DynamicObject();
                og->setProperty("lufs", tal(ny->oLufs)); og->setProperty("tp", tal(ny->oTp)); og->setProperty("lra", tal(ny->oLra));
                o->setProperty("orig", og.get()); o->setProperty("peaks", toppar);
                jag->skicka(o.get());
                if (jag->refId.isNotEmpty()) jag->refStart();
                if (std::abs(ny->fs - jag->enhetFs) > 0.5 && jag->enhetFs > 0)
                    jag->fel("This track is " + juce::String(ny->fs / 1000.0, 1) + " kHz and the audio output runs at " + juce::String(jag->enhetFs / 1000.0, 1) + " kHz. Listening is resampled; the export is not affected.");
            });
        });
    }

    // kör hela låten genom kedjan i bakgrunden. ut == nullptr: bara mätning. Ger false om jobbet avbröts.
    bool korAllt(bm::Offline& off, const Lat& l, juce::AudioBuffer<float>* ut, int min, const char* typ, float* toppar = nullptr, double p0 = 0.0) {
        const int n = l.buf.getNumSamples();
        off.start(l.buf.getReadPointer(0), l.buf.getReadPointer(1), n, ut ? ut->getWritePointer(0) : nullptr, ut ? ut->getWritePointer(1) : nullptr);
        if (toppar) { off.sattToppar(toppar, kToppar); off.sattSnitt(true); }
        juce::Component::SafePointer<Huvud> jag(this);
        const auto id = l.id;
        double senast = 0;
        while (!off.klar()) {
            const double p = p0 + (1.0 - p0) * (double)off.steg(32768) / (double)off.totalt();
            if (min != omgang.load()) return false;
            const double nu = juce::Time::getMillisecondCounterHiRes();
            if (nu - senast > 60) {
                senast = nu;
                juce::MessageManager::callAsync([jag, id, p, typ, min] {
                    if (jag == nullptr || min != jag->omgang.load()) return;
                    auto o = medd(typ); o->setProperty("id", id); o->setProperty("state", "run"); o->setProperty("p", p); jag->skicka(o.get());
                });
            }
        }
        return true;
    }

    void analysera() {
        if (!lat) return;
        const int min = ++omgang;
        auto l = lat;
        auto off = std::make_shared<bm::Offline>();
        off->m.forbered(l->fs); off->m.kopieraInstallningar(motor);
        juce::Component::SafePointer<Huvud> jag(this);
        pool.addJob([this, jag, l, off, min] {
            auto toppar = std::make_shared<std::vector<float>>(2 * (size_t)kToppar);
            if (!korAllt(*off, *l, nullptr, min, "full", toppar->data())) return;
            const double lufs = off->m.mat.ls.integrerad(), tp = bm::lin2db(off->m.mat.tpMax), lra = off->m.mat.ls.lra();
            float sn[bm::Matare::kBand]; off->snitt(sn);
            juce::Array<juce::var> snitt; for (float v : sn) snitt.add((double)v);
            juce::MessageManager::callAsync([jag, l, lufs, tp, lra, min, toppar, snitt] {
                if (jag == nullptr || min != jag->omgang.load()) return;
                jag->motor.sattMatchSkillnad(lufs > -70 && l->oLufs > -70 ? lufs - l->oLufs : std::numeric_limits<double>::quiet_NaN());
                auto o = medd("full"); o->setProperty("id", l->id); o->setProperty("state", "done"); o->setProperty("p", 1.0);
                o->setProperty("lufs", tal(lufs)); o->setProperty("tp", tal(tp)); o->setProperty("lra", tal(lra));
                juce::Array<juce::var> pk; for (float v : *toppar) pk.add((double)v);
                o->setProperty("peaks", pk);   // mastern som vågform, bredvid originalets
                o->setProperty("snitt", snitt);   // hela mastern som genomsnittligt spektrum
                jag->masterLufs = lufs; jag->refNiva();
                jag->skicka(o.get());
            });
        });
    }

    void exportFel(const juce::String& text) { auto o = medd("exp"); o->setProperty("state", "fel"); o->setProperty("fel", text); skicka(o.get()); }

    void exportera(int bits) {
        if (!lat) { exportFel("No track is loaded."); return; }
        const auto it = filer.find(lat->id.toStdString());
        const juce::File kalla = it != filer.end() ? it->second : juce::File();
       #if JUCE_IOS
        // iPad: först görs filen (i appens temp-mapp), sedan väljer man i Filer var den ska sparas.
        const auto mapp = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("export");
        mapp.deleteRecursively(); mapp.createDirectory();
        exporteraTill(mapp.getChildFile(kalla.getFileNameWithoutExtension() + "_MASTER.wav"), bits, true);
       #else
        const auto forslag = kalla.getParentDirectory().getChildFile(kalla.getFileNameWithoutExtension() + "_MASTER.wav");
        valjare = std::make_unique<juce::FileChooser>("Export the master", forslag, "*.wav" VALJARE_I(this));
        valjare->launchAsync(juce::FileBrowserComponent::saveMode | juce::FileBrowserComponent::canSelectFiles | juce::FileBrowserComponent::warnAboutOverwriting,
                             [this, bits](const juce::FileChooser& fc) {
            const auto mal = fc.getResult();
            if (mal == juce::File() || !lat) { auto o = medd("exp"); o->setProperty("state", "avbrutet"); skicka(o.get()); return; }
            exporteraTill(mal, bits, false);
        });
       #endif
    }
    // sedanValj (iPad): filen är skriven till en tillfällig plats; visa Filer så att man väljer var den ska ligga
    void exporteraTill(const juce::File& mal, int bits, bool sedanValj) {
        analysOm = 0; exporterar = true;
        const int min = ++omgang;
        std::shared_ptr<const Lat> l = lat;
        if (const double ta = gTrimA.load(), tb = gTrimB.load(); ta > 0 || tb > 0) {   // utsnitt: en beskuren kopia exporteras
            auto kopia = std::make_shared<Lat>(*l); beskarLat(*kopia, ta, tb); l = kopia;
        }
        const double nyFs = expFsFor(l->fs);
        auto off = std::make_shared<bm::Offline>();
        off->m.forbered(nyFs > 0 ? nyFs : l->fs); off->m.kopieraInstallningar(motor);
        juce::Component::SafePointer<Huvud> jag(this);
        pool.addJob([this, jag, l, off, min, bits, mal, sedanValj, nyFs]() mutable {
            juce::String felText;
            double p0 = 0.0;
            if (nyFs > 0) {   // annan samplingsfrekvens: en omsamplad kopia av låten körs genom kedjan (den öppna låten rörs inte)
                auto kopia = std::make_shared<Lat>(*l);
                const auto id = l->id; double senast = 0;
                const bool ok = omsamplaLat(*kopia, nyFs, [&](double p) {
                    if (min != omgang.load()) return false;
                    const double nu = juce::Time::getMillisecondCounterHiRes();
                    if (nu - senast > 60) { senast = nu; juce::MessageManager::callAsync([jag, id, p, min] { if (jag == nullptr || min != jag->omgang.load()) return; auto o = medd("exp"); o->setProperty("id", id); o->setProperty("state", "run"); o->setProperty("p", 0.4 * p); jag->skicka(o.get()); }); }
                    return true;
                });
                if (!ok) felText = "Interrupted."; else { l = kopia; p0 = 0.4; }
            }
            juce::AudioBuffer<float> ut(2, l->buf.getNumSamples());
            if (felText.isEmpty()) {
                if (!korAllt(*off, *l, &ut, min, "exp", nullptr, p0)) felText = "Interrupted.";
                else felText = skrivWav(mal, ut, l->fs, bits);
            }
            const double lufs = off->m.mat.ls.integrerad(), tp = bm::lin2db(off->m.mat.tpMax), lra = off->m.mat.ls.lra();
            juce::MessageManager::callAsync([jag, l, felText, lufs, tp, lra, bits, mal, sedanValj] {
                if (jag == nullptr) return;
                jag->exporterar = false;
                if (felText.isNotEmpty()) { jag->exportFel(felText); return; }
                auto klart = [jag, l, lufs, tp, lra, bits, mal] {
                    auto o = medd("exp"); o->setProperty("id", l->id); o->setProperty("state", "done"); o->setProperty("p", 1.0);
                    o->setProperty("namn", mal.getFileName()); o->setProperty("bits", bits); o->setProperty("fs", l->fs);
                    o->setProperty("lufs", tal(lufs)); o->setProperty("tp", tal(tp)); o->setProperty("lra", tal(lra));
                    jag->skicka(o.get());
                    jag->analysOm = 3;   // analysen avbröts av exporten: kör den igen
                };
                if (!sedanValj) { klart(); return; }
                jag->valjare = std::make_unique<juce::FileChooser>("Save the master", mal, "*.wav" VALJARE_I(jag.getComponent()));
                jag->valjare->launchAsync(juce::FileBrowserComponent::saveMode | juce::FileBrowserComponent::canSelectFiles, [jag, mal, klart](const juce::FileChooser& fc) {
                    const bool sparad = !fc.getURLResults().isEmpty();
                    mal.deleteFile();
                    if (jag == nullptr) return;
                    if (sparad) klart();
                    else { auto o = medd("exp"); o->setProperty("state", "avbrutet"); jag->skicka(o.get()); jag->analysOm = 3; }
                });
            });
        });
    }

    // ---------------------------------------------------------------- referenslåten
    void slappRef() {
        const juce::SpinLock::ScopedLockType l(las);
        motor.sattReferens(nullptr, nullptr, 0);
        ref.reset();
    }
    // referensens nivå vid MATCH: samma som det man annars hör (den tystare av master och original)
    void refNiva() {
        if (!ref || !lat) return;
        const double hord = juce::jmin(std::isfinite(masterLufs) ? masterLufs : lat->oLufs, lat->oLufs);
        motor.sattRefNiva(hord > -70 && ref->oLufs > -70 ? juce::jmin(0.0, hord - ref->oLufs) : 0.0);
    }
    // läser referensen, samplar om den till låtens samplingsfrekvens om det behövs, och mäter den
    void refStart() {
        const auto it = filer.find(refId.toStdString());
        if (it == filer.end() || !lat) return;
        const juce::File f = it->second;
        const auto id = refId;
        const double tillFs = lat->fs;
        const auto latId = lat->id;
        const int nr = ++refNr;
        { auto o = medd("ref"); o->setProperty("id", id); o->setProperty("state", "run"); skicka(o.get()); }
        juce::Component::SafePointer<Huvud> jag(this);
        poolB.addJob([this, jag, f, id, tillFs, latId, nr] {
            juce::String felText;
            auto ny = lasFil(format, f, felText);
            juce::Array<juce::var> snitt;
            if (ny && nr == refNr.load()) {
                ny->id = id;
                if (std::abs(ny->fs - tillFs) > 0.5) {   // annan samplingsfrekvens än låten: samplas om (bara för lyssning och jämförelse)
                    const int n = ny->buf.getNumSamples();
                    const double kvot = ny->fs / tillFs;
                    const int nUt = juce::jmax(1, (int)std::llround(n / kvot));
                    juce::AudioBuffer<float> ut(2, nUt);
                    std::vector<float> in((size_t)n + 256, 0.0f);
                    for (int c = 0; c < 2; ++c) {
                        std::copy(ny->buf.getReadPointer(c), ny->buf.getReadPointer(c) + n, in.begin());
                        juce::WindowedSincInterpolator rs;
                        rs.process(kvot, in.data(), ut.getWritePointer(c), nUt);
                    }
                    ny->buf = std::move(ut); ny->fs = tillFs;
                }
                auto off = std::make_unique<bm::Offline>();
                off->m.forbered(ny->fs);
                off->start(ny->buf.getReadPointer(0), ny->buf.getReadPointer(1), ny->buf.getNumSamples(), nullptr, nullptr);
                off->sattSnitt(true);
                while (!off->klar()) { off->steg(65536); if (nr != refNr.load() || stang.load()) return; }
                ny->oLufs = off->m.mat.ls.integrerad(); ny->oTp = bm::lin2db(off->m.mat.tpMax);
                float sn[bm::Matare::kBand]; off->snitt(sn);
                for (float v : sn) snitt.add((double)v);
            }
            juce::MessageManager::callAsync([jag, ny, felText, snitt, id, latId, nr] {
                if (jag == nullptr || nr != jag->refNr.load() || !jag->lat || jag->lat->id != latId) return;
                auto o = medd("ref"); o->setProperty("id", id);
                if (!ny) { o->setProperty("state", "fel"); o->setProperty("fel", felText); jag->skicka(o.get()); return; }
                {
                    const juce::SpinLock::ScopedLockType l(jag->las);
                    jag->motor.sattReferens(ny->buf.getReadPointer(0), ny->buf.getReadPointer(1), ny->buf.getNumSamples());
                    jag->ref = ny;
                }
                jag->refNiva();
                o->setProperty("state", "done"); o->setProperty("lufs", tal(ny->oLufs)); o->setProperty("tp", tal(ny->oTp)); o->setProperty("snitt", snitt);
                jag->skicka(o.get());
            });
        });
    }

    // ---------------------------------------------------------------- AUTO: automatisk mastring av den öppna låten
    void korAuto(double lufs, double tak) {
        if (!lat || autoPagar) return;
        analysOm = 0; autoPagar = true;
        const int min = ++omgang;
        auto l = lat;
        juce::Component::SafePointer<Huvud> jag(this);
        pool.addJob([this, jag, l, min, lufs, tak] {
            auto au = std::make_unique<bm::Auto>();
            au->start(l->buf.getReadPointer(0), l->buf.getReadPointer(1), l->buf.getNumSamples(), l->fs, lufs, tak);
            double senast = 0;
            const auto id = l->id;
            while (!au->klar()) {
                const double p = au->steg(32768);
                if (min != omgang.load()) return;
                const double nu = juce::Time::getMillisecondCounterHiRes();
                if (nu - senast > 60) {
                    senast = nu;
                    juce::MessageManager::callAsync([jag, id, p, min] {
                        if (jag == nullptr || min != jag->omgang.load()) return;
                        auto o = medd("auto"); o->setProperty("id", id); o->setProperty("state", "run"); o->setProperty("p", p); jag->skicka(o.get());
                    });
                }
            }
            const bm::Auto::Resultat r = au->res;
            juce::MessageManager::callAsync([jag, id, r, min] {
                if (jag == nullptr || min != jag->omgang.load()) return;
                jag->autoPagar = false;
                auto o = medd("auto"); o->setProperty("id", id); o->setProperty("state", "done"); o->setProperty("p", 1.0);
                o->setProperty("mods", autoMods(r)); o->setProperty("lufsIn", tal(r.lufsIn)); o->setProperty("tpIn", tal(r.tpIn));
                o->setProperty("lufs", tal(r.lufsUt)); o->setProperty("tp", tal(r.tpUt)); o->setProperty("lra", tal(r.lraUt)); o->setProperty("flagga", r.flagga);
                jag->skicka(o.get());
            });
        });
    }

    // ---------------------------------------------------------------- batch: flera låtar i rad till en mapp
    // Körs i en egen tråd, så att den öppna låten kan spelas och analyseras som vanligt under tiden.
    struct BatchLat { juce::String id; juce::File fil; bool arAuto = false; double lufs = -14, tak = -1; std::vector<Mod> mods; double trimA = 0, trimB = 0; };

    void batchSkicka(const juce::String& id, const char* state, std::function<void(juce::DynamicObject&)> fyll = {}) {
        juce::Component::SafePointer<Huvud> jag(this);
        juce::MessageManager::callAsync([jag, id, state, fyll] {
            if (jag == nullptr) return;
            auto o = medd("batch"); if (id.isNotEmpty()) o->setProperty("id", id); o->setProperty("state", state);
            if (fyll) fyll(*o);
            jag->skicka(o.get());
        });
    }

    void batch(const juce::var& m) {
        const auto* items = m["items"].getArray();
        if (items == nullptr || batchPagar) return;
        auto lista = std::make_shared<std::vector<BatchLat>>();
        for (const auto& it : *items) {
            BatchLat b; b.id = it["id"].toString();
            const auto f = filer.find(b.id.toStdString());
            if (f == filer.end()) continue;
            b.fil = f->second;
            if (it["auto"].isObject()) { b.arAuto = true; b.lufs = (double)it["auto"]["lufs"]; b.tak = (double)it["auto"]["tak"]; }
            else if (const auto* mods = it["mods"].getArray())
                for (const auto& mv : *mods) {
                    Mod md; md.typ = (int)mv["typ"]; md.pa = (bool)mv["on"];
                    if (const auto* p = mv["p"].getArray()) for (int k = 0; k < juce::jmin(bm::kMaxParam, p->size()); ++k) md.p[k] = (double)p->getReference(k);
                    if (md.typ > 0 && md.typ < bm::kAntalTyper && (int)b.mods.size() < bm::Motor::kPlatser) b.mods.push_back(md);
                }
            b.trimA = (double)it["trimA"]; b.trimB = (double)it["trimB"];
            lista->push_back(std::move(b));
        }
        const int bits = (int)m["bits"] == 16 ? 16 : 24;
        if (!(bool)m["torr"]) { gFadeIn = (float)(double)m["fadeIn"]; gFadeUt = (float)(double)m["fadeUt"]; gExpFs = (double)m["fs"]; }
        // torr = bara analys: AUTO ställer varje låts kedja, ingenting skrivs till disk (ingen mapp behövs)
        const bool torr = (bool)m["torr"];
        auto kor = [this, lista, bits, torr](const juce::File& mapp) {
            batchPagar = true;
            poolB.addJob([this, lista, bits, mapp, torr] {
                juce::StringArray rader; rader.add("File,LUFS in,LUFS out,True peak (dBTP),LRA (LU),Bits,Sample rate (Hz)");
                int antal = 0;
                const auto t1 = [](double v) { return v > -99 ? juce::String(v, 1) : juce::String(); };
                for (const auto& b : *lista) {
                    if (stang.load()) return;
                    const auto id = b.id;
                    double senast = 0;
                    const auto framsteg = [&](double p) {
                        const double nu = juce::Time::getMillisecondCounterHiRes();
                        if (nu - senast < 80) return;
                        senast = nu;
                        batchSkicka(id, "run", [p](juce::DynamicObject& o) { o.setProperty("p", p); });
                    };
                    juce::String felText;
                    auto l = lasFil(format, b.fil, felText);
                    if (!l) { batchSkicka(id, "fel", [felText](juce::DynamicObject& o) { o.setProperty("fel", felText); }); continue; }
                    if (!torr && (b.trimA > 0 || b.trimB > 0)) beskarLat(*l, b.trimA, b.trimB);
                    if (const double nyFs = torr ? 0.0 : expFsFor(l->fs); nyFs > 0) {   // annan samplingsfrekvens i de exporterade filerna
                        if (!omsamplaLat(*l, nyFs, [&](double) { return !stang.load(); })) return;
                    }
                    const int n = l->buf.getNumSamples();
                    const float* il = l->buf.getReadPointer(0); const float* ir = l->buf.getReadPointer(1);
                    std::vector<Mod> mods = b.mods;
                    double lufsIn = bm::kTyst;
                    juce::var modsUt;
                    if (b.arAuto) {
                        auto au = std::make_unique<bm::Auto>();
                        au->start(il, ir, n, l->fs, b.lufs, b.tak);
                        while (!au->klar()) { framsteg(0.75 * au->steg(32768)); if (stang.load()) return; }
                        lufsIn = au->res.lufsIn; modsUt = autoMods(au->res);
                        mods.clear();
                        for (int s = 0; s < bm::Auto::kPlatser; ++s) if (au->res.typ[s]) { Mod md; md.typ = au->res.typ[s]; for (int k = 0; k < bm::kMaxParam; ++k) md.p[k] = au->res.p[s][k]; mods.push_back(md); }
                        if (torr) {   // AUTO har redan kört hela låten genom kedjan: siffrorna finns
                            const double lufs = au->res.lufsUt, tp = au->res.tpUt, lra = au->res.lraUt; const int flagga = au->res.flagga;
                            ++antal;
                            batchSkicka(id, "done", [lufsIn, lufs, tp, lra, modsUt, flagga](juce::DynamicObject& o) {
                                o.setProperty("lufsIn", tal(lufsIn)); o.setProperty("lufs", tal(lufs)); o.setProperty("tp", tal(tp)); o.setProperty("lra", tal(lra)); o.setProperty("flagga", flagga); o.setProperty("torr", true);
                                o.setProperty("mods", modsUt);
                            });
                            continue;
                        }
                    } else {
                        auto o = std::make_unique<bm::Offline>(); o->m.forbered(l->fs);
                        o->start(il, ir, n, nullptr, nullptr);
                        while (!o->klar()) { framsteg(0.3 * (double)o->steg(65536) / (double)o->totalt()); if (stang.load()) return; }
                        lufsIn = o->m.mat.ls.integrerad();
                    }
                    auto off = std::make_unique<bm::Offline>(); off->m.forbered(l->fs);
                    for (int i = 0; i < (int)mods.size(); ++i) { off->m.sattPlugg(i, mods[(size_t)i].typ); for (int k = 0; k < bm::kMaxParam; ++k) off->m.sattParam(i, k, mods[(size_t)i].p[k]); off->m.sattPa(i, mods[(size_t)i].pa); }
                    juce::AudioBuffer<float> ut(2, n);
                    off->start(il, ir, n, ut.getWritePointer(0), ut.getWritePointer(1));
                    if (torr) off->sattSnitt(true);   // ALBUM: mät låten genom sin kedja (med genomsnittligt spektrum), skriv ingen fil
                    const double a0 = b.arAuto ? 0.75 : 0.3;
                    while (!off->klar()) { framsteg(a0 + (1.0 - a0) * (double)off->steg(65536) / (double)off->totalt()); if (stang.load()) return; }
                    const double lufs = off->m.mat.ls.integrerad(), tp = bm::lin2db(off->m.mat.tpMax), lra = off->m.mat.ls.lra();
                    if (torr) {
                        float sn[bm::Matare::kBand]; off->snitt(sn);
                        juce::Array<juce::var> snitt; for (float v : sn) snitt.add((double)v);
                        ++antal;
                        if (gTestSess) { printf("ALB   %.1f LUFS, %.1f dBTP, %d band\n", lufs, tp, snitt.size()); fflush(stdout); }
                        batchSkicka(id, "done", [lufsIn, lufs, tp, lra, snitt](juce::DynamicObject& o) {
                            o.setProperty("lufsIn", tal(lufsIn)); o.setProperty("lufs", tal(lufs)); o.setProperty("tp", tal(tp)); o.setProperty("lra", tal(lra)); o.setProperty("torr", true);
                            o.setProperty("snitt", snitt);
                        });
                        continue;
                    }
                    // skriv aldrig över en fil som redan finns: lägg till en siffra
                    const auto bas = b.fil.getFileNameWithoutExtension() + "_MASTER";
                    auto mal = mapp.getChildFile(bas + ".wav");
                    for (int k = 2; mal.exists(); ++k) mal = mapp.getChildFile(bas + " " + juce::String(k) + ".wav");
                    felText = skrivWav(mal, ut, l->fs, bits);
                    if (felText.isNotEmpty()) { batchSkicka(id, "fel", [felText](juce::DynamicObject& o) { o.setProperty("fel", felText); }); continue; }
                    ++antal;
                    const auto namn = mal.getFileName();
                    rader.add("\"" + namn.replace("\"", "\"\"") + "\"," + t1(lufsIn) + "," + t1(lufs) + "," + t1(tp) + "," + juce::String(lra, 1) + "," + juce::String(bits) + "," + juce::String((int)l->fs));
                    batchSkicka(id, "done", [namn, lufsIn, lufs, tp, lra, modsUt](juce::DynamicObject& o) {
                        o.setProperty("namn", namn); o.setProperty("lufsIn", tal(lufsIn)); o.setProperty("lufs", tal(lufs)); o.setProperty("tp", tal(tp)); o.setProperty("lra", tal(lra));
                        if (modsUt.isArray()) o.setProperty("mods", modsUt);
                    });
                }
                if (antal > 0 && !torr) mapp.getChildFile("BLONDA MASTER report.csv").replaceWithText(rader.joinIntoString("\r\n") + "\r\n");
                const auto mappNamn = mapp.getFileName();
                juce::Component::SafePointer<Huvud> jag(this);
                juce::MessageManager::callAsync([jag, antal, mappNamn, torr] {
                    if (jag == nullptr) return;
                    jag->batchPagar = false;
                    auto o = medd("batch"); o->setProperty("state", "klar"); o->setProperty("antal", antal); o->setProperty("namn", "the folder " + mappNamn); o->setProperty("torr", torr); jag->skicka(o.get());
                });
            });
        };
        if (torr) {
            if (lista->empty()) batchSkicka({}, "klar", [](juce::DynamicObject& o) { o.setProperty("antal", 0); o.setProperty("torr", true); });
            else kor(juce::File());
            return;
        }
       #if JUCE_IOS
        // iOS: en mapp som väljs i Filer går inte att skriva i med vanliga sökvägar. Mastrarna läggs i appens egen
        // mapp, som syns i Filer under "På min iPhone/iPad" > BLONDA MASTER > Masters.
        {
            const auto mapp = juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("Masters");
            mapp.createDirectory();
            if (lista->empty() || !mapp.isDirectory()) { batchSkicka({}, "klar", [](juce::DynamicObject& o) { o.setProperty("antal", 0); o.setProperty("avbrutet", true); }); return; }
            kor(mapp);
            return;
        }
       #endif
        const auto start = lista->empty() ? juce::File() : lista->front().fil.getParentDirectory();
        valjare = std::make_unique<juce::FileChooser>("Choose a folder for the masters", start, juce::String() VALJARE_I(this));
        valjare->launchAsync(juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectDirectories, [this, lista, kor](const juce::FileChooser& fc) {
            const auto mapp = fc.getResult();
            if (mapp == juce::File() || !mapp.isDirectory() || lista->empty()) { batchSkicka({}, "klar", [](juce::DynamicObject& o) { o.setProperty("antal", 0); o.setProperty("avbrutet", true); }); return; }
            kor(mapp);
        });
    }

    static constexpr int kUt = 4096, kIn = 4 * kUt + 64, kToppar = 6000;
    juce::WebBrowserComponent web;
    juce::AudioDeviceManager enheter;
    juce::String onskadUt;                    // utgången användaren valt (tom = systemets)
    std::atomic<int> blockRakna {0};          // ökas av ljudtråden för varje block
    int senastBlock = 0, stilla = 0, vaktTick = 0, omstarter = 0;
    bool sakrar = false;
    int testBlock = 0;
    juce::AudioFormatManager format;
    bm::Motor motor;
    juce::SpinLock las;
    std::shared_ptr<Lat> lat;
    std::shared_ptr<Lat> ref;          // referenslåten, i låtens samplingsfrekvens
    juce::String refId; std::atomic<int> refNr {0};
    double masterLufs = std::numeric_limits<double>::quiet_NaN();
    double enhetFs = 0;
    juce::WindowedSincInterpolator rsL, rsR;
    std::vector<float> inL, inR, utL, utR; int kvar = 0;
    std::map<std::string, juce::File> filer; int filNr = 0;
    std::atomic<int> omgang {0};   // ökas när ett nytt jobb startar: äldre jobb avbryts
    int analysOm = 0;              // timerns steg kvar tills analysen körs (0 = ingen väntar)
    bool redo = false, exporterar = false, autoPagar = false, batchPagar = false;
    std::atomic<bool> stang {false};   // appen stängs: batchen avbryts
    juce::String startFel;
    juce::StringArray vidStart;
    std::unique_ptr<juce::FileChooser> valjare;
    std::function<void()> sessEfter;   // självtestet: körs en gång när en session har öppnats
    juce::File sessFil;   // senast sparade eller öppnade session (nästa spara-ruta börjar i samma mapp)
    juce::ThreadPool pool {1};
    juce::ThreadPool poolB {1};        // batchen
    int webbvyRakna = 25;
    bool slappAnmald = false;
    int visaPlats = -1;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(Huvud)
};

// ============================================================================================ appen
class MasterApp : public juce::JUCEApplication {
public:
    const juce::String getApplicationName() override { return "BLONDA MASTER"; }
    const juce::String getApplicationVersion() override { return MASTER_VERSION; }
    bool moreThanOneInstanceAllowed() override { return false; }
    void initialise(const juce::String& rad) override {
       #if JUCE_MAC
        if (rad.contains("--test-drop")) { setApplicationReturnValue(masterSlappSjalvtest()); quit(); return; }
       #endif
        gTestLjud = rad.contains("--test-audio");
        gTestUi = rad.contains("--test-ui"); gTestValj = rad.contains("--test-valj"); gTestSess = rad.contains("--test-session");
        if (gTestUi) juce::Timer::callAfterDelay(60000, [] { if (gUiOk) return; printf("FEL   granssnittet startade inte inom 60 s\n"); fflush(stdout); juce::JUCEApplication::getInstance()->setApplicationReturnValue(1); juce::JUCEApplication::quit(); });
        gIngenVakt = rad.contains("--no-watchdog");
        fonster = std::make_unique<Fonster>(); oppna(rad);
    }
    void anotherInstanceStarted(const juce::String& rad) override { oppna(rad); }
    void shutdown() override { fonster = nullptr; }
    void systemRequestedQuit() override { quit(); }

private:
    // ljudfiler på kommandoraden (t.ex. "Öppna med" i Finder)
    void oppna(const juce::String& rad) {
        juce::StringArray vagar;
        for (const auto& a : juce::StringArray::fromTokens(rad, true)) { const auto v = a.unquoted(); if (v.startsWithIgnoreCase("file://") || (juce::File::isAbsolutePath(v) && juce::File(v).existsAsFile())) vagar.add(v); }
        if (!vagar.isEmpty() && fonster) if (auto* h = dynamic_cast<Huvud*>(fonster->getContentComponent())) h->oppnaVidStart(vagar);
    }
    class Fonster : public juce::DocumentWindow {
    public:
        Fonster() : DocumentWindow("BLONDA MASTER", juce::Colour(0xfff5f5f5), DocumentWindow::allButtons) {
            setUsingNativeTitleBar(true);
            setContentOwned(new Huvud(), true);
           #if JUCE_IOS
            setFullScreen(true);
           #else
            setResizable(true, false);
            setResizeLimits(1000, 660, 6000, 4000);
            centreWithSize(getWidth(), getHeight());
           #endif
            setVisible(true);
        }
        void closeButtonPressed() override { juce::JUCEApplication::getInstance()->systemRequestedQuit(); }
    };
    std::unique_ptr<Fonster> fonster;
};

START_JUCE_APPLICATION(MasterApp)
