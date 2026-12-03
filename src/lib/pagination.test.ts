import { describe, expect, it } from "vitest";
import { getItemRange, getPaginationRange } from "./pagination.js";

describe("getPaginationRange", () => {
	it("returns all pages when totalPages <= 7", () => {
		expect(getPaginationRange(1, 1)).toEqual([1]);
		expect(getPaginationRange(2, 5)).toEqual([1, 2, 3, 4, 5]);
		expect(getPaginationRange(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
	});

	it("truncates the tail when near the start", () => {
		expect(getPaginationRange(1, 10)).toEqual([1, 2, 3, 4, 5, "ellipsis", 10]);
		expect(getPaginationRange(4, 10)).toEqual([1, 2, 3, 4, 5, "ellipsis", 10]);
	});

	it("truncates the head when near the end", () => {
		expect(getPaginationRange(7, 10)).toEqual([1, "ellipsis", 6, 7, 8, 9, 10]);
		expect(getPaginationRange(10, 10)).toEqual([1, "ellipsis", 6, 7, 8, 9, 10]);
	});

	it("truncates both sides when in the middle", () => {
		expect(getPaginationRange(5, 10)).toEqual([1, "ellipsis", 4, 5, 6, "ellipsis", 10]);
		expect(getPaginationRange(6, 10)).toEqual([1, "ellipsis", 5, 6, 7, "ellipsis", 10]);
	});

	it("clamps out-of-range page and totalPages inputs", () => {
		expect(getPaginationRange(0, 0)).toEqual([1]);
		expect(getPaginationRange(-3, 5)).toEqual([1, 2, 3, 4, 5]);
		expect(getPaginationRange(99, 10)).toEqual([1, "ellipsis", 6, 7, 8, 9, 10]);
	});
});

describe("getItemRange", () => {
	it("returns zeroes when total is 0", () => {
		expect(getItemRange(1, 25, 0)).toEqual({ start: 0, end: 0 });
	});

	it("computes 1-based start and end for full and partial pages", () => {
		expect(getItemRange(1, 25, 60)).toEqual({ start: 1, end: 25 });
		expect(getItemRange(2, 25, 60)).toEqual({ start: 26, end: 50 });
		expect(getItemRange(3, 25, 60)).toEqual({ start: 51, end: 60 });
		expect(getItemRange(1, 25, 1)).toEqual({ start: 1, end: 1 });
	});
});
