'use strict';

// Admin add-member: the admin page creates a club member through the same
// find-or-create code player sign-in uses (findOrCreateClubMember), without a
// weekly row or a tag. Server side runs in the Node VM Sheets fake through
// doPost; page side runs the page's own addMember function with a fake DOM.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadCode, REPO_ROOT } = require('./helpers/load-code');

const html = fs.readFileSync(path.join(REPO_ROOT, 'src', 'admin', 'index.html'), 'utf8');
const code = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'Code.gs'), 'utf8');

function build(h) {
  const sheet = h.makeSpreadsheet(h.bound.SPREADSHEET_ID);
  const club = sheet.insertSheet('ClubMembers');
  club.appendRow(h.bound.CLUB_MEMBER_HEADERS);
  club.appendRow([1, 'Ann Archer', 'ann', '', 7, true, '2026-01-01', '2026-01-01']);
  club.appendRow([2, 'Bo Bell', '', '4455', 12, true, '2026-01-01', '2026-01-01']);
  const week = sheet.insertSheet('Week 2026-10-05');
  week.appendRow(h.bound.WEEKLY_RECORD_HEADERS);
  return { club, week };
}

function post(h, body) {
  return h.parse(h.fn('doPost')({
    postData: { contents: JSON.stringify(Object.assign({ spreadsheetId: h.bound.SPREADSHEET_ID }, body)) }
  }));
}

function members(club) {
  const values = club.getDataRange().getValues();
  return values.slice(1).map((row) => {
    const record = {};
    values[0].forEach((header, i) => { record[header] = row[i]; });
    return record;
  });
}

test('adminAddMember creates the member row sign-in would create', () => {
  const h = loadCode();
  const { club, week } = build(h);

  const result = post(h, { action: 'adminAddMember', name: '  Cy Cole ', udisc_username: ' cy ', pdga_number: '999' });

  assert.strictEqual(result.status, 'ok');
  assert.strictEqual(result.created, true);
  assert.strictEqual(result.member_number, 3);
  assert.match(result.message, /Cy Cole was added as member #3/);
  const added = members(club)[2];
  assert.strictEqual(added.member_number, 3);
  assert.strictEqual(added.name, 'Cy Cole');
  assert.strictEqual(added.udisc_username, 'cy');
  assert.strictEqual(String(added.pdga_number), '999');
  assert.strictEqual(added.is_active, true);
  assert.ok(added.created_at && added.updated_at);
  assert.strictEqual(week.getDataRange().getValues().length, 1, 'no weekly row is written');
});

test('the new member is in the roster the admin and sign-in pages list', () => {
  const h = loadCode();
  build(h);
  post(h, { action: 'adminAddMember', name: 'Dee Dunn' });
  const listed = post(h, { action: 'listClubMembers' });
  assert.ok(JSON.stringify(listed).includes('Dee Dunn'));
});

test('sign-in and admin share one create path: same record either way', () => {
  const viaAdmin = loadCode();
  const a = build(viaAdmin);
  post(viaAdmin, { action: 'adminAddMember', name: 'Eve East', udisc_username: 'eve' });

  const viaSignIn = loadCode();
  const b = build(viaSignIn);
  post(viaSignIn, { action: 'submitCheckIn', name: 'Eve East', udisc_username: 'eve', in_tag: 5, league_date: '2026-10-05' });

  const strip = (m) => Object.assign({}, m, { created_at: '', updated_at: '' });
  assert.deepStrictEqual(strip(members(a.club)[2]), strip(members(b.club)[2]));
  assert.strictEqual((code.match(/findOrCreateClubMember\(/g) || []).length, 3, 'definition + sign-in + admin call');
});

test('duplicate: an existing member is not added twice and the admin is told', () => {
  const h = loadCode();
  const { club } = build(h);

  const byName = post(h, { action: 'adminAddMember', name: 'ann archer' });
  assert.strictEqual(byName.status, 'ok');
  assert.strictEqual(byName.created, false);
  assert.strictEqual(byName.member_number, 1);
  assert.match(byName.message, /already a member \(#1\)/);

  const byPdga = post(h, { action: 'adminAddMember', name: 'Bo Bell', pdga_number: '4455' });
  assert.strictEqual(byPdga.created, false);
  assert.strictEqual(byPdga.member_number, 2);

  assert.strictEqual(members(club).length, 2, 'no row was appended');

  // Same name with a different identity is a different person, as at sign-in.
  const other = post(h, { action: 'adminAddMember', name: 'Ann Archer', udisc_username: 'ann2' });
  assert.strictEqual(other.created, true);
  assert.strictEqual(members(club).length, 3);
});

test('name is required and a missing ClubMembers tab is a clear error', () => {
  const h = loadCode();
  const { club } = build(h);
  for (const name of [undefined, null, '', '   ']) {
    const r = post(h, { action: 'adminAddMember', name });
    assert.strictEqual(r.status, 'error');
    assert.strictEqual(r.message, 'Player name is required.');
  }
  assert.strictEqual(members(club).length, 2);

  const bare = loadCode();
  bare.makeSpreadsheet(bare.bound.SPREADSHEET_ID);
  const r = post(bare, { action: 'adminAddMember', name: 'X' });
  assert.strictEqual(r.status, 'error');
  assert.match(r.message, /ClubMembers tab not found/);
});

test('admin-only: its own action, absent from the sign-in page; sign-in creation is unchanged', () => {
  const signIn = fs.readFileSync(path.join(REPO_ROOT, 'src', 'player', 'sign-in', 'index.html'), 'utf8');
  assert.ok(!signIn.includes('adminAddMember'), 'the player page never calls the admin action');
  assert.match(html, /action: 'adminAddMember'/);
  assert.strictEqual((code.match(/'adminAddMember'/g) || []).length, 1, 'one route branch');

  // submitCheckIn does not answer to the admin action and the admin action
  // does not check anyone in.
  const h = loadCode();
  const { week } = build(h);
  post(h, { action: 'adminAddMember', name: 'Fay Fox' });
  assert.strictEqual(week.getDataRange().getValues().length, 1);
});

// ─── Page ────────────────────────────────────────────────────────────────────

function pageFn(name) {
  const re = new RegExp('(?:async )?function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}\\n');
  const m = html.match(re);
  assert.ok(m, 'page defines ' + name);
  return m[0];
}

function runAddMember(reply, opts) {
  opts = opts || {};
  const els = {};
  const el = (id, value) => (els[id] = { id, value: value || '', textContent: '', className: '', innerHTML: '', disabled: false, reset() { this.resetCalled = true; } });
  el('addMemberName', opts.name === undefined ? ' Gus Gray ' : opts.name);
  el('addMemberUdisc', 'gus');
  el('addMemberPdga', '');
  el('btnAddMember');
  el('addMemberResult');
  el('addMemberForm');
  const calls = [];
  const logs = [];
  let reloads = 0;
  const src = pageFn('setAddMemberStatus') + pageFn('addMember') + '\nreturn addMember;';
  const factory = new Function('document', 'fetch', 'API_URL', 'getSpreadsheetId', 'escHtml', 'log', 'checkInLastData', 'getActiveLeagueDate', 'loadCheckIn', src);
  const addMember = factory(
    { getElementById: (id) => els[id] },
    async (url, req) => { calls.push(JSON.parse(req.body)); return { json: async () => reply }; },
    'http://api', () => 'sheet1', (s) => String(s).replace(/</g, '&lt;'), (m) => logs.push(m),
    opts.rosterLoaded ? {} : null, () => '2026-10-05', () => { reloads++; }
  );
  return addMember({ preventDefault() {} }).then(() => ({ els, calls, logs, reloads }));
}

test('page: success posts the form fields, shows the message, clears the form, refreshes a loaded roster', async () => {
  const r = await runAddMember({ status: 'ok', created: true, member_number: 9, message: 'Gus Gray was added as member #9.' }, { rosterLoaded: true });
  assert.deepStrictEqual(r.calls[0], { action: 'adminAddMember', spreadsheetId: 'sheet1', name: 'Gus Gray', udisc_username: 'gus', pdga_number: '' });
  assert.strictEqual(r.els.addMemberResult.className, 'status ok');
  assert.match(r.els.addMemberResult.innerHTML, /added as member #9/);
  assert.ok(r.els.addMemberForm.resetCalled);
  assert.strictEqual(r.reloads, 1);
  assert.strictEqual(r.els.btnAddMember.disabled, false);
});

test('page: duplicate and error replies are shown and the form is kept', async () => {
  const dup = await runAddMember({ status: 'ok', created: false, member_number: 1, message: 'Ann Archer is already a member (#1). No new record was created.' });
  assert.strictEqual(dup.els.addMemberResult.className, 'status pending');
  assert.match(dup.els.addMemberResult.innerHTML, /already a member/);
  assert.ok(!dup.els.addMemberForm.resetCalled);
  assert.strictEqual(dup.reloads, 0);

  const err = await runAddMember({ status: 'error', message: 'ClubMembers tab not found.' });
  assert.strictEqual(err.els.addMemberResult.className, 'status error');
  assert.match(err.els.addMemberResult.innerHTML, /ClubMembers tab not found/);

  const blank = await runAddMember({ status: 'ok' }, { name: '  ' });
  assert.strictEqual(blank.calls.length, 0, 'a blank name never reaches the server');
  assert.match(blank.els.addMemberResult.innerHTML, /name is required/);
});
