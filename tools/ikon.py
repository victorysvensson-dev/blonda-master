# Ritar appikonen i samma stil som BLONDA AMALGAMATE: mörk bakgrund och ett rutnät av 23 x 23 prickar.
# Motivet är det appen gör: originalets vågform (turkos) inuti mastern (gul), som är tätare och avskuren mot ett tak.
import cairocffi as cairo, math, sys
BG=(18/255,19/255,20/255); AV=(36/255,38/255,41/255); TU=(63/255,169/255,163/255); GU=(233/255,197/255,74/255)
N=23
# halva höjden i prickar per kolumn (runt mittraden). Mastern: tät och jämn, avskuren mot ett tak. Originalet: lägre och spretigare.
M=[3,5,7,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,8,7,5,3]
O=[1,2,3,5,3,2,4,6,4,2,3,5,7,5,3,2,4,6,4,2,3,2,1]
def bild(vag, rundad):
    S=1024; surf=cairo.ImageSurface(cairo.FORMAT_ARGB32,S,S); c=cairo.Context(surf)
    if rundad:
        k=824; o=(S-k)/2; r=185
        c.new_sub_path(); c.arc(o+k-r,o+r,r,-math.pi/2,0); c.arc(o+k-r,o+k-r,r,0,math.pi/2); c.arc(o+r,o+k-r,r,math.pi/2,math.pi); c.arc(o+r,o+r,r,math.pi,1.5*math.pi); c.close_path()
        c.set_source_rgb(*BG); c.fill(); skala=k/S; fx=o
    else:
        c.set_source_rgb(*BG); c.paint(); skala=1; fx=0
    forsta=149.75*skala+fx; steg=(873.75-149.75)/(N-1)*skala; rad=10.9*skala
    mitt=(N-1)//2
    for kol in range(N):
        for r_ in range(N):
            d=abs(r_-mitt)
            f = TU if d<=O[kol]-1 else GU if d<=M[kol]-1 else AV
            if M[kol]>=1 and d==0 and O[kol]<1: f=GU
            c.arc(forsta+kol*steg, forsta+r_*steg, rad, 0, 2*math.pi); c.set_source_rgb(*f); c.fill()
    surf.write_to_png(vag)
bild('resurser/ikon_ios.png', False); bild('resurser/ikon.png', True)   # körs från repots rot
