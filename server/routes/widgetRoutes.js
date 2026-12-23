/**
 * Public, read-only endpoints for the phone widget.
 *
 * The widget can't log in (no cookies/session), so these routes are mounted
 * BEFORE the auth middleware and are guarded by a static token (WIDGET_TOKEN),
 * passed as the `X-Widget-Token` header or `?t=` query. Read-only, no secrets.
 */

import express from 'express';
import { db } from '../db.js';

const router = express.Router();

function checkToken(req, res) {
  const expected = process.env.WIDGET_TOKEN || '';
  const got = req.get('X-Widget-Token') || req.query.t || '';
  if (!expected || got !== expected) {
    res.status(401).json({ error: 'unauthorized' });
    return false;
  }
  return true;
}

// GET /api/widget/open-takalot — count + list of open/scheduled faults.
router.get('/open-takalot', (req, res) => {
  if (!checkToken(req, res)) return;
  try {
    const rows = db.prepare(`
      SELECT id, bus_number, operator, product_name, description, status,
             COALESCE(equip_type, '') AS equip_type,
             COALESCE(edi_url, '')    AS edi_url,
             created_at
      FROM takalot
      WHERE status IN ('פתוחה', 'מתוזמנת')
      ORDER BY (status = 'פתוחה') DESC, datetime(created_at) DESC
      LIMIT 50
    `).all();

    const open = rows.filter(r => r.status === 'פתוחה').length;
    const scheduled = rows.filter(r => r.status === 'מתוזמנת').length;

    res.set('Cache-Control', 'no-store');
    res.json({
      count: open,
      scheduled,
      total: rows.length,
      updatedAt: new Date().toISOString(),
      items: rows.map(r => ({
        id: r.id,
        bus: String(r.bus_number || ''),
        type: r.equip_type || 'אוטובוס',
        operator: r.operator || '',
        text: (r.description || '').slice(0, 120),
        status: r.status,
        url: r.edi_url || null,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'server_error' });
  }
});

export default router;
