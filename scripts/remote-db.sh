#!/usr/bin/env bash
# Sourced by the op:db:* scripts. Splits REMOTE_DB_URL (supplied by `op run`) into its parts so the
# password can travel in the environment instead of on a command line, where `ps` would show it.
#
# Sets: REMOTE_HOST, REMOTE_PORT, REMOTE_PASSWORD (percent-decoded, may be empty),
#       REMOTE_URL_NO_PASSWORD (postgresql://user@host:port/db?params), REMOTE_URL_SQLALCHEMY
#       (the full URL with the postgresql:// scheme, which is the only one SQLAlchemy/migra accepts).

parse_remote_url() {
  : "${REMOTE_DB_URL:?REMOTE_DB_URL is not set. Run this through op run (pnpm op:db:*).}"
  case "$REMOTE_DB_URL" in
    postgres://* | postgresql://*) ;;
    *)
      echo "Error: REMOTE_DB_URL must start with postgres:// or postgresql://." >&2
      return 1
      ;;
  esac

  local rest=${REMOTE_DB_URL#*://}
  local authority=${rest%%[/?]*}
  local tail=${rest#"$authority"}
  local userinfo="" hostport=$authority
  if [[ $authority == *@* ]]; then
    userinfo=${authority%@*}
    hostport=${authority##*@}
  fi

  REMOTE_HOST=${hostport%%:*}
  REMOTE_PORT=5432
  if [[ $hostport == *:* ]]; then REMOTE_PORT=${hostport##*:}; fi
  if [ -z "$REMOTE_HOST" ]; then
    echo "Error: REMOTE_DB_URL has no host." >&2
    return 1
  fi

  local user=${userinfo%%:*} raw_password=""
  if [[ $userinfo == *:* ]]; then raw_password=${userinfo#*:}; fi
  # Percent-decode: escape backslashes first so printf %b only expands our own \xHH sequences.
  raw_password=${raw_password//\\/\\\\}
  REMOTE_PASSWORD=$(printf '%b' "${raw_password//%/\\x}")

  if [ -n "$user" ]; then
    REMOTE_URL_NO_PASSWORD="postgresql://${user}@${hostport}${tail}"
  else
    REMOTE_URL_NO_PASSWORD="postgresql://${hostport}${tail}"
  fi
  REMOTE_URL_SQLALCHEMY="postgresql://${REMOTE_DB_URL#*://}"
}

# Print an IPv4 address for $1, resolved on the host (the host's resolver knows tailnet names; a
# container's may not). Prints nothing if it cannot be resolved.
resolve_host() {
  local host=$1
  if [[ $host =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "$host"
  elif command -v dscacheutil >/dev/null 2>&1; then
    dscacheutil -q host -a name "$host" | awk '/^ip_address:/ { print $2; exit }'
  elif command -v getent >/dev/null 2>&1; then
    getent ahostsv4 "$host" | awk '{ print $1; exit }'
  fi
}

# Populates REMOTE_DOCKER_HOST_ARGS with `--add-host` flags so a Docker container can resolve
# REMOTE_HOST via the host's resolver (including Tailscale MagicDNS names).
resolve_remote_docker_host_args() {
  REMOTE_DOCKER_HOST_ARGS=()
  local ip="${REMOTE_DB_HOST_IP:-}"
  [ -n "$ip" ] || ip=$(resolve_host "$REMOTE_HOST")
  if [ -z "$ip" ]; then
    echo "Error: cannot resolve '$REMOTE_HOST' on this machine. Is Tailscale connected? To skip name resolution, set REMOTE_DB_HOST_IP." >&2
    return 1
  fi
  if [[ $ip == 127.* ]]; then
    REMOTE_DOCKER_HOST_ARGS=(--add-host "${REMOTE_HOST}:host-gateway") # an SSH tunnel or port-forward on the host
  elif ! [[ $REMOTE_HOST =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    REMOTE_DOCKER_HOST_ARGS=(--add-host "${REMOTE_HOST}:${ip}")
  fi
}
