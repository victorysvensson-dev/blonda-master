// BLONDA MASTER – Mac: filer som släpps på fönstret ska tas emot av appen, inte av webbvyn.
// Hela fönstret är en WKWebView, och den tar själv emot allt som släpps (och skulle öppna filen som en webbsida).
// Här byts webbvyns fyra släpp-metoder ut: är det filer som dras, tar appen dem (med hela sökvägen); allt annat
// går vidare till webbvyn som vanligt. Det görs en gång, på klassen, och beror inte på när vyn skapas.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#include <string>
#include <vector>

typedef void (*SlappFn)(void* vem, const char* const* vagar, int antal);
static SlappFn gFn = nullptr;
static void* gVem = nullptr;

static NSArray<NSURL*>* filerI(id<NSDraggingInfo> info) {
    NSPasteboard* pb = [info draggingPasteboard];
    if (pb == nil) return @[];
    NSArray* u = [pb readObjectsForClasses:@[[NSURL class]] options:@{ NSPasteboardURLReadingFileURLsOnlyKey: @YES }];
    return u != nil ? u : @[];
}

// byter ut en metod; 'ny' får originalet (kan vara tomt) och svarar själv när det är filer
template <typename Ret>
static void byt(SEL sel, Ret (^ny)(id, id<NSDraggingInfo>, Ret (*)(id, SEL, id<NSDraggingInfo>))) {
    Class k = [WKWebView class];
    Method m = class_getInstanceMethod(k, sel);
    typedef Ret (*Imp)(id, SEL, id<NSDraggingInfo>);
    Imp gammal = m != nullptr ? (Imp) method_getImplementation(m) : nullptr;
    IMP imp = imp_implementationWithBlock(^Ret(id sjalv, id<NSDraggingInfo> info) { return ny(sjalv, info, gammal); });
    const char* typer = m != nullptr ? method_getTypeEncoding(m) : (sizeof(Ret) == 1 ? "c@:@" : "Q@:@");
    if (!class_addMethod(k, sel, imp, typer)) method_setImplementation(class_getInstanceMethod(k, sel), imp);
}

void masterSlappInstallera(SlappFn fn, void* vem) {
    gFn = fn; gVem = vem;
    static bool klar = false;
    if (klar) return;
    klar = true;
    auto drar = ^NSDragOperation(id sjalv, id<NSDraggingInfo> info, NSDragOperation (*gammal)(id, SEL, id<NSDraggingInfo>), SEL sel) {
        if (filerI(info).count > 0) return NSDragOperationCopy;
        return gammal != nullptr ? gammal(sjalv, sel, info) : NSDragOperationNone;
    };
    byt<NSDragOperation>(@selector(draggingEntered:), ^NSDragOperation(id s, id<NSDraggingInfo> i, NSDragOperation (*g)(id, SEL, id<NSDraggingInfo>)) { return drar(s, i, g, @selector(draggingEntered:)); });
    byt<NSDragOperation>(@selector(draggingUpdated:), ^NSDragOperation(id s, id<NSDraggingInfo> i, NSDragOperation (*g)(id, SEL, id<NSDraggingInfo>)) { return drar(s, i, g, @selector(draggingUpdated:)); });
    byt<BOOL>(@selector(prepareForDragOperation:), ^BOOL(id s, id<NSDraggingInfo> i, BOOL (*g)(id, SEL, id<NSDraggingInfo>)) {
        if (filerI(i).count > 0) return YES;
        return g != nullptr ? g(s, @selector(prepareForDragOperation:), i) : YES;
    });
    byt<BOOL>(@selector(performDragOperation:), ^BOOL(id s, id<NSDraggingInfo> i, BOOL (*g)(id, SEL, id<NSDraggingInfo>)) {
        NSArray<NSURL*>* u = filerI(i);
        if (u.count == 0) return g != nullptr ? g(s, @selector(performDragOperation:), i) : NO;
        std::vector<const char*> v;
        for (NSURL* x in u) if (x.path != nil) v.push_back(x.path.fileSystemRepresentation);
        if (gFn != nullptr && !v.empty()) gFn(gVem, v.data(), (int) v.size());
        return YES;
    });
}

// webbvyn ska vara anmäld för filer (det är den normalt redan); anropas när fönstret finns
static bool anmal(NSView* v) {
    bool hittad = false;
    if ([v isKindOfClass:[WKWebView class]]) { [v registerForDraggedTypes:@[NSPasteboardTypeFileURL]]; hittad = true; }
    for (NSView* s in v.subviews) hittad = anmal(s) || hittad;
    return hittad;
}
bool masterSlappAnmal(void* nativeView) { return nativeView != nullptr && anmal((__bridge NSView*) nativeView); }

// ---- självtest (körs i bygget): en riktig WKWebView får ett låtsat släpp med en fil, och appen ska få sökvägen
@interface MasterLatsasSlapp : NSObject
@property (strong) NSPasteboard* pb;
- (NSPasteboard*) draggingPasteboard;
@end
@implementation MasterLatsasSlapp
- (NSPasteboard*) draggingPasteboard { return self.pb; }
@end

static std::vector<std::string> gFick;
static void testFn(void*, const char* const* v, int n) { for (int i = 0; i < n; i++) gFick.push_back(v[i]); }

int masterSlappSjalvtest() {
    @autoreleasepool {
        SlappFn f0 = gFn; void* v0 = gVem;
        masterSlappInstallera(testFn, nullptr);
        WKWebView* w = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 200, 200)];
        NSString* vag = @"/tmp/BLONDA släpp åäö.wav";
        MasterLatsasSlapp* s = [MasterLatsasSlapp new];
        s.pb = [NSPasteboard pasteboardWithUniqueName];
        [s.pb clearContents];
        [s.pb writeObjects:@[[NSURL fileURLWithPath:vag]]];
        id<NSDraggingInfo> info = (id<NSDraggingInfo>) s;
        int fel = 0;
        if ([(id) w draggingEntered:info] != NSDragOperationCopy) { printf("FEL  draggingEntered tar inte filen\n"); fel++; }
        if ([(id) w draggingUpdated:info] != NSDragOperationCopy) { printf("FEL  draggingUpdated tar inte filen\n"); fel++; }
        if (![(id) w prepareForDragOperation:info]) { printf("FEL  prepareForDragOperation\n"); fel++; }
        if (![(id) w performDragOperation:info]) { printf("FEL  performDragOperation\n"); fel++; }
        if (gFick.size() != 1 || gFick[0] != std::string(vag.fileSystemRepresentation)) { printf("FEL  appen fick inte sökvägen (%d st)\n", (int) gFick.size()); fel++; }
        // text (inte filer) ska gå till webbvyn som förut och inte till appen
        gFick.clear();
        [s.pb clearContents]; [s.pb setString:@"hej" forType:NSPasteboardTypeString];
        if (filerI(info).count != 0) { printf("FEL  text togs som fil\n"); fel++; }   // då går släppet vidare till webbvyn som förut
        [s.pb releaseGlobally];
        masterSlappInstallera(f0, v0);
        printf(fel ? "SLAPP-TESTET GICK INTE IGENOM\n" : "OK   släppta filer når appen med hela sökvägen (WKWebView)\n");
        return fel;
    }
}

// ------------------------------------------------------------------------------------------------ bokmärken
// Sandlådan (App Store-bygget) släpper bara in appen till filer man själv har valt, och bara tills den stängs.
// Ett bokmärke med säkerhetsomfång gör att en sparad session får öppna samma filer igen nästa gång.
// Utanför sandlådan fungerar det också (då behövs omfånget inte, och ett vanligt bokmärke används om det nekas).
char* masterBokmarkeSkapa(const char* vag) {
    @autoreleasepool {
        if (vag == nullptr) return nullptr;
        NSURL* u = [NSURL fileURLWithPath:[NSString stringWithUTF8String:vag]];
        if (u == nil) return nullptr;
        NSError* e = nil;
        NSData* d = [u bookmarkDataWithOptions:NSURLBookmarkCreationWithSecurityScope includingResourceValuesForKeys:nil relativeToURL:nil error:&e];
        if (d == nil) { e = nil; d = [u bookmarkDataWithOptions:0 includingResourceValuesForKeys:nil relativeToURL:nil error:&e]; }
        if (d == nil) return nullptr;
        NSString* b = [d base64EncodedStringWithOptions:0];
        return b != nil ? strdup([b UTF8String]) : nullptr;
    }
}
char* masterBokmarkeLos(const char* base64) {
    @autoreleasepool {
        if (base64 == nullptr) return nullptr;
        NSData* d = [[NSData alloc] initWithBase64EncodedString:[NSString stringWithUTF8String:base64] options:NSDataBase64DecodingIgnoreUnknownCharacters];
        if (d == nil) return nullptr;
        BOOL gammalt = NO; NSError* e = nil;
        NSURL* u = [NSURL URLByResolvingBookmarkData:d options:NSURLBookmarkResolutionWithSecurityScope relativeToURL:nil bookmarkDataIsStale:&gammalt error:&e];
        if (u == nil) { e = nil; u = [NSURL URLByResolvingBookmarkData:d options:0 relativeToURL:nil bookmarkDataIsStale:&gammalt error:&e]; }
        if (u == nil || [u path] == nil) return nullptr;
        [u startAccessingSecurityScopedResource];   // hålls öppet tills appen stängs: låten ska kunna läsas om och exporteras
        return strdup([[u path] UTF8String]);
    }
}
