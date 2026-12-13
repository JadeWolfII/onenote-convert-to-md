import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveConflict } from "../src/resources.ts";

// --- resolveConflict unit tests -------------------------------------------

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0); // fixed reference mtime

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conflict-"));
  const file = path.join(dir, "Page.md");
  fs.writeFileSync(file, "old content");
  fs.utimesSync(file, new Date(T0), new Date(T0)); // existing file mtime = T0
  return { dir, file };
}

test('resolveConflict "skip" returns null for an existing file, the path otherwise', () => {
  const { file } = setup();
  assert.equal(resolveConflict(file, "skip"), null);
  assert.equal(resolveConflict(file + ".new", "skip"), file + ".new");
});

test('resolveConflict "overwrite" always returns the path', () => {
  const { file } = setup();
  assert.equal(resolveConflict(file, "overwrite"), file);
  assert.equal(resolveConflict(file + ".new", "overwrite"), file + ".new");
});

test('resolveConflict "rename" picks the first free <stem>-<n><ext> variant', () => {
  const { dir, file } = setup();
  fs.writeFileSync(path.join(dir, "Page-2.md"), "x");
  assert.equal(resolveConflict(file, "rename"), path.join(dir, "Page-3.md"));
});

test('resolveConflict "update" overwrites only when the source is strictly newer', () => {
  const { file } = setup();
  assert.equal(resolveConflict(file, "update", T0 + 1000), file, "newer source → overwrite");
  assert.equal(resolveConflict(file, "update", T0), null, "equal mtime → skip (cp -u)");
  assert.equal(resolveConflict(file, "update", T0 - 1000), null, "older source → skip");
  assert.equal(resolveConflict(file, "update"), null, "no source timestamp → conservative skip");
  assert.equal(resolveConflict(file + ".new", "update", T0 - 1000), file + ".new", "missing target → write regardless");
});

// --- config validation -------------------------------------------------------

test("settings file accepts onConflict \"update\" and still rejects unknown values", async () => {
  const { loadConfigFile } = await import("../src/config.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conflict-cfg-"));
  const good = path.join(dir, "good.json");
  fs.writeFileSync(good, JSON.stringify({ export: { onConflict: "update" } }));
  const { config, warnings } = await loadConfigFile(good, true);
  assert.equal(config.onConflict, "update");
  assert.equal(warnings.length, 0);

  const bad = path.join(dir, "bad.json");
  fs.writeFileSync(bad, JSON.stringify({ export: { onConflict: "sometimes" } }));
  const res = await loadConfigFile(bad, true);
  assert.ok(res.warnings.some((w) => w.includes('"export.onConflict" must be one of skip | overwrite | rename | update')));
});

// --- export integration (Graph lastModifiedDateTime as source timestamp) -----

test('export onConflict "update" overwrites only when the page is newer than the existing file', async (t) => {
  const { exportNotebook } = await import("../src/export.ts");
  const type = await import("../src/export.ts");
  void type;
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "conflict-export-"));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));

  let modified = "2026-01-01T10:00:00Z";
  let html = "<p>version one</p>";
  const api = {
    listNotebooks: async () => [{ id: "nb-1", displayName: "NB" }],
    listSections: async () => [{ id: "s-1", displayName: "Sec" }],
    listSectionGroups: async () => [],
    listChildSectionGroups: async () => [],
    listSectionsInGroup: async () => [],
    listPages: async () => [{ id: "p-1", title: "Note", lastModifiedDateTime: modified }],
    getPageHtml: async () => html,
    fetchResource: async () => {
      throw new Error("no resources in this test");
    },
  };
  const file = path.join(outDir, "NB", "Sec", "Note.md");
  const opts = { notebook: "NB", outDir, onConflict: "update" as const };

  await exportNotebook(api as never, { notebook: "NB", outDir });
  assert.ok(fs.existsSync(file));

  // existing file made NEWER than the page's lastModifiedDateTime → skipped
  const future = new Date(Date.UTC(2030, 0, 1));
  fs.utimesSync(file, future, future);
  html = "<p>version two</p>";
  let r = await exportNotebook(api as never, opts);
  assert.equal(r.skipped, 1);
  assert.ok(fs.readFileSync(file, "utf8").includes("version one"), "older source must not overwrite");

  // page's lastModifiedDateTime now newer than the file → overwritten
  modified = "2031-01-01T10:00:00Z";
  r = await exportNotebook(api as never, opts);
  assert.equal(r.skipped, 0);
  assert.ok(fs.readFileSync(file, "utf8").includes("version two"), "newer source must overwrite");
});
