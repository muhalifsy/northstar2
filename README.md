# Northstar Portfolio

A self-hosted, multi-asset personal portfolio tracker that runs entirely on
the Cloudflare edge — Turkish equities (BIST), US equities, crypto, and cash
flow in one place. Frontend and API ship together as a single Cloudflare Worker
with Static Assets, backed by a D1 (SQLite) database. No servers to run, no
build step, vanilla ES modules.

> Northstar is a personal-finance **application**, not a library. It is open
> source so others can self-host their own instance and learn from the edge
> patterns it uses (single-request bulk pricing, provider fallback chains,
> D1 year-packed candles, and self-healing price quality checks). Your own
> financial data lives only in *your* D1 database — nothing personal ships in
> this repository.

## Features

- **Multi-asset tracking** — BIST (TR), US equities (USA), crypto, and
  cash-flow accounts, each with its own transaction ledger, FIFO / explicit lot
  matching, and cost-basis logic.
- **Levels price ladder** — per-ticker support/resistance levels (DK, Fib, TK,
  MA/EMA, 52-week range, ATH, and open-position break-even `BE`) across Watchlist
  and held USA / BIST / Crypto groups.
- **Live pricing with fallback chains** — quotes and historical candles are
  pulled from multiple providers with automatic failover:
  - Crypto: OKX (Levels), CoinGecko (pro/demo), Binance, CoinPaprika, Yahoo
  - US / BIST equities: Yahoo Finance, Stooq, TradingView scanner (bulk BIST),
    plus TR sources (İş Yatırım, CNN Türk, Ak Yatırım, Investing)
  - FX & yields: TCMB (daily USD/TRY & TL deposit curve), FRED / Federal Reserve (GS3M)
- **Edge-efficient market data** — yearly JSON candle cache
  (`market_candle_years`) to keep D1 rows-read well inside the 5M/day free tier,
  incremental candle refresh, browser daily-row caching (`calculated_cache`),
  and an hourly cron (`15 * * * *`) handling crypto tails, candle-year packing,
  price-data quality repair, chunked split scans, and FX/yield refreshes.
- **Data quality & safety** — frozen/missing close detection verified against
  recorded trade prices (`Status` tab), empty-save protection, and optimistic
  revision locking (`baseRevision`) across devices.
- **Corporate actions** — automatic chunked stock-split detection, manual
  corporate action overrides, and dividend tracking.
- **Auth & multi-user** — PBKDF2-SHA256 password hashing, session tokens,
  IP/username rate limiting, and an admin approval flow.

## Architecture

| File / Directory | Role |
|------------------|------|
| `index.html`, `app.js`, `style.css`, `mobile.css`, `js/` | Static frontend (vanilla ES modules, desktop + mobile PWA, no bundler) |
| `_worker.js`, `worker/` | Cloudflare Worker — serves `/api/*`, hourly `scheduled()` cron, and static `ASSETS` |
| `_headers`, `.assetsignore` | CSP / security headers and static-asset exclusions |
| `schema.sql` | Complete D1 schema (`CREATE TABLE IF NOT EXISTS` for all tables and indexes) |
| `wrangler.toml` | Worker name, `[assets]` directory, D1 `DB` binding, and hourly `15 * * * *` cron |
| `tests/`, `worker/market/*.test.js` | Native Node (`node --test`) unit tests |

The worker exposes a REST API (`/api/portfolio`, `/api/tr-portfolio`,
`/api/crypto-portfolio`, `/api/cash-flow`, `/api/levels`, `/api/quotes`,
`/api/candles`, `/api/history`, `/api/splits`, `/api/rates`,
`/api/market-quality`, `/api/auth/*`, …). The D1 binding name is `DB`.

## Setup (one time)

1. Create an empty D1 database:
   ```bash
   wrangler d1 create northstar2
   ```
2. Update `database_id` in `wrangler.toml` with the new database ID.
3. Load the schema:
   ```bash
   wrangler d1 execute northstar2 --remote --file=schema.sql
   ```
4. *(Optional)* Add provider API keys as Worker secrets for higher rate limits:
   `COINGECKO_PRO_API_KEY` / `COINGECKO_DEMO_API_KEY`, `COINPAPRIKA_API_KEY`.
   The app degrades gracefully to public endpoints without them.

## Development & Tests

Run unit tests (Node 20+):
```bash
node --test tests/*.test.js worker/market/*.test.js
```

Local preview with Wrangler (local D1):
```bash
wrangler dev
```

## Deploy

Pushing to `main` triggers an automatic Cloudflare Workers Builds deploy.
Manual deploy:
```bash
wrangler deploy
```

## Tech stack

Cloudflare Workers + Static Assets · Cloudflare D1 (SQLite) · Cloudflare Cron
Triggers · Vanilla JavaScript (ES modules, no framework, no build step).

## License

[MIT](LICENSE)
