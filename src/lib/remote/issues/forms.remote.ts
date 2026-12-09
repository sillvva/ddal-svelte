import { issueReportFormSchema } from "#lib/issue-report.js";
import { guardedForm } from "#lib/server/effect/guarded.js";
import { IssueService } from "#lib/server/effect/services/issues.js";

export const submit = guardedForm(issueReportFormSchema, function* (input, { user, event }) {
	const Issues = yield* IssueService;
	return yield* Issues.submit(user, input, event);
});
