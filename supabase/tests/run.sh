#!/usr/bin/env bash
# Usage: PGHOST=... PGPORT=... PGUSER=postgres tests/run.sh
# Recreates a scratch database, applies the Supabase stub + main migration,
# and runs the privacy tests.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-shared_calendar_test}
psql -q -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/supabase_stub.sql 2>&1 | grep -v -e 'already exists' -e 'wal_level' -e 'HINT' || true
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f migrations/20261218000000_init.sql
psql -q -v ON_ERROR_STOP=1 -t -A -d "$DB" -f tests/privacy_test.sql 2>&1 | grep -v '^$' | sed 's/^psql:.*NOTICE:  //; s/^NOTICE:  //'
