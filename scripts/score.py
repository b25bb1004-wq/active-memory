"""Score amem-bench output: recall per arm and category, plus paired comparisons with a cluster
bootstrap over conversations (questions inside one conversation share the memory graph, so they
are not independent). Category 5 (adversarial) is reported separately and left out of totals.

Usage: python scripts/score.py results/locomo.jsonl [--metric r10] [--boot 10000]
"""
import argparse
import json
import random
from collections import defaultdict

CATS = {1: "multi-hop", 2: "temporal", 3: "open-domain", 4: "single-hop", 5: "adversarial"}
COMPARE = [  # (arm, baseline, what it isolates)
    ("bm25_adj", "bm25", "trivial neighbour expansion"),
    ("spread_adj", "bm25", "spreading over conversation structure"),
    ("spread_adj", "bm25_adj", "spreading vs trivial expansion"),
    ("hebb_self", "bm25", "learned links, realistic feedback"),
    ("spread_adj_hebb_self", "spread_adj", "learned links on top of structure, realistic"),
    ("hebb_gold", "freq_gold", "pairwise links vs popularity (oracle feedback)"),
    ("freq_gold", "bm25", "popularity alone (oracle feedback)"),
    ("hebb_gold", "bm25", "learned links, oracle upper bound"),
    ("spread_adj_hebb_gold", "spread_adj", "learned links on top of structure, oracle"),
]


COMPARE_CC = [
    ("hebb_direct", "freq", "learned co-use links vs popularity"),
    ("hebb_direct", "recent", "learned co-use links vs recency"),
    ("hebb_direct", "same_dir", "learned co-use links vs same folder"),
    ("hebb_direct", "cocount", "Hebbian links vs raw co-change counts"),
    ("hebb_direct_decay", "cocount", "Hebbian + fading vs raw co-change counts"),
    ("cocount", "freq", "raw co-change counts vs popularity"),
    ("same_dir", "recent", "same folder vs recency"),
    ("hebb_spread", "hebb_direct", "spreading (3 hops) vs direct links"),
    ("hebb_direct_decay", "hebb_direct", "decay (tau 30 days) vs none"),
    ("hebb_spread_decay", "hebb_spread", "decay with spreading"),
    ("hebb_spread_decay", "recent", "full mechanism vs recency"),
]


def load(path, metric):
    """-> {arm: {(conv, q): (value averaged over orders, cat, seen_pair in file order)}}"""
    acc = defaultdict(lambda: defaultdict(list))
    meta = {}
    lines = [l for p in path.split(",") for l in open(p, encoding="utf-8")]
    for line in lines:
        r = json.loads(line)
        acc[r["arm"]][(r["conv"], r["q"])].append(r[metric])
        if r["order"] == 0:
            meta[(r["arm"], r["conv"], r["q"])] = (r["cat"], r["seen_pair"])
    out = {}
    for arm, qs in acc.items():
        out[arm] = {k: (sum(v) / len(v),) + meta[(arm,) + k] for k, v in qs.items()}
    return out


def mean(xs):
    return sum(xs) / len(xs) if xs else float("nan")


def cluster_boot(diffs_by_conv, n_boot, rng):
    convs = list(diffs_by_conv)
    stats = []
    for _ in range(n_boot):
        pool = [d for c in (rng.choice(convs) for _ in convs) for d in diffs_by_conv[c]]
        stats.append(mean(pool))
    stats.sort()
    return stats[int(0.025 * n_boot)], stats[int(0.975 * n_boot) - 1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path")
    ap.add_argument("--metric", default="r10", choices=["r5", "r10", "f5", "f10"])
    ap.add_argument("--boot", type=int, default=10000)
    ap.add_argument("--subset", default="all", choices=["all", "seen_pair", "multi_hop"])
    ap.add_argument("--compare", default="locomo", choices=["locomo", "cochange"])
    a = ap.parse_args()
    global COMPARE
    if a.compare == "cochange":
        COMPARE = COMPARE_CC
    data = load(a.path, a.metric)
    rng = random.Random(0)

    def keep(cat, seen):
        if cat == 5:
            return False
        if a.subset == "seen_pair":
            return seen
        if a.subset == "multi_hop":
            return cat == 1
        return True

    arms = sorted(data, key=lambda x: list(dict.fromkeys(c for p in COMPARE for c in p[:2])).index(x)
                  if x in {c for p in COMPARE for c in p[:2]} else 99)
    print(f"metric {a.metric} | subset {a.subset} | category 5 excluded from totals\n")
    head = f"{'arm':24s} {'total':>7s} " + " ".join(f"{CATS[c][:11]:>11s}" for c in CATS)
    print(head)
    for arm in arms:
        rows = data[arm]
        tot = mean([v for v, cat, seen in rows.values() if keep(cat, seen)])
        per = [mean([v for v, cat, _ in rows.values() if cat == c]) for c in CATS]
        print(f"{arm:24s} {tot:7.4f} " + " ".join(f"{x:11.4f}" for x in per))
    n = sum(1 for v, cat, seen in data[COMPARE[0][1]].values() if keep(cat, seen))
    print(f"\nquestions in total: {n}\n")
    print(f"{'comparison':48s} {'delta':>8s} {'95% CI (cluster)':>20s} {'convs +/-/=':>12s}  isolates")
    for arm, base, why in COMPARE:
        if arm not in data or base not in data:
            continue
        by_conv = defaultdict(list)
        for k, (v, cat, seen) in data[arm].items():
            if keep(cat, seen) and k in data[base]:
                by_conv[k[0]].append(v - data[base][k][0])
        d = mean([x for xs in by_conv.values() for x in xs])
        lo, hi = cluster_boot(by_conv, a.boot, rng)
        cm = [mean(xs) for xs in by_conv.values()]
        agree = f"{sum(x > 1e-12 for x in cm)}/{sum(x < -1e-12 for x in cm)}/{sum(abs(x) <= 1e-12 for x in cm)}"
        flag = "*" if (lo > 0 or hi < 0) else " "
        print(f"{arm + ' - ' + base:48s} {d:+8.4f} [{lo:+.4f}, {hi:+.4f}]{flag} {agree:>12s}  {why}")
    print("\n* = 95% CI excludes 0. A claim also needs most conversations to agree (+/-/= counts).")


if __name__ == "__main__":
    main()
