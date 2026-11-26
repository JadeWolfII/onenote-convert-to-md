---
name: Working agreements
---

# Working agreements (user-set)

These rules override the default "act directly and proactively" behavior for
anything data-affecting. Change them only together with the user.

## Read-only work: no approval needed

Reading files, `git status` / `git diff` / `git log`, grepping and searching,
checking configs, listing processes. Also: proposing plans, showing diffs,
and explaining steps.

## Everything data-affecting: propose first, execute only on explicit approval

This includes:

- Any change to a database — production, test, or staging: **migrations,
  DDL, DML (INSERT / UPDATE / DELETE), data fixes, dedup deletes, type
  conversions**. No DML query runs without approval, not even "harmless"
  one-row fixes.
- Edits to repo files that implement data-affecting behavior: migration
  scripts, SQL, models, repositories, data write paths.
- Any execution that touches a database, installs packages, starts
  docker/containers, or runs a simulation that transforms real data.
- Deploys, publishes, production API calls.
- **Git pushes** and any other history-changing git command (commit, rebase,
  amend, reset, ...).
- Destructive shell commands (`rm -rf`, `git clean -fd`, force-push, ...).

The proposal must state, before anything runs:

1. What exactly will be executed or changed (exact commands / exact diff).
2. What it touches (which database, table, file, system, remote).
3. The blast radius, whether it is recoverable, and how to verify and roll
   back.

Then wait for an explicit go-ahead. For multi-phase work, agree one step at
a time.

## Claims vs. verification

- Facts about database/engine/external-system behavior must be flagged as
  claims to verify, not stated as proven.
- Never claim "verified", "tested", or "working" unless the execution
  actually happened in this session and its output was read. If verification
  was skipped or impossible, say so and say why.

## Git

Never run git commits, git pushes, or any other history-changing git command
in this repository; leave changes in the working tree. The user handles all
git operations, including pushes. (Also stated in the repo `AGENTS.md`.)
