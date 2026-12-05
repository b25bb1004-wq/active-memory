//! Import a folder of markdown notes (an Obsidian vault works): one memory per file,
//! `[[wikilinks]]` become static links. Re-importing the same folder is idempotent.

use crate::{ImportReport, Store, add_tx, link_tx, now_ms, update_tx};
use anyhow::{Context, Result};
use rusqlite::OptionalExtension;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

fn collect_md(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    for entry in std::fs::read_dir(dir).with_context(|| format!("reading {}", dir.display()))? {
        let path = entry?.path();
        let hidden = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with('.'));
        if hidden {
            continue; // .obsidian, .git, .trash
        }
        if path.is_dir() {
            collect_md(&path, out)?;
        } else if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("md"))
        {
            out.push(path);
        }
    }
    Ok(())
}

/// Targets of `[[target]]`, `[[target|alias]]`, `[[folder/target#heading]]`.
pub(crate) fn wikilinks(body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = body;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = &after[..end];
        let target = inner
            .split('|')
            .next()
            .unwrap_or("")
            .split('#')
            .next()
            .unwrap_or("");
        let target = target.rsplit('/').next().unwrap_or("").trim();
        let target = target.strip_suffix(".md").unwrap_or(target);
        if !target.is_empty() {
            out.push(target.to_string());
        }
        rest = &after[end + 2..];
    }
    out
}

impl Store {
    pub fn import_markdown_dir(&self, dir: &Path) -> Result<ImportReport> {
        let mut files = Vec::new();
        collect_md(dir, &mut files)?;
        files.sort();
        let now = now_ms();
        self.write(|c| {
            let mut rep = ImportReport::default();
            let mut by_title: HashMap<String, i64> = HashMap::new();
            let mut bodies: Vec<(i64, String)> = Vec::new();
            for f in &files {
                let Ok(body) = std::fs::read_to_string(f) else {
                    rep.skipped += 1;
                    continue;
                };
                let title = f
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Untitled")
                    .to_string();
                let source = f.to_string_lossy().replace('\\', "/");
                let existing: Option<(i64, String)> = c
                    .query_row(
                        "SELECT id, body FROM memories WHERE source = ?1",
                        [&source],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                let id = match existing {
                    Some((id, old)) => {
                        if old != body {
                            update_tx(c, id, &title, &body, now)?;
                            rep.updated += 1;
                        }
                        id
                    }
                    None => {
                        rep.added += 1;
                        add_tx(c, &title, &body, Some(&source), now)?
                    }
                };
                by_title.insert(title.to_lowercase(), id);
                bodies.push((id, body));
            }
            for (id, body) in &bodies {
                for target in wikilinks(body) {
                    if let Some(&t) = by_title.get(&target.to_lowercase())
                        && link_tx(c, *id, t, now, false)?
                    {
                        rep.links += 1;
                    }
                }
            }
            Ok(rep)
        })
    }
}
