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
