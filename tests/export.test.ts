import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportNotebook } from "../src/export.ts";
import type { OneNoteApi } from "../src/graph/client.ts";
import type { Notebook, PageMeta, Section } from "../src/model.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function makeApi(): OneNoteApi & { resources: Map<string, Buffer> } {
  const notebooks: Notebook[] = [{ id: "nb-1", displayName: "Work Notes" }];
  const sections: Section[] = [
    { id: "s-1", displayName: "Projects" },
    { id: "s-2", displayName: "Projects" }, // duplicate name → deduped dir
  ];
  const pages: Record<string, PageMeta[]> = {
    "s-1": [
      { id: "p-1", title: "Meeting: notes" }, // illegal chars + dedupe below
      { id: "p-2", title: "Meeting notes" },
      { id: "p-3", title: "Meeting notes" },
    ],
    "s-2": [{ id: "p-4", title: "" }], // empty title → Untitled
  };
  const html: Record<string, string> = {
    "p-1": `<h1>Meeting</h1><p>Discussed <b>roadmap</b>.</p><p><img src="https://graph.example/resources/r1/content" alt="chart"/></p>`,
    "p-2": `<p>no images</p>`,
    "p-3": `<p>dup title</p>`,
    "p-4": `<p>untitled page</p><img src="https://graph.example/resources/r1/content" alt="chart"/>`,
  };
  const resources = new Map<string, Buffer>([
    ["https://graph.example/resources/r1/content", Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  ]);
  return {
    resources,
    listNotebooks: async () => notebooks,
    listSections: async () => sections,
    listPages: async (sectionId: string) => pages[sectionId] ?? [],
    getPageHtml: async (pageId: string) => html[pageId] ?? "",
    fetchResource: async (url: string) => {
      const data = resources.get(url);
      if (!data) throw new Error(`no such resource: ${url}`);
      return { data, contentType: "image/png" };
    },
  };
}

test("exportNotebook builds the expected Markdown tree with attachments", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const api = makeApi();
  const result = await exportNotebook(api, { notebook: "work notes", outDir }); // by name, case-insensitive

  const nbDir = path.join(outDir, "Work Notes");
  assert.equal(result.notebookDir, nbDir);
  assert.equal(result.pages, 4);
  assert.equal(result.attachments, 1); // same image downloaded once (deduped by content)

  const tree = await fs.readdir(nbDir, { recursive: true });
  const files = tree.map(String).sort();
  assert.deepEqual(files, [
    "Projects",
    "Projects-2",
    "Projects-2/Untitled.md",
    "Projects/Meeting notes-2.md",
    "Projects/Meeting notes-3.md",
    "Projects/Meeting notes.md",
    "attachments",
    "attachments/image-1.png",
  ]);

  const page1 = await fs.readFile(path.join(nbDir, "Projects", "Meeting notes.md"), "utf8");
  assert.equal(page1, "# Meeting\n\nDiscussed **roadmap**.\n\n![chart](attachments/image-1.png)\n");

  const attachment = await fs.readFile(path.join(nbDir, "attachments", "image-1.png"));
  assert.deepEqual([...attachment], [0x89, 0x50, 0x4e, 0x47]);
});

test("exportNotebook rejects an unknown notebook and lists available ones", async () => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  await fs.rm(outDir, { recursive: true, force: true });
  await assert.rejects(
    exportNotebook(makeApi(), { notebook: "nope", outDir }),
    /Notebook not found: nope\. Available notebooks: Work Notes/,
  );
});
