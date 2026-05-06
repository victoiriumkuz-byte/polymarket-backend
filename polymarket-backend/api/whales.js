// api/whales.js — Polymarket Whale Tracker backend
// Деплоить в: polymarket-backend-two.vercel.app/api/whales
// Использует публичный Polymarket Data API — без авторизации

const DATA_API = 'https://data-api.polymarket.com';

// CORS headers
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(200).setHeaders(CORS).end();
  }

  Object.entries(CORS).forEach(([k, v]) => res.setHeader(k, v));

  const { action, address, window: win = '7d' } = req.query;

  try {
    // ── 1. Leaderboard ──────────────────────────────────────────────
    if (!action || action === 'leaderboard') {
      const [byProfit, byVolume] = await Promise.all([
        fetchPM(`/leaderboard?window=${win}&limit=20&sortBy=PROFIT`),
        fetchPM(`/leaderboard?window=${win}&limit=20&sortBy=VOLUME`),
      ]);

      // Merge: combine profit and volume rankings, deduplicate
      const walletMap = {};
      (byProfit || []).forEach((t, i) => {
        walletMap[t.proxyWallet] = {
          ...t,
          profitRank: i + 1,
          volumeRank: null,
        };
      });
      (byVolume || []).forEach((t, i) => {
        if (walletMap[t.proxyWallet]) {
          walletMap[t.proxyWallet].volumeRank = i + 1;
        } else {
          walletMap[t.proxyWallet] = {
            ...t,
            profitRank: null,
            volumeRank: i + 1,
          };
        }
      });

      const traders = Object.values(walletMap)
        .sort((a, b) => (a.profitRank || 99) - (b.profitRank || 99))
        .slice(0, 20);

      return res.status(200).json({ traders, window: win });
    }

    // ── 2. Wallet positions (open bets) ─────────────────────────────
    if (action === 'positions' && address) {
      const positions = await fetchPM(
        `/positions?user=${address}&sizeThreshold=10&sortBy=CURRENT&sortDirection=DESC&limit=10`
      );
      return res.status(200).json({ positions: positions || [] });
    }

    // ── 3. Wallet recent activity (trades) ──────────────────────────
    if (action === 'activity' && address) {
      const activity = await fetchPM(
        `/activity?user=${address}&type=TRADE&limit=10`
      );
      return res.status(200).json({ activity: activity || [] });
    }

    // ── 4. Big trades — recent $10k+ trades on the whole platform ───
    if (action === 'bigmoves') {
      // Get top markets by volume first
      const markets = await fetchGamma(
        '/markets?active=true&order=volume24hr&ascending=false&limit=10'
      );

      if (!markets || !markets.length) {
        return res.status(200).json({ moves: [] });
      }

      // For top 5 markets get their top holders
      const holderPromises = markets.slice(0, 5).map(m =>
        fetchPM(`/positions?market=${m.conditionId}&sizeThreshold=1000&sortBy=CURRENT&limit=5`)
          .then(holders => ({ market: m, holders: holders || [] }))
          .catch(() => ({ market: m, holders: [] }))
      );

      const results = await Promise.all(holderPromises);

      const moves = results.flatMap(({ market, holders }) =>
        holders.map(h => ({
          market: {
            question: market.question,
            slug: market.slug,
            yesPrice: market.outcomePrices
              ? Math.round(parseFloat(JSON.parse(market.outcomePrices)[0]) * 100)
              : null,
            volume: market.volume,
          },
          holder: {
            wallet: h.proxyWallet,
            name: h.name || h.pseudonym || shortAddr(h.proxyWallet),
            currentValue: h.currentValue,
            size: h.size,
            outcome: h.outcome,
            pnlPct: h.percentPnl,
          },
        }))
      );

      // Sort by currentValue desc (biggest positions first)
      moves.sort((a, b) => (b.holder.currentValue || 0) - (a.holder.currentValue || 0));

      return res.status(200).json({ moves: moves.slice(0, 20) });
    }

    return res.status(400).json({ error: 'Unknown action' });

  } catch (e) {
    console.error('Whale API error:', e);
    return res.status(500).json({ error: e.message });
  }
}

// ── Helpers ──────────────────────────────────────────────────────────

async function fetchPM(path) {
  const url = DATA_API + path;
  const resp = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`Data API ${resp.status}: ${path}`);
  return resp.json();
}

async function fetchGamma(path) {
  const url = 'https://gamma-api.polymarket.com' + path;
  const resp = await fetch(url, {
    headers: { 'Accept': 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`Gamma API ${resp.status}: ${path}`);
  return resp.json();
}

function shortAddr(addr) {
  if (!addr) return '—';
  return addr.slice(0, 6) + '…' + addr.slice(-4);
}
