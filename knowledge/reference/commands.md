# Commands — work-time reference

Run from the project root (`<project>`) unless noted.

## Tests

```bash
node --test "tests/**/*.test.ts"
```

Node runs the `.ts` sources directly (Node 22.18+); no build step. Current
suite: 104 tests.

## Typecheck

Root `npm install` is **approval-gated** (per working agreements) — use the
extension's installed typescript + typeRoots instead:

```bash
vscode-extension/node_modules/.bin/tsc --noEmit -p tsconfig.json \
  --typeRoots ./vscode-extension/node_modules/@types
```

## Extension bundle

```bash
cd vscode-extension && npm run compile   # esbuild → out/extension.js
npm run package                          # vsce → onenote-convert-to-md-<ver>.vsix (gitignored)
```

Marketplace deploy manual: `docs/vscode_extension.md` ("Packaging a .vsix
and publishing to the marketplace").

## CLI smoke (no network)

```bash
node src/cli.ts --help
# config-file smoke: put a .onenote-convert-md.json in a scratch dir and run
# `node <project>/src/cli.ts export` from there — expect warnings (if any),
# then the missing-client-id error (proves the file was read).
```

Live Graph calls need a valid cached token (`~/.onenote-convert-to-md/token.json`);
if it is expired, ask the user to run the CLI once or share the client id.

## Real-page fixtures

Saved live page HTML for regression checks: `knowledge/temp/*.html`
(basicinfo, connections, example-of-symbol, imperial, naming, powerflute,
tasks). Compare renderer old-vs-new with a scratch script in
`knowledge/temp/` (`git show HEAD:src/html-to-md.ts` is self-contained).
