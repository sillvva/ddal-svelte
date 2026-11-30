import type { UserId } from "#lib/schemas.js";
import { dev } from "$app/env";
import { LOG_LEVEL } from "$app/env/public";
import { getRequestEvent } from "$app/server";
import { omit } from "@sillvva/utils";
import chalk from "chalk";
import { Console, Effect, Layer, LogLevel, Logger, References } from "effect";
import { AdminService } from "./services/admin";

export type Annotations = {
	userId?: UserId | undefined;
	username?: string | undefined;
	impersonatedBy?: UserId | null;
	routeId: string | null;
	remote?: string;
	params?: Partial<Record<string, string>>;
	context: Record<string, unknown>;
};

const dbLogLevel = {
	All: "ALL",
	Fatal: "FATAL",
	Error: "ERROR",
	Warn: "WARN",
	Info: "INFO",
	Debug: "DEBUG",
	Trace: "TRACE",
	None: "OFF"
} as const satisfies Record<LogLevel.LogLevel, "ALL" | "FATAL" | "ERROR" | "WARN" | "INFO" | "DEBUG" | "TRACE" | "OFF">;

const dbLogger = Logger.layer([
	Logger.make(async (options) => {
		const event = getRequestEvent();
		const runtime = event.locals.runtime;
		const annotations = options.fiber.getRef(References.CurrentLogAnnotations) as Annotations;
		const label = (Array.isArray(options.message) ? options.message : [options.message]).map(String).join(" | ");
		const level = dbLogLevel[options.logLevel];

		await runtime.runPromise(
			Effect.gen(function* () {
				const Admin = yield* AdminService;
				return yield* Admin.saveLog({
					label,
					timestamp: options.date,
					level,
					annotations
				}).pipe(
					Effect.tap((log) =>
						dev
							? Console.log(
									log.timestamp.toLocaleTimeString(),
									chalk.bold[
										log.level === "ERROR"
											? "red"
											: log.level === "WARN"
												? "yellow"
												: log.level === "INFO"
													? "cyan"
													: log.level === "DEBUG"
														? "gray"
														: "reset"
									](`[${log.level}]`),
									log.label
								)
							: Effect.void
					),
					Effect.tap((log) => {
						if (!dev) return Effect.void;
						return ["ERROR", "WARN"].includes(log.level)
							? Console.dir(log.annotations, { depth: null })
							: Console.log(chalk.dim(JSON.stringify(log.annotations.context)));
					}),
					Effect.tap(() => (dev ? Console.log("") : Effect.void))
				);
			})
		);
	})
]);

function annotate(context: Record<PropertyKey, unknown> = {}) {
	const event = getRequestEvent();
	return Effect.annotateLogs({
		...(event.locals.user?.id ? { userId: event.locals.user.id } : {}),
		...(event.locals.user?.name ? { username: event.locals.user.name } : {}),
		...(event.locals.session?.impersonatedBy ? { impersonatedBy: event.locals.session.impersonatedBy } : {}),
		routeId: event.locals.routeId,
		...(context.remote && typeof context.remote === "string" ? { remote: context.remote } : {}),
		...(Object.keys(event.locals.params).length > 0 ? { params: event.locals.params } : {}),
		context: omit(context, ["remote"])
	} satisfies Annotations);
}

export const E2E_LOG_LEVEL_HEADER = "x-e2e-log-level";

const HEADER_LOG_LEVELS = {
	none: "None",
	debug: "Debug",
	info: "Info",
	warn: "Warn",
	error: "Error"
} as const satisfies Record<string, LogLevel.LogLevel>;

function isHeaderLogLevel(value: string): value is keyof typeof HEADER_LOG_LEVELS {
	return value in HEADER_LOG_LEVELS;
}

export function resolveLogLevel(): LogLevel.LogLevel {
	if (!dev) return LOG_LEVEL;
	const header = getRequestEvent().request.headers.get(E2E_LOG_LEVEL_HEADER)?.trim().toLowerCase();
	if (header && isHeaderLogLevel(header)) {
		return HEADER_LOG_LEVELS[header];
	}
	return LOG_LEVEL;
}

function withLogLevel<A, E, R>(effect: Effect.Effect<A, E, R>) {
	return effect.pipe(Effect.provideService(References.MinimumLogLevel, resolveLogLevel()));
}

export const AppLog = {
	debug: (message: string, context?: Record<string, unknown>, logger: Layer.Layer<never> = dbLogger) =>
		Effect.logDebug(message).pipe(withLogLevel, annotate(context), Effect.provide(logger)),
	info: (message: string, context?: Record<string, unknown>, logger: Layer.Layer<never> = dbLogger) =>
		Effect.logInfo(message).pipe(withLogLevel, annotate(context), Effect.provide(logger)),
	warn: (message: string, context?: Record<string, unknown>, logger: Layer.Layer<never> = dbLogger) =>
		Effect.logWarning(message).pipe(withLogLevel, annotate(context), Effect.provide(logger)),
	error: (message: string, context?: Record<string, unknown>, logger: Layer.Layer<never> = dbLogger) =>
		Effect.logError(message).pipe(withLogLevel, annotate(context), Effect.provide(logger))
};
