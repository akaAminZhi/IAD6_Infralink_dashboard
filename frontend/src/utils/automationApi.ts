import type {
  AutomationHealth,
  AutoSyncStatus,
  BrowserLoginSession,
  BrowserLoginAction,
  AutomationJob,
  AutomationRun,
  DailyReport,
  DailyReportValidation,
  JobOptions,
  MvDailyReport,
  MvDailyReportValidation,
  MvEquipmentComment,
  MvEquipmentCommentsResponse,
  NetaReportReviewsResponse,
  SavedDailyReport,
  SavedMvDailyReport,
  SiteDailyReport, SavedSiteDailyReport, TestSite,
} from "../types/automation";
import type { NetaPositionBaselineInput, NetaPositionBaselines } from "../types/netaPositions";
import type { LayoutEnergizationRecord, LayoutManualCableEnergization, LayoutManualEnergization } from "../types/data";
import { isLocalOperationsMode } from "./localOperations";

const API_BASE =
  import.meta.env.VITE_AUTOMATION_API_URL?.replace(/\/$/, "") ??
  (isLocalOperationsMode() ? "http://127.0.0.1:8765/api/automation" : "/api/automation");

let tokenGetter: (() => Promise<string | null>) | null = null;

export function setAutomationTokenGetter(getter: (() => Promise<string | null>) | null) {
  tokenGetter = getter;
  clearNetaReportReviewCache();
}

export function getAutomationAccess() {
  return request<{ user_id: string }>("/access");
}

export function getLayoutEnergizations() {
  return request<{ records: LayoutEnergizationRecord[] }>("/layout-energizations");
}

export function saveLayoutEnergization(equipmentId: string, energized: boolean, expectedRevision: number) {
  return putLayoutEnergization<LayoutManualEnergization>({ equipment_id: equipmentId }, energized, expectedRevision);
}

export function saveLayoutCableEnergization(cableId: string, energized: boolean, expectedRevision: number) {
  return putLayoutEnergization<LayoutManualCableEnergization>({ cable_id: cableId }, energized, expectedRevision);
}

function putLayoutEnergization<T extends LayoutEnergizationRecord>(
  target: { equipment_id: string } | { cable_id: string }, energized: boolean, expectedRevision: number,
) {
  return request<T>("/layout-energizations", {
    method: "PUT",
    body: JSON.stringify({ ...target, energized, expected_revision: expectedRevision, confirmed: energized }),
  });
}

export function decideNetaDuplicate(matchId: string, revision: string, action: "confirm" | "revoke") {
  return request<AutomationRun>("/neta-report-duplicates/decisions", {
    method: "POST", body: JSON.stringify({ match_id: matchId, expected_revision: revision, action, confirmed: true }),
  });
}

export interface NetaGcRenamePreview {
  device: string;
  old_name: string;
  new_name: string;
  will_queue_cxalloy: boolean;
}

function gcRenameBody(reportFile: string, newName: string, expectedSha256: string) {
  return JSON.stringify({ report_file: reportFile, new_name: newName, expected_sha256: expectedSha256, confirmed: true });
}

/** Read-only Tracker preflight; local operator only. */
export function previewNetaGcRename(reportFile: string, newName: string, expectedSha256: string) {
  return request<NetaGcRenamePreview>("/neta-report-names/preview", {
    method: "POST", body: gcRenameBody(reportFile, newName, expectedSha256),
  });
}

export function renameNetaGcReport(reportFile: string, newName: string, expectedSha256: string) {
  return request<AutomationRun>("/neta-report-names", {
    method: "POST", body: gcRenameBody(reportFile, newName, expectedSha256),
  });
}

export function getNetaPositionBaselines() {
  return request<NetaPositionBaselines & { editable: boolean }>("/neta-position-baselines");
}

/** Saves one family; 409 when another operator saved since `expectedRevision`. */
export function saveNetaPositionBaseline(family: string, baseline: NetaPositionBaselineInput, expectedRevision: number) {
  return request<NetaPositionBaselines>(`/neta-position-baselines/${encodeURIComponent(family)}`, {
    method: "PUT", body: JSON.stringify({ ...baseline, expected_revision: expectedRevision }),
  });
}

export function deleteNetaPositionBaseline(family: string, expectedRevision: number) {
  return request<NetaPositionBaselines>(
    `/neta-position-baselines/${encodeURIComponent(family)}?expected_revision=${expectedRevision}`,
    { method: "DELETE" },
  );
}

export function setNetaReportPositionLink(
  family: string, equipmentId: string, sha256: string, position: string | null, expectedRevision: number,
) {
  return request<NetaPositionBaselines>(`/neta-position-links/${encodeURIComponent(family)}`, {
    method: "PATCH",
    body: JSON.stringify({ equipment_id: equipmentId, sha256, position, expected_revision: expectedRevision }),
  });
}

export function getAutomationRun(runId: string) {
  return request<AutomationRun>(`/runs/${encodeURIComponent(runId)}`);
}

export class AutomationApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AutomationApiError";
    this.status = status;
  }
}

async function requestResponse(path: string, init?: RequestInit): Promise<Response> {
  const token = await tokenGetter?.();
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let message = `Automation request failed (${response.status}).`;
    try {
      const payload = (await response.json()) as { detail?: string };
      message = payload.detail ?? message;
    } catch {
      // Preserve the fallback message when the service returns non-JSON output.
    }
    throw new AutomationApiError(message, response.status);
  }
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  return (await response.json()) as T;
}

export interface NetaVersionFile {
  name: string;
  source: "main" | "updates";
  uploaded_at: string;
  identifier: string;
  verdict: string;
  sha256: string;
}

export interface NetaVersionMatch {
  id: string;
  revision: string;
  device: string;
  current: NetaVersionFile;
  candidate: NetaVersionFile;
  decision: NetaVersionChoice | null;
}

export type NetaVersionChoice = "keep" | "adopt";

export function getNetaVersionMatches(device: string) {
  return request<{ matches: NetaVersionMatch[] }>(`/neta-report-versions?device=${encodeURIComponent(device)}`);
}

export async function getNetaVersionPdf(match: NetaVersionMatch, side: "current" | "candidate", signal?: AbortSignal) {
  const response = await requestResponse(`/neta-report-versions/${match.id}/pdf/${side}?revision=${match.revision}`, { signal });
  return response.blob();
}

export function saveNetaVersionDecision(match: NetaVersionMatch, choice: NetaVersionChoice) {
  return request<{ decision: NetaVersionChoice }>(`/neta-report-versions/${match.id}/decision`, {
    method: "POST", body: JSON.stringify({ revision: match.revision, choice }),
  });
}

export function getAutomationHealth() {
  return request<AutomationHealth>("/health");
}

export function getSiteDailyReports(site: TestSite) {
  return request<SiteDailyReport[]>(`/site-daily-reports/${site}`);
}

export function saveSiteDailyReport(site: TestSite, name: string, sections: {
  tested_and_passed: string; failed: string; retested_and_passed: string; overwrite: boolean;
}) {
  return request<SavedSiteDailyReport>(`/site-daily-reports/${site}/${encodeURIComponent(name)}`, {
    method: "PUT", body: JSON.stringify(sections),
  });
}

export function getAutomationJobs() {
  return request<AutomationJob[]>("/jobs");
}

export function getAutomationRuns() {
  return request<AutomationRun[]>("/runs");
}

export function getRunLogs(runId: string, after = 0) {
  return request<{ offset: number; content: string; has_more: boolean }>(
    `/runs/${encodeURIComponent(runId)}/logs?after=${after}`,
  );
}

export function runAutomationJob(
  jobId: string,
  options: JobOptions = {},
  confirmed = false,
) {
  return request<AutomationRun>(`/jobs/${encodeURIComponent(jobId)}/runs`, {
    method: "POST",
    body: JSON.stringify({ options, confirmed }),
  });
}

export function startDailyPipeline(options: { headed: boolean; force: boolean }) {
  return request<AutomationRun>("/pipelines/daily/runs", {
    method: "POST",
    body: JSON.stringify(options),
  });
}

export function updateAutoSyncSettings(settings: { light_minutes: number; full_minutes: number }) {
  return request<AutoSyncStatus>("/auto-sync/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

export function resumeAutomationRun(runId: string) {
  return request<AutomationRun>(`/runs/${encodeURIComponent(runId)}/resume`, {
    method: "POST",
  });
}

export function cancelAutomationRun(runId: string) {
  return request<AutomationRun>(`/runs/${encodeURIComponent(runId)}/cancel`, {
    method: "POST",
  });
}

export function startAutomationLogin(provider: "jc2" | "cxalloy") {
  return request<AutomationRun>(`/logins/${provider}`, { method: "POST" });
}

export function startBrowserLogin(provider: "jc2" | "cxalloy") {
  return request<BrowserLoginSession>(`/browser-logins/${provider}`, { method: "POST" });
}

export function browserLoginAction(sessionId: string, action: BrowserLoginAction) {
  return request<BrowserLoginSession>(`/browser-logins/${encodeURIComponent(sessionId)}/actions`, {
    method: "POST", body: JSON.stringify(action),
  });
}

export function closeBrowserLogin(sessionId: string) {
  return request<{ status: string }>(`/browser-logins/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
}

export function disconnectProvider(provider: "jc2" | "cxalloy") {
  return request<{ disconnected: boolean }>(`/provider-sessions/${provider}`, { method: "DELETE" });
}

export function continueAutomationLogin(runId: string) {
  return request<AutomationRun>(`/runs/${encodeURIComponent(runId)}/continue`, {
    method: "POST",
  });
}

export function getDailyReports() {
  return request<DailyReport[]>("/daily-reports");
}

export function getDailyReport(reportName: string) {
  return request<DailyReport>(`/daily-reports/${encodeURIComponent(reportName)}`);
}

export function validateDailyReport(payload: {
  failed: string;
  retested_and_passed: string;
  tested: string;
}) {
  return request<DailyReportValidation>("/daily-reports/validate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function saveDailyReport(
  reportName: string,
  payload: {
    failed: string;
    retested_and_passed: string;
    tested: string;
    overwrite: boolean;
  },
) {
  return request<SavedDailyReport>(`/daily-reports/${encodeURIComponent(reportName)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function getMvDailyReports() {
  return request<MvDailyReport[]>("/mv-daily-reports");
}

export function getMvDailyReport(reportName: string) {
  return request<MvDailyReport>(
    `/mv-daily-reports/${encodeURIComponent(reportName)}`,
  );
}

export function validateMvDailyReport(payload: {
  tested_and_passed: string;
  partially_tested: string;
  failed: string;
  retested_and_passed: string;
}) {
  return request<MvDailyReportValidation>("/mv-daily-reports/validate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function saveMvDailyReport(
  reportName: string,
  payload: {
    tested_and_passed: string;
    partially_tested: string;
    failed: string;
    retested_and_passed: string;
    overwrite: boolean;
  },
) {
  return request<SavedMvDailyReport>(
    `/mv-daily-reports/${encodeURIComponent(reportName)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export function getMvEquipmentComments() {
  return request<MvEquipmentCommentsResponse>("/mv-equipment-comments");
}

export function addMvEquipmentComment(payload: {
  annotation_id: string;
  text: string;
}) {
  return request<{ comment: MvEquipmentComment }>("/mv-equipment-comments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteMvEquipmentComment(commentId: string) {
  return request<{ comment_id: string }>(
    `/mv-equipment-comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
}

let reviewCache: { value: NetaReportReviewsResponse; expires: number } | null = null;
let reviewRequest: Promise<NetaReportReviewsResponse> | null = null;

export function clearNetaReportReviewCache() {
  reviewCache = null;
  reviewRequest = null;
}

export function getNetaReportReviews(): Promise<NetaReportReviewsResponse> {
  if (reviewCache && Date.now() < reviewCache.expires) {
    return Promise.resolve(reviewCache.value);
  }
  if (reviewRequest) return reviewRequest;
  const pending = request<NetaReportReviewsResponse>("/neta-report-reviews")
    .then((value) => {
      if (reviewRequest === pending) {
        reviewCache = { value, expires: Date.now() + 30_000 };
      }
      return value;
    })
    .finally(() => {
      if (reviewRequest === pending) reviewRequest = null;
    });
  reviewRequest = pending;
  return pending;
}

export async function updateNetaReportReview(
  file: string,
  status: "PASSED" | "FAILED",
) {
  const response = await request<{ report: NetaReportReviewsResponse["reports"][number] }>(
    "/neta-report-reviews",
    {
      method: "PUT",
      body: JSON.stringify({ file, status }),
    },
  );
  clearNetaReportReviewCache();
  return response;
}
