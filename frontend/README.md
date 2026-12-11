# IAD06 Equipment Dashboard Frontend

React + TypeScript + Vite frontend for the IAD06 PDM-centric equipment dashboard.

## Touch map controls

Power Plan and Layout (2D and 2.5D) support two-finger pinch zoom around the
fingers' midpoint, including moving the midpoint to pan. Existing zoom limits
apply. Lift both fingers before starting another single-finger drag. Pinching
does not select equipment or complete a selection box; mouse/keyboard controls
and search suggestion scrolling retain their existing behavior.

`usePinchZoom` shares touch-pointer tracking across both pages. Each page owns
its zoom limits and camera updates. A second touch cancels single-pointer
pan/selection and anchors the world point under the midpoint, accounting for SVG
letterboxing. Movement uses the initial two-touch pose. Capture loss and scene
changes clear the gesture. Click capture consumes a click after the first
lift/cancel until the next interaction. Layout search controls are outside the
gesture surface.

## Duplicate NETA reports

`neta_report_manifest.json.duplicate_audit` supplies equipment-scoped groups,
effective Possible/Confirmed/Invalid status, stable pair/revision identifiers,
and both Original/GC references. Equipment's duplicate filters count groups,
including invalid evidence in All duplicate alerts. Missing/unsupported audits
display unavailable and disable the filters.

The duplicate selector lives inside Equipment's **More filters** disclosure.
Report details place a blue **Duplicate** badge beside the existing review status;
possible matches retain a distinct **Possible duplicate** label. Filename chips
use the same compact badge in both filename modes instead of a separate brown heading.
Shared detail
panels provide both PDF previews and operator-only confirmation/revocation via
`POST /api/automation/neta-report-duplicates/decisions`. Authorization comes from
the existing `/access` endpoint, never from report-review editability. Automatic
confirmations have no revoke button. Decision tasks refresh only report resources,
keeping the current route, filters and equipment drawer mounted. If publication
fails after saving, Refresh duplicate evidence retries publication without
resubmitting the decision. No action starts a CxAlloy upload.

## Equipment connected cables and energization readiness

Equipment replaces the EPS Test Items column and EPS detail panel with connected
cables from Layout. Expand the table's cable count or open equipment details to
see remote endpoints, tested/failed/unconfirmed counts, report availability,
daily evidence, external links and ATP/NETA PDF previews. Unplaced and
one-ended connections stay included. Equipment no longer loads EPS test items
for this page; the EPS Test Execution page retains them.
The Equipment table, detail drawer and energization readiness filter share the
same cable scope and test/report totals. Tracker's upload configuration
(`config/upload_cxalloy_reports.yaml`) is the only source of the cable-report
scope, which currently includes `CUPP6` and `TX-CUPP6` in every zone. A cable is
excluded only if either endpoint is outside that scope; change the Tracker
configuration and refresh to change it.
Unknown endpoints are retained.
Excluded counts remain visible. Cable and remote-equipment names
are selectable text with a pointer cursor. Clicking the remote name or cable ID
opens a separate floating inspector beside the list, with an on-screen overlay
on narrow displays. There is no separate arrow. Dragging the ID selects it
without opening the inspector. Outside click, Close or Escape preserves the
equipment drawer and cable list position; report previews remain available.
Details put Equipment Summary first, followed by Energization readiness and
NETA Test Report / Connected cables side by side (stacked on narrow screens).
Both evidence lists expand to show all items without an internal height limit;
the detail drawer scrolls as a whole. Asset information follows the evidence.
Opening details moves keyboard focus to the drawer heading. Escape closes the
drawer and returns focus to the equipment ID. Tabbing through the results
scrolls focused controls into view beside the sticky equipment column.

**Energization ready** requires explicit equipment `neta_complete === true` and
every connected cable tested with an ATP or NETA report. Test states reuse
Layout's evidence rules. Report references in Infralink count even when the PDF
has not been downloaded; exact full cable-ID PDFs in the report manifest also
count. Merely reaching L3 without a report does not satisfy readiness. The
equipment's own missing NETA report remains a separate quality alert.
Absent cable data or no matching cable scope displays **Not confirmed**, never
Ready. When known connections are all explicitly excluded, cable requirements
show **None required** and equipment NETA completion still determines readiness.
Cables, terminations and tracking-excluded equipment display **N/A**.
The More filters disclosure includes Energization readiness.

This reads the existing `layout_plan.json` through the dashboard resource cache,
invalidated on ETL reload. Rebuild/restart compiled preview after source updates;
no ETL is needed if the existing Layout/report datasets are current.

## Run Locally

The recommended command starts both Vite and the local automation service from
the dashboard repository root:

```powershell
python scripts/start_dashboard.py
```

The dashboard is available at `http://127.0.0.1:5173`. Data Operations uses the
same-origin `/api/automation` proxy, forwarded to `http://127.0.0.1:8765`.
Remote Data Operations requires Clerk sign-in and a backend-authorized operator
ID. See the [operator access guide](../docs/DATA_OPERATIONS.md#choose-operator-access)
for Clerk setup and optional localhost access.

To run only the frontend:

Run the Python ETL first so the dashboard JSON files exist in `frontend/public/data/`.

```powershell
cd frontend
npm install
npm run dev
```

Most dashboard pages read static JSON directly from `frontend/public/data/`.
Data Operations, MV comments and local NETA review editing use the automation
API; no database is required.

## Onsite / Offsite daily reports

Data Operations creates mixed equipment/MV/cable reports under Onsite or Offsite.
The panel is inside Daily Test Report Entry and stays expanded. The original
EPS/MV report lists are Legacy correction views, collapsed by default. New reports have
Passed, Failed and Retested And Passed sections; Partial is excluded from both
new and historical evidence. Duplicate records are allowed and retained.
Site and Legacy lists share one table component, including fonts, status colors,
column widths and Edit icons. Site lists default to the latest report; Browse All
shows five reports per page, with Show Latest Only to return to the compact view.

EPS Test Execution defaults to repeats in the last seven Eastern calendar days
including today, with All repeat history available, and offers cross-site,
same-day, cross-date, site/source/date and ID filters. Details preserve complete
provenance. Existing equipment and map status rules consume the combined results;
NETA/report evidence and energisation remain separate. Deploy the sibling Tracker's
shared reader and updated wash/Excel entry points with these frontend/backend
changes, restart services, run ETL and refresh the browser.

## Page loading

`python scripts/start_dashboard.py --preview` builds compiled assets and serves
live datasets with negotiated gzip compression. Restart this command after source
updates. PDMs loads its list/readiness inputs first; EPS equipment details and
report links load when opening details. Equipment and Power Plan start their
required status/filter inputs in parallel, without EPS history or Data Quality
files. Layout loads independently, fetches the full Equipment ID inventory on
the first search, and fetches report/device links on selection.
ETL dashboard reload invalidates shared resources and refreshes Layout; ordinary
navigation reuses resources already loaded in the current dashboard session.

## CxAlloy equipment links

All existing Infralink equipment-detail entries also display **Open in CxAlloy**.
This includes nested PDM/Overview/KPR details, Power Plan, MV, and Layout equipment
and cables. Only a unique mapped identity produces a link; unmatched or ambiguous
records show **CxAlloy link unavailable**. Links open a new tab using the viewer's
own CxAlloy login. Upload status and report upload behavior are independent.

The optional `cxalloy_equipment_links.json` is fetched on first detail use and
invalidated by dashboard reload. Generate it offline through normal ETL or refresh
the project inventory explicitly; see [login/refresh instructions](../docs/CXALLOY_LINKS_HELP.md).
Static deployments need the generated dataset along with rebuilt application code.

## Pending CxAlloy uploads

Tracker's `config/upload_cxalloy_reports.yaml` supplies the scope for equipment
reports and cable PDFs. Under the current defaults, `CUPP6` and `TX-CUPP6`
equipment PDFs are eligible in the first R zone. Cable PDFs for those families
are eligible in every zone. Project prefixes and case do not affect this rule.

Overview and Equipment use the same deduplicated pending-upload count and filter:
the equipment must be tracked, have `neta_complete === true`, and contain at
least one local PDF whose file status is `pending` and whose report kind is in
the published scope. A new pending cable still
qualifies when the equipment report is uploaded. Missing-only, review-only,
uploaded-only and empty file inventories do not qualify. Legacy manifests need
a pending package, positive available-PDF count and equipment-report eligibility.
Attachment-based cable
completion alone does not replace the explicit completion flag for this filter.
Overview loads the equipment dataset to include standalone assets consistently
with Equipment. Per-file badges and upload behavior are unchanged.

After a NETA Complete reset, the Tracker moves the device's reports into a new
temporary set. A temporary PDF counts as uploaded when its bytes appear in the
target's most recent verified formal upload, which is what CxAlloy currently
holds. Older formal uploads do not count, because a formal replacement deletes
them. Formal rows that the reset marked `superseded` are checked one batch at a
time against the upload receipts (`build_cxalloy_report_status.py`).

## Temporary and formal NETA reports

Equipment, PDM and Issues report views, Power Plan/MV equipment details and
Layout inspectors use the shared report index. PDFs under `_temporary/<equipment>/`
in the Tracker's original and GC roots show **Temporary**, with the existing
name switching and preview behavior. Exact equipment ownership scopes links;
explicitly named shared cable reports may reside under an endpoint directory.
Report availability does not change completion/status metrics or tracking rules.

Ready formal copies replace temporary links after a report-index/ETL rebuild
and page refresh. Original readiness uses `download_ready`, GC uses `formal_ready`;
failed promotion retains available temporary links. No automatic redirect from
an already-open, deleted temporary URL is provided. Refresh the index with
`python scripts/etl/build_neta_report_manifest.py` from the repository root, or
use normal ETL. Rebuild/restart preview after installing frontend source changes;
later report-only refreshes do not require a code rebuild.

## Layout

Equipment lookup includes every nonblank Equipment ID in SystemElements Excel,
including cables, terminations and assets without PDM links or NETA evidence.
Existing PDM associations remain on their equipment rows; other IDs appear as
standalone records. Equipment summary counts now cover this full inventory.

In Equipment, a cable's own **Feeder Cable ATP** or **NETA Test Report** attachment
confirms NETA completion even if Excel's NETA completion field is blank or false.
The ATP rule uses the same attachment evidence as Layout. Blank and placeholder
values (N/A, NA, none, null) do not count; status/L3 or daily tests alone do not
replace report evidence. The table, completion filters and summary share this
rule, and ATP references appear in the report count and details. The attachment
confirms availability in Infralink; it does not claim a local PDF was downloaded.
Raw Excel completion dates and flags are preserved. Other equipment, terminations,
tracking exclusions and ETL/KPR metrics keep their existing rules.

Layout search covers the same Excel IDs plus drawing placements and cable
connections. Full or partial IDs are case-insensitive. Ordinary equipment ranks
before cables and terminations; exact IDs rank first within each group. Equipment
search results use the same grouping, keeping the selected column order within
each group. Cable-only and termination-only searches still show their matches.
Selecting a cable opens its test/report details in either view and switches to a
floor with a drawable connection when available. The Zoom to connection button
controls the camera. IDs without drawing positions remain searchable and open
Excel details marked **Not placed on layout**, without adding a map position.
The first search loads the shared equipment dataset; loading failures offer retry.

Layout opens in **2.5D** by default; **2D plan** restores the original rectangle
view. The last view choice is saved in this browser. TX6, Utility, GEN6, and TX
use MV transformer, MV switchgear, generator, and LV transformer models;
UPS6 uses a separate charcoal-gray floor-standing UPS model with three dark module bays,
a control display and ventilation grilles; simplified and dense-floor models
retain its distinctive front. Other devices use cabinet models. Footprints retain the PDF coordinates;
heights and overhead cable routes are illustrative, not surveyed geometry.
Models use one orthographic 2:1 isometric grid, with filled light top, medium
left and dark right faces. MV transformers include an oil tank, radiator bank,
conservator and brown ceramic bushings; switchgear has separate instrumented
bays; generators have a radiator, roof fans and exhaust; LV transformers use a
ventilated housing; ordinary cabinets have a door, meter and handle. Model
backgrounds are transparent, with restrained outlines and ground shadows.

The 2.5D floor selector defaults to **All floors**. Second Floor unfolds directly
above First Floor with the same orientation and scale. The compact lift is based
on room depth and device height (currently 180 drawing units); empty floor extents
may overlap. Each floor has an aligned, lightly shaded ground deck covering its
entire equipment/room footprint, with a faint grid and shallow edge. Both decks
sit behind equipment so neither hides the other floor's devices. Single-floor
2.5D shows its own deck; 2D remains unchanged. Floor labels sit beside room rows.
Shared Outdoor Equipment stays
in its original position and is drawn once. Source PDF coordinates are unchanged.
Single-floor choices remain available; 2D uses the last single floor, and returning
to 2.5D restores the previous combined/single-floor choice for this visit.
Combined searches retain both floors. Searching a drawable cross-floor cable from
a single 2.5D floor opens All floors; **Zoom to connection** fits both endpoints
and its complete route. Details identify the endpoints' floors or shared group.
Shared outdoor feeders to Second Floor, including MDS6 connections, use ordered
straight risers and room-edge approaches with small rounded elbows. The planner
compares both room sides, front/back approaches and a bounded set of height bands
against other routes to reduce projected crossings. Unselected elevated feeds sit
behind equipment; selection/report highlighting raises the relevant routes for tracing. Device-to-device
cross-floor cables sharing a hub follow a common room-edge trunk corridor in
closely spaced parallel lanes, then fan out to individual device entries on the
destination floor. They do not remain completely coincident. Selected cables
draw last so they remain traceable through the bundle. Limited overlap is
intentional. Test colors/dashes remain; only active
cables receive the white selection underlay. Room membership remains floor-specific
even when display extents overlap. First Floor's outdoor feeders retain their
existing geometry. Each floor's planned connections are cached for fit bounds
and single-floor views.

**Layout controls** is collapsed when you open Layout. Expand it to access the
view and floor selectors, zoom, selection tools, and status legends.
The sidebar keeps diagnostics available and fits its contents while idle.

Click equipment to add or remove it from the selection in either view; no modifier
key is needed. Search confirmations add placed equipment to the current selection
within the displayed floor scope. The selection count and **Clear selection** are
in **Layout controls**. Selected equipment also appears as removable chips in the sidebar,
so a device can be deselected even when an overhead route covers it. In 2.5D,
only selected devices, their directly connected neighbors
and incident cables stay highlighted; connections do not expand through neighbors.
Box selection uses the same highlighting and keeps its batch planning controls.
**Pan** and **Box select** preserve selected equipment when switching modes.
Use Pan to move the view with the left mouse button and keep adding devices by
clicking them. Middle-button dragging pans in either mode without changing the
selection; Shift + left drag in Box select adds another box to the selection.
The sidebar shows the most recently selected device, falling back to another
selected device when it is removed. Clicking a cable on the map traces that cable
alone; inspecting a cable from the sidebar retains the equipment selection and
restores its connection highlights when the cable inspector closes.

**Global view** clears equipment/cable focus, search and box selection and restores
the fitted camera. **Escape** does the same outside box
selection. Clicking empty map space or **Clear focus** removes focus/search
without moving the camera. Planning overrides are unaffected. Short one-to-one
connections keep low cubic arcs. Room feeder fans use ordered, parallel aisle
tracks beside their destination columns; inter-room feeders use room-edge
corridors. A deterministic crossing-reduction pass chooses between grid-aligned
approaches while keeping equipment positions and roof ports fixed. Self-crossing
candidates are rejected; bounded height bands clear the connected room equipment.
FIX-to-FIX routes keep taller arcs. Feeders
from a device inside a room to a device outside and above that room rise vertically,
exit through the room's back edge and follow that boundary toward the target's
equipment column. Long runs align above that column and drop directly onto the target roof.
Approaches stay within the endpoint span to avoid U-turns and long runs through
the open center. These grid-aligned runs have small rounded elbows and separate
boundary/column lanes. Room boundaries determine this distinction on each floor.
Tested routes use solid green or blue
lines; failed and unconfirmed routes remain dashed. Room lines are
lighter than FIX lines. Multiple cables between the
same two devices run in separate upward lanes. Selecting a cable or connected
device widens its route.

**Hide all cables / Show all cables** is an explicit visibility control. Hidden
cables stay hidden through Global view, equipment/connection inspection, floor
changes and 2D/2.5D switching until Show all cables is clicked. Connections and
test evidence remain accessible in the side panel. The preference lasts for the
current page visit.

After the first 2.5D visit, visible equipment models stay mounted when switching
to 2D, so repeated view switches can reuse their SVG nodes. Static
models, background regions and cable components are memoized; cable paths and
both fit frames are cached. During a drag in either view, the SVG canvas moves
with a compositor transform. The camera commits on release and when a long drag
reaches the canvas margin. In 2.5D, only models and cables near the visible camera
are drawn. Small models use simpler 2.5D
enclosures; dense floors reuse shared 2.5D silhouettes instead of repeated
shapes. GEN6 generators always retain their original detailed models, including
when zoomed out or on dense floors. Selected and inspected equipment keeps its
full detail.

For a repeatable dense-floor check, start the dashboard preview and run
`python scripts/perf_layout.py --factor 8 --dpr 2`. The script duplicates the
local Layout manifest, including its room/fixed regions, in the browser request
only, then compares 2D and 2.5D SVG node counts, drag frames and camera updates.
`first_scene_s` measures navigation through the first visible model. `ready_s`
also includes the settling delay and any requested zoom or cable controls.
Cable totals include underground and background outdoor layers. `--zoom-clicks 5 --drag-step 8`
exercises a zoomed view and a longer drag across the culling margin.
Add `--wheel` to measure a notch in each direction before the drag. The result
includes the time to the first preview transform, the time to the target scale,
the viewBox commit, the second animation frame after commit as a proxy for
paint, and the largest scale change between sampled frames. Coarse 2.5D zoom
steps interpolate before the detailed SVG refresh. Pinch follows the fingers,
and explicit reduced motion skips the interpolation.
Use `--wheel-burst` to also count viewBox commits and frame gaps during six
consecutive wheel notches.

The Layout builder reads normalized SystemElements `equipment_type` to include
feeder cables and exclude terminations. FDR IDs with two complete equipment IDs
resolve connections (including IDs containing multiple hyphens). Numeric circuit
suffixes are stripped only if no exact asset exists and a single asset matches.
Single-ended FD IDs, missing assets/positions, duplicate IDs, and ambiguous
endpoints are retained with diagnostics rather than assigned invented routes.
Only connections with one visible placement per endpoint are drawn on a floor.
Select equipment to highlight its connections and see cable IDs, remote equipment
IDs, and test evidence in the side panel; select a cable to highlight its endpoints
and zoom to the connection. The cable toggle hides/shows overhead connections.
Opening a cable from a device's Connected cables list shows its details in a
separate inspector, leaving the list at its current scroll position for browsing.
Terminations are not drawn. Existing search, pan/zoom, floor switching and planning
controls work in both views; 2.5D box selection uses projected device bounds.

Selecting a device shows its NETA PDFs using the same local report preview as
Equipment. Selecting a cable shows Feeder Cable ATP PDFs named in the System
Elements `Feeder Cable ATP` column; only matching downloaded files in that
cable's folder are linked. Missing referenced PDFs remain visible as missing.
Cable NETA PDFs whose filename exactly matches the full FDR ID are also linked
from the local report manifest. Connected cable rows mark available ATP PDFs.
When a linked ATP PDF has the same name as a cable NETA PDF, Layout shows it
once. Equipment reports prefer the GC-renamed PDF link. In 2.5D, selecting
equipment, a cable, or a search result keeps the current camera; the detail
panel's Zoom buttons change it only when clicked.

Cable testing uses the shared cable readiness rule. Layout matches complete FDR
IDs in the EPS `Daily_test_report` Tested, Failed and Retested And Passed sections;
it also keeps MV daily evidence where available. A Feeder Cable ATP filename
listed in System Elements takes first priority as evidence that the test report
is attached in Infralink, even when the lifecycle status has not reached L3.
Without an attached report, the latest dated daily result wins, with a same-day
failure taking precedence; exact `L3: Pre Func Testing & Startup` means tested
and Infralink updated; a passed EPS or MV daily result means tested with
Infralink update pending.
In Layout, partial daily evidence stays visible in the details but uses the
unconfirmed line style until a completed test result is available.
Installation Complete alone does not confirm testing. The legend identifies
the test styles and the dark red solid **Energized cable** style. A cable takes
the energized style when each resolved endpoint is **Energized** or
**Energize today**, or when an active manual cable record applies. Click
**Energized cable** to show only those routes in the current view. Click it
again to restore other routes. **Cable details** shows the endpoint statuses
and manual confirmation alongside the test result. Adding or canceling a
plan updates the line immediately in the current browser. Test filters, counts
and report warnings still use the cable's test evidence. Cables whose Infralink
status is updated without a listed Feeder Cable ATP or NETA report show an
amber exclamation marker on the route, with the same warning in connected cable
rows and cable details. The marker
stays readable when zooming. Listed report names count as attachment evidence
even if the local PDF has not been downloaded; existing missing-file messages
still identify those downloads separately. **Highlight missing reports (count)**
highlights all drawable updated cables missing reports on the current floor and
keeps their endpoint equipment clear while fading other routes and equipment.
It shows hidden cables, clears individual focus and leaves the camera unchanged.
Click again, Clear focus, Global view or Escape to restore the normal display.
Hiding cables, changing floors, switching views or entering box selection also
exits highlighting. The count includes drawable connections across the floor,
including off-camera routes; unresolved placements are not counted.
The Layout builder reads raw EPS reports and the same MV daily report index as
Power Plan/MV. Rebuild with `python scripts/etl/build_layout_plan.py`
after EPS/MV daily reports or normalized equipment change; normal ETL also
performs this step. Layout loads the updated generated data on the next page load.

Open `/layout` (Layout in the sidebar) for equipment rectangles extracted from
`raw_data/power_plan/Floor_Layout_Plan.pdf`. Rectangle comments provide
equipment IDs. Only devices fully inside `boundary` are shown; devices fully
inside `fix` remain visible on every floor. The control rectangles are hidden.
Search provides suggestions across floors. Click a suggestion or choose it with
Arrow Up/Down and Enter to select and zoom directly to the device; its floor is
selected automatically. Drag anywhere on the map, including equipment, to pan.
Mouse wheel zooms around the cursor; Fit layout resets the view. Dragging does
not select a device. Select equipment and click **Energize today** to toggle the
orange animated lightning marker. The toggle and both local reset controls only
change status overrides saved in the current browser.
Animation respects reduced-motion settings.

Use the pointer button, Box select, to drag a rectangle around multiple devices.
Only fully enclosed devices are selected; Shift + drag adds another group.
Click/Enter/Space toggles individual selection. Energize today (count) applies
the plan to every eligible selected equipment ID once, keeps existing plans,
and skips Energized equipment. Clear selection or Escape clears the selection;
Escape/pointer cancellation abandons an unfinished rectangle. Switching floors,
search confirmation or leaving Box select clears selection. Turn Box select off
to return to panning. All planning remains browser-local and globally resettable.

On the dashboard host, authorized local operators can use **Energized** below
**Energize today** for equipment placed on the layout with a unique SystemElements
match. Confirm the full equipment ID before recording. Both Excel and manual
energization use red lightning and disable the planning button. The detail panel
shows the active source and the time a manual record was saved.

The local automation API stores decisions in `runtime/automation/layout_energizations.json`.
The host sees equipment and cable saves and revocations immediately. Run
`python scripts/etl/build_layout_plan.py` or normal dashboard ETL to publish
the changes in `layout_plan.json`, then reload Layout in other browsers. If
publication fails, rerun ETL using the saved decision. The equipment
**Revoke manual record** button works even after Excel
has supplied a date. The
Excel completion date takes priority while present, and a retained manual record
supplies the status when the date is blank. Existing local plans apply when both
sources are absent. See [localhost operator access](../docs/DATA_OPERATIONS.md#optional-localhost-access-without-sign-in)
for setup.

For a cable, open **Cable details** from a route, a cable ID search or the
equipment's **Connected cables** list. On the dashboard host, use **Confirm cable
energized** after checking the full cable ID and both endpoints. The cable must
have a unique ID and two resolved endpoints. **Cable details** shows when a
manual confirmation applies. **Revoke manual record** removes that evidence on
the host immediately and in other browsers after publication and reload. Each
browser then shows a dark red solid line if both endpoints are `Energized` or
`Energize today`, in any combination. Otherwise it uses the cable's test style.
`Energize today` plans apply only in the browser where they were set.
Hover equipment, or focus it with the keyboard, to see a card with its full ID
in 16px text and its electrical status without zooming. Escape dismisses the card;
dragging/zooming/floor changes also dismiss it. Click/tap for the details panel.

POD rectangles and room comments such as `E6-110-01` or `E-1-2` are reference
areas, not selectable equipment. In 2D, room names stay centered near the top
inside each room. In 2.5D, larger horizontal labels sit outside the back edge,
with a thin leader pointing to the room. External labels are included in the
fitted camera bounds. Their positions do not change
with electrical status. All breathing lightning is drawn in the last SVG layer,
above equipment, room names and the selection rectangle. Energized devices use
a stronger red fill and dark red border/marker for visibility.
In 2.5D, energized and planned-for-today devices use the same enlarged 9-unit
lightning regardless of device footprint, with the original 2.2-second scaling
and opacity breathing animation. No warning triangle is drawn.
Lightning markers retain at least 75% opacity when search or connection focus dims
other equipment, keeping electrical hazards visible during inspection.
Roofs and enclosure faces use matching red/orange shading in full, simplified
and dense-floor models.
The equipment inspector shows an electrical hazard warning and distinguishes
planned energization awaiting confirmation from confirmed energized equipment.
PODs within fix remain visible across floors.
Equipment rectangles have a small inset for spacing. Floor alignment translates
equipment and rooms together while preserving device dimensions and spacing.

The default Energized state requires a date in SystemElements' exact
`Energized: Completed` column. N/A, Completed without a date, and the separate
Circuit Energized column do not energize a device. Unmatched/ambiguous IDs stay
visible as Unknown and appear in source diagnostics. Manual changes persist in
this browser only. Reset device or Reset all statuses restores workbook values;
the global reset includes floors not currently displayed.

To add floors, append unique `floor_id`, `label`, `file_name`, and one-based
`page_number` entries to `config/layout_plans.json`. The current two-page PDF
maps page 1 to First Floor and page 2 to Second Floor. New PDF pages must be
registered here and the Layout builder rerun before appearing in the dropdown.
Each configured PDF page needs exactly one boundary rectangle; fix rectangles
are optional. Second Floor has `"align_to_floor_id": "first-floor"`: its room
area's top and right edges align with First Floor by translation, without moving
fixed equipment/PODs. Add this optional field to future floors to align them to
an earlier configured, available floor. When no rooms exist on a floor, its
floor-local equipment/region bounds provide the alignment anchor. Source PDF
geometry and boundary dimensions are retained; generated local coordinates
include the translation. Floors without this field keep boundary-relative
coordinates. Rebuild the Layout dataset after changing alignment settings.
When renaming a layout PDF, update `file_name` in every floor entry using that PDF
in `config/layout_plans.json` to match the file under `raw_data/power_plan/`.
Keep `floor_id`, `label`, and `page_number` unchanged for a filename-only change,
then run `python scripts/etl/build_layout_plan.py` from the root and reload
`/layout`. Python/React source changes are not needed. The general power-plan
builder discovers all PDFs by extension; a normal full ETL refreshes its source
metadata too, or run `python scripts/etl/build_power_plan.py` separately.
Refresh from the repository root after saving/closing the source files:

```powershell
python scripts/etl/normalize_equipment.py
python scripts/etl/build_layout_plan.py
```

The normal ETL also builds this dataset. Reload the browser after rebuilding;
static publication requires building/publishing updated code and data.

## Remote NETA review viewing

Equipment can display and filter Failed / Review Required reports, including
evidence, using `/data/neta_report_reviews.json` on the website. Remote readers
do not need the local automation service; editing remains local.

The normal ETL generates this snapshot. To update only review results, run from
the repository root before building/publishing:

```powershell
python scripts/etl/build_neta_report_reviews.py
cd frontend
npm run build
```

Publish the updated `dist/` contents, including `data/neta_report_reviews.json`.
For a running Vite server, the generated `public/data/` file is served directly.
The builder honors `IAD6_EPS_TRACKER_ROOT`.

The browser keeps a five-minute in-memory snapshot cache across page navigation
and shares concurrent requests. On the next load after expiration, it revalidates
the file with the server. Reloading the browser also revalidates it. Existing
report matching indexes remain cached. The page shows the snapshot publication
time; local edits appear remotely after regenerating and publishing the data.
