# Local Markdown issue tracker

- Use one directory per feature at `.scratch/<feature-slug>/`.
- Publish the spec as `spec.md` in that directory.
- Publish one file per implementation ticket under `issues/<NN>-<slug>.md`.
  Number tickets from `01` in dependency order.
- Record the triage state near the top as `**Status:** <label>`. Use the
  [triage label mapping](triage-labels.md).
- Record dependencies in `**Blocked by:**` and append discussion under
  `## Comments`.
- Fetch a ticket by its path or by its number within the feature directory.

## Wayfinding

- Store the map at `.scratch/<effort>/map.md` and child tickets under `issues/`.
- Use `Type:` for `research`, `prototype`, `grilling`, or `task`. Use
  `Status: claimed` and `Status: resolved` for the wayfinding workflow.
- List blockers by ticket number on a `Blocked by:` line. A ticket becomes
  unblocked when all listed blockers are resolved.
- Select the lowest-numbered open, unclaimed, unblocked ticket. Save
  `Status: claimed` before starting work.
- To resolve a ticket, append `## Answer`, set `Status: resolved`, and add
  a summary and link to the map’s Decisions-so-far section.
