// api/whales.js — Polymarket Whale Tracker
// Использует реальные публичные endpoints Polymarket

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(200).set(CORS).end();
  }
  Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v));

  const { action, address } = req.query;

  try {

    // ── 1. Крупные сделки — последние BUY > $10k ─────────────────
    if (!action || action === 'bigtrades') {
      const trades = await fetchData(
        '/trades?filterType=CASH&filterAmount=10000&limit=30&takerOnly=false'
      );
      const list = Array.isArray(trades) ? trades : [];
      // Дедупликация по кошельку — берём самую крупную сделку каждого
      const walletMap = {};
      list.forEach(t => {
        const key = t.proxyWallet;
        if (!walletMap[key] || (t.size * t.price) > (walletMap[key].size * walletMap[key].price)) {
          walletMap[key] = t;
        }
      });
      const unique = Object.values(walletMap)
        .sort((a, b) => (b.size * b.price) - (a.size * a.price))
        .slice(0, 20);
      return res.status(200).json({ trades: unique });
    }

    // ── 2. Позиции кошелька ──────────────────────────────────────
    if (action === 'positions' && address) {
      const data = await fetchData(
        `/positions?user=${address}&sizeThreshold=50&sortBy=CURRENT&sortDirection=DESC&limit=15`
      );
      return res.status(200).json({ positions: Array.isArray(data) ? data : [] });
    }

    // ── 3. Крупные держатели на горячих рынках ───────────────────
    if (action === 'bigmoves') {
      const markets = await fetchGamma(
        '/markets?active=true&order=volume24hr&ascending=false&limit=8'
      );
      if (!markets || !markets.length) {
        return res.status(200).json({ moves: [] });
      }

      const results = await Promise.allSettled(
        markets.slice(0, 5).map(m =>
          fetchData(`/positions?market=${m.conditionId}&sizeThreshold=5000&sortBy=CURRENT&sortDirection=DESC&limit=3`)
            .then(holders => ({ market: m, holders: Array.isArray(holders) ? holders : [] }))
        )
      );

      const moves = results
        .filter(r => r.status === 'fulfilled')
        .flatMap(r => {
          const { market, holders } = r.value;
          let yesPrice = null;
          try {
            const prices = typeof market.outcomePrices === 'string'
              ? JSON.parse(market.outcomePrices) : market.outcomePrices;
            yesPrice = Math.round(parseFloat(prices[0]) * 100);
          } catch {}
          return holders.map(h => ({
            market: { question: market.question, slug: market.slug, yesPrice, volume: market.volume },
            holder: {
              wallet: h.proxyWallet,
              name: h.name || h.pseudonym || shortAddr(h.proxyWallet),
              profileImage: h.profileImage || '',
              currentValue: h.currentValue,
              outcome: h.outcome,
              percentPnl: h.percentPnl,
            },
          }));
        });

      moves.sort((a, b) => (b.holder.currentValue || 0) - (a.holder.currentValue || 0));
      return res.status(200).json({ moves: moves.slice(0, 20) });
    }

    return res.status(400).json({ error: 'Unknown action. Use: bigtrades, positions, bigmoves' });

  } catch (e) {
    console.error('Whale API error:', e.message);
    return res.status(500).json({ error: e.message });
  }
}

async function fetchData(path) {
  const url = 'https://data-api.polymarket.com' + path;
  const resp = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(9000),
  });
  if (!resp.ok) throw new Error(`Data API ${resp.status}: ${path}`);
  return resp.json();
}

async function fetchGamma(path) {
  const url = 'https://gamma-api.polymarket.com' + path;
  const resp = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(9000),
  });
  if (!resp.ok) throw new Error(`Gamma API ${resp.status}: ${path}`);
  return resp.json();
}

function shortAddr(addr) {
  if (!addr) return 'Аноним';
  return addr.slice(0, 6) + '…' + addr.slice(-4);
}
