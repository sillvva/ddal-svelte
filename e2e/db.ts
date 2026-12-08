import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { v7 } from "uuid";

const BLANK_CHARACTER = "/images/blank-character.jpg";

let sharedSql: postgres.Sql | null = null;
let sharedSqlUrl: string | null = null;

function getSql() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) throw new Error("DATABASE_URL is not set. REMOTE_DB_URL is never used.");
	if (!sharedSql || sharedSqlUrl !== databaseUrl) {
		sharedSql = postgres(databaseUrl, { prepare: false, max: 4, idle_timeout: 5, max_lifetime: 60 });
		sharedSqlUrl = databaseUrl;
	}
	return sharedSql;
}

export async function withSql<T>(fn: (sql: postgres.Sql) => Promise<T>) {
	return fn(getSql());
}

export interface SeededUser {
	id: string;
	sessionToken: string;
}

/** Creates an onboarded user and active 30-day session directly in Postgres. */
export async function createSeededUser(params: {
	handle: string;
	email: string;
	role: "user" | "admin";
}): Promise<SeededUser> {
	const id = v7();
	const sessionId = v7();
	const sessionToken = randomBytes(24).toString("base64url");
	await withSql(async (sql) => {
		await sql.begin(async (tx) => {
			await tx`
				insert into "user" (id, name, email, "emailVerified", image, onboarded, role)
				values (${id}, ${params.handle}, ${params.email}, false, ${BLANK_CHARACTER}, true, ${params.role})
			`;
			await tx`
				insert into session (id, "sessionToken", "userId", expires)
				values (${sessionId}, ${sessionToken}, ${id}, (now() at time zone 'utc') + interval '30 days')
			`;
		});
	});
	return { id, sessionToken };
}

export interface SeededReloadRecords {
	characterId: string;
	secondCharacterId: string;
	dmId: string;
	userDmId: string;
	gainLogId: string;
	purchaseLogId: string;
	dmLogId: string;
	secondDmLogId: string;
}

/** Seeds the characters, DMs, logs, and DM logs used by the reload spec without repeating UI forms. */
export async function seedReloadRecords(params: {
	userId: string;
	handle: string;
	characterName: string;
	secondCharacterName: string;
	dmName: string;
	dmLogTitle: string;
	secondDmLogTitle: string;
}): Promise<SeededReloadRecords> {
	const characterId = v7();
	const secondCharacterId = v7();
	const userDmId = v7();
	const dmId = v7();
	const gainLogId = v7();
	const purchaseLogId = v7();
	const dmLogId = v7();
	const secondDmLogId = v7();
	const itemId = v7();

	await withSql(async (sql) => {
		await sql.begin(async (tx) => {
			await tx`
				insert into character (id, name, race, class, campaign, image_url, character_sheet_url, "userId", created_at)
				values
					(${characterId}, ${params.characterName}, 'Elf', 'Fighter', 'E2E Campaign', '', '', ${params.userId}, now() at time zone 'utc'),
					(${secondCharacterId}, ${params.secondCharacterName}, 'Dwarf', 'Cleric', 'E2E Campaign', '', '', ${params.userId}, now() at time zone 'utc')
			`;
			await tx`
				insert into dungeonmaster (id, name, "DCI", user_id, is_user)
				values
					(${userDmId}, ${params.handle}, '', ${params.userId}, true),
					(${dmId}, ${params.dmName}, '', ${params.userId}, false)
			`;
			await tx`
				insert into log (id, date, name, description, type, "dungeonMasterId", is_dm_log, experience, acp, tcp, level, gold, dtd, "characterId", created_at)
				values
					(${gainLogId}, now() at time zone 'utc', ${`E2E Item Gain ${params.handle}`}, '', 'game', ${dmId}, false, 0, 0, 0, 0, 0, 0, ${characterId}, now() at time zone 'utc'),
					(${purchaseLogId}, now() at time zone 'utc', ${`E2E Purchase ${params.handle}`}, '', 'nongame', ${userDmId}, false, 0, 0, 0, 0, 25, 0, ${characterId}, now() at time zone 'utc'),
					(${dmLogId}, now() at time zone 'utc', ${params.dmLogTitle}, '', 'game', ${userDmId}, true, 0, 0, 0, 1, 0, 0, ${characterId}, now() at time zone 'utc'),
					(${secondDmLogId}, now() at time zone 'utc', ${params.secondDmLogTitle}, '', 'game', ${userDmId}, true, 0, 0, 0, 0, 0, 0, null, now() at time zone 'utc')
			`;
			await tx`
				insert into magicitem (id, name, description, "logGainedId")
				values (${itemId}, ${`Cloak ${params.handle}`}, '', ${gainLogId})
			`;
		});
	});

	return {
		characterId,
		secondCharacterId,
		dmId,
		userDmId,
		gainLogId,
		purchaseLogId,
		dmLogId,
		secondDmLogId
	};
}

export interface CharacterRow {
	id: string;
	name: string;
	userId: string;
}

export interface LogRow {
	id: string;
	name: string;
	characterId: string | null;
	dungeonMasterId: string;
	isDmLog: boolean;
	level: number;
	date: Date;
}

export interface DmRow {
	id: string;
	name: string;
	DCI: string;
	userId: string;
	isUser: boolean;
}

export interface ItemRow {
	id: string;
	name: string;
	logGainedId: string;
	logLostId: string | null;
}

export async function characterRow(id: string) {
	const rows = await withSql((sql) => sql<CharacterRow[]>`select id, name, "userId" from character where id = ${id}`);
	return rows[0] ?? null;
}

export async function logRow(id: string) {
	const rows = await withSql(
		(sql) => sql<LogRow[]>`
			select id, name, "characterId", "dungeonMasterId", is_dm_log as "isDmLog", level, date
			from log
			where id = ${id}
		`
	);
	return rows[0] ?? null;
}

export async function logIdsForCharacter(characterId: string) {
	const rows = await withSql((sql) => sql<{ id: string }[]>`select id from log where "characterId" = ${characterId} order by id`);
	return rows.map((row) => row.id);
}

export async function dmRow(id: string) {
	const rows = await withSql(
		(sql) => sql<DmRow[]>`
			select id, name, "DCI", user_id as "userId", is_user as "isUser"
			from dungeonmaster
			where id = ${id}
		`
	);
	return rows[0] ?? null;
}

export async function magicItemsGainedIn(logId: string) {
	return withSql(
		(sql) => sql<ItemRow[]>`
			select id, name, "logGainedId", "logLostId"
			from magicitem
			where "logGainedId" = ${logId}
			order by name
		`
	);
}

export async function magicItemRow(id: string) {
	const rows = await withSql(
		(sql) => sql<ItemRow[]>`select id, name, "logGainedId", "logLostId" from magicitem where id = ${id}`
	);
	return rows[0] ?? null;
}

export async function userDmId(userId: string) {
	const rows = await withSql(
		(sql) => sql<{ id: string }[]>`select id from dungeonmaster where user_id = ${userId} and is_user = true`
	);
	const id = rows[0]?.id;
	if (!id) throw new Error(`User ${userId} has no user DM`);
	return id;
}

export async function logDescription(id: string) {
	const rows = await withSql((sql) => sql<{ description: string }[]>`select description from log where id = ${id}`);
	return rows[0]?.description ?? null;
}

/** Object keys of the note images `log_image` records for a log. */
export async function logImageKeys(logId: string) {
	const rows = await withSql(
		(sql) => sql<{ objectKey: string }[]>`
			select upload.object_key as "objectKey"
			from log_image
			join image_upload upload on upload.id = log_image.upload_id
			where log_image.log_id = ${logId}
			order by upload.object_key
		`
	);
	return rows.map((row) => row.objectKey);
}

export async function uploadRowForKey(objectKey: string) {
	const rows = await withSql(
		(sql) => sql<{ id: string; userId: string; purpose: string; bytes: number }[]>`
			select id, user_id as "userId", purpose, bytes from image_upload where object_key = ${objectKey}
		`
	);
	return rows[0] ?? null;
}

export async function pendingDeletion(objectKey: string) {
	const rows = await withSql(
		(sql) => sql<{ id: string }[]>`select id from pending_object_deletion where object_key = ${objectKey}`
	);
	return rows.length > 0;
}

/** Stands in for saved portraits without uploading megabytes of images. */
export async function setCharacterImageBytes(characterId: string, bytes: number) {
	await withSql((sql) => sql`update character set image_bytes = ${bytes} where id = ${characterId}`);
}

export interface LogDraftRow {
	id: string;
	userId: string;
	data: {
		/** Missing on drafts saved before DM and character drafts were told apart. */
		kind?: "character" | "dm";
		name: string;
		/** Epoch milliseconds. Only drafts started with New Player Draft have one. */
		date?: number;
		description: string;
		/** Character drafts only. */
		dm?: { name: string; DCI: string };
		magicItemsGained: { id: string; name: string }[];
	};
}

export async function logDraftRow(id: string) {
	const rows = await withSql((sql) => sql<LogDraftRow[]>`select id, user_id as "userId", data from log_draft where id = ${id}`);
	return rows[0] ?? null;
}

/** Runs what the daily `delete-expired-log-drafts` pg_cron job runs. Returns the number deleted. */
export async function deleteExpiredLogDrafts() {
	const rows = await withSql((sql) => sql<{ deleted: number }[]>`select public.delete_expired_log_drafts() as deleted`);
	return rows[0]?.deleted ?? 0;
}

export interface CronJobRow {
	schedule: string;
	command: string;
	active: boolean;
}

export async function cronJob(name: string) {
	return withSql((sql) => sql<CronJobRow[]>`select schedule, command, active from cron.job where jobname = ${name}`);
}

/** Adds app log rows dated `ageMs` before now, in UTC like the app writes them. Returns their ids. */
export async function insertAppLogs(label: string, ages: readonly number[]) {
	const ids = ages.map(() => v7());
	await withSql(async (sql) => {
		for (const [index, ageMs] of ages.entries()) {
			await sql`
				insert into applog (id, label, level, annotations, "timestamp")
				values (
					${ids[index] ?? ""},
					${label},
					'INFO',
					'{"routeId": null, "context": {}}'::jsonb,
					(now() at time zone 'utc') - ${`${ageMs} milliseconds`}::interval
				)
			`;
		}
	});
	return ids;
}

export async function appLogIds(label: string) {
	const rows = await withSql((sql) => sql<{ id: string }[]>`select id from applog where label = ${label} order by id`);
	return rows.map((row) => row.id);
}

export async function deleteAppLogs(label: string) {
	await withSql((sql) => sql`delete from applog where label = ${label}`);
}

/** Runs what the daily `delete-expired-applogs` pg_cron job runs. Returns the number deleted. */
export async function deleteExpiredAppLogs() {
	const rows = await withSql((sql) => sql<{ deleted: number }[]>`select public.delete_expired_applogs() as deleted`);
	return rows[0]?.deleted ?? 0;
}

/** A bare user row for database-only tests. The `e2e-` name lets the run cleanup remove it. */
export async function insertBareUser(handle: string) {
	const id = v7();
	await withSql((sql) => sql`insert into "user" (id, name, email) values (${id}, ${handle}, ${`${handle}@example.com`})`);
	return id;
}

export async function deleteUser(id: string) {
	await withSql((sql) => sql`delete from "user" where id = ${id}`);
}

/**
 * Adds sessions whose `expires` is `offsetMs` from now, in UTC like the app writes it.
 * A negative offset is a session that already expired. Returns their ids.
 */
export async function insertSessions(userId: string, offsets: readonly number[]) {
	const ids = offsets.map(() => v7());
	await withSql(async (sql) => {
		for (const [index, offsetMs] of offsets.entries()) {
			const id = ids[index] ?? "";
			await sql`
				insert into session (id, "sessionToken", "userId", expires)
				values (${id}, ${`e2e-${id}`}, ${userId}, (now() at time zone 'utc') + ${`${offsetMs} milliseconds`}::interval)
			`;
		}
	});
	return ids;
}

export async function sessionIds(userId: string) {
	const rows = await withSql((sql) => sql<{ id: string }[]>`select id from session where "userId" = ${userId} order by id`);
	return rows.map((row) => row.id);
}

/** Runs what the daily `delete-expired-sessions` pg_cron job runs. Returns the number deleted. */
export async function deleteExpiredSessions() {
	const rows = await withSql((sql) => sql<{ deleted: number }[]>`select public.delete_expired_sessions() as deleted`);
	return rows[0]?.deleted ?? 0;
}

/** Ages a draft past its 14-day lifetime without waiting for the daily cleanup job. */
export async function expireLogDraft(id: string) {
	await withSql((sql) => sql`update log_draft set updated_at = now() - interval '15 days' where id = ${id}`);
}

export async function dmsForUser(userId: string) {
	return withSql(
		(sql) => sql<DmRow[]>`
			select id, name, "DCI", user_id as "userId", is_user as "isUser"
			from dungeonmaster
			where user_id = ${userId}
			order by name
		`
	);
}

/** App ids are UUIDv7, and the log form rejects any other DM id. */
export async function insertDm(userId: string, name: string, DCI: string) {
	const id = v7();
	await withSql(
		(sql) => sql`
			insert into dungeonmaster (id, name, "DCI", user_id, is_user)
			values (${id}, ${name}, ${DCI}, ${userId}, false)
		`
	);
	return id;
}

export async function setBanned(userId: string, banned: boolean) {
	await withSql((sql) => sql`update "user" set banned = ${banned} where id = ${userId}`);
}

export async function setUserRole(userId: string, role: "user" | "admin") {
	await withSql((sql) => sql`update "user" set role = ${role} where id = ${userId}`);
}

export interface UserStatusRow {
	id: string;
	role: "user" | "admin";
	banned: boolean;
	banReason: string | null;
}

export async function userStatus(userId: string) {
	const rows = await withSql(
		(sql) => sql<UserStatusRow[]>`select id, role, banned, ban_reason as "banReason" from "user" where id = ${userId}`
	);
	return rows[0] ?? null;
}
