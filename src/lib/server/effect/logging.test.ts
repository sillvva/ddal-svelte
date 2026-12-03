import { Effect, Logger } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { envState, publicEnvState, getRequestEventMock } = vi.hoisted(() => ({
	envState: { dev: true },
	publicEnvState: { LOG_LEVEL: "None" as "None" | "Debug" | "Info" | "Error" },
	getRequestEventMock: vi.fn()
}));

vi.mock("$app/env", () => ({
	get dev() {
		return envState.dev;
	}
}));

vi.mock("$app/env/public", () => ({
	get LOG_LEVEL() {
		return publicEnvState.LOG_LEVEL;
	}
}));

vi.mock("$app/server", () => ({
	getRequestEvent: getRequestEventMock
}));

vi.mock("./services/admin", () => ({
	AdminService: {}
}));

import { AppLog, E2E_LOG_LEVEL_HEADER, resolveLogLevel } from "./logging";

function mockRequestEvent(headers: Record<string, string> = {}) {
	getRequestEventMock.mockReturnValue({
		request: new Request("http://localhost:5173/characters", { headers }),
		locals: {
			user: null,
			session: null,
			routeId: "/(app)/characters",
			params: {}
		}
	});
}

describe("resolveLogLevel", () => {
	beforeEach(() => {
		envState.dev = true;
		publicEnvState.LOG_LEVEL = "None";
		mockRequestEvent();
	});

	it("returns LOG_LEVEL when no override header is present", () => {
		publicEnvState.LOG_LEVEL = "Debug";
		expect(resolveLogLevel()).toBe("Debug");

		publicEnvState.LOG_LEVEL = "None";
		expect(resolveLogLevel()).toBe("None");
	});

	it("honors valid x-e2e-log-level headers in dev mode", () => {
		publicEnvState.LOG_LEVEL = "None";

		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "debug" });
		expect(resolveLogLevel()).toBe("Debug");

		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "INFO" });
		expect(resolveLogLevel()).toBe("Info");

		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: " error " });
		expect(resolveLogLevel()).toBe("Error");

		publicEnvState.LOG_LEVEL = "Debug";
		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "none" });
		expect(resolveLogLevel()).toBe("None");
	});

	it("falls back to LOG_LEVEL for invalid header values", () => {
		publicEnvState.LOG_LEVEL = "Error";
		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "verbose" });
		expect(resolveLogLevel()).toBe("Error");
	});

	it("ignores the header outside dev mode", () => {
		envState.dev = false;
		publicEnvState.LOG_LEVEL = "Error";
		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "none" });
		expect(resolveLogLevel()).toBe("Error");

		publicEnvState.LOG_LEVEL = "None";
		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "debug" });
		expect(resolveLogLevel()).toBe("None");
	});
});

describe("AppLog suppression and opt-in", () => {
	beforeEach(() => {
		envState.dev = true;
		publicEnvState.LOG_LEVEL = "None";
		mockRequestEvent();
	});

	it("suppresses all AppLog calls when resolved level is None", async () => {
		const recorded: string[] = [];
		const captureLogger = Logger.layer([
			Logger.make((options) => {
				recorded.push(String(options.message));
			})
		]);

		publicEnvState.LOG_LEVEL = "Debug";
		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "none" });

		await Effect.runPromise(AppLog.debug("debug msg", undefined, captureLogger));
		await Effect.runPromise(AppLog.info("info msg", undefined, captureLogger));
		await Effect.runPromise(AppLog.error("error msg", undefined, captureLogger));

		expect(recorded).toEqual([]);
	});

	it("logs when a test opts in via x-e2e-log-level even if server LOG_LEVEL is None", async () => {
		const recorded: string[] = [];
		const captureLogger = Logger.layer([
			Logger.make((options) => {
				recorded.push(String(options.message));
			})
		]);

		publicEnvState.LOG_LEVEL = "None";
		mockRequestEvent({ [E2E_LOG_LEVEL_HEADER]: "error" });

		await Effect.runPromise(AppLog.debug("debug msg", undefined, captureLogger));
		await Effect.runPromise(AppLog.info("info msg", undefined, captureLogger));
		await Effect.runPromise(AppLog.error("error msg", undefined, captureLogger));

		expect(recorded).toEqual(["error msg"]);
	});
});
