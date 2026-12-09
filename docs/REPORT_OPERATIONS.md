# Report operations

## NETA report viewing and refresh

Download and organize reports in [Data Operations](DATA_OPERATIONS.md), then run
Dashboard ETL and reload the browser. To refresh the report index alone, run
`python scripts/etl/build_neta_report_manifest.py` from the repository root.
The builder uses `IAD6_EPS_TRACKER_ROOT` and creates the configured public
directory links when the Tracker source directories are available.

Reports are served from `frontend/public/neta-reports/` and
`frontend/public/neta-reports-gc/`, including linked Tracker directories. Keep
both directories and their report files available on the serving host. Static
deployments need the refreshed manifest and the corresponding PDFs.

Reports under `_temporary/<equipment>/` show a **Temporary** label and support
Original and GC previews. For the same equipment, source and original name,
ready formal files take precedence. Tracker lifecycle gates formal Original and
GC files on `download_ready` and `formal_ready`, respectively. Legacy formal
files without lifecycle entries retain their existing eligibility. Temporary
files remain viewable during an unsuccessful promotion and their presence is
independent of NETA/EPS completion and readiness. Reload after reindexing to
see the latest paths when temporary files are cleaned up.

In the Equipment drawer, local operators can use **Rename GC file** and
**Save**. You can save another file while a rename is queued or running.
Each row shows its own result. If the local rename succeeds and the report
index fails to refresh, run **Refresh NETA Duplicate Evidence** to publish the
saved name.

## NETA PDF review decisions

In Equipment, **NETA Review Required** and **Failed NETA Reports** can include
the same equipment when different PDFs have different results. The table
shows the two PDF counts beside the equipment ID. **Review next PDF** opens
the first pending report in report order. Press Escape to close the preview
and return to that report's evidence in the drawer.

Metric cards add or remove their own filter, keeping the current searches
and advanced filters. **Reset** clears the combined scope.

Authorized local operators can choose **PASS** or **FAILED** and select
**Save review decision** while the PDF and its evidence are open. The recorded
result and time appear in the preview. **Next pending PDF** first opens another
available report for the same equipment, then moves to another equipment item
in the current filtered results. You can advance before saving. The skipped PDF
stays pending and can be reviewed when you start another pass from the table.
If saving fails, the selection stays available for another attempt. Published
review results are read only.

## NETA duplicate report review

Use the Equipment filters **All duplicate alerts**, **Possible duplicates**
and **Confirmed duplicates**. The counts represent groups. Shared report
details in Equipment, PDM, Power Plan, MV and Layout show the two copies,
Original and GC previews, and confirmation source and time. Invalid evidence
appears separately from duplicate groups. An unavailable audit means the
duplicate count is unknown.

Authorized operators can review both copies and use **Confirm Duplicate** or
**Revoke Confirmation**. Confirmation keeps both local files and can suppress a
duplicate equipment attachment in a later CxAlloy upload. Cable confirmations
serve as evidence only. Revoking a manual decision restores possible-duplicate
status. Automatic confirmations from identical bytes or render evidence require
the Tracker audit. Saving a decision leaves existing CxAlloy attachments as-is.

Decisions require current evidence, explicit confirmation and operator access.
If the decision saves and publication fails, use **Refresh duplicate evidence**
to republish the saved result. Changed or missing PDFs require another Tracker
duplicate audit. Update both Dashboard and Tracker, including Tracker's
`neta_duplicate_decisions.py`, and restart the automation backend for writes.
See [NETA evidence and decisions](../ARCHITECTURE.md#neta-duplicate-evidence-and-decisions)
for the validation and publishing flow.

## Completed NETA report versions

Authorized operators can open unresolved version conflicts in the Equipment
report section, compare both PDFs and choose whether to keep the current file
or adopt the candidate. The next manually triggered Tracker
`--completed-reports refresh` verifies the decision and publishes eligible
formal reports. Refresh Dashboard ETL afterward so the active filenames and
PDF links reflect the published batch.

### Reports naming another device

Tracker holds a device's formal report set when a report's own identifier
(ASSET, OCR or CT test-set FILENAME) names another device, without failing the
Daily Data Refresh. The Equipment page card **Report Names Other Device**
(`?quickFilter=wrongDeviceReport`) filters these devices. In the Equipment
drawer's NETA Test Report list the file shows a red **File mismatch** status with
the identifier it names and the suggested GC name (or the test position this
device still needs); the other reports keep their review results. GC rename is
not offered for a held set, because only a corrected report releases it. Ask for a corrected report in Infralink Updates; the next
manual refresh adopts a passing correction, and the next ETL clears the entry.

`build_neta_report_manifest.py` publishes `wrong_device_reports` from Tracker's
lifecycle `ownership_review` (organization, every formal device) and refresh
inventory `ownership_errors` (devices the refresh scanned). An older manifest
without the field shows the card as unavailable rather than zero.

Tracker's uploader still attaches the set's other files to CxAlloy, without
deleting, changing the NETA answer or marking completion (breaker lines are
answered as after any upload), and records `uploaded_partial` for
the files it attached. The CxAlloy Upload Verification panel lists only the
formal files of such a set: Tracker keeps the temporary folder until the formal
set is verified, and those copies count only as content evidence, not as more
files. An `uploaded_partial` receipt proves its listed files; the device stays
**Pending upload** until the corrected full set is uploaded.

Infralink keeps a replaced main attachment, so the JC2 export still lists it
after the refresh. `normalize_equipment.py` applies each published revision once
(`scripts/etl/neta_report_revisions.py`): it drops main attachments present at
discovery but not chosen, adds the published reports, and keeps JC2 attachments
posted later, which signal that another refresh is due. Every page and statistic
reads the resulting `neta_test_report` from `equipment.json`; the frontend does
not merge report names itself.

## CxAlloy upload status

Refresh from local evidence with `python scripts/etl/build_cxalloy_report_status.py`
or the standard ETL. Equipment details show equipment and cable reports separately.
After editing the Tracker's `config/upload_cxalloy_reports.yaml`, run that refresh
and reload the dashboard. The builder publishes the default equipment-report and
cable-report exclusions from the Tracker configuration. Rebuild the scope after
regenerating Layout cable endpoints independently. The standard ETL builds both
in order.
The Equipment table shows equipment and cable file counts by upload status.
**Upload not verified** means the available upload evidence could not verify
the current PDF. The detail drawer shows the evidence snapshot time when
the status manifest provides it.
If several sources share one PDF, the status builder counts that PDF once when
checking the upload receipt. A matching receipt can verify the PDF's content
under its old name. Pending CxAlloy renames stay visible until the replacement
is confirmed.
Supporting images and legacy PDFs derived from them are excluded. Cable PDFs use
LV/MV metadata from the GC rename manifest, including shared PDFs and filenames
without a cable prefix. Legacy package-only records show status without file counts.

**Pending CxAlloy Upload** on Overview and Equipment requires a tracked asset
with explicit NETA completion and at least one pending local PDF in scope for
its report kind. Equipment connected-cable counts use the same published
cable-report scope and the readiness-specific endpoint exclusions.
For older records without file-level evidence, it requires a pending package
with a positive available-PDF count. Previously uploaded equipment can qualify
when another PDF is pending. Individual PDF status is independent of NETA
completion, so a verified temporary upload can display **Uploaded** while the
device's NETA status is incomplete or unknown.

An `equipment_not_found` or `cleanup_deleted` record invalidates older coverage.
Available PDFs return to pending until later successful evidence verifies them.
Record out-of-band deletions in Tracker upload history so the offline builder
can see them. Login failures and failed cable attempts preserve prior coverage.
Site checks for a different PDF are ignored. The current file must match verified
historical bytes, including for legacy package and lifecycle hashes. Completed
refresh snapshots can restore verified coverage for matching bytes.

## Preview or run a CxAlloy upload

From the repository root, preview with the Tracker compatibility entry point.

```powershell
python scripts/automation/cxalloy_upload.py --dry-run
python scripts/automation/cxalloy_upload.py --dry-run --only IAD06-PDU6-03F-5
```

Data Operations invokes the sibling Tracker's `upload_cxalloy_reports.py`
directly. Tracker owns upload selection, lifecycle, replacement and verification.
Advanced Force passes through to the Tracker. The status builder reports local
evidence independently of upload selection. Keep the upload manifest with the
report PDFs when moving the installation. Live uploads require explicit
confirmation, an authorized operator and a provider session.
