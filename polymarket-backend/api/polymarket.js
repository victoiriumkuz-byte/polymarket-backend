export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');

  const { slug } = req.query;
  if (!slug) return res.status(400).json({ error: 'slug required' });

  try {
    const url = `https://gamma-api.polymarket.com/events?slug=${slug}&limit=1`;
    const data = await fetch(url).then(r => r.json());
    res.json(data);
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
}
