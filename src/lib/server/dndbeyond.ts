import {
	dndBeyondCharacterEndpoint,
	parseDndBeyondCharacterId,
	parseDndBeyondResponse,
	type DndBeyondImport
} from "#lib/dndbeyond.js";
import { Data, Effect } from "effect";
import type { ErrorParams } from "./effect/errors";

export const DNDBEYOND_TIMEOUT_MS = 5_000;
/** Real characters are a few hundred KB. */
export const DNDBEYOND_MAX_BYTES = 2 * 1024 * 1024;

// -------------------------------------------------------------------------------------------------
// Rate limit
// -------------------------------------------------------------------------------------------------

/** Every attempt counts, including failed ones. Per signed-in user. */
export const DNDBEYOND_USER_LIMITS = [
	{ max: 5, windowMs: 60_000 },
	{ max: 30, windowMs: 60 * 60_000 }
] as const;
/** Caps what this server sends to the unofficial endpoint across all users. */
export const DNDBEYOND_GLOBAL_LIMIT = { max: 60, windowMs: 60_000 } as const;

type Limit = { max: number; windowMs: number };

/**
 * In-memory sliding window. State is per server process and resets on restart,
 * which is enough to stop refresh spamming without a database table.
 */
export function createRateLimiter(now: () => number = Date.now) {
	const hits = new Map<string, number[]>();

	function prune(key: string, windowMs: number) {
		const cutoff = now() - windowMs;
		const list = (hits.get(key) ?? []).filter((time) => time > cutoff);
		if (list.length) hits.set(key, list);
		else hits.delete(key);
		return list;
	}

	return {
		/** Records a hit when every limit allows it. Otherwise returns seconds until the next slot. */
		take(key: string, limits: readonly Limit[]): { ok: true } | { ok: false; retryAfterSeconds: number } {
			const longest = Math.max(...limits.map((limit) => limit.windowMs));
			const list = prune(key, longest);
			let wait = 0;
			for (const { max, windowMs } of limits) {
				const inWindow = list.filter((time) => time > now() - windowMs);
				const oldest = inWindow.at(-max);
				if (inWindow.length >= max && oldest !== undefined) wait = Math.max(wait, oldest + windowMs - now());
			}
			if (wait > 0) return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
			hits.set(key, [...list, now()]);
			return { ok: true };
		},
		clear() {
			hits.clear();
		}
	};
}

const limiter = createRateLimiter();

function retryMessage(seconds: number) {
	const wait = seconds < 90 ? `${seconds} second${seconds === 1 ? "" : "s"}` : `${Math.ceil(seconds / 60)} minutes`;
	return `Too many D&D Beyond requests. Try again in ${wait}.`;
}

export class DndBeyondImportError extends Data.TaggedError("DndBeyondImportError")<ErrorParams> {
	constructor(message: string, status: ErrorParams["status"], cause?: unknown) {
		super({ message, status, cause });
	}
}

export type DndBeyondFetchResult =
	{ ok: true; data: DndBeyondImport } | { ok: false; message: string; status: ErrorParams["status"] };

const messages = {
	invalid: "Enter a D&D Beyond character URL (dndbeyond.com/characters/...) or a numeric character ID.",
	private: "This character is private. In D&D Beyond, set the character's sharing to Public, then try again.",
	notFound: "D&D Beyond could not find that character. Check the URL or ID.",
	rateLimited: "D&D Beyond blocked or rate-limited the request. Try again in a few minutes.",
	timeout: "D&D Beyond took too long to respond. Try again.",
	unavailable: "Could not reach D&D Beyond. Try again later.",
	tooLarge: "D&D Beyond returned more data than expected. The unofficial import may have changed.",
	notJson: "D&D Beyond returned data in an unexpected format. The unofficial import may have changed."
} as const;

function statusMessage(status: number): { message: string; status: ErrorParams["status"] } | null {
	if (status === 401 || status === 403) return { message: messages.private, status: 403 };
	if (status === 404) return { message: messages.notFound, status: 404 };
	if (status === 429 || status === 503) return { message: messages.rateLimited, status: 429 };
	return null;
}

/** Reads at most `max` bytes. Returns null when the body is larger. */
async function readLimitedText(response: Response, max: number) {
	const declared = Number(response.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > max) {
		await response.body?.cancel().catch(() => undefined);
		return null;
	}
	if (!response.body) return "";

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let received = 0;
	let text = "";
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			received += value.byteLength;
			if (received > max) {
				await reader.cancel().catch(() => undefined);
				return null;
			}
			text += decoder.decode(value, { stream: true });
		}
		return text + decoder.decode();
	} finally {
		reader.releaseLock();
	}
}

function bodyMessage(json: unknown) {
	if (typeof json !== "object" || json === null || !("message" in json)) return null;
	return typeof json.message === "string" && json.message.trim() ? json.message.trim().slice(0, 200) : null;
}

/**
 * Fetches a character from the unofficial D&D Beyond character service.
 * Only a numeric ID reaches the fixed endpoint URL, so no caller-supplied URL is ever fetched.
 */
export async function fetchDndBeyondCharacter(input: string, fetchImpl: typeof fetch = fetch): Promise<DndBeyondFetchResult> {
	const id = parseDndBeyondCharacterId(input);
	if (!id) return { ok: false, message: messages.invalid, status: 400 };

	let response: Response;
	try {
		response = await fetchImpl(dndBeyondCharacterEndpoint(id), {
			headers: { Accept: "application/json" },
			redirect: "error",
			signal: AbortSignal.timeout(DNDBEYOND_TIMEOUT_MS)
		});
	} catch (error) {
		const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
		return timedOut
			? { ok: false, message: messages.timeout, status: 504 }
			: { ok: false, message: messages.unavailable, status: 502 };
	}

	let text: string | null;
	try {
		text = await readLimitedText(response, DNDBEYOND_MAX_BYTES);
	} catch {
		return { ok: false, message: messages.unavailable, status: 502 };
	}
	if (text === null) return { ok: false, message: messages.tooLarge, status: 502 };

	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		json = undefined;
	}

	if (!response.ok) {
		const known = statusMessage(response.status);
		if (known) return { ok: false, ...known };
		return { ok: false, message: bodyMessage(json) || messages.unavailable, status: 502 };
	}

	if (json === undefined) return { ok: false, message: messages.notJson, status: 502 };

	const parsed = parseDndBeyondResponse(json, id);
	// `success: false` or a changed shape: leave the form untouched.
	return parsed.ok ? parsed : { ok: false, message: parsed.message, status: 502 };
}

export const importDndBeyondCharacter = Effect.fn("importDndBeyondCharacter")(function* (input: string, userId: string) {
	// Invalid input never reaches D&D Beyond, so it does not use a slot.
	if (parseDndBeyondCharacterId(input)) {
		const own = limiter.take(`user:${userId}`, DNDBEYOND_USER_LIMITS);
		if (!own.ok) return yield* new DndBeyondImportError(retryMessage(own.retryAfterSeconds), 429);
		const global = limiter.take("global", [DNDBEYOND_GLOBAL_LIMIT]);
		if (!global.ok) return yield* new DndBeyondImportError(retryMessage(global.retryAfterSeconds), 429);
	}
	const result = yield* Effect.promise(() => fetchDndBeyondCharacter(input));
	if (!result.ok) return yield* new DndBeyondImportError(result.message, result.status);
	return result.data;
});
