# Security scanning — what the session-start check covers

Session-start routine step 5 (see `AGENTS.md`). Run read-only; report
findings, never fix without explicit approval.

## What is checked

1. `npm audit` in the repo root (`package-lock.json` at root) and in
   `vscode-extension/` (`vscode-extension/package-lock.json`). npm audit
   queries the GitHub Advisory Database — the same data source GitHub
   Dependabot uses for npm alerts — so `npm audit` locally mirrors the
   Dependabot npm alerts on the repo. Current state (2026-12-13): both
   trees report **0 vulnerabilities**.
2. `ls .github` / presence of `.github/dependabot.yml` and
   `.github/workflows/*.yml` — the repo currently has **no `.github/`
   directory at all**: Dependabot runs from GitHub repo settings (no
   config file), and there is no CI / CodeQL workflow scanning the code.

## What is NOT checkable from here

- The GitHub Dependabot / CodeQL **alert list** (Security tab → Dependabot
  alerts) needs the GitHub API with a token; no GitHub connector is
  available in this environment and tokens must never be pasted into
  searches. The user checks the Security tab manually. For npm deps the
  local `npm audit` covers the same advisories.
- Code scanning (CodeQL etc.) only runs if a workflow exists — currently
  none does. If the user enables CodeQL on GitHub, its alerts also live
  in the Security tab only.

## Code scanning (CodeQL / AI scan) findings — 2026-12-13

9 alerts on `master` (2 High, 7 Medium), all in code that processes
external note files or credentials. All fixed and regression-tested in
`tests/security-regression.test.ts` (suite 255/255). Details are kept in
the development journal (`knowledge/journal/2026-12-13.md`) rather than
here — public docs stay vague on purpose: the GitHub advisories already
carry the specifics, and anything still open will show up in GitHub's own
scanning.

## Dependency fixes (2026-12-13, approved by the user)

- esbuild `^0.24.0` → `^0.28.2` in `vscode-extension/` — GHSA-67mh-4wv8-2f99.
- `"overrides": { "minimatch": "^11.0.13" }` in `vscode-extension/package.json`
  — clears GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (transitive via
  `@vscode/vsce`). Verified with `npx vsce ls`, esbuild bundle, tsc, tests.
  `npm audit`: 0 vulnerabilities.
