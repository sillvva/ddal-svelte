import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	buildIssueBody,
	ISSUE_REPORT_BUG_FIELD_MAX,
	ISSUE_REPORT_DESCRIPTION_MAX,
	ISSUE_REPORT_TITLE_MAX,
	issueReportFormSchema,
	sanitizeContextValue,
	sanitizePageUrl
} from "./issue-report";
import type { UserId } from "./schemas";

const USER_ID = "01950000-0000-7000-8000-000000000001" as UserId;

function baseBugInput(overrides: Partial<v.InferInput<typeof issueReportFormSchema>> = {}) {
	return {
		type: "bug" as const,
		title: "Character level does not update",
		whatHappened: "After adding a log, the level stayed at 1.",
		expected: "Level should increase to 2.",
		stepsToReproduce: "1. Open character\n2. Add level-up log",
		description: "",
		pageUrl: "https://ddal.dekok.dev/characters/123",
		...overrides
	};
}

function baseFeatureInput(overrides: Partial<v.InferInput<typeof issueReportFormSchema>> = {}) {
	return {
		type: "feature" as const,
		title: "Export character sheet to PDF",
		whatHappened: "",
		expected: "",
		stepsToReproduce: "",
		description: "It would be helpful to print or export a formatted PDF.",
		pageUrl: "https://ddal.dekok.dev/characters",
		...overrides
	};
}

describe("issueReportFormSchema", () => {
	it("accepts a valid bug report with all required bug fields", () => {
		const result = v.safeParse(issueReportFormSchema, baseBugInput());
		expect(result.success).toBe(true);
	});

	it("requires whatHappened, expected, and stepsToReproduce for bug reports and attaches issues to their field paths", () => {
		const result = v.safeParse(
			issueReportFormSchema,
			baseBugInput({ whatHappened: "   ", expected: "", stepsToReproduce: "!!!" })
		);
		expect(result.success).toBe(false);
		if (result.success) return;

		const paths = result.issues.map((issue) => issue.path?.map((p) => p.key).join("."));
		expect(paths).toContain("whatHappened");
		expect(paths).toContain("expected");
		expect(paths).toContain("stepsToReproduce");
		expect(paths).not.toContain("description");
		expect(paths.every(Boolean)).toBe(true);
	});

	it("accepts a valid feature request or feedback report without bug fields", () => {
		expect(v.safeParse(issueReportFormSchema, baseFeatureInput()).success).toBe(true);
		expect(v.safeParse(issueReportFormSchema, baseFeatureInput({ type: "feedback" })).success).toBe(true);
	});

	it("requires description for feature and feedback reports and attaches the issue to description", () => {
		const result = v.safeParse(issueReportFormSchema, baseFeatureInput({ description: "   " }));
		expect(result.success).toBe(false);
		if (result.success) return;

		const paths = result.issues.map((issue) => issue.path?.map((p) => p.key).join("."));
		expect(paths).toEqual(["description"]);
	});

	it("enforces title required and 100-character grapheme max length", () => {
		expect(ISSUE_REPORT_TITLE_MAX).toBe(100);

		const emptyTitle = v.safeParse(issueReportFormSchema, baseBugInput({ title: "   " }));
		expect(emptyTitle.success).toBe(false);

		const maxOk = v.safeParse(issueReportFormSchema, baseBugInput({ title: "a".repeat(ISSUE_REPORT_TITLE_MAX) }));
		expect(maxOk.success).toBe(true);

		const tooLong = v.safeParse(issueReportFormSchema, baseBugInput({ title: "a".repeat(ISSUE_REPORT_TITLE_MAX + 1) }));
		expect(tooLong.success).toBe(false);
		if (!tooLong.success) {
			expect(tooLong.issues[0]?.message).toBe("Title must be 100 characters or fewer");
		}
	});

	it("enforces grapheme limits on bug fields and description", () => {
		expect(
			v.safeParse(issueReportFormSchema, baseBugInput({ whatHappened: "a".repeat(ISSUE_REPORT_BUG_FIELD_MAX + 1) })).success
		).toBe(false);
		expect(
			v.safeParse(issueReportFormSchema, baseFeatureInput({ description: "a".repeat(ISSUE_REPORT_DESCRIPTION_MAX + 1) })).success
		).toBe(false);
	});
});

describe("context sanitization", () => {
	it("strips newlines, control characters, and backticks", () => {
		expect(sanitizeContextValue("Mozilla/5.0\n## Injected\r\n`code`\x00", 200)).toBe("Mozilla/5.0 ## Injected 'code'");
	});

	it("accepts http(s) URLs and root-relative paths and rejects other schemes", () => {
		expect(sanitizePageUrl("https://ddal.dekok.dev/characters?search=foo")).toBe("https://ddal.dekok.dev/characters?search=foo");
		expect(sanitizePageUrl("/characters/123")).toBe("/characters/123");
		expect(sanitizePageUrl("javascript:alert(1)")).toBe("(unknown)");
		expect(sanitizePageUrl("")).toBe("(unknown)");
	});
});

describe("buildIssueBody", () => {
	const submittedAt = new Date("2026-12-08T19:30:00.000Z");

	it("builds markdown sections for bug reports with reporter id and UTC timestamp", () => {
		const parsed = v.parse(issueReportFormSchema, baseBugInput());
		const body = buildIssueBody(parsed, {
			pageUrl: parsed.pageUrl,
			userAgent: "Mozilla/5.0 TestBrowser",
			reporterUserId: USER_ID,
			submittedAt
		});

		expect(body).toContain("## What happened\n\nAfter adding a log, the level stayed at 1.");
		expect(body).toContain("## Expected\n\nLevel should increase to 2.");
		expect(body).toContain("## Steps to reproduce\n\n1. Open character\n2. Add level-up log");
		expect(body).toContain("## Context");
		expect(body).toContain("- **Page URL:** https://ddal.dekok.dev/characters/123");
		expect(body).toContain("- **Browser:** Mozilla/5.0 TestBrowser");
		expect(body).toContain(`- **Reporter ID:** \`${USER_ID}\``);
		expect(body).toContain("- **Submitted (UTC):** `2026-12-08T19:30:00.000Z`");
	});

	it("builds markdown sections for feature and feedback reports without submission timestamp", () => {
		const parsed = v.parse(issueReportFormSchema, baseFeatureInput());
		const body = buildIssueBody(parsed, {
			pageUrl: parsed.pageUrl,
			userAgent: "TestBrowser",
			reporterUserId: USER_ID,
			submittedAt
		});

		expect(body).toContain("## Description\n\nIt would be helpful to print or export a formatted PDF.");
		expect(body).toContain("## Context");
		expect(body).toContain(`- **Reporter ID:** \`${USER_ID}\``);
		expect(body).not.toContain("Submitted (UTC)");
	});
});
