import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportNotebook, exportNotebooks } from "../src/export.ts";
import type { PageProgress } from "../src/export.ts";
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
    ".onenote-export.json", // history file with sha1 per output file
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
    '---\ntitle: "Guide"\n---\n\n# Guide\n\nintro\n',
  );
  assert.equal(
    await fs.readFile(path.join(nbDir, "Projects", "Guide", "Step one", "Step one.md"), "utf8"),
    '---\ntitle: "Step one"\n---\n\n# Step one\n\nstep\n',
  );
  assert.equal(
    await fs.readFile(path.join(nbDir, "Projects", "Guide", "Step one", "Deep.md"), "utf8"),
    '---\ntitle: "Deep"\n---\n\n# Deep\n\ndeep\n',
  );

  const page1 = await fs.readFile(path.join(nbDir, "Projects", "Meeting notes.md"), "utf8");
  assert.equal(
    page1,
    '---\ntitle: "Meeting: notes"\n---\n\n# Meeting\n\nDiscussed **roadmap**.\n\n![chart](_images/Meeting%20notes_1.png)\n\nSee [report.pdf](#attachments)\n\n## Attachments\n\n- [report.pdf](_attachments/report.pdf)\n',
  );

  const page2 = await fs.readFile(path.join(nbDir, "Projects", "Meeting notes-2.md"), "utf8");
  assert.equal(
    page2,
    '---\ntitle: "Meeting notes"\n---\n\n# Meeting notes\n\nno images\n\nAlso [report.pdf](#attachments)\n\n## Attachments\n\n- [report.pdf](_attachments/report_Meeting%20notes-2.pdf)\n',
  );

  const page3 = await fs.readFile(path.join(nbDir, "Projects", "Plex problem (draft).md"), "utf8");
  assert.equal(
    page3,
    '---\ntitle: "Plex problem (draft)"\n---\n\n# Plex problem (draft)\n\nplex\n\n![shot](_images/Plex%20problem%20%28draft%29_1.png)\n\n## Attachments\n\n- [data.json](_attachments/data.json)\n',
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
  assert.equal(guideStep, '---\ntitle: "Step one"\n---\n\n# Step one\n\nstep\n');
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
    '---\ntitle: "Grouped page"\ncreated: "2020-01-01T00:00:00Z"\n---\n\n# Grouped page\n\ngrouped\n',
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
    ".onenote-export.json",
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

// --- step 2: frontmatter + link styles -------------------------------------

const GUID_SRC = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
const GUID_TGT = "9E5FB65A-4920-4945-AFB1-AF58C8AFF650";
const GUID_PARENT = "CCCCCCCC-DDDD-EEEE-FFFF-000000000000";
const GUID_GHOST = "11111111-2222-3333-4444-555555555555";

function makeLinkApi(): OneNoteApi {
  const notebooks: Notebook[] = [{ id: "nb-1", displayName: "Links" }];
  const sections: Section[] = [
    { id: "s-a", displayName: "Alpha" },
    { id: "s-b", displayName: "Beta" },
  ];
  const pages: Record<string, PageMeta[]> = {
    "s-a": [
      {
        id: "p-src",
        title: 'Say "hi" \\ ok',
        createdDateTime: "2024-01-02T03:04:05Z",
        lastModifiedDateTime: "2024-06-07T08:09:10Z",
        oneNoteClientUrl: `onenote:#Source&page-id={${GUID_SRC}}&end`,
      },
    ],
    "s-b": [
      { id: "p-tgt", title: "Target page", oneNoteClientUrl: `onenote:#Target&page-id={${GUID_TGT}}&end` },
      { id: "p-parent", title: "Parent", level: 0, oneNoteClientUrl: `onenote:#Parent&page-id={${GUID_PARENT}}&end` },
      { id: "p-child", title: "Child", level: 1 },
    ],
  };
  const html: Record<string, string> = {
    "p-src":
      `<p>Go to <a href="onenote:#Beta&page-id={${GUID_TGT}}&end">Target page</a> ` +
      `or <a href="onenote:#Beta&page-id={${GUID_TGT}}&end">click here</a>.</p>` +
      `<p><a href="onenote:#Nowhere&page-id={${GUID_GHOST}}&end">Ghost page</a> ` +
      `and <a href="https://example.com/x">web</a>.</p>` +
      `<p>Subpage parent: <a href="onenote:#Beta&page-id={${GUID_PARENT}}&end">Parent</a></p>` +
      `<p><span data-tag="important">flagged</span> <span data-tag="question">huh</span> ` +
      `<span data-tag="important">again</span></p>` +
      `<p data-tag="to-do">a task, not a tag</p>`,
    "p-tgt": `<p>target body</p>`,
    "p-parent": `<p>parent body, <a href="onenote:#Alpha&page-id={${GUID_SRC}}&end">back</a></p>`,
    "p-child": `<p>child body with <span style="background-color:#FFFF00">glow</span></p>`,
  };
  return {
    listNotebooks: async () => notebooks,
    listSections: async () => sections,
    listSectionGroups: async (): Promise<SectionGroup[]> => [],
    listChildSectionGroups: async (): Promise<SectionGroup[]> => [],
    listSectionsInGroup: async (): Promise<Section[]> => [],
    listPages: async (sectionId: string) => pages[sectionId] ?? [],
    getPageHtml: async (pageId: string) => html[pageId] ?? "",
    fetchResource: async () => {
      throw new Error("no resources in this fixture");
    },
  };
}

test("frontmatter carries escaped title, timestamps and note tags; to-do is not a tag", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  await exportNotebook(makeLinkApi(), { notebook: "Links", outDir, sections: ["Alpha"] });
  // sanitizeFilename strips the quote/backslash from the file name; the raw title stays in frontmatter/H1
  const src = await fs.readFile(path.join(outDir, "Links", "Alpha", "Say hi ok.md"), "utf8");
  assert.ok(
    src.startsWith(
      '---\ntitle: "Say \\"hi\\" \\\\ ok"\ncreated: "2024-01-02T03:04:05Z"\nmodified: "2024-06-07T08:09:10Z"\ntags: ["important", "question"]\n---\n\n# Say "hi" \\ ok\n\n',
    ),
    `unexpected frontmatter:\n${src}`,
  );
  // the to-do paragraph is a task list item, not a tag
  assert.ok(src.includes("- [ ] a task, not a tag"));
  assert.ok(!src.includes('"to-do"'));
});

test("frontmatter: false keeps the old output (no YAML block)", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  await exportNotebook(makeLinkApi(), {
    notebook: "Links",
    outDir,
    sections: ["Beta"],
    frontmatter: false,
  });
  const tgt = await fs.readFile(path.join(outDir, "Links", "Beta", "Target page.md"), "utf8");
  assert.equal(tgt, "# Target page\n\ntarget body\n");
});

test("linkStyle relative rewrites onenote: page links to relative .md paths; unknown/web links untouched", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  await exportNotebook(makeLinkApi(), { notebook: "Links", outDir }); // relative is the default
  const src = await fs.readFile(path.join(outDir, "Links", "Alpha", "Say hi ok.md"), "utf8");
  // cross-section link to a leaf page, percent-encoded, link text kept
  assert.ok(src.includes("[Target page](../Beta/Target%20page.md)"), src);
  assert.ok(src.includes("[click here](../Beta/Target%20page.md)"), src);
  // link to a page with subpages targets its same-named .md inside the folder
  assert.ok(src.includes("[Parent](../Beta/Parent/Parent.md)"), src);
  // unmappable onenote: link and ordinary web link are left as-is
  assert.ok(
    src.includes(`[Ghost page](onenote:#Nowhere&page-id={${GUID_GHOST}}&end)`),
    src,
  );
  assert.ok(src.includes("[web](https://example.com/x)"), src);
  // back-link from the subpage parent: two levels up, encoded
  const parent = await fs.readFile(path.join(outDir, "Links", "Beta", "Parent", "Parent.md"), "utf8");
  assert.ok(parent.includes("[back](../../Alpha/Say%20hi%20ok.md)"), parent);
});

test("linkStyle wikilinks rewrites onenote: page links to [[Title]] / [[Title|alias]]", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  await exportNotebook(makeLinkApi(), { notebook: "Links", outDir, linkStyle: "wikilinks" });
  const src = await fs.readFile(path.join(outDir, "Links", "Alpha", "Say hi ok.md"), "utf8");
  assert.ok(src.includes("[[Target page]]"), src); // text == title → no alias
  assert.ok(src.includes("[[Target page|click here]]"), src); // distinct text → alias
  assert.ok(src.includes("[[Parent]]"), src);
  assert.ok(src.includes(`[Ghost page](onenote:#Nowhere&page-id={${GUID_GHOST}}&end)`), src);
  const parent = await fs.readFile(path.join(outDir, "Links", "Beta", "Parent", "Parent.md"), "utf8");
  // link text "back" differs from the title → alias form
  assert.ok(parent.includes("[[Say \"hi\" \\ ok|back]]"), parent);
});

test("highlightStyle option reaches the renderer (mark default, color keeps the bg)", async (t) => {
  const dir1 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  const dir2 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(dir1, { recursive: true, force: true });
    await fs.rm(dir2, { recursive: true, force: true });
  });

  await exportNotebook(makeLinkApi(), { notebook: "Links", outDir: dir1, sections: ["Beta"] });
  const def = await fs.readFile(path.join(dir1, "Links", "Beta", "Parent", "Child.md"), "utf8");
  assert.ok(def.includes("==glow=="), def);

  await exportNotebook(makeLinkApi(), {
    notebook: "Links",
    outDir: dir2,
    sections: ["Beta"],
    highlightStyle: "color",
  });
  const colored = await fs.readFile(path.join(dir2, "Links", "Beta", "Parent", "Child.md"), "utf8");
  assert.ok(colored.includes('<mark style="background-color:#FFFF00">glow</mark>'), colored);
});

test("re-export keeps existing YAML properties (importYamlProperties default); managed keys recomputed", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const opts = { notebook: "Links", outDir, sections: ["Beta"] };

  await exportNotebook(makeLinkApi(), opts);
  const file = path.join(outDir, "Links", "Beta", "Target page.md");
  // simulate the user editing properties in the vault copy
  await fs.writeFile(
    file,
    '---\ntitle: "Renamed by user"\nstatus: done\n---\n\n# Target page\n\ntarget body\n',
    "utf8",
  );
  await exportNotebook(makeLinkApi(), { ...opts, onConflict: "overwrite" }); // re-export
  const md = await fs.readFile(file, "utf8");
  assert.ok(md.includes('title: "Target page"'), md); // managed key recomputed
  assert.ok(md.includes("status: done"), md); // user property preserved
  assert.ok(!md.includes("Renamed by user"), md);

  // opt out: existing properties are dropped
  await exportNotebook(makeLinkApi(), { ...opts, importYamlProperties: false, onConflict: "overwrite" });
  const md2 = await fs.readFile(file, "utf8");
  assert.ok(!md2.includes("status: done"), md2);
});

test("noteNameAsTitle: false keeps the body without an added H1", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  await exportNotebook(makeLinkApi(), {
    notebook: "Links",
    outDir,
    sections: ["Beta"],
    frontmatter: false,
    noteNameAsTitle: false,
  });
  const tgt = await fs.readFile(path.join(outDir, "Links", "Beta", "Target page.md"), "utf8");
  assert.equal(tgt, "target body\n");
});

// --- step 3: onConflict / dryRun / history ---------------------------------

test("onConflict \"skip\" (default) keeps existing files and reports them skipped", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const api = makeApi();
  await exportNotebook(api, { notebook: "Work Notes", outDir });
  const file = path.join(outDir, "Work Notes", "Projects-2", "Untitled.md");
  const before = await fs.readFile(file, "utf8");

  api.getPageHtml = async (id: string) => (id === "p-4" ? "<p>changed</p>" : "<p>untitled page</p><img src=\"" + R1 + "\" alt=\"chart\"/>");
  const r = await exportNotebook(api, { notebook: "Work Notes", outDir }); // default = skip
  assert.equal(r.skipped, 7); // every page file already exists
  assert.equal(r.pages, 0);
  assert.equal(await fs.readFile(file, "utf8"), before); // untouched
  assert.ok(r.diff);
  assert.deepEqual(r.diff.added, []);
  assert.deepEqual(r.diff.changed, []);
  assert.equal(r.diff.unchanged, 13); // 7 pages + 3 images + 3 attachments
});

test("onConflict \"overwrite\" rewrites existing files; diff reports the change", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const api = makeApi();
  await exportNotebook(api, { notebook: "Work Notes", outDir });
  const file = path.join(outDir, "Work Notes", "Projects-2", "Untitled.md");

  const origGet = api.getPageHtml;
  api.getPageHtml = async (id: string) => (id === "p-4" ? "<p>changed</p>" : await origGet(id));
  const r = await exportNotebook(api, { notebook: "Work Notes", outDir, onConflict: "overwrite" });
  assert.equal(r.skipped, 0);
  assert.ok((await fs.readFile(file, "utf8")).includes("changed"));
  assert.ok(r.diff);
  assert.deepEqual(r.diff.changed, ["Projects-2/Untitled.md"]); // only the modified page
  assert.deepEqual(r.diff.added, []);
  assert.equal(r.diff.unchanged, 12); // 6 other pages + 3 images + 3 attachments
});

test("onConflict \"rename\" writes <name>-2.md next to the existing file", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const api = makeApi();
  await exportNotebook(api, { notebook: "Work Notes", outDir });
  const dir = path.join(outDir, "Work Notes", "Projects-2");
  const before = await fs.readFile(path.join(dir, "Untitled.md"), "utf8");

  const r = await exportNotebook(api, { notebook: "Work Notes", outDir, onConflict: "rename" });
  assert.equal(r.skipped, 0);
  assert.equal(await fs.readFile(path.join(dir, "Untitled.md"), "utf8"), before); // original intact
  const renamed = await fs.readFile(path.join(dir, "Untitled-2.md"), "utf8");
  assert.ok(renamed.includes("untitled page"), renamed);
  assert.ok(r.diff && r.diff.added.includes("Projects-2/Untitled-2.md"));
});

test("dryRun returns a manifest and writes nothing", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const r = await exportNotebook(makeApi(), { notebook: "Work Notes", outDir, dryRun: true });
  assert.equal(r.pages, 7);
  assert.equal(r.images, 3);
  assert.equal(r.attachments, 3);
  assert.equal(r.manifest?.length, 13);
  assert.ok(r.manifest!.some((m) => m.kind === "page" && m.file === "Projects/Meeting notes.md"));
  assert.ok(r.manifest!.some((m) => m.kind === "image" && m.file.includes("_images/")));
  assert.ok(r.manifest!.some((m) => m.kind === "attachment" && m.file.includes("_attachments/")));
  assert.deepEqual(await fs.readdir(outDir), []); // nothing written, not even the notebook dir
  assert.equal(r.diff, undefined); // no history yet
});

test("dryRun after a real export diffs against the history file", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const api = makeApi();
  await exportNotebook(api, { notebook: "Work Notes", outDir });
  const r = await exportNotebook(api, { notebook: "Work Notes", outDir, dryRun: true });
  assert.ok(r.diff);
  assert.deepEqual(r.diff.added, []);
  assert.deepEqual(r.diff.changed, []);
  assert.equal(r.diff.unchanged, 13);
  assert.deepEqual(await fs.readdir(path.join(outDir, "Work Notes")).then((f) => f.filter((x) => x !== ".onenote-export.json" && x !== "Projects" && x !== "Projects-2")), []);
});

test("history file .onenote-export.json holds notebook id and sha1 per output file", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  await exportNotebook(makeApi(), { notebook: "Work Notes", outDir });
  const history = JSON.parse(
    await fs.readFile(path.join(outDir, "Work Notes", ".onenote-export.json"), "utf8"),
  ) as { notebookId: string; notebook: string; exportedAt: string; files: Record<string, string> };
  assert.equal(history.notebookId, "nb-1");
  assert.equal(history.notebook, "Work Notes");
  assert.ok(history.exportedAt);
  assert.equal(Object.keys(history.files).length, 13);
  assert.ok(Object.values(history.files).every((sha) => /^[0-9a-f]{40}$/.test(sha)));
  assert.ok("Projects/Meeting notes.md" in history.files);
});

// --- step 4: batch export ---------------------------------------------------

function makeBatchApi(): OneNoteApi {
  const base = makeApi();
  return {
    ...base,
    listNotebooks: async () => [
      { id: "nb-1", displayName: "Work Notes" },
      { id: "nb-2", displayName: "Private" },
    ],
    listSections: async (nbId: string) =>
      nbId === "nb-2" ? [{ id: "s-p", displayName: "Private section" }] : await base.listSections(nbId),
    listPages: async (sid: string) =>
      sid === "s-p" ? [{ id: "p-priv", title: "Secret" }] : await base.listPages(sid),
    getPageHtml: async (pid: string) =>
      pid === "p-priv" ? "<p>private</p>" : await base.getPageHtml(pid),
  };
}

test("exportNotebooks exports several notebooks sequentially with combined progress", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const progress: string[] = [];
  const batch = await exportNotebooks(makeBatchApi(), {
    notebooks: ["Work Notes", "private"], // by name, case-insensitive
    outDir,
    onProgress: (p) => progress.push(`${p.phase}:${p.notebook}:${p.notebookIndex}/${p.notebooksTotal}`),
  });
  assert.equal(batch.results.length, 2);
  assert.equal(batch.totalPages, 8); // 7 + 1
  assert.deepEqual(progress, [
    "start:Work Notes:1/2",
    "done:Work Notes:1/2",
    "start:Private:2/2",
    "done:Private:2/2",
  ]);
  assert.ok(await fs.readFile(path.join(outDir, "Private", "Private section", "Secret.md"), "utf8"));
  assert.ok(await fs.readFile(path.join(outDir, "Work Notes", ".onenote-export.json"), "utf8"));
});

test("exportNotebooks stops between notebooks when the signal aborts", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const controller = new AbortController();
  await assert.rejects(
    exportNotebooks(makeBatchApi(), {
      notebooks: ["Work Notes", "Private"],
      outDir,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.phase === "done") controller.abort();
      },
    }),
    /Export aborted/,
  );
  // first notebook was written, the second never started
  assert.ok(await fs.stat(path.join(outDir, "Work Notes", ".onenote-export.json")));
  await assert.rejects(fs.stat(path.join(outDir, "Private")));
});

test("exportNotebooks rejects an unknown notebook and lists available ones", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  await assert.rejects(
    exportNotebooks(makeBatchApi(), { notebooks: ["nope"], outDir }),
    /Notebook not found: nope\. Available notebooks: Work Notes, Private/,
  );
});

test("codeLanguageDetection tags a monospace code block in the written page; \"off\" leaves it bare", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-codelang-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });
  const codeHtml =
    `<div style="position:absolute"><p><span style="font-family:Consolas">` +
    ["SELECT o.OrderID, c.CustomerName FROM Orders o", "JOIN Customers c ON o.CustomerID = c.CustomerID", "WHERE o.OrderDate >= '2026-01-01' ORDER BY o.OrderDate DESC;"].join("\n") +
    `</span></p></div>`;
  const api: OneNoteApi = {
    listNotebooks: async () => [{ id: "nb-1", displayName: "NB" }],
    listSections: async () => [{ id: "s-1", displayName: "S" }],
    listSectionGroups: async () => [],
    listChildSectionGroups: async () => [],
    listSectionsInGroup: async () => [],
    listPages: async () => [{ id: "p-1", title: "Code page" }],
    getPageHtml: async () => codeHtml,
    fetchResource: async () => {
      throw new Error("no resources");
    },
  };

  const r1 = await exportNotebook(api, { notebook: "nb-1", outDir, codeLanguageDetection: "marked" });
  const md1 = await fs.readFile(path.join(r1.notebookDir, "S", "Code page.md"), "utf8");
  assert.match(md1, /```sql\n/);

  const outDir2 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-codelang-off-"));
  t.after(async () => {
    await fs.rm(outDir2, { recursive: true, force: true });
  });
  const r2 = await exportNotebook(api, { notebook: "nb-1", outDir: outDir2, codeLanguageDetection: "off" });
  const md2 = await fs.readFile(path.join(r2.notebookDir, "S", "Code page.md"), "utf8");
  assert.match(md2, /```\n/);
  assert.doesNotMatch(md2, /```sql/);
});

test("debugSource writes the raw page HTML to _source/<page>.html; dry-run lists it; default omits it", async (t) => {
  const mkApi = (html: string): OneNoteApi => ({
    listNotebooks: async () => [{ id: "nb-1", displayName: "NB" }],
    listSections: async () => [{ id: "s-1", displayName: "S" }],
    listSectionGroups: async () => [],
    listChildSectionGroups: async () => [],
    listSectionsInGroup: async () => [],
    listPages: async () => [{ id: "p-1", title: "Code page" }],
    getPageHtml: async () => html,
    fetchResource: async () => {
      throw new Error("no resources");
    },
  });
  const rawHtml = '<div style="position:absolute"><p><span style="font-family:Consolas">SELECT 1;</span></p></div>';

  const dir1 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-src-"));
  t.after(async () => fs.rm(dir1, { recursive: true, force: true }));
  const r1 = await exportNotebook(mkApi(rawHtml), { notebook: "nb-1", outDir: dir1, debugSource: true });
  const srcFile = path.join(r1.notebookDir, "S", "_source", "Code page.html");
  assert.equal(await fs.readFile(srcFile, "utf8"), rawHtml);

  const dir2 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-nosrc-"));
  t.after(async () => fs.rm(dir2, { recursive: true, force: true }));
  const r2 = await exportNotebook(mkApi(rawHtml), { notebook: "nb-1", outDir: dir2 });
  await assert.rejects(fs.stat(path.join(r2.notebookDir, "S", "_source")));

  const dir3 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-srcdry-"));
  t.after(async () => fs.rm(dir3, { recursive: true, force: true }));
  const r3 = await exportNotebook(mkApi(rawHtml), { notebook: "nb-1", outDir: dir3, debugSource: true, dryRun: true });
  assert.ok(r3.manifest!.some((m) => m.kind === "source" && m.file === "S/_source/Code page.html"));
  await assert.rejects(fs.stat(path.join(dir3, "NB"))); // dry-run writes nothing
});

test("web-paste region: downloaded img/object URLs inside the raw HTML are rewritten to _images/_attachments", async (t) => {
  const html =
    `<div style="position:absolute;top:0pt"><p>Pasted content <img alt="shot" src="${R1}" data-fullres-src="${R1}"/></p>` +
    `<p><object data-attachment="report.pdf" data="${R2}"/></p>` +
    `<p><cite style="color:#595959">From &lt;<a href="https://example.com/page">https://example.com/page</a>&gt;</cite></p></div>`;
  const api: OneNoteApi = {
    listNotebooks: async () => [{ id: "nb-1", displayName: "NB" }],
    listSections: async () => [{ id: "s-1", displayName: "S" }],
    listSectionGroups: async () => [],
    listChildSectionGroups: async () => [],
    listSectionsInGroup: async () => [],
    listPages: async () => [{ id: "p-1", title: "Pasted page" }],
    getPageHtml: async () => html,
    fetchResource: async (url: string) => {
      const data = url === R2 ? Buffer.from("%PDF-1.4 x") : Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
      return { data, contentType: "application/octet-stream" };
    },
  };
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-pasteres-"));
  t.after(async () => fs.rm(outDir, { recursive: true, force: true }));
  const result = await exportNotebook(api, { notebook: "nb-1", outDir });
  const md = await fs.readFile(path.join(result.notebookDir, "S", "Pasted page.md"), "utf8");
  // the raw paste HTML now references the local files, not the Graph URLs
  assert.ok(md.includes('src="_images/Pasted%20page_1.png"'), `img src rewritten:\n${md}`);
  assert.ok(md.includes('data-fullres-src="_images/Pasted%20page_1.png"'), "fullres src rewritten");
  assert.ok(md.includes('data="_attachments/report.pdf"'), "object data rewritten");
  assert.ok(!md.includes("graph.example"), "no Graph URLs left in the md");
  assert.deepEqual((await fs.readdir(path.join(result.notebookDir, "S", "_images"))).sort(), ["Pasted page_1.png"]);
  assert.deepEqual(await fs.readdir(path.join(result.notebookDir, "S", "_attachments")), ["report.pdf"]);
});

test("downloadResources:false keeps original resource URLs, writes no _images/_attachments, manifest lists none", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-nodl-"));
  t.after(async () => fs.rm(outDir, { recursive: true, force: true }));
  const api = makeApi();
  let fetches = 0;
  const counting = { ...api, fetchResource: async (url: string) => { fetches++; return api.fetchResource(url); } };
  const result = await exportNotebook(counting, { notebook: "nb-1", outDir, downloadResources: false });
  assert.equal(fetches, 0, "no resource download attempted");
  assert.equal(result.images, 0);
  assert.equal(result.attachments, 0);
  const tree = (await fs.readdir(result.notebookDir, { recursive: true })).map(String);
  assert.ok(!tree.some((f) => f.includes("_images") || f.includes("_attachments")), `no resource dirs:\n${tree}`);
  const md = await fs.readFile(path.join(result.notebookDir, "Projects", "Meeting notes.md"), "utf8");
  assert.match(md, new RegExp(`!\\[chart\\]\\(${R1.replace(/[/.$]/g, "\\$&")}\\)`), "original img src kept");
  assert.match(md, /report\.pdf\]\(https:\/\/graph\.example\/onenote\/resources\/r2\/\$value\)/, "original attachment href kept");
  // dry-run manifest lists no image/attachment entries either
  const dry = await exportNotebook(counting, { notebook: "nb-1", outDir: path.join(outDir, "dry"), downloadResources: false, dryRun: true });
  assert.ok(dry.manifest!.every((m) => m.kind === "page" || m.kind === "source"), `only pages in manifest:\n${JSON.stringify(dry.manifest)}`);
});

test("failed image download falls back to an existing _images/<page>_<n>.* file instead of the Graph URL", async (t) => {
  const imgHtml = '<p>text</p><p><img src="https://graph.example/r1/content" alt="shot"/></p>';
  const mkFailingApi = (html: string): OneNoteApi => ({
    listNotebooks: async () => [{ id: "nb-1", displayName: "NB" }],
    listSections: async () => [{ id: "s-1", displayName: "S" }],
    listSectionGroups: async () => [],
    listChildSectionGroups: async () => [],
    listSectionsInGroup: async () => [],
    listPages: async () => [{ id: "p-1", title: "Imgpage" }],
    getPageHtml: async () => html,
    fetchResource: async () => {
      throw new Error("resource gone");
    },
  });

  // with a pre-existing local image from a previous export: referenced locally
  const dir1 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-imgfallback-"));
  t.after(async () => fs.rm(dir1, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir1, "NB", "S", "_images"), { recursive: true });
  await fs.writeFile(path.join(dir1, "NB", "S", "_images", "Imgpage_1.png"), Buffer.from([0x89, 0x50]));
  const r1 = await exportNotebook(mkFailingApi(imgHtml), { notebook: "nb-1", outDir: dir1 });
  const md1 = await fs.readFile(path.join(r1.notebookDir, "S", "Imgpage.md"), "utf8");
  assert.match(md1, /!\[[^\]]*\]\(_images\/Imgpage_1\.png\)/, `local fallback referenced:\n${md1}`);
  assert.doesNotMatch(md1, /graph\.example/);

  // without any pre-existing file: original Graph URL kept (previous behavior)
  const dir2 = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-imgfallback-none-"));
  t.after(async () => fs.rm(dir2, { recursive: true, force: true }));
  const r2 = await exportNotebook(mkFailingApi(imgHtml), { notebook: "nb-1", outDir: dir2 });
  const md2 = await fs.readFile(path.join(r2.notebookDir, "S", "Imgpage.md"), "utf8");
  assert.match(md2, /!\[[^\]]*\]\(https:\/\/graph\.example\/r1\/content\)/);
});

test("onPageProgress reports each written page with 1-based index, total, title and section", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const calls: PageProgress[] = [];
  const result = await exportNotebook(makeApi(), {
    notebook: "nb-1",
    outDir,
    onPageProgress: (p) => calls.push(p),
  });
  assert.equal(result.pages, 7);
  assert.equal(calls.length, 7, "one call per page (subpages included)");
  assert.deepEqual(
    calls.map((c) => c.page),
    [1, 2, 3, 4, 5, 6, 7],
    "1-based sequential indices",
  );
  assert.ok(calls.every((c) => c.total === 7), "total is the planned page count");
  assert.deepEqual(
    calls.map((c) => c.title),
    ["Meeting: notes", "Meeting notes", "Plex problem (draft)", "Guide", "Step one", "Deep", "Untitled"],
  );
  assert.ok(calls.every((c) => c.section === "Projects"), "section display name reported");
});

test("onPageProgress is not called in dry-run (write pass skipped)", async (t) => {
  const outDir = await fs.mkdtemp(path.join(repoRoot, "knowledge/temp/export-test-"));
  t.after(async () => {
    await fs.rm(outDir, { recursive: true, force: true });
  });

  const calls: PageProgress[] = [];
  await exportNotebook(makeApi(), {
    notebook: "nb-1",
    outDir,
    dryRun: true,
    onPageProgress: (p) => calls.push(p),
  });
  assert.equal(calls.length, 0);
});
