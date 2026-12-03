export const APP_LOGS_PAGE_SIZE = 25;

export type PaginationItem = number | "ellipsis";

/**
 * Builds a compact list of page numbers and ellipsis markers for numbered pagination controls.
 * Always includes the first and last pages, plus neighbors around `currentPage`.
 */
export function getPaginationRange(currentPage: number, totalPages: number): PaginationItem[] {
	const total = Math.max(1, Math.floor(totalPages));
	const current = Math.min(Math.max(1, Math.floor(currentPage)), total);

	if (total <= 7) {
		return Array.from({ length: total }, (_, i) => i + 1);
	}

	if (current <= 4) {
		return [1, 2, 3, 4, 5, "ellipsis", total];
	}

	if (current >= total - 3) {
		return [1, "ellipsis", total - 4, total - 3, total - 2, total - 1, total];
	}

	return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", total];
}

/**
 * Computes the 1-based inclusive item range displayed on `page`.
 */
export function getItemRange(page: number, pageSize: number, total: number): { start: number; end: number } {
	if (total <= 0) return { start: 0, end: 0 };
	const safePage = Math.max(1, Math.floor(page));
	const safeSize = Math.max(1, Math.floor(pageSize));
	const start = Math.min((safePage - 1) * safeSize + 1, total);
	const end = Math.min(safePage * safeSize, total);
	return { start, end };
}
