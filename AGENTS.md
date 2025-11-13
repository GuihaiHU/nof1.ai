# Repository Guidelines

## Project Structure & Module Organization
- `src/` hosts runtime code: `agents/` (strategy orchestration), `scheduler/` (monitors), `database/` (LibSQL), `api/` (Hono), plus shared `utils/` and `types/`.
- UI assets live in `public/`, operational notes in `docs/`, and reusable automation in `scripts/` (DB lifecycle, Docker, analytics).
- Keep generated artifacts (`dist/`, dumps, logs) out of git; stage only source and config updates.

## Build, Test, and Development Commands
- `npm run dev` — `tsx watch` with `.env` for rapid feedback.
- `npm run build` — `tsdown` compile to `dist/`; required before PM2 or Docker releases.
- `npm run start` — executes `dist/index.js` for production smoke checks.
- `npm run lint` / `npm run lint:fix` — Biome analysis and formatting.
- `npm run typecheck` — `tsc --noEmit` verification.
- Key ops helpers: `npm run trading:start`, `npm run trading:restart`, `npm run db:init`, `npm run db:check-consistency`, `npm run docker:up`, `npm run pm2:start`.

## Coding Style & Naming Conventions
- TypeScript with ES modules, 2-space indentation, single quotes unless interpolation is needed.
- Descriptive file names (`partialProfitMonitor.ts`) and camelCase identifiers; use PascalCase for classes, enums, and shared interfaces.
- Run Biome before every commit and avoid mixing formatting-only edits with logic changes.

## Testing Guidelines
- No Jest/Vitest harness yet; rely on `npm run typecheck`, `npm run lint`, and focused scripts such as `npm run analyze:trades` or `npm run db:check-consistency`.
- For scheduler or DB changes, capture before/after output from `scripts/db-status.sh` (or relevant logs) and link it in the PR.
- When fixing bugs, add a minimal reproduction script or documented scenario under `scripts/`.

## Commit & Pull Request Guidelines
- Follow Conventional Commits (`docs:`, `fix:`, `feat:`) and reference tickets with `(#id)` when relevant.
- PRs should describe the trading scenario touched, list verification commands (e.g., `npm run trading:restart`), and attach screenshots or logs for UI/API updates.
- Keep commits focused and update `README*.md` or `docs/` whenever user-facing behavior shifts.

## Security & Configuration Tips
- Never commit secrets; mirror sample values from `README.md` but keep actual Gate.io keys in your private `.env`.
- Treat `config/riskParams.ts` and other `src/config/` files as high risk; review diffs carefully and call them out in PR notes.
- Prefer Docker (`npm run docker:prod:up`) for remote runs so pm2 and compose share the same image.
