<script lang="ts">
	import { hotkey } from "#lib/attachments.js";
	import type { DndBeyondImport } from "#lib/dndbeyond.js";
	import { parseDndBeyondCharacterId } from "#lib/dndbeyond.js";
	import { unknownErrorToast } from "#lib/factories.svelte.js";
	import * as API from "#lib/remote/index.js";
	import { parseEffectResult } from "#lib/util.js";

	interface Props {
		/**
		 * `new` is a modal that asks for a URL. `edit` is a Refresh button that reads the
		 * Character Sheet URL field and is hidden unless that value is a D&D Beyond character link.
		 */
		mode: "new" | "edit";
		/** Current Character Sheet URL value. Used by `edit` mode. */
		sheetUrl?: string;
		/** Whether the `new` modal is open. */
		open?: boolean;
		/** Called with the fetched fields. The parent decides how to fill the form. */
		onpopulate: (data: DndBeyondImport) => void;
	}

	let { mode, open = $bindable(false), sheetUrl = "", onpopulate }: Props = $props();

	let url = $state.raw("");
	let loading = $state.raw(false);
	let cooldown = $state.raw(false);

	const editable = $derived(mode === "edit" && parseDndBeyondCharacterId(sheetUrl) !== null);
	const typedValid = $derived(parseDndBeyondCharacterId(url) !== null);

	async function populate(value: string) {
		if (loading || cooldown) return false;
		loading = true;
		try {
			const result = await API.characters.actions.populateFromDndBeyond({ url: value });
			const data = await parseEffectResult(result);
			if (!data) return false;
			onpopulate(data);
			return true;
		} catch (error) {
			unknownErrorToast(error);
			return false;
		} finally {
			loading = false;
			// Brief pause so the button can't be hammered. The server enforces the real limit.
			cooldown = true;
			setTimeout(() => (cooldown = false), 3000);
		}
	}

	function close() {
		if (loading) return;
		open = false;
		url = "";
	}

	async function submitNew() {
		if (!typedValid) return;
		if (await populate(url)) {
			open = false;
			url = "";
		}
	}
</script>

{#if mode === "new"}
	<dialog
		class="modal bg-base-300/50!"
		open={open || undefined}
		aria-labelledby="dndbeyond-title"
		{@attach hotkey([
			[
				"Escape",
				() => {
					if (open) close();
				}
			]
		])}
	>
		{#if open}
			<div
				class="relative modal-box w-full max-w-lg cursor-default bg-base-100 drop-shadow-lg max-sm:max-w-[calc(100vw-1rem)] max-sm:p-4"
			>
				<button type="button" class="btn absolute top-3 right-3 btn-circle btn-ghost btn-sm" onclick={close} aria-label="Close">
					<span class="iconify size-5 mdi--close"></span>
				</button>
				<div class="flex flex-col gap-4">
					<div class="flex flex-col gap-1 pr-8">
						<h3 id="dndbeyond-title" class="text-lg font-bold">Populate from D&amp;D Beyond</h3>
						<p class="text-sm text-base-content/75">
							Fills in the name, species, class, portrait, and sheet URL. The character's sharing must be set to Public. Nothing
							is saved until you save the character.
						</p>
					</div>
					<div class="flex flex-col gap-1">
						<label for="dndbeyond-url" class="fieldset-legend">Character URL or ID</label>
						<!-- svelte-ignore a11y_autofocus -->
						<input
							id="dndbeyond-url"
							type="text"
							class="input w-full max-sm:text-base"
							placeholder="https://www.dndbeyond.com/characters/[ID]"
							autocomplete="off"
							autofocus
							bind:value={url}
							disabled={loading}
							onkeydown={(event) => {
								if (event.key !== "Enter") return;
								event.preventDefault();
								void submitNew();
							}}
						/>
					</div>
					<div class="flex justify-end gap-2">
						<button type="button" class="btn" disabled={loading} onclick={close}>Cancel</button>
						<button type="button" class="btn btn-primary" disabled={loading || cooldown || !typedValid} onclick={submitNew}>
							{#if loading}
								<span class="loading loading-sm loading-spinner"></span>
							{:else}
								<span class="iconify mdi--download"></span>
							{/if}
							Populate
						</button>
					</div>
				</div>
			</div>
		{/if}
	</dialog>
{:else if editable}
	<button
		type="button"
		class="btn join-item shrink-0"
		disabled={loading || cooldown}
		title="Pull the latest name, species, class, and portrait from D&D Beyond"
		onclick={() => populate(sheetUrl)}
	>
		{#if loading}
			<span class="loading loading-sm loading-spinner"></span>
		{:else}
			<span class="iconify mdi--refresh"></span>
		{/if}
		Refresh
	</button>
{/if}
