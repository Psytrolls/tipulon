import { setVapidDetails, sendNotification } from 'web-push';
import { db } from '../db.js';
import { safeError } from '../utils/logger.js';

// VAPID keys come from the environment. Until they are set the whole feature is
// a safe no-op: endpoints report "disabled" and sends are skipped.
const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@tipulon.local';

let enabled = false;
if (PUBLIC_KEY && PRIVATE_KEY) {
  try {
    setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
    enabled = true;
  } catch (err) {
    safeError('Failed to init web-push VAPID:', err);
    enabled = false;
  }
}

export function isPushEnabled() {
  return enabled;
}

export function getVapidPublicKey() {
  return enabled ? PUBLIC_KEY : null;
}

export function saveSubscription(userId, subscription, userAgent = null) {
  if (!subscription || !subscription.endpoint || !subscription.keys) return false;
  const { endpoint } = subscription;
  const { p256dh, auth } = subscription.keys;
  if (!p256dh || !auth) return false;

  // Re-subscribing with the same endpoint just refreshes the owner/keys.
  db.prepare(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent
  `).run(userId, endpoint, p256dh, auth, userAgent);
  return true;
}

export function removeSubscription(endpoint) {
  if (!endpoint) return;
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

function rowToSub(row) {
  return { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
}

// Send a payload to a set of subscription rows, pruning dead endpoints.
async function sendToRows(rows, payload) {
  if (!enabled || rows.length === 0) return { sent: 0, pruned: 0 };
  const data = JSON.stringify(payload);
  let sent = 0;
  let pruned = 0;
  await Promise.all(rows.map(async (row) => {
    try {
      await sendNotification(rowToSub(row), data, { TTL: 3600 });
      sent += 1;
    } catch (err) {
      // 404/410 => the subscription is gone; drop it so we stop trying.
      if (err && (err.statusCode === 404 || err.statusCode === 410)) {
        removeSubscription(row.endpoint);
        pruned += 1;
      } else {
        safeError('web-push send error:', err?.statusCode || err);
      }
    }
  }));
  return { sent, pruned };
}

// Send to every subscription owned by users with the given role.
export async function sendToRole(role, payload) {
  if (!enabled) return { sent: 0, pruned: 0 };
  try {
    const rows = db.prepare(`
      SELECT s.endpoint, s.p256dh, s.auth
      FROM push_subscriptions s
      JOIN users u ON u.id = s.user_id
      WHERE u.role = ?
    `).all(role);
    return await sendToRows(rows, payload);
  } catch (err) {
    safeError('sendToRole error:', err);
    return { sent: 0, pruned: 0 };
  }
}
