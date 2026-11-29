-- Read-only PostgreSQL role for the bundled Grafana (run by the grafana-db-role job of
-- docker-compose.observability.yml on every `up`; idempotent).
-- psql variables: ro_password (GRAFANA_DB_PASSWORD), db (POSTGRES_DB).
\set ON_ERROR_STOP on

SELECT 'CREATE ROLE plclake_grafana_ro LOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'plclake_grafana_ro')
\gexec

ALTER ROLE plclake_grafana_ro WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD :'ro_password';
ALTER ROLE plclake_grafana_ro SET default_transaction_read_only = on;
ALTER ROLE plclake_grafana_ro SET statement_timeout = '60s';

GRANT CONNECT ON DATABASE :"db" TO plclake_grafana_ro;
GRANT USAGE ON SCHEMA public TO plclake_grafana_ro;

-- Only what the dashboards read. control_plane_state (users, encrypted integration secrets)
-- is deliberately not granted. The app creates these objects at boot; the job waits for it.
SELECT format('GRANT SELECT ON %I TO plclake_grafana_ro', t)
FROM unnest(ARRAY[
  'audit_log',
  'ml_machine_features',
  'vw_ba_controllo_gestione_daily',
  'vw_ba_plant_cost_kpi'
]) AS t
WHERE to_regclass(t) IS NOT NULL
\gexec
