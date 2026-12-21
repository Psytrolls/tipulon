/**
 * EDI e-mail ingestion: reads symcotech service notifications from a mailbox
 * over IMAP and auto-opens takalot. Deterministic, server-side, no AI.
 *
 * Config via env:
 *   EDI_INGEST_ENABLED   "1" / "true" to turn ingestion on
 *   IMAP_HOST            default imap.gmail.com
 *   IMAP_PORT            default 993
 *   IMAP_USER            mailbox address
 *   IMAP_PASS            Gmail App Password (16 chars)
 *   EDI_FROM            sender filter, default symcotech.co.il
 *   EDI_POLL_MINUTES     poll interval, default 3
 */

import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { db, logAudit } from '../db.js';
import { sendToRole } from './pushService.js';
import { parseEdiEmail } from './ediEmailParser.js';
import { safeLog, safeWarn, safeError } from '../utils/logger.js';

const EDI_FROM = process.env.EDI_FROM || 'symcotech.co.il';

function isEnabled() {
  const v = String(process.env.EDI_INGEST_ENABLED || '').toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function getConfig(key) {
  try {
    const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key);
    return row ? row.value : null;
  } catch (e) { return null; }
}

function setConfig(key, value) {
  try {
    db.prepare(`INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`).run(key, String(value));
  } catch (e) { safeWarn('[EDI] setConfig failed:', e.message); }
}

// Insert one takala from a parsed fault. Returns true if a new row was created.
export function openTakalaFromParsed(p) {
  // Dedup: one takala per EDI call number.
  const existing = db.prepare('SELECT id FROM takalot WHERE edi_call_number = ?').get(p.callNumber);
  if (existing) return false;

  let busNumber = null;
  let equipType = p.equipType;
  let notInFleet = false;

  if (equipType === 'אוטובוס') {
    // Pick the first candidate that is actually in our fleet; otherwise keep the
    // first valid-looking candidate and flag it as not-in-fleet.
    for (const c of p.busCandidates) {
      const bus = db.prepare('SELECT bus_number FROM buses WHERE bus_number = ?').get(c);
      if (bus) { busNumber = c; break; }
    }
    if (!busNumber) {
      busNumber = p.busCandidates[0] || p.assetId || null;
      notInFleet = true;
    }
  } else {
    busNumber = p.assetId || null;
  }

  // bus_number is NOT NULL in the schema — always store something meaningful.
  const busNumberValue = busNumber || p.assetId || equipType || 'ללא מספר';
  const operator = p.operator || 'דן בדרום';
  const description = (p.description || p.topic || 'תקלה מ-EDI').toString().slice(0, 1000);
  const location = p.location || (notInFleet ? 'לא בצי' : null);

  try {
    db.prepare(`
      INSERT INTO takalot (
        bus_number, operator, product_name, description, severity, status,
        opened_by, opened_by_name, source, edi_call_number, edi_url,
        equip_type, asset_id, location
      ) VALUES (?, ?, ?, ?, 'רגיל', 'פתוחה', NULL, 'מערכת EDI', 'edi_email', ?, ?, ?, ?, ?)
    `).run(
      busNumberValue, operator, p.product || null, description,
      p.callNumber, p.ediUrl || null, equipType, p.assetId || null, location
    );
  } catch (e) {
    // Unique index race / duplicate call number — treat as already handled.
    if (/UNIQUE|constraint/i.test(e.message)) return false;
    throw e;
  }

  logAudit(
    null,
    'מערכת EDI',
    'פתיחת תקלה אוטומטית מ-EDI',
    'תקלה יזומה',
    null,
    `פנייה #${p.callNumber} (${equipType}${busNumber ? `, ${busNumber}` : ''}) נפתחה אוטומטית מהמייל${notInFleet ? ' — לא בצי' : ''}`
  );
  return true;
}

let polling = false;

export async function pollEdiMailbox() {
  if (polling) return 0;
  if (!isEnabled()) return 0;
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASS;
  if (!user || !pass) {
    safeWarn('[EDI] IMAP_USER / IMAP_PASS not set — skipping poll.');
    return 0;
  }
  polling = true;

  // Cutoff: never open takalot for mail older than when ingestion was first
  // enabled (no backfill of the whole inbox).
  let since = getConfig('edi_ingest_since');
  if (!since) {
    since = new Date().toISOString();
    setConfig('edi_ingest_since', since);
    safeLog(`[EDI] First run — ingesting only mail after ${since}.`);
  }
  const sinceTs = new Date(since).getTime();
  const watermark = getConfig('edi_last_seen');
  const searchSinceDate = new Date(Math.max(sinceTs, watermark ? new Date(watermark).getTime() : 0));

  const client = new ImapFlow({
    host: process.env.IMAP_HOST || 'imap.gmail.com',
    port: Number(process.env.IMAP_PORT || 993),
    secure: true,
    auth: { user, pass },
    logger: false,
  });

  let opened = 0;
  let maxSeen = Math.max(sinceTs, watermark ? new Date(watermark).getTime() : 0);
  const openedItems = [];

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = await client.search({ from: EDI_FROM, since: searchSinceDate }, { uid: true });
      if (uids && uids.length) {
        for await (const msg of client.fetch(uids, { source: true, internalDate: true }, { uid: true })) {
          const itemTs = msg.internalDate ? new Date(msg.internalDate).getTime() : Date.now();
          if (itemTs > maxSeen) maxSeen = itemTs;
          // Skip anything at or before the enable cutoff.
          if (itemTs <= sinceTs) continue;

          let parsedMail;
          try {
            parsedMail = await simpleParser(msg.source);
          } catch (e) {
            safeWarn('[EDI] mail parse failed:', e.message);
            continue;
          }
          const result = parseEdiEmail({
            subject: parsedMail.subject,
            text: parsedMail.text,
            html: parsedMail.html || parsedMail.textAsHtml,
          });
          if (!result.ok) continue;

          try {
            if (openTakalaFromParsed(result)) {
              opened++;
              openedItems.push(result);
            }
          } catch (e) {
            safeError('[EDI] failed to open takala for call', result.callNumber, e.message);
          }
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (e) {
    safeError('[EDI] IMAP poll error:', e.message);
    try { await client.close(); } catch (_) {}
  } finally {
    polling = false;
  }

  if (maxSeen > 0) setConfig('edi_last_seen', new Date(maxSeen).toISOString());

  if (opened > 0) {
    safeLog(`[EDI] Opened ${opened} new takalot from mail.`);
    const first = openedItems[0];
    const title = '🔧 תקלות חדשות מ-EDI';
    const body = opened === 1
      ? `${first.equipType} ${first.assetId || ''} · ${(first.description || '').slice(0, 70)}`
      : `${opened} תקלות חדשות נפתחו אוטומטית`;
    try { sendToRole('technician', { title, body, url: '/', tag: 'takalot-new' }); } catch (_) {}
  }
  return opened;
}

export function startEdiIngestCron() {
  if (!isEnabled()) {
    safeLog('[EDI] Ingestion disabled (set EDI_INGEST_ENABLED=1 to turn on).');
    return;
  }
  const minutes = Math.max(1, Number(process.env.EDI_POLL_MINUTES || 3));
  safeLog(`[EDI] Ingestion enabled — polling every ${minutes} min from ${EDI_FROM}.`);

  setTimeout(() => { pollEdiMailbox().catch(e => safeWarn('[EDI] initial poll:', e.message)); }, 20 * 1000);
  setInterval(() => { pollEdiMailbox().catch(e => safeWarn('[EDI] poll:', e.message)); }, minutes * 60 * 1000);
}
