import * as v from "valibot";

/**
 * D&D Beyond character import helpers. Pure and shared by the client (button visibility)
 * and the server (ID extraction, endpoint construction, response parsing).
 *
 * The character service endpoint is unofficial and can change without notice, so the
 * response schema only covers the fields the form uses and ignores everything else.
 */

const CHARACTER_SERVICE_URL = "https://character-service.dndbeyond.com/character/v5/character/";
const SHEET_HOSTS = new Set(["dndbeyond.com", "www.dndbeyond.com"]);
const MAX_ID_DIGITS = 15;

/** Same limit as `shortString` on the character form. */
export const DNDBEYOND_FIELD_MAX_GRAPHEMES = 64;
/** Same limit as `text`, which `urlSchema` uses. */
const URL_MAX_GRAPHEMES = 2000;
export const DNDBEYOND_PORTRAIT_SIZE = 400;

const segmenter = new Intl.Segmenter();

function graphemeLength(value: string) {
	return [...segmenter.segment(value)].length;
}

/** Trims and cuts to `max` graphemes without splitting an emoji or combining sequence. */
export function truncateGraphemes(value: string, max: number) {
	const trimmed = value.trim();
	if (graphemeLength(trimmed) <= max) return trimmed;
	let result = "";
	let count = 0;
	for (const { segment } of segmenter.segment(trimmed)) {
		if (count >= max) break;
		result += segment;
		count++;
	}
	return result.trim();
}

/**
 * Extracts the numeric character ID from a D&D Beyond character URL or a bare numeric ID.
 * Only `dndbeyond.com` hosts over http(s) are accepted, so the result is always safe
 * to place in the fixed character service endpoint.
 */
export function parseDndBeyondCharacterId(input: string | null | undefined): string | null {
	const value = input?.trim();
	if (!value) return null;

	if (/^\d+$/u.test(value)) return normalizeId(value);

	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return null;
	}

	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	if (url.username || url.password) return null;
	if (!SHEET_HOSTS.has(url.hostname.toLowerCase())) return null;

	const match = /^(?:\/profile\/[^/]+)?\/characters\/(\d+)\/?(?:builder(?:\/.*)?)?$/iu.exec(url.pathname);
	return match?.[1] ? normalizeId(match[1]) : null;
}

function normalizeId(digits: string) {
	if (digits.length > MAX_ID_DIGITS) return null;
	const id = digits.replace(/^0+/u, "");
	return id || null;
}

export function isDndBeyondCharacterUrl(input: string | null | undefined) {
	return parseDndBeyondCharacterId(input) !== null;
}

export function dndBeyondCharacterEndpoint(id: string) {
	if (!/^[1-9]\d*$/u.test(id) || id.length > MAX_ID_DIGITS) throw new Error("Invalid D&D Beyond character ID");
	return `${CHARACTER_SERVICE_URL}${id}`;
}

export function dndBeyondSheetUrl(id: string) {
	return `https://www.dndbeyond.com/characters/${id}`;
}

// -------------------------------------------------------------------------------------------------
// Response schema
// -------------------------------------------------------------------------------------------------

export const dndBeyondEnvelopeSchema = v.object({
	success: v.unknown(),
	message: v.optional(v.nullish(v.string())),
	data: v.optional(v.unknown())
});

const dndBeyondClassSchema = v.object({
	definition: v.object({ name: v.string() }),
	subclassDefinition: v.nullish(
		v.object({
			name: v.nullish(v.string()),
			cardHeading: v.nullish(v.string())
		})
	)
});

export const dndBeyondCharacterDataSchema = v.object({
	name: v.string(),
	readonlyUrl: v.nullish(v.string()),
	decorations: v.nullish(v.object({ avatarUrl: v.nullish(v.string()) })),
	race: v.object({ fullName: v.string() }),
	classes: v.array(dndBeyondClassSchema)
});

export type DndBeyondCharacterData = v.InferOutput<typeof dndBeyondCharacterDataSchema>;

/** Fields copied into the character form. */
export interface DndBeyondImport {
	name: string;
	race: string;
	class: string;
	characterSheetUrl: string;
	/** Empty when the character has no portrait. */
	imageUrl: string;
}

export type DndBeyondParseResult = { ok: true; data: DndBeyondImport } | { ok: false; message: string };

const CHANGED_SHAPE = "D&D Beyond returned data in an unexpected format. The unofficial import may have changed.";

function isHttpUrl(value: string) {
	try {
		const protocol = new URL(value).protocol;
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

/** Portrait at 400x400, built from the URL's query params instead of string replacement. */
export function dndBeyondPortraitUrl(avatarUrl: string | null | undefined) {
	const raw = avatarUrl?.trim();
	if (!raw) return "";

	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return "";
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return "";

	url.searchParams.set("width", String(DNDBEYOND_PORTRAIT_SIZE));
	url.searchParams.set("height", String(DNDBEYOND_PORTRAIT_SIZE));
	const result = url.toString();
	return graphemeLength(result) <= URL_MAX_GRAPHEMES ? result : "";
}

/** `<subclass> <class>` per class, in array order, joined by ` / `. */
export function dndBeyondClassLabel(classes: DndBeyondCharacterData["classes"]) {
	return classes
		.map((entry) => {
			const className = entry.definition.name.trim();
			const sub = entry.subclassDefinition;
			const subclass = sub?.cardHeading?.trim() || sub?.name?.trim() || "";
			return [subclass, className].filter(Boolean).join(" ");
		})
		.filter(Boolean)
		.join(" / ");
}

/**
 * Validates a parsed JSON response body and maps it to form fields.
 * `fallbackId` builds the sheet URL when the response omits `readonlyUrl`.
 */
export function parseDndBeyondResponse(body: unknown, fallbackId?: string): DndBeyondParseResult {
	const envelope = v.safeParse(dndBeyondEnvelopeSchema, body);
	if (!envelope.success) return { ok: false, message: CHANGED_SHAPE };

	if (envelope.output.success !== true) {
		const message = envelope.output.message?.trim();
		return { ok: false, message: message || "D&D Beyond did not return the character." };
	}

	const parsed = v.safeParse(dndBeyondCharacterDataSchema, envelope.output.data);
	if (!parsed.success) return { ok: false, message: CHANGED_SHAPE };
	const data = parsed.output;

	const name = truncateGraphemes(data.name, DNDBEYOND_FIELD_MAX_GRAPHEMES);
	const race = truncateGraphemes(data.race.fullName, DNDBEYOND_FIELD_MAX_GRAPHEMES);
	const className = truncateGraphemes(dndBeyondClassLabel(data.classes), DNDBEYOND_FIELD_MAX_GRAPHEMES);
	if (!name || !race || !className) return { ok: false, message: CHANGED_SHAPE };

	const readonlyUrl = data.readonlyUrl?.trim() ?? "";
	const characterSheetUrl =
		readonlyUrl && isHttpUrl(readonlyUrl) && graphemeLength(readonlyUrl) <= URL_MAX_GRAPHEMES
			? readonlyUrl
			: fallbackId
				? dndBeyondSheetUrl(fallbackId)
				: "";

	return {
		ok: true,
		data: {
			name,
			race,
			class: className,
			characterSheetUrl,
			imageUrl: dndBeyondPortraitUrl(data.decorations?.avatarUrl)
		}
	};
}
