# Documentation index

This directory documents **ZEE-BOT Trade**, branded **ZEE-BOT** in the UI. The private Paper and Shadow desks are hypothetical. The separate live broker routes are disabled by default, broker acceptance is unverified, and Sandbox/Preview is not an accepted production host. No live fill or profitable edge is demonstrated.

## Current operating guides

- [Project README](../README.md) — scope, architecture, preserved workspaces, installation, contribution/security boundaries, license and risk disclaimer.
- [Build and run](BUILD-AND-RUN.md) — private owner/Manus OAuth, local and Preview setup, server-only configuration, isolated migrations, verification and recovery.
- [Agent book, journal and session recap](BUILD-AND-RUN.md#agent-book-journal-and-session-recap) — ten server checks, frozen equity, stop-distance sizing, held-position watch, saved dated fees and counts after Pause or cutoff.
- [Shadow Desk](SHADOW-DESK.md) — private capture permission, paired hypothetical policies, modeled costs, replay and drills.
- [Live execution](LIVE-EXECUTION.md) — actual V3 broker contract, typed Start and cancel, Halt, API-only same-price quantity reduction, acknowledgments versus fills, inventory isolation and pending broker/regulatory acceptance.
- [Live-data sourcing](LIVE-DATA-SOURCING.md) — verified provider documentation, genuine observation boundaries, freshness, private-use rights, feed setup and staged future venues.

`/` and `/paper` open the owner-only Paper Desk; `/agent` is the separate, disabled-by-default Live Agent. `/shadow` also requires the configured owner. `/market`, `/strategies`, `/intelligence` and `/research` remain separate. Paper, Shadow and broker ledgers are isolated.

The stop-based paper release ends at Phase 3. No next-session rule queue ships; see [verification and omissions](BUILD-AND-RUN.md#acceptance-and-evidence-status) and the [changed-file list](../TODO.md#files-changed-in-the-stop-based-paper-trader-release).

## Retained historical research and designs

These files remain useful references but are **not current operating instructions**:

- [Open-source design review](OPEN-SOURCE-REVIEW.md) — previously reviewed lessons from TradingAgents, LEAN, NautilusTrader, Freqtrade and Qlib; no current production or performance certification.
- [Threads reference review](THREADS-REVIEW.md) — historical design patterns separated from unverified performance claims.

Authorized historical CSV research remains in `/research`, isolated from live inference and orders. The qualified v2 rule selector was deferred: the accepted single-equity OHLCV file does not provide synchronized market context, book or evidence clocks. No selector artifact was staged. Legacy ledgers and historical design references are not live account inventory or performance.

## Project and community files

[TODO.md](../TODO.md) tracks delivery and pending acceptance; [plan.md](../plan.md) records architecture. See [contribution guidelines](../CONTRIBUTING.md), the [security policy](../SECURITY.md) and the [code of conduct](../CODE_OF_CONDUCT.md) before submitting changes. The source is [MIT licensed](../LICENSE).

## Documentation and evidence rules

Describe the code's actual routes, payloads, configuration and limitations. Separate implemented behavior, fixture/mock checks, dated historical observations, owner acceptance and genuine broker evidence. Do not carry a previous release's passing counts or migration receipts forward as proof of this release. Do not present configuration flags or UI badges as broker approval.

Keep secrets and private/licensed data out of documents, examples, logs and test fixtures. The MIT source license grants no third-party data rights or regulatory eligibility. Cite official sources with dates and unresolved contract/rights questions; keep disabled when those questions remain unresolved. An empty or stale source is unavailable, not a substitute from history.
