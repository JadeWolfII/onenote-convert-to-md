import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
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
