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

## Notes

- The remote URL uses the `<GITHUB_USER>/<REPO_NAME>` placeholders — replace
  with the real owner and repo name.
- Never commit secrets: local config files are gitignored in `.gitignore`
  (`*.local.ini`); keep real credentials outside the repo.
- The agent never runs git commands in this repository (per `AGENTS.md`);
  all commands above are for the user to run.
