import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { loadConfigFile } from "../src/config.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

async function tempDir(t: import("node:test").TestContext): Promise<string> {
  const dir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/cfg-"));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

test("a full settings file parses into the config", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "my-settings.json");
  await fs.writeFile(
    file,
    JSON.stringify({
      notebook: "Work",
      outDir: "./export",
      clientId: "abc",
      sections: ["General", "s-2"],
      frontmatter: false,
      linkStyle: "wikilinks",
      highlightStyle: "color",
      onConflict: "rename",
      dryRun: true,
      all: true,
      noteNameAsTitle: false,
      importYamlProperties: false,
    }),
  );
  const { config, warnings } = await loadConfigFile(file, true);
  assert.deepEqual(warnings, []);
  assert.deepEqual(config, {
    notebook: "Work",
    outDir: "./export",
    clientId: "abc",
    sections: ["General", "s-2"],
    frontmatter: false,
    linkStyle: "wikilinks",
    highlightStyle: "color",
    onConflict: "rename",
    dryRun: true,
    all: true,
    noteNameAsTitle: false,
    importYamlProperties: false,
  });
});

test("a missing default-path file is not an error; a missing explicit path is", async (t) => {
  const dir = await tempDir(t);
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const missing = await loadConfigFile();
    assert.deepEqual(missing, { config: {}, warnings: [] });
  } finally {
    process.chdir(cwd);
  }
  await assert.rejects(loadConfigFile(path.join(dir, "nope.json"), true), /Cannot read config file/);
});

test("unknown keys and wrong-typed values produce warnings and are ignored", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "cfg.json");
  await fs.writeFile(
    file,
    JSON.stringify({
      linkStyle: "wiki", // not a valid enum value
      frontmatter: "yes", // not a boolean
      sections: "General", // not an array
      highlightStyle: "color", // valid
      typoKey: 1, // unknown
    }),
  );
  const { config, warnings } = await loadConfigFile(file, true);
  assert.deepEqual(config, { highlightStyle: "color" });
  assert.equal(warnings.length, 4);
  assert.ok(warnings.some((w) => w.includes('"linkStyle" must be one of relative | wikilinks')));
  assert.ok(warnings.some((w) => w.includes('"frontmatter" must be a boolean')));
  assert.ok(warnings.some((w) => w.includes('"sections" must be an array of strings')));
  assert.ok(warnings.some((w) => w.includes('unknown setting "typoKey"')));
});

test("invalid JSON and non-object roots throw", async (t) => {
  const dir = await tempDir(t);
  const bad = path.join(dir, "bad.json");
  await fs.writeFile(bad, "{ not json");
  await assert.rejects(loadConfigFile(bad, true), /Invalid JSON in config file/);
  const arr = path.join(dir, "arr.json");
  await fs.writeFile(arr, "[1, 2]");
  await assert.rejects(loadConfigFile(arr, true), /must contain a JSON object/);
});

test("code-language settings parse and validate", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(
    file,
    JSON.stringify({ codeLanguageDetection: "aggressive", codeLanguageConfidence: 0.5 }),
  );
  const { config, warnings } = await loadConfigFile(file, true);
  assert.deepEqual(warnings, []);
  assert.equal(config.codeLanguageDetection, "aggressive");
  assert.equal(config.codeLanguageConfidence, 0.5);
});

test("invalid code-language settings warn and are ignored", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(
    file,
    JSON.stringify({ codeLanguageDetection: "sometimes", codeLanguageConfidence: 1.5 }),
  );
  const { config, warnings } = await loadConfigFile(file, true);
  assert.equal(config.codeLanguageDetection, undefined);
  assert.equal(config.codeLanguageConfidence, undefined);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /codeLanguageDetection/);
  assert.match(warnings[1], /codeLanguageConfidence/);
});

test("codeLanguageExclude parses as a string array and warns otherwise", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(file, JSON.stringify({ codeLanguageExclude: ["sql", "markdown"] }));
  const ok = await loadConfigFile(file, true);
  assert.deepEqual(ok.config.codeLanguageExclude, ["sql", "markdown"]);
  assert.deepEqual(ok.warnings, []);
  await fs.writeFile(file, JSON.stringify({ codeLanguageExclude: "sql" }));
  const bad = await loadConfigFile(file, true);
  assert.equal(bad.config.codeLanguageExclude, undefined);
  assert.equal(bad.warnings.length, 1);
});

test("legacy flat debugSource still works but warns it moved", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  for (const [raw, expected] of [[true, true], [1, true], [false, false], [0, false]] as const) {
    await fs.writeFile(file, JSON.stringify({ debugSource: raw }));
    const { config, warnings } = await loadConfigFile(file, true);
    assert.equal(config.debugSource, expected);
    assert.ok(warnings.some((w) => w.includes('"debugSource" moved') && w.includes("saveSourceHtmlFiles")));
  }
  await fs.writeFile(file, JSON.stringify({ debugSource: "yes" }));
  const bad = await loadConfigFile(file, true);
  assert.equal(bad.config.debugSource, undefined);
  assert.ok(bad.warnings.some((w) => w.includes("boolean or 1/0")));
});

test("grouped schema: all groups parse into the flat config", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(file, JSON.stringify({
    auth: { clientId: "abc-123" },
    export: { notebook: "Work", all: true, outDir: "./e", sections: ["A", "B"], onConflict: "rename", dryRun: true },
    format: {
      frontmatter: false, noteNameAsTitle: false, importYamlProperties: false,
      linkStyle: "wikilinks", highlightStyle: "color", codeLanguageDetection: "aggressive",
      codeLanguageConfidence: 0.5, codeLanguageExclude: ["markdown", "sql"],
    },
    debug: { saveSourceHtmlFiles: 1 },
    convert: { outToSourceParent: true, downloadResources: false },
  }));
  const { config, warnings } = await loadConfigFile(file, true);
  assert.deepEqual(warnings, []);
  assert.deepEqual(config, {
    clientId: "abc-123",
    notebook: "Work", all: true, outDir: "./e", sections: ["A", "B"], onConflict: "rename", dryRun: true,
    frontmatter: false, noteNameAsTitle: false, importYamlProperties: false,
    linkStyle: "wikilinks", highlightStyle: "color", codeLanguageDetection: "aggressive",
    codeLanguageConfidence: 0.5, codeLanguageExclude: ["markdown", "sql"],
    debugSource: true,
    outToSourceParent: true,
    downloadResources: false,
  });
});

test("grouped schema: bad group, unknown inner key, wrong inner type warn", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(file, JSON.stringify({
    debug: { saveSourceHtmlFiles: true, nope: 1 },
    convert: "yes",
    nosuchgroup: { a: 1 },
    format: { frontmatter: "yes" },
  }));
  const { config, warnings } = await loadConfigFile(file, true);
  assert.equal(config.debugSource, true);
  assert.equal(config.frontmatter, undefined);
  assert.ok(warnings.some((w) => w.includes('unknown setting "debug.nope"')));
  assert.ok(warnings.some((w) => w.includes('"convert" must be an object')));
  assert.ok(warnings.some((w) => w.includes('unknown setting "nosuchgroup"')));
  assert.ok(warnings.some((w) => w.includes('"format.frontmatter" must be a boolean')));
});

test("grouped key wins over the same legacy flat key (and warns)", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(file, JSON.stringify({ debugSource: false, debug: { saveSourceHtmlFiles: true } }));
  const { config, warnings } = await loadConfigFile(file, true);
  assert.equal(config.debugSource, true);
  assert.ok(warnings.some((w) => w.includes('"debugSource" moved')));
});

test("convert.downloadResources is a boolean key (warns otherwise)", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "s.json");
  await fs.writeFile(file, JSON.stringify({ convert: { downloadResources: false } }));
  const { config: ok, warnings: w1 } = await loadConfigFile(file, true);
  assert.equal(ok.downloadResources, false);
  assert.deepEqual(w1, []);
  await fs.writeFile(file, JSON.stringify({ convert: { downloadResources: "yes" } }));
  const { config: bad, warnings: w2 } = await loadConfigFile(file, true);
  assert.equal(bad.downloadResources, undefined);
  assert.ok(w2.some((w) => w.includes("convert.downloadResources")));
});

test("outToSourceParent is a boolean key (warns otherwise)", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cfg-"));
  const file = path.join(dir, "c.json");
  await fs.writeFile(file, JSON.stringify({ outToSourceParent: true }));
  const ok = await loadConfigFile(file, true);
  assert.equal(ok.config.outToSourceParent, true);
  await fs.writeFile(file, JSON.stringify({ outToSourceParent: "yes" }));
  const bad = await loadConfigFile(file, true);
  assert.equal(bad.config.outToSourceParent, undefined);
  assert.ok(bad.warnings.some((w) => w.includes("outToSourceParent")));
  await fs.rm(dir, { recursive: true, force: true });
});
