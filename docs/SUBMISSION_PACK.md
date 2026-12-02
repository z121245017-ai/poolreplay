# PoolReplay · Track 4 submission copy

**PoolReplay — Survivorship-Bias-Free Solana DEX Strategy Backtester & LP Fee-vs-IL Lab**

PoolReplay replays nine address-verified Solana DEX pools, including three distressed venues. A trader can inspect how a strategy changes when those venues are removed, how much each order loses to fees and modeled depth, and when a proposed order cannot execute. LPs can compare full-range or concentrated liquidity against holding the same entry inventory on Orca, Raydium and Meteora. [Data provided by CoinGecko](https://www.coingecko.com/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com/).

**Judges’ route.** Open the offline terminal. Compare returns and maximum drawdown. Switch the chart to Drawdown. Filter the order ledger to Blocked and expand an intent. In LP lab, select SOL/USDC, then change the liquidity shape. In Pool ledger, open a distressed address to verify its capture. Try October 12–16 in **Replay window · UTC**. The Meteora LIBRA/SOL pool keeps its funded sleeve across five days without an observation. In the concentrated planner, expand a venue to inspect the time-outside and observed-fee bounds. Live data accepts a Solana pool address.

**Measured example.** The frozen DCA run returns +0.9575% across nine pools and +1.4362% across six survivors. The +0.4787-point gap comes from three cash sleeves with 55 blocked orders. The survivor-only portfolio also suffers the larger drawdown. The capture includes three venues of the same distressed mint. The sample measures bias within this named cohort.

| Field | Published submission material |
|---|---|
| Track | Trading & Financial Markets, Solana mainnet paper research |
| Working demo | [Self-contained HTML](../dist/offline.html) |
| Video | [English hard-captioned 1080p demo](demo_poolreplay_1080p.mp4) |
| Build, screenshots, methods | [README](../README.md) |
| Historical observations | [Normalized snapshot](../data/solana_pools_snapshot_20261202.json) and [original response ledger](../data/requests.json) |
| Results | [Structured default statements](statements/statements.json), [CSV](statements/statements.csv) and [reconciliation](qa/reconciliation.json) and [18 independent replay scenarios](qa/review-math.json) |

Published links — Public repository: https://github.com/z121245017-ai/poolreplay · Live interactive demo: https://z121245017-ai.github.io/poolreplay/ · 89s 1080p demo video: https://github.com/z121245017-ai/poolreplay/releases/download/v1.1.0/demo_poolreplay_1080p.mp4 · Deadline: December 15, 2026 at 23:59 UTC (December 16 at 07:59 Beijing time). [Official listing](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/)
