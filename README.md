# NSE Lens — Market Copilot

Private NSE cash-equity analysis and paper simulation; no order routing. Follow the [build and operations guide](docs/BUILD-AND-RUN.md) for protected Upstox setup, API contracts, risk limits, and the pending live-data acceptance checks. The [Threads reference review](docs/THREADS-REVIEW.md) explains which patterns influenced the build and which claims remain unverified.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

Built on Node 22, pnpm, React, Express, tRPC, Drizzle/MySQL and Manus OAuth. Keep the preview private and do not share exchange data obtained from Upstox.
