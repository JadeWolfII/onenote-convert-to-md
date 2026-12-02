import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { parseArgs, expandHome } from "../src/args.ts";

test("commands: list/export/default", () => {
  assert.equal(parseArgs(["list"]).command, "list");
  assert.equal(parseArgs(["export"]).command, "export");
  assert.equal(parseArgs([]).command, "export");
});

test("--flag value form", () => {
  const args = parseArgs(["export", "--notebook", "Work", "--out", "./e", "--client-id", "abc", "--all", "--config", "cfg.json"]);
  assert.equal(args.notebook, "Work");
  assert.equal(args.out, "./e");
  assert.equal(args.clientId, "abc");
  assert.equal(args.all, true);
  assert.equal(args.config, "cfg.json");
});

test("--flag=value form", () => {
  const args = parseArgs(["export", "--notebook=Work", "--out=./e", "--client-id=abc", "--config=cfg.json"]);
  assert.equal(args.notebook, "Work");
  assert.equal(args.out, "./e");
  assert.equal(args.clientId, "abc");
  assert.equal(args.config, "cfg.json");
});

test("mixed forms and short flags", () => {
  const args = parseArgs(["-n", "Work", "-o=./e", "--all"]);
  assert.equal(args.notebook, "Work");
  assert.equal(args.out, "./e");
  assert.equal(args.all, true);
});

test("--flag= with empty value is an empty string, not missing", () => {
  const args = parseArgs(["--config="]);
  assert.equal(args.config, "");
});

test("missing value errors", () => {
  assert.throws(() => parseArgs(["--notebook"]), /Missing value for --notebook/);
});

test("unknown argument errors (with = form it names the flag, not the whole token)", () => {
  assert.throws(() => parseArgs(["--bogus=1"]), /Unknown argument: --bogus/);
});

test("-h/--help set the help flag", () => {
  assert.equal(parseArgs(["-h"]).help, true);
  assert.equal(parseArgs(["--help"]).help, true);
  assert.equal(parseArgs([]).help, undefined);
});

test("expandHome expands ~ and ~/… only", () => {
  assert.equal(expandHome("~"), os.homedir());
  assert.equal(expandHome("~/onenote-convert-md.json"), `${os.homedir()}/onenote-convert-md.json`);
  assert.equal(expandHome("./x.json"), "./x.json");
  assert.equal(expandHome("/abs/x.json"), "/abs/x.json");
  assert.equal(expandHome("~other/x"), "~other/x");
});

test("path options expand a leading ~ (both forms)", () => {
  const a = parseArgs(["--config=~/c.json"]);
  assert.equal(a.config, `${os.homedir()}/c.json`);
  const b = parseArgs(["--out", "~/export dir"]);
  assert.equal(b.out, `${os.homedir()}/export dir`);
  // non-path options are not expanded
  const c = parseArgs(["--notebook", "~/x"]);
  assert.equal(c.notebook, "~/x");
});

test("--dry-run and --on-conflict (both forms)", () => {
  const a = parseArgs(["--dry-run", "--on-conflict", "rename"]);
  assert.equal(a.dryRun, true);
  assert.equal(a.onConflict, "rename");
  const b = parseArgs(["--dry-run", "--on-conflict=overwrite"]);
  assert.equal(b.dryRun, true);
  assert.equal(b.onConflict, "overwrite");
  assert.equal(parseArgs([]).dryRun, undefined);
});

test("--sections / --frontmatter / --no-frontmatter / --link-style / --highlight-style", () => {
  const a = parseArgs(["--sections", "General, Archive", "--no-frontmatter", "--link-style=wikilinks", "--highlight-style", "color"]);
  assert.equal(a.sections, "General, Archive");
  assert.equal(a.frontmatter, false);
  assert.equal(a.linkStyle, "wikilinks");
  assert.equal(a.highlightStyle, "color");
  assert.equal(parseArgs(["--frontmatter"]).frontmatter, true);
  assert.equal(parseArgs([]).sections, undefined);
});
