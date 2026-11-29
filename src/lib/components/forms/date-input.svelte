<script lang="ts">
	import { getGlobal } from "#lib/stores.svelte.js";
	import { dev } from "$app/env";
	import type { RemoteFormField } from "$app/server";
	import { getLocalTimeZone, parseAbsolute, type DateValue } from "@internationalized/date";
	import { isTupleOfAtLeast } from "@sillvva/utils";
	import { DatePicker, type DatePickerRootProps } from "bits-ui";
	import { untrack } from "svelte";
	import Debug from "../debug.svelte";
	import Input from "./input.svelte";

	interface Props extends Omit<DatePickerRootProps, "value" | "minValue" | "maxValue"> {
		field: RemoteFormField<number>;
		label: string;
		min?: number;
		max?: number;
		timezone?: string;
		required?: boolean;
		description?: string;
		onchange?: (timestamp: number) => void;
	}

	const earliest = new Date(2014, 0).getTime();

	let {
		field,
		label,
		min = earliest,
		max = new Date().getTime(),
		timezone,
		required,
		description,
		onchange,
		...rest
	}: Props = $props();

	const global = getGlobal();

	let debug = $state(false);

	const tz = $derived(timezone || global.app.settings.timezone || getLocalTimeZone());
	const issues = $derived(field.issues());
	const invalid = $derived(!!issues?.length || undefined);
	const attributes = $derived(field.as("number"));
	const name = $derived("name" in attributes ? attributes.name : undefined);
	const value = $derived(field.value() || 0);
	const initial = untrack(() => value);
	const minDateValue = $derived(dateToCalendar(Math.max(min, earliest)));
	const maxDateValue = $derived(dateToCalendar(max));
	const minValue = $derived(minDateValue.set({ hour: 0, minute: 0, second: 0, millisecond: 0 }));
	const maxValue = $derived(maxDateValue.set({ hour: 23, minute: 59, second: 59, millisecond: 999 }));

	function dateToCalendar(date: Date | string | number) {
		return parseAbsolute(new Date(date).toISOString(), tz);
	}

	function clamp(value: DateValue, min: DateValue, max: DateValue) {
		if (value.compare(min) < 0) return min;
		if (value.compare(max) > 0) return max;
		return value;
	}
</script>

<Input {field} type="number" hidden />
<DatePicker.Root
	granularity="minute"
	{...rest}
	bind:value={
		() => (value ? clamp(dateToCalendar(value), minDateValue, maxDateValue) : undefined),
		(val) => {
			if (val) {
				const newValue = clamp(val, minDateValue, maxDateValue);
				const date = newValue.toDate(tz);
				field.set(date.getTime());
				onchange?.(date.getTime());
			} else {
				field.set(0);
				onchange?.(0);
			}
		}
	}
	{minValue}
	{maxValue}
>
	<DatePicker.Label class="fieldset-legend">
		<span>
			{label}
			{#if required}
				<span class="text-error">*</span>
			{/if}
		</span>
		{#if dev}
			<button
				type="button"
				class="btn h-4.5 btn-ghost btn-xs"
				aria-label="Open Calendar"
				onclick={(ev) => {
					ev.preventDefault();
					debug = !debug;
				}}
			>
				<span class="iconify size-4 mdi--information-outline"></span>
			</button>
		{/if}
	</DatePicker.Label>
	<DatePicker.Input
		class={[
			"input inline-flex w-full items-center gap-1 px-3 select-none max-sm:text-base sm:text-xs",
			invalid ? "border-error" : "border-base-content/20"
		]}
	>
		{#snippet children({ segments })}
			{#each segments as { part, value }, i (i)}
				<DatePicker.Segment
					{part}
					class="rounded-xs py-1 outline-offset-4 focus-visible:outline-primary aria-[valuetext=Empty]:text-base-content/70"
				>
					{value}
				</DatePicker.Segment>
			{/each}
			<DatePicker.Trigger class="ml-auto inline-flex items-center justify-center">
				<span class="iconify size-6 mdi--calendar"></span>
			</DatePicker.Trigger>
		{/snippet}
	</DatePicker.Input>
	<DatePicker.Content class="z-10000 mt-2">
		<DatePicker.Calendar class="shadow-popover rounded-lg border border-base-300 bg-base-200 p-5.5">
			{#snippet children({ months, weekdays })}
				<DatePicker.Header class="flex items-center justify-between">
					<DatePicker.PrevButton
						class="iconify inline-flex size-10 items-center justify-center transition-all mdi--chevron-left"
					/>
					<DatePicker.Heading class="text-lg" />
					<DatePicker.NextButton
						class="iconify inline-flex size-10 items-center justify-center transition-all mdi--chevron-right"
					/>
				</DatePicker.Header>
				<div class="flex flex-col space-y-4 pt-4 sm:flex-row sm:space-y-0 sm:space-x-4">
					{#each months as month (month.value)}
						<DatePicker.Grid class="w-full border-collapse space-y-1 select-none">
							<DatePicker.GridHead>
								<DatePicker.GridRow class="mb-1 flex w-full justify-between">
									{#each weekdays as day, i (i)}
										<DatePicker.HeadCell class="w-10 rounded-md text-xs font-normal! text-base-content/50">
											<div>{day.slice(0, 2)}</div>
										</DatePicker.HeadCell>
									{/each}
								</DatePicker.GridRow>
							</DatePicker.GridHead>
							<DatePicker.GridBody>
								{#each month.weeks as weekDates, i (i)}
									<DatePicker.GridRow class="flex w-full">
										{#each weekDates as date, j (j)}
											<DatePicker.Cell {date} month={month.value} class="relative size-10 p-0! text-center text-sm">
												<DatePicker.Day
													class={[
														"rounded-9px group relative inline-flex size-10 items-center justify-center whitespace-nowrap",
														"border border-transparent bg-transparent p-0 text-sm font-normal transition-all",
														"hover:border-base-content/50 data-outside-month:pointer-events-none",
														"data-disabled:pointer-events-none data-disabled:text-base-content/30",
														"data-selected:bg-base-300 data-selected:font-medium",
														"data-unavailable:text-base-content/30 data-unavailable:line-through"
													]}
												>
													<div
														class="absolute top-1.25 size-1 rounded-full transition-all not-group-data-today:hidden group-data-selected:bg-base-content/50"
													></div>
													{date.day}
												</DatePicker.Day>
											</DatePicker.Cell>
										{/each}
									</DatePicker.GridRow>
								{/each}
							</DatePicker.GridBody>
						</DatePicker.Grid>
					{/each}
				</div>
			{/snippet}
		</DatePicker.Calendar>
	</DatePicker.Content>
</DatePicker.Root>
<label for={name} class="fieldset-label">
	{#if issues && isTupleOfAtLeast(issues, 1)}
		<span class="text-error">{issues[0].message}</span>
	{:else if description}
		<span class="text-neutral-500">{description}</span>
	{:else}
		<span></span>
	{/if}
</label>

{#if debug}
	<Debug
		data={{
			timezone: tz,
			current: value ? clamp(dateToCalendar(value), minDateValue, maxDateValue).toString() : undefined,
			initial: initial ? clamp(dateToCalendar(initial), minDateValue, maxDateValue).toString() : undefined,
			min: minValue.toString(),
			max: maxValue.toString()
		}}
	/>
{/if}
