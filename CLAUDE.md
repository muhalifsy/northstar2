# Northstar Portfolio — canonical project

This is the **only** working copy of this app. It is a git repo (`git remote -v`
to confirm) and has `wrangler.toml`. Any other `yatırım_takip*` folder on this
machine is stale/abandoned — do not edit or deploy from it.

- Live URL: https://northstar2.suleymannet.workers.dev
- Cloudflare Worker name: `northstar2`
- D1 database: `northstar2` (binding `DB`)
- Deploy: `wrangler deploy` from this directory. Pushing to `main` also deploys
  (Cloudflare Workers Builds is connected to the GitHub repo).

## Where things live (worker)

Open only the module you need — don't read the whole tree.

- `_worker.js` — router (`export default` fetch/scheduled) and cron entry only
- `worker/http.js` json / cors / parseBody · `worker/util.js` date + symbol helpers
- `worker/auth.js` register/login/session/admin, `requireUser`
- `worker/db.js` `ensure*Db` table setup (+ manual corporate actions)
- `worker/portfolio.js` portfolio / settings / calculated-cache / TR / crypto / cash-flow handlers
- `worker/market/quotes.js` current prices (Yahoo, Stooq, TradingView BIST, BTC-TRY)
- `worker/market/candles.js` candle/history endpoints, D1 candle cache. Every candle goes through
  `cleanCandlePrices` (close must be > 0; Yahoo sends null for holidays and `Number(null)` is 0)
- `worker/market/crypto.js` crypto prices + history (Yahoo, Binance, CoinGecko, CoinPaprika)
- `worker/market/rates.js` USD/TRY rates, GS3M, TCMB TL deposit curve, yields
- `worker/market/tr-sources.js` ALTINS1 / DMLKT / CCCX / Investing / Döviz / HisseNet scrapers
- `worker/market/splits.js` split scan · `worker/data/` built-in fallback series
- `worker/market/candle-years.js` candle year rows (read cache over `market_candles`), hourly build/check step
- `worker/market/quality.js` price-data quality: finds frozen/missing stretches in held symbols' stored
  closes, fills them from other sources (CNN Türk, İş Yatırım, Stooq, Investing, crypto APIs) only after
  checking against trade prices or good stored days; only held periods are scanned; hourly step +
  `GET /api/market-quality` (Status page), `POST /api/market-quality/scan {symbols}` to scan now.
  Repaired dates are protected from later re-fetches (`worker/market/quality-meta.js`).
- `worker/market/levels.js` Levels page API: the user's ticker list (`user_settings` key `levels`, max 50),
  `GET/PUT /api/levels`, `POST /api/levels/add` (finds the market of a typed ticker). Levels are computed
  once per market day from closed daily candles and kept in `market_meta` (`levels:<market>:<series>`);
  a few out-of-date tickers are recomputed per request and the page asks again while `pending > 0`.
  USA/BIST use the shared candle series; crypto uses OKX spot `<BASE>-USDT`, UTC days, as its own series.
  Open positions join the list on their own: the page sends them to `POST /api/levels/sync {held, markets}`,
  which adds missing ones as `auto: true` rows (own cap, outside the 50) and drops auto rows no longer held —
  only in `markets` whose portfolio loaded. Rows the user typed in never drop. The page shows a Watchlist
  group, then USA / BIST / Crypto held groups, collapsible (`collapsed` in the same setting).
- `worker/market/levels-calc.js` the level formulas (pure); tests with real candles:
  `node --test worker/market/levels-calc.test.js`

## D1 rows read (free plan: 5M/day)

D1 bills rows read, not bytes. Never read one row per day per symbol on a page
load. Daily candles are served from `market_candle_years` (one JSON row per
symbol per year); `market_candles` stays the source of truth and every write
still goes through `saveMarketCandles`, which merges into the year rows. A
symbol is read from year rows only after its `year = 0` marker exists; the
hourly cron walks all symbols, builds missing ones and rewrites drifted years.
Progress: `GET /api/candle-years/status`. "Latest value" lookups use one
`LIMIT 1` query per series, never an unbounded `IN (...)`.

When testing locally, do not point a local front end at the live API — every
page load there costs tens of thousands of live rows read.

`worker/` is in `.assetsignore` — anything under it must never be served publicly.

## Personal data stays out of the code

The GitHub repo is public and everything outside `worker/` is served to anyone.
Never put portfolio rows, cash flows, usernames or exports in source files —
they live only in D1. Portfolio / TR / crypto / cash-flow saves replace the
whole table, so `js/api.js` refuses to save a kind whose load failed
(`state.dataLoadErrors`) and the worker refuses an empty list without
`confirmEmpty`. Backups go outside this folder (e.g. `C:\claude\northstar2-yedek`).

Each list also carries a revision (`user_settings` key `revision:<kind>`): GET returns it, a
save sends `baseRevision` and is refused with `code: "stale"` when another device saved in
between, so an old copy can never overwrite newer data.

Market data endpoints (`/api/history`, `/api/quotes`, `/api/candles`, `/api/rates`, …) need a
signed-in user (`SIGNED_IN_MARKET_PATHS` in `_worker.js`); front-end calls must go through
`apiFetch` or send `authHeaders()`.

USD/TRY is a daily TCMB series (`market_data_points` series `TCMB_USD_TRY`, every business day
from 2021-11-01; the hourly job fills missing days, `POST /api/rates/fill` does it now). Charts load
it whole via `GET /api/rates/series?start=`. A date may borrow a stored rate from at most 5 days
before it; never let an older rate stand in silently.

`TODAY_ISO` is the date in Europe/Istanbul, fixed per page load; `js/shell.js` reloads a page
brought back into view on a later day.

## Where things live (front end, native ES modules, no bundler)

All text the user sees is English, and the US market is shown as "USA". The
internal names (`abd` keys, ids, `js/abd.js`, D1 tables) keep their old spelling.

- `app.js` — entry only: `bindEvents()` + `boot()`. Loaded as `app.js?v=...`, so
  **no module may import from `app.js`** (a second URL = a second copy that runs
  `bindEvents()` before `state` exists). Shell-level functions go in `js/shell.js`.
- `js/state.js` constants, `elements`, `state` · `js/util.js` format/date helpers
- `js/shell.js` boot, show app/auth, active view, preloads · `js/auth.js` login/register/admin
- `js/api.js` apiFetch/authFetch, load/persist portfolios · `js/settings.js` tax, rebuy, manual values, calculated cache
- `js/positions.js` cycles, deposit shadow, P/L cells, summaries (shared ABD/TR/crypto)
- `js/lot-matching.js` which buy a sale is taken from (pure; `node --test tests/lot-matching.test.js`).
  Default is oldest buy first. A sale row may name a buy (`fromId` = the buy row's `id`, column `from_id`)
  and a buy may be kept apart (`separate`, column `is_separate`): it then shows as a position of its own
  and only sales naming it touch it. Both are set in the editors' movement lists. TR rows already pair
  each buy piece with its sale, so TR only has `separate`. Row ids are kept across saves for this.
- `js/abd.js` · `js/tr.js` · `js/crypto.js` per-market rows, edit forms, prices/candles
- `js/interest.js` deposit / USD carry accrual · `js/splits.js` split page + split fields
- `js/cashflow.js` cash-flow tab, status strip · `js/performance.js` performance chart, value-at-date
- `js/quarter.js` years/quarter tables + charts · `js/audit.js` audit rows · `js/charts.js` SVG candles/lines, ticks
- `js/daily-rows.js` daily chart rows saved in D1 (`calculated_cache` key `daily-rows`), reused per day
  until an entry dated on/before it, its month's prices/rates or the split list change; bump
  `DAILY_ROWS_VERSION` whenever the row calculation changes
- `js/levels.js` Levels page: price ladder per ticker (values sorted by price, colour per kind), Show menu, list edits.
  Rows reorder by drag within their group (ticker or empty spot; mouse after a small move, touch after a
  long press); dragging switches the sort to "As added" and saves the whole list. Ticker badges carry a pastel market
  tint matching the main chart's index colours (USA/BIST/Crypto); market picker and × show on Watchlist rows only when
  Edit (next to the Watchlist heading) is toggled on.
- `js/break-even.js` break-even price of an open holding (pure; `node --test tests/break-even.test.js`): price at
  which selling every open share, after tax on the gain over the FIFO basis and the sale fee, pays back the deposit
  shadow balance. Levels shows it as `BE` on held tickers and as an inline-editable `BUY` target price on Watchlist
  tickers (same Show key `be` and blue colour; unset `BUY` sits on the far left as `--`, stored as `target` on the
  saved ticker in `user_settings`; TL-bought BTC never joins the USD crypto row).
- `js/mobile.js` phone page menu: sets `body[data-mobile-page]` + the active view; `mobile.css` shows each page's parts

## Phone layout

There is no separate mobile site. `mobile.css` (loaded after `style.css`)
reshapes the same markup for phones: position rows become cards, the tabs
become a bottom bar, wide tables scroll inside their panel. Its media query —
`(max-width: 720px), (pointer: coarse) and (max-height: 500px)` — is mirrored
by `isPhoneLayout()` in `js/util.js` for the few JS spots that must know
(chart width/labels in `js/quarter.js`). Edit-form inputs sit in
`<label class="edit-field" data-label>` wrappers, which are `display: contents`
on desktop. Desktop must stay pixel-identical: put phone rules in `mobile.css`,
not `style.css`. `manifest.webmanifest` makes it installable to the home screen.

## Before every deploy

Diff local files against the live site first — do not trust that the local
working tree matches what's deployed:

```
curl -s https://northstar2.suleymannet.workers.dev/ -o /tmp/live_index.html
curl -s https://northstar2.suleymannet.workers.dev/app.js -o /tmp/live_app.js
curl -s https://northstar2.suleymannet.workers.dev/style.css -o /tmp/live_style.css
diff <(tr -d '\r' < index.html) <(tr -d '\r' < /tmp/live_index.html)
diff <(tr -d '\r' < app.js) <(tr -d '\r' < /tmp/live_app.js)
diff <(tr -d '\r' < style.css) <(tr -d '\r' < /tmp/live_style.css)
curl -s https://northstar2.suleymannet.workers.dev/mobile.css | tr -d '\r' | diff -q <(tr -d '\r' < mobile.css) - >/dev/null || echo "DIFF mobile.css"
for f in js/*.js; do curl -s "https://northstar2.suleymannet.workers.dev/$f" | tr -d '\r' | diff -q <(tr -d '\r' < "$f") - >/dev/null || echo "DIFF $f"; done
```

After deploying front-end changes, open the site in a fresh tab and check the
console — a module load error leaves the page blank without a server error.

If these diffs show large unexpected differences before you've made any edits,
STOP — you are probably in the wrong directory or the live site has changes
not yet pulled. Do not deploy until the discrepancy is understood.

`git status` should also be clean (or only contain your intended edits) before
deploying.
