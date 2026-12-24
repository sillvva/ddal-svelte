import type { DungeonMasterFormSchema, DungeonMasterId, LocalsUser, UserId } from "#lib/schemas.js";
import { userDMLogIncludes } from "#lib/server/db/includes.js";
import { DBService, runQuery, type InferQueryResult, type Transaction } from "#lib/server/db/index.js";
import { dungeonMasters, type DungeonMaster } from "#lib/server/db/schema.js";
import { withErrorContext, logResults, type ErrorOptions, type ErrorParams } from "#lib/server/effect/errors.js";
import { isTupleOf, sorter } from "@sillvva/utils";
import { and, EmptyFilter, eq } from "drizzle-orm";
import { Context, Data, Effect, Layer } from "effect";

export class DMNotFoundError extends Data.TaggedError("DMNotFoundError")<ErrorParams> {
	constructor(err?: unknown) {
		super({ message: "DM not found", status: 404, cause: err });
	}
}

export class SaveDMError extends Data.TaggedError("SaveDMError")<ErrorParams> {
	constructor(message: string, { status = 500, ...rest }: ErrorOptions = {}) {
		super({ message, status, ...rest });
	}
}

export class DeleteDMError extends Data.TaggedError("DeleteDMError")<ErrorParams> {
	constructor(message: string, { status = 500, ...rest }: ErrorOptions = {}) {
		super({ message, status, ...rest });
	}
}

export type UserDM = InferQueryResult<"dungeonMasters", { with: { logs: typeof userDMLogIncludes } }>;

export class DMService extends Context.Service<DMService>()("DMService", {
	make: Effect.fn("DMService")(function* () {
		const { db } = yield* DBService;

		const getOne = Effect.fn("DMService.get.one")(
			function* (dmId: DungeonMasterId, userId: UserId, includeLogs: boolean = true) {
				return yield* runQuery(
					db.query.dungeonMasters.findFirst({
						with: {
							logs: {
								...userDMLogIncludes,
								limit: includeLogs ? undefined : 0,
								orderBy: { date: "desc" }
							}
						},
						where: {
							id: { eq: dmId },
							userId: { eq: userId }
						}
					})
				).pipe(Effect.flatMap((dm) => (dm ? Effect.succeed(dm) : Effect.fail(new DMNotFoundError()))));
			},
			(effect, dmId, userId, includeLogs?) => withErrorContext(effect, "DMService.get.one", { dmId, userId, includeLogs })
		);

		const getAll = Effect.fn("DMService.get.all")(
			function* (user: LocalsUser, includeLogs: boolean = true) {
				return yield* runQuery(
					db.query.dungeonMasters.findMany({
						with: {
							logs: {
								...userDMLogIncludes,
								limit: includeLogs ? undefined : 0
							}
						},
						where: {
							userId: { eq: user.id }
						}
					})
				).pipe(
					// Sort the DMs by isUser and name
					Effect.map((dms) => dms.toSorted((a, b) => sorter(a.isUser, b.isUser) || sorter(a.name, b.name))),
					// Add the user DM if there isn't one already
					Effect.flatMap((dms) => (!dms[0]?.isUser ? addUserDM(user, dms) : Effect.succeed(dms)))
				);
			},
			(effect, user, includeLogs?) => withErrorContext(effect, "DMService.get.all", { user, includeLogs })
		);

		const fuzzySearch = Effect.fn("DMService.get.fuzzySearch")(
			function* (userId: UserId, isUser: boolean, dm: Pick<DungeonMaster, "name" | "DCI">) {
				return yield* runQuery(
					db.query.dungeonMasters.findFirst({
						where: {
							userId: { eq: userId },
							...(isUser
								? { isUser }
								: {
										name: dm.name.trim() || EmptyFilter,
										DCI: dm.DCI || EmptyFilter
									})
						}
					})
				);
			},
			(effect, userId, isUser, dm) =>
				withErrorContext(effect, "DMService.get.fuzzySearch", {
					userId,
					...(isUser ? { isUser } : { name: dm.name.trim() || undefined, DCI: dm.DCI || undefined })
				})
		);

		const save = Effect.fn("DMService.save")(
			function* (user: LocalsUser, data: DungeonMasterFormSchema) {
				const dm = yield* getOne(data.id, user.id).pipe(
					Effect.catch((err) => Effect.fail(new SaveDMError(err.message, { status: err.status, cause: err })))
				);

				if (!data.name.trim()) {
					if (dm.isUser) data.name = user.name;
					else return yield* new SaveDMError("Name is required", { status: 400, field: "name" });
				}

				return yield* runQuery(
					db
						.update(dungeonMasters)
						.set({
							name: data.name,
							DCI: data.DCI
						})
						.where(and(eq(dungeonMasters.id, data.id), eq(dungeonMasters.userId, user.id)))
						.returning()
				).pipe(
					Effect.flatMap((dms) =>
						isTupleOf(dms, 1) ? Effect.succeed(dms[0]) : Effect.fail(new SaveDMError("Failed to save DM"))
					)
				);
			},
			(effect, user, data) => logResults(effect, "DMService.save", { userId: user.id, data })
		);

		const addUserDM = Effect.fn("DMService.addUserDM")(
			function* (user: LocalsUser, dms: UserDM[]) {
				const result = yield* runQuery(
					db
						.insert(dungeonMasters)
						.values({ name: user.name, DCI: "", userId: user.id, isUser: true })
						.onConflictDoUpdate({
							target: dungeonMasters.userId,
							targetWhere: eq(dungeonMasters.isUser, true),
							set: { name: user.name }
						})
						.returning()
				).pipe(
					Effect.flatMap((dms) =>
						isTupleOf(dms, 1)
							? Effect.succeed({ ...dms[0], logs: [] as UserDM["logs"] })
							: Effect.fail(new SaveDMError("Failed to create DM"))
					)
				);

				return dms.toSpliced(0, 0, result);
			},
			(effect, user, dms) => logResults(effect, "DMService.addUserDM", { user, dms })
		);

		const deleteDM = Effect.fn("DMService.delete")(
			function* (dm: Pick<DungeonMaster, "id">, userId: UserId) {
				const dmLogs = yield* runQuery(
					db.query.logs.findFirst({
						columns: {
							id: true
						},
						where: {
							dungeonMasterId: { eq: dm.id }
						}
					})
				);
				if (dmLogs) return yield* new DeleteDMError("You cannot delete a DM that has logs", { status: 400 });

				return yield* runQuery(
					db
						.delete(dungeonMasters)
						.where(and(eq(dungeonMasters.id, dm.id), eq(dungeonMasters.userId, userId)))
						.returning({ id: dungeonMasters.id })
				).pipe(
					Effect.flatMap((result) =>
						isTupleOf(result, 1) ? Effect.succeed(result[0]) : Effect.fail(new DeleteDMError("Unable to delete DM"))
					)
				);
			},
			(effect, dm, userId) => logResults(effect, "DMService.delete", { dmId: dm.id, userId })
		);

		return {
			/**
			 * Queries
			 */

			get: {
				one: getOne,
				all: getAll,
				fuzzySearch
			},

			/**
			 * Mutations
			 */

			save,
			addUserDM,
			delete: deleteDM
		};
	})()
}) {
	static readonly layer = Layer.effect(this, this.make);
}

// The runtime's memoized DMService closes over the pool, not this transaction.
export const DMTx = (tx: Transaction) => DMService.layer.pipe(Layer.fresh, Layer.provide(DBService.layer(tx)));
