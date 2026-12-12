#!/usr/bin/env python3
"""Generator ocekivanih vrijednosti za paritetne testove RP6 (lib/quality/summary).

Pokrece IZVORNE provjeri_sazetak.provjeri i provjeri_engleski.provjeri nad markdown
fiksturama pretvorenim u .docx kroz python-docx i zamrzava izlaz kao JSON.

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

import provjeri_engleski as EN  # noqa: E402
import provjeri_sazetak as SZ  # noqa: E402

FIKSTURE = ["sazetak-sest-naspram-osam", "sazetak-uredan", "sazetak-strukturiran", "bez-sazetka", "engleski-ostaci"]
PROFILI = {"bez": {}, "trazi": {"struktura": {"obavezni_dijelovi": ["Summary"]}}}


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


def normaliziraj(r):
    """Izvornik vraca poruku o strukturiranom sazetku kao string; port ju vraca kao {vrsta, poruka}."""
    if "nalazi" in r:
        r["nalazi"] = [({"vrsta": "vrsta sažetka", "poruka": n} if isinstance(n, str) else n) for n in r["nalazi"]]
    return r


def main():
    os.makedirs(izlaz, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for ime in FIKSTURE:
            md = open(os.path.join(here, ime + ".md"), encoding="utf-8").read()
            put = os.path.join(tmp, ime + ".docx")
            md_u_docx(md, put)
            out = {"sazetak": normaliziraj(SZ.provjeri(put)),
                   "engleski": {k: EN.provjeri(put, p) for k, p in PROFILI.items()}}
            with open(os.path.join(izlaz, ime + ".expected.json"), "w", encoding="utf-8") as f:
                json.dump(out, f, ensure_ascii=False, indent=1)
                f.write("\n")


main()
