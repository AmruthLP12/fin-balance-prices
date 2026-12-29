// AMFI's NAVAll.txt: semicolon separated, one line per scheme:
// code;isin;isin;name;plan;option;nav;dd-Mmm-yyyy
export type MfNav = { code: number; date: string; nav: string }; // nav in rupees, as published

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseAmfi(text: string): MfNav[] {
  const out: MfNav[] = [];
  for (const line of text.split('\n')) {
    const p = line.trim().split(';');
    if (p.length < 8 || !/^\d+$/.test(p[0])) continue; // headers, fund house names
    const d = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(p[7].trim());
    const month = d ? MONTHS.indexOf(d[2]) + 1 : 0;
    const nav = p[6].trim();
    if (!month || !(Number(nav) > 0)) continue; // "N.A." and zero are not NAVs
    out.push({ code: Number(p[0]), date: `${d![3]}-${String(month).padStart(2, '0')}-${d![1]}`, nav });
  }
  return out;
}
