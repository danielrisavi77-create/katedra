"""Tri skupa i neovisni izračun (pandas, scipy, statsmodels) za usporedbu s lib/empirical/data/analyze.ts.

Pokreće se ručno, izvan CI-ja: python gen-reference.py (uz --samo-pretpostavke dopunjuje reference bez novih skupova). Skupovi psihologija i sestrinstvo su generirani (nisu stvarni
ispitanici); ekonomija je javni skup statsmodels.datasets.statecrime (američke savezne države, 2009.).
"""
import json
import pathlib
import sys

import numpy as np
import pandas as pd
import scipy.stats as st
import statsmodels.api as sm
import statsmodels.formula.api as smf
from statsmodels.stats.diagnostic import het_breuschpagan
from statsmodels.stats.outliers_influence import variance_inflation_factor
from statsmodels.stats.stattools import jarque_bera

HERE = pathlib.Path(__file__).parent
rng = np.random.default_rng(20261222)


def desc(x):
    x = pd.Series(x).dropna()
    half = st.t.ppf(0.975, len(x) - 1) * x.std() / np.sqrt(len(x))
    return dict(n=len(x), m=x.mean(), sd=x.std(), med=x.median(), min=x.min(), max=x.max(), ci=[x.mean() - half, x.mean() + half])


def psihologija():
    n = 118
    spol = rng.choice([1, 2], n, p=[0.35, 0.65])
    godina = rng.choice([1, 2, 3, 4, 5], n)
    base = rng.normal(3 + 0.35 * (spol == 2), 0.8, n)
    items = [np.clip(np.round(base + rng.normal(0, 0.8, n)), 1, 5) for _ in range(4)]
    items[2] = 6 - items[2]
    san = np.round(8.2 - 0.45 * base + rng.normal(0, 0.8, n), 1)
    df = pd.DataFrame(dict(id=np.arange(1, n + 1), spol=spol, godina=godina, s1=items[0], s2=items[1], s3=items[2], s4=items[3], san=san))
    for col, k in [("san", 5), ("s2", 3)]:
        df.loc[rng.choice(n, k, replace=False), col] = np.nan
    out = df.copy()
    for c in ["s1", "s2", "s3", "s4"]:
        out[c] = out[c].map(lambda v: "99" if pd.isna(v) else str(int(v)))
    out["san"] = out["san"].map(lambda v: "" if pd.isna(v) else f"{v:.1f}".replace(".", ","))
    out.to_csv(HERE / "psihologija.csv", sep=";", index=False)

    d = pd.read_csv(HERE / "psihologija.csv", sep=";", decimal=",", na_values=["99"])
    d["s3r"] = 6 - d["s3"]
    it = d[["s1", "s2", "s3r", "s4"]]
    full = it.dropna()
    alpha = 4 / 3 * (1 - full.var().sum() / full.sum(axis=1).var())
    d["stres"] = it.mean(axis=1, skipna=False)
    a, b = d[d.spol == 1].stres.dropna(), d[d.spol == 2].stres.dropna()
    w = st.ttest_ind(b, a, equal_var=False)  # abecedno: "muško" pa "žensko"; predznak ispod
    w2 = st.ttest_ind(a, b, equal_var=False)
    pooled = np.sqrt(((len(a) - 1) * a.var() + (len(b) - 1) * b.var()) / (len(a) + len(b) - 2))
    pair = d[["stres", "san"]].dropna()
    r = st.pearsonr(pair.stres, pair.san)
    rho = st.spearmanr(d[["s1", "san"]].dropna())
    x1, x2 = d[d.spol == 1].s1.dropna(), d[d.spol == 2].s1.dropna()
    u = st.mannwhitneyu(x1, x2, method="asymptotic")
    kw = st.kruskal(*[g.s1.dropna() for _, g in d.groupby("godina")])
    ct = pd.crosstab(d.spol, d.godina)
    chi = st.chi2_contingency(ct, correction=False)
    return dict(
        n=n, alpha=alpha, stres=desc(d.stres), san=desc(d.san), spol=[int((d.spol == k).sum()) for k in (1, 2)],
        welch=dict(t=w2.statistic, df=w2.df, p=w2.pvalue, diff=a.mean() - b.mean(), ci=list(w2.confidence_interval()), d=(a.mean() - b.mean()) / pooled, check=w.pvalue),
        pearson=dict(r=r.statistic, p=r.pvalue, n=len(pair), ci=list(r.confidence_interval())),
        spearman=dict(r=rho.statistic, p=rho.pvalue), mann=dict(u=u.statistic, p=u.pvalue),
        kruskal=dict(h=kw.statistic, p=kw.pvalue), chi=dict(chi2=chi.statistic, df=chi.dof, p=chi.pvalue, v=np.sqrt(chi.statistic / ct.values.sum() / 1)),
    )


def sestrinstvo():
    n = 63
    odjel = rng.choice(["Interni odjel", "Kirurgija", "Pedijatrija"], n)
    prije = np.round(rng.normal(58, 9, n) + 4 * (odjel == "Kirurgija"))
    poslije = np.round(prije + rng.normal(5, 7, n))
    pusac = rng.choice(["da", "ne"], n, p=[0.4, 0.6])
    df = pd.DataFrame({"Odjel": odjel, "Znanje prije": prije, "Znanje poslije": poslije, "Pušenje": pusac})
    df.loc[[4, 17], "Znanje poslije"] = np.nan
    df.to_csv(HERE / "sestrinstvo.csv", index=False)
    d = pd.read_csv(HERE / "sestrinstvo.csv")
    c = d.dropna()
    t = st.ttest_rel(c["Znanje poslije"], c["Znanje prije"])
    g = [x["Znanje prije"] for _, x in d.groupby("Odjel")]
    f = st.f_oneway(*g)
    table = sm.stats.anova_lm(smf.ols("y ~ C(g)", pd.DataFrame(dict(y=d["Znanje prije"], g=d["Odjel"]))).fit())
    ct = pd.crosstab(d["Odjel"], d["Pušenje"])
    chi = st.chi2_contingency(ct, correction=False)
    diff = c["Znanje poslije"] - c["Znanje prije"]
    return dict(
        n=n, prije=desc(d["Znanje prije"]), poslije=desc(d["Znanje poslije"]), counts=ct.values.tolist(),
        paired=dict(t=t.statistic, df=t.df, p=t.pvalue, diff=diff.mean(), ci=list(t.confidence_interval()), dz=diff.mean() / diff.std(), n=len(c)),
        anova=dict(f=f.statistic, p=f.pvalue, eta2=table.sum_sq.iloc[0] / table.sum_sq.sum(), df2=table.df.iloc[1]),
        chi=dict(chi2=chi.statistic, df=chi.dof, p=chi.pvalue, v=np.sqrt(chi.statistic / n)),
    )


def ekonomija():
    d = sm.datasets.statecrime.load_pandas().data.reset_index()
    d.to_csv(HERE / "ekonomija.csv", index=False)
    d = pd.read_csv(HERE / "ekonomija.csv")
    m = sm.OLS(d.murder, sm.add_constant(d[["poverty", "hs_grad", "single"]])).fit(cov_type="HC1", use_t=True)
    r = st.pearsonr(d.poverty, d.murder)
    return dict(
        n=len(d), murder=desc(d.murder), violent=desc(d.violent), pearson=dict(r=r.statistic, p=r.pvalue, ci=list(r.confidence_interval())),
        ols=dict(b=m.params.tolist(), se=m.bse.tolist(), t=m.tvalues.tolist(), p=m.pvalues.tolist(), ci=m.conf_int().values.tolist(), r2=m.rsquared, r2adj=m.rsquared_adj, f=float(m.fvalue), fp=float(m.f_pvalue)),
    )


def pretpostavke():
    """Matrica, standardizirani koeficijenti, stupnjevi slobode i provjera pretpostavki, samo iz spremljenih .csv datoteka."""
    d = pd.read_csv(HERE / "ekonomija.csv")
    xs = ["poverty", "hs_grad", "single"]
    X = sm.add_constant(d[xs])
    m = sm.OLS(d.murder, X).fit(cov_type="HC1", use_t=True)
    z = d[["murder"] + xs].apply(lambda c: (c - c.mean()) / c.std())
    beta = sm.OLS(z.murder, sm.add_constant(z[xs])).fit().params[xs]
    lm, lmp, _, _ = het_breuschpagan(m.resid, X)
    jb = jarque_bera(m.resid)
    cook = sm.OLS(d.murder, X).fit().get_influence().cooks_distance[0].max()
    names = ["murder"] + xs
    pairs = {f"{i + 1}_{j + 1}": list(st.pearsonr(d[names[i]], d[names[j]])) for i in range(4) for j in range(i)}
    s = pd.read_csv(HERE / "sestrinstvo.csv")
    lev = st.levene(*[g["Znanje prije"] for _, g in s.groupby("Odjel")], center="median")
    return dict(
        beta=beta.tolist(), df=[m.df_model, m.df_resid], vif=max(variance_inflation_factor(X.values, k) for k in (1, 2, 3)), bp=lmp, jb=jb[1], cook=cook,
        matrica=pairs, asim=st.skew(d.murder, bias=False), splj=st.kurtosis(d.murder, bias=False), levene=dict(f=lev.statistic, p=lev.pvalue),
    )


if "--samo-pretpostavke" in sys.argv:
    # Skupovi se ne generiraju ponovno: postojeće reference ostaju iste, dopunjuje se samo ovaj odjeljak.
    out = json.loads((HERE / "reference.json").read_text()) | dict(pretpostavke=pretpostavke())
else:
    out = dict(psihologija=psihologija(), sestrinstvo=sestrinstvo(), ekonomija=ekonomija(), pretpostavke=pretpostavke())
(HERE / "reference.json").write_text(json.dumps(out, indent=1, default=float) + "\n")
