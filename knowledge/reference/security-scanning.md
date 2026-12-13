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

## Recent fixes (2026-12-13, both approved by the user)

- esbuild `^0.24.0` → `^0.28.2` in `vscode-extension/` (GHSA-67mh-4wv8-2f99,
  dev-server CORS, affected <= 0.24.2, patched 0.25.0).
- `"overrides": { "minimatch": "^11.0.13" }` in `vscode-extension/package.json`
  forcing the transitive minimatch (via `@vscode/vsce` 4.1.1, which pins
  `^10.2.6` and has no patched release) to 11.0.13 — clears
  GHSA-g3hv-75wg-m249 (patched 11.0.1) and GHSA-c859-jr93-m5j4 (patched
  11.0.8). Safe because vsce only calls `minimatch(path, pattern, opts)`,
  unchanged in v11. Verified with `npx vsce ls`, esbuild bundle, tsc,
  247/247 tests.
