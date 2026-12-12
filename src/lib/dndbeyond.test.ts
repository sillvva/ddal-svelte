import { describe, expect, it, vi } from "vitest";
import {
	dndBeyondCharacterEndpoint,
	dndBeyondPortraitUrl,
	isDndBeyondCharacterUrl,
	parseDndBeyondCharacterId,
	parseDndBeyondResponse,
	truncateGraphemes
} from "./dndbeyond";
import { createRateLimiter, DNDBEYOND_MAX_BYTES, DNDBEYOND_USER_LIMITS, fetchDndBeyondCharacter } from "./server/dndbeyond";

const FAMILY = "👨‍👩‍👧‍👦";

const example = {
	success: true,
	message: "Character successfully received.",
	data: {
		readonlyUrl: "https://dndbeyond.com/characters/131527039",
		decorations: {
			avatarUrl:
				"https://www.dndbeyond.com/avatars/44045/485/1581111423-131527039.jpeg?width=150&height=150&fit=crop&quality=95&auto=webp"
		},
		name: "Philoctetes",
		race: { fullName: "Satyr" },
		classes: [
			{
				definition: { id: 2190875, name: "Barbarian" },
				subclassDefinition: { id: 2190890, name: "Path of the World Tree", cardEyebrow: "Path of the", cardHeading: "World Tree" }
			}
		],
		extra: { ignored: true }
	}
};

function withData(patch: Record<string, unknown>) {
	return { ...example, data: { ...example.data, ...patch } };
}

describe("parseDndBeyondCharacterId", () => {
	it.each([
		["131527039", "131527039"],
		[" 131527039 ", "131527039"],
		["https://www.dndbeyond.com/characters/131527039", "131527039"],
		["https://dndbeyond.com/characters/131527039/", "131527039"],
		["http://www.dndbeyond.com/characters/131527039?foo=bar#x", "131527039"],
		["https://www.dndbeyond.com/profile/Sillvva/characters/131527039", "131527039"],
		["https://www.dndbeyond.com/characters/131527039/builder", "131527039"]
	])("accepts %s", (input, id) => {
		expect(parseDndBeyondCharacterId(input)).toBe(id);
		expect(isDndBeyondCharacterUrl(input)).toBe(true);
	});

	it.each([
		"",
		"abc",
		"0",
		"1234567890123456",
		"https://evil.com/characters/131527039",
		"https://dndbeyond.com.evil.com/characters/131527039",
		"https://evil.com/?u=https://www.dndbeyond.com/characters/131527039",
		"https://user:pw@www.dndbeyond.com/characters/131527039",
		"ftp://www.dndbeyond.com/characters/131527039",
		"javascript:alert(1)",
		"https://www.dndbeyond.com/characters/abc",
		"https://www.dndbeyond.com/monsters/131527039",
		"https://character-service.dndbeyond.com/character/v5/character/131527039"
	])("rejects %s", (input) => {
		expect(parseDndBeyondCharacterId(input)).toBeNull();
		expect(isDndBeyondCharacterUrl(input)).toBe(false);
	});

	it("builds the endpoint from a validated ID only", () => {
		expect(dndBeyondCharacterEndpoint("131527039")).toBe(
			"https://character-service.dndbeyond.com/character/v5/character/131527039"
		);
		expect(() => dndBeyondCharacterEndpoint("../../x")).toThrow();
	});
});

describe("parseDndBeyondResponse", () => {
	it("maps the example character", () => {
		const result = parseDndBeyondResponse(example);
		expect(result).toEqual({
			ok: true,
			data: {
				name: "Philoctetes",
				race: "Satyr",
				class: "World Tree Barbarian",
				characterSheetUrl: "https://dndbeyond.com/characters/131527039",
				imageUrl:
					"https://www.dndbeyond.com/avatars/44045/485/1581111423-131527039.jpeg?width=400&height=400&fit=crop&quality=95&auto=webp"
			}
		});
	});

	it("joins multiclass entries in array order", () => {
		const result = parseDndBeyondResponse(
			withData({
				classes: [
					{ definition: { name: "Rogue" }, subclassDefinition: { name: "Scout", cardHeading: "Scout" } },
					{ definition: { name: "Fighter" }, subclassDefinition: { name: "Champion", cardHeading: "Champion" } }
				]
			})
		);
		expect(result.ok && result.data.class).toBe("Scout Rogue / Champion Fighter");
	});

	it("uses only the class name without a subclass", () => {
		const result = parseDndBeyondResponse(
			withData({
				classes: [{ definition: { name: "Wizard" }, subclassDefinition: null }, { definition: { name: "Cleric" } }]
			})
		);
		expect(result.ok && result.data.class).toBe("Wizard / Cleric");
	});

	it("falls back to the subclass name when cardHeading is missing", () => {
		const result = parseDndBeyondResponse(
			withData({ classes: [{ definition: { name: "Barbarian" }, subclassDefinition: { name: "Path of the Berserker" } }] })
		);
		expect(result.ok && result.data.class).toBe("Path of the Berserker Barbarian");

		const nullHeading = parseDndBeyondResponse(
			withData({
				classes: [{ definition: { name: "Barbarian" }, subclassDefinition: { name: "Path of the Berserker", cardHeading: null } }]
			})
		);
		expect(nullHeading.ok && nullHeading.data.class).toBe("Path of the Berserker Barbarian");
	});

	it("leaves the portrait empty for a null or missing avatar", () => {
		const nulled = parseDndBeyondResponse(withData({ decorations: { avatarUrl: null } }));
		expect(nulled.ok && nulled.data.imageUrl).toBe("");
		const noDecorations = parseDndBeyondResponse(withData({ decorations: undefined }));
		expect(noDecorations.ok && noDecorations.data.imageUrl).toBe("");
		const nullDecorations = parseDndBeyondResponse(withData({ decorations: null }));
		expect(nullDecorations.ok && nullDecorations.data.imageUrl).toBe("");
	});

	it("returns the response message when success is not true", () => {
		expect(parseDndBeyondResponse({ success: false, message: "Character is private" })).toEqual({
			ok: false,
			message: "Character is private"
		});
		expect(parseDndBeyondResponse({ success: "true", data: example.data })).toMatchObject({ ok: false });
		const noMessage = parseDndBeyondResponse({ success: false });
		expect(!noMessage.ok && noMessage.message.length).toBeGreaterThan(0);
	});

	it("never reads data when success is false", () => {
		const result = parseDndBeyondResponse({ ...example, success: false, message: "Nope" });
		expect(result).toEqual({ ok: false, message: "Nope" });
	});

	it("reports a changed shape", () => {
		expect(parseDndBeyondResponse(null)).toMatchObject({ ok: false });
		expect(parseDndBeyondResponse("nope")).toMatchObject({ ok: false });
		expect(parseDndBeyondResponse({ success: true })).toMatchObject({ ok: false });
		expect(parseDndBeyondResponse(withData({ race: null }))).toMatchObject({ ok: false });
		expect(parseDndBeyondResponse(withData({ classes: [] }))).toMatchObject({ ok: false });
		expect(parseDndBeyondResponse(withData({ name: "  " }))).toMatchObject({ ok: false });
	});

	it("falls back to a built sheet URL when readonlyUrl is missing", () => {
		const result = parseDndBeyondResponse(withData({ readonlyUrl: undefined }), "131527039");
		expect(result.ok && result.data.characterSheetUrl).toBe("https://www.dndbeyond.com/characters/131527039");
	});

	it("limits populated fields by graphemes", () => {
		const long = FAMILY.repeat(80);
		const result = parseDndBeyondResponse(withData({ name: long, race: { fullName: long } }));
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect([...new Intl.Segmenter().segment(result.data.name)]).toHaveLength(64);
			expect([...new Intl.Segmenter().segment(result.data.race)]).toHaveLength(64);
			expect(result.data.name.endsWith(FAMILY)).toBe(true);
		}
		expect(truncateGraphemes(` ${"a".repeat(70)} `, 64)).toHaveLength(64);
	});
});

describe("dndBeyondPortraitUrl", () => {
	it("sets width and height through query params and keeps the rest", () => {
		expect(dndBeyondPortraitUrl("https://www.dndbeyond.com/avatars/1/2/3.png?fit=crop")).toBe(
			"https://www.dndbeyond.com/avatars/1/2/3.png?fit=crop&width=400&height=400"
		);
	});

	it("rejects non-http URLs", () => {
		expect(dndBeyondPortraitUrl("javascript:alert(1)")).toBe("");
		expect(dndBeyondPortraitUrl("not a url")).toBe("");
		expect(dndBeyondPortraitUrl(undefined)).toBe("");
	});
});

function jsonResponse(body: unknown, init?: ResponseInit) {
	return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, ...init });
}

describe("fetchDndBeyondCharacter", () => {
	it("requests only the fixed endpoint built from the extracted ID", async () => {
		const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(example));
		const result = await fetchDndBeyondCharacter("https://www.dndbeyond.com/characters/131527039", fetchMock);
		expect(result.ok).toBe(true);
		expect(fetchMock.mock.calls[0]?.[0]).toBe("https://character-service.dndbeyond.com/character/v5/character/131527039");
	});

	it("never fetches for an invalid input", async () => {
		const fetchMock = vi.fn<typeof fetch>();
		const result = await fetchDndBeyondCharacter("https://evil.example/characters/1", fetchMock);
		expect(result).toMatchObject({ ok: false, status: 400 });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("explains a private character", async () => {
		const body = {
			success: false,
			message: "An unexpected error has occurred",
			data: { serverMessage: "Unauthorized Access Attempt." }
		};
		const result = await fetchDndBeyondCharacter("1", async () => jsonResponse(body, { status: 403 }));
		expect(result).toMatchObject({ ok: false, status: 403 });
		expect(!result.ok && result.message).toMatch(/private/i);
	});

	it("explains not found and rate limiting", async () => {
		const notFound = await fetchDndBeyondCharacter("1", async () => new Response("", { status: 404 }));
		expect(!notFound.ok && notFound.message).toMatch(/could not find/i);
		const limited = await fetchDndBeyondCharacter("1", async () => new Response("", { status: 429 }));
		expect(limited).toMatchObject({ ok: false, status: 429 });
	});

	it("uses the response message for success:false with a 200", async () => {
		const result = await fetchDndBeyondCharacter("1", async () =>
			jsonResponse({ success: false, message: "Character is hidden" })
		);
		expect(result).toMatchObject({ ok: false, message: "Character is hidden" });
	});

	it("reports a response that is not JSON or has a changed shape", async () => {
		const html = await fetchDndBeyondCharacter("1", async () => new Response("<html></html>"));
		expect(html).toMatchObject({ ok: false, status: 502 });
		const shape = await fetchDndBeyondCharacter("1", async () => jsonResponse({ success: true, data: { name: 1 } }));
		expect(shape).toMatchObject({ ok: false, status: 502 });
	});

	it("rejects responses over the size limit", async () => {
		const declared = await fetchDndBeyondCharacter(
			"1",
			async () => new Response("{}", { headers: { "content-length": String(DNDBEYOND_MAX_BYTES + 1) } })
		);
		expect(!declared.ok && declared.message).toMatch(/more data than expected/i);

		const streamed = await fetchDndBeyondCharacter("1", async () => new Response("x".repeat(DNDBEYOND_MAX_BYTES + 1)));
		expect(!streamed.ok && streamed.message).toMatch(/more data than expected/i);
	});

	it("reports timeouts and network failures", async () => {
		const timeout = await fetchDndBeyondCharacter("1", async () => {
			throw new DOMException("timed out", "TimeoutError");
		});
		expect(timeout).toMatchObject({ ok: false, status: 504 });
		const network = await fetchDndBeyondCharacter("1", async () => {
			throw new TypeError("fetch failed");
		});
		expect(network).toMatchObject({ ok: false, status: 502 });
	});
});

describe("createRateLimiter", () => {
	it("blocks after the per-minute limit and reports the wait", () => {
		let time = 0;
		const limiter = createRateLimiter(() => time);
		for (let i = 0; i < 5; i++) {
			expect(limiter.take("u", DNDBEYOND_USER_LIMITS).ok).toBe(true);
			time += 1000;
		}
		const blocked = limiter.take("u", DNDBEYOND_USER_LIMITS);
		expect(blocked).toEqual({ ok: false, retryAfterSeconds: 55 });
		time += 55_000;
		expect(limiter.take("u", DNDBEYOND_USER_LIMITS).ok).toBe(true);
	});

	it("applies the hourly limit and keeps users separate", () => {
		let time = 0;
		const limiter = createRateLimiter(() => time);
		for (let i = 0; i < 30; i++) {
			expect(limiter.take("a", DNDBEYOND_USER_LIMITS).ok).toBe(true);
			time += 20_000;
		}
		expect(limiter.take("a", DNDBEYOND_USER_LIMITS).ok).toBe(false);
		expect(limiter.take("b", DNDBEYOND_USER_LIMITS).ok).toBe(true);
	});

	it("does not record blocked attempts", () => {
		let time = 0;
		const limiter = createRateLimiter(() => time);
		const one = [{ max: 1, windowMs: 10_000 }];
		expect(limiter.take("u", one).ok).toBe(true);
		time = 5000;
		expect(limiter.take("u", one).ok).toBe(false);
		time = 10_001;
		expect(limiter.take("u", one).ok).toBe(true);
	});
});
