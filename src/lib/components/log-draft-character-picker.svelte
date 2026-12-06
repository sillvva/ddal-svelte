<script lang="ts">
	import Link from "#lib/components/link.svelte";
	import type { FullCharacterData } from "#lib/server/effect/services/characters.js";
	import { getGlobal } from "#lib/stores.svelte.js";
	import { goto } from "$app/navigation";
	import { resolve } from "$app/paths";

	interface Props {
		characters: FullCharacterData[];
	}

	let { characters }: Props = $props();

	const global = getGlobal();

	const sorted = $derived(characters.toSorted((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })));

	let selected = $derived(global.app.logDraft.characterId ?? sorted[0]?.id);
	const targetPath = $derived(
		selected
			? resolve("/(app)/characters/[characterId=CharacterId]/log/[logId=LogId]?fromDraft=1", {
					characterId: selected,
					logId: "new"
				})
			: null
	);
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
			if (targetPath) goto(targetPath);
		}}
	>
		<label class="form-control w-full gap-1">
			<span class="label-text font-semibold">Character</span>
			<select
				class="select-bordered select w-full max-sm:text-base"
				bind:value={() => selected, (val) => (global.app.logDraft.characterId = val)}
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
