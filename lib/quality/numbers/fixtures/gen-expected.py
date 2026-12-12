#!/usr/bin/env python3
"""Generator ocekivanih vrijednosti za paritetne testove RP6 (lib/quality/numbers).

Pokrece IZVORNE Python skripte iz katedra-pkg paketa nad fiksnim markdown tekstovima
(koji se prije toga pretvore u .docx kroz python-docx, kao u izvorniku) i zamrzava
izlaz kao JSON. Izvodi se rucno i rijetko; rezultat se commita.

    python3 gen-expected.py <katedra-pkg> <izlazni-direktorij>
"""
import json
import os
import re
import sys
import tempfile

pkg, izlaz = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(pkg, "rad-audit", "scripts"))
sys.path.insert(0, os.path.join(pkg, "katedra-lite", "scripts"))
from docx import Document  # noqa: E402

import brojke_iz_rasprave as BR  # noqa: E402
import check_hipoteze as HI  # noqa: E402
import check_statistika as ST  # noqa: E402
import check_tablice as TB  # noqa: E402
import consistency_check as CC  # noqa: E402
import hr_text as H  # noqa: E402
import numbers_inventory as NI  # noqa: E402
import propagacija as PR  # noqa: E402
import provjeri_brojke_u_tekstu as BT  # noqa: E402
import provjeri_izracune as IZ  # noqa: E402
from common import load_docx_text, sentences  # noqa: E402
from domains import detect_domain_detail  # noqa: E402

FIKSTURE = ["bolesni-rad", "zdravi-rad", "brojke-bolesno", "brojke-uredno", "statistika-bolesno", "statistika-uredno"]


def md_u_docx(md, put):
    """Markdown u .docx: naslovi kao Heading, retci s | kao tablice, ostalo odlomci."""
    d = Document()
    tablica = None
    for ln in md.replace("\r\n", "\n").split("\n"):
        t = ln.strip()
        if t.startswith("|"):
            if re.match(r"^\|[\s:|-]+\|$", t):
                continue
            celije = [c.strip() for c in re.sub(r"^\||\|$", "", t).split("|")]
            if tablica is None or len(tablica.columns) != len(celije):
                tablica = d.add_table(rows=0, cols=len(celije))
            red = tablica.add_row()
            for i, c in enumerate(celije):
                red.cells[i].text = c
            continue
        tablica = None
        if not t:
            continue
        m = re.match(r"^(#+)\s*(.*)$", t)
        if m:
            d.add_heading(m.group(2), level=min(len(m.group(1)), 9))
        else:
            d.add_paragraph(t)
    d.save(put)


def kroz_json(x):
    return json.loads(json.dumps(x, ensure_ascii=False, default=sorted))


def tablice(put):
    return TB.analiziraj(put)


def inventar(put):
    body, cells, _ = load_docx_text(put)
    text = body + "\n" + "\n".join(cells)
    domena, bodovi, _detalj, _razlog = detect_domain_detail(text)
    rec = sentences(text)
    return {
        "domena": domena,
        "bodovi": bodovi,
        "zbrojevi": NI.zbroj_kategorija(rec),
        "uzorci": NI.uzorak_nalazi(rec),
    }


def rasprava(put):
    body, cells, _ = load_docx_text(put, include_tables=True)
    rez = BR._odsjecak(body, "5. REZULTATI:6. RASPRAVA") + "\n" + "\n".join(cells)
    tvr = BR._odsjecak(body, "6. RASPRAVA:8. POPIS")
    return {
        "rezultati_prazno": not rez.strip(),
        "tvrdnje_prazno": not tvr.strip(),
        "p_decimale": BR.provjeri_p_decimale(body, cells),
    }


def main():
    os.makedirs(izlaz, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for ime in FIKSTURE:
            md = open(os.path.join(here, ime + ".md"), encoding="utf-8").read()
            put = os.path.join(tmp, ime + ".docx")
            md_u_docx(md, put)
            d = Document(put)
            tvrdnje = BT.skupi(d)
            out = {
                "brojke_u_tekstu": {
                    "tvrdnji": len(tvrdnje),
                    "tvrdnje": [list(t) for t in tvrdnje],
                    "proturjecja": BT.proturjecja(tvrdnje),
                },
                "izracuni": IZ.provjeri_tekst("\n".join(
                    H.ucitaj(os.path.join(here, ime + ".md"), samo_tijelo=True, ukljuci_tablice=True)[0])),
                "statistika": ST.analiziraj(put),
                "hipoteze": HI.analiziraj(put),
                "tablice": tablice(put),
                "inventar": inventar(put),
                "rasprava": rasprava(put),
            }
            with open(os.path.join(izlaz, ime + ".expected.json"), "w", encoding="utf-8") as f:
                json.dump(kroz_json(out), f, ensure_ascii=False, indent=1, sort_keys=False)
                f.write("\n")

        sc = json.load(open(os.path.join(here, "ledger-scenariji.json"), encoding="utf-8"))
        ledger = {}
        for ime in ("proturjecje", "uredno", "nedovoljno"):
            ledger[ime] = CC.evaluate_claims(sc[ime])
        ledger["model"] = {k: IZ.provjeri_model(v) for k, v in sc["model"].items()}

        # propagacija: slojevi iz markdowna (kao _rukopis) + dodatni slojevi
        mapa = os.path.join(tmp, "poglavlja")
        os.makedirs(mapa)
        for ime in ("bolesni-rad", "zdravi-rad"):
            pass
        import shutil
        shutil.copy(os.path.join(here, "bolesni-rad.md"), os.path.join(mapa, "bolesni-rad.md"))
        slojevi = PR._rukopis(__import__("pathlib").Path(mapa))
        slojevi = {k: list(v) for k, v in slojevi.items()}
        for k, v in sc["slojevi_dodatno"].items():
            slojevi.setdefault(k, []).extend(v)
        ledger["propagacija"] = {"slojevi": slojevi, "zajednicke": PR.usporedi(slojevi),
                                 "osamljene": PR.osamljene(slojevi)}
        with open(os.path.join(izlaz, "ledger.expected.json"), "w", encoding="utf-8") as f:
            json.dump(kroz_json(ledger), f, ensure_ascii=False, indent=1)
            f.write("\n")


main()
