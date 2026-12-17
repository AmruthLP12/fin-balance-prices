// Pure helpers for the NPS NAV job: parse the official daily file and npsnav.in's
// history, and compare the two. NAVs are integer micro-rupees (51.7386 -> 51738600).
export type Nav = { code: string; pfm: string; pfmName: string; name: string; date: string; micro: number };

const micro = (s: string | number) => Math.round(Number(s) * 1e6);

// Official file (NPS CRA / Protean, NAV_File_DDMMYYYY.zip -> .out), one line per scheme:
//   12/11/2026,PFM001,SBI PENSION FUNDS PRIVATE LIMITED,SM001001,SBI PENSION FUND SCHEME - CENTRAL GOVT,51.7386
// The date is MM/DD/YYYY.
const LINE = /^(\d\d)\/(\d\d)\/(\d{4}),(PFM\d+),(.*?),([A-Z]{2}\d+),(.*),(\d+(?:\.\d+)?)$/;
export function parseOfficial(text: string): Nav[] {
  const out: Nav[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = LINE.exec(line.trim());
    if (!m) continue;
    const n = micro(m[8]);
    if (n > 0) out.push({ date: `${m[3]}-${m[1]}-${m[2]}`, pfm: m[4], pfmName: m[5], code: m[6], name: m[7], micro: n });
  }
  return out;
}

// npsnav.in /historical/<code>: {"data":[{"date":"11-12-2026","nav":51.7386}, ...]} newest first.
export function parseNpsnavHistory(code: string, body: any): Nav[] {
  const out: Nav[] = [];
  for (const r of body?.data ?? []) {
    const m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(String(r.date));
    const n = micro(r.nav);
    if (m && n > 0) out.push({ code, pfm: '', pfmName: '', name: '', date: `${m[3]}-${m[2]}-${m[1]}`, micro: n });
  }
  return out;
}

// NPS Trust (npstrust.org.in) NAV report, tab separated with a header row. Both the
// all-schemes dump (nav-report-excel) and a scheme's history (scheme-wise-nav-report-excel):
//   ID  DATE OF NAV  [PFM ID]  PFM NAME  SCHEME ID  SCHEME NAME  NAV VALUE      (date is YYYY-MM-DD)
export function parseTrust(text: string): Nav[] {
  const lines = text.split(/\r?\n/);
  const head = (lines.shift() ?? '').split('\t').map((h) => h.trim().toUpperCase());
  const at = (n: string) => head.indexOf(n);
  const [iDate, iPfm, iPfmName, iCode, iName, iNav] = ['DATE OF NAV', 'PFM ID', 'PFM NAME', 'SCHEME ID', 'SCHEME NAME', 'NAV VALUE'].map(at);
  if (iDate < 0 || iCode < 0 || iNav < 0) return [];
  const out: Nav[] = [];
  for (const line of lines) {
    const c = line.split('\t');
    const date = (c[iDate] ?? '').trim();
    const code = (c[iCode] ?? '').trim();
    const n = micro((c[iNav] ?? '').trim());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[A-Z]{2}\d+$/.test(code) || !(n > 0)) continue;
    out.push({ date, code, micro: n, pfm: iPfm < 0 ? `PFM${code.slice(2, 5)}` : (c[iPfm] ?? '').trim(),
      pfmName: (c[iPfmName] ?? '').trim(), name: (c[iName] ?? '').trim() });
  }
  return out;
}

export type Diff = { date: string; code: string; official: number | null; npsnav: number | null };
export type Summary = {
  date: string; official: number; npsnav: number; both: number;
  matched: number; mismatched: number; onlyOfficial: number; onlyNpsnav: number;
};

// Compare the two sources for one date. "matched" = exactly the same NAV.
export function compareDay(date: string, official: Map<string, number>, npsnav: Map<string, number>) {
  const diffs: Diff[] = [];
  let both = 0, matched = 0, onlyOfficial = 0, onlyNpsnav = 0;
  for (const [code, o] of official) {
    const n = npsnav.get(code);
    if (n === undefined) { onlyOfficial++; diffs.push({ date, code, official: o, npsnav: null }); continue; }
    both++;
    if (n === o) matched++; else diffs.push({ date, code, official: o, npsnav: n });
  }
  for (const [code, n] of npsnav) if (!official.has(code)) { onlyNpsnav++; diffs.push({ date, code, official: null, npsnav: n }); }
  const summary: Summary = {
    date, official: official.size, npsnav: npsnav.size, both, matched,
    mismatched: both - matched, onlyOfficial, onlyNpsnav,
  };
  return { summary, diffs };
}

// "Ready to switch" rule: the last `days` compared days all have the same NAV in both sources.
export function readyToSwitch(rows: Summary[], days = 10) {
  const recent = rows.filter((r) => r.official > 0).slice(0, days);
  return recent.length >= days && recent.every((r) => r.mismatched === 0 && r.onlyOfficial === 0);
}
