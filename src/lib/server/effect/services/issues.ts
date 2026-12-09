import {
	buildIssueBody,
	ISSUE_REPORT_DAILY_LIMIT,
	ISSUE_REPORT_LOG_LABEL,
	ISSUE_REPORT_LOG_LIMIT,
	ISSUE_REPORT_LOG_WINDOW_MINUTES,
	ISSUE_REPORT_META,
	ISSUE_REPORT_RATE_LIMIT_MESSAGE,
	type IssueReportFormOutput,
	type SubmittedIssueResult
} from "#lib/issue-report.js";
import type { Annotations, AppLogId, LocalsUser, UserId } from "#lib/schemas.js";
import { DBService, runQuery } from "#lib/server/db/index.js";
import { appLogs } from "#lib/server/db/schema.js";
import { withErrorContext, type ErrorParams } from "#lib/server/effect/errors.js";
import { AppLog } from "#lib/server/effect/logging.js";
import { AdminService } from "#lib/server/effect/services/admin.js";
import { buildIssueWebhookPayload, deliverIssueWebhook, type DiagnosticLogEntry } from "#lib/server/issues/webhook.js";
import { GITHUB_ISSUES_TOKEN, ISSUE_WEBHOOK_SECRET, ISSUE_WEBHOOK_URL } from "$app/env/private";
import type { RequestEvent } from "@sveltejs/kit";
import { and, count, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { Context, Data, DateTime, Effect, Layer } from "effect";
import * as v from "valibot";

const GITHUB_ISSUES_API_URL = "https://api.github.com/repos/sillvva/ddal-svelte/issues";
const GITHUB_REQUEST_TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const githubIssueResponseSchema = v.object({
	number: v.number(),
	html_url: v.string(),
	title: v.string()
});

export class IssueRateLimitError extends Data.TaggedError("IssueRateLimitError")<ErrorParams> {
	constructor() {
		super({
			message: ISSUE_REPORT_RATE_LIMIT_MESSAGE,
			status: 429
		});
	}
}

export class IssueReportingUnavailableError extends Data.TaggedError("IssueReportingUnavailableError")<ErrorParams> {
	constructor() {
		super({
			message: "Issue reporting is temporarily unavailable. Please try again later.",
			status: 503
		});
	}
}

export class GitHubIssueError extends Data.TaggedError("GitHubIssueError")<ErrorParams> {
	constructor(cause?: unknown) {
		super({
			message: "Could not submit your report right now. Please try again later.",
			status: 502,
			cause
		});
	}
}

function isValidHttpUrl(value: string): boolean {
	try {
		const parsed = new URL(value);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

function buildSubmissionAnnotations(user: LocalsUser, event: RequestEvent, context: Record<string, unknown>): Annotations {
	return {
		userId: user.id,
		username: user.name,
		...(event.locals.session?.impersonatedBy ? { impersonatedBy: event.locals.session.impersonatedBy } : {}),
		routeId: event.locals.routeId,
		remote: "issues.forms.submit",
		...(Object.keys(event.locals.params).length > 0 ? { params: event.locals.params } : {}),
		context
	};
}

export class IssueService extends Context.Service<IssueService>()("IssueService", {
	make: Effect.fn("IssueService")(function* () {
		const { db } = yield* DBService;

		const countRecentReports = Effect.fn("IssueService.countRecentReports")(function* (userId: UserId, now: Date) {
			const windowStart = new Date(now.getTime() - DAY_MS);
			const rows = yield* runQuery(
				db
					.select({ total: count() })
					.from(appLogs)
					.where(
						and(
							eq(appLogs.label, ISSUE_REPORT_LOG_LABEL),
							sql`${appLogs.annotations}->>'userId' = ${userId}`,
							gte(appLogs.timestamp, windowStart)
						)
					)
			);
			return rows[0]?.total ?? 0;
		});

		const getRecentDiagnosticLogs = Effect.fn("IssueService.getRecentDiagnosticLogs")(function* (
			userId: UserId,
			submittedAt: Date
		) {
			const cutoff = new Date(submittedAt.getTime() - ISSUE_REPORT_LOG_WINDOW_MINUTES * MINUTE_MS);
			const rows = yield* runQuery(
				db
					.select({
						id: appLogs.id,
						label: appLogs.label,
						level: appLogs.level,
						annotations: appLogs.annotations,
						timestamp: appLogs.timestamp
					})
					.from(appLogs)
					.where(
						and(
							inArray(appLogs.level, ["ERROR", "WARN"]),
							sql`${appLogs.annotations}->>'userId' = ${userId}`,
							gte(appLogs.timestamp, cutoff),
							lte(appLogs.timestamp, submittedAt)
						)
					)
					.orderBy(desc(appLogs.timestamp), desc(appLogs.id))
					.limit(ISSUE_REPORT_LOG_LIMIT)
			);

			return rows
				.filter((row): row is typeof row & { level: "ERROR" | "WARN" } => row.level === "ERROR" || row.level === "WARN")
				.map((row): DiagnosticLogEntry => ({
					id: row.id,
					label: row.label,
					level: row.level,
					timestamp: row.timestamp.toISOString(),
					annotations: row.annotations
				}));
		});

		/**
		 * Inserts the rate-limit counter row before calling GitHub so the daily limit can never
		 * silently undercount if a post-create insert were to fail.
		 */
		const reserveRateLimitSlot = Effect.fn("IssueService.reserveRateLimitSlot")(function* (
			user: LocalsUser,
			event: RequestEvent,
			submittedAt: Date,
			reportType: IssueReportFormOutput["type"]
		) {
			const annotations = buildSubmissionAnnotations(user, event, {
				reportType,
				status: "pending"
			});

			const inserted = yield* runQuery(
				db
					.insert(appLogs)
					.values([
						{
							label: ISSUE_REPORT_LOG_LABEL,
							level: "INFO",
							annotations,
							timestamp: submittedAt
						}
					])
					.returning({ id: appLogs.id })
			);

			const row = inserted[0];
			if (!row) return yield* new IssueReportingUnavailableError();
			return row.id;
		});

		const releaseRateLimitSlot = Effect.fn("IssueService.releaseRateLimitSlot")(function* (logId: AppLogId) {
			yield* runQuery(db.delete(appLogs).where(eq(appLogs.id, logId)));
		});

		const finalizeRateLimitSlot = Effect.fn("IssueService.finalizeRateLimitSlot")(function* (
			logId: AppLogId,
			user: LocalsUser,
			event: RequestEvent,
			reportType: IssueReportFormOutput["type"],
			issue: { number: number; html_url: string }
		) {
			const annotations = buildSubmissionAnnotations(user, event, {
				reportType,
				status: "created",
				issueNumber: issue.number,
				issueUrl: issue.html_url
			});

			yield* runQuery(db.update(appLogs).set({ annotations }).where(eq(appLogs.id, logId)));
		});

		return {
			submit: Effect.fn("IssueService.submit")(
				function* (user: LocalsUser, input: IssueReportFormOutput, event: RequestEvent) {
					if (!GITHUB_ISSUES_TOKEN) {
						yield* AppLog.error("Issue reporting failed: GITHUB_ISSUES_TOKEN is not configured");
						return yield* new IssueReportingUnavailableError();
					}

					const submittedAt = DateTime.toDate(yield* DateTime.now);
					const recentCount = yield* countRecentReports(user.id, submittedAt);
					if (recentCount >= ISSUE_REPORT_DAILY_LIMIT) {
						return yield* new IssueRateLimitError();
					}

					// Reserve the counter row before calling GitHub. If the DB write fails, abort
					// before creating an issue so the rate limit can never silently undercount.
					const slotId = yield* reserveRateLimitSlot(user, event, submittedAt, input.type);

					const meta = ISSUE_REPORT_META[input.type];
					const userAgent = event.request.headers.get("user-agent") ?? "";
					const body = buildIssueBody(input, {
						pageUrl: input.pageUrl,
						userAgent,
						reporterUserId: user.id,
						submittedAt
					});

					const created = yield* Effect.tryPromise({
						try: async () => {
							const response = await fetch(GITHUB_ISSUES_API_URL, {
								method: "POST",
								headers: {
									Accept: "application/vnd.github+json",
									Authorization: `Bearer ${GITHUB_ISSUES_TOKEN}`,
									"Content-Type": "application/json",
									"User-Agent": "ddal-svelte",
									"X-GitHub-Api-Version": "2022-11-28"
								},
								body: JSON.stringify({
									title: input.title,
									body,
									labels: [meta.githubLabel]
								}),
								signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS)
							});

							if (!response.ok) {
								const responseText = await response.text().catch(() => "");
								throw new Error(`GitHub API responded with HTTP ${response.status}: ${responseText.slice(0, 500)}`);
							}

							const json: unknown = await response.json();
							return v.parse(githubIssueResponseSchema, json);
						},
						catch: (err) => new GitHubIssueError(err)
					}).pipe(
						Effect.tapError(() =>
							releaseRateLimitSlot(slotId).pipe(
								Effect.catch((releaseErr) =>
									AppLog.warn("Failed to release reserved rate-limit slot after GitHub error", {
										slotId,
										error: releaseErr instanceof Error ? releaseErr.message : String(releaseErr)
									})
								)
							)
						)
					);

					yield* finalizeRateLimitSlot(slotId, user, event, input.type, created).pipe(
						Effect.catch((err) =>
							AppLog.warn("Failed to attach issue metadata to rate-limit applog row", {
								slotId,
								issueNumber: created.number,
								error: err instanceof Error ? err.message : String(err)
							})
						)
					);

					const diagnosticLogs =
						input.type === "bug"
							? yield* getRecentDiagnosticLogs(user.id, submittedAt).pipe(
									Effect.catch((err) =>
										AppLog.error("Failed to read diagnostic logs for bug report webhook", {
											issueNumber: created.number,
											error: err instanceof Error ? err.message : String(err)
										}).pipe(Effect.as([] as DiagnosticLogEntry[]))
									)
								)
							: undefined;

					if (!ISSUE_WEBHOOK_URL || !ISSUE_WEBHOOK_SECRET) {
						yield* AppLog.info("Issue triage webhook skipped: webhook URL or secret is not configured", {
							issueNumber: created.number,
							reportType: input.type
						});
					} else if (!isValidHttpUrl(ISSUE_WEBHOOK_URL)) {
						yield* AppLog.warn("Issue triage webhook skipped: ISSUE_WEBHOOK_URL is not a valid http(s) URL", {
							issueNumber: created.number,
							reportType: input.type
						});
					} else {
						const payload = buildIssueWebhookPayload({
							issueNumber: created.number,
							issueUrl: created.html_url,
							reporterUserId: user.id,
							reportType: input.type,
							submittedAt,
							logs: diagnosticLogs
						});

						// Capture runtime and log annotations before returning so background error logging
						// never relies on SvelteKit's request-scoped `getRequestEvent()`.
						const runtime = event.locals.runtime;
						const baseAnnotations = buildSubmissionAnnotations(user, event, {
							issueNumber: created.number,
							reportType: input.type
						});

						void deliverIssueWebhook({
							url: ISSUE_WEBHOOK_URL,
							secret: ISSUE_WEBHOOK_SECRET,
							payload
						})
							.then(async (result) => {
								if (result.ok) return;
								console.error(
									`[IssueService] Triage webhook failed for issue #${created.number} after ${result.attempts} attempts: ${result.error}`
								);
								await runtime
									.runPromise(
										Effect.gen(function* () {
											const Admin = yield* AdminService;
											yield* Admin.saveLog({
												label: "Issue triage webhook delivery failed",
												level: "ERROR",
												timestamp: new Date(),
												annotations: {
													...baseAnnotations,
													context: {
														...baseAnnotations.context,
														attempts: result.attempts,
														status: result.status,
														error: result.error
													}
												}
											});
										})
									)
									.catch((logErr) => {
										console.error("[IssueService] Failed to persist webhook error log:", logErr);
									});
							})
							.catch((err) => {
								console.error(`[IssueService] Unexpected webhook error for issue #${created.number}:`, err);
							});
					}

					const result: SubmittedIssueResult = {
						number: created.number,
						title: created.title,
						url: created.html_url,
						type: input.type,
						label: meta.githubLabel
					};

					return result;
				},
				(effect, user, input) => withErrorContext(effect, "IssueService.submit", { userId: user.id, type: input.type })
			)
		};
	})()
}) {
	static readonly layer = Layer.effect(this, this.make);
}
