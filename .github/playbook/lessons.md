# Playbook lessons: orca-ado-extensions

One-off insights from retros. Newest first. Promote recurring ones to
`overrides.md` or the generic skill.

<!-- - YYYY-MM-DD (feature): lesson -->

- 2026-12 (02 PR detail view): panel tests' `panel.type` appends unless
  `{ replace: true }`; fixtures default to common names (e.g. "Ada"), so
  search tests need distinctive values.
- 2026-12 (02 PR detail view): `worker/readme.test.ts` also forbids phrases
  (e.g. "under the toolbar" in the PRs tab) — read the failing assertion
  before rewording docs.

- 2026-12 (01 PR tab polish): `worker/data/swr.test.ts` and
  `worker/boards/service.test.ts` are timing-flaky under load — rerun before
  investigating.
- 2026-12 (01 PR tab polish): `worker/readme.test.ts` checks phrases in
  `README.md`/`docs/` against the code — run the tests after doc edits.
- Before promising a placement in an Orca surface, check which surfaces may call the needed host method (`surfaces:` in `.orca/types/orca-host`). Gesture-gated methods (`shell.openExternal`, `files.saveAs`) are panel- and editor-only; status bar items can only run worker commands. (loop 05)
- Panel-wide additions (footers, banners) break tests asserting "no X anywhere"; grep for `find({ type: 'X' }), null` before adding one. (loop 05)
- When automation replaces a manual step (e.g. "press Run again" → start on `workspace.created`), carry over every check the manual path made, such as the repository match. (loop 03)
- Shell commands built from user text: wrap each step in a subshell on its own lines (`(cd X &&\ncmd\n)`), put markers on their own line, and test with real bash. (loop 03)
- Push with `git push -q origin HEAD` and check `git status -sb` shows no "ahead". Loops 01–05 ran `git push origin main` while on `feat/agent-actions`, so nothing was pushed for 27 commits. (loop 04)
- Any flow that needs a PR's (or run's) code must resolve its place like the agent actions do: an Orca workspace on the branch, a clone/worktree on the branch in a linked folder project, then create. Folder projects holding many clones are a real user layout. (loop 04)
- In interviews for code-reading features, ask where the code comes from and whether it must be on the object's branch; "any local workspace" was wrong. (loop 04)
- For each write that changes a PR's state (complete, draft, auto-complete, edit), list the open UI states and buttons that depend on that state — confirms, dialogs, editors, buttons that swap — and handle each transition: close or disable, where focus goes, and show the saved value until the reload lands. Each 02b slice's review found one of these. (loop 02b)
- Before coding on ADO fields the docs leave untyped (policy evaluation `context`, permission tokens), capture a real response or ask the user for an example PR. The expired-build shape (`queued` + old `buildId` + `isExpired`) was guessed. (loop 02b)
