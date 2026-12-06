import { summarizeSessions } from "#lib/admin-user.js";
import { PlaceholderName } from "#lib/constants.js";
import { parseCharacter } from "#lib/entities.js";
import { APP_LOGS_PAGE_SIZE } from "#lib/pagination.js";
import type { AppLogId, UserId } from "#lib/schemas.js";
import { characterIncludes } from "#lib/server/db/includes.js";
import { DBService, runQuery, type Filter, type Transaction, type TRSchema } from "#lib/server/db/index.js";
import type { relations } from "#lib/server/db/relations.js";
import { appLogs, type InsertAppLog } from "#lib/server/db/schema.js";
import { withErrorContext, type ErrorParams } from "#lib/server/effect/errors.js";
import { DrizzleSearchParser } from "@sillvva/search/drizzle";
import { isDefined, isTupleOf, sorter } from "@sillvva/utils";
import { count, EmptyFilter, eq, relationsFilterToSQL, SQL, sql, type AnyTableFilter } from "drizzle-orm";
import { Context, Data, DateTime, Effect, Layer } from "effect";

export class UserNotFoundError extends Data.TaggedError("UserNotFoundError")<ErrorParams> {
	constructor(err?: unknown) {
		super({ message: "User not found", status: 404, cause: err });
	}
}

export class SessionNotFoundError extends Data.TaggedError("SessionNotFoundError")<ErrorParams> {
	constructor(err?: unknown) {
		super({ message: "Session not found", status: 404, cause: err });
	}
}

export class ProtectedUserError extends Data.TaggedError("ProtectedUserError")<ErrorParams> {
	constructor(message: string) {
		super({ message, status: 403 });
	}
}

export class SaveAppLogError extends Data.TaggedError("SaveAppLogError")<ErrorParams> {
	constructor(err?: unknown) {
		super({ message: "Unable to save app log", status: 500, cause: err });
	}
}

export class DeleteLogError extends Data.TaggedError("DeleteLogError")<ErrorParams> {
	constructor(err?: unknown) {
		super({ message: "Unable to delete log", status: 500, cause: err });
	}
}

export class AdminService extends Context.Service<AdminService>()("AdminService", {
	make: Effect.fn("AdminService")(function* () {
		const { db } = yield* DBService;

		return {
			/**
			 * Queries
			 */

			get: {
				user: Effect.fn("AdminService.get.user")(
					function* (userId: UserId) {
						return yield* runQuery(
							db.query.user.findFirst({
								where: {
									id: {
										eq: userId
									}
								}
							})
						).pipe(Effect.flatMap((user) => (user ? Effect.succeed(user) : Effect.fail(new UserNotFoundError()))));
					},
					(effect, userId) => withErrorContext(effect, "AdminService.get.user", { userId })
				),
				users: Effect.fn("AdminService.get.users")(
					function* () {
						return yield* runQuery(
							db.query.user.findMany({
								with: {
									accounts: {
										columns: {
											providerId: true
										}
									},
									characters: {
										columns: {
											id: true
										}
									},
									sessions: {
										columns: {
											createdAt: true
										},
										orderBy: {
											createdAt: "desc"
										},
										limit: 1
									}
								},
								where: {
									role: {
										ne: "admin"
									}
								}
							})
						).pipe(Effect.map((users) => users.sort((a, b) => sorter(a.name.toLowerCase(), b.name.toLowerCase()))));
					},
					(effect) => withErrorContext(effect, "AdminService.get.users", {})
				),
				/**
				 * Profile, linked providers, passkeys, characters and sessions for the admin user page.
				 * Credentials, tokens and session tokens are never selected.
				 */
				userDetail: Effect.fn("AdminService.get.userDetail")(
					function* (userId: UserId) {
						const now = DateTime.toDate(yield* DateTime.now);

						const found = yield* runQuery(
							db.query.user.findFirst({
								columns: {
									id: true,
									name: true,
									email: true,
									emailVerified: true,
									image: true,
									role: true,
									onboarded: true,
									banned: true,
									banReason: true,
									banExpires: true,
									createdAt: true
								},
								with: {
									accounts: {
										columns: { id: true, providerId: true, createdAt: true },
										orderBy: { createdAt: "asc" }
									},
									passkeys: {
										columns: { id: true, name: true, deviceType: true, backedUp: true, createdAt: true },
										orderBy: { createdAt: "asc" }
									},
									characters: {
										with: characterIncludes(true),
										orderBy: { createdAt: "desc" }
									},
									sessions: {
										columns: {
											id: true,
											ipAddress: true,
											userAgent: true,
											expiresAt: true,
											createdAt: true,
											impersonatedBy: true
										}
									}
								},
								where: {
									id: {
										eq: userId
									}
								}
							})
						);
						if (!found) return yield* new UserNotFoundError();

						const { sessions, characters, ...user } = found;
						const summary = summarizeSessions(sessions, now);

						// `session.impersonated_by` is an untyped uuid column that references `user.id`.
						const impersonatorIds = [...new Set(summary.active.map((s) => s.impersonatedBy).filter(isDefined))] as UserId[];
						const impersonators = impersonatorIds.length
							? yield* runQuery(
									db.query.user.findMany({
										columns: { id: true, name: true },
										where: { id: { in: impersonatorIds } }
									})
								)
							: [];
						const impersonatorNames = new Map<string, string>(impersonators.map((u) => [u.id, u.name]));

						// Level is derived from the logs, like on the characters page. Draft placeholders are not real characters.
						const characterCards = characters
							.filter((character) => character.name !== PlaceholderName)
							.map(parseCharacter)
							.map((character) => ({
								id: character.id,
								name: character.name,
								race: character.race,
								class: character.class,
								imageUrl: character.imageUrl,
								totalLevel: character.totalLevel
							}));

						return {
							...user,
							characters: characterCards,
							lastSessionAt: summary.lastSessionAt,
							sessions: summary.active.map((session) => ({
								...session,
								impersonatedByName: session.impersonatedBy ? (impersonatorNames.get(session.impersonatedBy) ?? null) : null
							}))
						};
					},
					(effect, userId) => withErrorContext(effect, "AdminService.get.userDetail", { userId })
				),
				/** The stored token is needed to call better-auth's revoke API, so it stays on the server. Scoped to the user so an id cannot reach another account's session. */
				userSession: Effect.fn("AdminService.get.userSession")(
					function* (userId: UserId, sessionId: string) {
						const found = yield* runQuery(
							db.query.session.findFirst({
								columns: { id: true, token: true },
								where: {
									id: { eq: sessionId },
									userId: { eq: userId }
								}
							})
						);
						return found ?? (yield* new SessionNotFoundError());
					},
					(effect, userId, sessionId) => withErrorContext(effect, "AdminService.get.userSession", { userId, sessionId })
				),
				logs: Effect.fn("AdminService.get.logs")(
					function* (search: string = "", options: { page?: number; pageSize?: number } = {}) {
						const pageSize = Math.max(1, Math.min(100, Math.floor(options.pageSize ?? APP_LOGS_PAGE_SIZE)));
						const requestedPage = Math.max(1, Math.floor(options.page ?? 1));
						const { where, orderBy, metadata } = search.trim() ? logSearch.parse(search.trim()) : {};
						const whereFilter = where ?? EmptyFilter;
						const builtWhere = relationsFilterToSQL(
							appLogs,
							whereFilter === EmptyFilter ? EmptyFilter : (whereFilter as AnyTableFilter)
						);
						const whereSql = builtWhere.sql ? new SQL(builtWhere.sql) : undefined;

						const countRows = yield* runQuery(db.select({ total: count() }).from(appLogs).where(whereSql));
						const total = countRows[0]?.total ?? 0;
						const totalPages = Math.max(1, Math.ceil(total / pageSize));
						const page = Math.min(requestedPage, totalPages);

						if (total === 0) {
							return {
								logs: [],
								metadata,
								pagination: { page, pageSize, total, totalPages }
							};
						}

						const logs = yield* runQuery(
							db.query.appLogs.findMany({
								where: whereFilter,
								orderBy: {
									...orderBy,
									timestamp: "desc",
									id: "desc"
								},
								limit: pageSize,
								offset: (page - 1) * pageSize
							})
						);

						return {
							logs,
							metadata,
							pagination: { page, pageSize, total, totalPages }
						};
					},
					(effect, search, options) => withErrorContext(effect, "AdminService.get.logs", { search, ...options })
				)
			},

			/**
			 * Mutations
			 */

			saveLog: Effect.fn("AdminService.saveLog")(function* (values: InsertAppLog) {
				if (values.label.startsWith("RedirectError")) return values;

				// Check if there's an existing record with the same label, routeId, and username in the last 5 seconds
				const today = yield* DateTime.now;
				const thirtySecondsAgo = today.pipe(DateTime.subtract({ seconds: 5 }));
				const routeId = values.annotations.routeId;
				const username = values.annotations.username;

				if (!username) return values;

				const whereConditions: Filter<"appLogs"> = {
					label: { eq: values.label },
					timestamp: { gte: DateTime.toDate(thirtySecondsAgo) },
					RAW: (table, { and: andOp }) => {
						const conditions: ReturnType<typeof sql>[] = [];

						if (routeId !== null) {
							conditions.push(sql`${table.annotations}->>'routeId' = ${routeId}`);
						} else {
							conditions.push(sql`${table.annotations}->>'routeId' IS NULL`);
						}

						if (username !== undefined) {
							conditions.push(sql`${table.annotations}->>'username' = ${username}`);
						} else {
							conditions.push(sql`${table.annotations}->>'username' IS NULL`);
						}

						const result = andOp(...conditions);
						return result ?? sql`1=1`;
					}
				};

				const existingLog = yield* runQuery(
					db.query.appLogs.findFirst({
						where: whereConditions
					})
				);

				// If a matching record exists, return it instead of inserting
				if (existingLog) return existingLog;

				return yield* runQuery(db.insert(appLogs).values([values]).returning()).pipe(
					Effect.flatMap((logs) => (isTupleOf(logs, 1) ? Effect.succeed(logs[0]) : Effect.fail(new SaveAppLogError())))
				);
			}),
			deleteLog: Effect.fn("AdminService.deleteLog")(
				function* (logId: AppLogId) {
					return yield* runQuery(db.delete(appLogs).where(eq(appLogs.id, logId)).returning({ id: appLogs.id })).pipe(
						Effect.flatMap((logs) => (isTupleOf(logs, 1) ? Effect.succeed(logs[0]) : Effect.fail(new DeleteLogError())))
					);
				},
				(effect, logId) => withErrorContext(effect, "AdminService.deleteLog", { logId })
			)
		};
	})()
}) {
	static readonly layer = Layer.effect(this, this.make);
}

export const AdminTx = (tx: Transaction) => AdminService.layer.pipe(Layer.provide(DBService.layer(tx)));

// -------------------------------------------------------------------------------------------------
// Search
// -------------------------------------------------------------------------------------------------

type Table = "appLogs";
type TableConfig = TRSchema[Table]["table"]["_"];
type Column = keyof TableConfig["columns"];
type Key = Column | (string & {});
type ValidKey = (typeof validKeys)[number] | (string & {});

export const validKeys = ["id", "date", "label", "level", "username", "userId", "routeId"] as const satisfies Key[];
const defaultKey = "label" as const satisfies Column;

const logSearch = new DrizzleSearchParser<typeof relations, Table>({
	validKeys,
	defaultKey,
	filterFn: (ast) => {
		const key = (ast.key || defaultKey) as ValidKey;

		if (key === "username" || key === "userId" || key === "routeId") {
			if (ast.isRegex) return { RAW: (table) => sql`${table.annotations}->>${key}::text ~* ${ast.value}` };
			return { RAW: (table) => sql`${table.annotations}->>${key}::text ilike ${`%${ast.value}%`}` };
		}

		const keyColumns = new Map<typeof key, { col: Column; regex?: true; numeric?: true; date?: true }>([
			["id", { col: "id" }],
			["label", { col: "label", regex: true }],
			["level", { col: "level", regex: true }],
			["date", { col: "timestamp", date: true }]
		]);

		if (key === "level" && String(ast.value).toUpperCase() === "ALL") ast.value = "";

		const column = keyColumns.get(key);
		if (!column) return;

		const filter: Filter<Table> = {};
		if (column.date) {
			const op = logSearch.parseDate(ast);
			if (op && ast.isDate) filter[column.col] = op;
			else return;
		} else if (ast.isRegex) {
			filter.RAW = (table) => (column.regex ? sql`${table[column.col]}::text ~* ${ast.value}` : sql`1=0`);
		} else {
			filter.RAW = (table) => sql`${table[column.col]}::text ilike ${`%${ast.value}%`}`;
		}

		return filter;
	}
});
