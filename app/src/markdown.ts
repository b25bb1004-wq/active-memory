// Pure, DOM-free Markdown renderer and snippet cleaner.
// Security invariant: every character of untrusted source text is HTML-escaped
// before emitting markup; only the fixed safe tag allowlist is ever produced.

const ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

function isWhitespace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  const compact = trimmed.replace(/[\u0000-\u001f\u007f\s]+/g, "").toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:/.test(compact)) {
    return /^(https?|mailto):/.test(compact);
  }
  return true;
}

interface ParsedWikilink {
  title: string;
  display: string;
}

function parseWikilinkInner(inner: string): ParsedWikilink | null {
  const pipeIdx = inner.indexOf("|");
  const rawTarget = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
  const rawAlias = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : "";

  const hashIdx = rawTarget.indexOf("#");
  const pathPart = hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget;
  const headingPart = hashIdx >= 0 ? rawTarget.slice(hashIdx + 1).trim() : "";

  const lastSlash = pathPart.lastIndexOf("/");
  const leaf = (lastSlash >= 0 ? pathPart.slice(lastSlash + 1) : pathPart).trim();
  const title = leaf.replace(/\.md$/i, "").trim();
  if (!title) return null;

  const display =
    rawAlias.length > 0
      ? rawAlias
      : headingPart.length > 0
        ? `${title}#${headingPart}`
        : title;
  return { title, display };
}

interface BracketLinkMatch {
  label: string;
  url: string;
  end: number;
}

function extractUrlFromDestination(rawDest: string): string {
  const trimmed = rawDest.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("<")) {
    const closeAngle = trimmed.indexOf(">");
    if (closeAngle > 0) {
      return trimmed.slice(1, closeAngle).trim();
    }
  }
  // Optional quoted title after whitespace: e.g. https://example.com "Title"
  const titleMatch = /^(\S+)\s+(?:"(?:\\.|[^"])*"|'(?:\\.|[^'])*')$/.exec(trimmed);
  if (titleMatch) {
    return titleMatch[1];
  }
  return trimmed;
}

function matchBracketLink(src: string, openBracket: number): BracketLinkMatch | null {
  let i = openBracket + 1;
  let inCode = false;
  let labelEnd = -1;

  while (i < src.length) {
    const ch = src[i];
    if (ch === "\n") return null;
    if (ch === "`") {
      inCode = !inCode;
    } else if (!inCode && ch === "]") {
      labelEnd = i;
      break;
    }
    i += 1;
  }

  if (labelEnd < 0 || src[labelEnd + 1] !== "(") return null;

  let j = labelEnd + 2;
  let depth = 1;
  let inQuote: string | null = null;
  while (j < src.length && depth > 0) {
    const ch = src[j];
    if (ch === "\n") return null;
    if (inQuote) {
      if (ch === "\\" && j + 1 < src.length) {
        j += 2;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
    j += 1;
  }

  if (depth !== 0) return null;

  const label = src.slice(openBracket + 1, labelEnd);
  const rawDest = src.slice(labelEnd + 2, j);
  return {
    label,
    url: extractUrlFromDestination(rawDest),
    end: j + 1,
  };
}

function findClosingDelimiter(src: string, from: number, delim: "**" | "*"): number {
  let i = from;
  while (i < src.length) {
    if (src[i] === "`") {
      const closeTick = src.indexOf("`", i + 1);
      if (closeTick > i) {
        i = closeTick + 1;
        continue;
      }
    }
    if (delim === "**") {
      if (src.startsWith("**", i) && !isWhitespace(src[i - 1])) {
        // For runs like ***bold and italic***, pair the trailing ** so inner *...* still matches.
        if (src[i + 2] === "*" && src[i + 3] !== "*") {
          return i + 1;
        }
        return i;
      }
    } else if (src[i] === "*" && src[i - 1] !== "*" && src[i + 1] !== "*" && !isWhitespace(src[i - 1])) {
      return i;
    }
    i += 1;
  }
  return -1;
}

function renderInline(src: string, disableLinks = false): string {
  let out = "";
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    // Inline code: content is strictly escaped and never formatted.
    if (ch === "`") {
      let ticks = 1;
      while (src[i + ticks] === "`") ticks += 1;
      const fence = "`".repeat(ticks);
      const close = src.indexOf(fence, i + ticks);
      if (close > i + ticks) {
        let code = src.slice(i + ticks, close);
        if (ticks > 1 && code.startsWith(" ") && code.endsWith(" ") && code.trim().length > 0) {
          code = code.slice(1, -1);
        }
        out += `<code>${escapeHtml(code)}</code>`;
        i = close + ticks;
        continue;
      }
      out += escapeHtml(fence);
      i += ticks;
      continue;
    }

    // Wikilinks: [[Target]], [[Target|alias]], [[Target#heading]].
    if (!disableLinks && ch === "[" && src[i + 1] === "[") {
      const close = src.indexOf("]]", i + 2);
      if (close > i + 2) {
        const inner = src.slice(i + 2, close);
        const parsed = parseWikilinkInner(inner);
        if (parsed) {
          out += `<button type="button" class="wikilink" data-title="${escapeHtml(parsed.title)}">${escapeHtml(parsed.display)}</button>`;
          i = close + 2;
          continue;
        }
      }
    }

    // Images: render as escaped alt text only (no <img> tags).
    if (ch === "!" && src[i + 1] === "[") {
      const match = matchBracketLink(src, i + 1);
      if (match) {
        out += escapeHtml(match.label);
        i = match.end;
        continue;
      }
    }

    // Markdown links: non-navigating span with escaped title URL (unsafe schemes omitted).
    if (!disableLinks && ch === "[" && src[i + 1] !== "[") {
      const match = matchBracketLink(src, i);
      if (match) {
        const labelHtml = renderInline(match.label, true);
        if (isSafeLinkUrl(match.url)) {
          out += `<span class="ext-link" title="${escapeHtml(match.url)}">${labelHtml}</span>`;
        } else {
          out += `<span class="ext-link">${labelHtml}</span>`;
        }
        i = match.end;
        continue;
      }
    }

    // Bold: **text**
    if (ch === "*" && src[i + 1] === "*" && !isWhitespace(src[i + 2])) {
      const close = findClosingDelimiter(src, i + 2, "**");
      if (close > i + 2) {
        out += `<strong>${renderInline(src.slice(i + 2, close), disableLinks)}</strong>`;
        i = close + 2;
        continue;
      }
    }

    // Italic: *text*
    if (ch === "*" && src[i + 1] !== "*" && !isWhitespace(src[i + 1])) {
      const close = findClosingDelimiter(src, i + 1, "*");
      if (close > i + 1) {
        out += `<em>${renderInline(src.slice(i + 1, close), disableLinks)}</em>`;
        i = close + 1;
        continue;
      }
    }

    out += escapeHtml(ch);
    i += 1;
  }

  return out;
}

const HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*$/;
const HR_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const UL_RE = /^\s*[-*]\s+(.*)$/;
const OL_RE = /^\s*\d+\.\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const FENCE_RE = /^\s*(```+|~~~+)/;

function stripTrailingHashes(headingText: string): string {
  return headingText.replace(/\s+#+\s*$/, "").trim();
}

function isBlockStart(line: string): boolean {
  return (
    FENCE_RE.test(line) ||
    HR_RE.test(line) ||
    HEADING_RE.test(line) ||
    QUOTE_RE.test(line) ||
    UL_RE.test(line) ||
    OL_RE.test(line)
  );
}

export function renderMarkdown(src: string, titleToSkip?: string): string {
  if (!src) return "";
  const lines = src.replace(/\r\n?/g, "\n").split("\n");

  let i = 0;
  while (i < lines.length && lines[i].trim() === "") {
    i += 1;
  }
  if (i >= lines.length) return "";

  const normalizedSkip = titleToSkip?.trim().toLowerCase() ?? "";
  if (normalizedSkip.length > 0) {
    const firstHeading = HEADING_RE.exec(lines[i]);
    if (firstHeading) {
      const headingText = stripTrailingHashes(firstHeading[2]).toLowerCase();
      if (headingText === normalizedSkip) {
        i += 1;
      }
    }
  }

  const blocks: string[] = [];

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // Fenced code block: content is emitted verbatim (HTML-escaped only).
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      const markerLen = fenceMatch[1].length;
      const closeRe = new RegExp(`^\\s*${markerChar}{${markerLen},}\\s*$`);
      i += 1;
      const codeLines: string[] = [];
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    // ATX headings (# -> h2, ## -> h3, ###+ -> h4)
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length + 1, 4);
      const text = stripTrailingHashes(headingMatch[2]);
      blocks.push(`<h${level}>${renderInline(text)}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = QUOTE_RE.exec(lines[i]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i += 1;
      }
      const paras: string[] = [];
      let cur: string[] = [];
      for (const ql of quoteLines) {
        if (ql.trim() === "") {
          if (cur.length > 0) {
            paras.push(`<p>${renderInline(cur.join(" "))}</p>`);
            cur = [];
          }
        } else {
          cur.push(ql.trim());
        }
      }
      if (cur.length > 0) {
        paras.push(`<p>${renderInline(cur.join(" "))}</p>`);
      }
      if (paras.length > 0) {
        blocks.push(`<blockquote>${paras.join("")}</blockquote>`);
      }
      continue;
    }

    // Unordered list (one level)
    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        if (HR_RE.test(lines[i])) break;
        const lm = UL_RE.exec(lines[i]);
        if (!lm) break;
        items.push(`<li>${renderInline(lm[1].trim())}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list (one level)
    if (OL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const om = OL_RE.exec(lines[i]);
        if (!om) break;
        items.push(`<li>${renderInline(om[1].trim())}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push(`<p>${renderInline(paraLines.join(" "))}</p>`);
    }
  }

  return blocks.join("\n");
}

function stripLeadingTitleHeading(text: string, title: string): string {
  const normalizedTitle = title.trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalizedTitle) return text;

  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let firstNonEmpty = 0;
  while (firstNonEmpty < lines.length && lines[firstNonEmpty].trim() === "") {
    firstNonEmpty += 1;
  }
  if (firstNonEmpty >= lines.length) return "";

  // Case 1: Multi-line markdown where the first non-empty line is `# Title`.
  const firstLine = lines[firstNonEmpty];
  const headingMatch = HEADING_RE.exec(firstLine);
  if (headingMatch) {
    const headingText = stripTrailingHashes(headingMatch[2])
      .replace(/\s+/g, " ")
      .toLowerCase();
    if (headingText === normalizedTitle) {
      return lines.slice(firstNonEmpty + 1).join("\n");
    }
  }

  // Case 2: Backend Store::snippet already collapsed newlines into spaces (`# Title Body...`).
  const trimmed = normalized.trimStart();
  const flatHeading = /^#{1,6}\s+/.exec(trimmed);
  if (flatHeading) {
    const afterHashes = trimmed.slice(flatHeading[0].length);
    const titleWords = normalizedTitle.split(" ");
    const escapedWords = titleWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const flatTitleRe = new RegExp(`^${escapedWords.join("\\s+")}(?=$|\\s)`, "i");
    const m = flatTitleRe.exec(afterHashes);
    if (m) {
      return afterHashes.slice(m[0].length).trimStart();
    }
  }

  return text;
}

export function plainSnippet(text: string, title: string): string {
  if (!text) return "";
  let s = stripLeadingTitleHeading(text, title);

  // Drop fenced code delimiters, keep code text.
  s = s.replace(/```[^\n`]*|~~~[^\n~]*/g, " ");
  // Images -> alt text, links -> label.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Wikilinks: [[a|b]] -> b, [[a#h|b]] -> b, [[a#h]] -> a, [[a]] -> a.
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_match, inner: string) => {
    const pipeIdx = inner.indexOf("|");
    if (pipeIdx >= 0) {
      const alias = inner.slice(pipeIdx + 1).trim();
      if (alias) return alias;
    }
    const rawTarget = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
    const hashIdx = rawTarget.indexOf("#");
    const pathPart = (hashIdx >= 0 ? rawTarget.slice(0, hashIdx) : rawTarget).trim();
    const lastSlash = pathPart.lastIndexOf("/");
    const leaf = (lastSlash >= 0 ? pathPart.slice(lastSlash + 1) : pathPart).trim();
    return leaf.replace(/\.md$/i, "").trim();
  });
  // Blockquote markers, list bullets, horizontal rules.
  s = s.replace(/(^|\n)\s*>\s?/g, "$1");
  s = s.replace(/(^|\n)\s*[-*]\s+/g, "$1");
  // Markdown symbols: #, *, backticks.
  s = s.replace(/[#*`]/g, "");

  return s.replace(/\s+/g, " ").trim();
}
