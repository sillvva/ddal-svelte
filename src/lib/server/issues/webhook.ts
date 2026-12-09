import type { IssueReportType } from "#lib/issue-report.js";
import type { Annotations, AppLogId, UserId } from "#lib/schemas.js";

export interface DiagnosticLogEntry {
	id: AppLogId;
	label: string;
	level: "ERROR" | "WARN";
	timestamp: string;
	annotations: Annotations;
}

export type IssueWebhookPayload =
	| {
			issueNumber: number;
			issueUrl: string;
			reporterUserId: UserId;
			reportType: "bug";
			submittedAt: string;
			logs: DiagnosticLogEntry[];
	  }
	| {
			issueNumber: number;
			issueUrl: string;
			reporterUserId: UserId;
			reportType: Exclude<IssueReportType, "bug">;
	  };

export function buildIssueWebhookPayload(params: {
	issueNumber: number;
	issueUrl: string;
	reporterUserId: UserId;
	reportType: IssueReportType;
	submittedAt: Date;
	logs?: DiagnosticLogEntry[];
}): IssueWebhookPayload {
	if (params.reportType === "bug") {
		return {
			issueNumber: params.issueNumber,
			issueUrl: params.issueUrl,
			reporterUserId: params.reporterUserId,
			reportType: "bug",
			submittedAt: params.submittedAt.toISOString(),
			logs: params.logs ?? []
		};
	}

	return {
		issueNumber: params.issueNumber,
		issueUrl: params.issueUrl,
		reporterUserId: params.reporterUserId,
		reportType: params.reportType
	};
}

export interface DeliverWebhookOptions {
	url: string;
	/** Bearer token sent in the `Authorization` header. Never logged. */
	secret: string;
	payload: IssueWebhookPayload;
	maxRetries?: number;
	baseDelayMs?: number;
	timeoutMs?: number;
	fetchFn?: typeof fetch;
	sleepFn?: (ms: number) => Promise<void>;
}

export type DeliverWebhookResult =
	{ ok: true; status: number; attempts: number } | { ok: false; status?: number; error: string; attempts: number };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
	return status === 429 || status >= 500;
}

/**
 * POSTs the issue triage webhook authenticated with `Authorization: Bearer <secret>`.
 * Retries transient network errors, 429, and 5xx responses with exponential backoff.
 */
export async function deliverIssueWebhook(options: DeliverWebhookOptions): Promise<DeliverWebhookResult> {
	const {
		url,
		secret,
		payload,
		maxRetries = 2,
		baseDelayMs = 1000,
		timeoutMs = 10_000,
		fetchFn = fetch,
		sleepFn = defaultSleep
	} = options;

	const rawBody = JSON.stringify(payload);
	const totalAttempts = maxRetries + 1;
	let lastError = "Unknown webhook delivery error";
	let lastStatus: number | undefined;

	for (let attempt = 1; attempt <= totalAttempts; attempt++) {
		try {
			const response = await fetchFn(url, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"User-Agent": "ddal-svelte",
					Authorization: `Bearer ${secret}`
				},
				body: rawBody,
				signal: AbortSignal.timeout(timeoutMs)
			});

			if (response.ok) {
				return { ok: true, status: response.status, attempts: attempt };
			}

			lastStatus = response.status;
			lastError = `Webhook responded with HTTP ${response.status}`;

			if (!isRetryableStatus(response.status) || attempt === totalAttempts) {
				return { ok: false, status: lastStatus, error: lastError, attempts: attempt };
			}
		} catch (err) {
			lastStatus = undefined;
			lastError = err instanceof Error ? err.message : String(err);

			if (attempt === totalAttempts) {
				return { ok: false, error: lastError, attempts: attempt };
			}
		}

		await sleepFn(baseDelayMs * Math.pow(3, attempt - 1));
	}

	return { ok: false, status: lastStatus, error: lastError, attempts: totalAttempts };
}
