import type { AppLogId, UserId } from "#lib/schemas.js";
import { describe, expect, it, vi } from "vitest";
import { buildIssueWebhookPayload, deliverIssueWebhook, type DiagnosticLogEntry } from "./webhook";

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;
const LOG_ID = "01950000-0000-7000-8000-000000000002" as AppLogId;

const sampleLog: DiagnosticLogEntry = {
	id: LOG_ID,
	label: "Database timeout",
	level: "ERROR",
	timestamp: "2026-12-08T19:20:00.000Z",
	annotations: {
		userId: USER_ID,
		routeId: "/(app)/characters",
		context: { query: "select 1" }
	}
};

describe("buildIssueWebhookPayload", () => {
	const submittedAt = new Date("2026-12-08T19:30:00.000Z");

	it("includes submittedAt and diagnostic logs for bug reports", () => {
		const payload = buildIssueWebhookPayload({
			issueNumber: 42,
			issueUrl: "https://github.com/sillvva/ddal-svelte/issues/42",
			reporterUserId: USER_ID,
			reportType: "bug",
			submittedAt,
			logs: [sampleLog]
		});

		expect(payload).toEqual({
			issueNumber: 42,
			issueUrl: "https://github.com/sillvva/ddal-svelte/issues/42",
			reporterUserId: USER_ID,
			reportType: "bug",
			submittedAt: "2026-12-08T19:30:00.000Z",
			logs: [sampleLog]
		});
	});

	it("omits logs and submittedAt for feature and feedback reports", () => {
		const feature = buildIssueWebhookPayload({
			issueNumber: 43,
			issueUrl: "https://github.com/sillvva/ddal-svelte/issues/43",
			reporterUserId: USER_ID,
			reportType: "feature",
			submittedAt,
			logs: [sampleLog]
		});

		expect(feature).toEqual({
			issueNumber: 43,
			issueUrl: "https://github.com/sillvva/ddal-svelte/issues/43",
			reporterUserId: USER_ID,
			reportType: "feature"
		});
		expect("logs" in feature).toBe(false);
		expect("submittedAt" in feature).toBe(false);
	});
});

describe("deliverIssueWebhook", () => {
	const payload = buildIssueWebhookPayload({
		issueNumber: 99,
		issueUrl: "https://github.com/sillvva/ddal-svelte/issues/99",
		reporterUserId: USER_ID,
		reportType: "bug",
		submittedAt: new Date("2026-12-08T19:30:00.000Z"),
		logs: [sampleLog]
	});

	it("sends a POST request with Authorization Bearer token and no signature headers, succeeding on 2xx", async () => {
		const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
		const sleepMock = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();

		const result = await deliverIssueWebhook({
			url: "https://triage.example.com/webhook",
			secret: "super-secret",
			payload,
			fetchFn: fetchMock,
			sleepFn: sleepMock
		});

		expect(result).toEqual({ ok: true, status: 202, attempts: 1 });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(sleepMock).not.toHaveBeenCalled();

		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe("https://triage.example.com/webhook");
		expect(init?.method).toBe("POST");
		const headers = init?.headers as Record<string, string>;
		expect(headers["Content-Type"]).toBe("application/json");
		expect(headers["User-Agent"]).toBe("ddal-svelte");
		expect(headers["Authorization"]).toBe("Bearer super-secret");
		expect(headers["X-Hub-Signature-256"]).toBeUndefined();
		expect(headers["X-Webhook-Signature"]).toBeUndefined();
		expect(headers["X-Webhook-Timestamp"]).toBeUndefined();
	});

	it("retries on 5xx and succeeds on a later attempt", async () => {
		const fetchMock = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response("err", { status: 503 }))
			.mockResolvedValueOnce(new Response("ok", { status: 200 }));
		const sleepMock = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();

		const result = await deliverIssueWebhook({
			url: "https://triage.example.com/webhook",
			secret: "super-secret",
			payload,
			maxRetries: 2,
			baseDelayMs: 500,
			fetchFn: fetchMock,
			sleepFn: sleepMock
		});

		expect(result).toEqual({ ok: true, status: 200, attempts: 2 });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(sleepMock).toHaveBeenCalledWith(500);
	});

	it("does not retry on 4xx client errors (other than 429) and never leaks the secret", async () => {
		const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("bad request", { status: 400 }));
		const sleepMock = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();

		const result = await deliverIssueWebhook({
			url: "https://triage.example.com/webhook",
			secret: "super-secret",
			payload,
			maxRetries: 2,
			fetchFn: fetchMock,
			sleepFn: sleepMock
		});

		expect(result).toEqual({ ok: false, status: 400, error: "Webhook responded with HTTP 400", attempts: 1 });
		expect(JSON.stringify(result)).not.toContain("super-secret");
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(sleepMock).not.toHaveBeenCalled();
	});

	it("retries network failures up to maxRetries and returns failure details without leaking the secret", async () => {
		const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNREFUSED"));
		const sleepMock = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue();

		const result = await deliverIssueWebhook({
			url: "https://triage.example.com/webhook",
			secret: "super-secret",
			payload,
			maxRetries: 2,
			baseDelayMs: 100,
			fetchFn: fetchMock,
			sleepFn: sleepMock
		});

		expect(result).toEqual({ ok: false, error: "ECONNREFUSED", attempts: 3 });
		expect(JSON.stringify(result)).not.toContain("super-secret");
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(sleepMock).toHaveBeenNthCalledWith(1, 100);
		expect(sleepMock).toHaveBeenNthCalledWith(2, 300);
	});
});
