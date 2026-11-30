// Shared Graph client factory for the extension: same token cache and
// device-code flow as the CLI (src/graph/auth.ts), with log/retry output
// going to the "OneNote Export" channel.
import * as vscode from "vscode";
import { getAccessToken } from "../../src/graph/auth.ts";
import { GraphClient } from "../../src/graph/client.ts";

export let output: vscode.OutputChannel;

export function initOutput(context: vscode.ExtensionContext): vscode.OutputChannel {
  output = vscode.window.createOutputChannel("OneNote Export");
  context.subscriptions.push(output);
  return output;
}

/** Client id from the `onenoteConvert.clientId` setting or ONENOTE_CLIENT_ID. */
export function clientId(): string {
  return (
    vscode.workspace.getConfiguration("onenoteConvert").get<string>("clientId") ?? ""
  ) || process.env.ONENOTE_CLIENT_ID || "";
}

export function makeClient(signal?: AbortSignal): GraphClient {
  const cid = clientId();
  if (!cid) {
    throw new Error(
      "Missing client id: set onenoteConvert.clientId or ONENOTE_CLIENT_ID " +
        "(see docs/setup_entra_app.md).",
    );
  }
  return new GraphClient(
    () =>
      getAccessToken(cid, (info) => {
        output?.appendLine(
          info.message ?? `To sign in, open ${info.verificationUri} and enter code ${info.userCode}`,
        );
        vscode.env.clipboard.writeText(info.userCode);
        const open = "Open sign-in page";
        void vscode.window
          .showInformationMessage(`OneNote sign-in — code ${info.userCode} (copied to clipboard)`, open)
          .then((pick) => {
            if (pick === open) void vscode.env.openExternal(vscode.Uri.parse(info.verificationUri));
          });
      }),
    {
      signal,
      onRetry: (r) =>
        output?.appendLine(
          `Graph ${r.status} — retry ${r.attempt} in ${(r.waitMs / 1000).toFixed(1)}s (${r.url})`,
        ),
    },
  );
}

/** True when a cached, unexpired token exists (drives the status bar). */
export async function isSignedIn(): Promise<boolean> {
  const cid = clientId();
  if (!cid) return false;
  try {
    const token = await getAccessToken(cid, () => {});
    return !!token;
  } catch {
    return false;
  }
}
