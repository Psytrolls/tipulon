import assert from 'node:assert';
import { parseEdiEmail } from '../server/services/ediEmailParser.js';

let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('  ok -', name); };

// --- Fixtures: real symcotech bodies captured from the inbox ---

const busMail = {
  subject: 'תקלה-1087949',
  text: '| שם לקוח: | מפעיל דן בדרום | | מספר פניה: | 1087949 |\n| נושא הפניה: | תקלה |\n| מוצר: | ולידטור 430 - אוטובוס | | תחום: | |\n| מה עודכן בפניה? | נוסף מלל, מטפל שונה ליבגני קבישר |\n| מלל הפניה: | מכונת כרטוס -גש לנהג 50871404 |\n| סטטוס |\n| פתוח |\n| קריאת השירות עודכנה והועברה להמשך טיפולך | [לצפיה](https://edisbob.symcors.com:9800/main/contactsAndServices/contactServiceDetails/1087949) |',
};

const tvmMail = {
  subject: 'תקלה בעמדת טעינה TVM 3008 - דימונה-1062920',
  text: '| שם לקוח: | מטרופולין | | מספר פניה: | 1062920 |\n| נושא הפניה: | תקלה בעמדת טעינה TVM 3008 - דימונה |\n| מוצר: | TVMBUS | | תחום: | |\n| מה עודכן בפניה? | מטפל שונה ליבגני קבישר |\n| מלל הפניה: | קיבלנו פנייה שעמדת טעינה 3008 TVM בדימונה לא תקינה. פרטי טופס דיווח תקלה שצורף: תאריך הדיווח: 07/10/2026 שם המפעיל: מטרופולין סוג המוצר: TVM - עמדת טעינה במזומן ואשראי מספר עמדה או מכשיר: 3008 כתובת המוצר: דימונה, תחנה מרכזית סוג התקלה: לא ידוע תיאור מילולי: עמדת טעינה לא תקינה. לא ניתן לבצע טעינות. שם המדווח: יניב כהן טלפון ליצירת קשר: 0527993726 |\n| סטטוס |\n| פתוח |',
};

const clmMail = {
  subject: 'נייר קבלות לפני סיום-תקלה-1060141',
  text: '| שם לקוח: | אגד | | מספר פניה: | 1060141 |\n| נושא הפניה: | נייר קבלות לפני סיום-תקלה |\n| מוצר: | CLM | | תחום: | |\n| מה עודכן בפניה? | נוסף מלל, מטפל שונה ליבגני קבישר |\n| מלל הפניה: | נייר קבלות לפני סיום-תקלה |\n| סטטוס |\n| פתוח |',
};

const preventiveMail = {
  subject: 'תחזוקה מונעת 50893304-1064483',
  text: 'שם לקוח: מפעיל דן באר שבע מספר פניה: 1064483 נושא הפניה: תחזוקה מונעת 50893304 מוצר: אוטובוס תחום: מה עודכן בפניה? נוסף מלל מלל הפניה: בוצע ב 27/9 על ידי יבגני קבישר סטטוס סיום טיפול טכנאי קריאת השירות',
};

const pceLineGuardMail = {
  subject: 'תקלה-1087947',
  text: 'שם לקוח: מפעיל דן בדרום מספר פניה: 1087947 נושא הפניה: תקלה מוצר: ולידטור 430 - אוטובוס תחום: מה עודכן בפניה? נוסף מלל, מטפל שונה ליבגני קבישר מלל הפניה: מכונת כרטוס -לא פעיל גש לנהג בקו 7 א 68530303 סטטוס פתוח קריאת השירות',
};

const htmlMail = {
  subject: 'תקלה-1088108',
  html: '<table><tr><td>שם לקוח:</td><td>מפעיל דן בדרום</td><td>מספר פניה:</td><td>1088108</td></tr><tr><td>נושא הפניה:</td><td>תקלה</td></tr><tr><td>מוצר:</td><td>PCE415 - כניסה</td></tr><tr><td>מלל הפניה:</td><td>מכונת כרטוס לא פעיל 14946802</td></tr><tr><td>סטטוס</td></tr><tr><td>פתוח</td></tr></table>',
};

// --- Tests ---

t('bus fault: classified, call number, bus number, operator, EDI link', () => {
  const r = parseEdiEmail(busMail);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.callNumber, '1087949');
  assert.strictEqual(r.equipType, 'אוטובוס');
  assert.strictEqual(r.operator, 'דן בדרום');
  assert.ok(r.busCandidates.includes('50871404'), 'bus 50871404 found');
  assert.strictEqual(r.assetId, '50871404');
  assert.ok(r.ediUrl.endsWith('/1087949'));
});

t('TVM fault: station number + address from embedded form', () => {
  const r = parseEdiEmail(tvmMail);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.equipType, 'TVM');
  assert.strictEqual(r.callNumber, '1062920');
  assert.strictEqual(r.operator, 'מטרופולין');
  assert.strictEqual(r.assetId, '3008');
  assert.ok(/דימונה/.test(r.location), 'location has דימונה: ' + r.location);
  assert.ok(/לא תקינה/.test(r.description), 'desc from תיאור מילולי');
  assert.strictEqual(r.busCandidates.length, 0, 'no bus candidates on TVM');
});

t('CLM fault: opens, no asset id, operator אגד', () => {
  const r = parseEdiEmail(clmMail);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.equipType, 'CLM');
  assert.strictEqual(r.callNumber, '1060141');
  assert.strictEqual(r.operator, 'אגד');
  assert.strictEqual(r.assetId, null);
});

t('preventive maintenance: ignored', () => {
  const r = parseEdiEmail(preventiveMail);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'preventive_maintenance');
});

t('line-number noise does not become the bus number', () => {
  const r = parseEdiEmail(pceLineGuardMail);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.busCandidates, ['68530303']);
  assert.strictEqual(r.assetId, '68530303');
});

t('fault with non-תקלה subject (no communication) still opens', () => {
  const r = parseEdiEmail({
    subject: 'ולידטור באוטובוס - אין תקשורת-1088172',
    text: '| שם לקוח: | מפעיל דן בדרום | | מספר פניה: | 1088172 |\n| נושא הפניה: | ולידטור באוטובוס - אין תקשורת |\n| מוצר: | ולידטור 430 - אוטובוס |\n| מלל הפניה: | תקלה מדווחת: אין תקשורת (616). מספר אוטובוס: 17776303. |\n| סטטוס |\n| פתוח |',
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.callNumber, '1088172');
  assert.strictEqual(r.equipType, 'אוטובוס');
  assert.ok(r.busCandidates.includes('17776303'));
});

t('parses from raw HTML when no plain text part', () => {
  const r = parseEdiEmail(htmlMail);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.callNumber, '1088108');
  assert.strictEqual(r.equipType, 'אוטובוס');
  assert.ok(r.busCandidates.includes('14946802'));
});

console.log(`\n${pass} parser tests passed`);
