// BLONDA MASTER – Mac: filer som släpps på fönstret ska tas emot av appen, inte av webbvyn.
// WKWebView anmäler sig själv som mottagare för släppta filer (och skulle då öppna filen som en webbsida).
// Här tas den anmälan bort, så att släppet går vidare till fönstret under, där appen tar emot filerna.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static bool avanmal(NSView* v) {
    bool hittad = false;
    if ([v isKindOfClass:[WKWebView class]]) { [v unregisterDraggedTypes]; hittad = true; }
    for (NSView* s in v.subviews) hittad = avanmal(s) || hittad;
    return hittad;
}

// true när en webbvy hittades (den skapas av JUCE en stund efter fönstret; anropas därför då och då)
bool masterSlappGenomWebbvyn(void* nativeView) {
    return nativeView != nullptr && avanmal((__bridge NSView*) nativeView);
}
