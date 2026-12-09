import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addDeleteObjectsContentMd5 } from "./s3-delete-md5";

function createRecordingClient() {
	let captured: { headers: Record<string, string>; body: unknown } | null = null;
	const client = addDeleteObjectsContentMd5(
		new S3Client({
			region: "auto",
			endpoint: "http://127.0.0.1:9000",
			credentials: { accessKeyId: "e2eaccess", secretAccessKey: "e2esecretkey123" },
			requestChecksumCalculation: "WHEN_REQUIRED",
			responseChecksumValidation: "WHEN_REQUIRED",
			requestHandler: {
				handle: async (req: { headers: Record<string, string>; body?: unknown }) => {
					captured = { headers: { ...req.headers }, body: req.body };
					throw new Error("STOP");
				}
			}
		})
	);
	return { client, getCaptured: () => captured };
}

describe("addDeleteObjectsContentMd5", () => {
	it("sets a signed Content-MD5 header and strips CRC32 headers on DeleteObjectsCommand", async () => {
		const { client, getCaptured } = createRecordingClient();
		await client
			.send(new DeleteObjectsCommand({ Bucket: "e2e", Delete: { Objects: [{ Key: "users/a/avatar/b.webp" }], Quiet: false } }))
			.catch(() => {});

		const req = getCaptured();
		expect(req).not.toBeNull();
		expect(typeof req?.body).toBe("string");

		const expectedMd5 = createHash("md5")
			.update(req?.body as string)
			.digest("base64");
		expect(req?.headers["content-md5"]).toBe(expectedMd5);
		expect(req?.headers["x-amz-checksum-crc32"]).toBeUndefined();
		expect(req?.headers["x-amz-sdk-checksum-algorithm"]).toBeUndefined();
		expect(req?.headers["authorization"]).toContain("content-md5");
	});

	it("does not add Content-MD5 to other S3 commands", async () => {
		const { client, getCaptured } = createRecordingClient();
		await client.send(new ListObjectsV2Command({ Bucket: "e2e" })).catch(() => {});

		const req = getCaptured();
		expect(req).not.toBeNull();
		expect(req?.headers["content-md5"]).toBeUndefined();
	});
});
