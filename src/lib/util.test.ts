import { describe, expect, it } from "vitest";
import { formatDate } from "./format-date";

describe("viewer dates", () => {
	const instant = new Date("2026-03-08T06:59:00Z");

	it("uses labeled UTC until a viewer timezone is available", () => {
		expect(formatDate(instant, "")).toMatch(/6:59\sAM UTC$/);
	});

	it("uses the viewer's calendar day for the same instant", () => {
		expect(formatDate(instant, "America/Los_Angeles")).toMatch(/Mar 7, 2026.*10:59\sPM$/);
		expect(formatDate(instant, "Asia/Tokyo")).toMatch(/Mar 8, 2026.*3:59\sPM$/);
	});

	it("applies the viewer's daylight saving transition", () => {
		expect(formatDate(instant, "America/New_York")).toMatch(/1:59\sAM$/);
		expect(formatDate(new Date("2026-03-08T07:00:00Z"), "America/New_York")).toMatch(/3:00\sAM$/);
	});
});
