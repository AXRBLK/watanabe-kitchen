/**
 * Watanabe Kitchen quote builder: Google Sheet backend.
 *
 * Lives inside the "Quotes & Invoices" spreadsheet (Extensions > Apps Script).
 * One-time setup: run setup(), then Deploy > New deployment > Web app,
 * "Execute as: Me", "Who has access: Anyone". See the README for each step.
 *
 * The web app accepts POSTs from the quote builder. Every request must carry
 * the access key that setup() generates; without it nothing is read or written.
 */

const QUOTES_TAB = 'Quotes';
const INVOICES_TAB = 'Invoices';
const PHOTO_FOLDER_NAME = 'Photos';
const INVOICE_FOLDER_NAME = 'Invoices';
const HOME_FOLDER_NAME = 'Watanabe Kitchen / Xerophyte'; // holds this spreadsheet, the invoices folder and the photos folder
const SETTINGS_TAB = 'Settings';
const OLIVE = '#2f301f';
const CREAM = '#ece8df';

const QUOTE_HEADERS = [
  'Quote ID', 'Quote #', 'Last saved', 'Quote date', 'Client', 'Client email', 'Title',
  'People', 'Meals / person / day', 'Days / week', 'Weeks', 'Total meals',
  'Hours', 'Hourly rate', 'Labor', 'Markup %', 'Markup $', 'Service fee',
  'Groceries (estimate)', 'Materials & misc.', 'Subtotal', 'Tax', 'Total',
  'Per meal', 'Per person', 'Per day', 'Per week', 'Menu', 'Invoices',
  'Groceries spent', 'Spent vs estimate', 'Closed', 'Close reason', 'Deposit paid', 'Deposit paid on', 'Hours worked', 'Hours vs estimate', 'Billed at', 'Data (do not edit)',
];
/* 0-based position of a Quotes column by its header. */
function qc_(name) { const i = QUOTE_HEADERS.indexOf(name); if (i < 0) throw new Error('No Quotes column ' + name); return i; }
const SPENDING_TAB = 'Spending';
const SUBS_TAB = 'Meal subscriptions';

/** The Meal subscriptions tab; an older "Subscriptions" tab is renamed so its rows are kept. */
function subsTab_(ss) {
  const old = ss.getSheetByName('Subscriptions');
  if (old && !ss.getSheetByName(SUBS_TAB)) old.setName(SUBS_TAB);
  const sh = tab_(ss, SUBS_TAB, SUBS_HEADERS);
  // Columns added since the tab was made get their headers; text columns stay plain text, "Last saved" stays a date.
  const head = sh.getRange(1, 1, 1, SUBS_HEADERS.length).getValues()[0];
  if (head.join('|') !== SUBS_HEADERS.join('|')) {
    sh.getRange(1, 1, 1, SUBS_HEADERS.length).setValues([SUBS_HEADERS]).setFontWeight('bold').setBackground(OLIVE).setFontColor(CREAM);
    const rows = Math.max(1, sh.getMaxRows() - 1);
    sh.getRange(2, 8, rows, 1).setNumberFormat('@');
    sh.getRange(2, 9, rows, 1).setNumberFormat('yyyy-mm-dd hh:mm');
    sh.getRange(2, 10, rows, 4).setNumberFormat('@'); // type, time, instructions, address
    sh.getRange(2, 14, rows, 1).setNumberFormat('0'); // portions per delivery
    sh.getRange(2, 15, rows, 1).setNumberFormat('@'); // paid weeks: the start date of each week paid
  }
  return sh;
}
const SUBS_HEADERS = ['ID', 'Name', 'Price per week', 'Delivery days', 'Dietary needs', 'Starts', 'Ends', 'Active', 'Last saved', 'Type', 'Delivery time', 'Delivery instructions', 'Address', 'Portions per delivery', 'Paid weeks'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // 0 = Monday, as in the app
const SPENDING_HEADERS = ['Quote #', 'Client', 'Covers', 'Spent', 'Estimate for this', 'Difference', 'Note', 'Last saved', 'Quote ID', 'Entry ID'];
/* Older sheets: add any newer columns (spending, closed) just before the hidden data column, so every other column stays put. */
function upgradeQuotesTab_(sh) {
  if (sh.getLastColumn() >= QUOTE_HEADERS.length) return;
  // Two requests at once (the app often sends a few together) must not both add the new columns, so take the lock
  // and look again before changing anything.
  const lock = LockService.getScriptLock(); const had = lock.hasLock();
  if (!had) lock.waitLock(20000);
  try { upgradeQuotesTabLocked_(sh); } finally { if (!had) lock.releaseLock(); }
}
function upgradeQuotesTabLocked_(sh) {
  SpreadsheetApp.flush();
  const width = sh.getLastColumn();
  if (width >= QUOTE_HEADERS.length) return;
  const head = sh.getRange(1, 1, 1, width).getValues()[0];
  const dataCol = head.indexOf('Data (do not edit)') + 1;
  if (!dataCol) return;
  const extra = QUOTE_HEADERS.slice(qc_('Invoices') + 1, qc_('Data (do not edit)'));
  const missing = extra.filter(function (h) { return head.indexOf(h) < 0; });
  if (!missing.length) return;
  sh.insertColumnsBefore(dataCol, missing.length);
  sh.showColumns(dataCol, missing.length); sh.hideColumns(dataCol + missing.length);
  sh.getRange(1, dataCol, 1, missing.length).setValues([missing]).setFontWeight('bold').setBackground(OLIVE).setFontColor(CREAM);
  missing.forEach(function (h, i) {
    const r = sh.getRange(2, dataCol + i, sh.getMaxRows() - 1, 1);
    if (h === 'Groceries spent') r.setNumberFormat('$#,##0.00');
    if (h === 'Spent vs estimate') r.setNumberFormat('+$#,##0.00;-$#,##0.00;$0.00');
    if (h === 'Closed' || h === 'Deposit paid on') r.setNumberFormat('yyyy-mm-dd');
    if (h === 'Deposit paid') r.setNumberFormat('$#,##0.00');
    if (h === 'Hours vs estimate') r.setNumberFormat('+0.##;-0.##;0');
  });
}

const STATUSES = ['Unpaid', 'Partly paid', 'Paid', 'Void'];
const INVOICE_HEADERS = [
  'Invoice #', 'Invoice date', 'Due date', 'Client', 'Client email', 'Quote #', 'Quote ID',
  'Service fee', 'Groceries', 'Materials & misc.', 'Subtotal', 'Tax', 'Total',
  'Status', 'Paid on', 'Invoice', 'Amount paid', 'Tip', 'Invoice doc ID', 'Deposit applied', 'Markup (not on invoice)',
];
const INV_DOC_COL = 19, INV_DEP_COL = 20, INV_MK_COL = 21; // Invoices log: doc ID, and the deposit taken off this invoice

/**
 * Puts the spreadsheet, the Invoices folder and the Photos folder into one Drive folder,
 * "Watanabe Kitchen / Xerophyte". Safe to run again. Run it once from the Apps Script editor after
 * updating this script: that also asks for the new permissions (Google Docs for invoices).
 */
function organizeDrive() {
  const home = homeFolder_();
  DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId()).moveTo(home);
  photoFolder_(); invoiceFolder_(); // each moves itself into the home folder if it's elsewhere
  return home.getUrl();
}

/** The parent folder, made once next to wherever the spreadsheet was. */
function homeFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('HOME_FOLDER_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* deleted; make a new one */ }
  }
  const file = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId());
  const ps = file.getParents(); const parent = ps.hasNext() ? ps.next() : DriveApp.getRootFolder();
  if (parent.getName() === HOME_FOLDER_NAME) { props.setProperty('HOME_FOLDER_ID', parent.getId()); return parent; }
  const home = parent.createFolder(HOME_FOLDER_NAME);
  props.setProperty('HOME_FOLDER_ID', home.getId());
  file.moveTo(home);
  return home;
}
/** Moves a folder into the home folder if it isn't there already. */
/** Gives a folder its current name (e.g. the old "Watanabe Kitchen invoices" becomes "Invoices"), checked once. */
function named_(folder, name) {
  const props = PropertiesService.getScriptProperties(); const key = 'NAMED_' + folder.getId();
  if (props.getProperty(key) === name) return folder;
  if (folder.getName() !== name) folder.setName(name);
  props.setProperty(key, name);
  return folder;
}
function intoHome_(folder) {
  const props = PropertiesService.getScriptProperties(); const key = 'IN_HOME_' + folder.getId();
  if (props.getProperty(key)) return folder; // already checked once: skip the Drive lookups
  const home = homeFolder_(); const ps = folder.getParents();
  if (!(ps.hasNext() && ps.next().getId() === home.getId())) folder.moveTo(home);
  props.setProperty(key, '1');
  return folder;
}

/** Run once from the Apps Script editor. Creates the tabs and the access key. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  tab_(ss, QUOTES_TAB, QUOTE_HEADERS);
  tab_(ss, INVOICES_TAB, INVOICE_HEADERS);
  tab_(ss, SPENDING_TAB, SPENDING_HEADERS);
  subsTab_(ss);
  organizeDrive();
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('ACCESS_KEY');
  if (!key) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('ACCESS_KEY', key);
  }
  Logger.log('Access key (paste into the quote builder Settings): ' + key);
  return key;
}

/** Run this to replace the access key, e.g. if the old one was shared by mistake. */
function resetAccessKey() {
  PropertiesService.getScriptProperties().deleteProperty('ACCESS_KEY');
  return setup();
}

function doGet() {
  return json_({ ok: true, message: 'Quote builder backend is running. It only accepts POST requests from the app.' });
}

// Bump with each change so the app can show which version of this script is deployed.
const SCRIPT_VERSION = '2026-12-13g';

/* Invoice lines with markup folded into the line it belongs to: no separate markup line for the client.
   Grocery markup -> Groceries; materials markup -> spread over those lines; labor markup and $5 rounding
   -> chef service. The markup total is logged for Niki in the Invoices tab only. Mirrored in app.js. */
function invoiceLines_(s, SERVICE) {
  const c2 = function (x) { return Math.round(x * 100) / 100; };
  const labor = n_(s.labor), hours = n_(s.hours), groceries = n_(s.groceries);
  const xs = (s.extrasLines || []).map(function (x) { return [txt_(x.label), n_(x.amount)]; });
  const xTot = xs.reduce(function (a, x) { return a + x[1]; }, 0);
  const mg = groceries > 0 ? n_(s.markupGroceries) : 0;
  const me = xTot > 0 ? n_(s.markupExtras) : 0;
  let rest = c2(n_(s.service) - labor - mg - me); // labor markup + rounding
  let g = c2(groceries + mg);
  let left = me;
  const ex = xs.map(function (x, i) { const m = i === xs.length - 1 ? c2(left) : c2(me * x[1] / xTot); left -= m; return [x[0], c2(x[1] + m)]; });
  const out = [];
  const T = c2(labor + (labor > 0 ? rest : 0));
  if (labor > 0) {
    const r = hours > 0 ? c2(T / hours) : 0;
    if (hours > 0 && Math.abs(c2(r * hours) - T) < 0.005) out.push([SERVICE, r, hours, T]);
    else out.push([SERVICE + (hours > 0 ? ' (' + hours + ' hrs)' : ''), T, 1, T]);
    rest = 0;
  }
  if (Math.abs(rest) >= 0.005 && groceries > 0) { g = c2(g + rest); rest = 0; }
  if (Math.abs(rest) >= 0.005 && ex.length) { ex[0][1] = c2(ex[0][1] + rest); rest = 0; }
  if (Math.abs(rest) >= 0.005) out.push([SERVICE, rest, 1, rest]);
  if (groceries > 0) out.push(['Groceries', g, 1, g]);
  ex.forEach(function (x) { out.push([x[0], x[1], 1, x[1]]); });
  return out;
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    const key = PropertiesService.getScriptProperties().getProperty('ACCESS_KEY');
    if (!key) throw new Error('Run setup() in the Apps Script editor first.');
    if (req.key !== key) throw new Error('Wrong access key. Check Settings in the quote builder.');
    const fn = ACTIONS[req.action];
    if (!fn) throw new Error('Unknown action: ' + req.action);
    out = fn(req) || {};
    out.ok = true; out.version = SCRIPT_VERSION;
  } catch (err) {
    // Where it failed (function and line), so a problem can be traced: "… (buildInvoiceDoc_, line 743)".
    const at = String((err && err.stack) || '').match(/at (?:(\S+) )?\(?[^:()]*:(\d+)/);
    out = { ok: false, error: String((err && err.message) || err) + (at ? ' (' + (at[1] ? at[1] + ', ' : '') + 'line ' + at[2] + ')' : ''), version: SCRIPT_VERSION };
  }
  return json_(out);
}

const ACTIONS = {
  ping: function () {
    return { sheetName: SpreadsheetApp.getActiveSpreadsheet().getName() };
  },

  saveQuote: function (req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sh = tab_(ss, QUOTES_TAB, QUOTE_HEADERS);
      const q = req.quote, s = req.summary;
      renamePhotos_(q);
      if (!q || !q.id) throw new Error('Quote is missing its id.');
      let row = findRow_(sh, 1, q.id);
      if (!q.number) q.number = row ? String(sh.getRange(row, 2).getValue()) : nextNumber_(sh, 2, 'Q-');
      if (!row) row = sh.getLastRow() + 1;
      const invs = invoicesFor_(ss, q.id);
      q.invoices = invs.map(function (i) { return i.number; });
      const client = q.client || {};
      // Closing is done from Saved quotes (closeQuote); a save from the form keeps whatever the sheet says.
      const keep = row <= sh.getLastRow() ? sh.getRange(row, qc_('Closed') + 1, 1, 2).getValues()[0] : ['', ''];
      q.closed = keep[0] ? { on: dateStr_(keep[0]), reason: String(keep[1] || '') } : null;
      // The deposit is recorded with recordDeposit (or typed into the sheet); a save keeps what the sheet says.
      const dep = row <= sh.getLastRow() ? sh.getRange(row, qc_('Deposit paid') + 1, 1, 2).getValues()[0] : ['', ''];
      q.deposit = n_(dep[0]) > 0 ? { amount: n_(dep[0]), on: dateStr_(dep[1]) } : null;
      const hw = s.hoursActual != null ? n_(s.hoursActual) : hoursActualOf_(q);
      sh.getRange(row, 1, 1, QUOTE_HEADERS.length).setValues([[
        q.id, q.number, new Date(), txt_(q.date), txt_(client.name), txt_(client.email), txt_(q.title),
        n_(q.people), n_(q.mealsPerDay), n_(q.daysPerWeek), n_(q.weeks), n_(s.servings),
        n_(s.hours), n_(s.rate), n_(s.labor), n_(s.markupPct), n_(s.markup), n_(s.service),
        n_(s.groceries), n_(s.extras), n_(s.subtotal), n_(s.tax), n_(s.total),
        n_(s.perMeal), n_(s.perPerson), n_(s.perDay), n_(s.perWeek), txt_(s.menu),
        txt_((q.invoices || []).join(', ')),
        n_(s.spent) ? n_(s.spent) : '', n_(s.spent) ? Math.round((n_(s.spent) - n_(s.spentEstimate)) * 100) / 100 : '',
        keep[0], keep[1], dep[0], dep[1],
        // Hours actually worked (as entered in the app), the difference from the estimate, and how it's billed.
        hw || '', hw ? Math.round((hw - n_(s.hours)) * 100) / 100 : '', txt_(s.billAt || ''),
        "'" + JSON.stringify(q),
      ]]);
      writeSpending_(ss, sh, row, q, s);
      return { number: q.number, sheetUrl: ss.getUrl() + '#gid=' + sh.getSheetId(), invoices: invs, deposit: q.deposit };
    } finally {
      lock.releaseLock();
    }
  },

  listQuotes: function () {
    const sh = tab_(SpreadsheetApp.getActiveSpreadsheet(), QUOTES_TAB, QUOTE_HEADERS);
    const last = sh.getLastRow();
    if (last < 2) return { quotes: [] };
    const rows = sh.getRange(2, 1, last - 1, QUOTE_HEADERS.length).getValues();
    const tz = Session.getScriptTimeZone();
    const byQuote = invoicesByQuote_(SpreadsheetApp.getActiveSpreadsheet());
    const quotes = rows.filter(function (r) { return r[0]; }).map(function (r) {
      return {
        invoices: byQuote[String(r[0])] || [],
        id: String(r[0]), number: String(r[1]),
        saved: r[2] instanceof Date ? r[2].getTime() : 0,
        date: r[3] instanceof Date ? Utilities.formatDate(r[3], tz, 'yyyy-MM-dd') : String(r[3]),
        client: String(r[4]), title: String(r[6]), total: Number(r[qc_('Total')]) || 0,
        spent: spentOf_(r),
        closed: r[qc_('Closed')] ? dateStr_(r[qc_('Closed')]) : '', closeReason: String(r[qc_('Close reason')] || ''),
        deposit: n_(r[qc_('Deposit paid')]) > 0 ? { amount: n_(r[qc_('Deposit paid')]), on: dateStr_(r[qc_('Deposit paid on')]) } : null,
        // For Reports
        // For the Reports calendar: when the job runs.
        start: ((dataOf_(r) || {}).start) || '', end: ((dataOf_(r) || {}).end) || '',
        address: (((dataOf_(r) || {}).client) || {}).address || '', // for the day map
        jobType: ((dataOf_(r) || {}).jobType) || '', // calendar colour; blank = worked out from the cooking days
        hoursActual: n_(r[qc_('Hours worked')]) || hoursActualOf_(dataOf_(r)),
        sched: (function (d) { const s = (d && d.schedule) || {}; return { mode: s.mode || 'days', weekdays: s.weekdays || [] }; })(dataOf_(r)), hours: Number(r[qc_('Hours')]) || 0, labor: Number(r[qc_('Labor')]) || 0,
        markup: Number(r[qc_('Markup $')]) || 0, service: Number(r[qc_('Service fee')]) || 0, groceries: Number(r[qc_('Groceries (estimate)')]) || 0,
        extrasSpent: extrasSpentOf_(r).spent, extrasSpentEst: extrasSpentOf_(r).est,
        extras: Number(r[qc_('Materials & misc.')]) || 0, tax: Number(r[qc_('Tax')]) || 0, people: Number(r[qc_('People')]) || 0, meals: Number(r[qc_('Total meals')]) || 0,
      };
    });
    quotes.sort(function (a, b) { return a.date === b.date ? b.saved - a.saved : (a.date < b.date ? 1 : -1); }); // newest quote date first
    return { quotes: quotes };
  },

  /** Every saved quote, newest first, so the app can offer past dishes, days and menus for reuse. */
  library: function () {
    const sh = tab_(SpreadsheetApp.getActiveSpreadsheet(), QUOTES_TAB, QUOTE_HEADERS);
    const last = sh.getLastRow();
    if (last < 2) return { quotes: [] };
    const rows = sh.getRange(2, 1, last - 1, QUOTE_HEADERS.length).getValues();
    const quotes = [];
    rows.forEach(function (r) {
      if (!r[0]) return;
      try {
        const quote = JSON.parse(String(r[QUOTE_HEADERS.length - 1]));
        quote.number = String(r[1]);
        // Client name and email edited in the sheet win over the saved copy.
        quote.client = quote.client || {};
        if (String(r[qc_('Client')]).trim()) quote.client.name = String(r[qc_('Client')]).trim();
        if (String(r[qc_('Client email')]).trim()) quote.client.email = String(r[qc_('Client email')]).trim();
        // Keep the payload small: the library only needs menus, client details, costs and spending, not invoice copies, photos or shopping lists.
        ['invoiceDocs', 'invoiceInfo', 'invoices', 'photos', 'shop', 'shopText', 'intro', 'notes', 'seasonalNote', 'oneOffNote', 'recurringNote'].forEach(function (k) { delete quote[k]; });
        quotes.push({ saved: r[2] instanceof Date ? r[2].getTime() : 0, quote: quote });
      } catch (e) { /* skip a row whose data cell was edited by hand */ }
    });
    quotes.sort(function (a, b) { return b.saved - a.saved; });
    return { quotes: quotes.slice(0, 200) };
  },

  /** Mark an invoice paid (with the amount received and the date) or unpaid again. Updates the Invoices log and the invoice tab. */
  setInvoicePaid: function (req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const log = tab_(ss, INVOICES_TAB, INVOICE_HEADERS);
      if (String(log.getRange(1, 17).getValue()) !== 'Amount paid' || String(log.getRange(1, 18).getValue()) !== 'Tip') log.getRange(1, 17, 1, 2).setValues([['Amount paid', 'Tip']]).setFontWeight('bold').setBackground(OLIVE).setFontColor(CREAM);
      const row = findRow_(log, 1, req.number);
      if (!row) throw new Error('Invoice ' + req.number + ' is not in the Invoices log.');
      const paid = !!req.paid;
      const total = Number(log.getRange(row, 13).getValue()) || 0;
      const deposit = log.getLastColumn() >= INV_DEP_COL ? n_(log.getRange(row, INV_DEP_COL).getValue()) : 0;
      const due = Math.round((total - deposit) * 100) / 100; // what this invoice asks for after any deposit
      const amount = paid ? (req.amount === '' || req.amount == null ? due : n_(req.amount)) : '';
      const on = paid ? (/^\d{4}-\d{2}-\d{2}$/.test(String(req.paidOn || '')) ? req.paidOn : Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')) : '';
      // Less than the total received: Partly paid, so it still counts as owed.
      const status = !paid ? 'Unpaid' : amount < due - 0.005 ? 'Partly paid' : 'Paid';
      log.getRange(row, 14).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).build());
      log.getRange(row, 14, 1, 2).setValues([[status, on ? isoToDate_(on) : '']]);
      log.getRange(row, 15).setNumberFormat('yyyy-mm-dd');
      // Anything received above the invoice total is a tip.
      const tip = paid && amount > due + 0.005 ? Math.round((amount - due) * 100) / 100 : '';
      log.getRange(row, 17, 1, 2).setValues([[amount, tip]]).setNumberFormat('$#,##0.00');
      // On the invoice doc (or, for older invoices, the invoice tab): a Paid line and the balance under the total, or clear them.
      const docId = String(log.getRange(row, INV_DOC_COL).getValue() || '');
      if (docId) { try { stampInvoiceDoc_(docId, paid, on, amount, tip, due); } catch (e) { /* doc deleted or moved: the log still records it */ } }
      const inv = docId ? null : ss.getSheetByName(String(req.number));
      if (inv) {
        const col = inv.getRange(1, 3, inv.getLastRow(), 1).getValues().map(function (r) { return String(r[0]); });
        const t = col.indexOf('TOTAL') + 1;
        if (t) {
          const lines = inv.getRange(t + 1, 3, 2, 2);
          if (paid) {
            lines.setValues([['PAID ' + Utilities.formatDate(isoToDate_(on), Session.getScriptTimeZone(), 'MM.dd.yyyy'), amount], tip ? ['INCLUDES TIP', tip] : ['BALANCE DUE', '=MAX(0,D' + t + '-D' + (t + 1) + ')']]);
            inv.getRange(t + 1, 4, 2, 1).setNumberFormat('$#,##0.00');
            inv.getRange(t + 1, 3, 2, 2).setFontFamily('Montserrat').setFontSize(10).setHorizontalAlignment('right');
            inv.getRange(t + 1, 3, 1, 2).setFontColor('#2e7d32').setFontWeight('bold');
            inv.getRange(t + 2, 3, 1, 2).setFontColor('#6b6b6b').setFontWeight('normal');
          } else lines.clearContent();
        }
      }
      return { number: req.number, status: status, paidOn: on, amountPaid: paid ? amount : null, tip: tip || 0, total: total, deposit: deposit, due: due };
    } finally {
      lock.releaseLock();
    }
  },

  /** Meal subscriptions (no quote): one row each on the Meal subscriptions tab. */
  listSubs: function () {
    const sh = subsTab_(SpreadsheetApp.getActiveSpreadsheet());
    const last = sh.getLastRow(); if (last < 2) return { subs: [] };
    const subs = sh.getRange(2, 1, last - 1, SUBS_HEADERS.length).getValues().filter(function (r) { return String(r[0]); }).map(function (r) {
      return { id: String(r[0]), name: String(r[1]), price: Number(r[2]) || 0,
        days: String(r[3]).split(/[,\s]+/).map(function (d) { return DAY_NAMES.indexOf(d.slice(0, 3)); }).filter(function (i) { return i >= 0; }),
        diet: String(r[4]), start: dateStr_(r[5]), end: dateStr_(r[6]), active: String(r[7]).toLowerCase() !== 'no', type: String(r[9] || ''), time: String(r[10] || ''), notes: String(r[11] || ''), address: String(r[12] || ''), portions: Number(r[13]) || 0, paid: String(r[14] || '').split(/\s*,\s*/).filter(Boolean) };
    });
    return { subs: subs };
  },
  saveSub: function (req) {
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      const s = req.sub || {}; if (!s.id) throw new Error('Missing subscription id');
      const sh = subsTab_(SpreadsheetApp.getActiveSpreadsheet());
      const row = findRow_(sh, 1, s.id) || sh.getLastRow() + 1;
      const days = (s.days || []).slice().sort().map(function (i) { return DAY_NAMES[i]; }).filter(String).join(', ');
      sh.getRange(row, 1, 1, SUBS_HEADERS.length).setValues([[txt_(s.id), txt_(s.name || ''), n_(s.price), days, txt_(s.diet || ''),
        /^\d{4}-\d{2}-\d{2}$/.test(s.start || '') ? isoToDate_(s.start) : '', /^\d{4}-\d{2}-\d{2}$/.test(s.end || '') ? isoToDate_(s.end) : '', s.active === false ? 'No' : 'Yes', new Date(), txt_(s.type || ''), txt_(s.time || ''), txt_(s.notes || ''), txt_(s.address || ''), Number(s.portions) || 0, txt_((s.paid || []).join(', '))]]);
      sh.getRange(row, 3).setNumberFormat('$#,##0.00'); sh.getRange(row, 6, 1, 2).setNumberFormat('yyyy-mm-dd');
      return { id: s.id };
    } finally { lock.releaseLock(); }
  },
  deleteSub: function (req) {
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      const sh = subsTab_(SpreadsheetApp.getActiveSpreadsheet());
      const row = findRow_(sh, 1, req.id); if (row) sh.deleteRow(row);
      return { id: req.id };
    } finally { lock.releaseLock(); }
  },

  /** Close a quote (with an optional reason) or reopen it. Closed quotes are hidden in Saved quotes unless she shows them. */
  /** Records (or clears) the deposit received for a quote: Deposit paid / Deposit paid on in the Quotes tab. */
  recordDeposit: function (req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sh = tab_(SpreadsheetApp.getActiveSpreadsheet(), QUOTES_TAB, QUOTE_HEADERS);
      const row = findRow_(sh, 1, req.id);
      if (!row) throw new Error('Save the quote first, then record the deposit.');
      const amount = req.clear ? 0 : n_(req.amount);
      const on = /^\d{4}-\d{2}-\d{2}$/.test(String(req.on || '')) ? req.on : Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
      const cells = sh.getRange(row, qc_('Deposit paid') + 1, 1, 2);
      if (amount > 0) { cells.setValues([[amount, isoToDate_(on)]]); sh.getRange(row, qc_('Deposit paid') + 1).setNumberFormat('$#,##0.00'); sh.getRange(row, qc_('Deposit paid on') + 1).setNumberFormat('yyyy-mm-dd'); }
      else cells.clearContent();
      return { deposit: amount > 0 ? { amount: amount, on: on } : null };
    } finally {
      lock.releaseLock();
    }
  },

  closeQuote: function (req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sh = tab_(SpreadsheetApp.getActiveSpreadsheet(), QUOTES_TAB, QUOTE_HEADERS);
      const row = findRow_(sh, 1, req.id);
      if (!row) throw new Error('That quote is no longer in the sheet.');
      const on = req.closed ? Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd') : '';
      sh.getRange(row, qc_('Closed') + 1, 1, 2).setValues([[on, req.closed ? txt_(req.reason || '') : '']]);
      return { closed: on, closeReason: req.closed ? String(req.reason || '') : '' };
    } finally {
      lock.releaseLock();
    }
  },

  getQuote: function (req) {
    const sh = tab_(SpreadsheetApp.getActiveSpreadsheet(), QUOTES_TAB, QUOTE_HEADERS);
    const row = findRow_(sh, 1, req.id);
    if (!row) throw new Error('That quote is no longer in the sheet.');
    const quote = JSON.parse(String(sh.getRange(row, QUOTE_HEADERS.length).getValue()));
    quote.number = String(sh.getRange(row, 2).getValue());
    const cl = sh.getRange(row, qc_('Closed') + 1, 1, 2).getValues()[0];
    quote.closed = cl[0] ? { on: dateStr_(cl[0]), reason: String(cl[1] || '') } : null;
    const dp = sh.getRange(row, qc_('Deposit paid') + 1, 1, 2).getValues()[0];
    quote.deposit = n_(dp[0]) > 0 ? { amount: n_(dp[0]), on: dateStr_(dp[1]) } : null;
    // Edits made straight in the sheet's visible columns win over the saved data copy.
    const vis = sh.getRange(row, 4, 1, 4).getValues()[0]; // Quote date, Client, Client email, Title
    const d = vis[0] instanceof Date ? Utilities.formatDate(vis[0], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(vis[0] || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) quote.date = d;
    quote.client = quote.client || {};
    if (String(vis[1]).trim()) quote.client.name = String(vis[1]).trim();
    if (String(vis[2]).trim()) quote.client.email = String(vis[2]).trim();
    if (String(vis[3]).trim()) quote.title = String(vis[3]).trim();
    const invs = invoicesFor_(SpreadsheetApp.getActiveSpreadsheet(), req.id);
    quote.invoices = invs.map(function (i) { return i.number; });
    return { quote: quote, invoices: invs };
  },

  /** What the sheet says about one quote right now: its number (blank if its row was deleted) and its invoices. */
  quoteStatus: function (req) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = tab_(ss, QUOTES_TAB, QUOTE_HEADERS);
    const row = findRow_(sh, 1, req.id);
    return { number: row ? String(sh.getRange(row, 2).getValue()) : '', invoices: invoicesFor_(ss, req.id) };
  },

  uploadPhoto: function (req) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(req.dataUrl || '');
    if (!m) throw new Error('Photo must be a JPG, PNG or WebP image.');
    const name = photoFileName_(req.name || 'photo.jpg');
    const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name);
    const file = photoFolder_().createFile(blob);
    return { id: file.getId() };
  },

  /**
   * Shared app settings live in the Settings tab: Key | Setting | Value | Notes. Edit the Value column
   * in the sheet and every device picks it up the next time the app opens. "created" tells the app the
   * tab is new or empty, so it can fill it in from its current settings.
   */
  getSettings: function () {
    const t = settingsTab_(SpreadsheetApp.getActiveSpreadsheet());
    const values = {};
    const last = t.sh.getLastRow();
    if (last >= 2) t.sh.getRange(2, 1, last - 1, 3).getValues().forEach(function (r) {
      const k = String(r[0]).trim();
      if (k) values[k] = r[2] instanceof Date ? r[2].toISOString() : r[2];
    });
    return { values: values, created: t.created || !Object.keys(values).length };
  },
  /** Writes values by key. New keys are added with their label and notes; existing rows only get a new value. */
  saveSettings: function (req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sh = settingsTab_(SpreadsheetApp.getActiveSpreadsheet()).sh;
      (req.rows || []).forEach(function (r) {
        const key = String(r.key || '').trim(); if (!key) return;
        const value = typeof r.value === 'number' ? r.value : txt_(r.value);
        const row = findRow_(sh, 1, key);
        if (row) sh.getRange(row, 3).setValue(value);
        else sh.getRange(sh.getLastRow() + 1, 1, 1, 4).setValues([[key, txt_(r.label || key), value, txt_(r.note || '')]]);
      });
      return {};
    } finally {
      lock.releaseLock();
    }
  },

  /** Default cover and footer images for every quote: Drive file ids kept with the script (older app versions). */
  getBranding: function () {
    const p = PropertiesService.getScriptProperties();
    return { coverId: p.getProperty('COVER_ID') || '', footerId: p.getProperty('FOOTER_ID') || '' };
  },
  saveBranding: function (req) {
    const p = PropertiesService.getScriptProperties();
    [['coverId', 'COVER_ID'], ['footerId', 'FOOTER_ID']].forEach(function (pair) {
      const v = String(req[pair[0]] || '');
      if (v) p.setProperty(pair[1], v); else p.deleteProperty(pair[1]);
    });
    return {};
  },

  getPhoto: function (req) {
    const folder = photoFolder_();
    const file = DriveApp.getFileById(String(req.id));
    // Only hand back files that live in the quote photos folder.
    let inFolder = false;
    const parents = file.getParents();
    while (parents.hasNext()) if (parents.next().getId() === folder.getId()) inFolder = true;
    if (!inFolder) throw new Error('That file is not a quote photo.');
    const blob = file.getBlob();
    return { dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
  },

  createInvoice: function (req) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const log = tab_(ss, INVOICES_TAB, INVOICE_HEADERS);
      const q = req.quote || {}, s = req.summary || {}, biz = req.business || {};
      const client = q.client || {};
      const number = nextNumber_(log, 1, 'INV-');
      const issued = parseDate_(req.invoiceDate) || new Date();
      const due = new Date(issued.getTime());
      due.setDate(due.getDate() + (parseInt(req.termsDays, 10) || 0));

      // Line items: description, rate, quantity, total. The chef service shows an hourly rate that
      // already includes any markup, so the client never sees the markup itself.
      // Without a breakdown (her choice on the quote), the whole job is one line.
      const SERVICE = 'Chef service: menu planning, shopping, prep and cooking';
      const hours = n_(s.hours);
      const lines = [];
      if (req.breakdown === false) {
        lines.push([SERVICE, n_(s.subtotal), 1, n_(s.subtotal)]);
      } else {
        invoiceLines_(s, SERVICE).forEach(function (l) { lines.push(l); });
      }

      // The invoice itself: a Google Doc in the invoices folder (next to this spreadsheet).
      // A deposit already received comes off the total: the doc shows it and the amount still due.
      const depositAmt = s.deposit && n_(s.deposit.amount) > 0 ? Math.min(n_(s.deposit.amount), n_(s.total)) : 0;
      const doc = buildInvoiceDoc_({ number: number, issued: issued, due: due, client: client, q: q, s: s, biz: biz, lines: lines, deposit: depositAmt ? { amount: depositAmt, on: s.deposit.on } : null });
      const url = doc.getUrl();
      if (String(log.getRange(1, INVOICE_HEADERS.length).getValue()) !== INVOICE_HEADERS[INVOICE_HEADERS.length - 1]) log.getRange(1, 1, 1, INVOICE_HEADERS.length).setValues([INVOICE_HEADERS]).setFontWeight('bold');
      const r = log.getLastRow() + 1;
      log.getRange(r, 1, 1, INVOICE_HEADERS.length).setValues([[
        number, issued, due, txt_(client.name), txt_(client.email), txt_(q.number), txt_(q.id),
        n_(s.service), n_(s.groceries), n_(s.extras), n_(s.subtotal), n_(s.tax), n_(s.total),
        'Unpaid', '', '=HYPERLINK("' + url + '","' + number + '")', '', '', doc.getId(), depositAmt || '', n_(s.markup) || '',
      ]]);
      if (depositAmt) log.getRange(r, INV_DEP_COL).setNumberFormat('$#,##0.00');
      if (n_(s.markup)) log.getRange(r, INV_MK_COL).setNumberFormat('$#,##0.00');
      log.getRange(r, 14).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).build());
      return { number: number, url: url };
    } finally {
      lock.releaseLock();
    }
  },
};

/* ---------- helpers ---------- */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* The Spending tab: one row per "what you actually spent" entry, replaced each time the quote is saved. Quote # links to its row on the Quotes tab. */
function writeSpending_(ss, quotesSh, quoteRow, q, s) {
  const sp = tab_(ss, SPENDING_TAB, SPENDING_HEADERS);
  const idCol = SPENDING_HEADERS.indexOf('Quote ID') + 1;
  for (let r = sp.getLastRow(); r >= 2; r--) if (String(sp.getRange(r, idCol).getValue()) === String(q.id)) sp.deleteRow(r);
  const entries = Array.isArray(s.spending) ? s.spending : [];
  if (!entries.length) return;
  const link = '#gid=' + quotesSh.getSheetId() + '&range=A' + quoteRow;
  const label = String(q.number || '').replace(/"/g, '');
  const now = new Date();
  const rows = entries.map(function (e) {
    const spent = n_(e.amount), est = n_(e.estimate);
    return ['=HYPERLINK("' + link + '","' + label + '")', txt_((q.client || {}).name || ''), txt_(e.covers || 'Whole job'), spent, est, Math.round((spent - est) * 100) / 100, txt_(e.note || ''), now, txt_(q.id), txt_(e.id || '')];
  });
  sp.getRange(sp.getLastRow() + 1, 1, rows.length, SPENDING_HEADERS.length).setValues(rows);
}

/* What she has recorded as spent for a quote row: the Groceries spent column, or (saved before that column existed) the entries in the data copy. */
function dataOf_(r) { try { return JSON.parse(String(r[qc_('Data (do not edit)')])); } catch (e) { return null; } }
function isoToDate_(iso) { const p = String(iso).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function dateStr_(v) { return v instanceof Date ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(v || ''); }
/* Spending recorded against materials & misc. lines, and what those lines were quoted at. */
function extrasSpentOf_(r) {
  const q = dataOf_(r) || {};
  const out = { spent: 0, est: 0 };
  (q.actuals || []).forEach(function (a) {
    const c = String(a.covers || ''); if (c.indexOf('extra:') !== 0 || !(Number(a.amount) > 0)) return;
    out.spent += Number(a.amount);
    const x = (q.extras || []).filter(function (e) { return e.id === c.slice(6); })[0];
    out.est += x ? Number(x.amount) || 0 : 0;
  });
  return out;
}
/* Hours she actually worked (whole job), from the quote's per-day entries; blank entries use the estimate. 0 when none were entered. */
function hoursActualOf_(q) {
  if (!q || !q.actualHours) return 0;
  const ah = q.actualHours; let any = false, total = 0;
  const sched = q.schedule || {}; const built = (q.days || []).length || 1;
  const serve = sched.mode === 'weeks' ? (sched.weekdays || []).length * (Number(sched.weeks) || 1) : Number(sched.count) || 1;
  (q.days || []).forEach(function (d, i) {
    const uses = sched.mode === 'weeks' && d.weekday != null && built > 1 ? (Number(sched.weeks) || 1) : Math.floor(serve / built) + (i < serve % built ? 1 : 0);
    const e = ah[d.id] || {};
    const p = e.prep === '' || e.prep == null ? (Number(d.prep) || 0) * uses : Number(e.prep);
    const c = e.cook === '' || e.cook == null ? (Number(d.cook) || 0) * uses : Number(e.cook);
    if ((e.prep !== '' && e.prep != null) || (e.cook !== '' && e.cook != null)) any = true;
    total += p + c;
  });
  return any ? Math.round(total * 100) / 100 : 0;
}
function spentOf_(r) {
  const col = Number(r[qc_('Groceries spent')]);
  if (col > 0) return col;
  const q = dataOf_(r);
  return ((q && q.actuals) || []).filter(function (a) { return String(a.covers || '').indexOf('extra:') !== 0; }).reduce(function (t, a) { return t + (Number(a.amount) || 0); }, 0);
}

function tab_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground(OLIVE).setFontColor(CREAM);
    sh.setFrozenRows(1);
    const moneyCols = name === QUOTES_TAB ? [14, 15, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27] : [8, 9, 10, 11, 12, 13];
    moneyCols.forEach(function (c) { sh.getRange(2, c, sh.getMaxRows() - 1, 1).setNumberFormat('$#,##0.00'); });
    if (name === QUOTES_TAB) sh.hideColumns(headers.length);
    if (name === INVOICES_TAB) sh.getRange(2, 2, sh.getMaxRows() - 1, 2).setNumberFormat('yyyy-mm-dd');
    if (name === QUOTES_TAB) {
      sh.getRange(2, qc_('Groceries spent') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('$#,##0.00');
      sh.getRange(2, qc_('Spent vs estimate') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('+$#,##0.00;-$#,##0.00;$0.00');
      sh.getRange(2, qc_('Closed') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
      sh.getRange(2, qc_('Deposit paid') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('$#,##0.00');
      sh.getRange(2, qc_('Deposit paid on') + 1, sh.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
    }
    if (name === SPENDING_TAB) {
      sh.getRange(2, 4, sh.getMaxRows() - 1, 2).setNumberFormat('$#,##0.00');
      sh.getRange(2, 6, sh.getMaxRows() - 1, 1).setNumberFormat('+$#,##0.00;-$#,##0.00;$0.00');
      sh.hideColumns(9, 2);
    }
  } else if (name === QUOTES_TAB) {
    upgradeQuotesTab_(sh);
    // Older sheets: these were labelled "at cost", but groceries are an estimate she can bill as quoted or as actually spent.
    const h = sh.getRange(1, 19, 1, 2).getValues()[0];
    if (h[0] === 'Groceries (at cost)' || h[1] === 'Materials & misc. (at cost)') sh.getRange(1, 19, 1, 2).setValues([['Groceries (estimate)', 'Materials & misc.']]);
  }
  return sh;
}

/**
 * Invoices recorded in the Invoices log, grouped by quote id. An invoice counts while its log row
 * exists and its status isn't Void (and, for older tab invoices, while its tab exists), so voiding
 * the row in the sheet is enough to cancel one.
 */
function invoicesByQuote_(ss) {
  const log = ss.getSheetByName(INVOICES_TAB);
  const out = {};
  if (!log || log.getLastRow() < 2) return out;
  const width = Math.min(INVOICE_HEADERS.length, log.getLastColumn() || 16);
  log.getRange(2, 1, log.getLastRow() - 1, width).getValues().forEach(function (r) {
    const number = String(r[0]); const quoteId = String(r[6]); const status = String(r[13] || 'Unpaid');
    const hasDoc = !!String(r[INV_DOC_COL - 1] || ''); // newer invoices are Google Docs; older ones are tabs in this sheet
    if (!number || !quoteId || status === 'Void' || (!hasDoc && !ss.getSheetByName(number))) return;
    (out[quoteId] = out[quoteId] || []).push({ number: number, status: status, total: Number(r[12]) || 0, date: dateStr_(r[1]), service: Number(r[7]) || 0, groceries: Number(r[8]) || 0, extras: Number(r[9]) || 0, tax: Number(r[11]) || 0, paidOn: dateStr_(r[14]), amountPaid: r[16] === '' || r[16] == null ? null : Number(r[16]), deposit: Number(r[INV_DEP_COL - 1]) || 0 });
  });
  return out;
}
function invoicesFor_(ss, quoteId) {
  return invoicesByQuote_(ss)[String(quoteId)] || [];
}

function settingsTab_(ss) {
  let sh = ss.getSheetByName(SETTINGS_TAB);
  let created = false;
  if (!sh) {
    sh = ss.insertSheet(SETTINGS_TAB, 0);
    created = true;
    sh.getRange(1, 1, 1, 4).setValues([['Key', 'Setting', 'Value', 'Notes']]).setFontWeight('bold').setBackground(OLIVE).setFontColor(CREAM);
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 110); sh.setColumnWidth(2, 240); sh.setColumnWidth(3, 440); sh.setColumnWidth(4, 360);
    sh.getRange(2, 3, sh.getMaxRows() - 1, 1).setWrap(true);
  }
  return { sh: sh, created: created };
}

function findRow_(sh, col, value) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const vals = sh.getRange(2, col, last - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) if (String(vals[i][0]) === String(value)) return i + 2;
  return 0;
}

function nextNumber_(sh, col, prefix) {
  const last = sh.getLastRow();
  let max = 0;
  if (last >= 2) {
    sh.getRange(2, col, last - 1, 1).getValues().forEach(function (r) {
      const m = new RegExp('^' + prefix + '(\\d+)$').exec(String(r[0]));
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
  }
  return prefix + ('0000' + (max + 1)).slice(-4);
}

/* ---------- Invoice docs ---------- */

/** "Invoices": made once, inside the home folder. */
function invoiceFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('INVOICE_FOLDER_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return named_(intoHome_(f), INVOICE_FOLDER_NAME); } catch (e) { /* deleted; make a new one */ }
  }
  const folder = homeFolder_().createFolder(INVOICE_FOLDER_NAME);
  props.setProperty('INVOICE_FOLDER_ID', folder.getId());
  return folder;
}

/** Builds the invoice as a Google Doc: logo and business, issued-to and invoice details, line items, totals, payment info. */
function buildInvoiceDoc_(o) {
  const INK = '#2b2b2b', SOFT = '#6b6b6b', RULE = '#cfcfcf', FONT = 'Montserrat';
  const tz = Session.getScriptTimeZone();
  const fmt = function (d) { return Utilities.formatDate(d, tz, 'MM.dd.yyyy'); };
  const usd = function (v) { return '$' + n_(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  const doc = DocumentApp.create(o.number + (o.client.name ? ' · ' + String(o.client.name) : ''));
  DriveApp.getFileById(doc.getId()).moveTo(invoiceFolder_());
  const body = doc.getBody();
  body.setMarginTop(48).setMarginBottom(48).setMarginLeft(56).setMarginRight(56);
  body.editAsText().setFontFamily(FONT).setFontSize(10).setForegroundColor(INK);
  const noBorders = function (t) { t.setBorderWidth(0); return t; };
  // Formatting never stops an invoice from being made: if one style step fails, the text is still there.
  const style = function (el, size, bold, color) { if (!el) return el; try { const tx = el.editAsText(); tx.setFontFamily(FONT); if (size) tx.setFontSize(size); tx.setBold(!!bold); if (color) tx.setForegroundColor(color); } catch (e) { /* keep going */ } return el; };
  const right = function (cell) { for (let i = 0; i < cell.getNumChildren(); i++) { const c = cell.getChild(i); if (c.getType() === DocumentApp.ElementType.PARAGRAPH) c.asParagraph().setAlignment(DocumentApp.HorizontalAlignment.RIGHT); } return cell; };

  // Header: INVOICE on the left; logo, business name, address and email on the right.
  const biz = o.biz || {};
  const bizAddr = String(biz.address || '').split('\n').map(function (x) { return x.trim(); }).filter(String);
  const head = noBorders(body.appendTable([['I N V O I C E', '']]));
  style(head.getCell(0, 0), 26, true, '#444444');
  const hr = head.getCell(0, 1);
  hr.clear();
  const LOGO = /^https:\/\/[^"]+$/.test(biz.logo || '') ? biz.logo : 'https://axrblk.github.io/watanabe-kitchen/invoice-logo.png';
  try { const img = hr.getChild(0).asParagraph().appendInlineImage(UrlFetchApp.fetch(LOGO).getBlob()); const w = img.getWidth(), h = img.getHeight(); img.setHeight(56).setWidth(Math.round((w / h) * 56)); } catch (e) { /* no logo: carry on */ }
  style(hr.appendParagraph(String(biz.name || 'Watanabe Kitchen')), 13, true, INK);
  if (bizAddr.length) style(hr.appendParagraph(bizAddr.join('\n')), 9, false, SOFT);
  if (biz.email) style(hr.appendParagraph(String(biz.email)), 9, false, SOFT);
  right(hr);
  body.appendParagraph('');

  // Issued to (left) and invoice details (right).
  const c = o.client || {};
  const left = [['ISSUED TO:', true], [c.name || '', false], [c.address || '', false], [[c.email, c.phone].filter(Boolean).join('  ·  '), false], [o.q.title || '', false]].filter(function (x) { return x[0]; });
  const rightRows = [['INVOICE NO:', o.number], ['DATE:', fmt(o.issued)], ['DUE DATE:', fmt(o.due)]];
  if (o.q.number) rightRows.push(['QUOTE:', o.q.number]);
  if (o.s.dates) rightRows.push(['SERVICE DATES:', o.s.dates]);
  const info = noBorders(body.appendTable([['', '']]));
  const il = info.getCell(0, 0); il.clear();
  // Paragraph.setText returns nothing, so set the text first and style the paragraph itself.
  left.forEach(function (x, i) { let para; const first = i === 0 && il.getNumChildren() ? il.getChild(0) : null; if (first && first.getType() === DocumentApp.ElementType.PARAGRAPH) { para = first.asParagraph(); para.setText(String(x[0])); } else para = il.appendParagraph(String(x[0])); style(para, x[1] ? 9 : 10, x[1], x[1] ? INK : '#444444'); });
  const ir = info.getCell(0, 1); ir.clear();
  const det = noBorders(ir.appendTable(rightRows));
  for (let r = 0; r < det.getNumRows(); r++) { style(det.getCell(r, 0), 9, true, SOFT); style(det.getCell(r, 1), 10, r === 0, INK); right(det.getCell(r, 1)); det.getCell(r, 0).setPaddingTop(1).setPaddingBottom(1); det.getCell(r, 1).setPaddingTop(1).setPaddingBottom(1); }
  try { if (ir.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH && ir.getNumChildren() > 1) ir.getChild(0).removeFromParent(); } catch (e) { /* Docs keeps a paragraph in the cell: fine */ }
  body.appendParagraph('');

  // Line items.
  const items = [['DESCRIPTION', 'RATE', 'QTY', 'TOTAL']].concat(o.lines.map(function (l) { return [String(l[0]), usd(l[1]), String(+n_(l[2]).toFixed(2)), usd(l[3])]; }));
  const t = body.appendTable(items);
  t.setBorderColor(RULE).setBorderWidth(0.5);
  t.setColumnWidth(0, 270); t.setColumnWidth(1, 80); t.setColumnWidth(2, 50); t.setColumnWidth(3, 90);
  for (let r = 0; r < t.getNumRows(); r++) for (let k = 0; k < 4; k++) { const cell = t.getCell(r, k); style(cell, r === 0 ? 9 : 10, r === 0, r === 0 ? INK : '#444444'); cell.setPaddingTop(6).setPaddingBottom(6); if (k) right(cell); }

  // Totals: Subtotal, Tax, Total (Paid and Balance due are added under Total when she records a payment).
  const totals = noBorders(body.appendTable([['', 'SUBTOTAL', usd(o.s.subtotal)], ['', n_(o.s.taxPct) ? 'Tax ' + n_(o.s.taxPct) + '%' : 'Tax', usd(o.s.tax)], ['', 'TOTAL', usd(o.s.total)]]));
  totals.setColumnWidth(0, 270); totals.setColumnWidth(1, 130); totals.setColumnWidth(2, 90);
  for (let r = 0; r < 3; r++) { style(totals.getCell(r, 1), r === 2 ? 11 : 10, r !== 1, r === 1 ? SOFT : INK); style(totals.getCell(r, 2), r === 2 ? 11 : 10, r !== 1, r === 1 ? SOFT : INK); right(totals.getCell(r, 1)); right(totals.getCell(r, 2)); }
  if (o.deposit) {
    const when = /^\d{4}-\d{2}-\d{2}$/.test(String(o.deposit.on || '')) ? ' ' + fmt(isoToDate_(o.deposit.on)) : '';
    [['DEPOSIT RECEIVED' + when, '−' + usd(o.deposit.amount), SOFT, false], ['AMOUNT DUE', usd(Math.max(0, n_(o.s.total) - o.deposit.amount)), INK, true]].forEach(function (x) {
      const row = totals.appendTableRow(); row.appendTableCell('');
      [x[0], x[1]].forEach(function (v) { const cell = row.appendTableCell(v); style(cell, x[3] ? 11 : 10, x[3], x[2]); right(cell); });
    });
  }
  body.appendParagraph('');

  // Payment info and thanks.
  style(body.appendParagraph('PAYMENT INFO:'), 9, true, INK);
  const pay = String(biz.payment || '').split('\n').map(function (x) { return x.trim(); }).filter(String);
  (pay.length ? pay : ['Payment details to follow.']).forEach(function (l) { style(body.appendParagraph(l), 10, false, '#444444'); });
  body.appendParagraph('');
  const thanks = style(body.appendParagraph('Thank you. いただきます!'), 10, false, SOFT); thanks.editAsText().setItalic(true);
  try { if (body.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH && !body.getChild(0).asParagraph().getText()) body.getChild(0).removeFromParent(); } catch (e) { /* leave the blank first line */ }
  doc.saveAndClose();
  return doc;
}

/** Records a payment on an invoice doc: Paid (date) and Balance due / Includes tip under the total, or clears them. */
function stampInvoiceDoc_(docId, paid, on, amount, tip, total) { // total here = what's due after any deposit
  const doc = DocumentApp.openById(docId); const body = doc.getBody();
  const tables = body.getTables(); let totals = null;
  tables.forEach(function (t) { for (let r = 0; r < t.getNumRows(); r++) if (t.getRow(r).getNumCells() === 3 && t.getCell(r, 1).getText() === 'TOTAL') totals = t; });
  if (!totals) return;
  // Take off earlier payment lines (the deposit and amount-due lines stay).
  while (totals.getNumRows() > 3 && /^(PAID |BALANCE DUE|INCLUDES TIP)/.test(totals.getCell(totals.getNumRows() - 1, 1).getText())) totals.removeRow(totals.getNumRows() - 1);
  if (paid) {
    const usd = function (v) { return '$' + n_(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
    const when = Utilities.formatDate(isoToDate_(on), Session.getScriptTimeZone(), 'MM.dd.yyyy');
    const rows = [['PAID ' + when, usd(amount), '#2e7d32', true], tip ? ['INCLUDES TIP', usd(tip), '#6b6b6b', false] : ['BALANCE DUE', usd(Math.max(0, total - amount)), '#6b6b6b', false]];
    rows.forEach(function (x) {
      const row = totals.appendTableRow(); row.appendTableCell(''); 
      [x[0], x[1]].forEach(function (v) { const cell = row.appendTableCell(v); const tx = cell.editAsText(); tx.setFontFamily('Montserrat').setFontSize(10).setBold(x[3]).setForegroundColor(x[2]); cell.getChild(0).asParagraph().setAlignment(DocumentApp.HorizontalAlignment.RIGHT); });
    });
  }
  doc.saveAndClose();
}

/** Photo file names: "Caption · quoteid-photoid.jpg", so they're easy to find in the Photos folder. */
function photoFileName_(name) {
  return String(name).replace(/[\/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'photo.jpg';
}
function renamePhotos_(q) {
  const photos = (q && q.photos) || []; if (!photos.length) return;
  let folderId = null;
  photos.forEach(function (p) {
    if (!p.driveId) return;
    const cap = String(p.caption || p.dish || '').trim();
    const want = photoFileName_((cap ? cap + ' · ' : '') + q.id + '-' + p.id + '.jpg');
    try {
      const f = DriveApp.getFileById(String(p.driveId));
      if (f.getName() === want) return;
      folderId = folderId || photoFolder_().getId();
      const ps = f.getParents(); let inFolder = false; while (ps.hasNext()) if (ps.next().getId() === folderId) inFolder = true;
      if (inFolder) f.setName(want); // only ever rename quote photos
    } catch (e) { /* photo deleted from Drive: nothing to rename */ }
  });
}

function photoFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try { return named_(intoHome_(DriveApp.getFolderById(id)), PHOTO_FOLDER_NAME); } catch (e) { /* folder was deleted; make a new one */ }
  }
  const folder = homeFolder_().createFolder(PHOTO_FOLDER_NAME);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function parseDate_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function n_(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

/** Text typed in the app is stored as text, never as a formula. */
function txt_(v) {
  const s = v == null ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
