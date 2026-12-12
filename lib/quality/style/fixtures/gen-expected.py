#!/usr/bin/env python3
"""Generator ocekivanih vrijednosti za paritetne testove RP5 (lib/quality/style).

Pokrece IZVORNE Python skripte iz katedra-pkg paketa nad fiksnim tekstovima i
zamrzava izlaz kao JSON. Izvodi se rucno i rijetko; rezultat se commita.

    python3 gen-expected.py <katedra-pkg> <izlazni-direktorij>
"""
import json
import os
import re
import statistics
import sys
from collections import Counter

pkg, izlaz = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(pkg, "katedra-lite", "scripts"))
import hr_text as H  # noqa: E402
import check_ai_style as A  # noqa: E402
import provjeri_zamke_proze as Z  # noqa: E402
import provjeri_jezik as JZ  # noqa: E402

sys.path.insert(0, os.path.join(pkg, "rad-audit", "scripts"))
import importlib.util  # noqa: E402


def ucitaj_modul(ime, put):
    spec = importlib.util.spec_from_file_location(ime, put)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


COMMON = ucitaj_modul("rad_audit_common", os.path.join(pkg, "rad-audit", "scripts", "common.py"))

FIKSTURE = ["poglavlje-02", "upute-hks-fzs", "sinteticki-zamke"]


def klasificiraj(nal):
    """Poruke izvorne skripte u stabilne identitete provjere (isti kao u TS portu)."""
    out = []
    for razina, poruka, savjet in nal:
        m = re.match(r"([^ ]+)", poruka)
        kljuc = None
        if poruka.startswith("kohezija") and "gornji" in poruka:
            i = "kohezija-visoka"
        elif poruka.startswith("kohezija"):
            i = "kohezija-niska"
        elif poruka.startswith("ograde"):
            i = "ograde-gustoca"
        elif poruka.startswith("samo "):
            i = "veznici-malo-razlicitih"
        elif poruka.startswith("vezno sredstvo"):
            i, kljuc = "veznik-dominira", re.search(r"„(.*)\"", poruka).group(1)
        elif poruka.startswith("medijan"):
            i = "medijan-prekratak" if savjet.startswith("Staccato") else "medijan-predug"
        elif poruka.startswith("sd duljine"):
            i = "sd-malen"
        elif poruka.startswith("najdulja"):
            i = "najdulja-recenica"
        elif poruka.startswith("rečenica ≥35"):
            i = "udio-dugih"
        elif poruka.startswith("rečenica ≤10"):
            i = "udio-kratkih"
        elif poruka.startswith("početak rečenice"):
            i, kljuc = "pocetak-ponovljen", re.search(r"„(.*)…\"", poruka).group(1)
        elif poruka.startswith("glagol uvođenja"):
            i, kljuc = "glagol-atribucije", re.search(r"„(.*)\"", poruka).group(1)
        elif poruka.startswith("fraza"):
            i, kljuc = "fraza-tik", re.search(r"„(.*)\"", poruka).group(1)
        else:
            raise ValueError(poruka)
        out.append({"id": i, "key": kljuc, "severity": "greska" if razina == "x" else "upozorenje",
                    "poruka": poruka})
    return out


def ai_style(put):
    odl, _ = H.ucitaj(put)
    a = A.analiza(odl)
    nal = klasificiraj(A.nalazi(a))
    pog = []
    for naslov, odlomci in A.po_poglavljima(put):
        m = A.analiza(odlomci, naslov)
        pog.append({"mjere": m, "nalazi": klasificiraj(A.nalazi(m))})
    return {"mjere": a, "nalazi": nal, "poglavlja": pog}


def zamke(put):
    poglavlja, celije = Z.poglavlja_iz(put)
    a = Z.analiza(poglavlja, celije, "autor-godina")
    return a


def jezik(put):
    odl, _ = H.ucitaj(put, samo_tijelo=True, bez_nabrajanja=False)
    tekst = "\n".join(str(o) for o in odl)
    return JZ.provjeri(tekst)


def ponavljanje(put, top=15):
    body = open(put, encoding="utf8").read()
    m = list(COMMON.LIT_HEADING_RE.finditer(body))
    if m:
        body = body[:m[-1].start()]
    sents = COMMON.sentences(body)
    lens = [len(s.split()) for s in sents]
    short = sum(1 for x in lens if x <= 8)
    starts = Counter(" ".join(s.split()[:2]).lower() for s in sents)
    words = re.findall(r"\w+", body.lower())
    grams = Counter(tuple(words[i:i + 4]) for i in range(len(words) - 4))
    fraze = []
    for k, v in grams.most_common(60):
        if v >= 4 and not all(w.isdigit() for w in k):
            fraze.append([" ".join(k), v])
            if len(fraze) >= top:
                break
    glagoli = {}
    upoz = 0
    for verb in ["navodi", "navode", "opisuje", "prikazuje"]:
        c = len(re.findall(r"\b" + verb + r"\b", body))
        glagoli[verb] = c
        if c >= 8:
            upoz += 1
    return {
        "recenica": len(sents), "prosjek": round(statistics.mean(lens), 1),
        "medijan": statistics.median(lens), "min": min(lens), "max": max(lens),
        "kratke": short, "kratke_udio": short / len(lens),
        "pocetci": [[k, v] for k, v in starts.most_common(top)],
        "fraze": fraze, "glagoli": glagoli, "upozorenja": upoz,
    }


def stil(put):
    sys.path.insert(0, os.path.join(pkg, "fpzg-diplomski", "scripts"))
    S = ucitaj_modul("provjeri_stil", os.path.join(pkg, "fpzg-diplomski", "scripts", "provjeri_stil.py"))
    redci = S.ucitaj([put])
    spoj = "\n".join(redci)
    recenica = len(re.findall(r"[.!?](?=\s|$)", spoj))
    razrada, nabraja = [], 0
    for red in redci:
        for m in re.finditer(r"(?<!\d):(?!\s*\d)", red):
            prije = red[:m.start()]
            if S.NABRAJANJE.search(prije):
                nabraja += 1
            else:
                razrada.append([prije[-60:], red[m.end():m.end() + 60].strip()])
    uk = len(razrada) + nabraja
    otvaraci = Counter()
    for r in re.split(r"(?<=[.!?])\s+", spoj):
        w = r.strip().split()
        if len(w) >= 2:
            otvaraci[" ".join(w[:2]).lower()] += 1
    return {
        "recenica": recenica, "dvotocke": uk, "nabraja": nabraja, "razrada": razrada,
        "gustoca_na_100": uk / max(recenica, 1) * 100, "duge_crtice": spoj.count("—"),
        "otvaraci": [[k, v] for k, v in otvaraci.most_common(8) if v >= 4],
    }


for ime in FIKSTURE:
    put = os.path.join(here, ime + ".txt")
    out = {"ai_style": ai_style(put), "zamke": zamke(put), "jezik": jezik(put),
           "ponavljanje": ponavljanje(put), "stil": stil(put)}
    with open(os.path.join(izlaz, ime + ".expected.json"), "w", encoding="utf8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("ok", ime)
