//! Spreading activation: personalised PageRank from the cue over the local subgraph.

use crate::{Cue, RawEdge, Reason, Store, Suggestion};
use anyhow::Result;
use std::collections::{HashMap, HashSet};

type Mass = HashMap<i64, f64>;

fn normalise(m: &mut Mass) {
    let s: f64 = m.values().sum();
    if s > 0.0 {
        m.values_mut().for_each(|v| *v /= s);
    }
}

impl Store {
    /// Rank memories by activation spreading from the cue. `now` sets the decay clock.
    pub fn recall_at(&self, cue: &Cue, k: usize, now: i64) -> Result<Vec<Suggestion>> {
        let p = self.params.clone();
        let (seeds, query_seeds) = self.seeds(cue)?;
        if seeds.is_empty() || k == 0 {
            return Ok(vec![]);
        }
        let adj = self.load_adj(&seeds, p.steps, now)?;

        let mut best_pred: HashMap<i64, (i64, f64)> = HashMap::new();
        let mut credit = |to: i64, from: i64, c: f64| {
            let best = best_pred.entry(to).or_insert((from, 0.0));
            if c > best.1 {
                *best = (from, c);
            }
        };
        let a = if p.conserve_mass {
            // v1, kept as an ablation: personalised PageRank, a = alpha*a0 + (1-alpha) P^T a.
            // Flaw found by the benchmark: a node without edges keeps all its mass while a linked
            // node passes some on, so previously used (linked) memories sink in the ranking.
            let mut a = seeds.clone();
            for _ in 0..p.steps {
                let mut next: Mass = seeds.iter().map(|(&n, &m)| (n, p.alpha * m)).collect();
                for (&n, &m) in &a {
                    let spread = (1.0 - p.alpha) * m;
                    let edges = adj.get(&n).map(Vec::as_slice).unwrap_or(&[]);
                    let total: f64 = edges.iter().map(|e| e.weight).sum();
                    if total <= 0.0 {
                        *next.entry(n).or_default() += spread;
                        continue;
                    }
                    for e in edges {
                        let c = spread * e.weight / total;
                        *next.entry(e.other).or_default() += c;
                        credit(e.other, n, c);
                    }
                }
                a = next;
            }
            a
        } else {
            // Default, ACT-R style: activation = own match + what spreads in from neighbours
            // (truncated Katz: a = a0 + g P^T a0 + g^2 (P^T)^2 a0 + ..., g = 1 - alpha). Spreading
            // only ever adds, so having links never costs a memory its own score.
            let g = 1.0 - p.alpha;
            let mut a = seeds.clone();
            let mut wave = seeds.clone();
            for _ in 0..p.steps {
                let mut next: Mass = HashMap::new();
                for (&n, &m) in &wave {
                    let edges = adj.get(&n).map(Vec::as_slice).unwrap_or(&[]);
                    let total: f64 = edges.iter().map(|e| e.weight).sum();
                    for e in edges.iter().filter(|_| total > 0.0) {
                        let c = g * m * e.weight / total;
                        *next.entry(e.other).or_default() += c;
                        credit(e.other, n, c);
                    }
                }
                for (&n, &m) in &next {
                    *a.entry(n).or_default() += m;
                }
                wave = next;
            }
            a
        };

        let mut ranked: Vec<(i64, f64, f64)> = Vec::new(); // (id, activation, rank score)
        for (&id, &act) in &a {
            if cue.exclude_ids.contains(&id) || (cue.exclude_seeds && seeds.contains_key(&id)) {
                continue;
            }
            let score = if p.hub_penalty > 0.0 && !seeds.contains_key(&id) {
                act / (self.degree(id)?.max(1) as f64).powf(p.hub_penalty)
            } else {
                act
            };
            ranked.push((id, act, score));
        }
        ranked.sort_by(|x, y| y.2.total_cmp(&x.2).then(x.0.cmp(&y.0)));
        ranked.truncate(k);

        let mut out = Vec::with_capacity(ranked.len());
        for (id, act, _) in ranked {
            let reasons = self.reasons(
                id,
                &seeds,
                &query_seeds,
                &adj,
                best_pred.get(&id).map(|b| b.0),
            )?;
            out.push(Suggestion {
                id,
                title: self.title(id)?,
                snippet: self.snippet(id)?,
                activation: act,
                reasons,
            });
        }
        Ok(out)
    }

    /// Seed mass a0: open memories and search hits, each normalised, then mixed by beta_open.
    fn seeds(&self, cue: &Cue) -> Result<(Mass, HashSet<i64>)> {
        let mut open: Mass = HashMap::new();
        for &id in &cue.open_ids {
            if self.get(id)?.is_some() {
                *open.entry(id).or_default() += 1.0;
            }
        }
        let mut query: Mass = HashMap::new();
        if let Some(q) = cue.query.as_deref() {
            let hits = self.search(q, self.params.seed_hits)?;
            let max = hits.iter().map(|h| h.score).fold(0.0_f64, f64::max);
            for h in hits.iter().filter(|_| max > 0.0) {
                *query.entry(h.id).or_default() += (h.score / max).max(1e-6);
            }
        }
        let query_ids: HashSet<i64> = query.keys().copied().collect();
        normalise(&mut open);
        normalise(&mut query);
        let beta = if open.is_empty() {
            0.0
        } else if query.is_empty() {
            1.0
        } else {
            self.params.beta_open
        };
        let mut seeds: Mass = HashMap::new();
        for (id, m) in open {
            *seeds.entry(id).or_default() += beta * m;
        }
        for (id, m) in query {
            *seeds.entry(id).or_default() += (1.0 - beta) * m;
        }
        seeds.retain(|_, m| *m > 0.0);
        Ok((seeds, query_ids))
    }

    /// Edges of every node within `steps - 1` hops of the seeds: exactly what `steps` iterations touch.
    fn load_adj(&self, seeds: &Mass, steps: usize, now: i64) -> Result<HashMap<i64, Vec<RawEdge>>> {
        let mut adj = HashMap::new();
        let mut seen: HashSet<i64> = seeds.keys().copied().collect();
        let mut frontier: Vec<i64> = seeds.keys().copied().collect();
        for _ in 0..steps {
            let mut next = Vec::new();
            for n in frontier {
                if adj.contains_key(&n) {
                    continue;
                }
                let edges = self.edges_of(n, now)?;
                next.extend(edges.iter().map(|e| e.other).filter(|o| seen.insert(*o)));
                adj.insert(n, edges);
            }
            frontier = next;
        }
        Ok(adj)
    }

    fn degree(&self, id: i64) -> Result<i64> {
        Ok(self.conn.query_row(
            "SELECT (SELECT count(*) FROM edges WHERE a = ?1 AND kind != 'block')
                  + (SELECT count(*) FROM edges WHERE b = ?1 AND kind != 'block')",
            [id],
            |r| r.get(0),
        )?)
    }

    /// Direct edges from a seed explain a suggestion best; otherwise name the bridge it came through.
    fn reasons(
        &self,
        id: i64,
        seeds: &Mass,
        query_seeds: &HashSet<i64>,
        adj: &HashMap<i64, Vec<RawEdge>>,
        via: Option<i64>,
    ) -> Result<Vec<Reason>> {
        let mut direct: Vec<(f64, i64, &RawEdge)> = Vec::new();
        for &s in seeds.keys().filter(|&&s| s != id) {
            for e in adj.get(&s).into_iter().flatten().filter(|e| e.other == id) {
                direct.push((e.weight, s, e));
            }
        }
        direct.sort_by(|x, y| y.0.total_cmp(&x.0).then(x.1.cmp(&y.1)));
        let mut out = Vec::new();
        for (_, s, e) in direct.into_iter().take(2) {
            let (kind, count) = if e.kind == "link" {
                ("linked", None)
            } else {
                ("used_together", Some(e.count))
            };
            out.push(Reason {
                kind: kind.into(),
                with_id: Some(s),
                with_title: Some(self.title(s)?),
                count,
            });
        }
        if query_seeds.contains(&id) {
            out.push(Reason {
                kind: "matches_search".into(),
                with_id: None,
                with_title: None,
                count: None,
            });
        }
        if out.is_empty()
            && let Some(v) = via.filter(|&v| v != id)
        {
            out.push(Reason {
                kind: "via".into(),
                with_id: Some(v),
                with_title: Some(self.title(v)?),
                count: None,
            });
        }
        Ok(out)
    }
}
