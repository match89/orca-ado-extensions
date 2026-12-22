# Playbook overrides: orca-ado-extensions

Repo-specific rules for the `playbook` skill (`~/.copilot/skills/playbook`).
These beat the generic skill.

## Delivery

- Branch: commit directly on `main`.
- After the user approves a slice: commit, then `git push origin main`
  (origin = `match89/orca-ado-extensions`). Never push to `upstream`
  (`kloppers-labs/orca-azure-devops`).
- Commit trailer: `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.
- **No `AI-Compliance:` block.** That convention belongs to teamplay Fleet
  development only, not to this Orca plugin.

## Validation

Fast (during Develop):

```bash
npm run typecheck
orca plugin test .          # or a narrower selector for the touched files
```

Full (review gate):

```bash
npm run typecheck
orca plugin test .
orca plugin check .
orca plugin validate .
```

## Codebase facts

- Orca plugin, `manifestVersion 2`, `trusted-worker` execution.
  - `src/panel/` — sidebar panel, `ui: "components"` (JSX from `'orca'`:
    `Stack`, `Row`, `Box`, `Button`, `Badge`, `List`, …). State via `read()`.
  - `src/board`, `src/sprint`, `src/run` — full-tab custom editors (isolated
    HTML frames).
  - `worker/` — background worker; Azure DevOps calls in `worker/ado/`,
    message handlers wired in `worker/main.ts` / `worker/messages.ts`.
  - `src/protocol.ts`, `src/shared/` — types shared by panel and worker.
- Tests sit next to the code as `*.test.ts(x)`.
- Starring/reordering pattern exists in `src/panel/overview/starred.tsx`
  and `src/panel/overview/state.ts` — reuse it.
- User docs: `README.md` and `docs/*.md` (one guide per area). Keep them in
  the same plain, user-facing style; update in the same slice.
- Orca's `ask_user` form shows at most 4 fields at a time.
- Panel limits (Orca components UI):
  - A panel renders at most **5,000 nodes**; the PRs tab has a worst-case
    budget test (`maxNodes` 5000) — run it when adding anything per card.
  - IconButton labels go through `cutLabel`.
  - No menu/popover component; `Box` is not pressable.
  - `Link` centres its text when it wraps — use `Text` for long titles.
  - `Checkbox` labels are always visible.
- Worker tests (e.g. `worker/prs/service.test.ts`, `worker/sim/*`) count HTTP
  calls exactly. A new background read means updating those counts — filter
  by call kind (e.g. `isThreads`) rather than asserting the extra reads away.
- PR tab frame (`src/pr/`, vanilla DOM):
  - `paint()` rebuilds Overview and Comments, so every bit of UI state (open
    `<details>`, drafts, selections, busy flags) lives in `State`.
  - Controls carry `data-key` so `keepingFocus` can restore focus; busy
    controls use `aria-disabled`, not `disabled` (keeps focus).
  - Worker posts arrive via `orca.plugin.on(event, cb)`; overlays live
    outside `root` (e.g. appended to `document.body`).
  - `src/board/fake-dom.ts` lacks `contains`/`closest`/`querySelectorAll`.
- Before porting panel React UI to a frame, look for a vanilla equivalent in
  `src/board/` (e.g. `createItemActions`), and move pure helpers to
  `src/shared/` so both use them.
