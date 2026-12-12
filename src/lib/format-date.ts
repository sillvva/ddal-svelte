/** SSR and hydration share the cookie's zone, or labeled UTC until the browser mounts. */
export function formatDate(date: Date, timeZone: string | null) {
	return new Intl.DateTimeFormat("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
		timeZone: timeZone || "UTC",
		timeZoneName: timeZone ? undefined : "short"
	}).format(date);
}
