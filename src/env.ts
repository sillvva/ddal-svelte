import { defineEnvVars } from "@sveltejs/kit/env";
import * as v from "valibot";

const requiredString = v.pipe(v.string(), v.trim(), v.regex(/^.*(\p{L}|\p{N})+.*$/u, "Required"));
const url = v.pipe(v.string(), v.trim(), v.url());

export const variables = defineEnvVars({
	PUBLIC_URL: {
		public: true,
		description: "Public origin of the app, used as the auth base URL",
		schema: url
	},
	DATABASE_URL: {
		description: "Postgres connection string",
		schema: url
	},
	AUTH_SECRET: {
		description: "Secret used to sign auth tokens",
		schema: v.pipe(v.string(), v.trim(), v.minLength(10))
	},
	GOOGLE_CLIENT_ID: {
		schema: requiredString
	},
	GOOGLE_CLIENT_SECRET: {
		schema: requiredString
	},
	DISCORD_CLIENT_ID: {
		schema: requiredString
	},
	DISCORD_CLIENT_SECRET: {
		schema: requiredString
	},
	DISABLE_SIGNUPS: {
		description: "When true, social sign-up is disabled",
		schema: v.pipe(
			v.optional(v.string(), ""),
			v.transform((value) => value === "true" || value === "1")
		)
	},
	LOG_LEVEL: {
		public: true,
		description: "Server log level: none, debug, info, warn, or error",
		schema: v.pipe(
			v.optional(v.picklist(["none", "debug", "info", "warn", "error"]), "warn"),
			v.transform((level) =>
				level === "debug"
					? ("Debug" as const)
					: level === "info"
						? ("Info" as const)
						: level === "warn"
							? ("Warn" as const)
							: level === "error"
								? ("Error" as const)
								: ("None" as const)
			)
		)
	},
	R2_BUCKET: {
		description: "Cloudflare R2 bucket name",
		schema: requiredString
	},
	R2_ENDPOINT: {
		description: "Cloudflare R2 S3-compatible API endpoint URL",
		schema: url
	},
	R2_PUBLIC_URL: {
		public: true,
		description: "Public base URL for serving assets from R2 bucket",
		schema: url
	},
	R2_ACCESS_KEY_ID: {
		description: "Cloudflare R2 S3 access key ID",
		schema: requiredString
	},
	R2_SECRET_ACCESS_KEY: {
		description: "Cloudflare R2 S3 secret access key",
		schema: requiredString
	},
	GITHUB_ISSUES_TOKEN: {
		description: "GitHub token with Issues read/write permission on sillvva/ddal-svelte for in-app issue reports",
		schema: v.optional(v.pipe(v.string(), v.trim()), "")
	},
	ISSUE_WEBHOOK_URL: {
		description: "Webhook URL for the Grok Bot issue triage routine (optional; skipped if unset)",
		schema: v.optional(v.pipe(v.string(), v.trim()), "")
	},
	ISSUE_WEBHOOK_SECRET: {
		description: "Shared secret used to sign issue triage webhook POSTs with HMAC-SHA256 (optional; skipped if unset)",
		schema: v.optional(v.pipe(v.string(), v.trim()), "")
	}
});
