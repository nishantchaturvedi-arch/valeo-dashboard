/**
 * Valeo caregiver sheet: connects the "Active Caregivers: Babysitting" sheet to the Valeo dashboard.
 *
 * Gives the dashboard live read and edit access to the tabs listed in EDIT_TABS (Staff details,
 * Visa Status, Homecare POC), and keeps the "Shifa Visa Tracker" tab used by the Shifa Visa Status page.
 *
 * Setup (once):
 *   1. In the sheet: Extensions > Apps Script. Replace everything with this file and Save.
 *   2. Choose the function "setup" in the toolbar and click Run. Allow access when asked.
 *      It prints a key in the Execution log. Copy the key.
 *   3. Deploy > New deployment > type Web app. Execute as: Me. Who has access: Anyone. Deploy.
 *      Copy the web app URL (ends in /exec).
 *   4. Dashboard > Caregiver Sheet (or Shifa Visa Status) > Connect sheet: paste the URL and the key.
 *
 * The sheet stays private: the web app answers only requests that carry the key, and only for
 * the tabs listed below. To change the key, run "newKey" and connect again with the new key.
 * After editing this script, use Deploy > Manage deployments > Edit > New version, so the URL stays the same.
 */
var EDIT_TABS = ['Staff details', 'Visa Status', 'Homecare POC'];
var TAB = 'Shifa Visa Tracker';
var COLS = [
  ['id', 'ID'], ['name', 'Caregiver'], ['city', 'City'], ['stage', 'Stage'],
  ['visaType', 'Current visa type'], ['visaStatus', 'Current visa status'], ['expiry', 'Visa expiry'],
  ['shifa', 'Shifa visa'], ['update', 'Shifa team update'], ['poc', 'Handled by'],
  ['joining', 'Joining date'], ['eid', 'EID / status change'], ['notes', 'Notes'],
  ['updatedAt', 'Updated at'], ['updatedBy', 'Updated by']
];
var DATE_KEYS = {expiry: 1, joining: 1};

function setup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('KEY')) props.setProperty('KEY', Utilities.getUuid().replace(/-/g, ''));
  var sh = tracker_();
  if (sh.getLastRow() < 2) syncFromTabs_();
  Logger.log('Key for the dashboard: ' + props.getProperty('KEY'));
  Logger.log('Rows in "' + TAB + '": ' + (sh.getLastRow() - 1));
}
function newKey() {
  var k = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('KEY', k);
  Logger.log('New key for the dashboard: ' + k);
}

// ── web app ──
function doGet(e) {
  return handle_(e && e.parameter || {});
}
function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ok: false, error: 'bad request'}); }
  return handle_(body);
}
function handle_(req) {
  var key = PropertiesService.getScriptProperties().getProperty('KEY');
  if (!key || req.key !== key) return out_({ok: false, error: 'wrong key'});
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var a = req.action || 'list';
    if (a === 'list') return out_({ok: true, rows: readRows_()});
    if (a === 'save') return out_({ok: true, row: saveRow_(req.row || {}, req.user || '')});
    if (a === 'delete') { deleteRow_(String(req.id || '')); return out_({ok: true}); }
    if (a === 'sync') { var n = syncFromTabs_(); return out_({ok: true, added: n.added, filled: n.filled, rows: readRows_()}); }
    if (a === 'tabs') return out_({ok: true, tabs: EDIT_TABS.filter(function (n) { return !!SpreadsheetApp.getActive().getSheetByName(n); })});
    if (a === 'read') return out_(readTab_(String(req.tab || '')));
    if (a === 'set') return out_(setCell_(String(req.tab || ''), +req.row, +req.col, req.value, req.expect));
    if (a === 'append') return out_(appendRow_(String(req.tab || ''), req.values || []));
    return out_({ok: false, error: 'unknown action'});
  } catch (err) {
    return out_({ok: false, error: String(err && err.message || err)});
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
}
function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ── tracker tab ──
function tracker_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(TAB);
  if (!sh) {
    sh = ss.insertSheet(TAB, 1);
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS.map(function (c) { return c[1]; })])
      .setFontWeight('bold').setBackground('#1F2A44').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidth(2, 200); sh.setColumnWidth(6, 220); sh.setColumnWidth(9, 260); sh.setColumnWidth(13, 200);
    sh.hideColumns(1);
  }
  return sh;
}
function tz_() { return SpreadsheetApp.getActive().getSpreadsheetTimeZone(); }
function readRows_() {
  var sh = tracker_(), n = sh.getLastRow();
  if (n < 2) return [];
  var v = sh.getRange(2, 1, n - 1, COLS.length).getValues(), tz = tz_();
  return v.filter(function (r) { return String(r[0]).trim() || String(r[1]).trim(); }).map(function (r) {
    var o = {};
    COLS.forEach(function (c, i) {
      var x = r[i];
      o[c[0]] = x instanceof Date ? Utilities.formatDate(x, tz, c[0] === 'updatedAt' ? "yyyy-MM-dd'T'HH:mm" : 'yyyy-MM-dd') : String(x == null ? '' : x).trim();
    });
    return o;
  });
}
function findRow_(sh, id) {
  var n = sh.getLastRow(); if (n < 2 || !id) return -1;
  var ids = sh.getRange(2, 1, n - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 2;
  return -1;
}
function toCells_(o, user) {
  o.updatedAt = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm');
  o.updatedBy = user || o.updatedBy || '';
  return COLS.map(function (c) {
    var v = String(o[c[0]] == null ? '' : o[c[0]]).trim();
    if (DATE_KEYS[c[0]] && /^\d{4}-\d{2}-\d{2}$/.test(v)) { var p = v.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
    return /^[=+\-@]/.test(v) ? "'" + v : v;   // never store text as a formula
  });
}
function saveRow_(row, user) {
  var sh = tracker_(), id = String(row.id || '').trim();
  if (!id) id = row.id = 'c' + new Date().getTime().toString(36);
  if (!String(row.name || '').trim()) throw new Error('caregiver name is empty');
  var cells = toCells_(row, user), at = findRow_(sh, id);
  if (at > 0) sh.getRange(at, 1, 1, COLS.length).setValues([cells]);
  else sh.appendRow(cells);
  ['expiry', 'joining'].forEach(function (k) {
    var ci = COLS.map(function (c) { return c[0]; }).indexOf(k) + 1, r = at > 0 ? at : sh.getLastRow();
    sh.getRange(r, ci).setNumberFormat('dd-mmm-yyyy');
  });
  return row;
}
function deleteRow_(id) {
  var sh = tracker_(), at = findRow_(sh, id);
  if (at > 0) sh.deleteRow(at);
}

// ── add caregivers from "Staff details" (Shifa + Active) and "Visa Status"; fills empty fields only ──
function syncFromTabs_() {
  var ss = SpreadsheetApp.getActive(), rows = readRows_(), added = 0, filled = 0, changed = {};
  var norm = function (s) { return String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z]/g, ''); };
  var find = function (n) {
    var k = norm(n); if (!k) return null;
    return rows.filter(function (r) { return norm(r.name) === k; })[0]
        || rows.filter(function (r) { var a = norm(r.name); return a && (a.indexOf(k) === 0 || k.indexOf(a) === 0); })[0] || null;
  };
  var put = function (n, data) {
    n = String(n || '').replace(/\s+/g, ' ').trim(); if (!n) return;
    var r = find(n);
    if (!r) { r = {id: 'c' + new Date().getTime().toString(36) + Math.random().toString(36).slice(2, 5), name: n}; rows.push(r); added++; changed[r.id] = r; }
    Object.keys(data).forEach(function (k) { if (data[k] && !r[k]) { r[k] = data[k]; filled++; changed[r.id] = r; } });
  };
  var staff = ss.getSheetByName('Staff details');
  if (staff && staff.getLastRow() > 1) {
    var v = staff.getDataRange().getDisplayValues(), h = v[0].map(function (x) { return String(x).trim().toLowerCase(); });
    var ix = function (re) { for (var i = 0; i < h.length; i++) if (re.test(h[i])) return i; return -1; };
    var iN = ix(/^caregiver/), iH = ix(/^homecare/), iS = ix(/^current status/), iC = ix(/^city/), iV = ix(/^visa/), iJ = ix(/^joining/), iE = ix(/^eid/);
    v.slice(1).forEach(function (r) {
      if (!/shifa/i.test(r[iH] || '') || !/active/i.test(r[iS] || '')) return;
      put(r[iN], {city: String(r[iC] || '').trim().toUpperCase(), stage: 'Active', visaType: String(r[iV] || '').trim(),
        joining: iJ >= 0 ? isoDate_(r[iJ]) : '', eid: iE >= 0 && /yes/i.test(r[iE] || '') ? 'Yes' : ''});
    });
  }
  var visa = ss.getSheetByName('Visa Status');
  if (visa && visa.getLastRow() > 1) {
    visa.getDataRange().getDisplayValues().slice(1).forEach(function (r) {
      var n = String(r[0] || '').trim(); if (!n || /newly joined/i.test(n)) return;
      if (/joining/i.test(r[1] || '')) { put(n, {stage: 'Joining', shifa: 'Pending', joining: textDate_(r[1]), notes: String(r[1]).trim()}); return; }
      var s = (String(r[2] || '') + ' ' + String(r[4] || '')).toLowerCase();
      put(n, {stage: 'Active', visaStatus: String(r[1] || '').trim(), expiry: textDate_(r[1]),
        shifa: /done/.test(s) ? 'Done' : /applied/.test(s) ? 'Applied' : /pending/.test(s) ? 'Pending' : '',
        update: String(r[3] || '').trim(), poc: String(r[5] || '').trim(), notes: /fine/.test(s) ? 'Fines pending' : ''});
    });
  }
  Object.keys(changed).forEach(function (id) { saveRow_(changed[id], 'sheet sync'); });
  return {added: added, filled: filled};
}
// "Visa expiring on 14 December" / "joining 2nd december" → yyyy-mm-dd (next year if that month is well past)
function textDate_(s) {
  var m = String(s || '').match(/(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i);
  if (!m) return '';
  var mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3 + 1, now = new Date(), y = now.getFullYear();
  if (mo < now.getMonth() + 1 - 2) y++;
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + (+m[1])).slice(-2);
}
function isoDate_(s) {
  s = String(s || '').trim(); if (!s) return '';
  var d = new Date(s); if (isNaN(d)) return '';
  return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd');
}

// ── generic tabs: read the whole tab, edit one cell, add a row ──
function editTab_(name) {
  if (EDIT_TABS.indexOf(name) < 0) throw new Error('tab not allowed: ' + name);
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('tab not found: ' + name);
  return sh;
}
function readTab_(name) {
  var sh = editTab_(name), r = sh.getLastRow(), c = sh.getLastColumn();
  var values = r && c ? sh.getRange(1, 1, r, c).getDisplayValues() : [];
  return {ok: true, tab: name, values: values, at: new Date().toISOString()};
}
function setCell_(name, row, col, value, expect) {
  var sh = editTab_(name);
  if (!(row >= 1) || !(col >= 1)) throw new Error('bad cell');
  var cell = sh.getRange(row, col), now = cell.getDisplayValue();
  // someone changed this cell since the dashboard loaded it: do not overwrite, send back what is there
  if (expect !== undefined && expect !== null && String(expect) !== now) return {ok: false, conflict: true, current: now, error: 'changed in the sheet since you loaded it'};
  var v = String(value == null ? '' : value);
  cell.setValue(/^[=+\-@]/.test(v) ? "'" + v : v);
  return {ok: true, value: cell.getDisplayValue()};
}
function appendRow_(name, values) {
  var sh = editTab_(name);
  var vals = (values || []).map(function (x) { var v = String(x == null ? '' : x); return /^[=+\-@]/.test(v) ? "'" + v : v; });
  if (!vals.some(function (x) { return String(x).trim(); })) throw new Error('empty row');
  sh.appendRow(vals);
  return {ok: true, row: sh.getLastRow()};
}
