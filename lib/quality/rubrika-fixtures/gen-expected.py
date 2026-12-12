#!/usr/bin/env python3
"""Generator ocekivanih vrijednosti za paritetne testove RP6 (lib/quality/rubric.ts, pojas iz artefakata).

Za svaki scenarij iz scenariji.json zapise artefakte u privremeni `.katedra/` i pokrene IZVORNI
`rubrika.ocijeni` nad registrom paketa (`references/rubrika.json`). Rezultat se zamrzava kao JSON.

    python3 gen-expected.py <katedra-pkg> <izlazni-direktorij>
"""
import json
import os
import sys
import tempfile

pkg, izlaz = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(pkg, "katedra-lite", "scripts"))
import rubrika as R  # noqa: E402


def main():
    reg = R.ucitaj_registar()
    sc = json.load(open(os.path.join(here, "scenariji.json"), encoding="utf-8"))
    out = {"registar": {k: {"naziv": v.get("naziv", k), "tezina": v.get("tezina", 1), "kljucni": bool(v.get("kljucni")),
                            "uvjetno_kljucni": bool(v.get("uvjetno_kljucni")), "citac": v["izvor"]["citac"],
                            "kako_rucno": v.get("kako_rucno", "")} for k, v in reg["kriteriji"].items()},
           "scenariji": {}}
    for ime, datoteke in sc.items():
        with tempfile.TemporaryDirectory() as kat:
            for f, sadrzaj in datoteke.items():
                with open(os.path.join(kat, f), "w", encoding="utf-8") as fh:
                    json.dump(sadrzaj, fh, ensure_ascii=False)
            out["scenariji"][ime] = R.ocijeni(reg, kat)
    os.makedirs(izlaz, exist_ok=True)
    with open(os.path.join(izlaz, "rubrika.expected.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")


main()
