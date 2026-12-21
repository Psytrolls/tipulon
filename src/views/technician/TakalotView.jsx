import React, { useState, useEffect } from 'react';
import { AlertTriangle, Calendar, MapPin, Clock, Bus, Check, CheckCircle2, RefreshCw, Wrench, Copy, ClipboardCheck, Navigation, ClipboardList, Hand, RotateCcw, CloudOff, ChevronDown, BatteryCharging, Sparkles, Search, Download, ExternalLink, Trash2 } from 'lucide-react';

// EDI app — "new call" page the technician opens to close a fault.
const EDI_URL = 'https://edisbob.symcors.com:9040/newCall';
import { enqueueComplete, pendingIds } from '../../utils/offlineQueue';
import { useAuth } from '../../context/AuthContext';
import { parseServerDate } from '../../utils/dates';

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
  const d = parseServerDate(iso);
  if (!d) return '';
  return d.toLocaleString('he-IL', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
  });
}

function toMins(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// The station where a bus idles during a break = the destination of the trip
// before it. Descriptions look like "<code> : <from> - <to>", so take the part
// after " : " and then the last segment after " - ".
function endStation(desc) {
  if (!desc) return '';
  let s = String(desc).trim();
  const ci = s.indexOf(' : ');
  if (ci !== -1) s = s.slice(ci + 3).trim();
  const parts = s.split(' - ');
  return parts[parts.length - 1].trim();
}

// Convert an "HH:MM" (today) into a datetime-local input value in local time.
function slotToLocalInput(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// Group faults by operator (מפעיל) so the list is split per company
// (דן באר שבע / דן בדרום / …) instead of one long mixed list.
function groupByOperator(list) {
  const map = new Map();
  for (const t of list) {
    const op = t.operator || 'ללא מפעיל';
    if (!map.has(op)) map.set(op, []);
    map.get(op).push(t);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'he'));
}

export default function TakalotView({ onStartTreatment }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [takalot, setTakalot] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('פתוחה');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [scheduling, setScheduling] = useState(null);
  const [locating, setLocating] = useState(null);
  const [schedAt, setSchedAt] = useState('');
  const [schedLoc, setSchedLoc] = useState('');
  const [schedMinutes, setSchedMinutes] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [dispatch, setDispatch] = useState(null);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [completing, setCompleting] = useState(null);
  const [resolutionText, setResolutionText] = useState('');
  const [copiedId, setCopiedId] = useState(null);
  const [pending, setPending] = useState(pendingIds());
  const [opFilter, setOpFilter] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [availFilter, setAvailFilter] = useState(false);
  const [availability, setAvailability] = useState({});
  const [availLoading, setAvailLoading] = useState(false);
  const [byCity, setByCity] = useState(false);
  const [cityFilter, setCityFilter] = useState(null);
  const [smartOn, setSmartOn] = useState(false);

  // Shared live-availability load (powers "free now", "by city" and smart mode).
  const loadAvailability = async () => {
    if (Object.keys(availability).length > 0) return availability;
    setAvailLoading(true);
    try {
      const res = await fetch('/api/takalot/availability');
      if (res.ok) {
        const data = await res.json();
        const map = data.availability || {};
        setAvailability(map);
        return map;
      }
    } catch (err) {
      console.error('availability error:', err);
    } finally {
      setAvailLoading(false);
    }
    return null;
  };

  const toggleAvailFilter = async () => {
    if (availFilter) { setAvailFilter(false); return; }
    if (await loadAvailability()) setAvailFilter(true);
  };

  const toggleByCity = async () => {
    if (byCity) { setByCity(false); setCityFilter(null); return; }
    if (await loadAvailability()) setByCity(true);
  };

  // Smart mode: one tap → check live status, drop garage/busy, and start the
  // technician in the city with the most free buses (urgent first).
  const runSmart = async () => {
    if (smartOn) { setSmartOn(false); setAvailFilter(false); setByCity(false); setCityFilter(null); return; }
    const map = await loadAvailability();
    if (!map) return;
    const scope = activeOp ? statusFiltered.filter(t => (t.operator || 'ללא מפעיל') === activeOp) : statusFiltered;
    const counts = {};
    for (const t of scope) {
      const a = map[t.bus_number];
      if (a && a.available && !a.garage) {
        const c = a.city || 'ללא עיר';
        counts[c] = (counts[c] || 0) + 1;
      }
    }
    const top = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
    setAvailFilter(true);
    setByCity(true);
    setSmartOn(true);
    setCityFilter(top ? top[0] : null);
  };

  const toggleExpand = (id) => setExpanded(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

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

  // Admin: download the current tab's faults as a styled Excel file.
  const exportExcel = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/api/takalot/export/excel?status=${encodeURIComponent(tab)}`);
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `takalot_${tab}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export error:', err);
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => { load(); }, []);

  // Track queued offline completions; reload once they sync through.
  useEffect(() => {
    const refresh = () => setPending(pendingIds());
    const onFlushed = () => { refresh(); load(); };
    window.addEventListener('tipulon-queue-changed', refresh);
    window.addEventListener('tipulon-queue-flushed', onFlushed);
    return () => {
      window.removeEventListener('tipulon-queue-changed', refresh);
      window.removeEventListener('tipulon-queue-flushed', onFlushed);
    };
  }, []);

  const openSchedule = (t) => {
    setScheduling(t);
    setSelectedSlot(null);
    // default: now + 1h, suitable for datetime-local
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setSeconds(0, 0);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    setSchedAt(t.scheduled_at ? new Date(t.scheduled_at).toISOString().slice(0, 16) : local);
    setSchedLoc(t.scheduled_location || '');
    setSchedMinutes(t.scheduled_window_minutes ?? null);
    // Load the bus's live work schedule (סידור עבודה) so the technician can pick a real window.
    setDispatch(null);
    setDispatchLoading(true);
    fetch(`/api/buses/${encodeURIComponent(t.bus_number)}/live-dispatch?operator=${encodeURIComponent(t.operator || '')}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => setDispatch(data))
      .catch(err => console.error('dispatch load error:', err))
      .finally(() => setDispatchLoading(false));
  };

  // View-only: show where the bus is now (GPS) without opening the scheduler.
  const openLocation = (t) => {
    setLocating(t);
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
    setSchedMinutes(w.minutes ?? null);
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
          scheduledLocation: schedLoc.trim() || null,
          windowMinutes: schedMinutes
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

  const openComplete = (t) => { setCompleting(t); setResolutionText(''); };

  const submitComplete = async () => {
    if (!completing) return;
    const note = resolutionText.trim() || null;

    // No signal → queue it; it syncs automatically when back online.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      enqueueComplete(completing.id, note);
      setPending(pendingIds());
      setCompleting(null);
      return;
    }

    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${completing.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'בוצעה', resolution: note })
      });
      if (res.ok) { setCompleting(null); load(); }
    } catch (err) {
      // Network dropped mid-request → queue so the work isn't lost.
      enqueueComplete(completing.id, note);
      setPending(pendingIds());
      setCompleting(null);
    } finally {
      setActionLoading(false);
    }
  };

  // For EDI we copy only what the technician wrote (the resolution note).
  const buildEdiText = (t) => (t.resolution || '').trim();

  const copyEdi = async (t) => {
    const text = buildEdiText(t);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedId(t.id);
      setTimeout(() => setCopiedId((c) => (c === t.id ? null : c)), 1800);
    } catch (err) {
      console.error('Copy EDI text error:', err);
    }
  };

  // "אני על זה" — technician takes a fault from the shared board.
  const claimTakala = async (t) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${t.id}/claim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d.error) alert(d.error);
      }
      load();
    } catch (err) {
      console.error('Claim takala error:', err);
    } finally {
      setActionLoading(false);
    }
  };

  // Return a taken fault to the shared board (clears time + owner).
  const releaseTakala = async (t) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${t.id}/release`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) load();
    } catch (err) {
      console.error('Release takala error:', err);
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

  // Admin-only hard delete of a fault (open or done). Irreversible — confirm first.
  const deleteTakala = async (t) => {
    const ok = window.confirm(`למחוק לצמיתות את התקלה של אוטובוס ${t.bus_number}?\n(${t.product_name || t.description || 'תקלה יזומה'})\n\nפעולה זו אינה הפיכה.`);
    if (!ok) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/takalot/${t.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) load();
      else alert('מחיקת התקלה נכשלה');
    } catch (err) {
      console.error('Delete takala error:', err);
      alert('שגיאה במחיקת התקלה');
    } finally {
      setActionLoading(false);
    }
  };

  const q = search.trim();
  const searching = q.length > 0;
  const matchesQuery = (t) =>
    !q || String(t.bus_number).includes(q) || String(t.short_number || '').includes(q) || (t.description || '').includes(q) || (t.product_name || '').includes(q);
  const counts = {
    'פתוחה': takalot.filter(t => t.status === 'פתוחה' && matchesQuery(t)).length,
    'מתוזמנת': takalot.filter(t => t.status === 'מתוזמנת' && matchesQuery(t)).length,
    'בוצעה': takalot.filter(t => t.status === 'בוצעה' && matchesQuery(t)).length
  };
  // While searching, span all statuses so a bus that was already handled still
  // shows up (including בוצעה). Otherwise, scope to the active tab.
  const statusFiltered = takalot.filter(t => (searching || t.status === tab) && matchesQuery(t));
  const operators = [...new Set(statusFiltered.map(t => t.operator || 'ללא מפעיל'))].sort((a, b) => a.localeCompare(b, 'he'));
  const activeOp = opFilter && operators.includes(opFilter) ? opFilter : null;
  const opScoped = activeOp ? statusFiltered.filter(t => (t.operator || 'ללא מפעיל') === activeOp) : statusFiltered;
  const windowOf = (bus) => {
    const a = availability[bus];
    if (!a) return 0;
    return a.minutes == null ? 100000 : a.minutes; // no-schedule/shift-done = most free
  };
  // Base open list after the "free now" filter (drives city chips + recommendation).
  const freeBase = (availFilter && tab === 'פתוחה' && !searching)
    ? opScoped.filter(t => availability[t.bus_number]?.available)
    : opScoped;
  let filtered = freeBase;
  if (cityFilter && tab === 'פתוחה' && !searching) {
    filtered = filtered.filter(t => (availability[t.bus_number]?.city || 'ללא עיר') === cityFilter);
  }
  // Smart order of the open list: urgent first, then the most free time.
  if (tab === 'פתוחה' && !searching && (availFilter || byCity)) {
    filtered = [...filtered].sort((a, b) => {
      const ua = a.severity === 'דחוף' ? 0 : 1;
      const ub = b.severity === 'דחוף' ? 0 : 1;
      if (ua !== ub) return ua - ub;
      return windowOf(b.bus_number) - windowOf(a.bus_number);
    });
  }
  // City chips: free-per-city when "free now" is on, otherwise all open per city.
  const cityGroups = byCity && tab === 'פתוחה'
    ? Object.entries(freeBase.reduce((acc, t) => {
        const c = availability[t.bus_number]?.city || 'ללא עיר';
        acc[c] = (acc[c] || 0) + 1;
        return acc;
      }, {})).sort((a, b) => b[1] - a[1])
    : [];
  // Smart recommendation: free buses per city (excludes garage/busy).
  const rankedFreeCities = (tab === 'פתוחה' && Object.keys(availability).length)
    ? Object.entries(opScoped.reduce((acc, t) => {
        const a = availability[t.bus_number];
        if (a && a.available && !a.garage) {
          const c = a.city || 'ללא עיר';
          acc[c] = (acc[c] || 0) + 1;
        }
        return acc;
      }, {})).sort((a, b) => b[1] - a[1])
    : [];
  const totalFree = rankedFreeCities.reduce((s, [, n]) => s + n, 0);
  const topCity = rankedFreeCities[0] || null;
  // In the "done" tab, surface faults not yet closed in EDI at the top.
  if (tab === 'בוצעה' && !searching) {
    filtered = [...filtered].sort((a, b) => {
      const ea = a.is_edi_closed ? 1 : 0;
      const eb = b.is_edi_closed ? 1 : 0;
      if (ea !== eb) return ea - eb;
      return new Date(b.completed_at || 0) - new Date(a.completed_at || 0);
    });
  }
  // While searching, show matches across all statuses in a sensible order:
  // open first, then scheduled, then done — newest first within each.
  if (searching) {
    const rank = { 'פתוחה': 0, 'מתוזמנת': 1, 'בוצעה': 2, 'בוטלה': 3 };
    filtered = [...opScoped].sort((a, b) => {
      const ra = rank[a.status] ?? 9;
      const rb = rank[b.status] ?? 9;
      if (ra !== rb) return ra - rb;
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
  }
  const opCount = (op) => statusFiltered.filter(t => (t.operator || 'ללא מפעיל') === op).length;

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
        <div className="flex items-center gap-2">
          <a href={EDI_URL} target="_blank" rel="noopener noreferrer" className="p-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition-colors flex items-center gap-1.5 text-xs font-bold">
            <ExternalLink className="w-4 h-4" /><span className="hidden sm:inline">פתח אדי</span>
          </a>
          {isAdmin && (
            <button onClick={exportExcel} disabled={exporting} className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition-colors flex items-center gap-1.5 text-xs font-bold disabled:opacity-60">
              {exporting
                ? <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin"></span>
                : <Download className="w-4 h-4" />}
              <span className="hidden sm:inline">אקסל</span>
            </button>
          )}
          <button onClick={load} className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors flex items-center gap-1.5 text-xs font-bold">
            <RefreshCw className="w-4 h-4" /><span className="hidden sm:inline">רענן</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 shadow-sm">
        <Search className="w-4 h-4 text-slate-400 shrink-0" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          inputMode="numeric"
          placeholder="חיפוש לפי מספר מלא/קצר / תיאור…"
          className="flex-1 bg-transparent border-none outline-none text-sm"
        />
        {search && (
          <button onClick={() => setSearch('')} className="text-slate-400 hover:text-slate-600 text-xs font-bold">נקה</button>
        )}
      </div>

      {searching && (
        <p className="text-[11px] text-slate-500 -mt-3 px-1">
          מציג תוצאות מכל הסטטוסים — כולל תקלות שכבר בוצעו
        </p>
      )}

      <div className="flex gap-2">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => { setTab(t.id); setOpFilter(null); setAvailFilter(false); setByCity(false); setCityFilter(null); setSmartOn(false); }}
            className={`px-4 py-2 rounded-full text-sm font-bold transition-colors ${tab === t.id ? 'bg-emerald-700 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
          >
            {t.label} {counts[t.id] > 0 && <span className={tab === t.id ? 'opacity-90' : 'text-slate-400'}>· {counts[t.id]}</span>}
          </button>
        ))}
      </div>

      {operators.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          <button
            onClick={() => setOpFilter(null)}
            className={`whitespace-nowrap px-3 py-1.5 rounded-full text-[13px] font-bold transition-colors ${!activeOp ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
          >
            הכל · {statusFiltered.length}
          </button>
          {operators.map(op => (
            <button
              key={op}
              onClick={() => setOpFilter(op)}
              className={`whitespace-nowrap px-3 py-1.5 rounded-full text-[13px] font-bold transition-colors flex items-center gap-1.5 ${activeOp === op ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
            >
              <Bus className="w-3.5 h-3.5" /> {op} · {opCount(op)}
            </button>
          ))}
        </div>
      )}

      {tab === 'פתוחה' && !searching && statusFiltered.length > 0 && (
        <div className="space-y-2">
          <button
            onClick={runSmart}
            disabled={availLoading}
            className={`w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-black transition-colors disabled:opacity-60 ${smartOn ? 'bg-indigo-50 text-indigo-800 border border-indigo-200' : 'bg-gradient-to-l from-indigo-600 to-violet-600 text-white shadow-sm'}`}
          >
            {availLoading
              ? <><span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin"></span> מחשב…</>
              : smartOn
                ? <><Sparkles className="w-4 h-4" /> מצב חכם פעיל · בטל</>
                : <><Sparkles className="w-4 h-4" /> מה לעשות עכשיו?</>}
          </button>

          {smartOn && (
            totalFree > 0 && topCity ? (
              <div className="bg-gradient-to-l from-indigo-600 to-violet-600 text-white rounded-xl p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-black text-indigo-200"><Sparkles className="w-3.5 h-3.5" /> ההמלצה שלי עכשיו</div>
                <div className="text-sm font-black mt-0.5">{totalFree} אוטובוסים פנויים · הכי הרבה ב{topCity[0]} ({topCity[1]})</div>
                <div className="text-[11px] text-indigo-100/90 mt-0.5">התחלתי מ{topCity[0]} · דחופים בראש · ערים נוספות למטה</div>
              </div>
            ) : (
              <div className="bg-slate-100 text-slate-600 rounded-xl p-3 text-sm font-bold text-center">אין אוטובוסים פנויים כרגע</div>
            )
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={toggleAvailFilter}
              disabled={availLoading}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[13px] font-bold transition-colors disabled:opacity-60 ${availFilter ? 'bg-emerald-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'}`}
            >
              {availLoading
                ? <><span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin"></span> בודק…</>
                : <><Navigation className="w-3.5 h-3.5" /> פנויים עכשיו{availFilter ? ` · ${filtered.length}` : ''}</>}
            </button>
            <button
              onClick={toggleByCity}
              disabled={availLoading}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[13px] font-bold transition-colors disabled:opacity-60 ${byCity ? 'bg-slate-900 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'}`}
            >
              <MapPin className="w-3.5 h-3.5" /> לפי עיר
            </button>
            {availFilter && <span className="text-[11px] text-slate-500">ללא סידור / הפסקה 2+ שעות</span>}
          </div>

          {byCity && cityGroups.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              <button
                onClick={() => setCityFilter(null)}
                className={`whitespace-nowrap px-3 py-1.5 rounded-full text-[13px] font-bold transition-colors ${!cityFilter ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
              >
                הכל · {opScoped.length}
              </button>
              {cityGroups.map(([city, n]) => (
                <button
                  key={city}
                  onClick={() => setCityFilter(city)}
                  className={`whitespace-nowrap px-3 py-1.5 rounded-full text-[13px] font-bold transition-colors flex items-center gap-1.5 ${cityFilter === city ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                >
                  <MapPin className="w-3.5 h-3.5" /> {city} · {n}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div></div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 space-y-3">
          <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-full mx-auto flex items-center justify-center"><CheckCircle2 className="w-8 h-8" /></div>
          <h2 className="text-lg font-black text-slate-900">{searching ? 'לא נמצאו תקלות לחיפוש זה' : 'אין תקלות בקטגוריה זו'}</h2>
        </div>
      ) : (
        <div className="space-y-4">
          {groupByOperator(filtered).map(([operator, items]) => (
            <div key={operator} className="space-y-2.5">
              {!activeOp && (
                <div className="flex items-center gap-2 px-1">
                  <span className="flex items-center gap-1.5 text-sm font-black text-slate-700">
                    <Bus className="w-4 h-4 text-emerald-600" />
                    {operator}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">{items.length}</span>
                  <span className="flex-1 h-px bg-slate-200"></span>
                </div>
              )}
              {items.map(t => {
          const isPending = pending.includes(t.id);
          const notClosedEdi = t.status === 'בוצעה' && !t.is_edi_closed;

          // Done faults render as a compact, tappable row (EDI-style list).
          if (t.status === 'בוצעה') {
            const isOpen = expanded.has(t.id);
            const missingPrev = t.needs_preventive === 1;
            const rowTint = missingPrev
              ? 'bg-rose-50 border-rose-200'
              : notClosedEdi
                ? 'bg-amber-50/70 border-amber-200'
                : 'bg-white border-slate-200';
            return (
              <div key={t.id} className={`rounded-lg border shadow-sm overflow-hidden ${rowTint}`}>
                <button onClick={() => toggleExpand(t.id)} className="w-full text-right px-3 py-2.5 flex items-center gap-2">
                  <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-black text-slate-900" dir="ltr">{t.bus_number}</span>
                      {t.short_number && <span className="text-[10px] font-black text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md" dir="ltr" title="מספר קצר">{t.short_number}</span>}
                      {t.equip_type && t.equip_type !== 'אוטובוס' && <span className="text-[10px] font-black text-violet-700 bg-violet-100 px-1.5 py-0.5 rounded-full" dir="ltr">{t.equip_type}</span>}
                      {t.in_garage === 1 && <span className="text-[10px] font-black text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded-full">במוסך</span>}
                      {t.in_garage !== 1 && t.in_charging === 1 && <span className="text-[10px] font-black text-sky-700 bg-sky-100 px-1.5 py-0.5 rounded-full">בטעינה</span>}
                      {missingPrev && <span className="text-[10px] font-black text-rose-700 bg-rose-100 px-1.5 py-0.5 rounded-full">חסר ט.מונע</span>}
                      {notClosedEdi
                        ? <span className="text-[10px] font-black text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded-full">לא באדי</span>
                        : <span className="text-[10px] font-black text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-full">נסגר באדי</span>}
                    </span>
                    <span className="block text-xs text-slate-500 truncate mt-0.5">{t.product_name ? `${t.product_name} · ` : ''}{t.description}</span>
                  </span>
                  <span className="text-[10px] text-slate-400 shrink-0">{formatWhen(t.completed_at)}</span>
                </button>

                {isOpen && (
                  <div className="px-3 pb-3 pt-1 border-t border-black/5 space-y-2">
                    <div className="text-[11px] text-slate-500">נפתח {formatWhen(t.created_at)} · בוצע {formatWhen(t.completed_at)}</div>
                    {t.location && (
                      <div className="flex items-center gap-1 text-[11px] text-slate-500"><MapPin className="w-3 h-3 shrink-0" /> {t.location}</div>
                    )}
                    {t.resolution && (
                      <div className="text-xs text-slate-700 bg-white/70 border border-slate-100 rounded-lg px-2.5 py-1.5">
                        <span className="font-bold text-slate-500">בוצע: </span>{t.resolution}
                      </div>
                    )}
                    {notClosedEdi && (
                      <button onClick={() => toggleEdi(t, true)} disabled={actionLoading} className="w-full py-2 bg-slate-900 text-white text-[13px] font-bold rounded-lg disabled:opacity-50">סגור באדי</button>
                    )}
                    <div className="flex items-center gap-2">
                      <button onClick={() => copyEdi(t)} className={`flex-1 py-2 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1.5 border transition-colors ${copiedId === t.id ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                        {copiedId === t.id ? <><ClipboardCheck className="w-3.5 h-3.5" /> הועתק!</> : <><Copy className="w-3.5 h-3.5" /> העתק טקסט</>}
                      </button>
                      <a href={t.edi_url || EDI_URL} target="_blank" rel="noopener noreferrer" className="flex-1 py-2 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1.5 bg-slate-900 text-white hover:bg-slate-800 transition-colors">
                        <ExternalLink className="w-3.5 h-3.5" /> פתח באדי
                      </a>
                    </div>
                    {missingPrev && onStartTreatment && (
                      <button onClick={() => onStartTreatment(t.bus_number)} className="w-full py-2 bg-indigo-50 border border-indigo-200 text-indigo-800 text-[13px] font-bold rounded-lg flex items-center justify-center gap-1.5 hover:bg-indigo-100 transition-colors">
                        <ClipboardList className="w-3.5 h-3.5" /> לא בוצע טיפול מונע — פתח
                      </button>
                    )}
                    {isAdmin && (
                      <button onClick={() => deleteTakala(t)} disabled={actionLoading} className="w-full py-2 border border-rose-200 text-rose-700 text-[13px] font-bold rounded-lg flex items-center justify-center gap-1.5 hover:bg-rose-50 transition-colors disabled:opacity-50">
                        <Trash2 className="w-3.5 h-3.5" /> מחק תקלה
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div key={t.id} className={`bg-white rounded-xl border shadow-sm p-3 ${t.severity === 'דחוף' && t.status !== 'בוצעה' ? 'border-rose-200 border-r-4 border-r-rose-500' : notClosedEdi ? 'border-amber-200 border-r-4 border-r-amber-400' : 'border-slate-200'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <Bus className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="text-base font-black text-slate-900" dir="ltr">{t.bus_number}</span>
                  {t.short_number && <span className="text-[10px] font-black text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md" dir="ltr" title="מספר קצר">{t.short_number}</span>}
                  {t.equip_type && t.equip_type !== 'אוטובוס' && <span className="text-[10px] font-black text-violet-700 bg-violet-100 px-1.5 py-0.5 rounded-full" dir="ltr">{t.equip_type}</span>}
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {t.in_garage === 1 && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-black text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-full"><Wrench className="w-2.5 h-2.5" /> במוסך</span>
                  )}
                  {t.in_garage !== 1 && t.in_charging === 1 && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-black text-sky-700 bg-sky-100 border border-sky-200 px-1.5 py-0.5 rounded-full"><BatteryCharging className="w-2.5 h-2.5" /> בטעינה</span>
                  )}
                  {t.status !== 'בוצעה' && t.status !== 'בוטלה' && (
                    t.is_mine === 1
                      ? <span className="inline-flex items-center gap-1 text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded-full"><Hand className="w-2.5 h-2.5" /> שלי</span>
                      : <span className="text-[10px] font-black text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-full">זמין</span>
                  )}
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${severityPill(t.severity)}`}>{t.severity}</span>
                </span>
              </div>

              <div className="flex items-start gap-1.5 text-[13px] font-bold text-slate-800 mt-1.5">
                <Wrench className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                <span>{t.product_name ? `${t.product_name} · ` : ''}{t.description}</span>
              </div>
              {t.location && (
                <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                  <MapPin className="w-3 h-3 shrink-0" /> {t.location}
                </div>
              )}
              {t.scheduled_location && (
                <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1">
                  <MapPin className="w-3 h-3" /> {t.scheduled_location}
                </div>
              )}
              <div className="text-[10px] text-slate-400 mt-1">
                נפתח {formatWhen(t.created_at)}{t.completed_at ? ` · בוצע ${formatWhen(t.completed_at)}` : ''}
              </div>
              {t.status === 'פתוחה' && (availFilter || byCity) && availability[t.bus_number] && (
                availability[t.bus_number].garage ? (
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1.5">
                    <Wrench className="w-3.5 h-3.5 shrink-0" /> במוסך — בטיפול (לא זמין)
                  </div>
                ) : availability[t.bus_number].available ? (
                  availability[t.bus_number].charging ? (
                    <div className="flex items-center gap-1.5 text-xs font-bold text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5 mt-1.5">
                      <BatteryCharging className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        בטעינה — פנוי לטיפול
                        {availability[t.bus_number].station ? ` · ${availability[t.bus_number].station}` : ''}
                        {availability[t.bus_number].city ? ` · ${availability[t.bus_number].city}` : ''}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-2.5 py-1.5 mt-1.5">
                      <Navigation className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {availability[t.bus_number].noSchedule
                          ? 'פנוי — אין סידור עבודה'
                          : availability[t.bus_number].shiftDone
                            ? 'פנוי — סיים משמרת'
                            : `הפסקה · ${Math.floor(availability[t.bus_number].minutes / 60)}ש׳${availability[t.bus_number].minutes % 60 ? ` ${availability[t.bus_number].minutes % 60}ד׳` : ''}`}
                        {availability[t.bus_number].station ? ` · ${availability[t.bus_number].station}` : ''}
                        {availability[t.bus_number].city ? ` · ${availability[t.bus_number].city}` : ''}
                      </span>
                    </div>
                  )
                ) : availability[t.bus_number].charging && byCity ? (
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 mt-1.5">
                    <BatteryCharging className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      בטעינה · בעבודה כעת
                      {availability[t.bus_number].city ? ` · ${availability[t.bus_number].city}` : ''}
                    </span>
                  </div>
                ) : (byCity && (availability[t.bus_number].city || availability[t.bus_number].station)) ? (
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 mt-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {availability[t.bus_number].city || ''}
                      {availability[t.bus_number].station ? `${availability[t.bus_number].city ? ' · ' : ''}${availability[t.bus_number].station}` : ''}
                    </span>
                  </div>
                ) : null
              )}
              {t.resolution && (
                <div className="mt-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5">
                  <span className="font-bold text-slate-500">בוצע: </span>{t.resolution}
                </div>
              )}

              {t.status === 'מתוזמנת' && (
                <div className="mt-2 bg-blue-50 border border-blue-100 rounded-lg px-2.5 py-1.5 flex items-center flex-wrap gap-x-2 gap-y-1 text-[13px] font-bold text-blue-900">
                  <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-blue-600" />{formatWhen(t.scheduled_at)}</span>
                  {t.scheduled_window_minutes != null && (
                    <span className="text-[11px] font-black text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded-full">הפסקה · {t.scheduled_window_minutes} דק׳</span>
                  )}
                </div>
              )}

              {/* actions */}
              <div className="mt-2 flex items-center gap-2">
                {t.status === 'פתוחה' && (
                  <>
                    <button onClick={() => openSchedule(t)} className="flex-1 py-2 bg-gradient-to-l from-emerald-600 to-teal-600 text-white text-[13px] font-bold rounded-lg flex items-center justify-center gap-1.5 shadow-sm">
                      <Calendar className="w-3.5 h-3.5" /> קבע זמן לפי סידור
                    </button>
                    {t.is_mine === 1 && (
                      <button onClick={() => openComplete(t)} disabled={actionLoading || isPending} className="py-2 px-2.5 border border-emerald-200 text-emerald-700 rounded-lg hover:bg-emerald-50 disabled:opacity-50" title="סמן כבוצע">
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                  </>
                )}
                {t.status === 'מתוזמנת' && (
                  <>
                    <button onClick={() => openLocation(t)} className="py-2 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg" title="מיקום האוטובוס">
                      <Navigation className="w-4 h-4" />
                    </button>
                    <button onClick={() => openSchedule(t)} className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[13px] font-bold rounded-lg">שנה זמן</button>
                    <button onClick={() => openComplete(t)} disabled={actionLoading || isPending} className="flex-1 py-2 bg-gradient-to-l from-emerald-600 to-teal-600 text-white text-[13px] font-bold rounded-lg flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50">
                      <Check className="w-3.5 h-3.5" /> סמן כבוצע
                    </button>
                  </>
                )}
                {t.status === 'בוצעה' && (
                  <div className="w-full space-y-1.5">
                    {t.is_edi_closed ? (
                      <div className="flex items-center gap-1.5 text-[13px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                        <Check className="w-3.5 h-3.5" /> נסגר באדי
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 w-full bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        <span className="text-[13px] font-bold text-amber-800 flex-1">לא נסגר באדי</span>
                        <button onClick={() => toggleEdi(t, true)} disabled={actionLoading} className="py-1.5 px-2.5 bg-slate-900 text-white text-[11px] font-bold rounded-lg disabled:opacity-50">סגור באדי</button>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button onClick={() => copyEdi(t)} className={`flex-1 py-2 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1.5 border transition-colors ${copiedId === t.id ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                        {copiedId === t.id ? <><ClipboardCheck className="w-3.5 h-3.5" /> הועתק!</> : <><Copy className="w-3.5 h-3.5" /> העתק טקסט</>}
                      </button>
                      <a href={t.edi_url || EDI_URL} target="_blank" rel="noopener noreferrer" className="flex-1 py-2 rounded-lg text-[13px] font-bold flex items-center justify-center gap-1.5 bg-slate-900 text-white hover:bg-slate-800 transition-colors">
                        <ExternalLink className="w-3.5 h-3.5" /> פתח באדי
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* Return a taken fault back to the shared board. */}
              {t.is_mine === 1 && t.status !== 'בוצעה' && t.status !== 'בוטלה' && (
                <button
                  onClick={() => releaseTakala(t)}
                  disabled={actionLoading}
                  className="mt-1.5 w-full py-1.5 text-slate-500 hover:text-slate-700 hover:bg-slate-50 text-[11px] font-bold rounded-lg flex items-center justify-center gap-1.5 border border-slate-200 disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" /> החזר לרשימה הכללית
                </button>
              )}

              {/* Bus still due for preventive treatment — shown on open/scheduled and
                  also on done, so a missed טיפול מונע stays visible. */}
              {t.needs_preventive === 1 && t.status !== 'בוטלה' && onStartTreatment && (
                <button
                  onClick={() => onStartTreatment(t.bus_number)}
                  className="mt-1.5 w-full py-2 bg-indigo-50 border border-indigo-200 text-indigo-800 text-[13px] font-bold rounded-lg flex items-center justify-center gap-1.5 hover:bg-indigo-100 transition-colors"
                >
                  <ClipboardList className="w-3.5 h-3.5" /> {t.status === 'בוצעה' ? 'לא בוצע טיפול מונע — פתח' : 'פתח גם טיפול מונע (רישום נפרד)'}
                </button>
              )}

              {isPending && (
                <div className="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] font-black text-amber-800 bg-amber-50 border border-amber-200 rounded-lg py-1.5">
                  <CloudOff className="w-3.5 h-3.5" /> סומן כבוצע — ממתין לסנכרון
                </div>
              )}

              {isAdmin && (
                <button
                  onClick={() => deleteTakala(t)}
                  disabled={actionLoading}
                  className="mt-1.5 w-full py-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 text-[11px] font-bold rounded-lg flex items-center justify-center gap-1.5 border border-rose-200 disabled:opacity-50"
                >
                  <Trash2 className="w-3 h-3" /> מחק תקלה
                </button>
              )}
            </div>
          );
          })}
            </div>
          ))}
        </div>
      )}

      {/* completion modal */}
      {completing && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-slate-200 space-y-4">
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <Check className="w-5 h-5 text-emerald-600" /> סיום תקלה · <span dir="ltr">{completing.bus_number}</span>
            </h3>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">מה בוצע?</label>
              <textarea value={resolutionText} onChange={(e) => setResolutionText(e.target.value)} rows={4} placeholder="תאר מה בוצע בטיפול…" className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setCompleting(null)} className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm">ביטול</button>
              <button onClick={submitComplete} disabled={actionLoading} className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-sm shadow-md disabled:opacity-50">
                {actionLoading ? 'שומר...' : 'סמן כבוצע'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* schedule modal */}
      {scheduling && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 max-w-md w-full shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2 mb-1">
              <Calendar className="w-5 h-5 text-emerald-600" /> תזמון תקלה · <span dir="ltr">{scheduling.bus_number}</span>
            </h3>
            <p className="text-xs text-slate-500 mb-3">לחץ על הפסקה בסידור העבודה כדי לקבוע את הזמן.</p>

            <div className="flex-1 overflow-y-auto space-y-3 -mx-1 px-1">
              {!dispatchLoading && dispatch && (dispatch.hasGps || dispatch.targetStation || dispatch.location) && (
                <div className="bg-gradient-to-l from-slate-900 to-slate-800 text-white rounded-xl p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-black text-emerald-300">
                      <Navigation className="w-3.5 h-3.5" /> {dispatch.hasGps ? 'מיקום חי לפי GPS' : 'מיקום אחרון ידוע'}
                    </div>
                    {dispatch.gpsTime && <span className="text-[10px] text-slate-400" dir="ltr">{dispatch.gpsTime}</span>}
                  </div>
                  <div className="text-sm font-black mt-1">{dispatch.targetStation || dispatch.location || '—'}</div>
                  {(dispatch.gpsCity || dispatch.homeBranch) && (dispatch.gpsCity || dispatch.homeBranch) !== dispatch.targetStation && (
                    <div className="flex items-center gap-1 text-[11px] text-emerald-200 mt-0.5">
                      <MapPin className="w-3 h-3" /> {dispatch.gpsCity || dispatch.homeBranch}
                    </div>
                  )}
                  {(dispatch.statusLabel || dispatch.speed != null) && (
                    <div className="text-[11px] text-slate-300 mt-0.5">
                      {dispatch.statusLabel}{dispatch.speed != null ? ` · ${dispatch.speed} קמ"ש` : ''}
                    </div>
                  )}
                  {(dispatch.mapsUrl || dispatch.wazeUrl) && (
                    <div className="flex items-center gap-2 mt-2">
                      {dispatch.mapsUrl && <a href={dispatch.mapsUrl} target="_blank" rel="noopener noreferrer" className="flex-1 text-center py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold">🗺️ מפות</a>}
                      {dispatch.wazeUrl && <a href={dispatch.wazeUrl} target="_blank" rel="noopener noreferrer" className="flex-1 text-center py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold">Waze</a>}
                    </div>
                  )}
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-600 mb-2">
                  <Clock className="w-3.5 h-3.5 text-emerald-600" /> סידור עבודה מלא
                </div>
                {dispatchLoading ? (
                  <div className="py-6 flex justify-center"><div className="w-6 h-6 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin"></div></div>
                ) : (!dispatch || !dispatch.schedule || dispatch.schedule.length === 0) ? (
                  <div className="py-2 space-y-1.5">
                    <div className="text-xs text-slate-500">אין סידור עבודה זמין כרגע לאוטובוס זה. ניתן לבחור זמן ידני למטה.</div>
                    {dispatch && (dispatch.targetStation || dispatch.location || dispatch.gpsCity || dispatch.homeBranch) && (
                      <div className="flex items-center gap-1.5 text-[13px] font-bold text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          חונה ב: {dispatch.targetStation || dispatch.location || '—'}
                          {(dispatch.gpsCity || dispatch.homeBranch) && (dispatch.gpsCity || dispatch.homeBranch) !== (dispatch.targetStation || dispatch.location) ? ` · ${dispatch.gpsCity || dispatch.homeBranch}` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {dispatch.schedule.map((task, i) => {
                      const next = dispatch.schedule[i + 1];
                      const endM = toMins(task.endTime);
                      const nextM = next ? toMins(next.startTime) : null;
                      const gap = (endM != null && nextM != null) ? nextM - endM : null;
                      const station = endStation(task.description);
                      const active = selectedSlot === i;
                      // A rest break ("הפסקת מנוחה") is itself a valid window to work in.
                      const isBreak = /הפסק|מנוחה/.test(task.description || '');
                      const brkMin = toMins(task.endTime) - toMins(task.startTime);
                      const brkActive = selectedSlot === `b${i}`;
                      return (
                        <React.Fragment key={i}>
                          {isBreak && brkMin > 0 ? (
                            <button
                              type="button"
                              onClick={() => pickSlot({ startTime: task.startTime, endTime: task.endTime, minutes: brkMin, location: station }, `b${i}`)}
                              className={`w-full text-right rounded-lg px-2.5 py-2 border-2 transition-all ${brkActive ? 'bg-emerald-600 border-emerald-600 text-white shadow-md' : 'bg-emerald-50/40 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-400'} ${task.isCurrent && !brkActive ? 'ring-2 ring-amber-300' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-bold" dir="ltr">{task.startTime}–{task.endTime}</span>
                                <span className={`text-[11px] font-black flex items-center gap-1 ${brkActive ? 'text-white' : 'text-emerald-800'}`}>
                                  {brkActive ? <Check className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />} הפסקה · {brkMin} דק׳
                                </span>
                              </div>
                              {task.description && <div className={`text-[11px] mt-0.5 truncate ${brkActive ? 'text-emerald-50' : 'text-slate-500'}`}>{task.description}</div>}
                            </button>
                          ) : (
                          <div className={`rounded-lg px-2.5 py-2 border text-xs ${task.isCurrent ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-slate-900" dir="ltr">{task.startTime}–{task.endTime}</span>
                              {task.isCurrent && <span className="text-[9px] font-black bg-amber-500 text-white px-1.5 py-0.5 rounded-full flex-shrink-0">פעיל כעת</span>}
                            </div>
                            {task.description && <div className="text-[11px] text-slate-500 mt-0.5 truncate">{task.description}</div>}
                          </div>
                          )}
                          {next && gap != null && gap > 0 && (
                            <button
                              type="button"
                              onClick={() => pickSlot({ startTime: task.endTime, endTime: next.startTime, minutes: gap, location: station }, i)}
                              className={`w-full rounded-lg px-2.5 py-1.5 border-2 border-dashed transition-all ${active ? 'bg-emerald-600 border-emerald-600 text-white shadow-md' : 'bg-emerald-50/40 border-emerald-200 hover:bg-emerald-50 hover:border-emerald-400'}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className={`text-xs font-bold flex items-center gap-1 ${active ? 'text-white' : 'text-emerald-800'}`}>
                                  {active && <Check className="w-3.5 h-3.5" />} הפסקה · {gap} דק׳
                                </span>
                                <span className={`text-[10px] font-mono ${active ? 'text-emerald-100' : 'text-emerald-600'}`} dir="ltr">{task.endTime}</span>
                              </div>
                              {station && (
                                <div className={`flex items-center gap-1 text-[11px] mt-0.5 ${active ? 'text-emerald-50' : 'text-slate-600'}`}>
                                  <MapPin className="w-3 h-3 flex-shrink-0" /> <span className="truncate">{station}</span>
                                </div>
                              )}
                            </button>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">או בחר זמן ידני</label>
                <input type="datetime-local" value={schedAt} onChange={(e) => { setSchedAt(e.target.value); setSelectedSlot(null); setSchedMinutes(null); }} className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">מיקום (לא חובה)</label>
                <input type="text" value={schedLoc} onChange={(e) => setSchedLoc(e.target.value)} placeholder="תחנה מרכזית / חניון הבונים…" className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-3 mt-1 border-t border-slate-100">
              <button onClick={() => setScheduling(null)} className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm">ביטול</button>
              <button onClick={submitSchedule} disabled={actionLoading || !schedAt} className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-sm shadow-md disabled:opacity-50 flex items-center justify-center gap-1.5">
                {actionLoading
                  ? 'שומר...'
                  : scheduling.is_mine === 1
                    ? 'שמור תזמון'
                    : <><Hand className="w-4 h-4" /> אני על זה · שמור תזמון</>}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* bus location modal (view-only GPS) */}
      {locating && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setLocating(null)}>
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full shadow-2xl border border-slate-200 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <Navigation className="w-5 h-5 text-emerald-600" /> מיקום האוטובוס · <span dir="ltr">{locating.bus_number}</span>
            </h3>
            {dispatchLoading ? (
              <div className="flex justify-center py-8"><div className="w-7 h-7 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin"></div></div>
            ) : dispatch && (dispatch.hasGps || dispatch.targetStation || dispatch.location) ? (
              <div className="bg-gradient-to-l from-slate-900 to-slate-800 text-white rounded-xl p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-black text-emerald-300">
                    <Navigation className="w-3.5 h-3.5" /> {dispatch.hasGps ? 'מיקום חי לפי GPS' : 'מיקום אחרון ידוע'}
                  </div>
                  {dispatch.gpsTime && <span className="text-[10px] text-slate-400" dir="ltr">{dispatch.gpsTime}</span>}
                </div>
                <div className="text-sm font-black mt-1">{dispatch.targetStation || dispatch.location || '—'}</div>
                {(dispatch.gpsCity || dispatch.homeBranch) && (dispatch.gpsCity || dispatch.homeBranch) !== dispatch.targetStation && (
                  <div className="flex items-center gap-1 text-[11px] text-emerald-200 mt-0.5">
                    <MapPin className="w-3 h-3" /> {dispatch.gpsCity || dispatch.homeBranch}
                  </div>
                )}
                {(dispatch.statusLabel || dispatch.speed != null) && (
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    {dispatch.statusLabel}{dispatch.speed != null ? ` · ${dispatch.speed} קמ"ש` : ''}
                  </div>
                )}
                {(dispatch.mapsUrl || dispatch.wazeUrl) && (
                  <div className="flex items-center gap-2 mt-2">
                    {dispatch.mapsUrl && <a href={dispatch.mapsUrl} target="_blank" rel="noopener noreferrer" className="flex-1 text-center py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold">🗺️ מפות</a>}
                    {dispatch.wazeUrl && <a href={dispatch.wazeUrl} target="_blank" rel="noopener noreferrer" className="flex-1 text-center py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-xs font-bold">Waze</a>}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center text-slate-500 font-bold py-6 text-sm">אין מיקום זמין כרגע</div>
            )}
            <button onClick={() => setLocating(null)} className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm">סגור</button>
          </div>
        </div>
      )}
    </div>
  );
}
