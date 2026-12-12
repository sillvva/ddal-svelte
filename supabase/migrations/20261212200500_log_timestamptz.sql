-- Drizzle wrote UTC ISO timestamps. The old timezone was for display only.
alter table public."log"
	alter column "date" type timestamptz using "date" at time zone 'UTC',
	alter column applied_date type timestamptz using applied_date at time zone 'UTC',
	alter column created_at type timestamptz using created_at at time zone 'UTC',
	drop column timezone;
