"""App Store Connect API för bygget (TestFlight, Mac). Nyckeln kommer från miljön: K = nyckel-id, I = issuer-id,
P = .p8-texten (eller filen $RUNNER_TEMP/asc.p8). Samma sätt som BRIS och SEQ.3, men en Mac-app behöver två
certifikat (ett för appen, ett för installationspaketet) och en Mac App Store-profil.

  python3 tools/asc.py app <paket-id>            skriver appens id i App Store Connect (slutkod 3 om appen inte finns där)
  python3 tools/asc.py setup <mapp> <paket-id>   paket-id (skapas om det saknas), två certifikat och en profil för körningen
  python3 tools/asc.py setup <mapp> <paket-id> ios   iPad: ett certifikat och en iOS App Store-profil (app.mobileprovision)
  python3 tools/asc.py cleanup <mapp>            tar bort körningens profil och återkallar certifikaten
"""
import base64
import json
import os
import subprocess
import sys
import time

import jwt
import requests


def nyckel():
    f = os.path.join(os.environ.get("RUNNER_TEMP", "/tmp"), "asc.p8")
    return open(f).read() if os.path.exists(f) else os.environ["P"]


def tok():
    t = int(time.time())
    return jwt.encode({"iss": os.environ["I"], "iat": t, "exp": t + 1100, "aud": "appstoreconnect-v1"},
                      nyckel(), algorithm="ES256", headers={"kid": os.environ["K"], "typ": "JWT"})


def api1(metod, vag, kropp=None):
    r = requests.request(metod, "https://api.appstoreconnect.apple.com" + vag,
                         headers={"Authorization": "Bearer " + tok(), "Content-Type": "application/json"},
                         data=json.dumps(kropp) if kropp else None, timeout=120)
    return r.status_code, (r.json() if r.content else {})



def api(metod, vag, kropp=None):
    # Apples API svarar inte alltid i tid. Läsningar och borttagningar görs om; skapanden (POST) görs inte om här,
    # eftersom ett skapande kan ha gått fram fast svaret uteblev - då görs hela steget om efter en städning.
    for forsok in range(4):
        try:
            return api1(metod, vag, kropp)
        except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as e:
            if metod == "POST" or forsok == 3: raise
            print("Apple svarade inte (%s), nytt försök" % type(e).__name__, flush=True); time.sleep(10 * (forsok + 1))

def paket_id(ident, skapa=False):
    s, j = api("GET", "/v1/bundleIds?filter[identifier]=" + ident + "&limit=200")
    if s >= 300:
        sys.exit("paket-id %s: %s %s" % (ident, s, j.get("errors")))
    for d in j.get("data", []):
        if d["attributes"]["identifier"] == ident:
            return d["id"]
    if not skapa:
        sys.exit("paket-id %s finns inte i utvecklarkontot" % ident)
    s, j = api("POST", "/v1/bundleIds", {"data": {"type": "bundleIds", "attributes": {
        "identifier": ident, "name": "BLONDA MASTER", "platform": "MAC_OS"}}})
    if s >= 300:
        sys.exit("kunde inte skapa paket-id %s: %s %s" % (ident, s, j.get("errors")))
    print("paket-id", ident, "skapat")
    return j["data"]["id"]


def certifikat(ut, namn, typ):
    """Nytt certifikat (nyckeln görs här) som bara gäller den här körningen."""
    subprocess.run(f"openssl req -new -newkey rsa:2048 -nodes -keyout {ut}/{namn}.key -out {ut}/{namn}.csr -subj '/CN=MASTER CI/C=SE' 2>/dev/null",
                   shell=True, check=True)
    s, j = api("POST", "/v1/certificates", {"data": {"type": "certificates", "attributes": {
        "certificateType": typ, "csrContent": open(f"{ut}/{namn}.csr").read()}}})
    if s >= 300:
        if s == 409:   # alla platser upptagna: visa vilka certifikat som finns, så att det syns om gamla ligger kvar
            try:
                _, l = api("GET", "/v1/certificates?limit=200")
                for c in l.get("data", []):
                    at = c["attributes"]
                    print("  finns: %s  %s  %s  går ut %s  serie %s" % (c["id"], at.get("certificateType"), at.get("displayName") or at.get("name"), at.get("expirationDate"), at.get("serialNumber")), flush=True)
            except Exception as e:
                print("  kunde inte lista certifikaten:", e, flush=True)
        sys.exit("certifikat %s: %s %s" % (typ, s, j.get("errors")))
    open(f"{ut}/{namn}.der", "wb").write(base64.b64decode(j["data"]["attributes"]["certificateContent"]))
    return j["data"]["id"]


cmd = sys.argv[1]
if cmd == "app":
    s, j = api("GET", "/v1/apps?filter[bundleId]=" + sys.argv[2] + "&fields[apps]=bundleId,name")
    if s >= 300:
        sys.exit("appar: %s %s" % (s, j.get("errors")))
    for d in j.get("data", []):
        if d["attributes"]["bundleId"] == sys.argv[2]:
            print(d["id"])
            sys.exit(0)
    sys.exit(3)

elif cmd == "setup":
    ut, app = sys.argv[2], sys.argv[3]
    ios = len(sys.argv) > 4 and sys.argv[4] == "ios"
    os.makedirs(ut, exist_ok=True)
    ids = {"cert": [], "profiler": []}

    def spara():
        json.dump(ids, open(os.path.join(ut, "ids.json"), "w"))

    bid = paket_id(app, skapa=True)
    for namn, typ in ((("app", "DISTRIBUTION"),) if ios else (("app", "DISTRIBUTION"), ("pkg", "MAC_INSTALLER_DISTRIBUTION"))):
        ids["cert"].append(certifikat(ut, namn, typ))
        spara()
    pnamn = "MASTER CI %s%d" % ("iOS " if ios else "", int(time.time()))
    s, j = api("POST", "/v1/profiles", {"data": {"type": "profiles", "attributes": {"name": pnamn, "profileType": "IOS_APP_STORE" if ios else "MAC_APP_STORE"},
               "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bid}},
                                 "certificates": {"data": [{"type": "certificates", "id": ids["cert"][0]}]}}}})
    if s >= 300:
        sys.exit("profil: %s %s" % (s, j.get("errors")))
    open(f"{ut}/app.mobileprovision" if ios else f"{ut}/app.provisionprofile", "wb").write(base64.b64decode(j["data"]["attributes"]["profileContent"]))
    ids["profiler"].append({"id": j["data"]["id"], "namn": pnamn, "uuid": j["data"]["attributes"]["uuid"]})
    spara()
    print("certifikat", ", ".join(ids["cert"]), "profil", pnamn)

elif cmd == "cleanup":
    try:
        ids = json.load(open(os.path.join(sys.argv[2], "ids.json")))
    except Exception:
        sys.exit(0)
    for p in ids.get("profiler", []):
        print("tar bort profil", p["namn"], api("DELETE", "/v1/profiles/" + p["id"])[0])
    for c in ids.get("cert", []):
        print("återkallar certifikat", api("DELETE", "/v1/certificates/" + c)[0])

elif cmd == "revoke":
    # Återkallar namngivna certifikat som blivit kvar efter ett avbrutet bygge. Varje argument är id=början på
    # utgångstiden (t.ex. MBWX33Y462=2027-12-10T22:24:04); stämmer inte tiden rörs certifikatet inte.
    _, l = api("GET", "/v1/certificates?limit=200")
    finns = {c["id"]: c["attributes"] for c in l.get("data", [])}
    for arg in sys.argv[2:]:
        cid, _, tid = arg.partition("=")
        at = finns.get(cid)
        if not at: print("finns inte (redan borta):", cid); continue
        if not tid or not str(at.get("expirationDate", "")).startswith(tid):
            print("RÖR INTE %s: utgångstiden %s stämmer inte med %s" % (cid, at.get("expirationDate"), tid)); continue
        print("återkallar %s  %s  går ut %s:" % (cid, at.get("certificateType"), at.get("expirationDate")), api("DELETE", "/v1/certificates/" + cid)[0])
    _, l = api("GET", "/v1/certificates?limit=200")
    for c in l.get("data", []):
        at = c["attributes"]; print("  kvar: %s  %s  %s  går ut %s" % (c["id"], at.get("certificateType"), at.get("displayName") or at.get("name"), at.get("expirationDate")))
