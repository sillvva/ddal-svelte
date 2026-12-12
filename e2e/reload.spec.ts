import type { Page } from "@playwright/test";
import { seedReloadRecords } from "./db.ts";
import { expect, test } from "./fixtures.ts";
import { RECORD_ID } from "./records.ts";
import { waitForHydration } from "./ui.ts";

interface ReloadMarkers {
	characterName: string;
	secondCharacterName: string;
	dmName: string;
	dmLogTitle: string;
	secondDmLogTitle: string;
	dmId: string;
	draftTitle: string;
}

interface RecordReloadSeed {
	markers: ReloadMarkers;
	paths: string[];
}

test("character routes survive a full reload", async ({ users }) => {
	const { id, page, handle } = await users.signUp({ label: "reloadchars" });
	const { markers, paths } = await seedRecordReloadWorld(id, handle);
	await assertPathsReload(
		page,
		paths.filter((path) => path.startsWith("/characters")),
		markers
	);
});

test("DM log routes survive a full reload", async ({ users }) => {
	const { id, page, handle } = await users.signUp({ label: "reloaddmlogs" });
	const { markers, paths } = await seedRecordReloadWorld(id, handle);
	await assertPathsReload(
		page,
		paths.filter((path) => path.startsWith("/dm-logs")),
		markers
	);
});

test("DM routes survive a full reload", async ({ users }) => {
	const { id, page, handle } = await users.signUp({ label: "reloaddms" });
	const { markers, paths } = await seedRecordReloadWorld(id, handle);
	await assertPathsReload(
		page,
		paths.filter((path) => path.startsWith("/dms")),
		markers
	);
});

test("draft routes survive a full reload", async ({ users }) => {
	const { page, handle } = await users.signUp({ label: "reloaddrafts" });
	const { draftId, markers } = await seedDraftReloadWorld(page, handle);
	await assertPathsReload(page, ["/drafts", "/drafts/new", `/drafts/${draftId}`, `/draft/${draftId}`], markers);
});

async function seedRecordReloadWorld(userId: string, handle: string): Promise<RecordReloadSeed> {
	const characterName = `E2E Reload ${handle}`;
	const markers: ReloadMarkers = {
		characterName,
		secondCharacterName: `E2E Reload Companion ${handle}`,
		dmName: `E2E Guest ${handle}`,
		dmLogTitle: `E2E DM Session ${handle}`,
		secondDmLogTitle: `E2E DM Session Two ${handle}`,
		dmId: "",
		draftTitle: ""
	};

	const seeded = await test.step("seed characters, logs, and DM logs", () =>
		seedReloadRecords({
			userId,
			handle,
			characterName: markers.characterName,
			secondCharacterName: markers.secondCharacterName,
			dmName: markers.dmName,
			dmLogTitle: markers.dmLogTitle,
			secondDmLogTitle: markers.secondDmLogTitle
		})
	);
	markers.dmId = seeded.dmId;

	const characterIds = [seeded.characterId, seeded.secondCharacterId].sort();
	const recordPaths = [
		`/characters/${seeded.characterId}/log/${seeded.gainLogId}`,
		`/characters/${seeded.characterId}/log/${seeded.purchaseLogId}`,
		`/dm-logs/${seeded.dmLogId}`,
		`/dm-logs/${seeded.secondDmLogId}`
	].sort();
	const dmIds = [seeded.userDmId, seeded.dmId].sort();

	return {
		markers,
		paths: [
			"/characters",
			...characterIds.map((id) => `/characters/${id}`),
			...characterIds.map((id) => `/characters/${id}/edit`),
			"/characters/new/edit",
			...recordPaths,
			...characterIds.map((id) => `/characters/${id}/log/new`),
			"/dm-logs",
			"/dm-logs/new",
			"/dms",
			...dmIds.map((id) => `/dms/${id}`)
		]
	};
}

async function seedDraftReloadWorld(page: Page, handle: string): Promise<{ draftId: string; markers: ReloadMarkers }> {
	const draftTitle = `E2E Draft ${handle}`;
	const markers: ReloadMarkers = {
		characterName: "",
		secondCharacterName: "",
		dmName: "",
		dmLogTitle: "",
		secondDmLogTitle: "",
		dmId: "",
		draftTitle
	};

	const draftId = await test.step("create a log draft", async () => {
		await page.goto("/drafts/new");
		await page.getByLabel("Title").fill(draftTitle);
		await page.getByRole("button", { name: "Save Draft" }).click();
		await page.waitForURL(new RegExp(`/drafts/${RECORD_ID}$`, "iu"));
		return new URL(page.url()).pathname.split("/").pop() ?? "";
	});

	return { draftId, markers };
}

async function assertPathsReload(page: Page, paths: string[], markers: ReloadMarkers) {
	for (const path of paths) {
		await test.step(`reload ${path}`, () => expectFullReload(page, path, markers));
	}
}

/**
 * `goto` is already a full document load. Reloading again is the refresh a user
 * does from the address bar, which re-runs SSR and then hydrates that HTML.
 */
async function expectFullReload(page: Page, path: string, markers: ReloadMarkers) {
	await page.goto(path, { waitUntil: "commit" });
	// Reloading while the first navigation is still committing can detach the page
	// ("Not attached to an active page"). Let the document settle before refreshing it.
	await page.waitForLoadState("domcontentloaded");
	const failures: string[] = [];
	const onPageError = (error: Error) => failures.push(error.message);
	const onConsole = (message: { type(): string; text(): string }) => {
		const type = message.type();
		if ((type === "error" || type === "warning") && /hydrat/i.test(message.text())) failures.push(message.text());
	};
	page.on("pageerror", onPageError);
	page.on("console", onConsole);
	try {
		const response = await page.reload({ waitUntil: "load" });
		expect(response?.ok(), `${path} reloaded with status ${response?.status() ?? "missing"}`).toBe(true);
		await waitForHydration(page);
		expect(new URL(page.url()).pathname, path).toBe(path);
		await expect(page.getByRole("heading", { name: "Rolled a Natural 1!" })).toHaveCount(0);
		await expect(page.getByRole("heading", { name: "4D4: Not Found!" })).toHaveCount(0);
		await expect(page.getByRole("heading", { name: /^Error( \d+)?!$/ })).toHaveCount(0);
		await expectPageReady(page, path, markers);
		expect(failures, `${path} failed during reload\n${failures.join("\n")}`).toEqual([]);
	} finally {
		page.off("pageerror", onPageError);
		page.off("console", onConsole);
	}
}

async function expectPageReady(page: Page, path: string, markers: ReloadMarkers) {
	if (path === "/characters") {
		await expect(page.getByRole("link", { name: markers.characterName }).filter({ visible: true })).toBeVisible();
		await expect(page.getByRole("link", { name: markers.secondCharacterName }).filter({ visible: true })).toBeVisible();
		return;
	}

	if (new RegExp(`^/characters/${RECORD_ID}$`, "iu").test(path)) {
		await expect(page.getByRole("link", { name: "Edit", exact: true })).toBeVisible();
		return;
	}

	if (path === "/characters/new/edit" || new RegExp(`^/characters/${RECORD_ID}/edit$`, "iu").test(path)) {
		await expect(page.getByRole("button", { name: "Save Character" })).toBeVisible();
		await expect(page.getByLabel("Character Name")).toBeVisible();
		return;
	}

	if (path === "/dm-logs") {
		await expect(page.locator('a[href^="/dm-logs/"]', { hasText: markers.dmLogTitle }).filter({ visible: true })).toBeVisible();
		await expect(
			page.locator('a[href^="/dm-logs/"]', { hasText: markers.secondDmLogTitle }).filter({ visible: true })
		).toBeVisible();
		return;
	}

	if (
		path === "/dm-logs/new" ||
		new RegExp(`^/dm-logs/${RECORD_ID}$`, "iu").test(path) ||
		new RegExp(`/log/(new|${RECORD_ID})$`, "iu").test(path)
	) {
		await expect(page.getByRole("button", { name: "Save Log" })).toBeVisible();
		await expect(page.getByLabel("Title")).toBeVisible();
		return;
	}

	if (path === "/dms") {
		await expect(page.locator('a[href^="/dms/"]', { hasText: markers.dmName }).filter({ visible: true })).toBeVisible();
		return;
	}

	if (path === `/dms/${markers.dmId}`) {
		await expect(page.getByRole("button", { name: "Save DM" })).toBeVisible();
		await expect(page.getByLabel("DM Name")).toHaveValue(markers.dmName);
		return;
	}

	if (new RegExp(`^/dms/${RECORD_ID}$`, "iu").test(path)) {
		await expect(page.getByRole("button", { name: "Save DM" })).toBeVisible();
		await expect(page.getByLabel("DM Name")).toBeVisible();
		return;
	}

	if (path === "/drafts") {
		await expect(page.locator('a[href^="/drafts/"]', { hasText: markers.draftTitle })).toBeVisible();
		return;
	}

	if (path === "/drafts/new" || new RegExp(`^/drafts/${RECORD_ID}$`, "iu").test(path)) {
		await expect(page.getByRole("button", { name: "Save Draft" })).toBeVisible();
		await expect(page.getByLabel("Title")).toBeVisible();
		return;
	}

	if (new RegExp(`^/draft/${RECORD_ID}$`, "iu").test(path)) {
		await expect(page.getByRole("heading", { name: markers.draftTitle })).toBeVisible();
		return;
	}

	throw new Error(`No reload assertion for ${path}`);
}
