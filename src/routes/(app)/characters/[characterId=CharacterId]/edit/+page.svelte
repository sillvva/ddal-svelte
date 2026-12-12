<script lang="ts">
	import Error from "#lib/components/error.svelte";
	import Combobox from "#lib/components/forms/combobox.svelte";
	import Control from "#lib/components/forms/control.svelte";
	import DndBeyondPopulate from "#lib/components/forms/dndbeyond-populate.svelte";
	import ImageUpload from "#lib/components/forms/image-upload.svelte";
	import Input from "#lib/components/forms/input.svelte";
	import RemoteForm from "#lib/components/forms/remote-form.svelte";
	import Submit from "#lib/components/forms/submit.svelte";
	import Head from "#lib/components/head.svelte";
	import NavMenu from "#lib/components/nav-menu.svelte";
	import { parseDndBeyondCharacterId, type DndBeyondImport } from "#lib/dndbeyond.js";
	import { proxify, successToast } from "#lib/factories.svelte.js";
	import * as API from "#lib/remote/index.js";
	import { getGlobal } from "#lib/stores.svelte.js";

	let { params } = $props();

	const global = getGlobal();

	const character = $derived(await API.characters.forms.get({ param: params.characterId }));
	const initialErrors = $derived(params.characterId !== "new");

	let data = $derived(proxify(character));
	let imageUploadPending = $state(false);
	let populateOpen = $state(false);

	type ImportedField = "name" | "race" | "class" | "imageUrl";
	/** Fields changed by the last D&D Beyond refresh, highlighted for review. */
	let updated = $state<Partial<Record<ImportedField, true>>>({});

	type FieldLike = { value(): unknown; set(value: string): void };

	function populate(fields: Record<ImportedField | "characterSheetUrl", FieldLike>, imported: DndBeyondImport) {
		const isNew = params.characterId === "new";

		if (isNew) {
			// Nothing to compare against. Fill everything and leave Campaign for the user.
			fields.name.set(imported.name);
			fields.race.set(imported.race);
			fields.class.set(imported.class);
			fields.characterSheetUrl.set(imported.characterSheetUrl);
			fields.imageUrl.set(imported.imageUrl);
			return;
		}

		// Edit: only touch what differs, and keep the current portrait when D&D Beyond has none.
		const next: Record<ImportedField, string> = {
			name: imported.name,
			race: imported.race,
			class: imported.class,
			imageUrl: imported.imageUrl
		};
		const changed: Partial<Record<ImportedField, true>> = {};
		for (const key of Object.keys(next) as ImportedField[]) {
			const current = String(fields[key].value() ?? "");
			if (key === "imageUrl" && !next[key]) continue;
			if (current !== next[key]) {
				changed[key] = true;
				fields[key].set(next[key]);
			}
		}
		updated = changed;
		if (Object.keys(changed).length) successToast("Review the highlighted fields, then save to keep the changes.");
		else successToast("Already up to date with D&D Beyond.");
	}

	const highlight = "[&_.input]:border-warning [&_.input]:bg-warning/10";
</script>

<Head title={params.characterId === "new" ? "New Character" : `Edit ${character.name}`} />

{#snippet populateMenu()}
	<li role="menuitem">
		<button onclick={() => (populateOpen = true)}> Import from D&D Beyond </button>
	</li>
{/snippet}

<NavMenu
	crumbs={[
		{ title: "Characters", href: "characters" },
		// excluded for new character, due to empty name
		{ title: character.name, href: "/(app)/characters/[characterId=CharacterId]", params: { characterId: character.id } },
		{
			title: params.characterId === "new" ? "New Character" : "Edit",
			href: "/(app)/characters/[characterId=CharacterId]/edit",
			params: { characterId: character.id }
		}
	]}
	menu={params.characterId === "new" ? populateMenu : undefined}
/>

<svelte:boundary>
	{#snippet failed(error)}<Error {error} boundary="edit-character" />{/snippet}
	<RemoteForm form={API.characters.forms.save} {data} {initialErrors}>
		{#snippet children(ctx)}
			{const { form } = $derived(ctx)}
			<Input field={form.fields.id} type="hidden" />
			{#if params.characterId === "new"}
				<DndBeyondPopulate mode="new" bind:open={populateOpen} onpopulate={(imported) => populate(form.fields, imported)} />
			{/if}
			<Control class={["col-span-12 sm:col-span-6", updated.name !== undefined && highlight]}>
				<Input field={form.fields.name} label="Character Name" required />
			</Control>
			<Control class="col-span-12 sm:col-span-6">
				<Combobox
					inputField={form.fields.campaign}
					label="Campaign"
					allowCustom
					clearable
					required
					values={[
						{ value: "Forgotten Realms" },
						{ value: "Eberron" },
						{ value: "Dragonlance" },
						{ value: "Ravenloft" },
						{ value: "Critical Role" }
					]}
				/>
			</Control>
			<Control class={["col-span-12 sm:col-span-6", updated.race !== undefined && highlight]}>
				<Input field={form.fields.race} label="Species" required />
			</Control>
			<Control class={["col-span-12 sm:col-span-6", updated.class !== undefined && highlight]}>
				<Input field={form.fields.class} label="Class" required />
			</Control>
			<Control class="col-span-12">
				<Input
					field={form.fields.characterSheetUrl}
					type="url"
					label="Character Sheet URL"
					class="flex-1"
					placeholder="https://dndbeyond.com/characters/1234567890"
					description={parseDndBeyondCharacterId(form.fields.characterSheetUrl.value())
						? "Click Refresh to pull the latest name, species, class, and portrait from D&D Beyond"
						: undefined}
				>
					{#snippet join()}
						<DndBeyondPopulate
							mode="edit"
							sheetUrl={form.fields.characterSheetUrl.value()}
							onpopulate={(imported) => populate(form.fields, imported)}
						/>
					{/snippet}
				</Input>
			</Control>
			<Control class={["col-span-12", updated.imageUrl !== undefined && "rounded-lg outline-2 outline-offset-2 outline-warning"]}>
				{#key data.id}
					<ImageUpload
						purpose="character"
						field={form.fields.imageUrl}
						characterId={data.id}
						savedUrl={data.imageUrl}
						onpending={(pending) => {
							imageUploadPending = pending;
						}}
					/>
				{/key}
			</Control>
			{#if params.characterId === "new"}
				<Control class="col-span-12">
					<span class="fieldset-legend">
						<span>Options</span>
					</span>
				</Control>
			{/if}
			{#if params.characterId === "new"}
				<Control class="col-span-12 sm:col-span-6">
					<Input
						field={form.fields.firstLog}
						type="checkbox"
						label="Create Starting Log"
						onchange={() => {
							global.app.characters.firstLog = data.firstLog;
						}}
					/>
				</Control>
			{/if}
			<div class="col-span-12 mt-8 mb-4 flex justify-center">
				<Submit form={ctx} disabled={imageUploadPending}>Save Character</Submit>
			</div>
		{/snippet}
	</RemoteForm>
</svelte:boundary>
