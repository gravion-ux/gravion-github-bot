# Performance comparison v2.2.0 vs v3.0.0-rc.1

Measured locally 2026-12-19, Node 24, same workload both versions:
50 files x 100 added lines security scan x20 runs; secret redaction of ~115KB text x200 runs. Two repetitions:

| Run | v2.2.0 scan | v3 scan | v2.2.0 redact | v3 redact |
|---|---|---|---|---|
| 1 | 604ms | 499ms | 814ms | 600ms |
| 2 | 406ms | 601ms | 393ms | 660ms |

Honest read: host load noise dominates; no reliable regression or improvement claim is made. Findings count identical (200) in both versions. Bounded diff/file limits and concurrency caps prevent unbounded work.
