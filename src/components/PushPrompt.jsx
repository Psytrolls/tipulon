import React, { useState, useEffect } from 'react';
import { Bell, X } from 'lucide-react';
import { isPushSupported, notificationPermission, subscribeToPush } from '../utils/push';

export default function PushPrompt() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isPushSupported()) return;
    if (notificationPermission() !== 'default') return; // granted → nothing to ask; denied → can't re-ask
    const last = localStorage.getItem('push_prompt_dismissed_at');
    if (last && Date.now() - Number(last) < 3 * 24 * 60 * 60 * 1000) return;
    setShow(true);
  }, []);

  const enable = async () => {
    setBusy(true);
    try {
      const res = await subscribeToPush({ requestPermission: true });
      if (res.ok) {
        setShow(false);
      } else if (res.reason === 'denied') {
        setShow(false);
      }
    } catch {
      /* ignore */
    } finally {
      setBusy(false);
    }
  };

  const dismiss = () => {
    setShow(false);
    localStorage.setItem('push_prompt_dismissed_at', String(Date.now()));
  };

  if (!show) return null;

  return (
    <aside
      aria-label="הפעלת התראות"
      className="bg-gradient-to-r from-emerald-700 via-emerald-800 to-slate-900 text-white p-3 sm:p-4 shadow-xl border-b border-emerald-600/50 sticky top-0 z-50"
      style={{ paddingTop: 'max(env(safe-area-inset-top, 0px), 12px)' }}
    >
      <div className="max-w-4xl mx-auto flex items-center justify-between gap-3 text-xs sm:text-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0 border border-white/20">
            <Bell className="w-5 h-5 text-emerald-300" />
          </div>
          <div>
            <div className="font-black text-white">קבל התראות על תקלות חדשות</div>
            <p className="text-emerald-100/90 text-[11px] sm:text-xs mt-0.5">
              דע מיד כשנפתחת תקלה — גם כשהאפליקציה סגורה
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={enable}
            disabled={busy}
            className="py-1.5 px-3.5 bg-white text-emerald-800 hover:bg-emerald-50 font-black text-xs rounded-xl shadow transition-all active:scale-95 flex items-center gap-1.5 disabled:opacity-60"
          >
            <Bell className="w-3.5 h-3.5 text-emerald-600" />
            <span>{busy ? 'מפעיל...' : 'הפעל התראות'}</span>
          </button>
          <button
            onClick={dismiss}
            aria-label="סגור הודעה"
            className="p-1.5 hover:bg-white/10 rounded-lg text-emerald-200 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
