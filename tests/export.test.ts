import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportNotebook } from "../src/export.ts";
import type { OneNoteApi } from "../src/graph/client.ts";
import type { Notebook, PageMeta, Section, SectionGroup } from "../src/model.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const R1 = "https://graph.example/onenote/resources/r1/content"; // png bytes, octet-stream
const R2 = "https://graph.example/onenote/resources/r2/$value"; // pdf bytes, named via data-attachment
const R3 = "https://graph.example/onenote/resources/r3/$value"; // another pdf, same data-attachment name
const R4 = "https://graph.example/onenote/resources/r4/$value"; // json bytes, octet-stream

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
      { id: "p-3", title: "Plex problem (draft)" }, // spaces + parens → %20/%28/%29 in md links
      { id: "p-5", title: "Guide", level: 0 }, // has subpages → folder + same-named md
      { id: "p-6", title: "Step one", level: 1 },
      { id: "p-7", title: "Deep", level: 2 }, // nested two levels
    ],
    "s-2": [{ id: "p-4", title: "" }], // empty title → Untitled
  };
  const html: Record<string, string> = {
    "p-1": `<h1>Meeting</h1><p>Discussed <b>roadmap</b>.</p><p><img src="${R1}" alt="chart"/></p><p>See <object data-attachment="report.pdf" type="application/pdf" data="${R2}"/></p>`,
    "p-2": `<p>no images</p><p>Also <object data-attachment="report.pdf" type="application/pdf" data="${R3}"/></p>`, // same name → page suffix
    "p-3": `<p>plex</p><img src="${R1}" alt="shot"/><p><object data-attachment="data.json" type="application/json" data="${R4}"/></p>`,
    "p-4": `<p>untitled page</p><img src="${R1}" alt="chart"/>`,
    "p-5": `<p>intro</p>`,
    "p-6": `<p>step</p>`,
    "p-7": `<p>deep</p>`,
  };
  const resources = new Map<string, Buffer>([
    [R1, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])],
    [R2, Buffer.from("%PDF-1.4 fake one")],
    [R3, Buffer.from("%PDF-1.4 fake two")],
    [R4, Buffer.from('{"a": 1}')],
  ]);
  return {
    resources,
    listNotebooks: async () => notebooks,
    listSections: async () => sections,
    listSectionGroups: async (): Promise<SectionGroup[]> => [],
    listChildSectionGroups: async (): Promise<SectionGroup[]> => [],
    listSectionsInGroup: async (): Promise<Section[]> => [],
    listPages: async (sectionId: string) => pages[sectionId] ?? [],
    getPageHtml: async (pageId: string) => html[pageId] ?? "",
    fetchResource: async (url: string) => {
      const data = resources.get(url);
      if (!data) throw new Error(`no such resource: ${url}`);
      // Graph often answers octet-stream — extension must be sniffed.
      return { data, contentType: "application/octet-stream" };
    },
  };
}

test("exportNotebook builds the expected tree with _images/_attachments per section", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const api = makeApi();
  const result = await exportNotebook(api, { notebook: "work notes", outDir }); // by name, case-insensitive

  const nbDir = path.join(outDir, "Work Notes");
  assert.equal(result.notebookDir, nbDir);
  assert.equal(result.pages, 7);
  assert.equal(result.images, 3); // r1 in p-1, p-3 and p-4
  assert.equal(result.attachments, 3); // r2, r3 (both "report.pdf") and r4 (data.json)

  const tree = await fs.readdir(nbDir, { recursive: true });
  const files = tree.map(String).sort();
  assert.deepEqual(files, [
    "Projects",
    "Projects-2",
    "Projects-2/Untitled.md",
    "Projects-2/_images",
    "Projects-2/_images/Untitled_1.png",
    "Projects/Guide", // page with subpages → folder
    "Projects/Guide/Guide.md", // same-named md inside
    "Projects/Guide/Step one",
    "Projects/Guide/Step one/Deep.md",
    "Projects/Guide/Step one/Step one.md",
    "Projects/Meeting notes-2.md",
    "Projects/Meeting notes.md",
    "Projects/Plex problem (draft).md",
    "Projects/_attachments",
    "Projects/_attachments/data.json", // name from data-attachment, not .bin
    "Projects/_attachments/report.pdf",
    "Projects/_attachments/report_Meeting notes-2.pdf", // clash → abbreviated page name
    "Projects/_images",
    "Projects/_images/Meeting notes_1.png", // real ext sniffed, not .bin
    "Projects/_images/Plex problem (draft)_1.png",
  ]);

  assert.equal(
    await fs.readFile(path.join(nbDir, "Projects", "Guide", "Guide.md"), "utf8"),
    "# Guide\n\nintro\n",
  );
  assert.equal(
    await fs.readFile(path.join(nbDir, "Projects", "Guide", "Step one", "Step one.md"), "utf8"),
    "# Step one\n\nstep\n",
  );
  assert.equal(
    await fs.readFile(path.join(nbDir, "Projects", "Guide", "Step one", "Deep.md"), "utf8"),
    "# Deep\n\ndeep\n",
  );

  const page1 = await fs.readFile(path.join(nbDir, "Projects", "Meeting notes.md"), "utf8");
  assert.equal(
    page1,
    "# Meeting\n\nDiscussed **roadmap**.\n\n![chart](_images/Meeting%20notes_1.png)\n\nSee [report.pdf](#attachments)\n\n## Attachments\n\n- [report.pdf](_attachments/report.pdf)\n",
  );

  const page2 = await fs.readFile(path.join(nbDir, "Projects", "Meeting notes-2.md"), "utf8");
  assert.equal(
    page2,
    "# Meeting notes\n\nno images\n\nAlso [report.pdf](#attachments)\n\n## Attachments\n\n- [report.pdf](_attachments/report_Meeting%20notes-2.pdf)\n",
  );

  const page3 = await fs.readFile(path.join(nbDir, "Projects", "Plex problem (draft).md"), "utf8");
  assert.equal(
    page3,
    "# Plex problem (draft)\n\nplex\n\n![shot](_images/Plex%20problem%20%28draft%29_1.png)\n\n## Attachments\n\n- [data.json](_attachments/data.json)\n",
  );

  const image = await fs.readFile(path.join(nbDir, "Projects", "_images", "Meeting notes_1.png"));
  assert.deepEqual([...image], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
});

test("a page that fails to export is skipped with a warning, its subpages still export", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const api = makeApi();
  const origGet = api.getPageHtml;
  api.getPageHtml = async (id: string) => {
    if (id === "p-5") throw new Error("Graph request failed: 429 Too Many Requests");
    return origGet(id);
  };
  const warnings: string[] = [];
  const result = await exportNotebook(api, {
    notebook: "Work Notes",
    outDir,
    log: (m) => warnings.push(m),
  });

  assert.equal(result.errors, 1);
  assert.equal(result.pages, 6); // p-5 failed, the other 6 exported
  assert.ok(warnings.some((w) => w.includes("could not export page") && w.includes("Guide")));
  // children of the failed page are still exported into its folder
  const guideStep = await fs.readFile(
    path.join(outDir, "Work Notes", "Projects", "Guide", "Step one", "Step one.md"),
    "utf8",
  );
  assert.equal(guideStep, "# Step one\n\nstep\n");
  // the failed page itself has no .md
  await assert.rejects(
    fs.stat(path.join(outDir, "Work Notes", "Projects", "Guide", "Guide.md")),
  );
});

test("section groups nest as folders and are walked recursively; same section name in different dirs is fine", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const api = makeApi();
  // Group "Archive" contains a section also named "Projects" (same name as a
  // root section, but a different dir → no dedupe suffix) and a nested group.
  const groups: Record<string, SectionGroup[]> = {
    root: [
      { id: "g-1", displayName: "Archive" },
      { id: "g-2", displayName: "Archive" }, // duplicate group name → deduped
    ],
    "g-1": [{ id: "g-3", displayName: "Old" }],
    "g-2": [],
    "g-3": [],
  };
  const groupSections: Record<string, Section[]> = {
    "g-1": [{ id: "s-g1", displayName: "Projects" }],
    "g-2": [{ id: "s-g2", displayName: "Legacy" }],
    "g-3": [{ id: "s-g3", displayName: "Deep section" }],
  };
  const groupPages: Record<string, PageMeta[]> = {
    "s-g1": [{ id: "p-g1", title: "Grouped page", createdDateTime: "2020-01-01T00:00:00Z" }],
    "s-g2": [{ id: "p-g2", title: "Legacy page" }],
    "s-g3": [{ id: "p-g3", title: "Deep page" }],
  };
  const groupHtml: Record<string, string> = {
    "p-g1": "<p>grouped</p>",
    "p-g2": "<p>legacy</p>",
    "p-g3": "<p>deep</p>",
  };
  api.listSectionGroups = async () => groups.root;
  api.listChildSectionGroups = async (gid: string) => groups[gid] ?? [];
  api.listSectionsInGroup = async (gid: string) => groupSections[gid] ?? [];
  const origPages = api.listPages;
  api.listPages = async (sid: string) => groupPages[sid] ?? (await origPages(sid));
  const origHtml = api.getPageHtml;
  api.getPageHtml = async (pid: string) => groupHtml[pid] ?? (await origHtml(pid));

  const result = await exportNotebook(api, { notebook: "Work Notes", outDir });
  assert.equal(result.pages, 7 + 3);

  const nbDir = path.join(outDir, "Work Notes");
  const tree = (await fs.readdir(nbDir, { recursive: true })).map(String).sort();
  for (const expected of [
    "Archive/Projects/Grouped page.md",
    "Archive/Old/Deep section/Deep page.md",
    "Archive-2/Legacy/Legacy page.md", // duplicate group name deduped per dir
    "Projects/Meeting notes.md", // root sections unchanged
  ]) {
    assert.ok(tree.includes(expected), `expected ${expected} in ${tree.join(", ")}`);
  }
  assert.equal(
    await fs.readFile(path.join(nbDir, "Archive", "Projects", "Grouped page.md"), "utf8"),
    "# Grouped page\n\ngrouped\n",
  );
});

test("sections option filters sections by id or name, incl. inside groups", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const api = makeApi();
  api.listSectionGroups = async () => [{ id: "g-2", displayName: "Archive" }];
  api.listSectionsInGroup = async (gid: string) =>
    gid === "g-2" ? [{ id: "s-g2", displayName: "Legacy" }] : [];
  const origPages = api.listPages;
  api.listPages = async (sid: string) =>
    sid === "s-g2" ? [{ id: "p-g2", title: "Legacy page" }] : await origPages(sid);
  const origHtml = api.getPageHtml;
  api.getPageHtml = async (pid: string) => (pid === "p-g2" ? "<p>legacy</p>" : await origHtml(pid));

  const result = await exportNotebook(api, {
    notebook: "Work Notes",
    outDir,
    sections: ["s-2", "legacy"], // by id and by name (case-insensitive)
  });
  assert.equal(result.pages, 2); // only Untitled (s-2) + Legacy page

  const tree = (await fs.readdir(path.join(outDir, "Work Notes"), { recursive: true })).map(String).sort();
  assert.deepEqual(tree, [
    "Archive",
    "Archive/Legacy",
    "Archive/Legacy/Legacy page.md",
    "Projects",
    "Projects/Untitled.md",
    "Projects/_images",
    "Projects/_images/Untitled_1.png", // s-2's page has an image
  ]);
});

test("exportNotebook rejects an unknown notebook and lists available ones", async () => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  await fs.rm(outDir, { recursive: true, force: true });
  await assert.rejects(
    exportNotebook(makeApi(), { notebook: "nope", outDir }),
    /Notebook not found: nope\. Available notebooks: Work Notes/,
  );
});
