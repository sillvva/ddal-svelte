-- Validates `applog.annotations` against a JSON schema with pg_jsonschema.
--
-- Requires the pg_jsonschema extension (installed in docker/postgres/Dockerfile).
--
-- The constraint is `not valid`, so it applies to new and updated rows but does not scan existing
-- rows. Run `alter table public.applog validate constraint applog_annotations_schema;` once old
-- rows are known to conform.
--
-- Safe to run again: the constraint is dropped if it exists and recreated.

create extension if not exists pg_jsonschema with schema pg_catalog;

alter table public.applog drop constraint if exists applog_annotations_schema;

-- Rows written before the `extra` -> `context` rename lack the required keys.
update public.applog
set annotations = (annotations - 'extra')
	|| jsonb_build_object('context', coalesce(annotations -> 'extra', '{}'::jsonb))
where not (annotations ? 'context');

update public.applog
set annotations = annotations || jsonb_build_object('routeId', null)
where not (annotations ? 'routeId');

alter table public.applog
	add constraint applog_annotations_schema
	check (
		jsonb_matches_schema(
			$schema$
			{
				"type": "object",
				"properties": {
					"userId": { "type": "string" },
					"username": { "type": "string" },
					"impersonatedBy": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
					"routeId": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
					"remote": { "type": "string" },
					"params": { "type": "object", "additionalProperties": { "type": "string" } },
					"context": { "type": "object", "additionalProperties": {} }
				},
				"required": ["routeId", "context"]
			}
			$schema$::json,
			annotations
		)
	) not valid;
