// NPS Trust (npstrust.org.in) downloads. Public, no login; it wants a browser-like User-Agent.
import { parseTrust, type Nav } from './nps_lib.ts';

const H = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://npstrust.org.in/' };

async function get(url: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: H });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

/** Every scheme's newest NAV (one date, ~280 rows). */
export async function trustLatest(): Promise<Nav[]> {
  const rows = parseTrust(await get('https://npstrust.org.in/nav-report-excel'));
  if (!rows.length) throw new Error('NPS Trust dump had no rows');
  return rows;
}

/** One scheme's history, newest first. months = 12 for the last year, 0 for everything (since 2008). */
export async function trustHistory(code: string, months = 0): Promise<Nav[]> {
  const q = new URLSearchParams({
    navcatdataxls: `PFM${code.slice(2, 5)}`,
    navyearselxls: months > 0 ? String(months) : '1', // '1' (and 2, 3, 5) = the full history
    navsubdataxls: code,
  });
  return parseTrust(await get(`https://npstrust.org.in/scheme-wise-nav-report-excel?${q}`));
}
