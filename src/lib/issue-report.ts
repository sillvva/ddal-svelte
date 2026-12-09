import * as v from "valibot";
import type { UserId } from "./schemas";

export const ISSUE_REPORT_DAILY_LIMIT = 5;
export const ISSUE_REPORT_TITLE_MAX = 100;
export const ISSUE_REPORT_BUG_FIELD_MAX = 2000;
export const ISSUE_REPORT_DESCRIPTION_MAX = 2000;
export const ISSUE_REPORT_LOG_WINDOW_MINUTES = 60;
export const ISSUE_REPORT_LOG_LIMIT = 5;
export const ISSUE_REPORT_LOG_LABEL = "issue-report:submitted";
export const ISSUE_REPORT_RATE_LIMIT_MESSAGE = `You've reached the limit of ${ISSUE_REPORT_DAILY_LIMIT} reports per day. Try again tomorrow.`;

export const ISSUE_REPORT_TYPES = ["bug", "feature", "feedback"] as const;
export type IssueReportType = (typeof ISSUE_REPORT_TYPES)[number];

export interface IssueReportTypeMeta {
	tabLabel: string;
	mobileTabLabel: string;
	githubLabel: string;
	badgeClass: string;
	icon: string;
	titlePlaceholder: string;
	descriptionPlaceholder: string;
}

export const ISSUE_REPORT_META: Record<IssueReportType, IssueReportTypeMeta> = {
	bug: {
		tabLabel: "Bug",
		mobileTabLabel: "Bug",
		githubLabel: "bug",
		badgeClass: "badge-error",
		icon: "mdi--bug",
		titlePlaceholder: "e.g. Character level doesn't update after adding a log",
		descriptionPlaceholder: ""
	},
	feature: {
		tabLabel: "Feature request",
		mobileTabLabel: "Feature",
		githubLabel: "enhancement",
		badgeClass: "badge-info",
		icon: "mdi--lightbulb-outline",
		titlePlaceholder: "e.g. Filter character logs by season or tier",
		descriptionPlaceholder: "Describe the feature you'd like to see and how it would help..."
	},
	feedback: {
		tabLabel: "Feedback",
		mobileTabLabel: "Feedback",
		githubLabel: "feedback",
		badgeClass: "badge-secondary",
		icon: "mdi--comment-question-outline",
		titlePlaceholder: "e.g. Thoughts on the new log editor",
		descriptionPlaceholder: "Share your thoughts, suggestions, or general feedback..."
	}
};

const trimmedString = v.pipe(v.string(), v.trim());
const maxTitleMessage = (issue: v.MaxGraphemesIssue<string, number>) =>
	`Title must be ${issue.requirement} characters or fewer`;
const maxGraphemesMessage = (issue: v.MaxGraphemesIssue<string, number>) =>
	`Must be ${issue.requirement} characters or fewer (currently ${issue.received})`;

const hasAlphanumeric = (value: string) => /(\p{L}|\p{N})/u.test(value);

export const issueReportFormSchema = v.pipe(
	v.object({
		type: v.picklist(ISSUE_REPORT_TYPES, "Select a report type"),
		title: v.pipe(
			trimmedString,
			v.check(hasAlphanumeric, "Title is required"),
			v.maxGraphemes(ISSUE_REPORT_TITLE_MAX, maxTitleMessage)
		),
		whatHappened: v.pipe(trimmedString, v.maxGraphemes(ISSUE_REPORT_BUG_FIELD_MAX, maxGraphemesMessage)),
		expected: v.pipe(trimmedString, v.maxGraphemes(ISSUE_REPORT_BUG_FIELD_MAX, maxGraphemesMessage)),
		stepsToReproduce: v.pipe(trimmedString, v.maxGraphemes(ISSUE_REPORT_BUG_FIELD_MAX, maxGraphemesMessage)),
		description: v.pipe(trimmedString, v.maxGraphemes(ISSUE_REPORT_DESCRIPTION_MAX, maxGraphemesMessage)),
		pageUrl: v.optional(v.pipe(trimmedString, v.maxLength(2048)), "")
	}),
	v.forward(
		v.check((input) => input.type !== "bug" || hasAlphanumeric(input.whatHappened), "Please describe what happened"),
		["whatHappened"]
	),
	v.forward(
		v.check((input) => input.type !== "bug" || hasAlphanumeric(input.expected), "Please describe what you expected"),
		["expected"]
	),
	v.forward(
		v.check(
			(input) => input.type !== "bug" || hasAlphanumeric(input.stepsToReproduce),
			"Steps to reproduce are required for bug reports"
		),
		["stepsToReproduce"]
	),
	v.forward(
		v.check((input) => input.type === "bug" || hasAlphanumeric(input.description), "Please provide a description"),
		["description"]
	)
);

export type IssueReportFormInput = v.InferInput<typeof issueReportFormSchema>;
export type IssueReportFormOutput = v.InferOutput<typeof issueReportFormSchema>;

export interface SubmittedIssueResult {
	number: number;
	title: string;
	url: string;
	type: IssueReportType;
	label: string;
}

/**
 * Removes control characters and newlines so untrusted context values cannot break
 * markdown list structure or inject additional lines.
 */
export function sanitizeContextValue(value: string | null | undefined, maxLength: number): string {
	if (!value) return "";
	return value
		.replace(/[\r\n\t]+/g, " ")
		.replace(/\p{Cc}/gu, "")
		.replace(/`/g, "'")
		.trim()
		.slice(0, maxLength);
}

/**
 * Validates and sanitizes the reported page URL. Accepts http(s) URLs or root-relative paths.
 */
export function sanitizePageUrl(value: string | null | undefined): string {
	const cleaned = sanitizeContextValue(value, 2048);
	if (!cleaned) return "(unknown)";
	if (cleaned.startsWith("/")) return cleaned;
	try {
		const parsed = new URL(cleaned);
		if (parsed.protocol === "http:" || parsed.protocol === "https:") {
			return parsed.href;
		}
	} catch {
		// Fall through to unknown
	}
	return "(unknown)";
}

export interface IssueBodyContext {
	pageUrl: string;
	userAgent: string;
	reporterUserId: UserId;
	submittedAt: Date;
}

export function buildIssueBody(input: IssueReportFormOutput, context: IssueBodyContext): string {
	const safeUrl = sanitizePageUrl(context.pageUrl);
	const safeUserAgent = sanitizeContextValue(context.userAgent, 512) || "(unknown)";

	const contextLines = [
		`- **Page URL:** ${safeUrl}`,
		`- **Browser:** ${safeUserAgent}`,
		`- **Reporter ID:** \`${context.reporterUserId}\``
	];

	if (input.type === "bug") {
		contextLines.push(`- **Submitted (UTC):** \`${context.submittedAt.toISOString()}\``);
		return [
			"## What happened",
			"",
			input.whatHappened.trim(),
			"",
			"## Expected",
			"",
			input.expected.trim(),
			"",
			"## Steps to reproduce",
			"",
			input.stepsToReproduce.trim(),
			"",
			"## Context",
			"",
			...contextLines
		].join("\n");
	}

	return ["## Description", "", input.description.trim(), "", "## Context", "", ...contextLines].join("\n");
}
