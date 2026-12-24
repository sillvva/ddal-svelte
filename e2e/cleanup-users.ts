import { sql } from "drizzle-orm";
import { createTestDb } from "./db.ts";
import { assertLocalE2E, loadLocalEnv } from "./env.ts";
import { readState, resetState } from "./state.ts";
import { deleteObjects, isAppImageKey, keyFromPublicUrl, listUserObjects } from "./storage.ts";

const R2_LIST_CONCURRENCY = 16;

export interface CleanupResult {
	users: number;
	objects: number;
}

async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index]!);
		}
	});
	await Promise.all(workers);
	return results;
}

export async function cleanupLeftoverE2EUsers(): Promise<CleanupResult> {
	const db = createTestDb();
	try {
		const extraIds = readState().userIds;
		const users = await db.execute<{ id: string }>(
			sql`
				select id
				from "user"
				where name like 'e2e-%'
					or email like 'e2e-%@%'
					or id = any(${sql.param(extraIds)}::uuid[])
			`,
			"objects"
		);
		const targets = [...new Set<string>([...users.map((user) => user.id), ...extraIds])];
		if (!targets.length) return { users: 0, objects: 0 };

		const keys = new Set<string>(await knownKeysForUsers(db, targets));
		const listed = await mapConcurrent(targets, R2_LIST_CONCURRENCY, async (userId) => {
			try {
				return await listUserObjects(userId);
			} catch (cause) {
				const message = cause instanceof Error ? cause.message : "Could not list stored images";
				console.warn(`Could not list images for ${userId}: ${message}`);
				return [];
			}
		});
		for (const userKeys of listed) {
			for (const key of userKeys) keys.add(key);
		}

		const appKeys = [...keys].filter(isAppImageKey);
		let objects = await deleteObjects(appKeys);

		const userPrefixes = targets.map((id) => `users/${id}/%`);
		const tempPrefixes = targets.map((id) => `tmp/users/${id}/%`);
		await db.transaction(async (tx) => {
			await tx.execute(sql`
				delete from log
				where "dungeonMasterId" in (select id from dungeonmaster where user_id in ${targets})
					or "characterId" in (select id from character where "userId" in ${targets})
			`);
			await tx.execute(sql`
				delete from pending_object_deletion
				where object_key like any(${sql.param(userPrefixes)}::text[])
					or object_key like any(${sql.param(tempPrefixes)}::text[])
			`);
			await tx.execute(sql`delete from "user" where id in ${targets}`);
		});

		if (appKeys.length > 0) {
			const remaining = new Set<string>();
			const secondPass = await mapConcurrent(targets, R2_LIST_CONCURRENCY, async (userId) => {
				try {
					return await listUserObjects(userId);
				} catch {
					return [];
				}
			});
			for (const userKeys of secondPass) {
				for (const key of userKeys) {
					if (isAppImageKey(key)) remaining.add(key);
				}
			}
			objects += await deleteObjects([...remaining]);
		}

		return { users: users.length, objects };
	} finally {
		await db.$client.end();
	}
}

export async function globalCleanup() {
	loadLocalEnv();
	assertLocalE2E(process.env);
	const result = await cleanupLeftoverE2EUsers();
	if (result.users || result.objects) {
		console.log(`Cleared ${result.users} leftover e2e user(s) and ${result.objects} stored image(s) before the run.`);
	}
	resetState();
}

async function knownKeysForUsers(db: ReturnType<typeof createTestDb>, userIds: string[]) {
	const [uploads, portraits, avatars] = await Promise.all([
		db.execute<{ object_key: string }>(sql`select object_key from image_upload where user_id in ${userIds}`, "objects"),
		db.execute<{ image_url: string }>(sql`select image_url from character where "userId" in ${userIds}`, "objects"),
		db.execute<{ image: string | null }>(sql`select image from "user" where id in ${userIds}`, "objects")
	]);
	const keys = new Set<string>();
	for (const row of uploads) {
		if (isAppImageKey(row.object_key)) keys.add(row.object_key);
	}
	for (const row of portraits) addUrl(keys, row.image_url);
	for (const row of avatars) {
		if (row.image) addUrl(keys, row.image);
	}
	return [...keys];
}

function addUrl(keys: Set<string>, imageUrl: string) {
	try {
		const key = keyFromPublicUrl(imageUrl);
		if (key && isAppImageKey(key)) keys.add(key);
	} catch {
		// A blank local portrait is not an R2 object.
	}
}

export async function assertUserGone(userId: string) {
	const db = createTestDb(1);
	try {
		const [counts] = await db.execute<Record<string, number>>(
			sql`
				select
					(select count(*)::int from "user" where id = ${userId}) as "user",
					(select count(*)::int from image_upload where user_id = ${userId}) as uploads,
					(select count(*)::int from character where "userId" = ${userId}) as characters,
					(select count(*)::int from dungeonmaster where user_id = ${userId}) as dms,
					(select count(*)::int from passkey where "userId" = ${userId}) as passkeys,
					(select count(*)::int from session where "userId" = ${userId}) as sessions,
					(select count(*)::int from pending_object_deletion
						where object_key like ${`users/${userId}/%`}
							or object_key like ${`tmp/users/${userId}/%`}) as pending
			`,
			"objects"
		);
		if (!counts) throw new Error("Could not verify account deletion");
		const leftover = Object.entries(counts).filter(([, count]) => count > 0);
		if (leftover.length) {
			throw new Error(`Account deletion left rows behind: ${leftover.map(([name, count]) => `${name}=${count}`).join(", ")}`);
		}
	} finally {
		await db.$client.end();
	}
}

export async function userIdForSessionCookies(cookies: { name: string; value: string }[]) {
	const tokens = new Set<string>();
	for (const cookie of cookies) {
		// better-auth stores the raw token in `session.sessionToken` and sets
		// `better-auth.session_token` to `${token}.${base64Signature}`.
		if (!cookie.name.toLowerCase().includes("session_token")) continue;
		let value;
		try {
			value = decodeURIComponent(cookie.value);
		} catch {
			value = cookie.value;
		}
		tokens.add(value);
		const dot = value.lastIndexOf(".");
		if (dot > 0) tokens.add(value.slice(0, dot));
	}
	if (!tokens.size) return null;

	const db = createTestDb(1);
	try {
		const rows = await db.execute<{ id: string }>(
			sql`
				select u.id
				from "user" u
				join "session" s on s."userId" = u.id
				where s."sessionToken" in ${[...tokens]}
				limit 1
			`,
			"objects"
		);
		return rows[0]?.id ?? null;
	} finally {
		await db.$client.end();
	}
}
