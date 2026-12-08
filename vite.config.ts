import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { svelteDevtools } from "@sveltejs/vite-devtools-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import devtoolsJson from "vite-plugin-devtools-json";

const isE2E = process.env.E2E_TEST === "1";

export default defineConfig({
	plugins: [
		tailwindcss(),
		...(!isE2E ? [svelteDevtools()] : []),
		sveltekit({
			// adapter-auto only supports some environments, see https://kit.svelte.dev/docs/adapter-auto for a list.
			// If your environment is not supported or you settled on a specific environment, switch out the adapter.
			// See https://kit.svelte.dev/docs/adapters for more information about adapters.
			adapter: adapter(),
			experimental: {
				remoteFunctions: true,
				forkPreloads: true
			},
			compilerOptions: {
				experimental: {
					async: true
				}
			}
		}),
		...(!isE2E ? [devtoolsJson()] : [])
	],
	server: {
		fs: {
			allow: [".."]
		},
		watch: {
			ignored: ["**/.env", "**/.env.*"]
		},
		forwardConsole: false
	},
	...(!isE2E ? { devtools: { apply: "serve" } } : {})
});
