-- Read-only PostgreSQL role for the bundled Grafana of the ML pipeline on-prem kit.
-- Run by the grafana-db-role job of deploy/on-premise/docker-compose.onprem.yml on every `up`
-- (idempotent). psql variables: ro_password (GRAFANA_DB_PASSWORD), db (POSTGRES_DB).
\set ON_ERROR_STOP on

SELECT 'CREATE ROLE ml_grafana_ro LOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ml_grafana_ro')
\gexec

ALTER ROLE ml_grafana_ro WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD :'ro_password';
ALTER ROLE ml_grafana_ro SET default_transaction_read_only = on;
ALTER ROLE ml_grafana_ro SET statement_timeout = '60s';

GRANT CONNECT ON DATABASE :"db" TO ml_grafana_ro;
GRANT USAGE ON SCHEMA public TO ml_grafana_ro;
-- The dashboards read the telemetry and feature tables and views of this schema.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ml_grafana_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ml_grafana_ro;
