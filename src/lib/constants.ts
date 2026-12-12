import type { Account } from "#lib/server/db/schema.js";
import type { ResolvedPathname } from "$app/types";
import type { BundledHighlighterOptions, BundledLanguage, BundledTheme } from "shiki";

export const defaultTitle = "Adventurers League Log Sheet";
export const defaultDescription = "A tool for tracking your Adventurers League characters and magic items.";
export const defaultImage = "https://ddal.dekok.app/images/barovia-gate.webp";

export const searchSections = [
	{ title: "Characters", href: "characters" },
	{ title: "DM Logs", href: "dm-logs" },
	{ title: "DMs", href: "dms" },
	{ title: "Drafts", href: "drafts" }
] as const;

export const BLANK_CHARACTER = `/images/blank-character.jpg` as const;

/** Reserved domain for accounts created by passkey registration before onboarding. */
export const PASSKEY_PLACEHOLDER_EMAIL_DOMAIN = "passkey.invalid";

type Provider = {
	name: string;
	id: string;
	iconify?: string;
	account?: Account;
};
export type ProviderId = (typeof PROVIDERS)[number]["id"];
export const PROVIDERS = [
	{ name: "Google", id: "google", iconify: "logos--google-icon" },
	{
		name: "Discord",
		id: "discord",
		iconify: "logos--discord-icon"
	}
] as const satisfies Provider[];

export const PlaceholderName = "Placeholder";

type Theme = {
	name: string;
	value: string;
	group?: (typeof themeGroups)[number];
};
export const themeGroups = ["dark", "light"] as const;
export const themes = [
	{
		name: "System",
		value: "system"
	},
	{
		name: "Light",
		value: "light",
		group: "light"
	},
	{
		name: "Caramellatte",
		value: "caramellatte",
		group: "light"
	},
	{
		name: "Retro",
		value: "retro",
		group: "light"
	},
	{
		name: "Valentine",
		value: "valentine",
		group: "light"
	},
	{
		name: "Magenta",
		value: "magenta",
		group: "light"
	},
	{
		name: "Professional",
		value: "professional",
		group: "light"
	},
	{
		name: "Grove",
		value: "grove",
		group: "light"
	},
	{
		name: "Plum",
		value: "plum",
		group: "light"
	},
	{
		name: "Winter",
		value: "winter",
		group: "light"
	},
	{
		name: "Dark",
		value: "dark",
		group: "dark"
	},
	{
		name: "Black",
		value: "black",
		group: "dark"
	},
	{
		name: "Abyss",
		value: "abyss",
		group: "dark"
	},
	{
		name: "Halloween",
		value: "halloween",
		group: "dark"
	},
	{
		name: "Ocean",
		value: "ocean",
		group: "dark"
	},
	{
		name: "Red Dragon",
		value: "red-dragon",
		group: "dark"
	},
	{
		name: "Night",
		value: "night",
		group: "dark"
	},
	{
		name: "Coolify",
		value: "coolify",
		group: "dark"
	},
	{
		name: "Mint",
		value: "mint",
		group: "dark"
	}
] as const satisfies Theme[];

export type Themes = (typeof themes)[number]["value"];
export type ThemeGroups = (typeof themeGroups)[number];

export type FullPathname = ResolvedPathname | `${ResolvedPathname}?${string}`;

type HighlighterTheme = BundledHighlighterOptions<BundledLanguage, BundledTheme>["themes"][number] & string;
export const highlighterThemeLight: HighlighterTheme = "catppuccin-latte";
export const highlighterThemeDark: HighlighterTheme = "catppuccin-mocha";
export const highlighterConfig: BundledHighlighterOptions<BundledLanguage, BundledTheme> = {
	themes: [highlighterThemeDark, highlighterThemeLight],
	langs: ["json"]
};

export const appLogLevels = ["ALL", "FATAL", "ERROR", "WARN", "INFO", "DEBUG", "TRACE", "OFF"] as const;
