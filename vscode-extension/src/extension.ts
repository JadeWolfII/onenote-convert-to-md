// Extension entry point: sidebar tree, sign-in, export command.
// All logic lives in the zero-dep core (../src); this file is thin UI wiring.
import * as vscode from "vscode";
import { exportNotebook } from "../../src/export.ts";
import { clientId, initOutput, isSignedIn, makeClient, output } from "./api.ts";
import { NotebookTreeProvider } from "./notebookTree.ts";

let tree: NotebookTreeProvider;
let statusBar: vscode.StatusBarItem;

async function updateStatusBar(): Promise<void> {
  const signedIn = await isSignedIn().catch(() => false);
  statusBar.text = signedIn ? "$(pass) OneNote" : "$(key) OneNote: sign in";
  statusBar.tooltip = signedIn
    ? "Signed in to Microsoft Graph (token cache ~/.onenote-convert-to-md/token.json)"
    : "Run 'OneNote: Sign in' (needs onenoteConvert.clientId or ONENOTE_CLIENT_ID)";
  statusBar.command = signedIn ? "onenote.refresh" : "onenote.signIn";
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
    vscode.commands.registerCommand("onenote.exportSelected", async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        openLabel: "Export here",
        title: "Choose the output folder for the Markdown export",
      });
      if (!picked?.length) return;
      const outDir = picked[0].fsPath;

      const byNotebook = tree.selectedByNotebook();
      if (byNotebook.size === 0) {
        vscode.window.showWarningMessage(
          "No sections selected — check sections in the OneNote tree first.",
        );
        return;
      }
      const ac = new AbortController();
      try {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: "OneNote export",
            cancellable: true,
          },
          async (progress, token) => {
            token.onCancellationRequested(() => ac.abort());
            let done = 0;
            const total = [...byNotebook.values()].reduce((n, ids) => n + ids.length, 0);
            for (const [notebookId, sectionIds] of byNotebook) {
              output.appendLine(`Exporting notebook ${notebookId}, sections: ${sectionIds.join(", ")}`);
              const result = await exportNotebook(makeClient(ac.signal), {
                notebook: notebookId,
                outDir,
                sections: sectionIds,
                log: (m) => {
                  output.appendLine(m);
                  done++;
                  progress.report({
                    message: `${done}/${total} — ${m}`,
                    increment: total ? 100 / total : 100,
                  });
                },
              });
              output.appendLine(
                `Done: ${result.pages} page(s), ${result.images} image(s), ` +
                  `${result.attachments} attachment(s)` +
                  (result.errors ? `, ${result.errors} FAILED` : "") +
                  ` → ${result.notebookDir}`,
              );
            }
          },
        );
        const reveal = "Reveal in Explorer";
        const pick = await vscode.window.showInformationMessage("OneNote export finished.", reveal);
        if (pick === reveal) {
          await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(outDir));
        }
      } catch (err) {
        if (ac.signal.aborted) {
          output.appendLine("Export cancelled.");
        } else {
          output.appendLine(`Export failed: ${(err as Error).message}`);
          vscode.window.showErrorMessage(`OneNote export failed: ${(err as Error).message}`);
        }
      }
    }),
  );
}

export function deactivate(): void {
  // nothing to clean up (token cache and state are shared with the CLI)
}
