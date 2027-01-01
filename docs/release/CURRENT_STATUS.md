# Trenutačni status Katedre

Stanje na dan 31. 12. 2026., `master` `25c4438`. Prethodni zapis je
[RELEASE_STATUS_2026-09-08.md](RELEASE_STATUS_2026-09-08.md) i vrijedi samo kao povijesni dokaz.

Ova stranica drži ono što se sporo mijenja. Popise PR-ova i issuea ne prepisuj ovamo, nego ih pročitaj uživo:

```bash
gh issue list --state open
gh pr list
gh pr checks <broj>
```

## Gdje smo

- Obvezne provjere na `masteru` (`check`, `gitleaks`) su zelene. `browser-e2e` je na tom commitu preskočen, pa zeleni `master` ne dokazuje tok u pregledniku.
- Pravilo redoslijeda: pravi AI ključevi tek nakon zelenog staginga i zasebne odluke o izdanju ([STAGING.md](STAGING.md)).
- Zadnji rad (prosinac 2026.) ide na kvalitetu pisanja, provjeru citata i izvora, zajedničku knjižnicu izvora i uplate Passa.
- Aktivacija plaćenih i agentskih tokova nije odobrena.

## Što blokira izdanje

Svi issuei u tablici bili su otvoreni 31. 12. 2026. Lokalni test ili simulacija nisu razlog za zatvaranje.

| Issue | Što nedostaje | Gdje piše više |
| --- | --- | --- |
| [#23](https://github.com/danielrisavi77-create/katedra/issues/23) | Lekta migracije na kanonskoj bazi i provjera RPC/RLS | [BLOCKERS.md](../autonomous/BLOCKERS.md) |
| [#24](https://github.com/danielrisavi77-create/katedra/issues/24) | Dokaz brisanja računa i privremenih sadržaja | [BRISANJE_RACUNA.md](BRISANJE_RACUNA.md) |
| [#25](https://github.com/danielrisavi77-create/katedra/issues/25) | Prijavljena Stripe kupnja na stagingu od početka do kraja | [STAGING_MONEY_FLOW.md](STAGING_MONEY_FLOW.md) |
| [#26](https://github.com/danielrisavi77-create/katedra/issues/26) | Usklađen tekst o privatnosti i stvarno spremanje sadržaja | [CURRENT_ARCHITECTURE.md](../architecture/CURRENT_ARCHITECTURE.md) |
| [#27](https://github.com/danielrisavi77-create/katedra/issues/27) | Produkcijski dokaz odustanka od kupnje | issue |
| [#29](https://github.com/danielrisavi77-create/katedra/issues/29) | Vlasnikova potvrda pilota s FPZG profilom | [PILOT-FPZG-2026-12-27.md](PILOT-FPZG-2026-12-27.md) |
| [#30](https://github.com/danielrisavi77-create/katedra/issues/30) | Dokaz da paketi daju što obećavaju u plaćenom toku | [PILOT-FPZG-2026-12-27.md](PILOT-FPZG-2026-12-27.md) |
| [#31](https://github.com/danielrisavi77-create/katedra/issues/31) | Dokaz pravog providera i neovisnog verifikatora | [BLOCKERS.md](../autonomous/BLOCKERS.md) |
| [#32](https://github.com/danielrisavi77-create/katedra/issues/32) | Dokazi o zaštiti `mastera` i izdanju | issue |

`BLOCKERS.md` i `STAGING_MONEY_FLOW.md` zadnji su put mijenjani 16. 8. 2026. Prije oslanjanja na njih provjeri vrijede li još.

## Kad ažurirati

U PR-u koji zatvara blokadu, mijenja redoslijed izdanja ili uključuje odgođenu mogućnost. Promijeni datum i commit na vrhu.
