import React, { useState, useEffect } from 'react';
import { AlertTriangle, Plus, CheckCircle2, ClipboardList } from 'lucide-react';

export default function OpenTakalotView() {
  const [busText, setBusText] = useState('');
  const [products, setProducts] = useState([]);
  const [productName, setProductName] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState('רגיל');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    fetch('/api/products')
      .then(r => (r.ok ? r.json() : []))
      .then(data => setProducts(Array.isArray(data) ? data : []))
      .catch(err => console.error('Failed to load products:', err));
  }, []);

  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);

  // Live-validate pasted numbers against the fleet (debounced) — real DB check, not a token count.
  useEffect(() => {
    if (!/\d/.test(busText)) { setCheck(null); setChecking(false); return; }
    setChecking(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/takalot/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ busNumbers: busText })
        });
        if (res.ok) setCheck(await res.json());
      } catch (err) {
        console.error('Validate error:', err);
      } finally {
        setChecking(false);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [busText]);

  const submit = async () => {
    if (!description.trim() || !check || check.foundCount === 0) return;

    // Warn when some of the buses already have an open (not done/cancelled) fault.
    const openList = check.alreadyOpen || [];
    if (openList.length > 0) {
      const sample = openList.slice(0, 15).join(', ');
      const more = openList.length > 15 ? ` ועוד ${openList.length - 15}` : '';
      const msg = openList.length === 1
        ? `לאוטובוס ${sample} כבר קיימת תקלה פתוחה.\n\nלפתוח תקלה נוספת בכל זאת?`
        : `ל-${openList.length} אוטובוסים כבר קיימת תקלה פתוחה:\n${sample}${more}\n\nלפתוח תקלה נוספת עבורם בכל זאת?`;
      if (!window.confirm(msg)) return;
    }

    setLoading(true);
    setResult(null);
    try {
      const res = await fetch('/api/takalot/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          busNumbers: busText,
          productName: productName || null,
          description: description.trim(),
          severity
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setResult(data);
        // Clear the inputs so the next batch starts fresh.
        setBusText('');
        setDescription('');
        setCheck(null);
      } else {
        alert(data.error || 'שגיאה בפתיחת תקלות');
      }
    } catch (err) {
      console.error('Bulk open error:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
          <span className="p-2 bg-rose-50 text-rose-600 rounded-xl"><AlertTriangle className="w-6 h-6" /></span>
          <span>פתיחת תקלות יזומות — מרובה</span>
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">הדבק רשימת מספרי אוטובוסים (מטבלה) והמערכת תפתח תקלה לכולם בבת אחת</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-5">
        {/* paste */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <label className="block text-sm font-bold text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-slate-400" /> מספרי אוטובוסים
          </label>
          <textarea
            rows={9}
            value={busText}
            onChange={(e) => setBusText(e.target.value)}
            dir="ltr"
            placeholder={'14945702\n14946602\n17780403\n…'}
            className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none text-right"
          />
          <div className="flex items-center gap-2 flex-wrap min-h-[28px]">
            {checking && <span className="text-xs font-bold text-slate-400">בודק מול צי הרכב…</span>}
            {!checking && check && (
              <>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {check.foundCount} נמצאו בצי
                </span>
                {check.notFound?.length > 0 && (
                  <span className="text-xs font-bold text-rose-800 bg-rose-50 px-3 py-1.5 rounded-full">{check.notFound.length} לא נמצאו בצי</span>
                )}
                {check.invalid?.length > 0 && (
                  <span className="text-xs font-bold text-rose-800 bg-rose-50 px-3 py-1.5 rounded-full">{check.invalid.length} לא תקינים</span>
                )}
                {check.duplicatesRemoved > 0 && (
                  <span className="text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1.5 rounded-full">{check.duplicatesRemoved} כפולים</span>
                )}
                {check.alreadyOpen?.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-full">
                    <AlertTriangle className="w-3.5 h-3.5" /> {check.alreadyOpen.length} כבר עם תקלה פתוחה
                  </span>
                )}
              </>
            )}
            {!checking && !check && <span className="text-xs text-slate-400">הדבק מספרים — המערכת תבדוק מול צי הרכב</span>}
          </div>
          {!checking && check && (check.notFound?.length > 0 || check.invalid?.length > 0) && (
            <div className="text-xs text-slate-500" dir="ltr">
              לא בצי / לא תקין: {[...(check.notFound || []), ...(check.invalid || [])].join(', ')}
            </div>
          )}
          {!checking && check?.alreadyOpen?.length > 0 && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-1.5" dir="ltr">
              <span dir="rtl" className="font-bold">כבר עם תקלה פתוחה: </span>{check.alreadyOpen.join(', ')}
            </div>
          )}
        </div>

        {/* settings */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="text-sm font-bold text-slate-900">החל על כל התקלות</div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">מכשיר (לא חובה)</label>
            <select value={productName} onChange={(e) => setProductName(e.target.value)} className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none">
              <option value="">— כללי —</option>
              {products.map(p => <option key={p.id} value={p.name}>{p.name}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">תיאור התקלה</label>
            <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="בדיקת תקשורת יזומה…" maxLength={500} className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none" />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">דחיפות</label>
            <div className="flex gap-2">
              {['דחוף', 'רגיל'].map(s => (
                <button key={s} type="button" onClick={() => setSeverity(s)}
                  className={`flex-1 py-2 rounded-xl text-sm font-bold border transition-colors ${severity === s ? (s === 'דחוף' ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-emerald-50 border-emerald-300 text-emerald-800') : 'bg-white border-slate-200 text-slate-500'}`}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          <button onClick={submit} disabled={loading || checking || !description.trim() || !check || check.foundCount === 0}
            className="w-full py-3.5 bg-gradient-to-l from-emerald-600 to-teal-600 text-white font-black rounded-xl flex items-center justify-center gap-2 shadow-md disabled:opacity-50">
            <Plus className="w-5 h-5" /> {loading ? 'פותח…' : `פתח ${check?.foundCount || 0} תקלות`}
          </button>
        </div>
      </div>

      {/* result */}
      {result && (
        <div className="bg-white rounded-2xl border border-emerald-200 p-5 space-y-3">
          <div className="flex items-center gap-2 text-lg font-black text-emerald-800">
            <CheckCircle2 className="w-6 h-6" /> נפתחו {result.opened} תקלות
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-bold">
            {result.duplicatesRemoved > 0 && <span className="px-3 py-1.5 bg-amber-50 text-amber-800 rounded-full">{result.duplicatesRemoved} כפולים הוסרו</span>}
            {result.notFound?.length > 0 && <span className="px-3 py-1.5 bg-rose-50 text-rose-800 rounded-full">{result.notFound.length} לא נמצאו בצי</span>}
            {result.invalid?.length > 0 && <span className="px-3 py-1.5 bg-rose-50 text-rose-800 rounded-full">{result.invalid.length} לא תקינים</span>}
          </div>
          {(result.notFound?.length > 0 || result.invalid?.length > 0) && (
            <div className="text-xs text-slate-500" dir="ltr">
              {[...(result.notFound || []), ...(result.invalid || [])].join(', ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
