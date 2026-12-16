import express from 'express';
import ExcelJS from 'exceljs';
import { db, logAudit } from '../db.js';
import { requireAuth, requireAdmin } from '../auth.js';
import { validateBusNumber } from '../validators.js';
import { safeError } from '../utils/logger.js';
import { sendToRole } from '../services/pushService.js';
import { getBusLiveDispatch } from '../services/dispatchService.js';
import { isInGarageZone, isInChargingZone, looksLikeGarage } from '../config/garageZones.js';

const router = express.Router();

const VALID_SEVERITY = ['רגיל', 'דחוף'];
const VALID_STATUS = ['פתוחה', 'מתוזמנת', 'בוצעה', 'בוטלה'];

// A bus counts as "available for treatment now" if it has no active work
// schedule, its shift is done, or it has a free window / break of ≥ this many
// minutes (a long break = time to go treat it).
const FREE_WINDOW_MIN = 120;

function hhmmToMin(s) {
  const [h, m] = String(s || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

// Largest free window (minutes) from "now" onward, given the day's schedule.
// Only real-duration tasks count; a window qualifies if it is now or later today.
function computeFreeWindow(schedule, nowMin) {
  const tasks = (Array.isArray(schedule) ? schedule : [])
    .map(w => ({ s: hhmmToMin(w.startTime), e: hhmmToMin(w.endTime) }))
    .filter(w => w.s != null && w.e != null && w.e > w.s)
    .sort((a, b) => a.s - b.s);

  if (tasks.length === 0) return { available: true, noSchedule: true, minutes: null };

  const lastEnd = tasks[tasks.length - 1].e;
  if (nowMin >= lastEnd) return { available: true, noSchedule: false, shiftDone: true, minutes: null };

  const inTask = tasks.some(t => nowMin >= t.s && nowMin < t.e);
  let best = 0;

  // Window from now to the next upcoming task (only while not currently driving).
  if (!inTask) {
    const upcoming = tasks.filter(t => t.s >= nowMin).map(t => t.s);
    if (upcoming.length) best = Math.max(best, Math.min(...upcoming) - nowMin);
  }
  // Largest gap between consecutive tasks that lies in the future.
  for (let i = 0; i < tasks.length - 1; i++) {
    if (tasks[i].e < nowMin) continue;
    const gap = tasks[i + 1].s - tasks[i].e;
    if (gap > best) best = gap;
  }

  return { available: best >= FREE_WINDOW_MIN, noSchedule: false, minutes: best };
}

// Parse pasted free text into bus numbers and classify each against the fleet.
// Returns { total, duplicates, invalid[], notFound[], found[{busNumber,operator}] }.
function classifyBusNumbers(rawText) {
  const rawTokens = String(rawText || '')
    .split(/[\s,;]+/)
    .map(t => t.replace(/[^0-9]/g, ''))
    .filter(Boolean);

  const seen = new Set();
  let duplicates = 0;
  const invalid = [];
  const notFound = [];
  const found = [];
  const alreadyOpen = [];

  const busStmt = db.prepare('SELECT bus_number, operator FROM buses WHERE bus_number = ?');
  // A bus "already has an open fault" if any takala for it is not done/cancelled.
  const openStmt = db.prepare("SELECT 1 FROM takalot WHERE bus_number = ? AND status NOT IN ('בוצעה','בוטלה') LIMIT 1");

  for (const token of rawTokens) {
    if (seen.has(token)) { duplicates++; continue; }
    seen.add(token);

    if (validateBusNumber(token)) { invalid.push(token); continue; }

    const bus = busStmt.get(token);
    if (!bus) { notFound.push(token); continue; }

    found.push({ busNumber: token, operator: bus.operator || 'דן באר שבע' });
    if (openStmt.get(token)) alreadyOpen.push(token);
  }

  return { total: rawTokens.length, duplicates, invalid, notFound, found, alreadyOpen };
}

// POST /api/takalot/bulk - Admin opens proactive faults for many buses at once.
// Body: { busNumbers: "<pasted text>", productName?, description, severity? }
router.post('/bulk', requireAdmin, (req, res) => {
  try {
    const { busNumbers, productName, description, severity } = req.body || {};

    const desc = String(description || '').trim();
    if (!desc) {
      return res.status(400).json({ error: 'חובה להזין תיאור לתקלה' });
    }
    if (desc.length > 500) {
      return res.status(400).json({ error: 'תיאור התקלה ארוך מדי (עד 500 תווים)' });
    }

    const sev = VALID_SEVERITY.includes(severity) ? severity : 'רגיל';
    const product = productName ? String(productName).trim().slice(0, 100) : null;

    const { total, duplicates, invalid, notFound, found: toOpen } = classifyBusNumbers(busNumbers);

    if (total === 0) {
      return res.status(400).json({ error: 'לא זוהו מספרי אוטובוס ברשימה' });
    }
    if (total > 1000) {
      return res.status(400).json({ error: 'יותר מדי מספרים ברשימה (עד 1000)' });
    }

    const insertStmt = db.prepare(`
      INSERT INTO takalot (bus_number, operator, product_name, description, severity, status, opened_by, opened_by_name)
      VALUES (?, ?, ?, ?, ?, 'פתוחה', ?, ?)
    `);

    const createdIds = [];
    db.exec('BEGIN');
    try {
      for (const row of toOpen) {
        const info = insertStmt.run(
          row.busNumber, row.operator, product, desc, sev, req.user.id, req.user.fullName
        );
        createdIds.push(Number(info.lastInsertRowid));
      }
      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }

    logAudit(
      req.user.id,
      req.user.fullName,
      'פתיחת תקלות יזומות (מרובה)',
      'תקלה יזומה',
      null,
      `נפתחו ${createdIds.length} תקלות (${sev}${product ? `, ${product}` : ''}) ע"י ${req.user.fullName}. דולגו: ${duplicates} כפולים, ${notFound.length} לא נמצאו, ${invalid.length} לא תקינים.`
    );

    // Notify technicians that new faults are waiting (fire-and-forget).
    if (createdIds.length > 0) {
      const isUrgent = sev === 'דחוף';
      const title = isUrgent ? '🔴 תקלה דחופה חדשה' : '🔧 תקלות יזומות חדשות';
      const body = createdIds.length === 1
        ? `אוטובוס ${toOpen[0].busNumber} · ${desc.slice(0, 80)}`
        : `${createdIds.length} תקלות חדשות נפתחו${product ? ` · ${product}` : ''}`;
      sendToRole('technician', { title, body, url: '/', tag: 'takalot-new', urgent: isUrgent });
    }

    res.status(201).json({
      success: true,
      opened: createdIds.length,
      duplicatesRemoved: duplicates,
      notFound,
      invalid,
      createdIds
    });
  } catch (err) {
    safeError('Bulk open takalot error:', err);
    res.status(500).json({ error: 'שגיאה בפתיחת תקלות' });
  }
});

// POST /api/takalot/validate - Live check of pasted numbers against the fleet (no insert).
router.post('/validate', requireAdmin, (req, res) => {
  try {
    const { total, duplicates, invalid, notFound, found, alreadyOpen } = classifyBusNumbers(req.body && req.body.busNumbers);
    res.json({
      total,
      duplicatesRemoved: duplicates,
      foundCount: found.length,
      found: found.map(f => f.busNumber),
      notFound,
      invalid,
      alreadyOpen
    });
  } catch (err) {
    safeError('Validate bus numbers error:', err);
    res.status(500).json({ error: 'שגיאה בבדיקת מספרי אוטובוס' });
  }
});

// GET /api/takalot - List. Admin sees all; technician sees the open pool + their own.
// Optional ?status=<one of VALID_STATUS>
router.get('/', requireAuth, (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const statusFilter = req.query.status;

    const meId = req.user.id;
    const where = [];
    const whereParams = [];

    if (!isAdmin) {
      // Technician board: faults still in the shared pool (unclaimed), plus any
      // fault the technician has taken ("אני על זה"). Once another technician
      // takes a fault, it leaves this technician's board.
      where.push('(t.technician_id IS NULL OR t.technician_id = ?)');
      whereParams.push(meId);
    }

    if (statusFilter && VALID_STATUS.includes(statusFilter)) {
      where.push('t.status = ?');
      whereParams.push(statusFilter);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    // is_mine is used in SELECT (first ?), then the WHERE params, in SQL order.
    const params = [meId, ...whereParams];

    // needs_preventive = 1 when the bus is NOT currently covered by a valid
    // preventive treatment (status valid AND next_treatment_date in the future).
    // Unknown bus (not in fleet) → 0, so we never push the technician into a
    // טיפול מונע flow for a bus we can't resolve.
    const rows = db.prepare(`
      SELECT t.*,
        (CASE WHEN t.technician_id = ? THEN 1 ELSE 0 END) AS is_mine,
        COALESCE(b.in_garage, 0) AS in_garage,
        COALESCE(b.in_charging, 0) AS in_charging,
        b.short_number AS short_number,
        CASE
          WHEN b.bus_number IS NULL THEN 0
          WHEN b.status IN ('הטיפול הושלם','טיפול בתוקף')
               AND b.next_treatment_date IS NOT NULL
               AND datetime(b.next_treatment_date) > datetime('now')
            THEN 0
          ELSE 1
        END AS needs_preventive
      FROM takalot t
      LEFT JOIN buses b ON b.bus_number = t.bus_number
      ${whereSql}
      ORDER BY
        CASE t.status WHEN 'בוצעה' THEN 1 WHEN 'בוטלה' THEN 2 ELSE 0 END,
        CASE t.severity WHEN 'דחוף' THEN 0 ELSE 1 END,
        t.scheduled_at IS NULL,
        t.scheduled_at ASC,
        t.created_at DESC
    `).all(...params);

    res.json({ takalot: rows });
  } catch (err) {
    safeError('List takalot error:', err);
    res.status(500).json({ error: 'שגיאה בטעינת תקלות' });
  }
});

// Helper: load a takala and enforce access (admin, owner, or still-open pool).
function loadTakalaForUser(req, res) {
  const id = Number(req.params.id);
  if (!id || isNaN(id)) {
    res.status(400).json({ error: 'מזהה תקלה לא תקין' });
    return null;
  }
  const takala = db.prepare('SELECT * FROM takalot WHERE id = ?').get(id);
  if (!takala) {
    res.status(404).json({ error: 'תקלה לא נמצאה' });
    return null;
  }
  return takala;
}

// PATCH /api/takalot/:id/schedule - Technician claims a fault and sets a time from the work schedule.
// Body: { scheduledAt, scheduledLocation? }
router.patch('/:id/schedule', requireAuth, (req, res) => {
  try {
    const takala = loadTakalaForUser(req, res);
    if (!takala) return;

    if (takala.status === 'בוצעה' || takala.status === 'בוטלה') {
      return res.status(400).json({ error: 'לא ניתן לתזמן תקלה שכבר טופלה או בוטלה' });
    }

    const isAdmin = req.user.role === 'admin';
    // If already claimed by another technician, only that technician or an admin may reschedule.
    if (takala.technician_id && takala.technician_id !== req.user.id && !isAdmin) {
      return res.status(409).json({ error: 'התקלה כבר שובצה לטכנאי אחר' });
    }

    const { scheduledAt, scheduledLocation, windowMinutes } = req.body || {};
    const when = new Date(scheduledAt);
    if (!scheduledAt || isNaN(when.getTime())) {
      return res.status(400).json({ error: 'זמן מתוזמן לא תקין' });
    }
    const location = scheduledLocation ? String(scheduledLocation).trim().slice(0, 200) : null;
    const windowMin = (windowMinutes != null && !isNaN(Number(windowMinutes))) ? Math.max(0, Math.round(Number(windowMinutes))) : null;

    // The technician claiming it becomes the owner (admins keep an existing owner if set).
    const assignee = takala.technician_id && isAdmin ? takala.technician_id : req.user.id;

    db.prepare(`
      UPDATE takalot
      SET technician_id = ?, scheduled_at = ?, scheduled_location = ?, scheduled_window_minutes = ?, status = 'מתוזמנת',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(assignee, when.toISOString(), location, windowMin, takala.id);

    logAudit(
      req.user.id,
      req.user.fullName,
      'תזמון תקלה יזומה',
      'תקלה יזומה',
      takala.id,
      `תקלה #${takala.id} (אוטובוס ${takala.bus_number}) תוזמנה ל-${when.toISOString()}${location ? ` (${location})` : ''} ע"י ${req.user.fullName}`
    );

    res.json({ success: true, id: takala.id, status: 'מתוזמנת', scheduledAt: when.toISOString(), scheduledLocation: location });
  } catch (err) {
    safeError('Schedule takala error:', err);
    res.status(500).json({ error: 'שגיאה בתזמון התקלה' });
  }
});

// PATCH /api/takalot/:id/status - Update status (mark done / cancel / reopen).
// Body: { status, reportId? }
router.patch('/:id/status', requireAuth, (req, res) => {
  try {
    const takala = loadTakalaForUser(req, res);
    if (!takala) return;

    const { status, reportId, resolution } = req.body || {};
    if (!VALID_STATUS.includes(status)) {
      return res.status(400).json({ error: 'סטטוס תקלה לא תקין' });
    }
    const resolutionText = resolution != null ? String(resolution).trim().slice(0, 1000) : null;

    const isAdmin = req.user.role === 'admin';
    // Only an admin or the assigned technician may change status. Cancelling is admin-only.
    if (!isAdmin && takala.technician_id !== req.user.id) {
      return res.status(403).json({ error: 'אין הרשאה לעדכן תקלה של טכנאי אחר' });
    }
    if (status === 'בוטלה' && !isAdmin) {
      return res.status(403).json({ error: 'ביטול תקלה מורשה למנהל בלבד' });
    }

    const completedAt = status === 'בוצעה' ? new Date().toISOString() : null;
    const linkedReport = reportId && !isNaN(Number(reportId)) ? Number(reportId) : takala.report_id;

    db.prepare(`
      UPDATE takalot
      SET status = ?, completed_at = COALESCE(?, completed_at),
          resolution = COALESCE(?, resolution), report_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status, completedAt, resolutionText, linkedReport, takala.id);

    logAudit(
      req.user.id,
      req.user.fullName,
      'עדכון סטטוס תקלה יזומה',
      'תקלה יזומה',
      takala.id,
      `תקלה #${takala.id} (אוטובוס ${takala.bus_number}) עודכנה ל-"${status}" ע"י ${req.user.fullName}`
    );

    res.json({ success: true, id: takala.id, status });
  } catch (err) {
    safeError('Update takala status error:', err);
    res.status(500).json({ error: 'שגיאה בעדכון סטטוס התקלה' });
  }
});

// PATCH /api/takalot/:id/claim - Technician takes a fault ("אני על זה").
// Moves it from the shared board into their personal list; keeps status.
router.patch('/:id/claim', requireAuth, (req, res) => {
  try {
    const takala = loadTakalaForUser(req, res);
    if (!takala) return;

    if (takala.status === 'בוצעה' || takala.status === 'בוטלה') {
      return res.status(400).json({ error: 'לא ניתן לקחת תקלה שכבר טופלה או בוטלה' });
    }
    if (takala.technician_id && takala.technician_id !== req.user.id) {
      return res.status(409).json({ error: 'התקלה כבר נלקחה ע"י טכנאי אחר' });
    }

    db.prepare(`
      UPDATE takalot SET technician_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(req.user.id, takala.id);

    logAudit(
      req.user.id,
      req.user.fullName,
      'לקיחת תקלה יזומה',
      'תקלה יזומה',
      takala.id,
      `תקלה #${takala.id} (אוטובוס ${takala.bus_number}) נלקחה ע"י ${req.user.fullName}`
    );

    res.json({ success: true, id: takala.id, technicianId: req.user.id });
  } catch (err) {
    safeError('Claim takala error:', err);
    res.status(500).json({ error: 'שגיאה בלקיחת התקלה' });
  }
});

// PATCH /api/takalot/:id/release - Return a taken fault to the shared board.
// Clears the owner and any schedule, and resets status to open.
router.patch('/:id/release', requireAuth, (req, res) => {
  try {
    const takala = loadTakalaForUser(req, res);
    if (!takala) return;

    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && takala.technician_id !== req.user.id) {
      return res.status(403).json({ error: 'אפשר להחזיר רק תקלה שלקחת' });
    }
    if (takala.status === 'בוצעה' || takala.status === 'בוטלה') {
      return res.status(400).json({ error: 'לא ניתן להחזיר תקלה שכבר טופלה או בוטלה' });
    }

    db.prepare(`
      UPDATE takalot
      SET technician_id = NULL, scheduled_at = NULL, scheduled_location = NULL,
          scheduled_window_minutes = NULL, status = 'פתוחה', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(takala.id);

    logAudit(
      req.user.id,
      req.user.fullName,
      'החזרת תקלה יזומה לכלל',
      'תקלה יזומה',
      takala.id,
      `תקלה #${takala.id} (אוטובוס ${takala.bus_number}) הוחזרה לרשימה הכללית ע"י ${req.user.fullName}`
    );

    res.json({ success: true, id: takala.id });
  } catch (err) {
    safeError('Release takala error:', err);
    res.status(500).json({ error: 'שגיאה בהחזרת התקלה' });
  }
});

// PATCH /api/takalot/:id/edi - Toggle "closed in EDI" after the fault is handled.
// Body: { isEdiClosed }
router.patch('/:id/edi', requireAuth, (req, res) => {
  try {
    const takala = loadTakalaForUser(req, res);
    if (!takala) return;

    const isAdmin = req.user.role === 'admin';
    if (!isAdmin && takala.technician_id !== req.user.id) {
      return res.status(403).json({ error: 'אין הרשאה לעדכן תקלה של טכנאי אחר' });
    }

    const closed = req.body && req.body.isEdiClosed ? 1 : 0;
    const now = closed ? new Date().toISOString() : null;

    db.prepare(`
      UPDATE takalot
      SET is_edi_closed = ?, edi_closed_at = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(closed, now, takala.id);

    logAudit(
      req.user.id,
      req.user.fullName,
      closed ? 'סגירת תקלה באדי' : 'ביטול סגירת תקלה באדי',
      'תקלה יזומה',
      takala.id,
      `תקלה #${takala.id} (אוטובוס ${takala.bus_number}) עודכנה ל-${closed ? 'סגורה באדי' : 'פתוחה באדי'} ע"י ${req.user.fullName}`
    );

    res.json({ success: true, id: takala.id, isEdiClosed: closed === 1, ediClosedAt: now });
  } catch (err) {
    safeError('Update takala EDI status error:', err);
    res.status(500).json({ error: 'שגיאה בעדכון סטטוס אדי של התקלה' });
  }
});

// DELETE /api/takalot/:id - Admin-only hard delete of a fault (open or done).
router.delete('/:id', requireAdmin, (req, res) => {
  try {
    const takala = loadTakalaForUser(req, res);
    if (!takala) return;

    db.prepare('DELETE FROM takalot WHERE id = ?').run(takala.id);

    logAudit(
      req.user.id,
      req.user.fullName,
      'מחיקת תקלה יזומה',
      'תקלה יזומה',
      takala.id,
      `תקלה #${takala.id} (אוטובוס ${takala.bus_number}, סטטוס "${takala.status}") נמחקה ע"י ${req.user.fullName}`
    );

    res.json({ success: true, id: takala.id });
  } catch (err) {
    safeError('Delete takala error:', err);
    res.status(500).json({ error: 'שגיאה במחיקת התקלה' });
  }
});

// GET /api/takalot/availability - For the open faults the user can see, check
// live dispatch per bus and report which are free to treat now (no schedule,
// shift finished, or a ≥2h break). Results are cached ~5 min in dispatchService.
router.get('/availability', requireAuth, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const rows = isAdmin
      ? db.prepare("SELECT DISTINCT bus_number, operator FROM takalot WHERE status = 'פתוחה'").all()
      : db.prepare("SELECT DISTINCT bus_number, operator FROM takalot WHERE status = 'פתוחה' AND (technician_id IS NULL OR technician_id = ?)").all(req.user.id);

    const availability = {};
    const nowDate = new Date();
    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
    let next = 0;
    const CONCURRENCY = 10;

    async function worker() {
      while (next < rows.length) {
        const { bus_number, operator } = rows[next++];
        try {
          const d = await getBusLiveDispatch(bus_number, operator || null);
          // Charging geofence wins over the garage text match: the charging spot
          // sits next to "מוסך דן (עמק שרה)", so the name contains מוסך even though
          // the bus is actually charging.
          const charging = Boolean(d && isInChargingZone(d.lat, d.lon));
          const garage = !charging && ((d && isInGarageZone(d.lat, d.lon)) || looksLikeGarage(d));
          const fw = computeFreeWindow(d && d.schedule, nowMin);
          availability[bus_number] = {
            // Availability is decided by the schedule (a bus can be at the charger
            // but still have an active task now = working). Charging is only a flag.
            available: Boolean(!garage && fw.available),
            garage: Boolean(garage),
            charging: Boolean(charging),
            noSchedule: Boolean(fw.noSchedule),
            shiftDone: Boolean(fw.shiftDone),
            minutes: fw.minutes,
            station: d ? (d.targetStation || d.location || null) : null,
            city: garage ? 'מוסך' : (d ? (d.gpsCity || d.homeBranch || null) : null)
          };
        } catch {
          availability[bus_number] = { available: false };
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length || 1) }, worker));
    const count = Object.values(availability).filter(v => v.available).length;
    res.json({ availability, count, checked: rows.length });
  } catch (err) {
    safeError('Availability check error:', err);
    res.status(500).json({ error: 'שגיאה בבדיקת זמינות' });
  }
});

// GET /api/takalot/export/excel - Admin export of proactive faults to a styled,
// RTL Excel file. Optional ?status= filters to one status (else all).
router.get('/export/excel', requireAdmin, async (req, res) => {
  try {
    const statusFilter = req.query.status;
    const where = [];
    const params = [];
    if (statusFilter && VALID_STATUS.includes(statusFilter)) {
      where.push('t.status = ?');
      params.push(statusFilter);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const rows = db.prepare(`
      SELECT t.*, u.full_name AS technician_name
      FROM takalot t
      LEFT JOIN users u ON u.id = t.technician_id
      ${whereSql}
      ORDER BY
        CASE t.status WHEN 'פתוחה' THEN 0 WHEN 'מתוזמנת' THEN 1 WHEN 'בוצעה' THEN 2 ELSE 3 END,
        t.created_at DESC
    `).all(...params);

    const fmt = (iso) => {
      if (!iso) return '';
      // SQLite CURRENT_TIMESTAMP is UTC but has no zone marker; mark it so it
      // isn't read as local. ISO values with Z/offset are left as-is.
      let s = String(iso).trim();
      const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s);
      if (!hasZone && s.includes(' ')) s = s.replace(' ', 'T') + 'Z';
      const d = new Date(s);
      if (isNaN(d.getTime())) return iso;
      return d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    };

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'טיפולון';
    workbook.created = new Date();
    const worksheet = workbook.addWorksheet('תקלות יזומות', { views: [{ rightToLeft: true }] });

    worksheet.columns = [
      { header: 'מפעיל', key: 'operator', width: 16 },
      { header: 'מספר אוטובוס', key: 'bus_number', width: 16 },
      { header: 'מכשיר', key: 'product_name', width: 18 },
      { header: 'תיאור התקלה', key: 'description', width: 30 },
      { header: 'דחיפות', key: 'severity', width: 10 },
      { header: 'סטטוס', key: 'status', width: 12 },
      { header: 'נפתח', key: 'created_at', width: 18 },
      { header: 'מתוזמן ל', key: 'scheduled_at', width: 18 },
      { header: 'מיקום', key: 'scheduled_location', width: 20 },
      { header: 'בוצע', key: 'completed_at', width: 18 },
      { header: 'מה בוצע', key: 'resolution', width: 32 },
      { header: 'סגור באדי', key: 'edi', width: 12 },
      { header: 'טכנאי', key: 'technician_name', width: 16 }
    ];

    const headerRow = worksheet.getRow(1);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF15803D' } };
      cell.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });

    rows.forEach((r, index) => {
      const row = worksheet.addRow({
        operator: r.operator || '',
        bus_number: r.bus_number,
        product_name: r.product_name || '',
        description: r.description || '',
        severity: r.severity || '',
        status: r.status || '',
        created_at: fmt(r.created_at),
        scheduled_at: fmt(r.scheduled_at),
        scheduled_location: r.scheduled_location || '',
        completed_at: fmt(r.completed_at),
        resolution: r.resolution || '',
        edi: r.status === 'בוצעה' ? (r.is_edi_closed ? 'כן' : 'לא') : '',
        technician_name: r.technician_name || ''
      });
      const bg = index % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
      row.eachCell((cell, colNumber) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.font = { name: 'Segoe UI', size: 10, bold: colNumber === 2 };
        cell.alignment = { vertical: 'middle', horizontal: (colNumber === 2 || colNumber === 5 || colNumber === 6 || colNumber === 12) ? 'center' : 'right', wrapText: true };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
        if (colNumber === 5 && r.severity === 'דחוף') {
          cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFBE123C' } };
        }
      });
    });

    if (rows.length > 0) {
      worksheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: 13 } };
    }

    const date = new Date().toISOString().slice(0, 10);
    const filenameAscii = `tipulon_takalot_${date}.xlsx`;
    const filenameUtf8 = `תקלות_יזומות_${date}.xlsx`;
    const buffer = await workbook.xlsx.writeBuffer();

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameAscii}"; filename*=UTF-8''${encodeURIComponent(filenameUtf8)}`);
    res.setHeader('Content-Length', buffer.length);
    res.send(Buffer.from(buffer));

    logAudit(req.user.id, req.user.fullName, 'ייצוא תקלות יזומות לאקסל', 'תקלה יזומה', null, `יוצאו ${rows.length} תקלות${statusFilter ? ` (${statusFilter})` : ''}`);
  } catch (err) {
    safeError('Takalot export error:', err);
    res.status(500).json({ error: 'שגיאה בייצוא לאקסל' });
  }
});

export default router;
