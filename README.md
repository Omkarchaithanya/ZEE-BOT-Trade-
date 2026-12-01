# NSE Lens — Market Copilot

Private NSE cash-equity analysis and paper simulation; no order routing. In Manus **Preview → Agent Desk**, the owner can start a bounded, rule-driven paper session using real-time market observations. The agent has its own virtual account. Neither the agent nor the copilot places broker orders.

To configure later in your own server checkout, copy [`.env.example`](.env.example) to an ignored `.env`, insert your Manus owner email and read-only Upstox Analytics Token locally, then restart. In managed Preview, use protected Development settings. No token is required to read the documentation or review the locked desk. A standalone checkout still needs its own authorized Manus authentication and a migrated MySQL connection.

The [build and operations guide](docs/BUILD-AND-RUN.md) documents configuration, the agent’s rulebook and risk limits, and the pending in-session acceptance checks. The [Threads reference review](docs/THREADS-REVIEW.md) separates the design ideas from unverified performance claims.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

Built on Node 22, pnpm, React, Express, tRPC, Drizzle/MySQL and Manus OAuth. Keep the preview private and do not share exchange data obtained from Upstox.
