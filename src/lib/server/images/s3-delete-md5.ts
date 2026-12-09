import type { S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";

interface HttpRequestLike {
	headers: Record<string, string>;
	body?: unknown;
}

function isHttpRequestLike(value: unknown): value is HttpRequestLike {
	return (
		typeof value === "object" &&
		value !== null &&
		"headers" in value &&
		typeof value.headers === "object" &&
		value.headers !== null
	);
}

/**
 * AWS SDK v3 sends `x-amz-checksum-crc32` instead of `Content-MD5` for `DeleteObjects` when
 * `requestChecksumCalculation` is `"WHEN_REQUIRED"`, which MinIO (used in E2E CI) rejects with
 * `MissingContentMD5`. Computing `Content-MD5` before request signing satisfies MinIO, R2, and S3.
 */
export function addDeleteObjectsContentMd5(client: S3Client): S3Client {
	client.middlewareStack.add(
		(next, context) => async (args) => {
			if (context.commandName === "DeleteObjectsCommand" && isHttpRequestLike(args.request)) {
				const { body, headers } = args.request;
				if (typeof body === "string" || body instanceof Uint8Array) {
					const md5 = createHash("md5").update(body).digest("base64");
					headers["content-md5"] = md5;
					delete headers["x-amz-checksum-crc32"];
					delete headers["x-amz-sdk-checksum-algorithm"];
				}
			}
			return next(args);
		},
		{
			step: "build",
			priority: "low",
			name: "addDeleteObjectsContentMd5",
			override: true
		}
	);
	return client;
}
