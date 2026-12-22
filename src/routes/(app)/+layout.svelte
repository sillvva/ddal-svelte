<script lang="ts">
	import { hotkey } from "#lib/attachments.js";
	import AdminMenu from "#lib/components/admin-menu.svelte";
	import CommandTray from "#lib/components/command-tray.svelte";
	import Error from "#lib/components/error.svelte";
	import Footer from "#lib/components/footer.svelte";
	import Link from "#lib/components/link.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import MobileNav from "#lib/components/mobile-nav.svelte";
	import Settings from "#lib/components/settings.svelte";
	import { BLANK_CHARACTER } from "#lib/constants.js";
	import { logDraftMemory } from "#lib/log-draft.svelte.js";
	import * as API from "#lib/remote/index.js";
	import { getGlobal } from "#lib/stores.svelte.js";
	import { formatDate, parseEffectResult } from "#lib/util.js";
	import { afterNavigate, goto } from "$app/navigation";
	import { navigating, page } from "$app/state";
	import { wait } from "@sillvva/utils";
	import { onMount } from "svelte";
	import { fade } from "svelte/transition";

	let { children } = $props();

	const global = getGlobal();
	const { user } = $derived(await API.app.queries.request());

	let settingsOpen = $state.raw(false);
	let loadingImage = $state.raw(true);

	afterNavigate(({ shallow }) => {
		if (shallow) return;

		global.pageLoader = false;
	});

	async function closeModal() {
		do {
			history.back();
			await wait(10);
		} while (page.state.modal);
	}

	onMount(() => {
		logDraftMemory().load();
		const hasCookie = document.cookie.includes("session-token");
		if (!user && hasCookie) location.reload();
	});
</script>

{#if global.pageLoader || navigating.type}
	<div
		class="fixed inset-0 z-40 flex items-center justify-center bg-black/50"
		in:fade={{ duration: 100, delay: 0 }}
		out:fade={{ duration: 200 }}
	>
		<span class="loading w-16 loading-spinner text-secondary"></span>
	</div>
{/if}

<div class="relative flex min-h-dvh flex-col">
	<header
		class="sticky top-0 z-20 w-full border-b border-base-300 bg-base-100/50 backdrop-blur-sm transition-all"
		style:view-transition-name="header"
	>
		<nav
			class="relative z-10 flex items-center gap-3 p-4 data-[maxwidth=container]:container data-[maxwidth=container]:mx-auto data-[maxwidth=container]:max-w-5xl"
			data-maxwidth={global.app.settings.maxwidth}
		>
			<div class="inline max-w-10 shrink-0 grow md:hidden"></div>
			<div class="inline max-w-10 shrink-0 grow md:hidden"></div>

			<Link href={user ? "characters" : ""} class="flex flex-1 items-center justify-center gap-1 md:flex-none">
				<img
					src="/images/{global.app.settings.mode === 'dark' ? 'dragon' : 'dragon-dark'}.webp"
					alt="Dragon"
					class="hidden size-10 xs:block"
				/>
				<h1 class="flex min-w-fit flex-col text-center font-draconis">
					<div class="text-base leading-4 text-base-content">Adventurers League</div>
					<div class="text-3xl leading-7">Log Sheet</div>
				</h1>
			</Link>
			{#if user}
				<Link href="characters" class="ml-8 p-2 max-md:hidden">Character Logs</Link>
				<Link href="dm-logs" class="p-2 max-md:hidden">DM Logs</Link>
				<Link href="dms" class="p-2 max-md:hidden">DMs</Link>
				<Link href="drafts" class="p-2 max-md:hidden">Drafts</Link>
			{/if}
			<div class="flex-1 max-md:hidden"></div>
			<div class={["flex items-center", user?.role === "admin" ? "gap-2" : "gap-4"]}>
				{#if user}
					<CommandTray />

					{#if user.role === "admin"}
						<AdminMenu id="admin-menu" class="btn mr-1 btn-ghost p-2 max-md:hidden">
							<span class="iconify size-6 mdi--administrator"></span>
						</AdminMenu>
					{/if}

					<!-- Avatar -->
					<div class="hidden items-center print:flex">
						{user.name}
					</div>
					<div class="avatar flex h-full min-w-fit items-center">
						<button
							class="relative h-9 w-9 cursor-pointer overflow-hidden rounded-full ring-3 ring-primary ring-offset-2 ring-offset-base-100 lg:h-11 lg:w-11"
							tabindex="0"
							onclick={() => (settingsOpen = true)}
						>
							<img
								src={user.image || ""}
								alt={user.name}
								class="rounded-full object-cover object-center"
								onerror={async (e) => {
									if (!user) return;
									const img = e.currentTarget as HTMLImageElement;
									img.onerror = null;
									img.src = BLANK_CHARACTER;

									const result = await API.auth.actions.updateUser({ image: BLANK_CHARACTER });
									const parsed = await parseEffectResult(result);
									if (parsed) await API.app.queries.request().refresh();
								}}
							/>
						</button>
					</div>
				{:else}
					<Link
						href={`?redirect=${encodeURIComponent(`${page.url.pathname}${page.url.search}`)}`}
						class="btn btn-ghost max-md:px-0"
					>
						<span class="iconify size-6 mdi--log-in"></span>
						Sign In
					</Link>
				{/if}
			</div>
		</nav>
	</header>
	<main
		class="relative z-10 flex flex-1 flex-col gap-4 p-4 *:w-full data-[maxwidth=container]:container data-[maxwidth=container]:mx-auto data-[maxwidth=container]:max-w-5xl"
		data-maxwidth={global.app.settings.maxwidth}
	>
		<svelte:boundary>
			{#snippet failed(error)}
				<Error {error} boundary="layout" />
			{/snippet}

			{@render children()}
		</svelte:boundary>
	</main>
	<Footer />
	<MobileNav />
	<Settings bind:open={settingsOpen} />
</div>

<dialog
	class="modal bg-base-300/75!"
	open={!!page.state.modal || undefined}
	aria-labelledby="modal-title"
	aria-describedby="modal-content"
	{@attach hotkey([
		[
			"Escape",
			() => {
				if (page.state.modal) closeModal();
			}
		]
	])}
>
	{#if page.state.modal}
		{#if page.state.modal.type === "text"}
			<div
				class="relative modal-box cursor-default bg-base-100 drop-shadow-lg"
				style:max-width={page.state.modal.maxWidth}
				style:max-height={page.state.modal.maxHeight}
			>
				<button class="btn absolute top-2 right-2 btn-circle btn-ghost btn-sm" onclick={closeModal} aria-label="Close">
					<span class="iconify mdi--close"></span>
				</button>
				<div class="flex flex-col gap-2">
					<h3 id="modal-title" class="cursor-text text-lg font-bold text-base-content">
						{#if page.state.modal.goto}
							<a
								class="flex items-center gap-2 text-secondary"
								href={page.state.modal.goto}
								onclick={async (e) => {
									e.preventDefault();
									const { href } = e.currentTarget;
									await closeModal();
									try {
										await goto(href);
									} catch {
										window.location.href = href;
									}
								}}
							>
								{page.state.modal.name}
								<span class="iconify mdi--magnify"></span>
							</a>
						{:else}
							{page.state.modal.name}
						{/if}
					</h3>
					{#if page.state.modal.date}
						<p class="text-xs">{formatDate(page.state.modal.date, global.app.settings.timezone)}</p>
					{/if}
					<Markdown
						id="modal-content"
						content={page.state.modal.description}
						class="sm:text-md cursor-text text-sm whitespace-pre-wrap"
					/>
				</div>
			</div>
		{/if}

		{#if page.state.modal.type === "image"}
			<div class="modal-box glass">
				{#if loadingImage}
					<div class="flex h-40 flex-col items-center justify-center rounded-lg">
						<span class="loading w-16 loading-spinner text-secondary"></span>
					</div>
				{/if}

				<a href={page.state.modal.imageUrl} target="_blank" rel="noreferrer noopener">
					<img
						src={page.state.modal.imageUrl}
						alt={page.state.modal.name}
						class="relative max-h-dvh w-full max-w-(--breakpoint-xs)"
						id="modal-content"
						onloadstart={() => (loadingImage = true)}
						onload={() => (loadingImage = false)}
					/>
				</a>
			</div>
		{/if}

		<button class="modal-backdrop" onclick={closeModal} aria-label="Close">✕</button>
	{/if}
</dialog>
