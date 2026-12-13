// Web Push subscription helpers (technician notifications).

export function isPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function notificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

// Subscribe this device and store it on the server.
// Returns { ok, reason? }. Assumes permission is (or becomes) granted.
export async function subscribeToPush({ requestPermission = true } = {}) {
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };

  if (requestPermission && Notification.permission === 'default') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return { ok: false, reason: perm };
  }
  if (Notification.permission !== 'granted') {
    return { ok: false, reason: Notification.permission };
  }

  // Fetch the server's VAPID public key.
  const keyRes = await fetch('/api/push/vapid-public-key');
  if (!keyRes.ok) return { ok: false, reason: 'server-disabled' };
  const { publicKey } = await keyRes.json();
  if (!publicKey) return { ok: false, reason: 'server-disabled' };

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub })
  });
  if (!res.ok) return { ok: false, reason: 'save-failed' };
  return { ok: true };
}

// Quietly refresh the subscription on load if permission is already granted.
export async function refreshPushIfGranted() {
  try {
    if (!isPushSupported() || Notification.permission !== 'granted') return;
    await subscribeToPush({ requestPermission: false });
  } catch {
    /* non-fatal */
  }
}
