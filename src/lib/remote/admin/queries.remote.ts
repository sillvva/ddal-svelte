import { highlighterConfig, highlighterThemeDark, highlighterThemeLight } from "#lib/constants.js";
import { APP_LOGS_PAGE_SIZE } from "#lib/pagination.js";
import { userIdSchema } from "#lib/schemas.js";
import { guardedQuery } from "#lib/server/effect/guarded.js";
import { run } from "#lib/server/effect/runtime.js";
import { AdminService, validKeys } from "#lib/server/effect/services/admin.js";
import { StorageService } from "#lib/server/effect/services/storage.js";
import { getTrace } from "#lib/util.js";
import { query } from "$app/server";
import { DateTime, Effect } from "effect";
import { getSingletonHighlighter } from "shiki";
import * as v from "valibot";

// eslint-disable-next-line custom/enforce-guarded-functions
export const getBaseSearch = query(() =>
	run(function* () {
		const today = yield* DateTime.now;
		const weekAgo = today.pipe(DateTime.subtract({ days: 7 }));
		const range = `${DateTime.formatIsoDateUtc(weekAgo)}..${DateTime.formatIsoDateUtc(today)}`;
		return { query: `(level:warn OR level:error) date:${range}`, validKeys };
	})
);

export const getAppLogs = guardedQuery(
	v.object({
		search: v.optional(v.string(), ""),
		page: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1)), 1)
	}),
	function* ({ search, page }, { event }) {
		const Admin = yield* AdminService;

		const mode = event.locals.app.settings.mode;
		const highlighter = yield* Effect.tryPromise(() => getSingletonHighlighter(highlighterConfig));

		const { logs, metadata, pagination } = yield* Admin.get.logs(search, { page, pageSize: APP_LOGS_PAGE_SIZE }).pipe(
			Effect.map(({ logs, metadata, pagination }) => ({
				logs: logs.map((log) => {
					const context = log.annotations.context ?? (log.annotations as { extra?: Record<string, unknown> }).extra ?? {};
					const err = context.error as { stack?: string } | undefined;
					const annStack = context.stack as string | undefined;
					delete context.stack;
					const trace = getTrace(err?.stack ?? annStack ?? log.label);
					if (err?.stack || annStack) context.error = "See stack for more details";
					return {
						...log,
						...trace,
						highlighted: highlighter.codeToHtml(JSON.stringify(log.annotations, null, 2), {
							lang: "json",
							theme: mode === "dark" ? highlighterThemeDark : highlighterThemeLight
						})
					};
				}),
				metadata,
				pagination
			}))
		);

		return { logs, metadata, pagination };
	},
	"admin"
);

export const getUsers = guardedQuery(function* () {
	const Admin = yield* AdminService;

	return yield* Admin.get.users().pipe(
		Effect.map((users) =>
			users.map(({ sessions, ...user }) => ({
				...user,
				characters: user.characters.length,
				lastSessionAt: sessions[0]?.createdAt ?? null
			}))
		)
	);
}, "admin");

export const getUserDetail = guardedQuery(
	userIdSchema,
	function* (userId) {
		const Admin = yield* AdminService;
		const Storage = yield* StorageService;

		const user = yield* Admin.get.userDetail(userId);
		const storage = yield* Storage.imageUsage(userId);

		return { ...user, storage };
	},
	"admin"
);

export const getPendingDeletions = guardedQuery(function* () {
	const Storage = yield* StorageService;
	return yield* Storage.getPendingDeletionQueue();
}, "admin");
