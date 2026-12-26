// Read the same store through its HTTP contract; never import athlete files.
if (process.argv.includes('--help')) {
  console.log('Usage: node read-day.mjs [YYYY-MM-DD]\nSet COACH_TOKEN and optional COACH_URL (default http://127.0.0.1:8788). Synthetic local service only.');
} else {
  try {
    const base = new URL(process.env.COACH_URL ?? 'http://127.0.0.1:8788');
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password ||
        base.pathname !== '/' || base.search || base.hash) throw new Error('COACH_URL must be a loopback HTTP origin.');
    if (!process.env.COACH_TOKEN) throw new Error('COACH_TOKEN is required.');
    const url = new URL('/api/day', base);
    if (process.argv[2]) url.searchParams.set('date', process.argv[2]);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.COACH_TOKEN}` },
      signal: AbortSignal.timeout(5000), redirect: 'error'
    });
    if (!response.ok) throw new Error(`Local service returned HTTP ${response.status}.`);
    console.log(JSON.stringify(await response.json(), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
