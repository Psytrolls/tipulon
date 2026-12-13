import React, { useState, useEffect } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import { queueSize } from '../utils/offlineQueue';

export default function OfflineIndicator() {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pending, setPending] = useState(queueSize());

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    const onChange = () => setPending(queueSize());
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('tipulon-queue-changed', onChange);
    window.addEventListener('tipulon-queue-flushed', onChange);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('tipulon-queue-changed', onChange);
      window.removeEventListener('tipulon-queue-flushed', onChange);
    };
  }, []);

  if (online && pending === 0) return null;

  return (
    <div className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 text-xs font-black shadow-xl rounded-full">
      {!online ? (
        <span className="flex items-center gap-2 bg-slate-900 text-white border-slate-700 px-3 py-1.5 rounded-full">
          <WifiOff className="w-4 h-4 text-amber-300" /> אין חיבור — מצב לא מקוון
          {pending > 0 && <span className="text-amber-300">· {pending} ממתינים</span>}
        </span>
      ) : (
        <span className="flex items-center gap-2 bg-emerald-600 text-white border-emerald-500 px-3 py-1.5 rounded-full">
          <RefreshCw className="w-4 h-4 animate-spin" /> מסנכרן {pending} פעולות…
        </span>
      )}
    </div>
  );
}
