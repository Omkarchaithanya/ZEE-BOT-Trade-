# What NSE Lens took from five open-source trading systems

_Manus AI · 1 December 2026_

> This historical review describes the project before the simulator controls were retired. See the [Live Agent guide](LIVE-EXECUTION.md) for the current scope. The research comparisons are not evidence of execution or profitability.

The most useful design was not another prediction model. It was a clearer boundary between what the app observed, what a rule decided using that evidence, and what a paper simulator modeled. NSE Lens now makes that distinction visible beside each decision. A missing input can block a hypothetical buy; a headline cannot create one. These findings are based on repository source and first-party documentation, not results from running the projects. No external framework code or trading integrations were imported.

## Evidence and decisions

**TradingAgents** separates equity, macro, quant and risk research. News is an input to that research, not a separate decision authority in the reviewed implementation. Its evidence store links outputs to evidence IDs and provenance; its numerical risk functions run separately from narrative reasoning. [1] [2] [19] NSE Lens uses a narrower version of the same pattern: an official-document link and the clocks for that metadata live in Intelligence Desk; Agent Desk keeps a timestamped, versioned guard verdict. The chat assistant receives no filing payload, cannot change the rule, and has no access to the virtual fill controls. No model-generated sentiment enters the strategy.

**QuantConnect LEAN** separates a candle's start from the point after its close when the candle can be delivered. Its fill-forward enumerator can move a copied bar's timestamp without observing a new trade. Its inspected equity limit model can assume a full modeled fill; that does not establish available depth. [3] [4] [5] NSE Lens retains its post-confirmation quote requirement and never promotes retained or copied candles to live decision evidence. Its virtual sizing is limited to a fraction of observed displayed depth. A modeled fill is not an exchange event.

**NautilusTrader** distinguishes event time from initialization time and uses a separate test clock for historical replay. The docs caution against treating the difference between event and initialization time as measured latency. Its sandbox and live interfaces share a core; they should not be confused with the absence of transaction capabilities. [6] [7] [8] NSE Lens records the provider's publication time, the app's response time and the first server observation of the visible revision separately. The worker samples the disclosure cache at the decision clock and never awaits the provider inside its ledger transaction. There is no execution adapter or real-money switch.

## Evaluation, not a promise of returns

**Freqtrade** documents a simulated wallet in dry-run, assumptions about intrabar order in backtesting, and a lookahead check that compares a full run with narrower runs. It notes that untriggered rules are not covered by that check. [9] [10] [11] NSE Lens keeps the historical lab separate from its current-market virtual ledger. Tests check late or expired filing evidence, vetoes, and risk exits without a filing response. The next step is replaying inputs truncated at each decision time, with unchanged symbol coverage, and comparing results against the full history. That check needs versioned data collected as it actually became available.

**Qlib** supplies concrete chronological training, validation and test intervals, plus recorder IDs, experiment settings, metrics and artifacts. A completed research run is not a promotion decision. [12] [13] NSE Lens already fingerprints a genuine historical upload and its assumptions. It does not train or automatically promote models. To test whether the new guard adds value, compare it with market-only on the same held-out sessions and costs, after capturing authorized point-in-time filing and quote histories. Include turnover, drawdown, event coverage, slippage sensitivity, and trade counts. Keep win probability blank until a model has separately demonstrated calibration.

None of the projects establishes NSE cash coverage, fast delivery of filings, realistic execution or an after-cost edge for this desk. Their software licenses also do not confer exchange or news-data rights. TradingAgents and LEAN are Apache-2.0; Freqtrade is GPLv3; NautilusTrader is LGPL-3.0, with an MPL-2.0 component in certain builds; Qlib is MIT. [14] [15] [16] [17] [18]

## References

[1]: https://github.com/TauricResearch/TradingAgents/blob/main/src/agents/builtin.generated.ts "TradingAgents specialist definitions"
[2]: https://github.com/TauricResearch/TradingAgents/blob/main/src/tools/evidence-store.ts "TradingAgents evidence store and citations"
[3]: https://www.quantconnect.com/docs/v2/writing-algorithms/key-concepts/time-modeling/periods "LEAN time modeling for bars"
[4]: https://github.com/QuantConnect/Lean/blob/master/Engine/DataFeeds/Enumerators/FillForwardEnumerator.cs "LEAN fill-forward enumerator"
[5]: https://github.com/QuantConnect/Lean/blob/master/Common/Orders/Fills/EquityFillModel.cs "LEAN equity fill model"
[6]: https://nautilustrader.io/docs/latest/concepts/data/ "NautilusTrader event and initialization times"
[7]: https://nautilustrader.io/blog/clocks-and-timers/ "NautilusTrader clocks and timers"
[8]: https://github.com/nautechsystems/nautilus_trader/blob/develop/docs/concepts/overview.md "NautilusTrader backtest sandbox and live architecture"
[9]: https://www.freqtrade.io/en/stable/configuration/#using-dry-run-mode "Freqtrade dry-run configuration"
[10]: https://www.freqtrade.io/en/stable/backtesting/ "Freqtrade backtest assumptions"
[11]: https://www.freqtrade.io/en/stable/lookahead-analysis/ "Freqtrade lookahead analysis and caveats"
[12]: https://github.com/microsoft/qlib/blob/main/examples/benchmarks/LightGBM/workflow_config_lightgbm_Alpha158.yaml "Qlib chronological benchmark configuration"
[13]: https://qlib.readthedocs.io/en/latest/component/recorder.html "Qlib experiment recorder"
[14]: https://github.com/TauricResearch/TradingAgents/blob/main/LICENSE "TradingAgents license"
[15]: https://github.com/QuantConnect/Lean/blob/master/LICENSE "LEAN license"
[16]: https://github.com/freqtrade/freqtrade/blob/develop/LICENSE "Freqtrade license"
[17]: https://github.com/nautechsystems/nautilus_trader "NautilusTrader licensing and component notes"
[18]: https://github.com/microsoft/qlib/blob/main/LICENSE "Qlib license"
[19]: https://github.com/TauricResearch/TradingAgents/blob/main/src/compute/risk.ts "TradingAgents deterministic risk functions"
