---
name: handoff
description: Use at milestone completion, when long-session context rot sets in, or upon external blockers so a fresh session can resume cleanly.
---

# Session Handoff (`guess-image`)

Reserve handoffs for milestone completion, context reset, or external blockers—not mandatory per tiny task.

## Steps

1. **Update [`docs/NOW.md`](../../../docs/NOW.md) (Strictly `< 60` lines and `< 5 KB`):**
   - Update `Last updated` date and `Current milestone`.
   - List ordered next steps (`Next, in Order`), locked decisions, and any open questions in full.
   - Never reference prior chat history; write standalone facts only.

2. **Sync Active / Archive Plans:**
   - Update checkboxes and `Ruled Out` notes in `docs/plans/active/<slug>.md` if any dead end was encountered.
   - Move completed plans verbatim to `docs/plans/archive/<slug>.md`.

3. **Update Standing Docs Only When Needed:**
   - Update [`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md) or [`AGENTS.md`](../../../AGENTS.md) only if lasting module boundaries, invariants, or commands changed.

4. **Commit & Provide Fresh-Session Opener:**
   - Verify with `pnpm verify` (and `pnpm test:e2e` / `pnpm exec cf build` if milestone release), commit verified work cleanly without `--no-verify`, and give the user a concise 2–3 line copy-paste opener for the next fresh session.
