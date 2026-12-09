// BLONDA MASTER – iPad: webbvyn ska täcka hela skärmen utan att iOS själv krymper den, och utan gummiband.
// Sidan lägger själv till säkerhetsmarginalerna med env(safe-area-inset-*). (Samma lösning som i BLONDA BRIS.)
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

static bool justera(UIView* v) {
    if ([v isKindOfClass:[WKWebView class]]) {
        UIScrollView* sv = ((WKWebView*) v).scrollView;
        sv.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
        sv.bounces = NO;
        return true;
    }
    for (UIView* s in v.subviews) if (justera(s)) return true;
    return false;
}

// true när webbvyn hittades och justerades (den skapas av JUCE en stund efter fönstret)
bool masterJusteraWebbvy(void* nativeView) {
    return nativeView != nullptr && justera((__bridge UIView*) nativeView);
}
