//! MCP tool schemas and execution against `amem_core::Store`.

use crate::protocol::{tool_err, tool_ok};
use amem_core::{Cue, Hit, Memory, Store, Suggestion};
use serde::Serialize;
use serde_json::{Map, Value, json};

const DEFAULT_SEARCH_K: usize = 5;
const MAX_SEARCH_K: usize = 1000;
const RECALL_K: usize = 5;

#[derive(Serialize)]
struct SearchOutput {
    hits: Vec<Hit>,
    comes_to_mind: Vec<Suggestion>,
}

#[derive(Serialize)]
struct OpenOutput {
    memory: Memory,
    comes_to_mind: Vec<Suggestion>,
}

#[derive(Serialize)]
struct AddOutput {
    id: i64,
}

#[derive(Serialize)]
struct OkOutput {
    ok: bool,
}

pub fn tool_definitions() -> Value {
    json!([
        {
            "name": "memory_search",
            "description": "Search memories by keywords and surface related notes in comes_to_mind. Does not count as using a memory; call memory_open on hits you actually need to read their full body and strengthen associations.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Keywords or phrase to search across memory titles and bodies."
                    },
                    "k": {
                        "type": "integer",
                        "minimum": 1,
                        "default": 5,
                        "description": "Maximum number of direct search hits to return (default 5)."
                    }
                },
                "required": ["query"]
            }
        },
        {
            "name": "memory_open",
            "description": "Open a memory by id to read its full content and see related memories in comes_to_mind. Opening memories counts as using them and is what teaches Active Memory which notes belong together in this conversation.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": {
                        "type": "integer",
                        "description": "Numeric id of the memory to open."
                    }
                },
                "required": ["id"]
            }
        },
        {
            "name": "memory_add",
            "description": "Save a new memory with a body and optional title (derived from the first line if omitted). Adding a memory does not count as opening it, so batch additions do not wire together.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": {
                        "type": "string",
                        "description": "Optional short title; derived from the first non-empty line of body if omitted."
                    },
                    "body": {
                        "type": "string",
                        "description": "Full text content of the memory."
                    }
                },
                "required": ["body"]
            }
        },
        {
            "name": "memory_link",
            "description": "Create a permanent bidirectional link between two memories by id so each helps recall the other. Also clears any prior 'not related' block between them.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "a": {
                        "type": "integer",
                        "description": "Numeric id of the first memory."
                    },
                    "b": {
                        "type": "integer",
                        "description": "Numeric id of the second memory."
                    }
                },
                "required": ["a", "b"]
            }
        },
        {
            "name": "memory_unlink",
            "description": "Mark two memories as not related by removing all links between them and preventing future co-use from re-linking them. Call this when an unrelated memory keeps coming to mind.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "a": {
                        "type": "integer",
                        "description": "Numeric id of the first memory."
                    },
                    "b": {
                        "type": "integer",
                        "description": "Numeric id of the second memory."
                    }
                },
                "required": ["a", "b"]
            }
        }
    ])
}

/// Dispatch a `tools/call` invocation.
/// Returns `Err` only for an unknown tool (protocol-level `-32602`); argument and execution
/// failures return `Ok` with `isError: true` so the model can see and fix them.
pub fn call_tool(
    store: &Store,
    session_id: &str,
    name: &str,
    raw_args: Option<&Value>,
) -> Result<Value, String> {
    if !matches!(
        name,
        "memory_search" | "memory_open" | "memory_add" | "memory_link" | "memory_unlink"
    ) {
        return Err(format!("Unknown tool: {name}"));
    }

    let empty = Map::new();
    let args = match raw_args {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(map)) => map,
        Some(_) => return Ok(tool_err("Tool arguments must be a JSON object")),
    };

    let outcome = match name {
        "memory_search" => handle_search(store, args),
        "memory_open" => handle_open(store, session_id, args),
        "memory_add" => handle_add(store, args),
        "memory_link" => handle_link(store, args),
        "memory_unlink" => handle_unlink(store, args),
        _ => unreachable!(),
    };

    Ok(match outcome {
        Ok(value) => value,
        Err(msg) => tool_err(msg),
    })
}

fn handle_search(store: &Store, args: &Map<String, Value>) -> Result<Value, String> {
    let query = req_str(args, "query")?;
    let k = opt_positive_usize(args, "k", DEFAULT_SEARCH_K, MAX_SEARCH_K)?;

    let hits = store
        .search(query, k)
        .map_err(|e| format!("Search failed: {e}"))?;
    let exclude_ids: Vec<i64> = hits.iter().map(|h| h.id).collect();
    let cue = Cue {
        query: Some(query.to_string()),
        exclude_ids,
        ..Default::default()
    };
    let comes_to_mind = store
        .recall(&cue, RECALL_K)
        .map_err(|e| format!("Recall failed: {e}"))?;

    Ok(tool_ok(&SearchOutput {
        hits,
        comes_to_mind,
    }))
}

fn handle_open(
    store: &Store,
    session_id: &str,
    args: &Map<String, Value>,
) -> Result<Value, String> {
    let id = req_i64(args, "id")?;

    // Check existence before taking a write lock in touch().
    if store
        .get(id)
        .map_err(|e| format!("Failed to read memory {id}: {e}"))?
        .is_none()
    {
        return Err(format!("Memory {id} not found"));
    }

    store
        .touch(id, session_id)
        .map_err(|e| format!("Failed to record use of memory {id}: {e}"))?;

    let memory = store
        .get(id)
        .map_err(|e| format!("Failed to read memory {id}: {e}"))?
        .ok_or_else(|| format!("Memory {id} not found"))?;

    let cue = Cue {
        open_ids: vec![id],
        exclude_seeds: true,
        ..Default::default()
    };
    let comes_to_mind = store
        .recall(&cue, RECALL_K)
        .map_err(|e| format!("Recall failed: {e}"))?;

    Ok(tool_ok(&OpenOutput {
        memory,
        comes_to_mind,
    }))
}

fn handle_add(store: &Store, args: &Map<String, Value>) -> Result<Value, String> {
    let title = opt_str(args, "title")?.unwrap_or("");
    let body = req_str(args, "body")?;

    let id = store
        .add(title, body, None)
        .map_err(|e| format!("Failed to add memory: {e}"))?;

    Ok(tool_ok(&AddOutput { id }))
}

fn handle_link(store: &Store, args: &Map<String, Value>) -> Result<Value, String> {
    let a = req_i64(args, "a")?;
    let b = req_i64(args, "b")?;
    ensure_exists(store, a)?;
    ensure_exists(store, b)?;

    store
        .link(a, b)
        .map_err(|e| format!("Failed to link memories {a} and {b}: {e}"))?;

    Ok(tool_ok(&OkOutput { ok: true }))
}

fn handle_unlink(store: &Store, args: &Map<String, Value>) -> Result<Value, String> {
    let a = req_i64(args, "a")?;
    let b = req_i64(args, "b")?;
    ensure_exists(store, a)?;
    ensure_exists(store, b)?;

    store
        .unlink(a, b)
        .map_err(|e| format!("Failed to unlink memories {a} and {b}: {e}"))?;

    Ok(tool_ok(&OkOutput { ok: true }))
}

fn ensure_exists(store: &Store, id: i64) -> Result<(), String> {
    match store.get(id) {
        Ok(Some(_)) => Ok(()),
        Ok(None) => Err(format!("Memory {id} not found")),
        Err(e) => Err(format!("Failed to check memory {id}: {e}")),
    }
}

fn req_str<'a>(args: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    match args.get(key) {
        None | Some(Value::Null) => Err(format!("Missing required argument '{key}'")),
        Some(Value::String(s)) => Ok(s.as_str()),
        Some(_) => Err(format!("Argument '{key}' must be a string")),
    }
}

fn opt_str<'a>(args: &'a Map<String, Value>, key: &str) -> Result<Option<&'a str>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(format!("Argument '{key}' must be a string")),
    }
}

fn req_i64(args: &Map<String, Value>, key: &str) -> Result<i64, String> {
    match args.get(key) {
        None | Some(Value::Null) => Err(format!("Missing required argument '{key}'")),
        Some(v) => v
            .as_i64()
            .ok_or_else(|| format!("Argument '{key}' must be an integer")),
    }
}

fn opt_positive_usize(
    args: &Map<String, Value>,
    key: &str,
    default: usize,
    max: usize,
) -> Result<usize, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => {
            if let Some(n) = v.as_i64() {
                if n < 1 {
                    return Err(format!("Argument '{key}' must be a positive integer"));
                }
                Ok(usize::try_from(n).unwrap_or(max).min(max))
            } else if let Some(u) = v.as_u64() {
                Ok(usize::try_from(u).unwrap_or(max).min(max))
            } else {
                Err(format!("Argument '{key}' must be an integer"))
            }
        }
    }
}
