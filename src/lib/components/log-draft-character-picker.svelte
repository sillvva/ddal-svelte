<script lang="ts">
	import Link from "#lib/components/link.svelte";
	import { characterNewLogFromDraftQuery } from "#lib/log-draft.js";
	import type { CharacterId } from "#lib/schemas.js";
	import type { FullCharacterData } from "#lib/server/effect/services/characters.js";
	import { getGlobal } from "#lib/stores.svelte.js";
	import { goto } from "$app/navigation";
	import { resolve } from "$app/paths";
	import { flushSync } from "svelte";

	interface Props {
		characters: FullCharacterData[];
	}

	let { characters }: Props = $props();

	const global = getGlobal();

	const sorted = $derived(characters.toSorted((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })));

	let chosenId = $state<CharacterId | "">("");

	const selectedId = $derived.by(() => {
		const candidates = [chosenId, global.app.logDraft.characterId];
		for (const id of candidates) {
			if (id && sorted.some((character) => character.id === id)) return id;
		}
		return sorted[0]?.id ?? "";
	});

	const selected = $derived(sorted.find((character) => character.id === selectedId));
	const targetPath = $derived(
		selected
			? resolve(`/(app)/characters/[characterId=CharacterId]/log/[logId=LogId]${characterNewLogFromDraftQuery(selected)}`, {
					characterId: selected.id,
					logId: "new"
				})
			: null
	);

	function remember() {
		if (!selectedId) return;
		global.app.logDraft.characterId = selectedId;
		// The app cookie is written by an effect. Flush it before the page navigates away.
		flushSync();
	}
</script>

{#if !characters.length}
	<p>
		<Link href="characters/new/edit" class="link link-primary">Create a character</Link>
		to start a log from this draft.
	</p>
{:else}
	<form
		class="flex flex-col gap-3 rounded-lg border border-base-300 bg-base-200 p-4"
		onsubmit={(event) => {
			event.preventDefault();
			remember();
			if (targetPath) goto(targetPath);
		}}
	>
		<label class="form-control w-full gap-1">
			<span class="label-text font-semibold">Character</span>
			<select
				class="select-bordered select w-full max-sm:text-base"
				bind:value={() => selectedId, (id) => (chosenId = id)}
				required
				aria-label="Character"
			>
				{#each sorted as character (character.id)}
					<option value={character.id}>
						{character.name}
						{#if character.totalLevel}(level {character.totalLevel}){/if}
					</option>
				{/each}
			</select>
		</label>
		<p class="text-sm text-base-content/70">
			Opens that character&apos;s new log form with this draft filled in. Nothing is saved until you save the log.
		</p>
		<button type="submit" class="btn w-fit btn-primary btn-sm" disabled={!targetPath}>Start new log with draft</button>
	</form>
{/if}
