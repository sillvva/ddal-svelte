# Shared database image definition (Coolify builds this file for production). Local development builds the
# same file through docker-compose.yml, so both run the same Postgres, pg_cron, and pg_jsonschema versions.
# pg_jsonschema is installed from the official prebuilt Debian package:
# https://github.com/supabase/pg_jsonschema/releases/tag/v0.3.4
# NOTE: the production Coolify deployment still has to be updated by hand to pick up this image.
FROM postgres:18.7-trixie
ARG PG_JSONSCHEMA_VERSION=0.3.4
ARG TARGETARCH
RUN apt-get update && \
    apt-get install -y --no-install-recommends postgresql-18-cron ca-certificates curl && \
    curl -fsSL -o /tmp/pg_jsonschema.deb \
      "https://github.com/supabase/pg_jsonschema/releases/download/v${PG_JSONSCHEMA_VERSION}/pg_jsonschema-v${PG_JSONSCHEMA_VERSION}-pg18-${TARGETARCH}-linux-gnu.deb" && \
    apt-get install -y --no-install-recommends /tmp/pg_jsonschema.deb && \
    rm -f /tmp/pg_jsonschema.deb && \
    apt-get purge -y --auto-remove curl && \
    rm -rf /var/lib/apt/lists/*
CMD ["postgres", "-c", "shared_preload_libraries=pg_cron", "-c", "cron.database_name=postgres"]
