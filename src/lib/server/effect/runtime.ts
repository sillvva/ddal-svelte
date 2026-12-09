import { getTrace, isRedirectFailure, type NumericRange } from "#lib/util.js";
import { getRequestEvent } from "$app/server";
import { isFunction, omit } from "@sillvva/utils";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import {
	error,
	isHttpError,
	isValidationError as isKitValidationError,
	isRedirect,
	redirect,
	type ValidationError
} from "@sveltejs/kit";
import { Cause, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { DBService } from "../db";
import { getErrorContext, isRedirectStatus, isTaggedError, isUserError, type ErrorClass } from "./errors";
import { AppLog } from "./logging";
import { remoteLabel } from "./remote-label.js";
import { AdminService } from "./services/admin";
import { AuthService } from "./services/auth";
import { CharacterService } from "./services/characters";
import { DMService } from "./services/dms";
import { IssueService } from "./services/issues";
import { LogDraftService } from "./services/log-drafts";
import { LogService } from "./services/logs";
import { StorageService } from "./services/storage";

export type Services =
	CharacterService | LogService | LogDraftService | DMService | AdminService | AuthService | StorageService | IssueService;
export type AppRuntime = ManagedRuntime.ManagedRuntime<Services, never>;

export const createAppRuntime = () => {
	const dbLayer = DBService.layer();

	const serviceLayer = Layer.mergeAll(
		AuthService.layer,
		AdminService.layer,
		CharacterService.layer,
		DMService.layer,
		IssueService.layer,
		LogService.layer,
		LogDraftService.layer,
		StorageService.layer
	);

	const appLayer = serviceLayer.pipe(Layer.provide(dbLayer));

	return ManagedRuntime.make(appLayer);
};

// -------------------------------------------------------------------------------------------------
// run
// -------------------------------------------------------------------------------------------------

export type RunOptions = {
	/** Remote export that owns this program, such as `auth.queries.getAccounts`. */
	remote?: string;
};

type Runnable<
	R,
	F extends InstanceType<ErrorClass> | Cause.UnknownError,
	S extends Services,
	T extends Effect.Effect<R, F, S>,
	X
> = Effect.Effect<R, F, S> | (() => Effect.Effect<R, F, S>) | (() => Generator<T, X>);

function resolveRemote(options?: RunOptions) {
	return options?.remote ?? remoteLabel();
}

function programEffect<
	R,
	F extends InstanceType<ErrorClass> | Cause.UnknownError,
	S extends Services,
	T extends Effect.Effect<R, F, S>,
	X
>(remote: string | undefined, program: Runnable<R, F, S, T, X>) {
	const body = function* () {
		if (isFunction(program)) {
			return yield* program();
		} else {
			return yield* program;
		}
	};

	return remote ? Effect.fn(remote)(body) : Effect.fn(body);
}

// Overload signatures
export async function run<
	R,
	F extends InstanceType<ErrorClass> | Cause.UnknownError,
	S extends Services,
	T extends Effect.Effect<R, F, S>,
	X
>(program: () => Generator<T, X>, options?: RunOptions): Promise<X>;

export async function run<R, F extends InstanceType<ErrorClass> | Cause.UnknownError, S extends Services>(
	program: Effect.Effect<R, F, S> | (() => Effect.Effect<R, F, S>),
	options?: RunOptions
): Promise<R>;

// Implementation
export async function run<
	R,
	F extends InstanceType<ErrorClass> | Cause.UnknownError,
	S extends Services,
	T extends Effect.Effect<R, F, S>,
	X
>(program: Runnable<R, F, S, T, X>, options?: RunOptions): Promise<R | X> {
	const event = getRequestEvent();
	const rt = event.locals.runtime;
	const remote = resolveRemote(options);
	const effect = programEffect(remote, program);

	const result = await rt.runPromiseExit(effect());
	return Exit.match(result, {
		onSuccess: (result) => result,
		onFailure: (cause) => {
			const err = handleCause(cause, remote);
			if (isRedirectFailure(err)) {
				redirect(err.status, err.redirectTo);
			} else {
				error(err.status, err.message);
			}
		}
	});
}

// -------------------------------------------------------------------------------------------------
// runSafe
// -------------------------------------------------------------------------------------------------

export type EffectSuccess<R> = { ok: true; data: R };
export type EffectError = {
	name: string;
	type: Cause.Reason<unknown>["_tag"] | "Empty";
	message: string;
	stack: string;
	status: NumericRange<300, 599>;
	cause?: unknown;
	defect?: unknown;
	redirectTo?: unknown;
};
export type EffectFailure = {
	ok: false;
	error: EffectError;
};
export type EffectResult<R> = EffectSuccess<R> | EffectFailure;

/** Command payload sent to the client. `stack` stays on the server. */
export type ClientEffectResult<R> =
	| EffectSuccess<R>
	| {
			ok: false;
			error: Omit<EffectError, "stack">;
	  };

// Overload signatures
export async function runSafe<
	R,
	F extends InstanceType<ErrorClass> | Cause.UnknownError,
	S extends Services,
	T extends Effect.Effect<R, F, S>,
	X
>(program: () => Generator<T, X>, options?: RunOptions): Promise<EffectResult<X>>;

export async function runSafe<R, F extends InstanceType<ErrorClass> | Cause.UnknownError, S extends Services>(
	program: Effect.Effect<R, F, S> | (() => Effect.Effect<R, F, S>),
	options?: RunOptions
): Promise<EffectResult<R>>;

// Implementation
export async function runSafe<
	R,
	F extends InstanceType<ErrorClass> | Cause.UnknownError,
	S extends Services,
	T extends Effect.Effect<R, F, S>,
	X
>(program: Runnable<R, F, S, T, X>, options?: RunOptions): Promise<EffectResult<R | X>> {
	const event = getRequestEvent();
	const rt = event.locals.runtime;
	const remote = resolveRemote(options);
	const effect = programEffect(remote, program);

	const result = await rt.runPromiseExit(effect());
	return Exit.match(result, {
		onSuccess: (result) => ({ ok: true, data: result }),
		onFailure: (cause) => ({ ok: false, error: handleCause(cause, remote) })
	});
}

// -------------------------------------------------------------------------------------------------
// handleCause
// -------------------------------------------------------------------------------------------------

function isStandardIssueArray(value: unknown): value is readonly StandardSchemaV1.Issue[] {
	return Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "message" in item);
}

function extractIssuesInput(issues: readonly StandardSchemaV1.Issue[]): { found: true; input: unknown } | { found: false } {
	for (const issue of issues) {
		const firstSegment = issue.path?.[0];
		if (typeof firstSegment === "object" && firstSegment !== null && "input" in firstSegment) {
			return { found: true, input: firstSegment.input };
		}
		if ("input" in issue) {
			return { found: true, input: issue.input };
		}
	}
	return { found: false };
}

function stripPathSegmentInput(segment: PropertyKey | StandardSchemaV1.PathSegment): PropertyKey | StandardSchemaV1.PathSegment {
	if (typeof segment === "object" && segment !== null && "input" in segment) {
		return omit(segment, ["input"]);
	}
	return segment;
}

export function stripIssueInput(issues: readonly StandardSchemaV1.Issue[]): StandardSchemaV1.Issue[] {
	return issues.map((issue) => {
		const sanitized = "input" in issue ? omit(issue, ["input"]) : { ...issue };
		if (!sanitized.path) return sanitized;
		return {
			...sanitized,
			path: sanitized.path.map(stripPathSegmentInput)
		};
	});
}

function sanitizeValidationDefect(defect: ValidationError) {
	const extracted = extractIssuesInput(defect.issues);
	return {
		defect: {
			...defect,
			issues: stripIssueInput(defect.issues)
		},
		...(extracted.found ? { input: extracted.input } : {})
	};
}

export function handleCause<F extends InstanceType<ErrorClass> | Cause.UnknownError>(
	cause: Cause.Cause<F>,
	remote?: string
): EffectError {
	const reason = cause.reasons.find((entry) => Cause.isFailReason(entry) || Cause.isDieReason(entry)) ?? cause.reasons[0];
	let name = `Unknown${reason?._tag ?? "Empty"}`;
	let message = Cause.pretty(cause);
	let status: NumericRange<300, 599> = 500;
	let context: Record<string, unknown> = { remote };

	if (reason && Cause.isFailReason(reason)) {
		const error = reason.error;

		name = error._tag;
		status = "status" in error ? error.status : 500;
		context.cause = error.cause;
		context = Object.assign(
			context,
			isTaggedError(error)
				? omit(error, ["_tag", "_op", "pipe", "name", "message", "status"])
				: omit(error, ["_tag", "pipe", "name", "message"])
		);

		if (!isRedirectStatus(error)) {
			const log = isUserError(error) ? AppLog.warn : AppLog.error;
			const serviceContext = getErrorContext(error);
			let loggedContext: Record<string, unknown> = serviceContext
				? { ...serviceContext, ...context, status }
				: { ...context, status };
			if (isStandardIssueArray(context.issues)) {
				const extracted = "input" in context ? { found: false as const } : extractIssuesInput(context.issues);
				loggedContext = {
					...loggedContext,
					...(extracted.found ? { input: extracted.input } : {}),
					issues: stripIssueInput(context.issues)
				};
			}
			Effect.runFork(log(message, loggedContext));
		}
	}

	if (reason && Cause.isDieReason(reason)) {
		const defect = reason.defect;
		name = "UnknownDefect";
		context.defect = defect;
		let loggedDefect: unknown = defect;
		let loggedInput: { input: unknown } | undefined;

		if (isRedirect(defect)) {
			name = "Redirect";
			message = `Redirect to ${defect.location}`;
			status = defect.status;
			context.redirectTo = defect.location;
		} else if (isHttpError(defect)) {
			name = "HttpError";
			status = defect.status as NumericRange<300, 599>;
			message = defect.body.message;
		} else if (isKitValidationError(defect)) {
			name = "ValidationError";
			status = 400;
			const sanitized = sanitizeValidationDefect(defect);
			loggedDefect = sanitized.defect;
			if ("input" in sanitized) loggedInput = { input: sanitized.input };
		} else if (defect instanceof Error) {
			name = defect.name;
		}

		if (typeof defect === "object" && defect !== null) {
			if ("name" in defect && typeof defect.name === "string") {
				name = defect.name;
			}
			if ("stack" in defect) {
				context.stack = defect.stack;
			}
			if ("status" in defect && typeof defect.status === "number") {
				status = defect.status as NumericRange<300, 599>;
			}
			if ("message" in defect && typeof defect.message === "string") {
				message = defect.message;
				if (!isRedirectStatus({ status })) {
					const log = isUserError({ status }) ? AppLog.warn : AppLog.error;
					Effect.runFork(log(message, { ...context, ...loggedInput, defect: loggedDefect, status }));
				}
			}
		}
	}

	const trace = getTrace(message);
	const failure: EffectError = {
		name,
		type: reason?._tag ?? "Empty",
		message: trace.message,
		stack: trace.stack,
		status
	};
	return Object.assign(failure, context);
}
