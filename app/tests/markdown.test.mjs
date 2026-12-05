import test from "node:test";
import assert from "node:assert/strict";
import { plainSnippet, renderMarkdown } from "../src/markdown.ts";

const ALLOWED_TAGS = new Set([
  "h2",
  "h3",
  "h4",
  "p",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "code",
  "strong",
  "em",
  "hr",
  "span",
  "button",
]);

function assertOnlyAllowedTags(html) {
  const tags = [...html.matchAll(/<\/?([a-z0-9]+)(?:\s|>)/gi)].map((m) =>
    m[1].toLowerCase(),
  );
  for (const tag of tags) {
    assert.ok(ALLOWED_TAGS.has(tag), `Disallowed tag <${tag}> in: ${html}`);
  }
}

test("escapes raw <script> tags", () => {
  const html = renderMarkdown('<script>alert("xss")</script>');
  assertOnlyAllowedTags(html);
  assert.ok(!html.includes("<script"));
  assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
});

test("escapes raw <img src=x onerror=...> payloads", () => {
  const html = renderMarkdown('<img src=x onerror="alert(1)">');
  assertOnlyAllowedTags(html);
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
});

test("renders markdown images as escaped alt text only", () => {
  const html = renderMarkdown('![diagram <script>](https://example.com/a.png)');
  assertOnlyAllowedTags(html);
  assert.equal(html, "<p>diagram &lt;script&gt;</p>");
});

test("escapes quotes inside wikilinks and link URLs/titles", () => {
  const html = renderMarkdown(
    'See [[Note "A" \'B\'|Say "Hi"]] and [Click "here"](https://example.com/?q="1" "A \\"quoted\\" title")',
  );
  assertOnlyAllowedTags(html);
  assert.ok(
    html.includes(
      '<button type="button" class="wikilink" data-title="Note &quot;A&quot; &#39;B&#39;">Say &quot;Hi&quot;</button>',
    ),
  );
  assert.ok(
    html.includes(
      '<span class="ext-link" title="https://example.com/?q=&quot;1&quot;">Click &quot;here&quot;</span>',
    ),
  );
  // Ensure no unescaped attribute breakout is possible.
  const breakout = renderMarkdown(
    '[[" onclick="alert(1)]] and [x](https://example.com/" onmouseover="alert(1))',
  );
  assertOnlyAllowedTags(breakout);
  assert.ok(!breakout.includes('onclick="alert'));
  assert.ok(!breakout.includes('onmouseover="alert'));
});

test("blocks javascript: URLs and never emits <a> or href", () => {
  const html = renderMarkdown(
    "[Run](javascript:alert(1)) and [Tricky](  JaVa\tScRiPt:alert(2))",
  );
  assertOnlyAllowedTags(html);
  assert.ok(!html.includes("<a"));
  assert.ok(!html.includes("href"));
  assert.ok(!html.toLowerCase().includes("javascript:"));
  assert.equal(
    html,
    '<p><span class="ext-link">Run</span> and <span class="ext-link">Tricky</span></p>',
  );
});

test("renders all wikilink forms", () => {
  const html = renderMarkdown(
    "[[Target]] [[Target|alias]] [[Target#heading]] [[Folder/Nested#Sec|Custom]]",
  );
  assertOnlyAllowedTags(html);
  assert.ok(
    html.includes('<button type="button" class="wikilink" data-title="Target">Target</button>'),
  );
  assert.ok(
    html.includes('<button type="button" class="wikilink" data-title="Target">alias</button>'),
  );
  assert.ok(
    html.includes(
      '<button type="button" class="wikilink" data-title="Target">Target#heading</button>',
    ),
  );
  assert.ok(
    html.includes('<button type="button" class="wikilink" data-title="Nested">Custom</button>'),
  );
});

test("drops leading heading equal to titleToSkip (trimmed, case-insensitive)", () => {
  const skipped = renderMarkdown("#  Hebbian Co-Activation \n\nBody text.", "hebbian co-activation");
  assert.equal(skipped, "<p>Body text.</p>");

  const kept = renderMarkdown("# Spreading activation\n\nBody text.", "Spreading activation notes");
  assert.equal(kept, "<h2>Spreading activation</h2>\n<p>Body text.</p>");
});

test("leaves fenced code block content unformatted and escaped", () => {
  const src = [
    "```ts",
    "const x = **not bold** *not italic* [[NotLink]] <script>1</script>;",
    "```",
  ].join("\n");
  const html = renderMarkdown(src);
  assertOnlyAllowedTags(html);
  assert.equal(
    html,
    "<pre><code>const x = **not bold** *not italic* [[NotLink]] &lt;script&gt;1&lt;/script&gt;;</code></pre>",
  );
});

test("leaves emphasis and links inside inline code unformatted", () => {
  const html = renderMarkdown("Use `**bold** *em* [[Link]] <b>` verbatim.");
  assertOnlyAllowedTags(html);
  assert.equal(
    html,
    "<p>Use <code>**bold** *em* [[Link]] &lt;b&gt;</code> verbatim.</p>",
  );
});

test("supports headings, lists, blockquotes, hr, bold, italic, and math asterisks", () => {
  const src = [
    "# H2",
    "## H3",
    "### H4",
    "",
    "A **bold** and *italic* line with w = a * b * c.",
    "",
    "- one",
    "* two",
    "",
    "1. first",
    "2. second",
    "",
    "> quoted **thought**",
    "",
    "---",
  ].join("\n");
  const html = renderMarkdown(src);
  assertOnlyAllowedTags(html);
  assert.ok(html.includes("<h2>H2</h2>"));
  assert.ok(html.includes("<h3>H3</h3>"));
  assert.ok(html.includes("<h4>H4</h4>"));
  assert.ok(html.includes("<p>A <strong>bold</strong> and <em>italic</em> line with w = a * b * c.</p>"));
  assert.ok(html.includes("<ul><li>one</li><li>two</li></ul>"));
  assert.ok(html.includes("<ol><li>first</li><li>second</li></ol>"));
  assert.ok(html.includes("<blockquote><p>quoted <strong>thought</strong></p></blockquote>"));
  assert.ok(html.includes("<hr>"));
});

test("handles empty and whitespace-only input", () => {
  assert.equal(renderMarkdown(""), "");
  assert.equal(renderMarkdown("   \n\t\n  "), "");
  assert.equal(renderMarkdown("# Only Title", "only title"), "");
});

test("plainSnippet drops matching heading and markdown symbols", () => {
  assert.equal(
    plainSnippet(
      "# Hebbian co-activation\n\nMemories **opened** together in `session` via [[Spreading|spreading]] and [[SQLite]].",
      "Hebbian co-activation",
    ),
    "Memories opened together in session via spreading and SQLite.",
  );
  // Pre-flattened snippet format from amem-core Store::snippet:
  assert.equal(
    plainSnippet(
      "# Hebbian co-activation Memories *opened* together with [[Session dwell timer]]",
      "hebbian co-activation",
    ),
    "Memories opened together with Session dwell timer",
  );
  // Non-matching heading text is kept without `#`:
  assert.equal(
    plainSnippet("# Different Heading\nBody `code` **bold**", "My Note"),
    "Different Heading Body code bold",
  );
  assert.equal(plainSnippet("", "Any"), "");
});
