# How Gravion Bot compares

An honest, capability-level comparison with the typical hosted
code-review service — no names, just what you get.

| Capability | Typical hosted review service | Gravion Bot |
|---|---|---|
| Price | Per-seat or per-review billing | Free, MIT |
| Your code goes to | Vendor cloud | Nowhere without a key; your own provider with your key |
| Deterministic scan without AI | Rare | Yes, 26 rule classes, benchmarked |
| Repo context / blast radius | Yes (indexed) | Yes (bounded index, callers, dependents) |
| Verification before posting | Varies | Second pass; unverified leads labelled |
| One-click suggested fixes | Yes | Yes, deterministic fixes only |
| Custom rules | Paid tiers | Yes, in `.gravion.json` |
| Local CLI review | Sometimes | Yes, plus SARIF for CI |
| Community automation (welcomes, stale, digest) | No | Yes |
| Editor extension | Yes | Yes (skeleton, publish pending) |
| Hosted multi-repo dashboard | Yes | No — config builder page only |
| Adoption / track record | Large | New; judge by the tests and benchmark |

Where Gravion is weaker today: no hosted dashboard, editor extension not
yet published to a marketplace, and a small user base. Where it is
stronger: price, privacy, deterministic verification, and community
automation in the same tool.

Built by Priyanshu Kumar Thakur.
