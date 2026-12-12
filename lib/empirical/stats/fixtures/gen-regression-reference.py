#!/usr/bin/env python3
"""Generira `regression-reference.json`: izlaz statsmodels za paritetni test regression.ts (jednom, izvan CI-ja).

Pokretanje:
    pip install --break-system-packages numpy scipy statsmodels
    python3 gen-regression-reference.py > regression-reference.json
Ulazi su ukljuceni u fixturu (nema ovisnosti o sjemenu u TS testu). Nedostajuce vrijednosti su null.
"""
import json, sys
import numpy as np
import scipy, statsmodels
import statsmodels.api as sm
from statsmodels.stats.outliers_influence import variance_inflation_factor
from statsmodels.stats.stattools import durbin_watson, jarque_bera
from statsmodels.stats.diagnostic import het_breuschpagan

rs = np.random.RandomState(20261213)
f = lambda a: [float(x) for x in np.asarray(a).ravel()]
out = {"generator": {"python": sys.version.split()[0], "numpy": np.__version__, "scipy": scipy.__version__, "statsmodels": statsmodels.__version__}}


def ols_case(name, y, X, names, weights=None, drop=None):
    """X bez konstante; konstanta se dodaje. `drop` = indeksi izbacenih redaka (listwise)."""
    keep = np.array([i not in (drop or []) for i in range(len(y))])
    yk, Xk = y[keep], X[keep]
    wk = None if weights is None else weights[keep]
    Xc = sm.add_constant(Xk, prepend=True)
    mk = (lambda: sm.WLS(yk, Xc, weights=wk)) if wk is not None else (lambda: sm.OLS(yk, Xc))
    res = {"name": name, "y": [None if (drop and i in drop) else float(v) for i, v in enumerate(y)],
           "x": {n: [None if (drop and i in drop) else float(v) for i, v in enumerate(X[:, j])] for j, n in enumerate(names)},
           "weights": None if weights is None else f(weights), "fits": {}}
    for cov in ["nonrobust", "HC0", "HC1", "HC2", "HC3"]:
        r = mk().fit(cov_type=cov)
        ci = r.conf_int(0.05)
        res["fits"][cov] = {"params": f(r.params), "bse": f(r.bse), "t": f(r.tvalues), "p": f(r.pvalues), "ci": [f(c) for c in ci],
                            "fvalue": float(r.fvalue), "f_pvalue": float(r.f_pvalue)}
    r = mk().fit()
    h = None if wk is not None else r.get_influence()
    res["common"] = {"nobs": int(r.nobs), "df_resid": int(r.df_resid), "df_model": int(r.df_model), "rsq": float(r.rsquared), "rsq_adj": float(r.rsquared_adj),
                     "llf": float(r.llf), "aic": float(r.aic), "bic": float(r.bic), "ssr": float(r.ssr),
                     "dw": float(durbin_watson(r.wresid)), "max_leverage": None if h is None else float(np.max(h.hat_matrix_diag)), "max_cooks": None if h is None else float(np.max(h.cooks_distance[0])),
                     "vif": f([variance_inflation_factor(Xc, j) for j in range(1, Xc.shape[1])])}
    jb = jarque_bera(r.wresid)
    res["common"]["jb"] = float(jb[0]); res["common"]["jb_p"] = float(jb[1]); res["common"]["skew"] = float(jb[2]); res["common"]["kurt"] = float(jb[3])
    if wk is None:
        bp = het_breuschpagan(r.wresid, Xc)
        res["common"]["bp_lm"] = float(bp[0]); res["common"]["bp_p"] = float(bp[1])
    return res


cases = []
n = 40
z = rs.normal(size=n)
X = np.column_stack([np.round(10 + 2 * z + rs.normal(size=n), 3), np.round(0.6 * z + rs.normal(size=n), 3), np.round(rs.uniform(0, 5, n), 3)])
y = np.round(3 + 1.5 * X[:, 0] - 2.0 * X[:, 1] + 0.5 * X[:, 2] + rs.normal(size=n) * (1 + 0.3 * X[:, 2]), 3)
cases.append(ols_case("ols_osnovni", y, X, ["x1", "x2", "x3"]))
cases.append(ols_case("ols_nedostajuce", y, X, ["x1", "x2", "x3"], drop=[3, 17, 29]))
w = np.round(rs.uniform(0.4, 2.5, n), 3)
cases.append(ols_case("wls_tezine", y, X, ["x1", "x2", "x3"], weights=w))
out["ols"] = cases

# logisticka
m = 150
Xl = np.column_stack([np.round(rs.normal(size=m), 3), np.round(rs.normal(size=m) + 0.5, 3)])
eta = -0.4 + 1.1 * Xl[:, 0] - 0.8 * Xl[:, 1]
yl = (rs.uniform(size=m) < 1 / (1 + np.exp(-eta))).astype(float)
Xlc = sm.add_constant(Xl)
lg = {"y": f(yl), "x": {"a": f(Xl[:, 0]), "b": f(Xl[:, 1])}, "fits": {}}
for cov in ["nonrobust", "HC0", "HC1"]:
    r = sm.GLM(yl, Xlc, family=sm.families.Binomial()).fit(cov_type=cov)
    lg["fits"][cov] = {"params": f(r.params), "bse": f(r.bse), "z": f(r.tvalues), "p": f(r.pvalues), "ci": [f(c) for c in r.conf_int(0.05)]}
rl = sm.Logit(yl, Xlc).fit(disp=0, tol=1e-12)
lg["common"] = {"llf": float(rl.llf), "llnull": float(rl.llnull), "prsquared": float(rl.prsquared), "llr": float(rl.llr), "llr_p": float(rl.llr_pvalue),
                "aic": float(rl.aic), "bic": float(rl.bic), "nobs": int(rl.nobs), "df_model": int(rl.df_model)}
out["logit"] = lg
fw = rs.randint(1, 5, m).astype(float)
rw = sm.GLM(yl, Xlc, family=sm.families.Binomial(), freq_weights=fw).fit()
out["logit_weighted"] = {"y": f(yl), "x": lg["x"], "weights": f(fw), "params": f(rw.params), "bse": f(rw.bse), "llf": float(rw.llf), "nobs_w": float(fw.sum())}

# panel s fiksnim efektima (LSDV)
G, T = 7, 6
ent = np.repeat(np.arange(G), T)
alpha = rs.normal(scale=3, size=G)
Xp = np.column_stack([np.round(rs.normal(size=G * T) + 0.5 * alpha[ent], 3), np.round(rs.uniform(0, 4, G * T), 3)])
yp = np.round(alpha[ent] + 1.2 * Xp[:, 0] - 0.7 * Xp[:, 1] + rs.normal(size=G * T), 3)
D = (ent[:, None] == np.arange(G)[None, :]).astype(float)
Xd = np.column_stack([Xp, D])  # bez zajednicke konstante: entitetski dummyji
r0 = sm.OLS(yp, Xd).fit()
rc = sm.OLS(yp, Xd).fit(cov_type="cluster", cov_kwds={"groups": ent})
# unutarnji R2 (na demeaned podacima)
yd = yp - np.array([yp[ent == g].mean() for g in range(G)])[ent]
Xdm = Xp - np.vstack([Xp[ent == g].mean(axis=0) for g in range(G)])[ent]
rwn = sm.OLS(yd, Xdm).fit()
out["panel"] = {"entity": [int(e) for e in ent], "y": f(yp), "x": {"x1": f(Xp[:, 0]), "x2": f(Xp[:, 1])},
                "params": f(r0.params[:2]), "bse": f(r0.bse[:2]), "df_resid": int(r0.df_resid), "p": f(r0.pvalues[:2]),
                "cluster_bse": f(rc.bse[:2]), "cluster_p": f(rc.pvalues[:2]),
                "r2_within": float(1 - np.sum(r0.resid ** 2) / np.sum(yd ** 2)), "ssr": float(np.sum(r0.resid ** 2))}
print(json.dumps(out, indent=1))
