# Disclaimer

This notice complements the
[Apache License 2.0](https://github.com/salvo8519/plclake/blob/main/LICENSE) under which
PLCLake is distributed. It does not replace it: where the two differ, the licence prevails.

## Intended purpose

PLCLake is a data-collection connector. It reads data from PLCs and industrial meters,
catalogs it and makes it available to dashboards, reports and datasets.

## What PLCLake is not

- It is not a control system: it does not command machines and must not be used to.
- It is not a safety system: no safety function may depend on it, on its alerts or on the
  timeliness of its data.
- It is not certified to IEC 62443 or to any other industrial security or safety standard.
- It is not a fiscal or billing meter: the energy and gas quantities it computes are
  estimates from aggregated readings.

## Completeness of the data

Readings can be missing from the data PLCLake makes available: readings that fail validation
are quarantined, readings that arrive after their time window has been written are counted
but not aggregated, and readings waiting in the edge gateway buffer are evicted, oldest first,
when the buffer is full. Check the counters and the quarantine before drawing conclusions
from the data.

## Responsibility of the operator

The organisation that installs and operates PLCLake remains responsible for its plant, its
networks and its data: for the network design and segmentation, for the configuration and the
credentials, for verifying the data before relying on it, and for complying with the
standards, regulations and laws that apply to its activity.
