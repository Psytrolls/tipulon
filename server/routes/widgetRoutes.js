/**
 * Public, read-only endpoints for the phone widget.
 *
 * The widget can't log in (no cookies/session) and no secret may be embedded in
 * it, so this route is mounted BEFORE the auth middleware and is public. It
 * returns only aggregate counts of open faults (by client and by city) plus a
 * short list — no personal or sensitive data.
 */

import express from 'express';
import { db } from '../db.js';

const router = express.Router();

function cityOf(row) {
  if (row.location) {
    const first = String(row.location).split(',')[0].trim();
    if (first) return first;
  }
  if (row.bus_city) return String(row.bus_city).trim();
  return 'לא ידוע';
}

function tally(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r) || 'לא ידוע';
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

// GET /api/widget/open-takalot — aggregate counts of open faults + short list.
router.get('/open-takalot', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT t.id, t.bus_number, t.operator, t.description, t.status, t.product_name,
             COALESCE(t.equip_type, '') AS equip_type,
             COALESCE(t.edi_url, '')    AS edi_url,
             COALESCE(t.location, '')   AS location,
             COALESCE(b.city, '')       AS bus_city,
             t.created_at
      FROM takalot t
      LEFT JOIN buses b ON b.bus_number = t.bus_number
      WHERE t.status IN ('פתוחה', 'מתוזמנת')
      ORDER BY (t.status = 'פתוחה') DESC, datetime(t.created_at) DESC
      LIMIT 100
    `).all();

    const openRows = rows.filter(r => r.status === 'פתוחה');
    const scheduled = rows.length - openRows.length;

    res.set('Cache-Control', 'no-store');
    res.json({
      count: openRows.length,
      scheduled,
      total: rows.length,
      updatedAt: new Date().toISOString(),
      byClient: tally(openRows, r => (r.operator || '').trim()),
      byCity: tally(openRows, cityOf),
      items: openRows.slice(0, 40).map(r => ({
        id: r.id,
        bus: String(r.bus_number || ''),
        type: r.equip_type || 'אוטובוס',
        client: r.operator || '',
        city: cityOf(r),
        text: (r.description || '').slice(0, 100),
        url: r.edi_url || null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'server_error' });
  }
});

export default router;
