//! Git co-change benchmark: does learning from use help where use really recurs?
//! Each file is a memory; each commit (time order, real timestamps) is a moment when its files
//! were used together. Task: open one file of the commit, predict the other files that already
//! existed. Prequential: predict first, then the commit's files are touched (learned from).
//! Usage: cochange --repo <path to a git clone> --name <label> --out results/raw/cochange_<name>.jsonl

use amem_core::{Cue, Store};
use anyhow::{Context, Result, bail};
use serde_json::json;
use std::collections::HashMap;
use std::io::{BufWriter, Write};

const K: usize = 10;
const MAX_FILES: usize = 30; // bigger commits (mass renames, vendoring) are neither scored nor learned from
const BLOCK: usize = 200; // commits per bootstrap cluster

struct Commit {
    t_ms: i64,
    files: Vec<String>,
}

fn commits(repo: &str) -> Result<Vec<Commit>> {
    let out = std::process::Command::new("git")
        .args([
            "-C",
            repo,
            "log",
            "--reverse",
            "--no-merges",
            "--name-only",
            "--format=@@%ct",
        ])
        .output()
        .context("running git log")?;
    if !out.status.success() {
        bail!("git log failed: {}", String::from_utf8_lossy(&out.stderr));
    }
    let mut v: Vec<Commit> = Vec::new();
    for line in String::from_utf8_lossy(&out.stdout).lines() {
        if let Some(ts) = line.strip_prefix("@@") {
            v.push(Commit {
                t_ms: ts.trim().parse::<i64>()? * 1000,
                files: vec![],
            });
        } else if !line.trim().is_empty()
            && let Some(c) = v.last_mut()
        {
            c.files.push(line.trim().to_string());
        }
    }
    Ok(v)
}

#[derive(Clone, Copy)]
struct Arm {
    name: &'static str,
    steps: usize,
    tau_days: f64, // 0 = no graph (popularity or recency arm)
    kind: u8, // 0 graph, 1 frequency, 2 recency, 3 same directory, 4 raw co-change count (Zimmermann-style)
}

const ARMS: &[Arm] = &[
    Arm {
        name: "freq",
        steps: 0,
        tau_days: 0.0,
        kind: 1,
    },
    Arm {
        name: "recent",
        steps: 0,
        tau_days: 0.0,
        kind: 2,
    },
    Arm {
        name: "same_dir",
        steps: 0,
        tau_days: 0.0,
        kind: 3,
    },
    Arm {
        name: "cocount",
        steps: 0,
        tau_days: 0.0,
        kind: 4,
    },
    Arm {
        name: "hebb_direct",
        steps: 1,
        tau_days: 1e9,
        kind: 0,
    },
    Arm {
        name: "hebb_spread",
        steps: 3,
        tau_days: 1e9,
        kind: 0,
    },
    Arm {
        name: "hebb_direct_decay",
        steps: 1,
        tau_days: 30.0,
        kind: 0,
    },
    Arm {
        name: "hebb_spread_decay",
        steps: 3,
        tau_days: 30.0,
        kind: 0,
    },
];

/// Number of leading directory components two paths share (the file name itself not counted).
fn shared_dirs(a: &str, b: &str) -> usize {
    let (da, db) = (
        a.rsplit_once('/').map_or("", |x| x.0),
        b.rsplit_once('/').map_or("", |x| x.0),
    );
    da.split('/')
        .zip(db.split('/'))
        .take_while(|(x, y)| x == y && !x.is_empty())
        .count()
}

fn run(name: &str, cs: &[Commit], arm: Arm) -> Result<Vec<serde_json::Value>> {
    let mut store = Store::open_in_memory()?;
    let mut p = store.params().clone();
    p.steps = arm.steps.max(1);
    p.tau_days = if arm.tau_days > 0.0 {
        arm.tau_days
    } else {
        1e9
    };
    p.window_uses = 2 * MAX_FILES;
    store.set_params(p);
    let mut id_of: HashMap<String, i64> = HashMap::new();
    let mut path_of: HashMap<i64, String> = HashMap::new();
    let mut uses: HashMap<i64, (i64, i64)> = HashMap::new(); // id -> (count, last ms)
    let mut pairs: HashMap<(i64, i64), i64> = HashMap::new(); // co-change counts, key (min, max)
    let mut rows = Vec::new();
    for (i, c) in cs.iter().enumerate() {
        if c.files.is_empty() || c.files.len() > MAX_FILES {
            continue;
        }
        let existing: Vec<i64> = c
            .files
            .iter()
            .filter_map(|f| id_of.get(f).copied())
            .collect();
        if existing.len() >= 2 {
            let cue = existing[i % existing.len()]; // deterministic, varies across commits
            let targets: Vec<i64> = existing.iter().copied().filter(|&x| x != cue).collect();
            let ranking: Vec<i64> = match arm.kind {
                0 => store
                    .recall_at(
                        &Cue {
                            open_ids: vec![cue],
                            exclude_seeds: true,
                            ..Default::default()
                        },
                        K,
                        c.t_ms,
                    )?
                    .into_iter()
                    .map(|s| s.id)
                    .collect(),
                k => {
                    let cue_path = &path_of[&cue];
                    let mut all: Vec<(i64, (usize, i64))> = uses
                        .iter()
                        .filter(|(id, _)| **id != cue)
                        .map(|(&id, &(n, last))| {
                            let key = match k {
                                1 => (0, n),
                                2 => (0, last),
                                3 => (shared_dirs(cue_path, &path_of[&id]), last),
                                _ => (0, *pairs.get(&(cue.min(id), cue.max(id))).unwrap_or(&0)),
                            };
                            (id, key)
                        })
                        .collect();
                    all.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
                    all.into_iter().take(K).map(|x| x.0).collect()
                }
            };
            let hit = |k: usize| {
                targets
                    .iter()
                    .filter(|t| ranking.iter().take(k).any(|r| r == *t))
                    .count()
            };
            rows.push(json!({
                "arm": arm.name, "order": 0, "conv": format!("{name}:{}", i / BLOCK), "q": i, "cat": 0,
                "n_ev": targets.len(), "r5": hit(5) as f64 / targets.len() as f64,
                "r10": hit(10) as f64 / targets.len() as f64, "f5": 0, "f10": 0, "seen_pair": false,
                "cue": path_of[&cue],
            }));
        }
        // learn from the commit (after scoring it)
        let mut ids_here = Vec::with_capacity(c.files.len());
        for (j, f) in c.files.iter().enumerate() {
            let id = match id_of.get(f) {
                Some(&id) => id,
                None => {
                    let id = store.add(f, &f.replace(['/', '.', '_', '-'], " "), None)?;
                    id_of.insert(f.clone(), id);
                    path_of.insert(id, f.clone());
                    id
                }
            };
            store.touch_at(id, &format!("c{i}"), c.t_ms + j as i64)?;
            let u = uses.entry(id).or_insert((0, 0));
            *u = (u.0 + 1, c.t_ms);
            ids_here.push(id);
        }
        for (x, &a) in ids_here.iter().enumerate() {
            for &b in &ids_here[x + 1..] {
                if a != b {
                    *pairs.entry((a.min(b), a.max(b))).or_insert(0) += 1;
                }
            }
        }
    }
    Ok(rows)
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let get = |flag: &str| {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let repo = get("--repo").context("--repo <path> required")?;
    let name = get("--name").unwrap_or_else(|| "repo".into());
    let out = get("--out").unwrap_or_else(|| format!("results/raw/cochange_{name}.jsonl"));
    let cs = commits(&repo)?;
    eprintln!("{name}: {} commits", cs.len());
    let rows: Vec<serde_json::Value> = std::thread::scope(|sc| -> Result<Vec<_>> {
        let hs: Vec<_> = ARMS
            .iter()
            .map(|&arm| {
                sc.spawn({
                    let cs = &cs;
                    let name = &name;
                    move || run(name, cs, arm)
                })
            })
            .collect();
        let mut all = Vec::new();
        for h in hs {
            all.extend(h.join().map_err(|_| anyhow::anyhow!("worker panicked"))??);
        }
        Ok(all)
    })?;
    if let Some(d) = std::path::Path::new(&out).parent() {
        std::fs::create_dir_all(d)?;
    }
    let mut w = BufWriter::new(std::fs::File::create(&out)?);
    for r in &rows {
        writeln!(w, "{r}")?;
    }
    eprintln!("{} rows -> {out}", rows.len());
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn shared_dirs_counts_common_folders() {
        assert_eq!(
            super::shared_dirs("src/flask/app.py", "src/flask/cli.py"),
            2
        );
        assert_eq!(super::shared_dirs("src/flask/app.py", "src/other/x.py"), 1);
        assert_eq!(super::shared_dirs("a.py", "b.py"), 0);
        assert_eq!(super::shared_dirs("src/a.py", "tests/a.py"), 0);
    }
}
