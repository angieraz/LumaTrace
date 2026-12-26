# E7 audit

**Date:** 2026-12-19T18:27:31Z  
**Verdict:** PASS WITH WARNINGS

| Check | Result |
| --- | --- |
| Planned points | 10 |
| Result records | 72 |
| Duplicate record ids | 0 |
| Failed or timed-out records preserved | 16 |
| Rejected records preserved | 8 |
| Peak memory left empty | True |
| CSV rows match JSON | True |

Problems: none

Warnings: nafnet_512: successful warm runs 0 < 3; nafnet_748: successful warm runs 0 < 3; 8 successful records are excluded from warm summaries because the page was reloaded before them

The audit recomputed warm medians from `results.json`. It does not treat a successful UI run as a quality result.
