# Codex handoff

## Current status

- **Held NETA sets show the mismatched report inline (2026-12-08, ecd197f).**
  A set held because a report names another device keeps GC copies that are
  byte-identical to their download in the manifest, so its other reports show
  review results instead of "Not checked". The offending report shows a red
  **File mismatch** status with the suggested GC name; the separate drawer
  panel was removed and GC rename stays off for held sets. A local manifest
  rebuild (9,101 to 9,132 records) restored GC names and reviews for the 5 held
  devices, each with exactly one mismatch. 478 Dashboard Python tests and the
  build passed; the full frontend run had 2 load-related failures
  (EquipmentPage search-order timeout, LayoutPlan wheel zoom) that pass when
  their files run alone (106/106). No dev-server screenshot was taken.
- **NETA reports naming another device (2026-12-08).** The NETA report manifest
  publishes `wrong_device_reports` from Tracker lifecycle `ownership_review` and
  refresh inventory `ownership_errors`. The Equipment page card **Report Names
  Other Device** filters them (`quickFilter=wrongDeviceReport`), and the drawer
  lists each held file. A local manifest rebuild returned 5 devices (MDB6-01B,
  MDB6-03D, MDB6-03F, PDU6-01B-1, PDU6-01B-6); a dev-server screenshot showed
  the card at 5, the filtered table at 5 and the drawer panel. All 475 Dashboard
  Python tests, 597 frontend tests and the type check passed. See
  [report operations](docs/REPORT_OPERATIONS.md#reports-naming-another-device).
- **CxAlloy evidence for shared PDFs (2026-12-07).** The ETL reconciles upload
  receipts that list multiple sources for one PDF. The 09:30 local snapshot
  verified 265 report contents across 12 PDU6 devices under their old CxAlloy
  names. Tracker later confirmed all 180 queued renames. The 10:37 local
  snapshot also verified 64 reports across four devices after their filenames
  were aligned with existing attachments. All 471 Dashboard Python tests and
  51 focused frontend tests passed.
- **Completed NETA report versions (2026-11-26).** Authorized operators can
  compare staged PDFs in Equipment and record the version to use. The Tracker
  applies the choice during a manual `--completed-reports refresh`. Daily Data
  Refresh runs the standard download workflow. See [report operations](docs/REPORT_OPERATIONS.md#completed-neta-report-versions).
- **CxAlloy evidence after NETA refresh (2026-11-25).** The status builder uses
  current GC rename rows and completed-refresh snapshots to reconstruct verified
  formal hashes. A current PDF must match historical bytes for its equipment.
  A local rebuild restored 177 file badges across 11 devices. The 73 focused ETL
  tests passed during that work.
- **CxAlloy cleanup and UPP6 scope (2026-11-24).** `cleanup_deleted` invalidates
  older upload and cache evidence. Later verified success restores coverage.
  UPP6 and TX-UPP6 are included in the equipment cable review, energization
  readiness and eligible pending uploads.
- **NETA position baselines.** The Equipment drawer and Data Quality use the
  published position check. The local operator confirms baselines in
  `/neta-baselines`. See [NETA baseline architecture](ARCHITECTURE.md#neta-test-position-baselines).
- **Daily Data Refresh auto-sync.** A successful manual refresh starts auto-sync
  for its operator. Restart, failure, auth-required status or cancellation stops
  auto-sync. See [automation backend](ARCHITECTURE.md#automation-backend).

## Open items

- Verify auto-sync against live JC2 when an authorized operator session is
  available. Existing auto-sync tests exercise the scheduler and UI.
- Review the MDB6 row 03 family split or equipment exceptions. It uses FB5/FB6
  where rows 01 and 02 use FB1/FB2.
- Deferred ETL performance work includes the workbook cache stat pre-check,
  redundant daily summary rebuild and daily history snapshots. See the
  2026-11-19 entry in the history below.

## Earlier work

The full handoff through 2026-11-25 is available in Git.

```powershell
git show c917f0fdce6199b6dbe2efa1d48a503b6edf9344:CODEX_HANDOFF.md
```
