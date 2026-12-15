// Parse a timestamp coming from the server. SQLite CURRENT_TIMESTAMP values are
// UTC but written without a zone ("2026-12-15 09:06:00"); if we don't mark them
// as UTC the browser reads them as local time and the hour is off. ISO values
// with a Z or offset (scheduled_at / completed_at) are left as-is.
export function parseServerDate(iso) {
  if (!iso) return null;
  let s = String(iso).trim();
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s);
  if (!hasZone && s.includes(' ')) {
    s = s.replace(' ', 'T') + 'Z';
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
