import React, { useState, useEffect } from 'react';
import { History, Bus, Wrench, Search, Check, XCircle, Calendar } from 'lucide-react';
import { parseServerDate } from '../../utils/dates';

function fmt(iso) {
  const d = parseServerDate(iso);
  if (!d) return '—';
  return d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function TakalotHistoryView() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/takalot');
        if (res.ok) {
          const data = await res.json();
          const done = (data.takalot || []).filter(t => t.status === 'בוצעה' || t.status === 'בוטלה');
          done.sort((a, b) => new Date(b.completed_at || b.updated_at || b.created_at) - new Date(a.completed_at || a.updated_at || a.created_at));
          setItems(done);
        }
      } catch (err) {
        console.error('Failed to load takalot history:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const filtered = items.filter(t => !q.trim() || String(t.bus_number).includes(q.trim()));

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div>
        <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
          <span className="p-2 bg-slate-100 text-slate-600 rounded-xl"><History className="w-6 h-6" /></span>
          <span>היסטוריית תקלות יזומות</span>
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">תקלות שבוצעו או בוטלו · נפרד מהיסטוריית הטיפול המונע</p>
      </div>

      <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 shadow-sm">
        <Search className="w-4 h-4 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש לפי מספר אוטובוס…" className="flex-1 bg-transparent border-none outline-none text-sm" />
      </div>

      {loading ? (
        <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div></div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 text-slate-500 font-bold">אין תקלות בהיסטוריה</div>
      ) : (
        <div className="space-y-3">
          {filtered.map(t => (
            <div key={t.id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bus className="w-5 h-5 text-slate-400" />
                  <span className="text-lg font-black text-slate-900" dir="ltr">{t.bus_number}</span>
                </div>
                {t.status === 'בוצעה' ? (
                  <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full"><Check className="w-3.5 h-3.5" />בוצעה</span>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-full"><XCircle className="w-3.5 h-3.5" />בוטלה</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800 mt-2">
                <Wrench className="w-4 h-4 text-slate-400" />
                {t.product_name ? `${t.product_name} · ` : ''}{t.description}
              </div>

              <div className="grid grid-cols-2 gap-2 mt-3">
                <div className="bg-slate-50 rounded-lg px-3 py-2">
                  <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1"><Calendar className="w-3 h-3" /> נפתח</div>
                  <div className="text-xs font-bold text-slate-700 mt-0.5" dir="ltr">{fmt(t.created_at)}</div>
                </div>
                <div className="bg-slate-50 rounded-lg px-3 py-2">
                  <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1"><Check className="w-3 h-3" /> בוצע</div>
                  <div className="text-xs font-bold text-slate-700 mt-0.5" dir="ltr">{fmt(t.completed_at)}</div>
                </div>
              </div>

              {t.resolution && (
                <div className="mt-2 text-xs text-slate-600 bg-emerald-50/60 border border-emerald-100 rounded-lg px-3 py-2">
                  <span className="font-bold text-emerald-700">מה בוצע: </span>{t.resolution}
                </div>
              )}

              <div className="flex items-center gap-2 mt-2">
                {t.status === 'בוצעה' && (
                  t.is_edi_closed
                    ? <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">נסגר באדי</span>
                    : <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full">לא נסגר באדי</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
