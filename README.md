# BLONDA MASTER

Masteringsprogram för BLONDA: en kedja med mix- och masteringspluggar, mätare och export. Samma ljudkärna (C++)
och samma gränssnitt körs som **Mac-app** (JUCE) och på **webben** (WebAssembly).

Steg ett (den här versionen) är fristående: man lägger in egna ljudfiler. Portalen rörs inte.
Steg två blir synken: inskickade låtar och demos listas i programmet, och mastern sparas som en egen version
bredvid originalet (originalet skrivs aldrig över), för admin och editors.

## 0.16.1
- Ny appikon i BLONDA-familjen (samma som SEQ.3, SOUNDS och AMALGAMATE): vita staplar på svart under en gul linje – ljudet som når upp till taket. Ritas av tools/ikon.py.

## 0.16.0
- Toningen hörs och syns: FADE gäller nu också uppspelningen av mastern (samma kurva som den exporterade filen får), och kurvan ritas i vågformen. Originalet och referensen spelas utan toning.
- FADE CUSTOM (i filknappens meny): egna längder i sekunder för in- och uttoning (0–30 s).
- TRIM (knappen på vågformen): skär bort början och slutet, per låt. TRIM SILENCE hittar tystnaden före och efter musiken, START/END AT THE PLAYHEAD sätter kanten där spelhuvudet står, NO TRIM tar tillbaka. Det bortskurna tonas ner i vågformen, uppspelningen håller sig till utsnittet, och EXPORT och BATCH EXPORT skriver bara utsnittet (toningen läggs på utsnittets kanter). Följer med i sessioner.
- En session (.blondamaster) kan öppnas genom att öppna filen: dubbelklick i Finder eller släpp på fönstret (Mac), och "Öppna i BLONDA MASTER" från Filer (iPhone/iPad). Appen är anmäld som ägare av filtypen.
- Ljudkärnan har uppspelningens utsnitt och toning (delas av Mac, iPhone/iPad och webben), med test som jämför det som hörs med det bm::tona skriver i filen.

## 0.15.0
- ALBUM (knappen under låtlistan, när det finns minst två låtar): alla låtar mäts genom sina kedjor utan att något exporteras och visas i en tabell: LUFS, avvikelse mot albumets nivå (medianen), topp (dBTP), LRA, och LOW/HIGH (bas under 200 Hz och topp över 4 kHz mot albumets genomsnitt). Avvikelser markeras.
- EVEN OUT i albumvyn flyttar varje låts LIMITER-gain så att alla låtar hamnar på albumets nivå, och mäter om. Ska en låt ner mer än limitern kan (gain går bara uppåt från 0) tas resten på OUTPUT i EQ:n före limitern. UNDO tar tillbaka kedjorna. Ett tryck på en rad öppnar låten.
- Kedja A/B: två kedjor per låt (A och B bredvid PRESET och AUTO). B börjar som en kopia av A. Den valda kedjan är den som hörs, exporteras och sparas; den andra ligger kvar bredvid. Följer med i sessioner.
- Rättat: på utfälld Duo kunde filknappen med längsta texten bryta transporten till två rader (hittat av bygget för 0.14.0, som därför aldrig laddades upp).
- Självtestet i Mac- och iPhone-bygget mäter också två provlåtar på albumvis.

## 0.14.0
- Samplingsfrekvens vid export: filen kan skrivas i 44,1 eller 48 kHz oavsett vad låten har (SAME AS THE TRACK är standard). Omsamplingen görs före kedjan med ett långt sinc-filter (brus och speglingar under -100 dB), så limitern och mätvärdena gäller den färdiga filen. Gäller EXPORT och BATCH EXPORT, på Mac, iPhone/iPad och webben.
- 24 BIT, RATE och FADE är nu en enda knapp bredvid EXPORT. Den visar valen (t.ex. 16 BIT · 44.1 · FADE) och öppnar en meny med BIT DEPTH, SAMPLE RATE och FADE IN AND OUT, där det valda är markerat. Transporten ryms därmed på en rad även på utfälld Duo.
- Inställningar sparas direkt när de ändras (förut kunde ett val tappas om appen stängdes inom en halv sekund).
- Smala telefoner (under 390 pt): SESSION och temaknappen ryms på loggans rad.
- Sessioner minns också samplingsfrekvensen.
- Självtestet i Mac- och iPhone-bygget exporterar en provlåt från 48 till 44,1 kHz och kontrollerar filen.

## 0.13.2
- Ny appikon i samma stil som BLONDA AMALGAMATE: mörk bakgrund och ett rutnät av prickar. Motivet är originalets vågform (turkos) inuti mastern (gul), som är tätare och avskuren mot ett tak. Ritas av tools/ikon.py.

## 0.13.1
- SESSION > NEW SESSION tömmer hela låtlistan på en gång. Inget på disken rörs, och varje låts kedja ligger kvar: läggs låten till igen får den tillbaka sin kedja.

## 0.13.0
- SESSION (uppe till höger): spara och öppna sessioner. En session minns låtlistan, varje låts kedja, vilken låt som var öppen och inställningarna (bitdjup, FADE, AUTO-mål, vågformsval).
- SAVE SESSION sparar en liten fil utan ljud. Låtarna ligger kvar där de låg; på Mac hittas de igen även i App Store-bygget (med bokmärken som sandlådan godtar). Saknas en låt sägs det, och lägger man till den igen får den tillbaka sin kedja.
- SAVE SESSION WITH AUDIO sparar en enda fil med låtarna i, som går att flytta mellan Mac, iPad och iPhone. Högst 4 GB.
- OPEN SESSION ersätter låtlistan. Låtar ur en session får inte AUTO när de kommer in, eftersom de redan har sin kedja.
- iPhone och iPad: inlagda låtar ligger nu kvar i appen mellan starterna (det som inte rörts på 30 dagar städas bort), så att en session utan ljud hittar dem igen.
- Filen heter .blondamaster och är en zip utan komprimering.

## 0.12.0
- BATCH är uppdelad i två knappar. BATCH IMPORT i låtlistan låter AUTO analysera alla låtar och sätta deras kedjor (inget exporteras). BATCH EXPORT ligger bredvid EXPORT och skriver alla låtar till en mapp.
- Det som pågår syns nu i huvudet i alla vyer: export, batchexport och analys visas som en gul bricka med vilken låt i ordningen och procent, och en gul linje växer längs huvudets underkant.
- iPhone Duo: EXPORT och BATCH EXPORT ligger i sidoremsan.
- FADE (bredvid 24 BIT): tonar in början och ut slutet av den exporterade filen. OFF, SHORT (0,01 s in / 0,05 s ut, tar bara bort klick), GENTLE (0,1 s / 2 s) eller LONG (0,5 s / 5 s). Gäller EXPORT och BATCH EXPORT, inte uppspelningen. Valet sparas.

## 0.11.2
- Utfällt läge: den lilla mätaren i kedjans brickor (t.ex. RESONANCE) låg på texten under modulnamnet. Texten har flyttats upp så att mätaren får egen plats under den.

## 0.11.1
- iPhone Duo: EXPORT ligger högst upp i sidoremsan, sedan ett litet streck, sedan TRACKS, MASTER och METERS.

## 0.11.0
- Vågformen: knapparna MASTER, ORIGINAL och BOTH uppe till vänster väljer vad som visas – bara mastern, bara originalet, eller båda ovanpå varandra som förut. Valet sparas.
- Vågformen: FULL visar bara vågformen över hela ytan (CLOSE eller Esc tar tillbaka). PLAY finns kvar där.
- iPhone Duo: innehållet går hela vägen ner till skärmens kant. Knapparna i sidoremsan håller sig ovanför hemstrecket.
- iPhone Duo: EXPORT finns också i sidoremsan.
- Utfällt läge: nivåstaplarna (M, S, L, R) har fått tillbaka sin höjd, så att skalan syns och staplarna inte ligger mot linjen under.

## 0.10.3
- Utfälld iPhone Duo på höjden: också här får allt plats utan att rulla. Kedjan ligger i två rader, modulens bild tar den höjd som blir över och rattarna får högst två rader. Mätarvyn fyller höjden med en större stereobild. Kontrollerat för alla tio moduler.

## 0.10.2
- Utfälld iPhone Duo på tvären: allt får plats utan att rulla. Vågformen och kedjan är lägre, modulens bild tar den höjd som blir över, rattarna ligger på en rad, och stereobilden i mätarspalten krymper efter höjden. Kontrollerat för alla tio moduler.
- MULTIBAND: hjälptexten i banden krockar inte längre i smala fönster.

## 0.10.1
- iPhone Duo: flikarna i sidoremsan börjar längre ner, så att de inte krockar med klockan och wifi-symbolen (det syntes i simulatorn).
- Bygget väntar och försöker igen när Apples distributionscertifikat är upptagna av andra appars byggen.

## 0.10.0
- iPhone Duo: remsan vid kanten (där systemet visar klocka och wifi högst upp) används nu av appen. Flikarna TRACKS, MASTER och METERS, en nivåmätare, ljudstyrkan och play ligger där, och raden längst ner är borta så att innehållet får hela höjden. Gäller både ytterskärmen och den utfällda skärmen. På telefoner utan remsa ligger flikarna kvar längst ner.

## 0.9.3
- iPhone och iPad: en låt som väljs i Filer läses nu in. Förut försökte appen läsa filen med en vanlig sökväg, vilket iOS inte tillåter för filer utanför appen, och då hände ingenting. Nu hämtas filen genom adressen som filväljaren lämnar och kopieras in i appen.
- Går en vald fil inte att läsa visas ett meddelande i stället för att ingenting händer.
- iPhone och iPad: batchexporten lägger mastrarna i appens mapp (Filer > På min iPhone/iPad > BLONDA MASTER > Masters) i stället för att fråga efter en mapp som inte går att skriva i.

## 0.9.2
- iPhone och iPad: + (ADD) öppnar nu filväljaren. Den visades från ett eget fönster som nyare iOS aldrig tar fram, så ingenting hände. Nu visas den från appens fönster. Samma rättning för att spara mastern.
- Bygget öppnar filväljaren i iPhone Duo-simulatorn och tar en bild, så att det syns att den kommer upp.

## 0.9.1
- iPhone Duo: appen byggs nu med iOS 27.1-verktygen (Xcode 27.1). Med äldre verktyg visar Duon appen som en mindre ruta mitt på skärmen; nu fyller den både inner- och ytterskärmen. Bygget vägrar ladda upp om verktygen är äldre.
- Uppladdningen till TestFlight görs om av sig själv om Apple inte svarar i tid.

## 0.9.0
- iPhone och iPhone Duo: appen finns nu för telefon också, i helskärm (ingen delad skärm), på höjden och på tvären.
- Kompakt läge under 1000 punkters bredd: en vy i taget med flikarna TRACKS, MASTER och METERS längst ner. Play och ljudstyrkan finns alltid i flikraden. Utfälld Duo på tvären visar mastern och mätarna bredvid varandra.
- Börjar på TRACKS när inget är inläst och går till MASTER när en låt kommer in eller väljs.
- Bygget prövar nu också appen i en iPhone-simulator (iPhone Duo om Xcode har den), och simulatorproven görs om upp till tre gånger när maskinen är långsam.

## 0.8.1

- iPad: rätt text när ingen låt är inläst ("Tap + to add audio files").

## 0.8.0

- **iPad-app.** Samma app och samma ljudkärna, byggd för iPad: låtar hämtas med + (Filer), export görs först och sparas sedan via Filer, BATCH skriver till en vald mapp. Ljudet fortsätter i bakgrunden. Laddas upp till TestFlight av bygget, efter Mac-versionen.
- Bygget startar iPad-appen i simulatorn och kontrollerar att gränssnittet kommer upp.

## 0.7.5

- **TestFlight (Mac):** bygget laddar upp appen till TestFlight av sig självt när App Store Connect-nyckeln finns i repots secrets och appen finns i App Store Connect (se `.github/workflows/bygg.yml`, jobbet testflight). TestFlight-bygget kör i Apples sandlåda; det vanliga bygget (installera-mac.sh) är som förut. De två har var sina inställningar.
- Export fungerar även i sandlådan (filen skrivs i temp-mappen och kopieras till den valda platsen när appen inte får skriva bredvid).
- Sandlådan provas i varje Mac-bygge: gränssnittet ska starta där.

## 0.7.4

- **Byta låt medan analysen pågår:** listan revs och byggdes om för varje procent av analysen, så knappen försvann mitt i klicket. Nu finns raderna kvar och bara texten byts. Listan behåller också sin rullning.

## 0.7.3

- **Ljudet kommer tillbaka av sig självt.** När ljudkortet stängdes av (eller datorn sov) stängde JUCE utgången och öppnade den aldrig igen: play gjorde ingenting förrän appen startades om. Nu finns en vakt: försvinner utgången tas en annan i bruk, kommer den valda tillbaka tas den i bruk igen, och går enheten utan att leverera ljud startas den om. Samplingsfrekvensen rörs fortfarande aldrig.
- **Det syns när ljud saknas:** knappen uppe till höger blir gul med NO AUDIO OUTPUT, play säger varför den inte startar, och byten av utgång meddelas.
- Testas i varje Mac-bygge: ljudsystemet startas om mitt under körning och ljudet ska gå igen.

## 0.7.2

- **Hela låtnamnet syns:** i listan (på flera rader vid behov) och överst i fönstret för den öppna låten. Listans bredd går att dra (sparas; dubbelklick återställer).
- **Modulnamnen i kedjan kapas inte längre** (texten krymper med rutan).
- **Gamla sparade kedjor:** kedjor från före 0.7.2 räknas en gång som orörda, så att låtarna får den nya AUTO när de läggs till igen.

## 0.7.1

- **AUTO vid inläsning hoppade över för många låtar:** alla låtar som någon gång öppnats eller gått genom BATCH räknades som "har redan en kedja". Nu skyddas bara kedjor man själv har ändrat; i listan står då YOUR OWN CHAIN IS KEPT.

## 0.7.0

AUTO gör mer, och är inmätt mot riktig musik: 45 färdiga BLONDA-mastrar i 16 stilar (afro house, amapiano, baile funk, chill house, jazz, grekiskt, lofi, lounge, vaggvisor, minimal techno, relax, sömn m.fl.).

- **Klangmålet var fel** (satt mot testsignaler) och gjorde nästan alla låtar tunnare och ljusare. Nu är det medianen av de 45 mastrarna, och EQ rättar högst 1 dB och bara det som ser ut som ett fel – inte det som är en stil (en sömnlåt är 15 dB mörkare än en klubblåt och ska få vara det).
- **COMPRESSOR alltid:** lite lim, 1,5:1 strax över låtens medelnivå (1,3:1 för sömnmål). Mer om låten är mycket dynamisk.
- **RESONANCE oftare:** från vasshet 0,4 (ungefär varannan låt i mätningen), djup 15–60 %. En ljus stil räknas inte längre som vass.
- **WIDTH oftare:** mono i basen när sidorna har bas över -20 dB mot mitten (förr -12).
- **CLIPPER:** när limitern annars måste ta mer än 3 dB av topparna (LOUD och CLUB) tar en mjuk clipper hälften först.
- Mätt på de 45: alla når målet (-14 LUFS inom 0,15), sann topp under -1 dBTP, och LRA ändras högst några tiondelar.

## 0.6.1

- **AUTO när låtar läggs till:** nya låtar analyseras och får sin kedja direkt, i bakgrunden, utan att något exporteras. Sedan lyssnar man, justerar och exporterar. Inställning i AUTO-menyn (SPOTIFY från början, eller OFF eller annat mål). Låtar som redan har en sparad kedja lämnas i fred.
- **BATCH i två steg:** 1 förbered alla (AUTO ställer kedjorna, inget exporteras), 2 exportera alla med varje låts egen kedja.

## 0.6.0

- **Släpp låtar på Mac-appen:** omgjort i grunden. Webbvyn (hela fönstret) lämnar nu själv över släppta filer till appen. Testas i varje Mac-bygge med ett låtsat släpp mot en riktig webbvy.
- **Välj ljudkort (appen):** knappen OUT uppe till höger listar utgångarna. Valet sparas. Enheten öppnas i den frekvens den redan går i; appen ställer aldrig om ljudkortet. På webben väljer webbläsaren och systemet.
- **DELTA är en knapp** (av/på) i RESONANCE.
- **Vågformen:** dra i kanten under den för att göra den högre (sparas; dubbelklick återställer). Tre toner utan ränder: det master och original har gemensamt, det mastern lagt till, och det mastern tagit bort.
- **AUTO tar bort det vassa själv:** mäter smala toppar och överskott i 2–10 kHz och lägger in RESONANCE när det behövs (djup 20–60 %). Gäller även BATCH.
- **Mål per tjänst:** SPOTIFY (-14 LUFS), APPLE MUSIC (-16), YOUTUBE (-14), plus LOUD, CLUB och SLEEP. Tak -1 dBTP.

## 0.5.1

- **Ta bort slingan enkelt:** knappen CLEAR LOOP syns på vågformen när en slinga finns. Esc, klick utanför slingan eller dubbelklick tar också bort den.

## 0.5.0

- **Dra modulerna.** Kedjan har åtta fasta lägen. Dra en modul till vilket läge som helst, även med tomma lägen emellan; släpper du på ett upptaget läge byter de plats. Limitern står i läge 8 från början. Plus i varje tomt läge lägger en modul just där.
- **Allt på engelska.** EQ, COMPRESSOR, WIDTH, LIMITER, CLIPPER, MULTIBAND, SATURATOR, RESONANCE, DYNAMIC EQ, DE-ESSER.
- **DYNAMIC EQ:** dra banden i bilden (sidled = frekvens, höjdled = hur mycket), hjulet = Q, Shift-dra = tröskel, dubbelklick = noll.
- **Dra även i:** MULTIBAND (delningar och trösklar), RESONANCE (områdets kanter), DE-ESSER (frekvensen).
- **Ny design på alla moduler:** bild överst, rattarna i namngivna grupper under. Varje modul har en egen bild (kompressor och clipper: kurva + sänkningens historia, limiter: historia, saturator: kurva, width: stereobild). Dubbelklicka på ett värde för att skriva in det.
- **Ny vågform:** master och original som två lager i två toner (den större bakom), streckade linjer för limiterns tak och -6 dB, zoom i tid (hjulet eller knappen) och i höjd (AMP), fyra gånger högre upplösning.

## 0.4.0

- Tre nya pluggar (nu tio):
  - **LUGN** – resonansdämpare i stil med soothe: hittar själv de frekvenser som sticker ut ur klangen (resonanser,
    vasshet) och dämpar just dem, bara medan de sticker ut. DEPTH (hur mycket), SHARPNESS (breda eller smala
    ingrepp), SELECTIVITY (hur mycket något måste sticka ut), SPEED, FROM–TO (frekvensområdet), MIX och DELTA
    (lyssna på det som tas bort). Bilden visar låtens spektrum och, ovanifrån i gult, vad som dämpas just nu.
    DEPTH står på noll från början; då är ljudet exakt orört. Fördröjning 2048 sampel (kompenserad).
  - **DYN** – dynamisk EQ: tre klockor som sänker (RANGE under noll) eller höjer (över noll) först när nivån i det
    bandet går över tröskeln. Bilden visar kurvan som den rör sig med musiken.
  - **ESS** – de-esser: en hög hylla som sänks när diskanten över FREQ blir för stark, högst RANGE dB.
- **Referenslåt (REF):** välj en färdig låt i listan att jämföra med. Knappen REFERENCE (eller tangenten R) spelar
  den från samma ställe som låten, med MATCH på samma ljudstyrka som det man annars hör. Spektrumet visar då två
  linjer: hela masterns genomsnitt och referensens (flyttad till samma nivå, så att det är formen som jämförs).
  Har referensen en annan samplingsfrekvens samplas den om, bara för lyssning och jämförelse.
- Nytt preset: SMOOTH (LUGN på 40 %).
- Knappen ADD är nu ett plus, så att BATCH och REF får plats.

## 0.3.0

- Tre nya pluggar (nu sju):
  - **KLIPP** – clipper: DRIVE, CEILING och SOFT (hård till mjuk). Fyra gångers översampling, så att övertonerna
    inte viks ner som falska toner. Under taket är ljudet exakt orört. Tänkt före TAK, för att raka topparna.
  - **BAND** – flerbandskompressor: tre band (delning med 24 dB/oktav som summerar till rak frekvensgång), egen
    tröskel och nivå per band, gemensam ratio, attack och release (basen går långsammare, diskanten snabbare).
    Alla trösklar står på 0 från början, alltså av.
  - **VÄRME** – mättnad: rörlik kurva med jämna och udda övertoner, fyra gångers översampling. Svaga ljud går
    igenom med oförändrad nivå; DRIVE på noll ändrar ingenting.
- **Vågformen visar både originalet och mastern.** Mastern räknas om i bakgrunden efter varje ändring (hela låten),
  så man ser direkt vad gain, limiter, clipper m.m. gör. Den man lyssnar på ritas i svart/grått, den andra i gult.
- Två nya presets: WARM (VÄRME in i limitern) och PUNCH (mjuk clipper före limitern).
- KLIPP och BAND har egna bilder (kurvan in mot ut, respektive banden över låtens spektrum) och visar sin sänkning.
- Analysen av hela låten startar snabbare efter en ändring (0,3 s i stället för 0,6 s).
- Rättat (appen): filnamn med å, ä, ö och andra tecken utanför ASCII kom inte fram till gränssnittet, så låten
  lästes aldrig in. Allt mellan appen och gränssnittet går nu som ren ASCII-kodad JSON. (Hittat i Linux-bygget;
  om felet också fanns på Mac är inte prövat.)
- Fel i gränssnittet visas nu i klartext längst ner i stället för att försvinna tyst.

## 0.2.0

- **PRESET**: hela kedjan som preset. Fem från BLONDA (CLEAN, GLUE, LOUD, CLUB, SLEEP) och egna: skriv ett namn under
  SAVE THIS CHAIN AS. Egna presets tas bort med krysset. Fabrikens presets är utgångspunkter, inte facit.
- **AUTO**: automatisk mastring mot ett mål: STREAMING (-14 LUFS), LOUD (-11), CLUB (-9) eller SLEEP (-18), alla med
  taket -1 dBTP. AUTO lyssnar igenom låten (ljudstyrka, sann topp, klangbalans i fem band, bas i sidorna), ställer
  TON, TRYCK (bara om låten är mycket mer dynamisk än målet ger plats för), BREDD (mono i basen, bara om sidorna har
  mycket bas) och TAK, och kör sedan låten genom kedjan och justerar nivån tills ljudstyrkan träffar målet.
  Klangen rättas försiktigt: halva avvikelsen, först efter 2 dB, aldrig mer än 2,5 dB, och SLEEP görs aldrig ljusare.
  Säger till om den stannar före målet för att dynamiken annars krossas. Resultatet är en vanlig kedja att justera.
- **UNDO** tar tillbaka kedjan som låg före ett preset eller AUTO.
- **BATCH**: mastra och exportera alla låtar i listan på en gång: med varje låts egen kedja, med AUTO mot ett mål
  eller med samma preset på alla. Rapport per låt (LUFS in och ut, sann topp, LRA) som `BLONDA MASTER report.csv`.
  På webben kommer allt som en zip; i Mac-appen väljer man en mapp. Med AUTO får varje låt sin kedja sparad.
- Bitdjupet är en enda knapp (24 BIT / 16 BIT), LEVEL MATCH heter MATCH, och transportraden bryter rad i smala fönster.
- Rättat: i smala fönster hamnade EXPORT ovanpå mätarna.

## 0.1.0

- Låtlista: lägg till WAV eller AIFF (knappen ADD eller släpp filerna på fönstret). Varje låt har sin egen kedja,
  som sparas och kommer tillbaka nästa gång samma fil läggs in.
- Kedja med upp till åtta pluggar som kan läggas till, tas bort, slås av och på och flyttas:
  - **TON** – equalizer: low cut, låg hylla, tre klockor, hög hylla, utnivå. Dra handtagen i kurvan, rulla för Q.
    Klockorna är "matchade": kurvan följer ett analogt filter ända upp i diskanten (se Mätt nedan).
  - **TRYCK** – kompressor: mäter effektivvärde, stereolänkad, mjukt knä, low cut i sidokedjan, parallellmix.
  - **BREDD** – stereobredd (mitt/sida) och mono under en vald frekvens.
  - **TAK** – limiter med 5 ms framförhållning som mäter sann topp (åtta gångers översampling).
- Mätare: ljudstyrka enligt ITU-R BS.1770-4 / EBU R 128 (momentan, kort, integrerad, LRA), sann topp, toppar,
  korrelation, goniometer och spektrum.
- **MASTER · WHOLE TRACK**: hela låten räknas igenom i bakgrunden varje gång något ändras, så siffrorna för hela
  mastern (LUFS, sann topp, LRA) stämmer utan att man spelar igenom låten.
- A/B mot originalet (knappen eller tangenten B), i takt. **LEVEL MATCH** spelar båda lika starkt, så att starkare
  inte låter "bättre". Det påverkar bara lyssningen, aldrig mätare eller export.
- Export: WAV 24 bitar, eller 16 bitar med TPDF-dither, i låtens egen samplingsfrekvens. Exporten är exakt det
  som hörs (samma kod, kontrollerat sampel för sampel i testerna) och lika lång som originalet.
- Mellanslag spelar och stannar. Klicka i vågformen för att hoppa, dra för en slinga, dubbelklicka för att ta bort den.
- Ljust och mörkt läge. Versionen står uppe till vänster (MASTER 0.1.0).

## Mätt (tester/karna_test.cpp, körs vid varje ändring)

| Vad | Resultat |
|---|---|
| Ljudstyrka, EBU Tech 3341 fall 1–5 | inom 0,02 LU (kravet är ±0,1) |
| LRA, EBU Tech 3342 fall 1–3 | exakt (kravet är ±1 LU) |
| Sann topp, toner 1–20 kHz | fel högst 0,04 dB |
| TON:s klockor mot analogt filter, 20 Hz–20 kHz | högst 0,54 dB ifrån (vanligt digitalt filter: 5,46 dB) |
| TAK med musiklik signal, +12 dB in | sann topp ut ligger på taket, mätt med en oberoende referensmätning |
| Export mot uppspelning | samma ljud, sampel för sampel |
| KLIPP, hårt klipp av 5 kHz | falsk ton vid 13 kHz 54 dB under grundtonen (utan översampling: 17 dB) |
| BAND i vila, 30 Hz–18 kHz | rak inom 0,02 dB |
| Alla sju pluggar i rad, hårt drivet | sann topp ut på taket (-1,0 dBTP), export = uppspelning |
| AUTO mot -14, -9 och -18 LUFS | träffar inom 0,2 LU och håller taket |
| LUGN, en resonans 3,1 kHz i skärt brus | resonansen dämpas 15 dB, bruset intill 0,0 dB, en svag ton vid 800 Hz 0,5 dB |
| LUGN på fullt, brus utan resonanser | nivån ändras 0,00 dB |
| LUGN DELTA | det borttagna + det bearbetade = originalet |
| DYN och ESS | sänker bara sitt band, bara över tröskeln; i vila exakt orört |

Känt: KLIPP:s tak gäller vågens toppar före bandbegränsningen; efteråt kan toppen ligga upp till ungefär 1 dB
över (lägg TAK efter, det är den som håller den sanna toppen).

Känt: TAK mäter som mätaren, och den är noggrann upp till ungefär 20 kHz vid 48 kHz. Signaler med mycket energi
allra närmast halva samplingsfrekvensen (20–24 kHz, t.ex. rent brus) kan på en idealisk mätare ligga upp till
0,5 dB över taket. Musik har nästan ingenting där.

## Ännu inte

- Synken mot portalen (steg två).
- Mitt/sida i TON, leveransmål, albumläge.
- LUGN skiljer inte en resonans från en ren, stark ton: båda sticker ut ur klangen. Börja lågt med DEPTH och
  lyssna med DELTA på vad som faktiskt tas bort.
- BAND visar en gemensam sänkning, inte en per band.
- AUTO väljer nivå och försiktig klang; den lyssnar inte efter genre och ersätter inte öron.
- Omsampling vid export (t.ex. 48 → 44,1 kHz).
- Pluggarnas klang är en första version: mätarna följer standarder och är rätt, men hur pluggarna *låter*
  ska stämmas av mot öronen.

## Så hänger det ihop

```
core/      ljudkärnan (C++, inga beroenden): filter.h, matare.h, pluggar.h (de tio pluggarna), master_core.h, auto.h
ui/        gränssnittet (HTML/CSS/JS), samma för app och webb; bridge.js är enda kopplingen till ljudet
web/       webben: master_wasm.cpp (kärnan som WebAssembly), worklet.js (ljudtråden), arbetare.js (filer, analys, export)
app/       Mac-appen: Main.cpp (JUCE: fönster, ljudkort, filer, export), mac_webbvy.mm (släppta filer)
tester/    karna_test.cpp (ljudkärnan), webb_test.py (hela webbversionen i Chrome)
```

Pluggarnas rattar finns på ett enda ställe (tabellen i `core/pluggar.h`); gränssnittet får dem därifrån.
Om låten har en annan samplingsfrekvens än ljudkortet samplas *lyssningen* om (appen ändrar aldrig ljudkortets
inställning); kedjan och exporten räknas alltid i låtens egen samplingsfrekvens.

## Bygga

```
g++ -std=c++17 -O2 -Icore tester/karna_test.cpp -o karna_test && ./karna_test     # ljudkärnans tester
sh web/bygg.sh && python3 tester/webb_test.py                                     # webben -> dist/web, och dess tester
cmake -B build -G Xcode && cmake --build build --config Release                   # Mac-appen
```

Ny version: ändra `VERSION` (appen, webben och gränssnittet läser den) och lägg till ett stycke överst här.
