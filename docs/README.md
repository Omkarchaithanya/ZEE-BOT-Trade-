# Documentation index

This directory documents **ZEE-BOT Trade**, whose UI/internal name remains **NSE Lens — Market Copilot**. The 2 December 2026 release targets private, bounded autonomous **real-money NSE trading**, not paper trading. Routing is disabled by default, broker acceptance is unverified, and Sandbox/Preview is not an accepted production host. No live fill or profitable edge is demonstrated.

## Current operating guides

- [Project README](../README.md) — scope, architecture, preserved workspaces, installation, contribution/security boundaries, license and risk disclaimer.
- [Build and run](BUILD-AND-RUN.md) — private owner/Manus OAuth, local and Preview setup, server-only configuration, isolated migrations, verification and recovery.
- [Live execution](LIVE-EXECUTION.md) — actual V3 broker contract, typed Start and cancel, Halt, API-only same-price quantity reduction, acknowledgments versus fills, inventory isolation and pending broker/regulatory acceptance.
- [Live-data sourcing](LIVE-DATA-SOURCING.md) — verified provider documentation, genuine observation boundaries, freshness, private-use rights, feed setup and staged future venues.

`/` and `/agent` are Live Agent; `/market` preserves the existing chart; `/strategies`, `/intelligence` and `/research` remain available. Chart selections are display lookbacks over one-minute observations, not resampled strategy intervals. No paper/shadow operating routes or controls are shipped.

## Retained historical research and designs

These files remain useful references but are **not current operating instructions**:

- [Shadow Desk operating/design reference](SHADOW-DESK.md) — historical capture, paired virtual policies, modeled costs, replay and drills. Its routes, permission flags and controls are not shipped in this release; historical virtual results are not real broker fills.
- [Open-source design review](OPEN-SOURCE-REVIEW.md) — previously reviewed lessons from TradingAgents, LEAN, NautilusTrader, Freqtrade and Qlib; no current production or performance certification.
- [Threads reference review](THREADS-REVIEW.md) — historical design patterns separated from unverified performance claims.

Authorized historical CSV research remains in `/research`, isolated from live inference and orders. Existing historical datasets, legacy schemas/ledgers and design references are retained, not migrated into live account inventory or advertised as live performance.

## Project and community files

[TODO.md](../TODO.md) tracks delivery and pending acceptance; [plan.md](../plan.md) records architecture. See [contribution guidelines](../CONTRIBUTING.md), the [security policy](../SECURITY.md) and the [code of conduct](../CODE_OF_CONDUCT.md) before submitting changes. The source is [MIT licensed](../LICENSE).

## Documentation and evidence rules

Describe the code's actual routes, payloads, configuration and limitations. Separate implemented behavior, fixture/mock checks, dated historical observations, owner acceptance and genuine broker evidence. Do not carry a previous release's passing counts or migration receipts forward as proof of this release. Do not present configuration flags or UI badges as broker approval.

Keep secrets and private/licensed data out of documents, examples, logs and test fixtures. The MIT source license grants no third-party data rights or regulatory eligibility. Cite official sources with dates and unresolved contract/rights questions; keep disabled when those questions remain unresolved. An empty or stale source is unavailable, not a substitute from history.
