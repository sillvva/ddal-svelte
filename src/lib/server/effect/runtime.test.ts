import type { StandardSchemaV1 } from "@standard-schema/spec";
import { invalid, isValidationError as isKitValidationError } from "@sveltejs/kit";
import { Cause, Effect } from "effect";
import * as v from "valibot";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { debugMock, errorMock } = vi.hoisted(() => ({
	debugMock: vi.fn<(message: string, extra?: Record<string, unknown>) => Effect.Effect<void>>(() => Effect.void),
	errorMock: vi.fn<(message: string, extra?: Record<string, unknown>) => Effect.Effect<void>>(() => Effect.void)
}));

vi.mock("$app/server", () => ({
	getRequestEvent: vi.fn()
}));

vi.mock("$app/navigation", () => ({
	goto: vi.fn()
}));

vi.mock("$app/paths", () => ({
	resolve: vi.fn()
}));

vi.mock("#lib/factories.svelte", () => ({
	errorToast: vi.fn()
}));

vi.mock("./logging", () => ({
	AppLog: {
		info: vi.fn(() => Effect.void),
		debug: debugMock,
		error: errorMock
	}
}));

vi.mock("../db", () => ({
	DBService: { layer: vi.fn() }
}));

vi.mock("./services/admin", () => ({ AdminService: { layer: {} } }));
vi.mock("./services/auth", () => ({ AuthService: { layer: {} } }));
vi.mock("./services/characters", () => ({ CharacterService: { layer: {} } }));
vi.mock("./services/dms", () => ({ DMService: { layer: {} } }));
vi.mock("./services/log-drafts", () => ({ LogDraftService: { layer: {} } }));
vi.mock("./services/logs", () => ({ LogService: { layer: {} } }));
vi.mock("./services/storage", () => ({ StorageService: { layer: {} } }));

import { handleCause, stripIssueInput } from "./runtime";
import { InvalidSchemaError } from "./util";

function validateIssues<I, O>(schema: StandardSchemaV1<I, O>, input: I): readonly StandardSchemaV1.Issue[] {
	const result = schema["~standard"].validate(input);
	if (result instanceof Promise) throw new Error("Expected synchronous validation");
	if (!result.issues) throw new Error("Expected validation issues");
	return result.issues;
}

function captureValidationError(...args: Parameters<typeof invalid>): unknown {
	try {
		invalid(...args);
	} catch (err) {
		return err;
	}
	throw new Error("Expected invalid() to throw");
}

describe("stripIssueInput", () => {
	it("removes input from both issue roots and path segment objects while keeping other fields", () => {
		const payload = { level: 1, gold: -50 };
		const schema = v.pipe(
			v.object({
				level: v.number(),
				gold: v.number()
			}),
			v.forward(
				v.check((data) => data.level <= 0, "Cannot increase level above 20. Current: 20"),
				["level"]
			),
			v.forward(
				v.check((data) => data.gold >= 0, "Cannot reduce total gold to less than 0."),
				["gold"]
			)
		);

		const issues = validateIssues(schema, payload);
		const sanitized = stripIssueInput(issues);
		expect(sanitized).toHaveLength(2);

		for (const issue of sanitized) {
			expect("input" in issue).toBe(false);
			expect(issue.path).toBeDefined();
			for (const segment of issue.path ?? []) {
				expect(typeof segment).toBe("object");
				if (typeof segment === "object" && segment !== null) {
					expect("input" in segment).toBe(false);
					expect("key" in segment).toBe(true);
				}
			}
		}

		// Original issues remain unmutated
		expect(issues[0]).toHaveProperty("input", payload);
		expect(issues[0]?.path?.[0]).toHaveProperty("input", payload);
	});

	it("preserves primitive path segments, path segments without input, and pathless issues", () => {
		const issues: StandardSchemaV1.Issue[] = [
			{ message: "Top-level error" },
			{ message: "Primitive path", path: ["items", 0, "name"] },
			{ message: "Minimal path segment", path: [{ key: "email" }] }
		];

		expect(stripIssueInput(issues)).toEqual(issues);
	});
});

describe("handleCause validation error logging", () => {
	beforeEach(() => {
		debugMock.mockClear();
		errorMock.mockClear();
	});

	it("hoists root input to extra.input, strips input from issues and paths, and keeps the original ValidationError defect", () => {
		const payload = { level: 1, gold: -50 };
		const schema = v.pipe(
			v.object({
				level: v.number(),
				gold: v.number()
			}),
			v.forward(
				v.check((data) => data.level <= 0, "Cannot increase level above 20. Current: 20"),
				["level"]
			),
			v.forward(
				v.check((data) => data.gold >= 0, "Cannot reduce total gold to less than 0."),
				["gold"]
			)
		);

		const issues = validateIssues(schema, payload);
		const validationError = captureValidationError(...issues);
		const failure = handleCause(Cause.die(validationError), "logs.forms.saveCharacter");

		expect(failure.name).toBe("ValidationError");
		expect(failure.status).toBe(400);
		expect(isKitValidationError(failure.defect)).toBe(true);
		expect(failure.defect).toBe(validationError);

		expect(debugMock).toHaveBeenCalledTimes(1);
		expect(errorMock).not.toHaveBeenCalled();

		const [, loggedExtra] = debugMock.mock.calls[0] ?? [];
		expect(loggedExtra).toBeDefined();
		expect(loggedExtra?.input).toEqual(payload);

		const loggedDefect = loggedExtra?.defect as {
			name: string;
			issues: Array<Record<string, unknown> & { path?: Array<Record<string, unknown>> }>;
		};
		expect(loggedDefect.name).toBe("ValidationError");
		expect(loggedDefect.issues).toHaveLength(2);
		for (const issue of loggedDefect.issues) {
			expect(issue).not.toHaveProperty("input");
			expect(issue.path?.[0]).not.toHaveProperty("input");
		}
		expect(loggedDefect.issues[0]?.path?.[0]).toMatchObject({ key: "level", value: 1 });
		expect(loggedDefect.issues[1]?.path?.[0]).toMatchObject({ key: "gold", value: -50 });
	});

	it("hoists the whole root object for nested field validation errors", () => {
		const payload = { items: [{ name: "" }] };
		const schema = v.object({
			items: v.array(v.object({ name: v.pipe(v.string(), v.minLength(1)) }))
		});

		const issues = validateIssues(schema, payload);
		const validationError = captureValidationError(...issues);
		handleCause(Cause.die(validationError), "logs.forms.saveCharacter");

		const [, loggedExtra] = debugMock.mock.calls[0] ?? [];
		expect(loggedExtra?.input).toEqual(payload);

		const loggedDefect = loggedExtra?.defect as {
			issues: Array<Record<string, unknown> & { path?: Array<Record<string, unknown>> }>;
		};
		expect(loggedDefect.issues[0]).not.toHaveProperty("input");
		for (const segment of loggedDefect.issues[0]?.path ?? []) {
			expect(segment).not.toHaveProperty("input");
		}
	});

	it("omits extra.input when a ValidationError has no input on its issues", () => {
		const validationError = captureValidationError("User is banned");
		handleCause(Cause.die(validationError), "admin.forms.ban");

		const [, loggedExtra] = debugMock.mock.calls[0] ?? [];
		expect(loggedExtra).toBeDefined();
		expect("input" in (loggedExtra ?? {})).toBe(false);
	});

	it("keeps extra.input and strips input from issues and paths for InvalidSchemaError", () => {
		const payload = { level: 1 };
		const schema = v.pipe(
			v.object({ level: v.number() }),
			v.forward(
				v.check((data) => data.level <= 0, "Invalid level"),
				["level"]
			)
		);

		const issues = validateIssues(schema, payload);
		const schemaError = new InvalidSchemaError(payload, "Invalid level", issues);
		handleCause(Cause.fail(schemaError), "logs.forms.saveCharacter");

		expect(debugMock).toHaveBeenCalledTimes(1);
		const [, loggedExtra] = debugMock.mock.calls[0] ?? [];
		expect(loggedExtra?.input).toEqual(payload);

		const loggedIssues = loggedExtra?.issues as Array<Record<string, unknown> & { path?: Array<Record<string, unknown>> }>;
		expect(loggedIssues).toHaveLength(1);
		expect(loggedIssues[0]).not.toHaveProperty("input");
		expect(loggedIssues[0]?.path?.[0]).not.toHaveProperty("input");
		expect(loggedIssues[0]?.path?.[0]).toMatchObject({ key: "level", value: 1 });
	});
});
