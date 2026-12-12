#!/usr/bin/env python3
"""Generira `reference.json`: izlaz Pythonovih paketa za paritetni test statisticke jezgre (jednom, izvan CI-ja).

PSPP nije bio dostupan u okruzenju (apt: paket ne postoji), pa su referenca scipy, statsmodels, scikit-learn i paket
`krippendorff`. Verzije se zapisuju u `reference.json` (`generator`). Pokretanje:
    pip install scipy statsmodels scikit-learn krippendorff
    python3 gen-reference.py > reference.json
Ulazi su ukljuceni u fixturu (nema ovisnosti o sjemenu u TS testu).
"""
import json, sys
import numpy as np
import scipy, scipy.stats as st, statsmodels, sklearn, krippendorff
from scipy.special import betainc, gammainc, gammaincc
from statsmodels.stats.proportion import proportion_confint
from sklearn.metrics import cohen_kappa_score

rs = np.random.RandomState(20261212)
L = lambda a: [None if (isinstance(x, float) and np.isnan(x)) else (float(x) if isinstance(x, (float, np.floating)) else (int(x) if isinstance(x, (int, np.integer)) else x)) for x in a]
out = {"generator": {"python": sys.version.split()[0], "scipy": scipy.__version__, "numpy": np.__version__,
                     "statsmodels": statsmodels.__version__, "sklearn": sklearn.__version__, "krippendorff": "0.9.0 (pip)"}}

# --- raspodjele ---
dist = {"tCdf": [], "chi2Sf": [], "normalCdf": [], "betaI": [], "tQuantile": [], "normalQuantile": []}
for t, df in [(0.3, 1), (2.228, 10), (-1.7, 5.5), (4.0, 3), (10.0, 2), (1.0, 120), (-0.05, 40), (25.0, 7), (2.5, 1000.5)]:
    dist["tCdf"].append({"t": t, "df": df, "v": float(st.t.cdf(t, df)), "sf": float(st.t.sf(t, df)), "p2": float(2 * st.t.sf(abs(t), df))})
for x, df in [(0.5, 1), (3.841, 1), (7.0, 3), (30.0, 5), (100.0, 10), (1.2, 12), (250.0, 200), (0.02, 2)]:
    dist["chi2Sf"].append({"x": x, "df": df, "v": float(st.chi2.sf(x, df))})
for z in [-8, -3.1, -1.96, -0.2, 0, 0.7, 1.64, 2.576, 6]:
    dist["normalCdf"].append({"z": z, "v": float(st.norm.cdf(z)), "sf": float(st.norm.sf(z))})
for x, a, b in [(0.3, 2, 5), (0.5, 0.5, 0.5), (0.9, 12, 3), (0.01, 30, 30), (0.45, 100, 120), (0.999, 1, 1)]:
    dist["betaI"].append({"x": x, "a": a, "b": b, "v": float(betainc(a, b, x))})
for p, df in [(0.975, 1), (0.975, 10), (0.995, 3), (0.9, 30), (0.025, 7), (0.75, 2.5), (0.975, 1e4)]:
    dist["tQuantile"].append({"p": p, "df": df, "v": float(st.t.ppf(p, df))})
for p in [1e-8, 0.001, 0.025, 0.2, 0.5, 0.9, 0.975, 0.999999]:
    dist["normalQuantile"].append({"p": p, "v": float(st.norm.ppf(p))})
out["dist"] = dist

# --- deskriptiva ---
d1 = np.round(rs.gamma(2.0, 3.0, 37), 2)
d1l = L(d1); d1l[4] = None; d1l[20] = None
vals = np.array([x for x in d1l if x is not None])
out["describe"] = [{"input": d1l, "n": int(len(vals)), "mean": float(vals.mean()), "sd": float(vals.std(ddof=1)), "var": float(vals.var(ddof=1)),
    "se": float(st.sem(vals)), "min": float(vals.min()), "max": float(vals.max()), "median": float(np.median(vals)),
    "q1": float(np.percentile(vals, 25)), "q3": float(np.percentile(vals, 75)),
    "skew": float(st.skew(vals, bias=False)), "kurt": float(st.kurtosis(vals, bias=False)),
    "ci": [float(x) for x in st.t.interval(0.95, len(vals) - 1, loc=vals.mean(), scale=st.sem(vals))]}]

# --- udjeli ---
out["proportions"] = []
for k, n in [(0, 20), (3, 20), (17, 40), (40, 40), (120, 500), (1, 1000)]:
    ex = st.binomtest(k, n).proportion_ci(confidence_level=0.95, method="exact")
    wi = st.binomtest(k, n).proportion_ci(confidence_level=0.95, method="wilson")
    wa = proportion_confint(k, n, alpha=0.05, method="normal")
    out["proportions"].append({"k": k, "n": n, "exact": [ex.low, ex.high], "wilson": [wi.low, wi.high], "wald": [max(0.0, float(wa[0])), min(1.0, float(wa[1]))]})

# --- hi-kvadrat ---
tabs = [[[20, 15], [10, 25]], [[12, 7, 9], [8, 14, 6], [5, 9, 18]], [[3, 1], [2, 6]], [[30, 20, 10, 5], [25, 22, 14, 9]]]
out["chi2"] = []
for t in tabs:
    c = st.chi2_contingency(np.array(t), correction=False)
    n = float(np.sum(t)); V = float(np.sqrt(c.statistic / (n * (min(np.array(t).shape) - 1))))
    e = {"table": t, "chi2": float(c.statistic), "p": float(c.pvalue), "df": int(c.dof), "expected": c.expected_freq.tolist(), "v": V}
    if np.array(t).shape == (2, 2):
        cy = st.chi2_contingency(np.array(t), correction=True)
        e["yates"] = {"chi2": float(cy.statistic), "p": float(cy.pvalue)}
    out["chi2"].append(e)
out["chi2Gof"] = [{"observed": [18, 22, 31, 29], "chi2": float(st.chisquare([18, 22, 31, 29]).statistic), "p": float(st.chisquare([18, 22, 31, 29]).pvalue)},
                  {"observed": [30, 50, 20], "shares": [0.25, 0.5, 0.25], "chi2": float(st.chisquare([30, 50, 20], [25, 50, 25]).statistic), "p": float(st.chisquare([30, 50, 20], [25, 50, 25]).pvalue)}]

# --- t-testovi ---
ga = np.round(rs.normal(10, 2, 14), 2); gb = np.round(rs.normal(12, 5, 23), 2)
gal = L(ga); gal[3] = None
gaV = np.array([x for x in gal if x is not None])
out["ttest"] = []
for eq in (False, True):
    for alt in ("two-sided", "less", "greater"):
        r = st.ttest_ind(gaV, gb, equal_var=eq, alternative=alt)
        ci = r.confidence_interval(0.95)
        pooled = np.sqrt(((len(gaV) - 1) * gaV.var(ddof=1) + (len(gb) - 1) * gb.var(ddof=1)) / (len(gaV) + len(gb) - 2))
        out["ttest"].append({"x": gal, "y": L(gb), "variant": "student" if eq else "welch", "alt": alt, "t": float(r.statistic), "df": float(r.df), "p": float(r.pvalue),
                             "ci": ([float(ci.low), float(ci.high)] if alt == "two-sided" else None), "d": float((gaV.mean() - gb.mean()) / pooled)})
# CI za jednostrani test je u scipyju jednostran; TS uvijek dvostran: usporedba CI samo za two-sided.

# --- Mann-Whitney ---
small_a = [1.1, 2.4, 3.8, 5.0, 6.2, 7.7]; small_b = [0.4, 2.0, 4.5, 8.1, 9.3, 10.2, 11.0]
tied_a = [1, 2, 2, 3, 3, 3, 4, 5, 5, 6, 7, 7]; tied_b = [2, 3, 4, 4, 5, 6, 6, 6, 7, 8, 8, 9, 9, 9]
out["mw"] = []
for a, b, meth in [(small_a, small_b, "exact"), (small_a, small_b, "asymptotic"), (tied_a, tied_b, "asymptotic")]:
    for alt in ("two-sided", "less", "greater"):
        r = st.mannwhitneyu(a, b, method=meth, alternative=alt, use_continuity=True)
        out["mw"].append({"x": a, "y": b, "method": meth, "alt": alt, "u1": float(r.statistic), "p": float(r.pvalue)})
r = st.mannwhitneyu(tied_a, tied_b, method="asymptotic", use_continuity=False)
out["mw"].append({"x": tied_a, "y": tied_b, "method": "asymptotic", "alt": "two-sided", "continuity": False, "u1": float(r.statistic), "p": float(r.pvalue)})

# --- korelacija ---
cx = np.round(rs.normal(0, 1, 30), 3); cy = np.round(0.6 * cx + rs.normal(0, 1, 30), 3)
cxl = L(cx); cyl = L(cy); cxl[2] = None; cyl[9] = None
keep = [i for i in range(30) if cxl[i] is not None and cyl[i] is not None]
ax = np.array([cxl[i] for i in keep]); ay = np.array([cyl[i] for i in keep])
pr = st.pearsonr(ax, ay); ci = pr.confidence_interval(0.95)
sp = st.spearmanr(ax, ay)
tx = [1, 2, 2, 3, 4, 4, 4, 5, 6, 7, 8, 8]; ty = [2, 1, 3, 3, 5, 4, 6, 6, 7, 9, 8, 10]
sp2 = st.spearmanr(tx, ty)
out["corr"] = {"x": cxl, "y": cyl, "pearson": {"r": float(pr.statistic), "p": float(pr.pvalue), "ci": [float(ci.low), float(ci.high)], "n": len(keep)},
               "spearman": {"r": float(sp.statistic), "p": float(sp.pvalue)},
               "tied": {"x": tx, "y": ty, "spearman": {"r": float(sp2.statistic), "p": float(sp2.pvalue)}, "pearson": {"r": float(st.pearsonr(tx, ty).statistic), "p": float(st.pearsonr(tx, ty).pvalue)}}}

# --- Krippendorff alfa ---
NA = np.nan
# Krippendorff (2011), "Computing Krippendorff's Alpha-Reliability", primjer 4 kodera x 12 jedinica; objavljeno: nominalna 0,743, ordinalna 0,815, intervalna 0,849.
canon = [[1, 2, 3, 3, 2, 1, 4, 1, 2, NA, NA, NA],
         [1, 2, 3, 3, 2, 2, 4, 1, 2, 5, NA, 3],
         [NA, 3, 3, 3, 2, 3, 4, 2, 2, 5, 1, NA],
         [1, 2, 3, 3, 2, 4, 4, 1, 2, 5, 1, NA]]
readme3 = [[NA, NA, NA, NA, NA, 3, 4, 1, 2, 1, 1, 3, 3, NA, 3],
           [1, NA, 2, 1, 3, 3, 4, 3, NA, NA, NA, NA, NA, NA, NA],
           [NA, NA, 2, 1, 3, 4, 4, NA, 2, 1, 1, 3, 3, NA, 4]]
def kr(m, level): return float(krippendorff.alpha(reliability_data=np.array(m, dtype=float), level_of_measurement=level))
rnd = rs.randint(1, 6, size=(3, 40)).astype(float)
rnd[1] = np.where(rs.rand(40) < 0.7, rnd[0], rnd[1]); rnd[2] = np.where(rs.rand(40) < 0.6, rnd[0], rnd[2])
rnd[rs.rand(3, 40) < 0.1] = np.nan
two = rs.randint(0, 3, size=(2, 30)).astype(float); two[1] = np.where(rs.rand(30) < 0.75, two[0], two[1])
out["alpha"] = {"canonical": {"data": [L(r) for r in canon], **{lv: kr(canon, lv) for lv in ("nominal", "ordinal", "interval")}},
                "readme3": {"data": [L(r) for r in readme3], **{lv: kr(readme3, lv) for lv in ("nominal", "ordinal", "interval")}},
                "random3": {"data": [L(r) for r in rnd.tolist()], **{lv: kr(rnd, lv) for lv in ("nominal", "ordinal", "interval")}},
                "two": {"data": [L(r) for r in two.tolist()], **{lv: kr(two, lv) for lv in ("nominal", "ordinal", "interval")}}}

# --- Cohenova kapa ---
ka = rs.randint(1, 5, 60); kb = np.where(rs.rand(60) < 0.65, ka, rs.randint(1, 5, 60))
out["kappa"] = {"a": L(ka), "b": L(kb), "none": float(cohen_kappa_score(ka, kb)), "linear": float(cohen_kappa_score(ka, kb, weights="linear")),
                "quadratic": float(cohen_kappa_score(ka, kb, weights="quadratic")),
                "agree": float(np.mean(ka == kb))}
print(json.dumps(out, indent=1, ensure_ascii=False))
