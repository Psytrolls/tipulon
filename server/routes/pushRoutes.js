import express from 'express';
import { requireAuth } from '../auth.js';
import { isPushEnabled, getVapidPublicKey, saveSubscription, removeSubscription } from '../services/pushService.js';
import { safeError } from '../utils/logger.js';

const router = express.Router();

// GET /api/push/vapid-public-key - the public key the browser needs to subscribe.
router.get('/vapid-public-key', requireAuth, (req, res) => {
  if (!isPushEnabled()) {
    return res.status(503).json({ error: 'התראות אינן מופעלות בשרת', enabled: false });
  }
  res.json({ enabled: true, publicKey: getVapidPublicKey() });
});

// POST /api/push/subscribe - store this device's push subscription for the user.
router.post('/subscribe', requireAuth, (req, res) => {
  try {
    if (!isPushEnabled()) {
      return res.status(503).json({ error: 'התראות אינן מופעלות בשרת' });
    }
    const subscription = req.body && req.body.subscription;
    const ua = (req.get('user-agent') || '').slice(0, 300);
    const ok = saveSubscription(req.user.id, subscription, ua);
    if (!ok) return res.status(400).json({ error: 'מנוי התראות לא תקין' });
    res.json({ success: true });
  } catch (err) {
    safeError('Push subscribe error:', err);
    res.status(500).json({ error: 'שגיאה בהרשמה להתראות' });
  }
});

// POST /api/push/unsubscribe - remove a subscription by endpoint.
router.post('/unsubscribe', requireAuth, (req, res) => {
  try {
    const endpoint = req.body && req.body.endpoint;
    if (endpoint) removeSubscription(endpoint);
    res.json({ success: true });
  } catch (err) {
    safeError('Push unsubscribe error:', err);
    res.status(500).json({ error: 'שגיאה בביטול התראות' });
  }
});

export default router;
