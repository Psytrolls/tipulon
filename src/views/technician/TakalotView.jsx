import React, { useState, useEffect } from 'react';
import { AlertTriangle, Calendar, MapPin, Clock, Bus, Check, CheckCircle2, RefreshCw, Play, Wrench } from 'lucide-react';

const TABS = [
  { id: 'פתוחה', label: 'לטיפול' },
  { id: 'מתוזמנת', label: 'מתוזמנות' },
  { id: 'בוצעה', label: 'בוצעו' }
];

function severityPill(sev) {
  if (sev === 'דחוף') return 'bg-rose-50 text-rose-800 border border-rose-200';
  return 'bg-amber-50 text-amber-800 border border-amber-200';
}

function formatWhen(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('he-IL', {
      weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  } catch {
    return iso;
  }
}

const MIN_WINDOW = 15; // minimum free window (minutes) needed for a treatment

function toMins(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// Convert an "HH:MM" (today) into a datetime-local input value in local time.
function slotToLocalInput(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// Build the list of idle windows (הפסקות) between consecutive scheduled trips.
function computeWindows(schedule) {
  if (!Array.isArray(schedule)) return [];
  const windows = [];
  for (let i = 0; i < schedule.length - 1; i++) {
    const end = toMins(schedule[i].endTime);
    const nextStart = toMins(schedule[i + 1].startTime);
    if (end == null || nextStart == null) continue;
    const minutes = nextStart - end;
    if (minutes <= 0) continue;
    windows.push({
      startTime: schedule[i].endTime,
      endTime: schedule[i + 1].startTime,
      minutes,
      enough: minutes >= MIN_WINDOW,
      afterTrip: schedule[i].description || '',
      location: schedule[i + 1].accName || schedule[i].accName || ''
    });
  }
  return windows;
}

export default function TakalotView({ onStartTreatment }) {
  const [takalot, setTakalot] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('פתוחה');
  const [scheduling, setScheduling] = useState(null);
  const [schedAt, setSchedAt] = useState('');
  const [schedLoc, setSchedLoc] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [dispatch, setDispatch] = useState(null);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(null);

  const load = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/takalot');
      if (res.ok) {
        const data = await res.json();
        setTakalot(data.takalot || []);
      }
    } catch (err) {
      console.error('Failed to load takalot:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openSchedule = (t) => {
    setScheduling(t);
    setSelectedSlot(null);
    // default: now + 1h, suitable for datetime-local
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setSeconds(0, 0);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setSchedAt(t.scheduled_at ? new Date(t.scheduled_at).toISOString().slice(0, 16) : local);
    setSchedLoc(t.scheduled_location || '');
    // Load the bus's live work schedule (סידור עבודה) so the technician can pick a real window.
    setDispatch(null);
    setDispatchLoading(true);
    fetch(`/api/buses/${encodeURIComponent(t.bus_number)}/live-dispatch?operator=${encodeURIComponent(t.operator || '')}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => setDispatch(data))
      .catch(err => console.error('dispatch load error:', err))
      .finally(() => setDispatchLoading(false));
  };

  const pickSlot = (w, idx) => {
    setSelectedSlot(idx);
    setSchedAt(slotToLocalInput(w.startTime));
    if (w.location) setSchedLoc(w.location);
  };

  const submitSchedule = async () => {
    if (!scheduling || !schedAt) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${scheduling.id}/schedule`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduledAt: new Date(schedAt).toISOString(),
          scheduledLocation: schedLoc.trim() || null
        })
      });
      if (res.ok) {
        setScheduling(null);
        setTab('מתוזמנת');
        load();
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || 'שגיאה בתזמון התקלה');
      }
    } catch (err) {
      console.error('Schedule error:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const markDone = async (t) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${t.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'בוצעה' })
      });
      if (res.ok) load();
    } catch (err) {
      console.error('Mark done error:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const toggleEdi = async (t, closed) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${t.id}/edi`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isEdiClosed: closed })
      });
      if (res.ok) load();
    } catch (err) {
      console.error('EDI toggle error:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const counts = {
    'פתוחה': takalot.filter(t => t.status === 'פתוחה').length,
    'מתוזמנת': takalot.filter(t => t.status === 'מתוזמנת').length,
    'בוצעה': takalot.filter(t => t.status === 'בוצעה').length
  };
  const filtered = takalot.filter(t => t.status === tab);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
            <span className="p-2 bg-rose-50 text-rose-600 rounded-xl"><AlertTriangle className="w-6 h-6" /></span>
            <span>תקלות יזומות</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">נפתחו ע״י המנהל · קבע זמן לפי סידור העבודה</p>
        </div>
        <button onClick={load} className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors flex items-center gap-1.5 text-xs font-bold">
          <RefreshCw className="w-4 h-4" /><span className="hidden sm:inline">רענן</span>
        </button>
      </div>

      <div className="flex gap-2">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-full text-sm font-bold transition-colors ${tab === t.id ? 'bg-emerald-700 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
          >
            {t.label} {counts[t.id] > 0 && <span className={tab === t.id ? 'opacity-90' : 'text-slate-400'}>· {counts[t.id]}</span>}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div></div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 space-y-3">
          <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-full mx-auto flex items-center justify-center"><CheckCircle2 className="w-8 h-8" /></div>
          <h2 className="text-lg font-black text-slate-900">אין תקלות בקטגוריה זו</h2>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(t => (
            <div key={t.id} className={`bg-white rounded-2xl border shadow-sm p-4 ${t.severity === 'דחוף' && t.status !== 'בוצעה' ? 'border-rose-200 border-r-4 border-r-rose-500' : 'border-slate-200'}`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bus className="w-5 h-5 text-slate-400" />
                  <span className="text-lg font-black text-slate-900" dir="ltr">{t.bus_number}</span>
                </div>
                <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${severityPill(t.severity)}`}>{t.severity}</span>
              </div>

              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800 mt-2">
                <Wrench className="w-4 h-4 text-slate-400" />
                {t.product_name ? `${t.product_name} · ` : ''}{t.description}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                <MapPin className="w-3.5 h-3.5" />
                {t.operator}{t.scheduled_location ? ` · ${t.scheduled_location}` : ''}
              </div>

              {t.status === 'מתוזמנת' && (
                <div className="mt-3 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 flex items-center gap-2 text-sm font-bold text-blue-900">
                  <Clock className="w-4 h-4 text-blue-600" />
                  {formatWhen(t.scheduled_at)}
                </div>
              )}

              {/* actions */}
              <div className="mt-3 flex items-center gap-2">
                {t.status === 'פתוחה' && (
                  <button onClick={() => openSchedule(t)} className="flex-1 py-2.5 bg-gradient-to-l from-emerald-600 to-teal-600 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 shadow-sm">
                    <Calendar className="w-4 h-4" /> קבע זמן לפי סידור עבודה
                  </button>
                )}
                {t.status === 'מתוזמנת' && (
                  <>
                    <button onClick={() => openSchedule(t)} className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-bold rounded-xl">שנה זמן</button>
                    <button onClick={() => onStartTreatment && onStartTreatment(t.bus_number)} className="flex-1 py-2.5 bg-gradient-to-l from-emerald-600 to-teal-600 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 shadow-sm">
                      <Play className="w-4 h-4" /> התחל טיפול
                    </button>
                    <button onClick={() => markDone(t)} disabled={actionLoading} className="py-2.5 px-3 border border-emerald-200 text-emerald-700 text-sm font-bold rounded-xl hover:bg-emerald-50 disabled:opacity-50" title="סמן כבוצע">
                      <Check className="w-4 h-4" />
                    </button>
                  </>
                )}
                {t.status === 'בוצעה' && (
                  t.is_edi_closed ? (
                    <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                      <Check className="w-4 h-4" /> נסגר באדי
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 w-full bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                      <span className="text-sm font-bold text-amber-800 flex-1">לא נסגר באדי</span>
                      <button onClick={() => toggleEdi(t, true)} disabled={actionLoading} className="py-2 px-3 bg-slate-900 text-white text-xs font-bold rounded-lg disabled:opacity-50">סגור באדי</button>
                    </div>
                  )
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* schedule modal */}
      {scheduling && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 max-w-md w-full shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2 mb-1">
              <Calendar className="w-5 h-5 text-emerald-600" /> תזמון תקלה · <span dir="ltr">{scheduling.bus_number}</span>
            </h3>
            <p className="text-xs text-slate-500 mb-3">בחר חלון פנוי בסידור העבודה (15 דק׳ ומעלה) — לחיצה תסמן את הזמן.</p>

            <div className="flex-1 overflow-y-auto space-y-3 -mx-1 px-1">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-600 mb-2">
                  <Clock className="w-3.5 h-3.5 text-emerald-600" /> סידור עבודה — חלונות פנויים
                </div>
                {dispatchLoading ? (
                  <div className="py-6 flex justify-center"><div className="w-6 h-6 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin"></div></div>
                ) : (() => {
                  const windows = computeWindows(dispatch && dispatch.schedule);
                  if (!dispatch || !dispatch.schedule || dispatch.schedule.length === 0) {
                    return <div className="text-xs text-slate-500 py-2">אין סידור עבודה זמין כרגע לאוטובוס זה. ניתן לבחור זמן ידני למטה.</div>;
                  }
                  if (windows.length === 0) {
                    return <div className="text-xs text-slate-500 py-2">לא נמצאו חלונות פנויים בין הנסיעות היום. בחר זמן ידני למטה.</div>;
                  }
                  return (
                    <div className="space-y-2">
                      {windows.map((w, idx) => {
                        const active = selectedSlot === idx;
                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={!w.enough}
                            onClick={() => pickSlot(w, idx)}
                            className={`w-full text-right rounded-xl p-2.5 border transition-all flex items-center justify-between gap-2 ${
                              active
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-md'
                                : w.enough
                                ? 'bg-white border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50'
                                : 'bg-rose-50/60 border-rose-100 opacity-70 cursor-not-allowed'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className={`font-mono text-sm font-bold ${active ? 'text-white' : 'text-slate-900'}`} dir="ltr">{w.startTime}–{w.endTime}</span>
                              {active && <Check className="w-4 h-4 flex-shrink-0" />}
                              {w.location && <span className={`text-[10px] truncate ${active ? 'text-emerald-100' : 'text-slate-400'}`}>{w.location}</span>}
                            </div>
                            <span className={`text-xs font-black px-2 py-0.5 rounded-full flex-shrink-0 ${
                              active ? 'bg-white/20 text-white'
                              : w.enough ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-rose-100 text-rose-700'
                            }`}>
                              {w.enough ? `${w.minutes} דק׳ ✓` : `${w.minutes} דק׳ · קצר`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">או בחר זמן ידני</label>
                <input type="datetime-local" value={schedAt} onChange={(e) => { setSchedAt(e.target.value); setSelectedSlot(null); }} className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">מיקום (לא חובה)</label>
                <input type="text" value={schedLoc} onChange={(e) => setSchedLoc(e.target.value)} placeholder="תחנה מרכזית / חניון הבונים…" className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-3 mt-1 border-t border-slate-100">
              <button onClick={() => setScheduling(null)} className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm">ביטול</button>
              <button onClick={submitSchedule} disabled={actionLoading || !schedAt} className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-sm shadow-md disabled:opacity-50">
                {actionLoading ? 'שומר...' : 'שמור תזמון'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
