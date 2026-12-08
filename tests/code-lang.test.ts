import { test } from "node:test";
import assert from "node:assert/strict";
import { detectCodeLanguages, fenceTag, sqlDialect, tidyProseEntities } from "../src/code-lang.ts";

// Fixtures calibrated against @vscode/vscode-languagedetection 1.0.23
// (top-1 confidence measured 2026-12-04): sql 0.27, py 0.28, cs 0.96,
// sh 0.67; English prose ≤ 0.05.

const SQL = [
  "SELECT o.OrderID, c.CustomerName, o.OrderDate",
  "FROM Orders o",
  "JOIN Customers c ON o.CustomerID = c.CustomerID",
  "WHERE o.OrderDate >= '2026-01-01'",
  "ORDER BY o.OrderDate DESC;",
].join("\n");

const PYTHON = [
  "import pandas as pd",
  "",
  "def load_orders(path):",
  '    df = pd.read_csv(path)',
  '    df["total"] = df["price"] * df["qty"]',
  '    return df.groupby("customer").sum()',
  "",
  'if __name__ == "__main__":',
  '    print(load_orders("orders.csv"))',
].join("\n");

const CSHARP = [
  "using System;",
  "using System.Collections.Generic;",
  "using System.Threading.Tasks;",
  "",
  "namespace MyApp.Services",
  "{",
  "    public class OrderService",
  "    {",
  "        private readonly AppDbContext _db;",
  "        public OrderService(AppDbContext db) { _db = db; }",
  "        public async Task<List<Order>> GetOrdersAsync()",
  "        {",
  "            return await _db.Orders.ToListAsync();",
  "        }",
  "    }",
  "}",
].join("\n");

const PROSE =
  "In the meeting we discussed the roadmap for the next quarter. The team agreed that the migration should happen before the holidays, and that we need to communicate the changes to all stakeholders well in advance.";

test("fenceTag maps model language IDs to Markdown fence tags", () => {
  assert.equal(fenceTag("py"), "python");
  assert.equal(fenceTag("cs"), "csharp");
  assert.equal(fenceTag("sh"), "bash");
  assert.equal(fenceTag("ts"), "typescript");
  assert.equal(fenceTag("SQL"), "sql");
  assert.equal(fenceTag("C++"), "cpp");
  assert.equal(fenceTag("something-new"), "something-new");
});

test("scope marked tags a bare SQL fence", async () => {
  const md = `# Demo\n\n\`\`\`\n${SQL}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "marked" });
  assert.match(out, /```sql\n/);
  assert.ok(out.includes(SQL));
});

test("scope marked tags Python and C# fences", async () => {
  // separate snippets have prose between them (adjacent fences merge by design)
  const md = `\`\`\`\n${PYTHON}\n\`\`\`\n\nSome text between the snippets.\n\n\`\`\`\n${CSHARP}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "marked", confidence: 0.2 });
  assert.match(out, /```python\n/);
  assert.match(out, /```csharp\n/);
});

test("an already-tagged fence is left alone", async () => {
  const md = `\`\`\`python\n${PYTHON}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "marked" });
  assert.equal(out, md);
});

test("scope off returns the input unchanged", async () => {
  const md = `\`\`\`\n${SQL}\n\`\`\``;
  assert.equal(await detectCodeLanguages(md, { scope: "off" }), md);
});

test("prose is not tagged in marked scope", async () => {
  const md = `Some text\n\n${PROSE}`;
  assert.equal(await detectCodeLanguages(md, { scope: "marked" }), md);
});

test("prose is not tagged in aggressive scope either (below confidence)", async () => {
  const md = `Some text\n\n${PROSE}`;
  assert.equal(await detectCodeLanguages(md, { scope: "aggressive" }), md);
});

test("scope aggressive fences code pasted as a plain paragraph", async () => {
  const md = `Notes\n\n${SQL}`;
  const out = await detectCodeLanguages(md, { scope: "aggressive" });
  assert.match(out, /```sql\n/);
});

test("a too-high confidence threshold leaves fences untagged", async () => {
  const md = `\`\`\`\n${SQL}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "marked", confidence: 0.99 });
  assert.equal(out, md);
});

test("default confidence is 0.3 — a low-scoring language (python ~0.28) stays untagged without an explicit threshold", async () => {
  const md = `\`\`\`\n${PYTHON}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "marked" });
  assert.equal(out, md, "python scores ~0.28 < 0.3 default, so no tag");
  const tagged = await detectCodeLanguages(md, { scope: "marked", confidence: 0.2 });
  assert.match(tagged, /```python\n/);
});

test("tiny snippets are left untagged (no guessing on short input)", async () => {
  const md = "```\nx = 1\n```";
  const out = await detectCodeLanguages(md, { scope: "marked" });
  assert.equal(out, md);
});

test("scope aggressive fences an indented code run; scope marked leaves plain text alone", async () => {
  const indented = SQL.split("\n").map((l) => "    " + l).join("\n");
  const md = `Text\n\n${indented}`;
  const outAll = await detectCodeLanguages(md, { scope: "aggressive" });
  assert.match(outAll, /```sql\n/);
  assert.ok(!outAll.includes("    SELECT"), "indentation is removed when fencing");
  const outBlocks = await detectCodeLanguages(md, { scope: "marked" });
  assert.equal(outBlocks, md, "marked scope never touches plain paragraphs");
});

// --- SQL sub-dialect refinement (model only knows a single "sql" class) ---

const PLSQL = [
  "function convert_from_to_fnc (",
  "   i_from   in  varchar2,   -- not null",
  "   i_to     in  varchar2,   -- not null",
  ") return number",
  "is",
  "   l_value  number  := 0;",
  "   l_err    varchar2(1024) := '';",
  "begin",
  "   return l_value;",
  "end;",
].join("\n");

const TSQL = [
  "Declare @Object as Int;",
  "DECLARE @requestBody NVARCHAR(MAX) = '{ \"userName\": \"x\" }';",
  "EXEC sp_OACreate 'WinHttp.WinHttpRequest.5.1', @Object OUT;",
  "EXEC sp_OAMethod @Object, 'Open', NULL, 'POST', 'http://example.com/svc', 'false'",
  "select * from OPENJSON(@ResponseText, '$.result') with (recipeCode nvarchar(200))",
].join("\n");

test("sql fences stay plain sql by default (Obsidian-safe); sqlDialects:true refines them", async () => {
  const off = await detectCodeLanguages(`\`\`\`\n${PLSQL}\n\`\`\``, { scope: "marked", confidence: 0.2 });
  assert.match(off, /^```sql\n/);
  const on = await detectCodeLanguages(`\`\`\`\n${PLSQL}\n\`\`\``, { scope: "marked", sqlDialects: true, confidence: 0.2 });
  assert.match(on, /^```plsql\n/);
  const onT = await detectCodeLanguages(`\`\`\`\n${TSQL}\n\`\`\``, { scope: "marked", sqlDialects: true, confidence: 0.2 });
  assert.match(onT, /^```tsql\n/);
});

test("generic SQL stays plain sql", async () => {
  const out = await detectCodeLanguages(`\`\`\`\n${SQL}\n\`\`\``, { scope: "marked" });
  assert.match(out, /^```sql\n/);
});

test("sqlDialect needs >= 2 signals — a single stray keyword does not flip the tag", () => {
  assert.equal(sqlDialect(PLSQL), "plsql");
  assert.equal(sqlDialect(TSQL), "tsql");
  assert.equal(sqlDialect(SQL), null);
  assert.equal(sqlDialect("select 1; -- := maybe"), null);
});

test("scope aggressive fences plain-pasted code and cleans renderer escapes inside the fence", async () => {
  // the renderer escapes _ and turns alignment spaces into &nbsp; — inject
  // both into the PL/SQL fixture as it would arrive from htmlToMd
  const escaped = PLSQL.replace(/_/g, "\\_").replace(/  +/g, (m) => "&nbsp;".repeat(m.length));
  const md = `Notes\n\n${escaped}`;
  const out = await detectCodeLanguages(md, { scope: "aggressive", sqlDialects: true, confidence: 0.2 });
  assert.match(out, /```plsql\n/);
  const fenced = out.split("```plsql\n")[1];
  assert.ok(!fenced.includes("&nbsp;"), "nbsp markers become plain spaces in the fence");
  assert.ok(!fenced.includes("\\_"), "backslash escapes are undone in the fence");
  assert.ok(fenced.includes("function convert_from_to_fnc ("));
});

test("scope marked leaves a plain-text code blob untouched; scope thorough fences it as ONE fence", async () => {
  const blob = [PLSQL, "--", TSQL].join("\n\n");
  const md = `Notes\n\n---\n\n${blob}`;
  assert.equal(await detectCodeLanguages(md, { scope: "marked" }), md);
  const outDivs = await detectCodeLanguages(md, { scope: "thorough", confidence: 0.2 });
  assert.equal((outDivs.match(/```/g) ?? []).length, 2, `one fence only:\n${outDivs}`);
  assert.match(outDivs, /```(sql|plsql|tsql)\n/);
  assert.ok(outDivs.indexOf("Notes") < outDivs.indexOf("```"), "prose chunk stays outside the fence");
  assert.ok(!outDivs.slice(outDivs.indexOf("```")).includes("Notes"), "fence does not absorb the prose chunk");
  assert.ok(outDivs.includes("--\n"), "blank-line-separated parts of one div stay inside the fence");
  // scope aggressive still fences it (split per blank-line block)
  const outAll = await detectCodeLanguages(md, { scope: "aggressive", confidence: 0.2 });
  assert.match(outAll, /```sql\n/);
});

test("scope marked leaves prose AND plain code paragraphs untouched", async () => {
  const md = `Notes\n\n${SQL}\n\n${PROSE}`;
  assert.equal(await detectCodeLanguages(md, { scope: "marked" }), md);
});

test("adjacent untagged fences are tagged strictly per fence (no merging, even across `---`/comment gaps)", async () => {
  // shape produced by OneNote for one paste split across positioned blocks
  const md = "```\n" + PLSQL + "\n```\n\n```\n--\n```\n\n---\n\n```\n" + TSQL + "\n```";
  const out = await detectCodeLanguages(md, { scope: "marked", confidence: 0.2 });
  assert.equal((out.match(/```/g) ?? []).length, 6, "three fences stay separate");
  assert.match(out, /```(sql|plsql)\n[\s\S]*?```\n\n```\n--\n```\n\n---\n\n```(sql|tsql)\n/);
  assert.ok(out.includes("Declare @Object"));
});

test("fences separated by prose are NOT merged", async () => {
  const md = "```\n" + PLSQL + "\n```\n\nSome prose between the snippets.\n\n```\n" + SQL + "\n```";
  const out = await detectCodeLanguages(md, { scope: "marked" });
  assert.equal((out.match(/```/g) ?? []).length, 4, "two fences stay separate");
  assert.ok(out.includes("Some prose between the snippets."));
});

test("scope marked leaves plain `---` separators and paragraphs untouched", async () => {
  const md = `Notes\n\n${SQL}\n\n---\n\n${TSQL}`;
  assert.equal(await detectCodeLanguages(md, { scope: "marked" }), md);
});

test("default scope is thorough: plain code chunk fenced, prose chunk and marked scope untouched", async () => {
  const md = `Notes\n\n---\n\n${SQL}`;
  const out = await detectCodeLanguages(md);
  assert.match(out, /```sql\n/, "default scope fences the code chunk");
  assert.ok(out.indexOf("Notes") < out.indexOf("```sql"), "prose chunk stays plain");
  assert.equal(await detectCodeLanguages(md, { scope: "marked" }), md, "marked scope never touches plain text");
  assert.match(await detectCodeLanguages(md, { scope: "aggressive" }), /```sql\n/);
});

test("scope thorough refines the whole-chunk tag to a SQL dialect when sqlDialects is on", async () => {
  const md = `Notes\n\n---\n\n${PLSQL}`;
  const out = await detectCodeLanguages(md, { scope: "thorough", sqlDialects: true, confidence: 0.2 });
  assert.match(out, /```plsql\n/);
});

test("scope thorough peels the page title heading off the first chunk", async () => {
  const md = `# Test script\n\n${PLSQL}`;
  const out = await detectCodeLanguages(md, { scope: "thorough", sqlDialects: true, confidence: 0.2 });
  assert.match(out, /^# Test script\n\n```plsql\n/, `title stays outside the fence:\n${out}`);
});

test("scope thorough skips text adjacent to a fence (user already marked code there)", async () => {
  const md = `Prose before\n\n\`\`\`\n${SQL}\n\`\`\`\n\nTrailing prose`;
  const out = await detectCodeLanguages(md, { scope: "thorough" });
  assert.equal(out, md.replace("```", "```sql"), "only the fence is tagged, surrounding text untouched");
});

test("scope thorough leaves prose chunks untouched", async () => {
  const md = `Some text\n\n---\n\n${PROSE}`;
  assert.equal(await detectCodeLanguages(md, { scope: "thorough" }), md);
});

test("image lines with an onenote-image-alt comment are never fenced (thorough + aggressive)", async () => {
  // shape after the OCR-alt change: screenshot + invisible search metadata
  const md = `Notes\n\n---\n\n![]( _images/Note_1.png ) <!-- onenote-image-alt: <configuration>\\n<system.web>\\n<identity userName="x" />\\n</system.web> -->`;
  assert.equal(await detectCodeLanguages(md, { scope: "thorough" }), md);
  assert.equal(await detectCodeLanguages(md, { scope: "aggressive" }), md);
  // a comment-only chunk passes through too
  const md2 = `Intro\n\n---\n\n<!-- onenote-image-alt: SELECT * FROM t WHERE x = 1; -->`;
  assert.equal(await detectCodeLanguages(md2, { scope: "thorough" }), md2);
});


test("scope thorough keeps an image line adjacent to a code chunk outside the fence", async () => {
  // shape from OneNote: code in one positioned div, <img> as a sibling of the
  // div (not inside it) — renders as a plain ![](…) line in the same chunk
  const md = `# Note\n\n${PLSQL}\n\n![](_images/Note_1.png)`;
  const out = await detectCodeLanguages(md, { scope: "thorough", sqlDialects: true, confidence: 0.2 });
  assert.match(out, /```plsql\n[\s\S]*?```\n\n!\[]\(_images\/Note_1\.png\)/, `image must follow the fence:\n${out}`);
  const fence = out.slice(out.indexOf("```plsql"), out.indexOf("```", out.indexOf("```plsql") + 3) + 3);
  assert.ok(!fence.includes("!["), "image must not be inside the fence");
  assert.ok(out.startsWith("# Note\n\n```plsql"), "title stays outside the fence");
});

test("scope thorough: a chunk of only bare URLs / links is NOT code (model scores URL lists as ini)", async () => {
  const md = [
    "http://www.rouming.cz/roumingShow.php?file=HELPme.jpg",
    "http://www.rouming.cz/roumingShow.php?file=Buttman5890.jpg",
    "[https://www.reddit.com/r/aww/comments/8nr3ju/x/](https://www.reddit.com/r/aww/comments/8nr3ju/x/)",
    "https://www.rouming.cz/roumingShow.php?file=CatX.jpg",
  ].join("\n");
  assert.equal(await detectCodeLanguages(md, { scope: "thorough" }), md);
});

test("scope thorough tests the whole div in ONE call; a link/URL line is peeled out of the fence (links are not code)", async () => {
  const withUrl = PLSQL.replace("begin", "https://example.com/docs\nbegin");
  const md = `Notes\n\n---\n\n${withUrl}`;
  const out = await detectCodeLanguages(md, { scope: "thorough", sqlDialects: true, confidence: 0.2 });
  assert.equal((out.match(/```/g) ?? []).length, 2, `one fence for the whole div:\n${out}`);
  assert.match(out, /```plsql\n/);
  const fence = out.slice(out.indexOf("```plsql"), out.indexOf("```", out.indexOf("```plsql") + 3) + 3);
  assert.ok(!fence.includes("https://"), "link line must not be inside the fence");
  assert.ok(out.includes("https://example.com/docs"), "link line stays in the output, outside the fence");
});

test("scope thorough: a multi-line image embed (alt text with newlines) is not code", async () => {
  const md = "![some alt text\nspanning several\nlines](_images/Note_1.png)";
  assert.equal(await detectCodeLanguages(md, { scope: "thorough" }), md);
});

test("scope thorough: a trailing '## Attachments' section stays outside the fence", async () => {
  const md = [
    "# Note",
    "",
    "Some bullets",
    "",
    SQL,
    "",
    "## Attachments",
    "",
    "- [a.xlsx](_attachments/a.xlsx)",
    "- [b.pdf](_attachments/b.pdf)",
  ].join("\n");
  const out = await detectCodeLanguages(md, { scope: "thorough", confidence: 0.2 });
  assert.match(out, /```sql\n/);
  const fence = out.slice(out.indexOf("```sql"), out.indexOf("```", out.indexOf("```sql") + 3) + 3);
  assert.ok(!fence.includes("## Attachments"), "attachments heading must not be inside the fence");
  assert.ok(!fence.includes("_attachments/"), "attachment links must not be inside the fence");
  assert.ok(out.indexOf("## Attachments") > out.indexOf("```sql"), "attachments section follows the fence");
  assert.match(out, /## Attachments\n\n- \[a\.xlsx\]\(_attachments\/a\.xlsx\)/);
});

test("scope thorough: a line with several links (attachment cross-links) is peeled out of the fence", async () => {
  const md = `Notes\n\n---\n\n${SQL}\n\n[a.xlsx](#attachments) [b.pdf](#attachments)`;
  const out = await detectCodeLanguages(md, { scope: "thorough", confidence: 0.2 });
  assert.match(out, /```sql\n/);
  const fence = out.slice(out.indexOf("```sql"), out.indexOf("```", out.indexOf("```sql") + 3) + 3);
  assert.ok(!fence.includes("#attachments"), "link line must not be inside the fence");
  assert.ok(out.includes("[a.xlsx](#attachments) [b.pdf](#attachments)"), "link line stays in the output");
});

test("tidyProseEntities: single &nbsp; becomes a plain space in prose, runs and fences stay", () => {
  const md = [
    "Check path&nbsp;*C:\\\\WINDOWS*&nbsp;to see", // singles → spaces
    "Hide&nbsp;&nbsp;&nbsp;Copy Code", // run → kept (alignment)
    "&nbsp;&nbsp;- list indent marker", // leading run → kept (not a code block)
    "```",
    "code&nbsp;&nbsp;with&nbsp;alignment", // inside fence → untouched by tidy
    "```",
  ].join("\n");
  const out = tidyProseEntities(md);
  assert.ok(out.includes("Check path *C:\\\\WINDOWS* to see"), `singles translated:\n${out}`);
  assert.ok(out.includes("Hide&nbsp;&nbsp;&nbsp;Copy Code"), "runs kept");
  assert.ok(out.includes("&nbsp;&nbsp;- list indent"), "leading indent kept");
  assert.ok(out.includes("code&nbsp;&nbsp;with&nbsp;alignment"), "fence content untouched");
  assert.equal(tidyProseEntities("no entities here"), "no entities here");
});

test("markdown is never tagged by default (converter TO markdown); exclude:[] re-enables it", async () => {
  const mdSample = "# Title\n\nSome **bold** text with a [link](http://example.com).\n\n- item one\n- item two";
  const md = "```\n" + mdSample + "\n```";
  const def = await detectCodeLanguages(md, { scope: "marked" });
  assert.match(def, /^```\n/, "markdown stays untagged by default");
  const on = await detectCodeLanguages(md, { scope: "marked", exclude: [], confidence: 0.1 });
  assert.match(on, /^```markdown\n/, "re-enabled via exclude: []");
});

test("an image-only block is not treated as code in aggressive scope", async () => {
  const md = "Notes\n\n![](_images/A_2.jpg)\n![](_images/A_3.jpg)\n![](_images/A_4.jpg)\n![](_images/A_5.jpg)";
  const out = await detectCodeLanguages(md, { scope: "aggressive" });
  assert.equal(out, md, "image embeds stay a plain paragraph");
});

test("custom exclude list suppresses a language tag", async () => {
  const md = "```\n" + SQL + "\n```";
  const out = await detectCodeLanguages(md, { scope: "marked", exclude: ["sql"] });
  assert.match(out, /^```\n/, "excluded language stays untagged");
});

test("image-only block with parens in the URL is not absorbed into a code run", async () => {
  // Graph resource URLs contain users('…') — parens inside the link target
  const md = [
    SQL,
    "",
    "![](https://graph.microsoft.com/v1.0/users('a@b.sk')/onenote/resources/0-X!1-ABC!4507/$value)",
    "",
    "trailing prose paragraph that is clearly not code at all.",
  ].join("\n");
  const out = await detectCodeLanguages(md, { scope: "aggressive" });
  const fenceEnd = out.indexOf("```", out.indexOf("```") + 3);
  const imgPos = out.indexOf("![](https://");
  assert.ok(fenceEnd !== -1 && imgPos > fenceEnd, `image must stay outside the fence:\n${out}`);
  assert.doesNotMatch(out.slice(out.indexOf("```"), fenceEnd), /!\[/);
});

test("image-only detection handles parens in link targets (unit)", async () => {
  const out = await detectCodeLanguages(
    "![](https://graph.microsoft.com/v1.0/users('a@b.sk')/resources/x/$value)",
    { scope: "aggressive", confidence: 0.01, exclude: [] },
  );
  assert.equal(out.trim(), "![](https://graph.microsoft.com/v1.0/users('a@b.sk')/resources/x/$value)");
});

test("scope marked tags a fence whose first line is a dangling header, prose around it untouched", async () => {
  const md = `Note the following snippet:\n\n\`\`\`\nfunction convert_from_to_fnc (\n   i_from in varchar2;\n   ) return number\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "marked", confidence: 0 });
  assert.match(out, /^Note the following snippet:\n\n```\w*\nfunction convert_from_to_fnc \(/);
});

test("scope thorough skips raw web-paste regions but still fences real code in the same segment", async () => {
  const md = [
    "Intro prose",
    "",
    "---",
    "",
    "<!-- onenote-web-paste: https://example.com -->",
    '<div><p><span style="color:maroon">EXEC</span> sp_configure <span style="color:red">1</span></p></div>',
    "<!-- /onenote-web-paste -->",
    "",
    "---",
    "",
    SQL,
  ].join("\n");
  const out = await detectCodeLanguages(md, { scope: "thorough" });
  assert.match(out, /```sql\n/, "real code chunk still fenced");
  assert.ok(out.includes("<!-- onenote-web-paste: https://example.com -->"), "marker kept");
  assert.ok(out.includes('<span style="color:maroon">EXEC</span>'), "raw paste kept verbatim");
  assert.doesNotMatch(out, /```dm|```html/, "paste not fenced as code");
  // marked scope never touches plain text anyway
  const outMarked = await detectCodeLanguages(md, { scope: "marked" });
  assert.equal(outMarked, md);
});

test("tidyProseEntities keeps &nbsp; inside web-paste regions, converts single ones in prose", () => {
  const md = [
    "plain&nbsp;prose&nbsp;&nbsp;run",
    "",
    "<!-- onenote-web-paste: https://example.com -->",
    '<div><span>a&nbsp;b&nbsp;&nbsp;c</span></div>',
    "<!-- /onenote-web-paste -->",
  ].join("\n");
  const out = tidyProseEntities(md);
  assert.ok(out.startsWith("plain prose&nbsp;&nbsp;run"), `prose tidied:\n${out}`);
  assert.ok(out.includes("a&nbsp;b&nbsp;&nbsp;c"), `paste region untouched:\n${out}`);
});
