#!/usr/bin/env python3
"""Generator ocekivanih vrijednosti za paritetne testove RP6 (lib/quality/argument).

Pokrece IZVORNI check_argument.py (orkestracija iz main(), bez ispisa) nad markdown
fiksturama pretvorenim u .docx kroz python-docx i zamrzava puni izlaz kao JSON.

    python3 gen-expected.py <katedra-pkg> <izlazni-direktorij>
"""
import json
import os
import re
import sys
import tempfile

pkg, izlaz = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(pkg, "katedra-lite", "scripts"))
from docx import Document  # noqa: E402

import argument_methodology as M  # noqa: E402
import check_argument as A  # noqa: E402

FIKSTURE = ["rad-empirijski", "rad-bez-teze", "uvod-razina-2", "bez-naslova"]
# metodologija: izvornik traje na zadanom (generic) i na tri policyja koji mijenjaju proporcije i doprinos
METODOLOGIJE = [None, "quantitative", "theoretical", "doctrinal_legal"]


def md_u_docx(md, put):
    d = Document()
    for ln in md.replace("\r\n", "\n").split("\n"):
        t = ln.strip()
        if not t:
            continue
        m = re.match(r"^(#+)\s*(.*)$", t)
        if m:
            d.add_heading(m.group(2), level=min(len(m.group(1)), 9))
        else:
            d.add_paragraph(t)
    d.save(put)


def izvedi(put, metodologija):
    """Isto sto i A.main() do ispisa; vraca dict kakav main() zapisuje u --json."""
    stil = "autor-godina"
    policy, izvor_m = M.resolve_methodology(metodologija, None)
    pog, izvori = A.poglavlja(put, stil)
    if not pog or all(not p["rijeci"] for p in pog):
        return {"greska": "nije pronađen prozni tekst"}
    uvod = next((p for p in pog if re.search(r"\buvod", A.norm(p["naslov"]))), None)
    zakljucak = next((p for p in pog if "zakljuc" in A.norm(p["naslov"])), None)
    sadrzajna = [p for p in pog if not A.je_literatura(p["naslov"]) and p is not uvod
                 and p["rijeci"] >= 1 and p["naslov"] != "(prije prvog poglavlja)"]
    if not sadrzajna:
        sadrzajna = [p for p in pog if p["rijeci"] >= 1]
    tijelo = [p for p in pog if not A.je_literatura(p["naslov"]) and p["rijeci"] >= 1
              and p["naslov"] != "(prije prvog poglavlja)"]
    if not tijelo:
        tijelo = sadrzajna
    oc = A.Ocjena()
    if len(pog) == 1 and pog[0]["naslov"] == "(prije prvog poglavlja)":
        oc.dodaj("struktura", A.UPOZ, "nema Heading 1",
                 ["Dokument nema nijedan naslov u stilu Heading 1.",
                  "Poglavlja se ne mogu razdvojiti pa proporcije i citatna gustoća "
                  "po poglavlju nisu mjerodavne."],
                 "nema strukture naslova")
    teze = A.dim_teza(oc, uvod)
    krug = A.dim_zakljucak(oc, uvod, zakljucak)
    A.dim_pitanje(oc, uvod)
    prop = A.dim_proporcije(oc, [p for p in sadrzajna if p is not zakljucak] or sadrzajna, policy)
    dopr = A.dim_doprinos(oc, izvori, policy)
    desk = A.dim_deskriptivnost(oc, sadrzajna)
    cit = A.dim_citati(oc, tijelo, stil)
    return {
        "metodologija": {"type": policy.type, "source": izvor_m},
        "rijeci": sum(p["rijeci"] for p in pog),
        "poglavlja": [{"naslov": p["naslov"], "rijeci": p["rijeci"], "citati": p["citati"]} for p in pog],
        "dimenzije": oc.dim,
        "kandidati_za_tezu": teze[:5],
        "zakljucak": krug,
        "proporcije": prop,
        "doprinos": dopr,
        "deskriptivnost": desk,
        "citati": cit,
        "broj_nalaza": len(oc.nalazi),
    }


def leksikon():
    return {k: list(getattr(A, k)) for k in
            ("STOP", "TVRDNJSKE", "NAJAVNI", "PITANJE", "UZROCNI", "ANALITICKI_SIGNALI", "VLASTITI", "ADAPTIRANI")}


def main():
    os.makedirs(izlaz, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for ime in FIKSTURE:
            md = open(os.path.join(here, ime + ".md"), encoding="utf-8").read()
            put = os.path.join(tmp, ime + ".docx")
            md_u_docx(md, put)
            out = {str(m or "zadano"): izvedi(put, m) for m in METODOLOGIJE}
            with open(os.path.join(izlaz, ime + ".expected.json"), "w", encoding="utf-8") as f:
                json.dump(out, f, ensure_ascii=False, indent=1, default=list)
                f.write("\n")
    with open(os.path.join(izlaz, "leksikon.expected.json"), "w", encoding="utf-8") as f:
        json.dump(leksikon(), f, ensure_ascii=False, indent=1)
        f.write("\n")


main()
