// BTC mining calculator. No build step, no dependencies.
// Edit CONFIG first, the rest can stay as is.

const CONFIG = {
  // BTC receive address for the donation box. Leave empty to hide it.
  donationAddress: 'bc1q2u850q4980stp2x6fu73l4y8x3y5w54jlfwwek',
  // Your repo, used for the footer link.
  repoUrl: 'https://github.com/CleanCodeVerified/btc-mining-calculator',
  // How often to re-fetch price and difficulty.
  refreshMs: 5 * 60 * 1000,
  requestTimeoutMs: 12000,
  // Efficiency assumed in the $1000/week panel, in J/TH.
  goalEfficiencyJPerTH: 15,
  // Rough new ASIC price per TH/s, only used for the capex estimate.
  goalPricePerTH: 18,
};

const HASH_UNITS = {
  'H/s': 1,
  'kH/s': 1e3,
  'MH/s': 1e6,
  'GH/s': 1e9,
  'TH/s': 1e12,
  'PH/s': 1e15,
  'EH/s': 1e18,
};

const BLOCKS_PER_DAY = 144;
const HALVING_INTERVAL = 210000;

// Only used when both the APIs and the cache are unavailable.
const FALLBACK = { price: 95000, difficulty: 1.5e14, height: 945000 };

const PRESETS = [
  { id: '', label: 'Custom', hashrate: null },
  { id: 'bitaxe', label: 'Bitaxe Gamma (~1.2 TH/s)', hashrate: 1.2, unit: 'TH/s', watts: 18, cost: 130 },
  { id: 's19jpro', label: 'Antminer S19j Pro (104 TH/s)', hashrate: 104, unit: 'TH/s', watts: 3068, cost: 1500 },
  { id: 's21pro', label: 'Antminer S21 Pro (234 TH/s)', hashrate: 234, unit: 'TH/s', watts: 3510, cost: 4500 },
  { id: 's21xp', label: 'Antminer S21 XP Hyd (473 TH/s)', hashrate: 473, unit: 'TH/s', watts: 5676, cost: 9000 },
  { id: 'rtx4090', label: 'RTX 4090, solo (~0.13 TH/s)', hashrate: 0.13, unit: 'TH/s', watts: 450, cost: 1800 },
];

const STORAGE_INPUTS = 'btc-calc-inputs-v1';
const STORAGE_MARKET = 'btc-calc-market-v1';

const $ = (id) => document.getElementById(id);

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function nf(min, max) {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
}

function money(value, digits) {
  if (digits === undefined) digits = 2;
  if (!isNum(value)) return '-';
  const abs = Math.abs(value);
  const d = abs !== 0 && abs < 1 ? 4 : digits;
  return (value < 0 ? '-$' : '$') + nf(d, d).format(abs);
}

function moneyCompact(value) {
  if (!isNum(value)) return '-';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e9) return sign + '$' + nf(0, 1).format(abs / 1e9) + 'B';
  if (abs >= 1e6) return sign + '$' + nf(0, 1).format(abs / 1e6) + 'M';
  if (abs >= 1e4) return sign + '$' + nf(0, 0).format(abs);
  return money(value);
}

function num(value, digits) {
  if (!isNum(value)) return '-';
  return nf(0, digits === undefined ? 2 : digits).format(value);
}

function sats(value) {
  if (!isNum(value)) return '-';
  return nf(0, 0).format(Math.round(value));
}

function btc(value) {
  if (!isNum(value)) return '-';
  if (value !== 0 && Math.abs(value) < 1e-4) return value.toExponential(3) + ' BTC';
  return nf(2, 8).format(value) + ' BTC';
}

function hashrateLabel(hs) {
  if (!isNum(hs)) return '-';
  if (hs >= 1e18) return num(hs / 1e18, 2) + ' EH/s';
  if (hs >= 1e15) return num(hs / 1e15, 2) + ' PH/s';
  if (hs >= 1e12) return num(hs / 1e12, 2) + ' TH/s';
  if (hs >= 1e9) return num(hs / 1e9, 2) + ' GH/s';
  if (hs >= 1e6) return num(hs / 1e6, 2) + ' MH/s';
  if (hs >= 1e3) return num(hs / 1e3, 2) + ' kH/s';
  return num(hs, 2) + ' H/s';
}

function parseNum(str) {
  if (typeof str !== 'string') return NaN;
  const clean = str.replace(/[\s,_$]/g, '');
  return clean === '' ? NaN : Number(clean);
}

function setText(id, text) {
  const node = $(id);
  if (node) node.textContent = text;
}

const market = {
  price: null,
  difficulty: null,
  height: null,
  at: null,
  stale: false,
};

let inputs = null;

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CONFIG.requestTimeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function readCachedMarket() {
  try {
    const raw = localStorage.getItem(STORAGE_MARKET);
    if (!raw) return false;
    const m = JSON.parse(raw);
    if (isNum(m.price) && isNum(m.difficulty) && isNum(m.height)) {
      market.price = m.price;
      market.difficulty = m.difficulty;
      market.height = m.height;
      market.at = isNum(m.at) ? m.at : null;
      market.stale = true;
      return true;
    }
  } catch (e) {
    // corrupted cache, ignore
  }
  return false;
}

function writeCachedMarket() {
  try {
    localStorage.setItem(STORAGE_MARKET, JSON.stringify({
      price: market.price,
      difficulty: market.difficulty,
      height: market.height,
      at: market.at,
    }));
  } catch (e) {
    // storage blocked or full
  }
}

async function loadMarket() {
  setStatus('loading', 'Fetching price and difficulty...');

  const results = await Promise.allSettled([
    fetchJson('https://mempool.space/api/v1/prices'),
    fetchJson('https://mempool.space/api/v1/mining/hashrate/3d'),
    fetchJson('https://mempool.space/api/blocks/tip/height'),
  ]);

  let got = 0;

  if (results[0].status === 'fulfilled' && isNum(results[0].value && results[0].value.USD)) {
    market.price = results[0].value.USD;
    got++;
  } else {
    // CoinGecko as a backup price source.
    try {
      const cg = await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd');
      if (isNum(cg && cg.bitcoin && cg.bitcoin.usd)) {
        market.price = cg.bitcoin.usd;
        got++;
      }
    } catch (e) {
      // keep whatever price we had
    }
  }

  if (results[1].status === 'fulfilled' && isNum(results[1].value && results[1].value.currentDifficulty)) {
    market.difficulty = results[1].value.currentDifficulty;
    got++;
  }

  if (results[2].status === 'fulfilled' && isNum(results[2].value)) {
    market.height = Math.floor(results[2].value);
    got++;
  }

  if (got > 0) {
    market.at = Date.now();
    market.stale = false;
    writeCachedMarket();
  }

  if (isNum(market.price) && isNum(market.difficulty) && isNum(market.height)) {
    if (market.stale) {
      setStatus('error', 'Offline, using cached data from ' + timeAgo(market.at));
    } else {
      setStatus('live', 'Live, updated ' + timeAgo(market.at));
    }
  } else {
    market.price = FALLBACK.price;
    market.difficulty = FALLBACK.difficulty;
    market.height = FALLBACK.height;
    market.at = null;
    market.stale = true;
    setStatus('error', 'Live data unreachable, showing placeholder values');
  }

  render();
}

function setStatus(kind, text) {
  const dot = $('statusDot');
  const label = $('statusText');
  if (dot) dot.className = 'dot ' + kind;
  if (label) label.textContent = text;
}

function timeAgo(ts) {
  if (!isNum(ts)) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 45) return 'just now';
  if (s < 90) return '1 min ago';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 7200) return '1 hr ago';
  if (s < 86400) return Math.round(s / 3600) + ' hr ago';
  return Math.round(s / 86400) + ' d ago';
}

function readInputs() {
  const hashrate = parseNum($('hashrate').value);
  const unit = $('unit').value;
  return {
    hashrate,
    unit,
    hs: isNum(hashrate) ? hashrate * (HASH_UNITS[unit] || 1) : NaN,
    watts: parseNum($('watts').value),
    rate: parseNum($('rate').value),
    poolFee: parseNum($('poolFee').value),
    hardwareCost: parseNum($('hardwareCost').value) || 0,
  };
}

function applyInputs(inp) {
  if (isNum(inp.hashrate)) $('hashrate').value = String(inp.hashrate);
  if (inp.unit && HASH_UNITS[inp.unit]) $('unit').value = inp.unit;
  if (isNum(inp.watts)) $('watts').value = String(inp.watts);
  if (isNum(inp.rate)) $('rate').value = String(inp.rate);
  if (isNum(inp.poolFee)) $('poolFee').value = String(inp.poolFee);
  if (isNum(inp.hardwareCost)) $('hardwareCost').value = String(inp.hardwareCost);
}

function populatePresets() {
  const sel = $('preset');
  if (!sel) return;
  for (const p of PRESETS) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    sel.appendChild(opt);
  }
}

function applyPreset(id) {
  const p = PRESETS.find((x) => x.id === id);
  const hint = $('presetHint');
  if (!p || p.hashrate === null) {
    if (hint) hint.textContent = 'Pick a rig to fill in typical numbers, or edit anything below.';
    return;
  }
  $('hashrate').value = String(p.hashrate);
  $('unit').value = p.unit;
  $('watts').value = String(p.watts);
  $('hardwareCost').value = String(p.cost);
  if (hint) hint.textContent = 'Preset values are typical, not exact. Check your own unit.';
  onInputsChanged();
}

function onInputsChanged() {
  inputs = readInputs();
  saveInputs();
  render();
  updateUrl(inputs);
}

function saveInputs() {
  try {
    localStorage.setItem(STORAGE_INPUTS, JSON.stringify({
      hashrate: $('hashrate').value,
      unit: $('unit').value,
      watts: $('watts').value,
      rate: $('rate').value,
      poolFee: $('poolFee').value,
      hardwareCost: $('hardwareCost').value,
    }));
  } catch (e) {
    // ignore
  }
}

function restoreInputs() {
  // A shared link wins over whatever was saved locally.
  const fromUrl = readUrl();
  if (fromUrl) {
    applyInputs(fromUrl);
    return;
  }
  try {
    const raw = localStorage.getItem(STORAGE_INPUTS);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return;
    applyInputs({
      hashrate: parseNum(String(saved.hashrate === undefined ? '' : saved.hashrate)),
      unit: saved.unit,
      watts: parseNum(String(saved.watts === undefined ? '' : saved.watts)),
      rate: parseNum(String(saved.rate === undefined ? '' : saved.rate)),
      poolFee: parseNum(String(saved.poolFee === undefined ? '' : saved.poolFee)),
      hardwareCost: parseNum(String(saved.hardwareCost === undefined ? '' : saved.hardwareCost)) || 0,
    });
  } catch (e) {
    // ignore
  }
}

function updateUrl(inp) {
  if (!window.history || !window.history.replaceState) return;
  const params = new URLSearchParams();
  params.set('hs', String(inp.hashrate));
  params.set('u', inp.unit);
  params.set('w', String(inp.watts));
  params.set('r', String(inp.rate));
  params.set('f', String(inp.poolFee));
  if (inp.hardwareCost) params.set('c', String(inp.hardwareCost));
  history.replaceState(null, '', '#' + params.toString());
}

function readUrl() {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return null;
  const p = new URLSearchParams(hash);
  if (!p.has('hs')) return null;
  return {
    hashrate: parseNum(p.get('hs') || ''),
    unit: HASH_UNITS[p.get('u')] ? p.get('u') : 'TH/s',
    watts: parseNum(p.get('w') || ''),
    rate: parseNum(p.get('r') || ''),
    poolFee: parseNum(p.get('f') || ''),
    hardwareCost: parseNum(p.get('c') || '') || 0,
  };
}

function compute(inp) {
  if (!inp || !isNum(inp.hs) || inp.hs <= 0) return null;
  if (!isNum(inp.watts) || inp.watts < 0) return null;
  if (!isNum(inp.rate) || inp.rate < 0) return null;
  if (!isNum(inp.poolFee) || inp.poolFee < 0 || inp.poolFee >= 100) return null;
  if (!isNum(market.price) || !isNum(market.difficulty)) return null;

  const networkHs = market.difficulty * Math.pow(2, 32) / 600;
  const share = inp.hs / networkHs;

  const height = isNum(market.height) ? market.height : FALLBACK.height;
  const epoch = Math.floor(height / HALVING_INTERVAL);
  const subsidy = 50 / Math.pow(2, epoch);

  const btcPerDay = share * BLOCKS_PER_DAY * subsidy;
  const grossPerDay = btcPerDay * market.price;
  const feePerDay = grossPerDay * (inp.poolFee / 100);

  const kW = inp.watts / 1000;
  const powerPerDay = kW * 24 * inp.rate;

  const netPerDay = grossPerDay - feePerDay - powerPerDay;
  const breakEvenRate = kW > 0 ? (grossPerDay - feePerDay) / (kW * 24) : NaN;
  const roiDays = inp.hardwareCost > 0 && netPerDay > 0 ? inp.hardwareCost / netPerDay : NaN;

  return {
    inp,
    networkHs,
    share,
    height,
    epoch,
    subsidy,
    btcPerDay,
    satsPerDay: btcPerDay * 1e8,
    grossPerDay,
    feePerDay,
    powerPerDay,
    netPerDay,
    netPerWeek: netPerDay * 7,
    netPerMonth: netPerDay * 30.4375,
    netPerYear: netPerDay * 365,
    breakEvenRate,
    roiDays,
    price: market.price,
    difficulty: market.difficulty,
  };
}

// Revenue per H/s per day after pool fee, at current market conditions.
function revenuePerHsPerDay(c) {
  const afterFee = 1 - c.inp.poolFee / 100;
  return (BLOCKS_PER_DAY * c.subsidy * c.price * afterFee) / c.networkHs;
}

// Hashrate needed to net targetPerDay, at the efficiency set in CONFIG.
function goalMath(c, targetPerDay) {
  const eff = CONFIG.goalEfficiencyJPerTH;
  const revPerHs = revenuePerHsPerDay(c);
  const powerPerHs = ((eff / 1e12) / 1000) * 24 * c.inp.rate;
  const marginPerHs = revPerHs - powerPerHs;

  if (marginPerHs <= 0) {
    const powerPerDollar = ((eff / 1e12) / 1000) * 24;
    return {
      achievable: false,
      revPerHs,
      powerPerHs,
      breakEvenRateForEff: revPerHs / powerPerDollar,
    };
  }

  const hsNeeded = targetPerDay / marginPerHs;
  const thNeeded = hsNeeded / 1e12;
  const wattsNeeded = thNeeded * eff;

  return {
    achievable: true,
    hsNeeded,
    thNeeded,
    wattsNeeded,
    powerCostPerDay: (wattsNeeded / 1000) * 24 * c.inp.rate,
    capex: thNeeded * CONFIG.goalPricePerTH,
    s21ProEquivalents: thNeeded / 234,
    marginPerHs,
  };
}

function formatDate(date) {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function renderHalving() {
  const fill = $('epochFill');
  if (!isNum(market.height)) {
    setText('halvingEta', 'waiting for data');
    setText('halvingDays', '-');
    setText('halvingBlocks', '-');
    setText('halvingDate', '-');
    setText('halvingSubsidy', '-');
    return;
  }

  const height = market.height;
  const epoch = Math.floor(height / HALVING_INTERVAL);
  const nextHeight = (epoch + 1) * HALVING_INTERVAL;
  const remaining = nextHeight - height;
  const msLeft = remaining * 600 * 1000;
  const subsidy = 50 / Math.pow(2, epoch);
  const progress = (height % HALVING_INTERVAL) / HALVING_INTERVAL;

  setText('halvingEta', 'block ' + nf(0, 0).format(nextHeight));
  setText('halvingDays', nf(0, 0).format(Math.floor(msLeft / 86400000)));
  setText('halvingBlocks', nf(0, 0).format(remaining));
  setText('halvingDate', formatDate(new Date(Date.now() + msLeft)));
  setText('halvingSubsidy', num(subsidy, 4) + ' to ' + num(subsidy / 2, 4) + ' BTC');

  if (fill) {
    fill.style.width = (progress * 100).toFixed(1) + '%';
    fill.parentElement.setAttribute('aria-valuenow', (progress * 100).toFixed(0));
  }
}

function render() {
  const inp = readInputs();
  inputs = inp;
  renderHalving();
  const c = compute(inp);

  if (!c) {
    renderEmpty();
    return;
  }

  const head = $('outNetDay');
  head.textContent = money(c.netPerDay);
  head.classList.remove('flat');
  head.classList.toggle('neg', c.netPerDay < 0);

  const signed = (id, value) => {
    const node = $(id);
    node.textContent = money(value);
    node.classList.toggle('neg', value < 0);
  };
  signed('outNetWeek', c.netPerWeek);
  signed('outNetMonth', c.netPerMonth);
  signed('outNetYear', c.netPerYear);

  setText('outBtcDay', btc(c.btcPerDay));
  setText('outSatsDay', sats(c.satsPerDay) + ' sats');
  setText('outGross', money(c.grossPerDay));
  setText('outFee', '-' + money(c.feePerDay));
  setText('outPower', '-' + money(c.powerPerDay));
  setText('outShare', formatShare(c.share));
  setText('outBreakEven', isNum(c.breakEvenRate) ? money(c.breakEvenRate, 4) + ' / kWh' : '-');
  setText('outRoi', isNum(c.roiDays) ? formatDays(c.roiDays) : (inp.hardwareCost > 0 ? 'never' : 'add cost'));

  renderGoal(c);
  renderSensitivity(c);
  renderDonation();
}

function renderEmpty() {
  const head = $('outNetDay');
  head.textContent = '-';
  head.classList.remove('neg');
  head.classList.add('flat');

  ['outNetWeek', 'outNetMonth', 'outNetYear'].forEach((id) => setText(id, '-'));
  ['outBtcDay', 'outSatsDay', 'outGross', 'outFee', 'outPower', 'outShare', 'outBreakEven', 'outRoi']
    .forEach((id) => setText(id, '-'));

  $('goalBody').innerHTML = '<p class="muted">Enter a hashrate, power draw and electricity price to see this.</p>';
  $('sensBody').innerHTML = '<tr><td colspan="4" class="muted">Enter valid inputs to see this table.</td></tr>';
}

function formatShare(share) {
  if (!isNum(share)) return '-';
  if (share >= 0.0001) return (share * 100).toFixed(4) + '%';
  if (share >= 1e-8) return (share * 1e6).toFixed(3) + ' ppm';
  return share.toExponential(2);
}

function formatDays(d) {
  if (!isNum(d)) return '-';
  if (d > 3650) return num(d / 365, 1) + ' years';
  if (d > 730) return num(d, 0) + ' days';
  if (d > 90) return num(d / 30.4375, 1) + ' months';
  return num(d, 1) + ' days';
}

function goalCell(k, v) {
  return '<div><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
}

function renderGoal(c) {
  const body = $('goalBody');
  if (!body) return;

  const target = 1000 / 7;
  const g = goalMath(c, target);
  const eff = CONFIG.goalEfficiencyJPerTH;

  if (!g.achievable) {
    body.innerHTML =
      '<p class="goal-bad"><strong>Not achievable at scale.</strong> At ' + money(c.inp.rate, 4) +
      '/kWh a modern ASIC (' + eff + ' J/TH) spends more on power per hash than it earns. ' +
      'More machines just lose more money. No hashrate gets you to $1,000/week.</p>' +
      '<p>At ' + eff + ' J/TH, break-even electricity is currently about <strong>' +
      money(g.breakEvenRateForEff, 4) + ' / kWh</strong>. You would need power cheaper than that, ' +
      'plus hardware and hosting, just to stop losing money.</p>' +
      '<p class="muted">You need cheaper electricity, or the BTC price and network conditions have to change.</p>';
    return;
  }

  const summary = c.netPerDay >= target
    ? '<p class="goal-good"><strong>Your setup clears it.</strong> At current price and difficulty your rig nets about ' +
      money(c.netPerWeek) + ' per week.</p>'
    : '';

  body.innerHTML =
    summary +
    '<p>To net <strong>$1,000 per week</strong> ($' + num(target, 2) + '/day) at ' +
    money(c.inp.rate, 4) + '/kWh and ' + eff + ' J/TH efficiency, you would need roughly:</p>' +
    '<div class="goal-grid">' +
      goalCell('Hashrate needed', hashrateLabel(g.hsNeeded)) +
      goalCell('Power draw', num(g.wattsNeeded, 0) + ' W') +
      goalCell('Electricity cost', money(g.powerCostPerDay) + ' / day') +
      goalCell('Rough ASIC capex', '~' + moneyCompact(g.capex)) +
      goalCell('Equivalent S21 Pros', '~' + num(g.s21ProEquivalents, 1)) +
      goalCell('Pool fee', num(c.inp.poolFee, 1) + '%') +
    '</div>' +
    '<p class="muted">Mining income scales with hashrate, and hashrate costs money and power. The capex figure is a rough ' +
    money(CONFIG.goalPricePerTH, 0) + '/TH estimate. Real quotes vary, and used hardware is cheaper but less efficient.</p>';
}

function renderSensitivity(c) {
  const tbody = $('sensBody');
  if (!tbody) return;

  const rates = [0.02, 0.04, 0.06, 0.08, 0.10, 0.12, 0.15, 0.20];
  if (isNum(c.inp.rate) && c.inp.rate > 0 && !rates.some((r) => Math.abs(r - c.inp.rate) < 1e-9)) {
    rates.push(c.inp.rate);
    rates.sort((a, b) => a - b);
  }

  const kW = c.inp.watts / 1000;
  const afterFee = c.grossPerDay - c.feePerDay;
  const rows = [];

  for (const rate of rates) {
    const net = afterFee - kW * 24 * rate;
    const cls = net < 0 ? ' class="neg"' : '';
    const current = Math.abs(rate - c.inp.rate) < 1e-9 ? ' class="current"' : '';
    rows.push(
      '<tr' + current + '>' +
        '<td>' + money(rate, 2) + '</td>' +
        '<td' + cls + '>' + money(net) + '</td>' +
        '<td' + cls + '>' + money(net * 7) + '</td>' +
        '<td' + cls + '>' + moneyCompact(net * 365) + '</td>' +
      '</tr>'
    );
  }

  tbody.innerHTML = rows.join('');
}

function renderDonation() {
  const block = $('donationBlock');
  const code = $('donationAddress');
  const link = $('repoLink');
  if (link && CONFIG.repoUrl) link.href = CONFIG.repoUrl;
  if (!block || !code) return;

  const addr = (CONFIG.donationAddress || '').trim();
  if (addr) {
    code.textContent = addr;
    block.hidden = false;
  } else {
    block.hidden = true;
  }
}

function debounce(fn, ms) {
  let t;
  return function () {
    const args = arguments;
    clearTimeout(t);
    t = setTimeout(() => fn.apply(null, args), ms);
  };
}

function init() {
  populatePresets();
  restoreInputs();

  const debounced = debounce(onInputsChanged, 160);

  ['hashrate', 'watts', 'rate', 'poolFee', 'hardwareCost'].forEach((id) => {
    const node = $(id);
    if (node) node.addEventListener('input', debounced);
  });

  const unit = $('unit');
  if (unit) unit.addEventListener('change', onInputsChanged);

  const preset = $('preset');
  if (preset) preset.addEventListener('change', (e) => applyPreset(e.target.value));

  // Editing a preset's numbers switches the dropdown back to Custom.
  ['hashrate', 'watts', 'unit'].forEach((id) => {
    const node = $(id);
    if (node) {
      node.addEventListener('input', () => {
        if (preset && preset.value) preset.value = '';
      });
    }
  });

  const shareBtn = $('shareBtn');
  if (shareBtn) {
    shareBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        shareBtn.textContent = 'Copied';
      } catch (e) {
        shareBtn.textContent = 'Copy failed';
      }
      setTimeout(() => { shareBtn.textContent = 'Copy link'; }, 1600);
    });
  }

  const copyDonation = $('copyDonation');
  if (copyDonation) {
    copyDonation.addEventListener('click', async () => {
      const addr = (CONFIG.donationAddress || '').trim();
      if (!addr) return;
      try {
        await navigator.clipboard.writeText(addr);
        copyDonation.textContent = 'Copied';
      } catch (e) {
        copyDonation.textContent = 'Select and copy';
      }
      setTimeout(() => { copyDonation.textContent = 'Copy'; }, 1600);
    });
  }

  const refreshBtn = $('refreshBtn');
  if (refreshBtn) refreshBtn.addEventListener('click', () => loadMarket());

  if (readCachedMarket()) {
    render();
    setStatus('loading', 'Refreshing market data...');
  } else {
    render();
  }

  loadMarket();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (!market.at || Date.now() - market.at > CONFIG.refreshMs)) {
      loadMarket();
    }
  });

  setInterval(() => {
    if (document.visibilityState === 'visible') loadMarket();
  }, CONFIG.refreshMs);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
