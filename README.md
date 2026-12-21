# BTC Mining Calculator

A free, open-source Bitcoin mining profitability calculator. It pulls live BTC price and network difficulty from mempool.space and shows what a rig actually earns after power and pool fees.

Live demo: https://cleancodeverified.github.io/btc-mining-calculator/

## Features

- Live price, difficulty and chain height from mempool.space, no API key needed
- Block subsidy derived from the current block height, so it stays correct across halvings
- Net profit per day, week, month and year
- Break-even electricity price
- Hardware payback time
- Profit at different electricity prices
- A panel showing what $1,000 a week would actually require in hashrate, power and hardware
- Halving countdown with estimated date, blocks remaining and progress through the current epoch
- Shareable links: all inputs are stored in the URL hash
- No dependencies, no build step, no tracking, no cookies
- Falls back to cached data if the APIs are unreachable

## Run locally

Open `index.html` in a browser, or serve the folder:

```
python -m http.server 8080
```

Then visit http://localhost:8080.

## Configuration

Settings are at the top of `app.js`:

```js
const CONFIG = {
  donationAddress: 'bc1q2u850q4980stp2x6fu73l4y8x3y5w54jlfwwek',
  repoUrl: 'https://github.com/CleanCodeVerified/btc-mining-calculator',
  refreshMs: 5 * 60 * 1000,
  requestTimeoutMs: 12000,
  goalEfficiencyJPerTH: 15,
  goalPricePerTH: 18,
};
```

- `repoUrl`: used for the footer link.
- `goalEfficiencyJPerTH`: ASIC efficiency assumed in the $1,000/week panel. 15 J/TH is a typical modern air-cooled unit.
- `goalPricePerTH`: rough new ASIC price per TH/s, only used for the capex estimate.

## How the math works

| Quantity | Formula |
| --- | --- |
| Network hashrate | difficulty * 2^32 / 600 |
| Your share | your hashrate / network hashrate |
| Block subsidy | 50 / 2^floor(height / 210000) |
| BTC per day | your share * 144 * block subsidy |
| Gross per day | BTC per day * price |
| Net per day | gross - pool fee - (kW * 24 * $/kWh) |
| Break-even electricity | (gross - pool fee) / (kW * 24) |
| Payback | hardware cost / net per day |

## What it leaves out

- Transaction fees per block, so revenue is slightly understated
- Difficulty growth, which lowers revenue per machine over time
- Downtime: most home rigs run 90-97% of the time, not 100%
- Cooling, shipping, import duty, resale value and taxes

If a result looks too good, one of these is usually why.

## Roadmap

- Multi-coin support (KAS, XMR, LTC/DOGE)
- Difficulty history chart
- CSV export

## Contributing

Issues and pull requests are welcome. Please keep the project dependency-free.

## License

MIT. See [LICENSE](LICENSE).

## Disclaimer

Estimates only, not financial advice. Mining profitability depends on price, difficulty, uptime and your real power draw, all of which change. Verify with your own measurements before buying hardware.
