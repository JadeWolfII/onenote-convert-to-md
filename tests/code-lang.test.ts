import { test } from "node:test";
import assert from "node:assert/strict";
import { detectCodeLanguages, fenceTag, sqlDialect } from "../src/code-lang.ts";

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

test("scope blocks tags a bare SQL fence", async () => {
  const md = `# Demo\n\n\`\`\`\n${SQL}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.match(out, /```sql\n/);
  assert.ok(out.includes(SQL));
});

test("scope blocks tags Python and C# fences", async () => {
  // separate snippets have prose between them (adjacent fences merge by design)
  const md = `\`\`\`\n${PYTHON}\n\`\`\`\n\nSome text between the snippets.\n\n\`\`\`\n${CSHARP}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.match(out, /```python\n/);
  assert.match(out, /```csharp\n/);
});

test("an already-tagged fence is left alone", async () => {
  const md = `\`\`\`python\n${PYTHON}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.equal(out, md);
});

test("scope off returns the input unchanged", async () => {
  const md = `\`\`\`\n${SQL}\n\`\`\``;
  assert.equal(await detectCodeLanguages(md, { scope: "off" }), md);
});

test("prose is not tagged in blocks scope", async () => {
  const md = `Some text\n\n${PROSE}`;
  assert.equal(await detectCodeLanguages(md, { scope: "blocks" }), md);
});

test("prose is not tagged in all scope either (below confidence)", async () => {
  const md = `Some text\n\n${PROSE}`;
  assert.equal(await detectCodeLanguages(md, { scope: "all" }), md);
});

test("scope all fences code pasted as a plain paragraph", async () => {
  const md = `Notes\n\n${SQL}`;
  const out = await detectCodeLanguages(md, { scope: "all" });
  assert.match(out, /```sql\n/);
});

test("a too-high confidence threshold leaves fences untagged", async () => {
  const md = `\`\`\`\n${SQL}\n\`\`\``;
  const out = await detectCodeLanguages(md, { scope: "blocks", confidence: 0.99 });
  assert.equal(out, md);
});

test("tiny snippets are left untagged (no guessing on short input)", async () => {
  const md = "```\nx = 1\n```";
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.equal(out, md);
});

test("an indented code run becomes a tagged fence", async () => {
  const indented = SQL.split("\n").map((l) => "    " + l).join("\n");
  const md = `Text\n\n${indented}`;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.match(out, /```sql\n/);
  assert.ok(!out.includes("    SELECT"), "indentation is removed when fencing");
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

test("PL/SQL fence is refined to plsql", async () => {
  const out = await detectCodeLanguages(`\`\`\`\n${PLSQL}\n\`\`\``, { scope: "blocks" });
  assert.match(out, /^```plsql\n/);
});

test("T-SQL fence is refined to tsql", async () => {
  const out = await detectCodeLanguages(`\`\`\`\n${TSQL}\n\`\`\``, { scope: "blocks" });
  assert.match(out, /^```tsql\n/);
});

test("generic SQL stays plain sql", async () => {
  const out = await detectCodeLanguages(`\`\`\`\n${SQL}\n\`\`\``, { scope: "blocks" });
  assert.match(out, /^```sql\n/);
});

test("sqlDialect needs >= 2 signals — a single stray keyword does not flip the tag", () => {
  assert.equal(sqlDialect(PLSQL), "plsql");
  assert.equal(sqlDialect(TSQL), "tsql");
  assert.equal(sqlDialect(SQL), null);
  assert.equal(sqlDialect("select 1; -- := maybe"), null);
});

test("scope all fences plain-pasted code and cleans renderer escapes inside the fence", async () => {
  // the renderer escapes _ and turns alignment spaces into &nbsp; — inject
  // both into the PL/SQL fixture as it would arrive from htmlToMd
  const escaped = PLSQL.replace(/_/g, "\\_").replace(/  +/g, (m) => "&nbsp;".repeat(m.length));
  const md = `Notes\n\n${escaped}`;
  const out = await detectCodeLanguages(md, { scope: "all" });
  assert.match(out, /```plsql\n/);
  const fenced = out.split("```plsql\n")[1];
  assert.ok(!fenced.includes("&nbsp;"), "nbsp markers become plain spaces in the fence");
  assert.ok(!fenced.includes("\\_"), "backslash escapes are undone in the fence");
  assert.ok(fenced.includes("function convert_from_to_fnc ("));
});

test("scope blocks keeps one pasted blob (blank lines + `--` separators inside) as a single fence", async () => {
  const blob = [PLSQL, "--", TSQL].join("\n\n");
  const out = await detectCodeLanguages(`Notes\n\n${blob}`, { scope: "blocks" });
  const fenceCount = (out.match(/```/g) ?? []).length;
  assert.equal(fenceCount, 2, "exactly one fence (open+close)");
  assert.match(out, /^Notes\n\n```(sql|plsql|tsql)\n/); // dialect of a mixed blob may lean either way
  assert.ok(out.includes("--\n\nDeclare @Object"), "separator and blank line stay inside the fence");
  assert.ok(out.includes(PLSQL.split("\n")[0]));
});

test("scope blocks does not extend a code run into following prose", async () => {
  const md = `Notes\n\n${SQL}\n\n${PROSE}`;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.match(out, /```sql\n/);
  assert.ok(out.trimEnd().endsWith(PROSE.split(" ").slice(-5).join(" ")), "prose stays outside the fence");
  assert.equal((out.match(/```/g) ?? []).length, 2);
});

test("adjacent untagged fences separated only by blank/`---`/comment lines merge into one tagged fence", async () => {
  // shape produced by OneNote for one paste split across positioned blocks
  const md = "```\n" + PLSQL + "\n```\n\n```\n--\n```\n\n---\n\n```\n" + TSQL + "\n```";
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.equal((out.match(/```/g) ?? []).length, 2, "one fence only");
  assert.match(out, /^```(sql|plsql|tsql)\n/);
  assert.ok(out.includes("--\n"), "comment separator stays inside the merged fence");
  assert.ok(out.includes("Declare @Object"));
});

test("fences separated by prose are NOT merged", async () => {
  const md = "```\n" + PLSQL + "\n```\n\nSome prose between the snippets.\n\n```\n" + SQL + "\n```";
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.equal((out.match(/```/g) ?? []).length, 4, "two fences stay separate");
  assert.ok(out.includes("Some prose between the snippets."));
});

test("scope blocks treats `---` separator lines as run separators, not prose", async () => {
  const md = `Notes\n\n${SQL}\n\n---\n\n${TSQL}`;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.equal((out.match(/```/g) ?? []).length, 2, "one merged fence");
});

test("scope blocks (default) also fences code pasted as a plain paragraph", async () => {
  const md = `Notes\n\n${SQL}`;
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  assert.match(out, /```sql\n/);
  // and the default (no scope given) behaves the same
  const outDefault = await detectCodeLanguages(md);
  assert.match(outDefault, /```sql\n/);
});

test("markdown is never tagged by default (converter TO markdown); exclude:[] re-enables it", async () => {
  const mdSample = "# Title\n\nSome **bold** text with a [link](http://example.com).\n\n- item one\n- item two";
  const md = "```\n" + mdSample + "\n```";
  const def = await detectCodeLanguages(md, { scope: "blocks" });
  assert.match(def, /^```\n/, "markdown stays untagged by default");
  const on = await detectCodeLanguages(md, { scope: "blocks", exclude: [], confidence: 0.1 });
  assert.match(on, /^```markdown\n/, "re-enabled via exclude: []");
});

test("an image-only block is not treated as code in all scope", async () => {
  const md = "Notes\n\n![](_images/A_2.jpg)\n![](_images/A_3.jpg)\n![](_images/A_4.jpg)\n![](_images/A_5.jpg)";
  const out = await detectCodeLanguages(md, { scope: "all" });
  assert.equal(out, md, "image embeds stay a plain paragraph");
});

test("custom exclude list suppresses a language tag", async () => {
  const md = "```\n" + SQL + "\n```";
  const out = await detectCodeLanguages(md, { scope: "blocks", exclude: ["sql"] });
  assert.match(out, /^```\n/, "excluded language stays untagged");
});

test("image-only block with parens in the URL is not absorbed into a code run", async () => {
  // Graph resource URLs contain users('…') — parens inside the link target
  const md = [
    PYTHON,
    "",
    "![](https://graph.microsoft.com/v1.0/users('a@b.sk')/onenote/resources/0-X!1-ABC!4507/$value)",
    "",
    "trailing prose paragraph that is clearly not code at all.",
  ].join("\n");
  const out = await detectCodeLanguages(md, { scope: "blocks" });
  const fenceEnd = out.indexOf("```", out.indexOf("```") + 3);
  const imgPos = out.indexOf("![](https://");
  assert.ok(fenceEnd !== -1 && imgPos > fenceEnd, `image must stay outside the fence:\n${out}`);
  assert.doesNotMatch(out.slice(out.indexOf("```"), fenceEnd), /!\[/);
});

test("image-only detection handles parens in link targets (unit)", async () => {
  const out = await detectCodeLanguages(
    "![](https://graph.microsoft.com/v1.0/users('a@b.sk')/resources/x/$value)",
    { scope: "all", confidence: 0.01, exclude: [] },
  );
  assert.equal(out.trim(), "![](https://graph.microsoft.com/v1.0/users('a@b.sk')/resources/x/$value)");
});

test("dangling single-line code header (ends with open bracket) joins the following code run", async () => {
  const md = [
    "function convert_from_to_fnc (",
    "",
    "   i_from    in  varchar2,   -- not null",
    "   i_value   in  number;",
    "   ) return number",
  ].join("\n");
  const out = await detectCodeLanguages(md, { scope: "blocks", confidence: 0 });
  assert.match(out, /```\w*\nfunction convert_from_to_fnc \(/, `header must be inside the fence:\n${out}`);
});

test("prose line before a code run stays outside the fence", async () => {
  const md = [
    "Note the following snippet:",
    "",
    "   i_from    in  varchar2,   -- not null",
    "   i_value   in  number;",
    "   ) return number",
  ].join("\n");
  const out = await detectCodeLanguages(md, { scope: "blocks", confidence: 0 });
  assert.match(out, /^Note the following snippet:\n\n```/);
});
