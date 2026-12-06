<script lang="ts" generics="Input extends RemoteFormInput = RemoteFormInput">
	import Debug from "#lib/components/debug.svelte";
	import { configureForm, errorToast, successToast, type GenericForm, type RemoteFormOptions } from "#lib/factories.svelte.js";
	import { dev } from "$app/env";
	import type { RemoteFormInput } from "$app/server";
	import { navigating, page } from "$app/state";
	import { isTupleOfAtLeast } from "@sillvva/utils";
	import { setContext, type Snippet } from "svelte";

	interface Props extends Omit<RemoteFormOptions<Input>, "formEl"> {
		children?: Snippet<[GenericForm<Input>]>;
		/** Replaces the default success toast. `false` skips it, for forms that redirect. */
		successMessage?: string | false;
	}

	let { children, successMessage, ...rest }: Props = $props();

	let formEl: HTMLFormElement | undefined = $state.raw();

	const configured = setContext(
		"configured-form",
		configureForm(() => ({
			...rest,
			formEl,
			navBlockMessage:
				rest.navBlockMessage === null
					? null
					: rest.navBlockMessage || "You have unsaved changes. Are you sure you want to leave?",
			onresult: (ctx) => {
				if (ctx.success && successMessage !== false) {
					const name = typeof ctx.data?.name === "string" ? ctx.data.name : "";
					successToast(successMessage || `${name || "Form"} saved successfully`);
				} else if (ctx.error) {
					errorToast(ctx.error);
				}
				rest.onresult?.(ctx);
			}
		}))
	);

	const { form, attributes, issues, isDirty, isTouched, isSubmitting, result } = $derived(configured());
</script>

<div class="flex flex-col gap-4">
	{#if issues && isTupleOfAtLeast(issues, 1)}
		<div class="alert alert-error shadow-lg">
			<span class="iconify size-6 mdi--alert-circle"></span>
			{issues[0].message}
		</div>
	{/if}

	<form
		{...attributes}
		bind:this={formEl}
		{@attach (node) => {
			node.dataset.hydrated = "";
			return () => delete node.dataset.hydrated;
		}}
	>
		<fieldset
			class="grid grid-cols-12 gap-x-4"
			disabled={isSubmitting || (!!navigating.to && navigating.to.url.pathname !== page.url.pathname)}
		>
			{#if Object.keys(form.fields.value() || {}).length > 0}
				{@render children?.(configured())}
			{/if}
		</fieldset>
	</form>

	{#if dev}
		<Debug
			data={{
				isDirty,
				isTouched,
				data: form.fields.value(),
				result,
				issues: form.fields.allIssues()
			}}
		/>
	{/if}
</div>
