<script lang="ts">
	import { hotkey } from "#lib/attachments.js";
	import MarkdownInput from "#lib/components/forms/md-input.svelte";
	import { configureForm } from "#lib/factories.svelte.js";
	import {
		ISSUE_REPORT_BUG_FIELD_MAX,
		ISSUE_REPORT_DAILY_LIMIT,
		ISSUE_REPORT_DESCRIPTION_MAX,
		ISSUE_REPORT_META,
		ISSUE_REPORT_RATE_LIMIT_MESSAGE,
		ISSUE_REPORT_TITLE_MAX,
		ISSUE_REPORT_TYPES,
		issueReportFormSchema,
		type IssueReportFormInput,
		type IssueReportType,
		type SubmittedIssueResult
	} from "#lib/issue-report.js";
	import * as API from "#lib/remote/index.js";
	import { isTupleOfAtLeast } from "@sillvva/utils";

	const STEPS_PLACEHOLDER = '1. Go to Characters\n2. Open a character\n3. Click "New Log"';

	interface Props {
		open: boolean;
		pageUrl: string;
		userAgent: string;
		instanceKey: number;
	}

	let { open = $bindable(false), pageUrl, userAgent, instanceKey }: Props = $props();

	let formEl = $state.raw<HTMLFormElement | undefined>();
	let submittedState = $state.raw<{ key: number; issue: SubmittedIssueResult } | null>(null);
	let errorState = $state.raw<{ key: number; message: string } | null>(null);

	const submitted = $derived(submittedState?.key === instanceKey ? submittedState.issue : null);
	const unexpectedError = $derived(errorState?.key === instanceKey ? errorState.message : null);

	const initialData = $derived<IssueReportFormInput>({
		type: "bug",
		title: "",
		whatHappened: "",
		expected: "",
		stepsToReproduce: "",
		description: "",
		pageUrl
	});

	const configured = configureForm(() => ({
		form: API.issues.forms.submit,
		schema: issueReportFormSchema,
		key: `contact-developer-${instanceKey}`,
		data: initialData,
		initialErrors: false,
		navBlockMessage: null,
		formEl,
		onresult: (ctx) => {
			if (ctx.success && ctx.result && isSubmittedIssueResult(ctx.result)) {
				submittedState = { key: instanceKey, issue: ctx.result };
				errorState = null;
			} else if (ctx.error) {
				errorState = { key: instanceKey, message: ctx.error };
			} else {
				errorState = null;
			}
		}
	}));

	const { form, attributes, issues, isSubmitting } = $derived(configured());

	const currentType = $derived<IssueReportType>((form.fields.type.value() as IssueReportType | undefined) ?? "bug");
	const currentMeta = $derived(ISSUE_REPORT_META[currentType]);

	const titleAttrs = $derived(form.fields.title.as("text", form.fields.title.value() ?? ""));
	const titleIssues = $derived(form.fields.title.issues());
	const titleValue = $derived(form.fields.title.value() ?? "");

	const segmenter = new Intl.Segmenter();
	const titleGraphemeCount = $derived(typeof titleValue === "string" ? [...segmenter.segment(titleValue)].length : 0);

	const formErrorMessage = $derived(unexpectedError ?? (issues && isTupleOfAtLeast(issues, 1) ? issues[0].message : null));
	const isRateLimited = $derived(formErrorMessage === ISSUE_REPORT_RATE_LIMIT_MESSAGE);

	function bindFormEl(node: HTMLFormElement) {
		formEl = node;
		return () => {
			if (formEl === node) formEl = undefined;
		};
	}

	function isSubmittedIssueResult(value: unknown): value is SubmittedIssueResult {
		return (
			typeof value === "object" &&
			value !== null &&
			"number" in value &&
			typeof value.number === "number" &&
			"title" in value &&
			typeof value.title === "string" &&
			"url" in value &&
			typeof value.url === "string" &&
			"type" in value &&
			typeof value.type === "string" &&
			"label" in value &&
			typeof value.label === "string"
		);
	}

	function selectType(type: IssueReportType) {
		if (isSubmitting || currentType === type) return;
		form.fields.type.set(type);
		errorState = null;
	}

	function close() {
		if (isSubmitting) return;
		open = false;
	}
</script>

<dialog
	class="modal bg-base-300/50!"
	open={open || undefined}
	aria-labelledby="contact-developer-title"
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
			class={[
				"relative modal-box max-h-[90dvh] w-full cursor-default overflow-y-auto bg-base-100 drop-shadow-lg max-sm:max-w-[calc(100vw-1rem)] max-sm:p-4",
				submitted ? "max-w-md" : "max-w-xl"
			]}
		>
			<button
				type="button"
				class="btn absolute top-3 right-3 btn-circle btn-ghost btn-sm"
				onclick={close}
				disabled={isSubmitting}
				aria-label="Close"
			>
				<span class="iconify size-5 mdi--close"></span>
			</button>

			{#if submitted}
				{const submittedMeta = $derived(ISSUE_REPORT_META[submitted.type])}
				<div class="flex flex-col items-center gap-4 pt-2 text-center">
					<div class="flex size-14 items-center justify-center rounded-full bg-success/15 text-success">
						<span class="iconify size-8 mdi--check-circle" aria-hidden="true"></span>
					</div>

					<div class="flex flex-col gap-1.5">
						<h3 id="contact-developer-title" class="text-xl font-bold text-base-content">Report submitted</h3>
						<p class="text-sm text-base-content/75">
							Thanks! Your report is now a public GitHub issue. Add screenshots or follow along there if you have a GitHub
							account.
						</p>
					</div>

					<div class="flex w-full flex-col gap-2 rounded-box border border-base-content/15 bg-base-200/60 p-4 text-left">
						<div class="flex items-center justify-between gap-2">
							<a
								href={submitted.url}
								target="_blank"
								rel="noreferrer noopener"
								class="flex items-center gap-1.5 text-xs font-medium text-base-content/70 hover:text-base-content hover:underline"
							>
								<span class="iconify size-4 shrink-0 mdi--github" aria-hidden="true"></span>
								<span>sillvva/ddal-svelte #{submitted.number}</span>
							</a>
							<span class={["badge badge-sm font-medium", submittedMeta.badgeClass]}>{submitted.label}</span>
						</div>
						<p class="font-semibold text-pretty text-base-content">{submitted.title}</p>
					</div>

					<div class="mt-1 flex w-full items-center justify-center gap-2">
						<button type="button" class="btn" onclick={close}>Close</button>
						<a href={submitted.url} target="_blank" rel="noreferrer noopener" class="btn btn-primary">
							<span class="iconify size-4 mdi--open-in-new" aria-hidden="true"></span>
							View issue on GitHub
						</a>
					</div>
				</div>
			{:else}
				<div class="flex flex-col gap-4">
					<div class="flex flex-col gap-1 pr-8">
						<h3 id="contact-developer-title" class="text-lg font-bold text-base-content">Contact the developer</h3>
						<p class="text-sm text-base-content/75">
							Found a problem or have an idea? Send a report and we'll open a GitHub issue for you. No GitHub account needed.
						</p>
					</div>

					<div class="flex items-start gap-2.5 rounded-box border border-warning/30 bg-warning/10 p-3 text-xs text-base-content">
						<span class="mt-0.5 iconify size-4 shrink-0 text-warning mdi--alert" aria-hidden="true"></span>
						<span>
							Reports become public GitHub issues on <a
								href="https://github.com/sillvva/ddal-svelte/issues"
								target="_blank"
								rel="noreferrer noopener"
								class="link-base-content link"
							>
								sillvva/ddal-svelte
							</a>. Please don't include personal information such as emails, real names, or private details.
						</span>
					</div>

					{#if formErrorMessage}
						<div role="alert" class="alert py-2.5 text-sm alert-error shadow-sm">
							<span class="iconify size-5 shrink-0 mdi--alert-circle" aria-hidden="true"></span>
							<span>{formErrorMessage}</span>
						</div>
					{/if}

					<form {...attributes} {@attach bindFormEl} class="flex flex-col gap-3">
						<input {...form.fields.type.as("hidden", currentType)} />
						<input {...form.fields.pageUrl.as("hidden", pageUrl)} />

						<fieldset class="flex flex-col gap-3 transition-opacity disabled:opacity-60" disabled={isSubmitting}>
							<div class="fieldset gap-1 p-0">
								<div class="fieldset-legend pb-1">
									<span>
										Type
										<span class="text-error">*</span>
									</span>
								</div>
								<div role="radiogroup" aria-label="Report type" class="grid grid-cols-3 gap-2.5">
									{#each ISSUE_REPORT_TYPES as type (type)}
										{const meta = ISSUE_REPORT_META[type]}
										{const active = $derived(currentType === type)}
										<button
											type="button"
											role="radio"
											aria-checked={active}
											disabled={isSubmitting}
											class={[
												"flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border px-2 py-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
												active
													? "border-primary bg-primary text-primary-content"
													: "border-base-content/15 bg-base-200/40 text-base-content hover:border-base-content/30 hover:bg-base-200"
											]}
											onclick={() => selectType(type)}
										>
											<span class={["iconify size-5", meta.icon]} aria-hidden="true"></span>
											<span class="max-sm:hidden">{meta.tabLabel}</span>
											<span class="sm:hidden">{meta.mobileTabLabel}</span>
										</button>
									{/each}
								</div>
							</div>

							<div class="fieldset gap-0 p-0">
								<label for={titleAttrs.name} class="fieldset-legend">
									<span>
										Title
										<span class="text-error">*</span>
									</span>
								</label>
								<input
									{...titleAttrs}
									id={titleAttrs.name}
									placeholder={currentMeta.titlePlaceholder}
									autocomplete="off"
									aria-invalid={!!titleIssues?.length || undefined}
									class={[
										"input w-full focus:border-primary max-sm:text-base",
										!!titleIssues?.length && "border-error focus:border-error"
									]}
								/>
								<label for={titleAttrs.name} class="mt-1 fieldset-label justify-between gap-2">
									{#if titleIssues?.length}
										<span class="rounded-lg bg-error px-2 py-1 text-pretty text-error-content">
											{titleIssues.map((issue) => issue.message).join(" ")}
										</span>
									{:else}
										<span class="text-xs text-base-content/60">Short and specific works best.</span>
									{/if}
									<span
										class={[
											"shrink-0 text-xs",
											titleGraphemeCount > ISSUE_REPORT_TITLE_MAX ? "text-error" : "text-base-content/60"
										]}
									>
										{titleGraphemeCount.toLocaleString()}/{ISSUE_REPORT_TITLE_MAX.toLocaleString()}
									</span>
								</label>
							</div>

							{#if currentType === "bug"}
								<input {...form.fields.description.as("hidden", form.fields.description.value() ?? "")} />

								<div class="fieldset gap-0 p-0">
									<MarkdownInput
										field={form.fields.whatHappened}
										label="What happened"
										required
										preview
										images={false}
										minRows={3}
										maxRows={12}
										maxLength={ISSUE_REPORT_BUG_FIELD_MAX}
										placeholder="Describe what went wrong and what you saw on screen."
									/>
								</div>

								<div class="fieldset gap-0 p-0">
									<MarkdownInput
										field={form.fields.expected}
										label="What you expected"
										required
										preview
										images={false}
										minRows={3}
										maxRows={10}
										maxLength={ISSUE_REPORT_BUG_FIELD_MAX}
										placeholder="Describe what should have happened instead."
									/>
								</div>

								<div class="fieldset gap-0 p-0">
									<MarkdownInput
										field={form.fields.stepsToReproduce}
										label="Steps to reproduce"
										required
										preview
										images={false}
										minRows={3}
										maxRows={12}
										maxLength={ISSUE_REPORT_BUG_FIELD_MAX}
										placeholder={STEPS_PLACEHOLDER}
									/>
								</div>
							{:else}
								<input {...form.fields.whatHappened.as("hidden", form.fields.whatHappened.value() ?? "")} />
								<input {...form.fields.expected.as("hidden", form.fields.expected.value() ?? "")} />
								<input {...form.fields.stepsToReproduce.as("hidden", form.fields.stepsToReproduce.value() ?? "")} />

								<div class="fieldset gap-0 p-0">
									<MarkdownInput
										field={form.fields.description}
										label="Description"
										required
										preview
										images={false}
										minRows={5}
										maxRows={15}
										maxLength={ISSUE_REPORT_DESCRIPTION_MAX}
										placeholder={currentMeta.descriptionPlaceholder}
									/>
								</div>
							{/if}

							<div class="flex flex-col gap-1.5">
								<div class="text-xs font-semibold text-base-content">Included with your report</div>
								<div
									class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-box border border-base-content/15 bg-base-200/60 p-3 text-xs"
								>
									<span class="text-base-content/60">URL</span>
									<span class="font-mono break-all text-base-content/90">{pageUrl || "(unknown)"}</span>
									<span class="text-base-content/60">Browser</span>
									<span class="font-mono wrap-break-word text-base-content/90">{userAgent || "(unknown)"}</span>
								</div>
							</div>

							{#if currentType === "bug"}
								<div class="flex items-start gap-2.5 rounded-box border border-info/30 bg-info/10 p-3 text-xs text-base-content">
									<span class="mt-0.5 iconify size-4 shrink-0 text-info mdi--lock-outline" aria-hidden="true"></span>
									<span>
										Recent error logs from your session will be sent privately to the developer and never appear on GitHub.
									</span>
								</div>
							{/if}
						</fieldset>

						<div class="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
							<span class="text-center text-xs text-base-content/60 sm:text-left">
								{#if isSubmitting}
									Creating GitHub issue…
								{:else}
									Limit: {ISSUE_REPORT_DAILY_LIMIT} reports per day
								{/if}
							</span>
							<div class="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
								<button type="button" class="btn w-full sm:w-auto" onclick={close} disabled={isSubmitting}> Cancel </button>
								<button type="submit" class="btn w-full btn-primary sm:w-auto" disabled={isSubmitting || isRateLimited}>
									{#if isSubmitting}
										<span class="iconify size-5 animate-spin mdi--loading" aria-hidden="true"></span>
										Submitting...
									{:else}
										Submit report
									{/if}
								</button>
							</div>
						</div>
					</form>
				</div>
			{/if}
		</div>
		<button type="button" class="modal-backdrop" onclick={close} aria-label="Close" disabled={isSubmitting}>✕</button>
	{/if}
</dialog>
