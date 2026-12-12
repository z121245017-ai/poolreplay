# PoolReplay

A Solana DEX strategy backtester and LP fee-versus-impermanent-loss lab. Open **[the offline terminal](dist/offline.html)** to replay 150 calendar days across nine real pools. The [89-second demonstration](docs/demo_poolreplay_1080p.mp4) shows the working terminal.

[Data provided by CoinGecko](https://www.coingecko.com/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com/).

## What the replay found

July 5 through December 1, 2026 UTC. The same liquidity-filtered DCA rule used a $1,000 sleeve for every pool and a $100 order budget. The frozen sample holds 1,278 real daily candles. Three LIBRA/SOL venues share one base mint. They qualify on both measured close drawdown and low captured reserves.

| Default replay | All 9 pools | 6 survivors |
|---|---:|---:|
| Net return | +0.9575% | +1.4362% |
| Maximum drawdown | 32.2119% | 42.0136% |
| Closed-cycle wins | 3 / 6 | 3 / 6 |
| DEX fees | $36.3871 | $36.3871 |
| Solana base / priority fees | $0.02475 / $0.04950 | $0.02475 / $0.04950 |
| Modeled slippage | $40.2951 | $40.2951 |
| Blocked order intents | 55 | 0 |

The survivorship illusion gap is **+0.4787288915 percentage points**. All 55 intents in the three distressed pools exceeded modeled depth. Their sleeves stayed in cash, diluting both the gains and the drawdown of the six invested sleeves. Each run discloses the sign of its measured gap, including reversals.

The full cohort keeps every selected address through the common end date. The comparison deliberately removes addresses using end-of-window evidence. Discovery used named mints and a long-tail stress screen. This sampling design can still miss historical pools that discovery no longer returns. The figures describe a pool-level stress sample with repeated exposure to two mainstream base assets and one distressed mint.

## Setup

Open `dist/offline.html` directly in a modern Chromium browser. The data, React runtime, styles and chart ship in that one file. All four workspace pages work from disk. From disk, **Live data** requires **Allow live requests on this tab** before **Load live pool** can contact a provider. The hosted reader remains opt-in through **Load live pool**.

Choose **Thin depth**, **Breakout** or **Data gap** for a one-click stress replay. **Pin current** keeps the current parameters as a reference on the same dates. Adjust the budget or fee, then press **Apply assumptions**. **Validation report** exports JSON, Markdown and CSV checks independently of the original **Export statements** menu. See the [sample report](artifacts/reports/thin-depth.md) and [offline browser receipt](artifacts/offline-qa.json).

For the source workflow use Node 24 and npm. Python 3.9+ verifies original response bytes. The release ZIP includes a dependency cache tested on macOS arm64 with Node 24.14.1. On other platforms npm can obtain native tooling with a normal online install.

```sh
# Run inside the extracted release
shasum -a 256 -c SHA256SUMS
npm ci --offline --cache ./vendor/npm-cache --no-audit --no-fund
npm test
npm run verify:data
npm run build
npm run dev
```

For a source checkout without the release cache, use `npm ci`. Dependency auditing uses npm's public advisory service. Run `npm audit` and `npm audit --omit=dev` with network access. The test runner is Vitest 4.1.12. The lockfile has no Tinypool dependency.

### CLI and reconciliation

```sh
npm run cli -- backtest
npm run cli -- backtest --params '{"strategy":"momentum","positionUsd":150,"feeBps":20}'
npm run cli -- backtest --from 2026-10-12 --through 2026-10-16
npm run cli -- lp --lp '{"mode":"range","widthPct":20,"feeBps":4}'
npm run cli -- export --out .work/report
python3 scripts/reconcile.py .work/report
python3 scripts/review-math.py
python3 -m unittest discover -s tests -p test_capture.py
```

Both dates are inclusive UTC calendar days. The frozen terminal offers the same control under **Replay window · UTC**. From October 12–16, the Meteora LIBRA/SOL address has zero observed bars. It retains its $1,000 cash sleeve and generates zero orders. Shortening the window preserves the original sample membership and starts every sleeve in cash. Each strategy warms up with observations inside the selected dates.

The CLI accepts `--data path` for a normalized dataset and `--base mint` for a stable-quoted LP comparison. `--params` overrides any execution parameter listed in the JSON statement. `--lp` overrides LP assumptions. The CLI and browser import the same TypeScript engine. The full default export is included in [docs/statements](docs/statements).

`statements.json` and `statements.csv` carry one corresponding record per table and row index. The canonical CSV stores JSON-typed scalar cells, preserving nulls, absence, booleans and numeric precision. Individual CSV files provide spreadsheet-friendly views. Both formats include attributed source links. Statement schema 1.1 distinguishes the candle open (`barTime`), the time the signal became observable (`signalTime`), and the modeled execution or NAV boundary (`time`). The final December 1 daily close is valued at December 2, 00:00 UTC. Ending cash and marked open inventory reconcile to equity even when a sale cannot fill. Orders appear in both cohorts when applicable. The default run contains 121 full-cohort intents and 66 survivor intents. **187 exported rows** includes that overlap.

### Strategy and risk conventions

| Rule | Decision at the last observed close | Execution |
|---|---|---|
| Liquidity-filtered DCA | Buy after the first observed candle and every seventh observed bar thereafter while funded | Next real open, subject to modeled depth |
| Momentum breakout | Enter above the prior five closes’ maximum. Exit below their mean | Next real open |
| Mean reversion band | Enter at more than 5% below the mean of the preceding five closes. Exit on recovering the mean | Next real open |

Each sleeve holds cash plus base-token units marked in USD. A close-based stop takes priority and uses all-in average entry cost. A scheduled terminal close attempts a sale only when that actual bar exists. A rejected exit retains the units with their disclosed mark. After seven missing clock bars, the prior-volume depth proxy is too old to execute a new order. The default stress mark is zero until a real observation arrives. Missing bars never generate trades. The orders table distinguishes a rejected intent, an observed zero price and a valuation haircut.

For a gross USD-equivalent input `g`, DEX fee `f` and one-side depth `D`, the constant-product swap retains the fraction `D / (D + g(1-f))` after the fee. The linear model retains `1 - g(1-f)/D`. A buy receives net USD-equivalent output divided by the open price. A sell converts input units at the same reference price. Both sides report execution price, impact bps, fee dollars, slippage dollars, originating signal and fill candle. Order budget includes one base fee and the configured priority fee converted at the assumed SOL/USD price. Defaults are 30 DEX bps, 5,000 base lamports, 10,000 priority lamports and $75/SOL. [Solana fee documentation](https://solana.com/docs/core/fees)

Historical tick depth and reserves are absent from OHLCV. One-side depth defaults to 50% of the previous observed candle’s USD volume. Orders above 5% of that proxy receive `UNEXECUTABLE_LIQUIDITY`. The snapshot TVL is used for cohort classification. A known zero TVL blocks trades only from its observation time onward. Slippage increases with order size at fixed depth. Portfolio P&L also depends on price exposure and which orders pass the liquidity and stop rules. Monotonicity tests hold the market path and filled intentions fixed.

Each cohort’s raw USD equity is divided by its own starting capital. The chart indexes both to 100. Drawdown uses the running peak including initial cash. Win rate is positive fully closed cycles divided by all closed cycles. Sharpe uses sample standard deviation of aligned simple returns, zero risk-free rate and a 365-day clock. Calmar uses annualized geometric return divided by maximum drawdown. Undefined ratios and a missing survivor cohort display an em dash.

### LP inventory and assumptions

The planner matches **base and USDC quote mint addresses**, then aligns venues at a shared, positive opening price and a later common observed endpoint. A pool with insufficient observations or captured TVL of zero gets an explicit disposition. It invests at the first open and values inventory at the last close. The USDC quote is modeled at $1. Real bar volume is summed in USD.

For a price ratio `r`, full-range IL relative to holding the entry inventory is `2√r / (1+r) − 1`. At 2× it is −5.7190958418%, at 4× it is −20%. The concentrated scenario uses bounds `[P₀/(1+w), P₀(1+w)]` and inventory `x = L(1/√P* − 1/√Pᵤ)`, `y = L(√P* − √Pₗ)` with price clamped to those bounds. The initial inventory is also the holding benchmark. [Concentrated-liquidity mathematics](https://app.uniswap.org/whitepaper-v3.pdf)

Full-range share is `capital/(captured TVL+capital)`. A range scales capital by `1/(1−1/√(1+w))` before estimating the share. Fee income uses actual observed USD volume times the assumed fee rate, retained LP fraction and estimated active share. The default scenario uses 4 bps and zero protocol take. Range eligibility uses close-in-range observed candles. The **Closes outside** statistic counts observed closes. Calendar-time bounds use each bar’s high and low: fully outside bars contribute to the lower limit, while crossing and missing intervals can widen the upper limit. Fee bounds count the volume certainly or possibly in range under the same fee-rate and liquidity-share assumptions. Missing-interval volume is unknown. The common scenario abstracts each venue’s tick/bin distribution, dynamic fees, intrabar path, rebalance costs, incentives and future TVL changes.

**Net vs hold** equals ending LP inventory plus modeled fees minus ending holding value. **Net P&L** uses initial capital as its baseline. Break-even volume divides the positive divergence cost by the fee rate, share and observed eligible-volume fraction. An unreachable break-even displays explicitly. Values are scenario estimates for the observed history.

## How CoinGecko API is used

[Data provided by CoinGecko](https://www.coingecko.com/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com/).

| Public route on GeckoTerminal | Product use |
|---|---|
| `/networks/solana/tokens/{mint}/pools` | Verified SOL and JUP discovery, same-mint venue comparison, live sibling explorer |
| `/search/pools?query=LIBRA&network=solana` | Historical stress addresses, retained with metadata and original bytes |
| `/networks/solana/pools/{address}` | Validate an arbitrary live pool and its base/quote mints |
| `/networks/solana/pools/{address}/ohlcv/{frame}` | USD candles, actual volume, closed-bar signals and LP valuation |
| `/networks/solana/pools/{address}/trades` | Optional inspection of recent swaps, including time, direction and USD value |

Public base is `https://api.geckoterminal.com/api/v2`. Enter a complimentary Analyst key in **Live data** to select `https://pro-api.coingecko.com/api/v3/onchain` via the `x-cg-pro-api-key` header. The key stays in local browser storage until cleared. The reader supports day, hour, minute and keyed second bars, paging older history with an exclusive cursor. Provider coverage and plan determine depth. HTTP 429 and 503 can trigger one retry within the original timeout, honoring Retry-After. Exhausted retries, HTTP 500, timeouts and invalid responses restore the labeled frozen cohort. A successful empty OHLCV response keeps the queried address on its original clock with a cash-only outcome. Leaving Live data cancels the outstanding read. A keyed request has an eight-page limit and rejects incomplete coverage. [Pool history reference](https://docs.coingecko.com/reference/pool-ohlcv-contract-address) · [Pool metadata reference](https://docs.coingecko.com/reference/pool-address) · [Environment placeholder](.env.example)

[data/requests.json](data/requests.json) records URLs, byte counts, capture times in UTC and SHA-256 for original bodies in [data/raw](data/raw). [The snapshot](data/solana_pools_snapshot_20261202.json) binds each address and both mints to its exact metadata and OHLCV receipts. `npm run verify:data` reconstructs it byte for byte. `scripts/collect.py` preserves captured bodies on repeat runs. The freeze ends before December 2 UTC and drops out-of-window observations.

## How Solana is used

All pool identities, token mints, OHLCV and swaps come from Solana mainnet DEX pools. The frozen set includes SOL/USDC on Orca, Raydium CLMM and Meteora, JUP/USDC on two venues, JUP/SOL and three LIBRA/SOL venues. Base and priority fees are converted from lamports per modeled transaction. The application is a read-only paper simulator.

## Built from 1 Dec 2026 onwards

PoolReplay was started on December 2, 2026 for Superteam × CoinGecko Long Tail Track 4. The engine, frontend, data capture, reconciliation, browser checks and demo were built together as a standalone project. The code is MIT-licensed. [Track listing](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/) · [LICENSE](LICENSE) · [NOTICE](NOTICE)

## Screen captures

Each image is a direct Chromium capture from the local product. Source credit for all four images is [Data provided by CoinGecko](https://www.coingecko.com/).

![Cohort returns and actual costs beside the observed equity curves](docs/screenshots/01-cohort-replay.png)

![Full-range LP scenario across three SOL and USDC venues](docs/screenshots/02-lp-comparison.png)

![Distressed pool evidence showing the address and original response digests](docs/screenshots/03-pool-evidence.png)

![A blocked order and its depth, units, fees and execution status](docs/screenshots/04-blocked-order.png)

## Verification

[Review findings and verified counterexamples](docs/qa/DEEP_REVIEW.md) · [Independent price-to-order reconstruction](docs/qa/review-math.json) · [Mathematical reconciliation](docs/qa/reconciliation.json) · [Four Chromium viewports and screenshot bounds](docs/qa/chromium.json) · [Keyless browser live receipt](docs/qa/live-public.json) · [Video geometry and three frame comparisons](docs/qa/video.json) · [Unpacked release checks](docs/qa/unpacked.json) · [Privacy and credential scan](docs/qa/privacy.json).

Use `npm run check` for static checks and `npm run qa:offline` for the two offline viewports, sample downloads and screenshots in [artifacts](artifacts). For an optional browser rerun, use `npm run qa:browser` with Chromium installed (`CHROME_PATH` can point to the executable). `node scripts/live-smoke.mjs` explicitly opts into two public reads. Video regeneration requires FFmpeg, ffprobe and the Playwright recording binary. Use `PLAYWRIGHT_BROWSERS_PATH=.work/pw-cache node node_modules/playwright-core/cli.js install ffmpeg` and then `PLAYWRIGHT_BROWSERS_PATH=.work/pw-cache node scripts/video.mjs`. The source ZIP and portable HTML support the frozen evaluation independently of those optional tools.
