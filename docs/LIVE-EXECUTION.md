# Live execution implementation and activation boundary

ZEE-BOT Trade now contains a separate, server-only live-execution subsystem. It is deliberately independent from the existing Analytics Token and paper ledger. The current repository remains **disabled by default** because no broker trading token, account acceptance, or live-trading activation has been supplied.

## What was implemented

The subsystem includes a broker adapter with separate access-token configuration, order placement, modification, cancellation, order-book reads, short-term position reads, and funds/margin reads. It also includes an owner-scoped live control record, an explicit armed state, a persistent kill switch, idempotent client order IDs, a broker-order ledger, reconciliation, and an append-only audit trail.

The live risk gate checks bounded quantity, order notional, symbol exposure, gross exposure, open-order count, daily realized loss, and broker available margin. A failed reconciliation disarms live execution. An uncertain broker response is recorded as uncertain and must be reconciled before the same client order ID can be retried. The paper worker does not call this subsystem.

Agent Desk now shows a separate **Live execution boundary** panel. It is not a paper-fill control and does not automatically convert paper decisions into broker orders. The live order procedure requires an explicit owner session, enabled server configuration, broker configuration, a non-tripped kill switch, an armed control row, a fresh account reconciliation, and the exact activation phrase.

## Separate environment configuration

The read-only market token remains separate:

```env
UPSTOX_ANALYTICS_TOKEN=
```

The live broker configuration is separate and server-only:

```env
BROKER_ACCESS_TOKEN=
BROKER_API_BASE_URL=https://api.upstox.com/v2
BROKER_ORDER_BASE_URL=https://api-hft.upstox.com/v2
LIVE_TRADING_ENABLED=false
LIVE_TRADING_CONFIRMATION=
```

Do not put these values in browser variables, chat, source control, tests, screenshots, or research files. The activation flag must remain `false` until the acceptance work below is complete.

## Activation gates

The code does not claim that a configured token is enough. Before any private deployment could enable live orders, the owner must separately confirm the broker account, API permissions, NSE instrument mapping, product type, market hours, order types, applicable data and trading terms, risk limits, and operational recovery process. The owner must also reconcile the broker’s actual positions, order book, and available margin and test the system with the broker’s sandbox or an explicitly approved minimal-size rollout.

The default activation sequence is read-only account verification, broker sandbox or non-submitting contract tests, manual approval for each small live order, small exposure, continuous reconciliation, and only then any broader automation. A passing test suite or positive paper result is not proof of profitability.

## Current procedures

The owner-only tRPC surface is under `/api/trpc`:

- `lens.liveStatus` reads the live configuration and control state.
- `lens.liveReconcile` reads broker orders, positions, and funds and updates the local ledger.
- `lens.liveKillSwitch` controls the persistent fail-closed switch.
- `lens.liveArm` requires the exact `ENABLE_LIVE_TRADING` confirmation and enabled server configuration.
- `lens.liveDisarm` stops new live submissions without liquidating positions.
- `lens.liveOrders` reads the owner-scoped local broker-order ledger.
- `lens.liveOrder` is the only implemented submission path and refuses all requests unless every gate passes.
- `lens.liveModify` and `lens.liveCancel` require a freshly reconciled open broker order, the same activation gates, and persist pending or uncertain outcomes for later reconciliation.

No existing `agentStart`, `paperOrder`, or Shadow Desk procedure submits a broker order.

## Upstox contract used by the adapter

The adapter follows Upstox’s documented bearer-token order flow. Placement uses the documented order endpoint and fields such as instrument token, quantity, product, validity, order type, side, price, trigger price, disclosed quantity, and market protection. Account reconciliation uses the documented order-book, short-term-position, and funds-and-margin endpoints. Upstox documents order states including open, complete, cancelled, rejected, and pending states; the adapter preserves these states rather than treating an HTTP success as a fill.

Upstox’s documentation also states that order APIs share rate limits. The adapter therefore treats reconciliation and rate-limit failures as safety failures, not as a reason to retry blindly. It does not infer a fill from a timeout or an order-submission HTTP response.

## Not yet verified

No broker credential has been configured or used. No real order has been submitted, modified, cancelled, or reconciled by this repository. Broker sandbox behavior, exact account entitlements, order-type permissions, exchange acknowledgements, contract-note charges, and production operational latency remain owner acceptance work. The system cannot guarantee profit or prevent losses.

## References

[1]: https://upstox.com/developer/api-documentation/place-order/ "Upstox Place Order API"
[2]: https://upstox.com/developer/api-documentation/get-order-book/ "Upstox Get Order Book API"
[3]: https://upstox.com/developer/api-documentation/get-positions/ "Upstox Get Positions API"
[4]: https://upstox.com/developer/api-documentation/get-user-fund-margin/ "Upstox Get Fund And Margin API"
[5]: https://upstox.com/developer/api-documentation/appendix/order-status/ "Upstox Order Status Appendix"
[6]: https://upstox.com/developer/api-documentation/rate-limiting/ "Upstox API Rate Limits"
