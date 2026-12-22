<script lang="ts">
	import Debug from "#lib/components/debug.svelte";
	import Head from "#lib/components/head.svelte";
	import LoadingPanel from "#lib/components/loading-panel.svelte";
	import NavMenu from "#lib/components/nav-menu.svelte";
	import { successToast } from "#lib/factories.svelte.js";
	import { getItemRange, getPaginationRange } from "#lib/pagination.js";
	import * as API from "#lib/remote/index.js";
	import { getGlobal } from "#lib/stores.svelte.js";
	import { formatDate, getRelativeTime, parseEffectResult } from "#lib/util.js";
	import { goto } from "$app/navigation";
	import { debounce } from "@sillvva/utils";
	import { queryParameters, ssp } from "sveltekit-search-params";

	const params = queryParameters(
		{
			s: ssp.string(),
			p: ssp.number()
		},
		{
			showDefaults: false
		}
	);

	const baseSearch = $derived(await API.admin.queries.getBaseSearch());
	const searchQuery = $derived(params.s ?? "");
	const currentPage = $derived(params.p !== null && Number.isFinite(params.p) && params.p >= 1 ? Math.floor(params.p) : 1);
	const logsQueryArgs = $derived({ search: searchQuery || baseSearch.query, page: currentPage });
	const logsQuery = $derived(API.admin.queries.getAppLogs(logsQueryArgs));

	$effect(() => {
		const serverPage = logsQuery.current?.pagination.page;
		if (!logsQuery.loading && serverPage !== undefined && serverPage !== currentPage) {
			params.p = serverPage > 1 ? serverPage : null;
			void API.admin.queries.getAppLogs({ search: searchQuery, page: serverPage }).refresh();
		}
	});

	let debouncing = $state.raw(false);
	const debouncedSearch = debounce((query: string) => {
		const nextSearch = query.trim() || null;
		if (params.s !== nextSearch) {
			params.s = nextSearch;
			params.p = null;
		}
		debouncing = false;
	}, 400);

	function goToPage(page: number) {
		if (page === currentPage) return;
		params.p = page > 1 ? page : null;
		window.scrollTo({ top: 0, behavior: "smooth" });
	}

	const global = getGlobal();

	let logSearchReference = $state.raw("");

	async function openLogSearchReference() {
		if (!logSearchReference) {
			logSearchReference = await fetch("/log-search-reference.md").then((res) => res.text());
		}

		goto("", {
			shallow: true,
			state: {
				modal: {
					type: "text",
					name: "Log Search Reference",
					description: logSearchReference,
					width: "64rem",
					maxWidth: "60vw",
					maxHeight: "80vh"
				}
			}
		});
	}
</script>

<svelte:boundary>
	<Head title="App Logs" />

	<NavMenu base crumbs={[{ title: "Logs", href: "admin/logs" }]} />

	<section class="flex flex-col gap-1">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<div class="flex w-full gap-2 sm:max-w-md md:max-w-md">
				<search class="flex flex-1">
					<div class="join flex flex-1 items-center rounded-lg focus-within:outline-2 focus-within:outline-primary">
						<input
							type="text"
							id="log-search"
							value={params.s ?? ""}
							oninput={(e) => {
								debouncing = true;
								debouncedSearch.call(e.currentTarget.value);
							}}
							class="input join-item flex-1 max-sm:rounded-r-lg sm:input-sm"
							aria-label="Search"
							placeholder={baseSearch.query ?? ""}
						/>
						<div class="tooltip max-sm:hidden" data-tip="Log Search Reference">
							<button
								class="btn join-item border border-base-content/20 sm:btn-sm"
								aria-label="Log Search Reference"
								onclick={openLogSearchReference}
							>
								<span class="iconify size-6 mdi--help-circle sm:size-4"></span>
							</button>
						</div>
					</div>
				</search>
			</div>
			{#if logsQuery.current && !logsQuery.loading && !debouncing}
				{const { page, pageSize, total } = $derived(logsQuery.current.pagination)}
				{const range = $derived(getItemRange(page, pageSize, total))}
				<span class="badge bg-base-300 badge-lg text-base-content" data-testid="logs-count">
					{#if total > 0}
						Showing {range.start}–{range.end} of {total} {total === 1 ? "log" : "logs"}
					{:else}
						0 logs
					{/if}
				</span>
			{/if}
		</div>
		{#if logsQuery.current?.metadata?.hasErrors}
			{#each logsQuery.current.metadata.errors as error, i (i)}
				<div class="mt-1 alert w-fit rounded-lg py-1 alert-error">
					<span class="iconify size-6 mdi--alert-circle"></span>
					{error.message} at position {error.position}: <kbd>{error.value}</kbd>
				</div>
			{/each}
		{:else}
			<div class="label text-xs whitespace-normal">
				Valid keys: {baseSearch.validKeys.join(", ")}
			</div>
		{/if}
	</section>

	{#if logsQuery.loading || !logsQuery.current || debouncing}
		<LoadingPanel />
	{:else if logsQuery.current.logs.length}
		{const pagination = $derived(logsQuery.current.pagination)}
		<section class="overflow-x-auto rounded-lg">
			<table class="table w-full bg-base-200 leading-5 max-sm:border-separate max-sm:border-spacing-y-2">
				<thead class="max-sm:hidden">
					<tr class="bg-base-300 text-base-content/70">
						<td>Label</td>
						<td class="text-center max-sm:hidden">Level</td>
						<td class="max-sm:hidden">Timestamp</td>
						<td class="w-0 max-xs:hidden"></td>
					</tr>
				</thead>
				{#each logsQuery.current.logs as log (log.id)}
					{#snippet actions()}
						<div class="sm:tooltip sm:tooltip-left" data-tip="Toggle details">
							<button
								class="btn btn-primary btn-sm"
								aria-label="Toggle details"
								onclick={() => {
									const row = document.querySelector(`tbody:has(tr[data-id="${log.id}"])`) as HTMLTableRowElement | null;
									if (row) row.dataset.details = row.dataset.details === "true" ? "false" : "true";
								}}
							>
								<span class="iconify mdi--eye"></span>
							</button>
						</div>
						<div class="sm:tooltip sm:tooltip-left" data-tip="Delete log">
							<button
								class="btn btn-error btn-sm"
								aria-label="Delete log"
								onclick={async () => {
									const result = await API.admin.actions.deleteAppLog(log.id).updates(
										API.admin.queries.getAppLogs(logsQueryArgs).withOverride((data) => {
											const logs = data.logs.filter((l) => l.id !== log.id);
											const total = Math.max(0, data.pagination.total - 1);
											const totalPages = Math.max(1, Math.ceil(total / data.pagination.pageSize));
											return {
												...data,
												logs,
												pagination: {
													...data.pagination,
													total,
													totalPages
												}
											};
										})
									);
									const parsed = await parseEffectResult(result);
									if (parsed) successToast("Log deleted");
								}}
							>
								<span class="iconify mdi--delete"></span>
							</button>
						</div>
					{/snippet}
					<tbody
						class={[
							"group scroll-mt-16 border-t border-neutral-500/20 first:border-0 data-[deleting=true]:hidden data-[details=true]:bg-base-200 data-[details=true]:opacity-100",
							Date.now() - log.timestamp.getTime() > 24 * 60 * 60 * 1000 &&
								"bg-base-100/50 opacity-60 hover:bg-base-200 hover:opacity-100"
						]}
						data-details={false}
					>
						<tr class="border-0">
							<td>
								<div class="flex flex-col gap-1">
									<div>
										<span
											class="badge data-[level=debug]:bg-neutral data-[level=debug]:text-neutral-content data-[level=error]:bg-error data-[level=error]:text-error-content data-[level=info]:bg-info data-[level=info]:text-info-content data-[level=warn]:bg-warning data-[level=warn]:text-warning-content sm:hidden"
											data-level={log.level.toLowerCase()}
										>
											{log.level}
										</span>
										{log.message}
									</div>
									<div class="flex items-center justify-between">
										<div class="text-base-content/60">
											Triggered
											<span class="text-base-content group-data-[details=true]:hidden sm:hidden">
												{getRelativeTime(log.timestamp)}
											</span>
											<span class="hidden flex-1 text-base-content/60 max-sm:group-data-[details=true]:block">
												{formatDate(new Date(log.timestamp), global.app.settings.timezone)}
											</span>
											by
											<span class="text-base-content">{log.annotations.username || "Unknown"}</span>
										</div>
										<div class="flex gap-2 xs:hidden">
											{@render actions()}
										</div>
									</div>
								</div>
							</td>
							<td class="text-center max-sm:hidden" data-level={log.level.toLowerCase()}>
								<span
									class="badge data-[level=debug]:text-neutral-content data-[level=debug]:badge-neutral data-[level=error]:text-error-content data-[level=error]:badge-error data-[level=info]:text-info-content data-[level=info]:badge-info data-[level=warn]:text-warning-content data-[level=warn]:badge-warning"
									data-level={log.level.toLowerCase()}
								>
									{log.level}
								</span>
							</td>
							<td class="whitespace-nowrap max-sm:hidden sm:group-data-[details=true]:hidden">
								<span class="sm:tooltip" data-tip={formatDate(new Date(log.timestamp), global.app.settings.timezone)}>
									{getRelativeTime(log.timestamp)}
								</span>
							</td>
							<td class="hidden sm:group-data-[details=true]:table-cell">
								{formatDate(new Date(log.timestamp), global.app.settings.timezone)}
							</td>
							<td class="max-xs:hidden">
								<div class="flex justify-end gap-2">
									{@render actions()}
								</div>
							</td>
						</tr>
						<tr data-id={log.id} data-details={false} class="hidden group-data-[details=true]:table-row">
							<td colspan="4">
								<div class="grid grid-cols-1 gap-4">
									{#if log.stack}
										<div class="rounded-lg bg-base-100 p-6">
											<h3 class="mb-2 text-lg font-bold">Stack</h3>
											<pre class="overflow-x-scroll">{log.stack}</pre>
										</div>
									{/if}
									<Debug title="Annotations" data={log.annotations} />
								</div>
							</td>
						</tr>
					</tbody>
				{/each}
			</table>
		</section>
		{#if pagination.totalPages > 1}
			<nav class="mt-2 flex items-center justify-center" aria-label="Pagination">
				<div class="join">
					<button
						type="button"
						class="btn join-item btn-sm"
						aria-label="Previous page"
						disabled={pagination.page <= 1}
						onclick={() => goToPage(pagination.page - 1)}
					>
						<span class="iconify size-4 mdi--chevron-left"></span>
					</button>
					{#each getPaginationRange(pagination.page, pagination.totalPages) as item, i (typeof item === "number" ? item : `ellipsis-${i}`)}
						{#if item === "ellipsis"}
							<span class="btn btn-disabled join-item btn-sm" aria-hidden="true">…</span>
						{:else}
							<button
								type="button"
								class={["btn join-item btn-sm", item === pagination.page && "btn-primary"]}
								aria-label="Page {item}"
								aria-current={item === pagination.page ? "page" : undefined}
								onclick={() => goToPage(item)}
							>
								{item}
							</button>
						{/if}
					{/each}
					<button
						type="button"
						class="btn join-item btn-sm"
						aria-label="Next page"
						disabled={pagination.page >= pagination.totalPages}
						onclick={() => goToPage(pagination.page + 1)}
					>
						<span class="iconify size-4 mdi--chevron-right"></span>
					</button>
				</div>
			</nav>
		{/if}
	{:else}
		<section class="flex h-40 flex-col items-center justify-center rounded-lg bg-base-200">
			<div class="text-lg text-base-content/60">No logs found</div>
		</section>
	{/if}
</svelte:boundary>
