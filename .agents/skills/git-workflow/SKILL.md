---
name: git-workflow
description: Use when planning commits, creating branches, committing changes, or preparing pull requests in guess-image.
---

# Git Workflow (`guess-image`)

## Branching & Atomic Commits

1. Use short-lived feature or chore branches off `main` (or direct atomic commits during initial bootstrap if agreed).
2. Split work into atomic, independently verifiable commits using **Conventional Commits**:
   - Format: `<type>(<scope>): <description>` (matches `.githooks/commit-msg` regex `^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9-]+\))?!?: .{3,}$`).
   - Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
   - Common scopes: `engine`, `render`, `audio`, `export`, `storage`, `ui`, `design`, `e2e`, `ci`, `docs`, `chore`.

## Pre-Commit & Verification Rules

1. **Windows PowerShell 5.1 Syntax:** Always chain commands with `;` and check `$LASTEXITCODE` (never `&&` or `||`). Example:
   ```powershell
   pnpm verify; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   ```
2. **Inspect Diff Before Staging/Commit:** Run `git status` and `git diff --cached` to confirm no secrets, no `.env*`, no generated renders/artifacts (`dist/`, `.cloudflare/`, `test-results/`, `playwright-report/`), and no unrelated edits.
3. **Run Full Verification:** Run `pnpm verify` after your final edit. Never pass `--no-verify` to `git commit` or `git push`.
4. **Local Hooks:** Ensure `.githooks/` is active (`git config core.hooksPath .githooks`). `.githooks/pre-commit` runs Tier 1 checks (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test:unit`); `.githooks/commit-msg` enforces Conventional Commits.
5. **Update Plan Progress:** Check off the corresponding item in `docs/plans/active/<slug>.md` after each verified commit.
