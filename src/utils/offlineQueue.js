// Offline action queue for technician fault completion.
// Stored in localStorage so a flaky signal never loses a "mark done".
// iOS Safari doesn't support Background Sync, so we replay from the app instead.

const KEY = 'tipulon_takalot_queue';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); }
  catch { return []; }
}
function write(q) {
  try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* ignore */ }
  window.dispatchEvent(new Event('tipulon-queue-changed'));
}

// Queue a "mark done" for a fault (de-duped by id).
export function enqueueComplete(id, resolution) {
  const q = read();
  if (!q.find((it) => it.id === id)) {
    q.push({ id, resolution: resolution || null, ts: Date.now() });
    write(q);
  }
}

export function pendingIds() {
  return read().map((it) => it.id);
}

export function queueSize() {
  return read().length;
}

let flushing = false;

// Replay queued completions. Keeps items that failed on a network error;
// drops items the server rejected (4xx) so we don't loop forever.
export async function flushQueue() {
  if (flushing) return { flushed: 0, remaining: queueSize() };
  const q = read();
  if (q.length === 0) return { flushed: 0, remaining: 0 };

  flushing = true;
  let flushed = 0;
  const remaining = [];
  try {
    for (const item of q) {
      try {
        const res = await fetch(`/api/takalot/${item.id}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'בוצעה', resolution: item.resolution })
        });
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          flushed += 1; // done, or non-retryable → drop
        } else {
          remaining.push(item); // 5xx → retry later
        }
      } catch {
        remaining.push(item); // offline / network error → keep
      }
    }
  } finally {
    flushing = false;
  }

  write(remaining);
  if (flushed > 0) window.dispatchEvent(new Event('tipulon-queue-flushed'));
  return { flushed, remaining: remaining.length };
}
