# Setting up the GitHub repository

Basic steps to create the GitHub repository for a project made from this
template and wire it to the local folder. Per the project rule in
`AGENTS.md` ("Version control"), **the user runs all git commands** — the
agent only documents them.

## 1. Prerequisites

- `git` installed and configured:

  ```bash
  git config --global user.name "<Your Name>"
  git config --global user.email "<your@email>"
  git config --global init.defaultBranch main
  ```

- A GitHub account, authenticated either via the `gh` CLI:

  ```bash
  gh auth login        # choose GitHub.com, HTTPS or SSH, follow the prompts
  gh auth status
  ```

  or via SSH keys (generate with `ssh-keygen`, add the public key under
  GitHub → Settings → SSH and GPG keys), then use `git@github.com:` remotes.

## 2. Create the repository on GitHub

CLI (recommended — creates an empty repo, no README/license, so the local
folder can be pushed as-is):

```bash
gh repo create <REPO_NAME> --private --description "<SHORT_DESCRIPTION>"
# or: gh repo create <REPO_NAME> --public --description "..."
# add --clone only if you want an empty clone; here the folder already exists
```

Web UI alternative: GitHub → New repository → name, description, visibility
(public/private), **leave "Add a README" / license / .gitignore unchecked**
(empty repo) → Create repository.

## 3. Initialize the local folder and push

Run inside the project folder (the template copy):

```bash
cd <PROJECT_FOLDER>
git init
git add -A
git commit -m "Initial commit: project template"
git remote add origin git@github.com:<GITHUB_USER>/<REPO_NAME>.git   # SSH
# or: git remote add origin https://github.com/<GITHUB_USER>/<REPO_NAME>.git  # HTTPS
git push -u origin main
```

If the GitHub repo was created with a README/license (not empty), either
delete those defaults when creating, or reconcile first:
`git pull --rebase origin main` before the first push.

## 4. Verify

```bash
git remote -v          # origin points at the GitHub repo
git branch -vv         # main tracks origin/main
# open the repo URL in a browser and check the files are there
```

## 5. Optional follow-up setup on GitHub

- Settings → Branches → add a branch protection rule for `main`
  (require pull requests, require status checks) — optional for solo work.
- Settings → General: enable/disable Issues, Projects, Wiki as needed.
- Add topics and a longer description so the repo is findable.
- If the project has CI: add workflows under `.github/workflows/`.

## 6. Making the repository public — keeping private files out

Already gitignored (never in history): `export/` (real exported notes),
`knowledge/temp/` (saved live page HTML), `.onenote-convert-md.json` (real
client id), `node_modules/`, `vscode-extension/out/`, `*.vsix`,
`*.code-workspace`, `.vibe/`, `.env*`, `*.pem`/`*.key`/`*.p12`.

To also exclude the development journal and archived plans
(`knowledge/journal/`, `knowledge/plans/used or old planned/`) — they are
currently tracked, so `.gitignore` alone is not enough. Run these **while
the repo is still private**, in the project folder:

```bash
# 1. Stop tracking them (files stay on disk; .gitignore now covers them)
git rm -r --cached knowledge/journal "knowledge/plans/used or old planned"
git commit -m "chore: stop tracking journal and archived plans"

# 2. Scrub them from history
git filter-repo --path knowledge/journal \
                --path "knowledge/plans/used or old planned" --invert-paths
# note: filter-repo removes the origin remote — re-add it:
git remote add origin git@github.com:<GITHUB_USER>/<REPO_NAME>.git

# 3. Verify nothing private remains anywhere in history
git log --all --oneline -- knowledge/journal "knowledge/plans/used or old planned"   # must be empty

# 4. Force-push the rewritten history (safe only because the repo is private/new)
git push --force-with-lease origin master

# 5. Only now flip visibility: GitHub → Settings → Danger zone → "Change repository visibility" → Public
#    and enable Settings → Security → Secret scanning
```

Alternative to filter-repo: BFG Repo-Cleaner on a fresh mirror clone.
Simpler alternative: if the journal/plans are fine to be public, skip steps
2–4 and just do step 1 + a normal `git push`.

**⚠ Commit or stash ALL working-tree changes before running
`git filter-repo`** — it hard-resets the working tree and uncommitted
changes are silently lost (this already bit us once with
`vscode-extension/README.md` and this very section).

### 6b. Scrubbing sensitive strings from history (not just the working tree)

If concrete data (server names, passwords, ticket numbers, note paths…) was
ever committed, editing the files now leaves it in old commits. Use
`git filter-repo --replace-text` to rewrite it out of **all** history:

```bash
# 0. IMPORTANT: commit ALL working-tree changes first (see warning above)
git add -A && git commit -m "chore: scrub private data from tracked files"

# 1. replacements file: literal==>replacement (longest/most specific first)
cat > /tmp/scrub.txt << 'EOF'
TESTSERVER01==>TESTSERVER01
example-pre-shared-key==>example-pre-shared-key
Test Wi-Fi==>Test Wi-Fi
T-1002/1.2.3==>T-1002/1.2.3
T-1002==>T-1002
T-1001==>T-1001
192.0.2.10==>192.0.2.10
192.0.2.20==>192.0.2.20
case-page==>case-page
case-author==>case-author
case-page==>case-page
case-company==>case-company
case-company==>case-company
Notebook/==>Notebook/
EOF

# 2. rewrite history
git filter-repo --force --replace-text /tmp/scrub.txt
git remote add origin git@github.com:<GITHUB_USER>/<REPO_NAME>.git   # filter-repo removes origin

# 3. verify the strings are gone from every commit
git rev-list --all | xargs git grep -l "TESTSERVER01\|example-pre-shared-key" 2>/dev/null   # must be empty

# 4. force-push the scrubbed history (still-private repo only!)
git push --force-with-lease origin master
```

Notes: `--replace-text` matches literals by default (`regex:…` for
patterns); list overlapping strings longest-first. Current files are already
clean, so this only changes old commits. Do this **before** making the repo
public; afterwards enable secret scanning as a safety net.

## Notes

- The remote URL uses the `<GITHUB_USER>/<REPO_NAME>` placeholders — replace
  with the real owner and repo name.
- Never commit secrets: local config files are gitignored in `.gitignore`
  (`*.local.ini`, `.env*`, key files); keep real credentials outside the repo.
- The agent never runs git commands in this repository (per `AGENTS.md`);
  all commands above are for the user to run.
