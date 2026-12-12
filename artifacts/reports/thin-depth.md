# PoolReplay validation · PASS

[Data provided by CoinGecko](https://www.coingecko.com/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com/)

Returns and drawdowns are percentages. Changes are applied minus baseline in percentage points (pp), USD or counts.

## Overview

| field | value |
| --- | --- |
| schema | poolreplay.validation.v1 |
| status | PASS |
| source | frozen |
| capturedUTC | 2026-12-02T05:50:56+00:00 |
| start | 2026-07-05T00:00:00.000Z |
| endExclusive | 2026-12-02T00:00:00.000Z |
| intervalSeconds | 86400 |
| intervals | 150 |
| pools | 9 |
| candles | 1278 |
| snapshotSHA256 | a5e236d08303c6aacf406a31dd6d5b45596d917137164dd54322a49d7dcf0928 |
| expectedSHA256 | a5e236d08303c6aacf406a31dd6d5b45596d917137164dd54322a49d7dcf0928 |
| attribution | Data provided by CoinGecko |
| attributionUrl | https://www.coingecko.com/ |
| onchainUrl | https://www.geckoterminal.com/ |

## Checks

| check | result | evidence |
| --- | --- | --- |
| Snapshot SHA-256 | PASS | Full bundled capture |
| OHLCV calendar | PASS | 1278 observations · 72 missing pool intervals |
| Source receipts | PASS | 18 SHA-256 references |
| Cohort sizes | PASS | 9 pools · 6 survivors |
| Equity timeline | PASS | 150 close boundaries per cohort |
| Order timing & depth | PASS | 289 intents across both cohorts |
| Blocked orders | PASS | 195 rejected · zero-cost rule |
| Fill accounting | PASS | 94 fills · price, units, fees & slippage |
| Ending NAV | PASS | Cash + marked inventory |
| LP fee bounds | PASS | 3 venues · 0 exclusions |

## Same-window comparison

| field | unit | deltaUnit | applied | baseline | delta |
| --- | --- | --- | --- | --- | --- |
| Net return | % | pp | -6.159233660887143 | 0.9574577829275288 | -7.116691443814672 |
| Max drawdown | % | pp | 24.191049933839327 | 32.21189507387615 | -8.020845140036823 |
| Slippage | USD | USD | 49.55226090784505 | 40.29509643918355 | 9.2571644686615 |
| Blocked orders | count | count | 125 | 55 | 70 |
| Survivor return | % | pp | -9.23885049133072 | 1.4361866743912932 | -10.675037165722014 |
| Survivorship gap | pp | pp | -3.0796168304435767 | 0.4787288914637644 | -3.558345721907341 |
| Filled orders | count | count | 47 | 66 | -19 |
| DEX fees | USD | USD | 21.08392929119582 | 36.38713196450455 | -15.303202673308729 |
| Network fees | USD | USD | 0.052875000000000026 | 0.07425000000000004 | -0.021375000000000012 |
| Final NAV | USD | USD | 8445.668970520157 | 9086.171200463477 | -640.5022299433203 |

## Replay inputs

| field | applied | baseline |
| --- | --- | --- |
| strategy | dca | dca |
| sleeveUsd | 1000 | 1000 |
| positionUsd | 100 | 100 |
| feeBps | 30 | 30 |
| impactModel | xyk | xyk |
| depthFactor | 0.005 | 0.5 |
| maxReservePct | 5 | 5 |
| stopPct | 25 | 25 |
| priorityLamports | 10000 | 10000 |
| solUsd | 75 | 75 |
| staleBars | 7 | 7 |

## LP inputs

| field | value |
| --- | --- |
| capital | 1000 |
| feeBps | 4 |
| widthPct | 25 |
| protocolPct | 0 |
| mode | full |
| baseMint | So11111111111111111111111111111111111111112 |

## Coverage

| pool | observed | missing | receipts | distressed |
| --- | --- | --- | --- | --- |
| Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE | 150 | 0 | 2 | false |
| 3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv | 150 | 0 | 2 | false |
| 5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6 | 150 | 0 | 2 | false |
| HfgjZDmexhFVD28Vkb1NbQwWeXP3uDcVTLPjSGHmRHhL | 150 | 0 | 2 | false |
| 4Ui9QdDNuUaAGqCPcDSp191QrixLzQiLxJ1Gnqvz3szP | 150 | 0 | 2 | false |
| C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg | 150 | 0 | 2 | false |
| DywR4cjNLhPy1dV9tBShpCbXoAAq3LN3Wajj9Gw64co9 | 144 | 6 | 2 | true |
| 5o4b3z5LETqM8EMspgp9WVpQt7CAx589hVrUFonTWywu | 134 | 16 | 2 | true |
| 3oa7uWWztewyUR27yP6NPVpde1XNuyAgfTBxhxxqPVTx | 100 | 50 | 2 | true |
