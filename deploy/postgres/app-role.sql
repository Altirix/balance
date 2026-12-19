-- The database role of the API and the worker (deploy/README.md, "Database roles"). Run by the
-- one-shot `db-roles` service of deploy/compose.yaml after `migrate`, as the owner of the schema
-- (POSTGRES_USER of config/postgres.env). Safe to run again: each run sets the password of the
-- file and grants the same rights on every table there is.
--
-- It reads config/postgres.env from the environment: POSTGRES_DB, POSTGRES_USER (the owner, which
-- runs the migrations and owns the tables), and APP_DB_USER and APP_DB_PASSWORD (the role that
-- DATABASE_URL of config/api.env and config/worker.env connects as). The password is read from
-- the environment, never from the command line.
--
-- The app role is no superuser and owns nothing: it reads and writes rows, and cannot change or
-- drop a table, run programs on the server, read its files, or turn off the trigger that keeps
-- `events` append-only.

\set ON_ERROR_STOP on
\getenv db POSTGRES_DB
\getenv owner POSTGRES_USER
\getenv app_user APP_DB_USER
\getenv app_password APP_DB_PASSWORD

SELECT format('CREATE ROLE %I LOGIN', :'app_user')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec

ALTER ROLE :"app_user" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  NOINHERIT PASSWORD :'app_password';

GRANT CONNECT ON DATABASE :"db" TO :"app_user";

-- Rows of every app table. `events` is append-only: rows are added and, for a group delete, removed,
-- never changed (the events_immutable triggers refuse an update too).
GRANT USAGE ON SCHEMA public TO :"app_user";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_user";
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.events FROM :"app_user";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_user";

-- Tables a later migration adds get the same rights, also when `migrate` runs on its own.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_user";

-- The migration journal, read at start to refuse a database that a newer release migrated.
GRANT USAGE ON SCHEMA drizzle TO :"app_user";
GRANT SELECT ON drizzle.__drizzle_migrations TO :"app_user";

-- Until the API and the worker stop running the migration at their start (they find nothing to
-- apply, but the run begins with `create schema if not exists drizzle` and `create table if not
-- exists` on the journal, which Postgres checks for the right to create): the right to create a
-- schema and a table in `drizzle`. No right on any existing table comes with it. A pending
-- migration still fails for this role, so only `migrate` changes the schema.
GRANT CREATE ON DATABASE :"db" TO :"app_user";
GRANT CREATE ON SCHEMA drizzle TO :"app_user";
