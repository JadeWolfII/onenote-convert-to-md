// Extension entry point: sidebar tree, sign-in, export / dry-run commands.
// All logic lives in the zero-dep core (../src); this file is thin UI wiring.
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { exportNotebook } from "../../src/export.ts";
import type { ExportResult } from "../../src/export.ts";
import { preloadCodeLanguageModel } from "../../src/code-lang.ts";
import { clientId, initOutput, isSignedIn, makeClient, output } from "./api.ts";
import { NotebookTreeProvider } from "./notebookTree.ts";
import type { Item } from "./notebookTree.ts";

let tree: NotebookTreeProvider;
let statusBar: vscode.StatusBarItem;

interface ExtSettings {
  linkStyle: "relative" | "wikilinks";
  highlightStyle: "mark" | "color";
  frontmatter: boolean;
  onConflict: "" | "skip" | "overwrite" | "rename";
  defaultOutDir: string;
  codeLanguageDetection: "thorough" | "marked" | "aggressive" | "off";
  codeLanguageConfidence: number;
  codeLanguageExclude: string[];
  sqlDialects: boolean;
  downloadResources: boolean;
}

function settings(): ExtSettings {
  const c = vscode.workspace.getConfiguration("onenoteConvert");
  return {
    linkStyle: c.get<"relative" | "wikilinks">("linkStyle") ?? "relative",
    highlightStyle: c.get<"mark" | "color">("highlightStyle") ?? "mark",
    frontmatter: c.get<boolean>("frontmatter") ?? true,
    onConflict: c.get<"" | "skip" | "overwrite" | "rename">("onConflict") ?? "",
    defaultOutDir: c.get<string>("defaultOutDir") ?? "",
    codeLanguageDetection:
      c.get<"thorough" | "marked" | "aggressive" | "off">("codeLanguageDetection") ?? "marked",
    codeLanguageConfidence: c.get<number>("codeLanguageConfidence") ?? 0.2,
    codeLanguageExclude: c.get<string[]>("codeLanguageExclude") ?? ["markdown"],
    sqlDialects: c.get<boolean>("sqlDialects") ?? false,
    downloadResources: c.get<boolean>("downloadResources") ?? true,
  };
}

function expandHome(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** Conflict policy: the setting when set, otherwise ask per run (default skip). */
async function resolveOnConflict(s: ExtSettings): Promise<"skip" | "overwrite" | "rename"> {
  if (s.onConflict) return s.onConflict;
  const pick = await vscode.window.showQuickPick(
    [
      { label: "skip", description: "keep existing files (default)" },
      { label: "overwrite", description: "rewrite existing files" },
      { label: "rename", description: "write <name>-2.md next to existing files" },
    ],
    { title: "OneNote export — what to do with existing output files?" },
  );
  return (pick?.label as "skip" | "overwrite" | "rename") ?? "skip";
}

async function updateStatusBar(): Promise<void> {
  const signedIn = await isSignedIn().catch(() => false);
  statusBar.text = signedIn ? "$(pass) OneNote" : "$(key) OneNote: sign in";
  statusBar.tooltip = signedIn
    ? "Signed in to Microsoft Graph (token cache ~/.onenote-convert-to-md/token.json)"
    : "Run 'OneNote: Sign in' (needs onenoteConvert.clientId or ONENOTE_CLIENT_ID)";
  statusBar.command = signedIn ? "onenote.refresh" : "onenote.signIn";
}

/** Read-only document showing the dry-run manifest + diff. */
class DryRunProvider implements vscode.TextDocumentContentProvider {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;
  content = "";

  provideTextDocumentContent(): string {
    return this.content;
  }
}

function renderDryRun(results: { name: string; result: ExportResult }[]): string {
  const lines: string[] = ["# OneNote export — dry run", ""];
  for (const { name, result } of results) {
    lines.push(`## ${name}`, "");
    if (result.manifest) {
      for (const m of result.manifest) lines.push(`- \`${m.kind}\` — \`${m.file}\``);
      lines.push("");
    }
    if (result.diff) {
      lines.push(
        `**diff vs previous export:** ${result.diff.added.length} added, ` +
          `${result.diff.changed.length} changed, ${result.diff.unchanged} unchanged, ` +
          `${result.diff.removed.length} removed`,
        "",
      );
      for (const f of result.diff.changed) lines.push(`- changed: \`${f}\``);
      for (const f of result.diff.added) lines.push(`- added: \`${f}\``);
      for (const f of result.diff.removed) lines.push(`- removed: \`${f}\``);
      lines.push("");
    }
  }
  lines.push("_Nothing was written._");
  return lines.join("\n") + "\n";
}

/**
 * Shared export flow for the export and dry-run commands.
 * `dryRun` writes nothing and shows the manifest in a read-only document.
 */
async function runExport(
  dryRun: boolean,
  selection?: Map<string, string[] | undefined>,
): Promise<void> {
  const byNotebook = selection ?? tree.selectedByNotebook();
  if (byNotebook.size === 0) {
    vscode.window.showWarningMessage(
      "Nothing selected — check notebooks or sections in the OneNote tree first.",
    );
    return;
  }
  const s = settings();
  const onConflict = dryRun ? "skip" : await resolveOnConflict(s);

  const defaultDir = s.defaultOutDir ? vscode.Uri.file(expandHome(s.defaultOutDir)) : undefined;
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true,
    canSelectFiles: false,
    canSelectMany: false,
    openLabel: dryRun ? "Compare here" : "Export here",
    defaultUri: defaultDir,
    title: dryRun
      ? "OneNote dry run — choose the output folder to compare against (nothing is written)"
      : "Choose the output folder for the Markdown export",
  });
  if (!picked?.length) return;
  const outDir = picked[0].fsPath;

  const ac = new AbortController();
  const dryRunProvider = dryRun ? new DryRunProvider() : undefined;
  if (dryRunProvider) {
    vscode.workspace.registerTextDocumentContentProvider("onenote-dryrun", dryRunProvider);
  }
  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: dryRun ? "OneNote dry run" : "OneNote export",
        cancellable: true,
      },
      async (progress, token) => {
        token.onCancellationRequested(() => ac.abort());
        void preloadCodeLanguageModel(); // warm the model while the listing calls run
        const entries = [...byNotebook.entries()];
        const total = entries.length;
        const names = new Map<string, string>();
        for (const nb of await makeClient().listNotebooks()) names.set(nb.id, nb.displayName);
        const results: { name: string; result: ExportResult }[] = [];
        for (let i = 0; i < entries.length; i++) {
          if (ac.signal.aborted) throw new Error("Export aborted");
          const [nbId, sections] = entries[i];
          const name = names.get(nbId) ?? nbId;
          progress.report({ message: `${name} (${i + 1}/${total})`, increment: 100 / total });
          output.appendLine(
            `${dryRun ? "Dry run" : "Exporting"} ${name}${sections ? ` — sections: ${sections.join(", ")}` : " (all sections)"}`,
          );
          const result = await exportNotebook(makeClient(ac.signal), {
            notebook: nbId,
            outDir,
            sections,
            frontmatter: s.frontmatter,
            linkStyle: s.linkStyle,
            highlightStyle: s.highlightStyle,
            onConflict,
            codeLanguageDetection: s.codeLanguageDetection,
            codeLanguageConfidence: s.codeLanguageConfidence,
            codeLanguageExclude: s.codeLanguageExclude,
            sqlDialects: s.sqlDialects,
            downloadResources: s.downloadResources,
            dryRun,
            log: (m) => output.appendLine(m),
            onPageProgress: ({ page, total: pageTotal, title }) =>
              progress.report({
                message: `${name} (${i + 1}/${total}) — ${title} (${page}/${pageTotal})`,
                increment: 0,
              }),
          });
          results.push({ name, result });
          output.appendLine(
            `Done: ${result.pages} page(s), ${result.images} image(s), ${result.attachments} attachment(s)` +
              (result.skipped ? `, ${result.skipped} skipped (exist)` : "") +
              (result.errors ? `, ${result.errors} FAILED (see log)` : "") +
              (dryRun ? "" : ` → ${result.notebookDir}`),
          );
          if (result.diff) {
            output.appendLine(
              `diff: ${result.diff.added.length} added, ${result.diff.changed.length} changed, ` +
                `${result.diff.unchanged} unchanged, ${result.diff.removed.length} removed`,
            );
          }
        }
        if (dryRun && dryRunProvider) {
          dryRunProvider.content = renderDryRun(results);
          const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.parse("onenote-dryrun:manifest.md"),
          );
          await vscode.window.showTextDocument(doc, { preview: false });
        }
      },
    );
    if (!dryRun) {
      const reveal = "Reveal in Explorer";
      const pick = await vscode.window.showInformationMessage("OneNote export finished.", reveal);
      if (pick === reveal) {
        await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(outDir));
      }
    }
  } catch (err) {
    if (ac.signal.aborted) {
      output.appendLine("Export cancelled.");
      vscode.window.showInformationMessage("OneNote export cancelled.");
    } else {
      output.appendLine(`Export failed: ${(err as Error).message}`);
      vscode.window.showErrorMessage(`OneNote export failed: ${(err as Error).message}`);
    }
  }
}

export function activate(context: vscode.ExtensionContext): void {
  initOutput(context);
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  context.subscriptions.push(statusBar);
  statusBar.show();
  void updateStatusBar();

  tree = new NotebookTreeProvider(context, () => makeClient());
  const view = vscode.window.createTreeView("onenote.notebooks", {
    treeDataProvider: tree,
    showCollapseAll: true,
    canSelectMany: false,
  });
  context.subscriptions.push(view);
  // Checkbox toggles arrive via the view's onDidChangeCheckboxState.
  context.subscriptions.push(
    view.onDidChangeCheckboxState((e) => {
      for (const [item, state] of e.items) tree.setChecked(item, state);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.signIn", async () => {
      try {
        makeClient(); // throws when no client id is configured
        await isSignedIn(); // triggers device-code flow when no valid cache
        await updateStatusBar();
        tree.refresh();
        vscode.window.showInformationMessage("OneNote: signed in.");
      } catch (err) {
        vscode.window.showErrorMessage(`OneNote sign-in failed: ${(err as Error).message}`);
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.refresh", async () => {
      await updateStatusBar();
      tree.refresh();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.exportSelected", () => runExport(false)),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.dryRunSelected", () => runExport(true)),
  );

  // Context-menu actions on a single notebook/section item.
  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.exportItem", (item: Item) => {
      const sel = item ? tree.selectionForItem(item) : null;
      if (!sel) return;
      void runExport(false, sel);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.dryRunItem", (item: Item) => {
      const sel = item ? tree.selectionForItem(item) : null;
      if (!sel) return;
      void runExport(true, sel);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("onenote.filterPages", async () => {
      const f = await vscode.window.showInputBox({
        title: "OneNote: Filter pages by title",
        placeHolder: "e.g. meeting — empty shows all pages",
        value: tree.getPageFilter(),
      });
      if (f === undefined) return; // cancelled
      tree.setPageFilter(f);
    }),
  );
}

export function deactivate(): void {
  // nothing to clean up (token cache and state are shared with the CLI)
}
