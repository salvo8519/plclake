# ADR 0001: A connector, not a machine learning system

Status: Accepted · 2026-11-29

## Context

The project grew from a pipeline that prepared machine data for machine learning, and its
earlier documentation presented it as an ML lakehouse and feature store. What the code
actually delivers to a plant is different: it collects readings from PLCs and meters,
validates and catalogs them, aggregates them into windows and makes them available to a
console, alerts, SQL, an API and BI tools. No model is trained or served anywhere in the
repository. Describing it as an ML system set expectations the code did not meet and hid the
value it does provide to people who never train a model.

## Decision

PLCLake is positioned and built as a connector that collects and catalogs industrial data and
makes it usable. Its outputs are standard forms other tools consume: PostgreSQL tables and
views, a REST API with CSV export, Grafana dashboards, a Power BI connection and, through the
separate dataset kit, Parquet files. Machine learning is one use of those outputs, mentioned
where datasets are discussed, not the purpose of the product.

## Consequences

- The scope is clear to plant managers and integrators: reading machines, checking data,
  keeping it and handing it over.
- Features are judged by what they do for collection, quality and access to data. Model
  training, model serving and analytics workbenches stay out of scope.
- Column and view names that come from the earlier design, such as `ml_machine_features`, are
  kept for compatibility with existing installations and reports.

## Alternatives considered

- **Keep the ML lakehouse positioning.** Rejected: it promised capabilities the code does not
  have and made the product harder to explain to its actual users.
- **Add model training to the product.** Rejected: data teams already have their own tools;
  a connector serves them better with clean, documented data.
