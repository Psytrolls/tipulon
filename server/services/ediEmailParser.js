/**
 * Pure parser for symcotech service e-mails ("עדכון פניה").
 *
 * Takes the e-mail subject and body (plain text OR raw HTML) and returns a
 * normalized object describing the fault, so the ingestion service can open a
 * takala. No DB / network access here — fully unit-testable.
 */

import { validateBusNumber } from '../validators.js';

// Template labels, in the order they appear in the mail body table.
const ORDER = [
  'שם לקוח:',
  'מספר פניה:',
  'נושא הפניה:',
  'מוצר:',
  'תחום:',
  'מה עודכן בפניה?',
  'מלל הפניה:',
  'סטטוס',
];

// Labels of the structured "דיווח תקלה" form that TVM/CLM/POS mails embed
// inside מלל הפניה.
const FORM_LABELS = [
  'תאריך הדיווח:',
  'שם המפעיל:',
  'סוג המוצר:',
  'מספר עמדה או מכשיר:',
  'מספר עמדה:',
  'כתובת המוצר:',
  'סוג התקלה:',
  'תיאור מילולי:',
  'שם המדווח',
  'טלפון',
];

function stripHtml(s) {
  if (!s) return '';
  return String(s)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

// Flatten the pipe table and all whitespace into single spaces.
function normalize(s) {
  return stripHtml(s).replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
}

// Value of ORDER[idx], sliced up to the next template label after it.
function sliceTemplateField(flat, idx) {
  const label = ORDER[idx];
  const i = flat.indexOf(label);
  if (i === -1) return '';
  const start = i + label.length;
  let end = flat.length;
  const next = ORDER[idx + 1];
  if (next) {
    const j = flat.indexOf(next, start);
    if (j !== -1) end = j;
  }
  return flat.slice(start, end).trim();
}

// Value of a form label inside the body, sliced up to the next form label.
function sliceFormField(body, label) {
  const i = body.indexOf(label);
  if (i === -1) return '';
  const start = i + label.length;
  let end = body.length;
  for (const other of FORM_LABELS) {
    if (other === label) continue;
    const j = body.indexOf(other, start);
    if (j !== -1 && j < end) end = j;
  }
  return body.slice(start, end).replace(/^[\s:,-]+/, '').trim();
}

function classifyEquipType(product, topic) {
  const hay = `${product} ${topic}`;
  if (/TVM/i.test(hay)) return 'TVM';
  if (/\bCLM\b/i.test(hay)) return 'CLM';
  if (/\bPOS\b/i.test(hay)) return 'POS';
  if (/אוטובוס|ולידטור|PCE/i.test(hay)) return 'אוטובוס';
  return 'אחר';
}

function normalizeOperator(raw) {
  if (!raw) return null;
  return raw.replace(/^מפעיל\s+/, '').trim() || null;
}

// All 7–8 digit runs that pass the fleet bus-number format check.
function busCandidates(body) {
  const out = [];
  const seen = new Set();
  for (const m of body.matchAll(/\d{7,8}/g)) {
    const n = m[0];
    if (seen.has(n)) continue;
    seen.add(n);
    if (validateBusNumber(n) === null) out.push(n);
  }
  return out;
}

/**
 * @param {{subject?: string, text?: string, html?: string}} mail
 * @returns {object} parsed result. `ok` is true when a takala should open.
 */
export function parseEdiEmail(mail = {}) {
  const subject = String(mail.subject || '').trim();
  const flat = normalize(mail.text || mail.html || '');

  const operator = normalizeOperator(sliceTemplateField(flat, 0));
  // Call number: from body, falling back to the trailing number in the subject.
  let callNumber = (sliceTemplateField(flat, 1).match(/\d+/) || [])[0] || null;
  if (!callNumber) {
    const sm = subject.match(/-(\d+)\s*$/);
    if (sm) callNumber = sm[1];
  }
  const topic = sliceTemplateField(flat, 2) || subject.replace(/-\d+\s*$/, '').trim();
  const product = sliceTemplateField(flat, 3);
  const updateText = sliceTemplateField(flat, 5);
  const body = sliceTemplateField(flat, 6);
  const statusRaw = (sliceTemplateField(flat, 7).match(/[^\s|]+/) || [])[0] || '';

  const equipType = classifyEquipType(product, topic);

  // EDI direct link: prefer the one in the mail, else construct it.
  let ediUrl = (flat.match(/https?:\/\/edisbob\.symcors\.com:\d+\/[^\s|)\]]+/) || [])[0] || null;
  if (!ediUrl && callNumber) {
    ediUrl = `https://edisbob.symcors.com:9800/main/contactsAndServices/contactServiceDetails/${callNumber}`;
  }

  // Structured form fields (present mostly on TVM; absent on buses/CLM).
  const formStation = sliceFormField(body, 'מספר עמדה או מכשיר:') || sliceFormField(body, 'מספר עמדה:');
  const formAddress = sliceFormField(body, 'כתובת המוצר:');
  const formDesc = sliceFormField(body, 'תיאור מילולי:');

  const buses = busCandidates(body);

  // Non-bus station number: from the form, else a number near "TVM"/station in
  // the topic/subject (e.g. "TVM 3008").
  let assetId = null;
  let location = null;
  if (equipType === 'אוטובוס') {
    assetId = buses[0] || null;
  } else {
    assetId = (formStation.match(/\d{2,6}/) || [])[0] || null;
    if (!assetId) {
      const t = `${topic} ${subject}`;
      assetId = (t.match(/TVM\s*(\d{2,6})/i) || [])[1] || (t.match(/\b(\d{3,6})\b/) || [])[1] || null;
    }
    location = formAddress || null;
  }

  const description = (equipType !== 'אוטובוס' && formDesc) ? formDesc : body;

  // Open everything EXCEPT preventive maintenance (תחזוקה מונעת). Faults arrive
  // under many different subjects ("תקלה", "אין תקשורת", "ולידטור באוטובוס…"),
  // so we must NOT require the literal word תקלה — we only exclude preventive.
  const isPreventive = /תחזוקה\s*מונעת/.test(topic);
  let ok = true;
  let reason = '';
  if (!callNumber) { ok = false; reason = 'no_call_number'; }
  else if (isPreventive) { ok = false; reason = 'preventive_maintenance'; }

  return {
    ok,
    reason,
    callNumber,
    operator,
    topic,
    product,
    updateText,
    body,
    status: statusRaw,
    ediUrl,
    equipType,
    busCandidates: buses,
    assetId,
    location,
    description,
  };
}

export default parseEdiEmail;
