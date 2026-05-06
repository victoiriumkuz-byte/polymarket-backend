// api/whales.js — Polymarket Whale Tracker v2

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

  const { action, address, window: win = 'all' } = req.query;

  try {

    // ── 1. Крупные сделки с фильтрацией по периоду ────────────────
    if (!action || action === 'bigtrades') {
      // window: 1d, 7d, 30d, all
      const now = Math.floor(Date.now() / 1000);
      const windowSeconds = { '1d': 86400, '7d': 604800, '30d': 2592000 };
      const startTs = windowSeconds[win] ? now - windowSeconds[win] : null;

      let url = '/trades?filterType=CASH&filterAmount=10000&limit=50&takerOnly=false';
      if (startTs) url += `&start=${startTs}`;

      const trades = await fetchData(url);
      const list = Array.isArray(trades) ? trades : [];

      // Дедупликация — самая крупная сделка каждого кошелька
      const walletMap = {};
      list.forEach(t => {
        const cash = (t.size || 0) * (t.price || 0);
        const key = t.proxyWallet;
        if (!walletMap[key] || cash > (walletMap[key]._cash || 0)) {
          walletMap[key] = { ...t, _cash: cash };
        }
      });

      const unique = Object.values(walletMap)
        .sort((a, b) => b._cash - a._cash)
        .slice(0, 20);

      return res.status(200).json({ trades: unique, window: win });
    }

    // ── 2. Позиции кошелька ───────────────────────────────────────
    if (action === 'positions' && address) {
      const data = await fetchData(
        `/positions?user=${address}&sizeThreshold=50&sortBy=CURRENT&sortDirection=DESC&limit=15`
      );
      return res.status(200).json({ positions: Array.isArray(data) ? data : [] });
    }

    // ── 3. Крупные держатели — топ позиции на горячих рынках ──────
    if (action === 'bigmoves') {
      // Используем trades без фильтра по сумме, берём крупные по рынкам
      const trades = await fetchData(
        '/trades?filterType=CASH&filterAmount=5000&limit=100&takerOnly=false'
      );
      const list = Array.isArray(trades) ? trades : [];

      // Группируем по рынку (slug), находим самые горячие
      const marketMap = {};
      list.forEach(t => {
        const key = t.slug || t.conditionId || 'unknown';
        if (!marketMap[key]) {
          marketMap[key] = {
            question: t.title || '',
            slug: t.slug || t.eventSlug || '',
            conditionId: t.conditionId || '',
            totalVolume: 0,
            biggestHolder: null,
          };
        }
        const cash = (t.size || 0) * (t.price || 0);
        marketMap[key].totalVolume += cash;
        if (!marketMap[key].biggestHolder || cash > marketMap[key].biggestHolder._cash) {
          marketMap[key].biggestHolder = { ...t, _cash: cash };
        }
      });

      const moves = Object.values(marketMap)
        .filter(m => m.biggestHolder && m.question)
        .sort((a, b) => b.totalVolume - a.totalVolume)
        .slice(0, 20)
        .map(m => {
          const h = m.biggestHolder;
          const isYes = (h.outcome || '').toLowerCase() === 'yes';
          const yp = h.price ? Math.round(h.price * 100) : null;
          return {
            market: {
              question: m.question,
              slug: m.slug,
              yesPrice: isYes ? yp : (yp ? 100 - yp : null),
              volume: m.totalVolume,
            },
            holder: {
              wallet: h.proxyWallet,
              name: h.name || h.pseudonym || shortAddr(h.proxyWallet),
              profileImage: h.profileImage || '',
              currentValue: h._cash,
              outcome: h.outcome,
              side: h.side,
            },
          };
        });

      return res.status(200).json({ moves });
    }

    return res.status(400).json({ error: 'Unknown action' });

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

function shortAddr(addr) {
  if (!addr) return 'Аноним';
  return addr.slice(0, 6) + '…' + addr.slice(-4);
}
