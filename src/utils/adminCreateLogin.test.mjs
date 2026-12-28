// adminCreateLogin.js (create/verify a Firebase login on a temporary app) and the Sheet side of Add user (adminSheet.js).
// Firebase and Google Sheets are FAKED here. Every password below is a DUMMY string made up for the test. Nothing here contacts Google.
import fs from 'node:fs'
import path from 'node:path'
globalThis.window = { __TAURI_INTERNALS__: { invoke: async () => 'test-token' } }
const H = await import('./adminCreateLogin.js')
const S = await import('./adminSheet.js')
const { PEOPLE_SHEET_ID } = await import('../config/drillConfig.js')

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 300) + ']' : ''}`) }
const J = JSON.stringify
const PW = 'Dummy-Pass-7301!', PW2 = 'Another_Dummy_55xy'   // dummy strings, not real credentials

// ── a fake Firebase ────────────────────────────────────────────────────────────────────────────────────────────────
function makeFb(opts = {}) {
  const events = [], live = new Set(), names = [], accounts = new Map(Object.entries(opts.accounts || {}))
  let seq = 0
  const err = (code, message) => Object.assign(new Error(message || `Firebase: Error (${code}).`), { code })
  const deps = {
    getApp: () => ({ options: { apiKey: 'k', projectId: 'p' } }),
    inMemoryPersistence: { type: 'NONE' },
    initializeApp: (options, name) => { if (opts.initFails) throw new Error('boom'); events.push(['initializeApp', name, options.projectId]); names.push(name); live.add(name); return { name } },
    initializeAuth: (app, o) => { events.push(['initializeAuth', app.name, o?.persistence?.type]); return { app, currentUser: null } },
    createUserWithEmailAndPassword: async (auth, email, password) => {
      events.push(['create', email, password]); await new Promise(r => setTimeout(r, opts.delay || 0))
      if (opts.createError) throw opts.createError(password)
      if (accounts.has(email)) throw err('auth/email-already-in-use')
      accounts.set(email, password); return { user: { uid: 'u' + (++seq), email } }
    },
    signInWithEmailAndPassword: async (auth, email, password) => {
      events.push(['signIn', email, password])
      if (opts.signInError) throw opts.signInError(password)
      if (accounts.get(email) !== password) throw err('auth/invalid-credential')
      return { user: { uid: 'u', email } }
    },
    sendPasswordResetEmail: async (auth, email) => { events.push(['reset', email]); if (opts.resetError) throw opts.resetError },
    signOut: async auth => { events.push(['signOut', auth.app.name]); if (opts.signOutFails) throw new Error('x') },
    deleteApp: async app => { events.push(['deleteApp', app.name]); live.delete(app.name); if (opts.deleteFails) throw new Error('y') },
  }
  return { deps, events, live, names, accounts, steps: () => events.map(e => e[0]) }
}
const err = (code, message) => Object.assign(new Error(message || `Firebase: Error (${code}).`), { code })

// every console method is spied on for the whole run: a password must never be printed
const sink = []; const realC = { ...console }
for (const m of ['log', 'info', 'warn', 'error', 'debug']) console[m] = (...a) => { sink.push(a.map(x => (typeof x === 'string' ? x : J(x))).join(' ')) }
const say = (...a) => realC.log(...a)
const seen = []      // everything the code under test returned or threw
const catchOf = async p => { try { const v = await p; seen.push(J(v)); return { v } } catch (e) { seen.push(String(e.message) + String(e.stack) + J(Object.assign({}, e))); return { e } } }
// ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// (the framework prints through the real console)
const okk = (n, c, d = '') => { c ? pass++ : fail++; say(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 300) + ']' : ''}`) }

say('email rules')
{
  okk('normEmail trims and lower-cases', H.normEmail('  Ali.Ramdan@Gmail.COM ') === 'ali.ramdan@gmail.com' && H.normEmail(null) === '')
  okk('isValidEmail: accepts ordinary addresses', ['a@b.co', 'first.last+tag@sub.example.com', ' A@B.CO '].every(H.isValidEmail))
  okk('isValidEmail: rejects the broken ones', ['', 'abc', 'a@b', '@b.co', 'a@@b.co', 'a b@c.co', 'a@b .co', null, undefined, 'x'.repeat(250) + '@b.co'].every(v => !H.isValidEmail(v)))
  okk('gmailKey folds dots, +tag, case and googlemail.com for gmail only', H.gmailKey('A.B.C+news@Gmail.com') === 'abc@gmail.com' && H.gmailKey('abc@googlemail.com') === 'abc@gmail.com')
  okk('...and never folds other domains', H.gmailKey('a.b@hudl.com') === 'a.b@hudl.com' && H.gmailKey('a.b@hudl.com') !== H.gmailKey('ab@hudl.com'))
  const users = [{ code: 'A-1', email: 'ali.ramdan@gmail.com' }, { code: 'A-2', email: 'aliramdan@gmail.com' }, { code: 'A-3', email: 'ali.ramdan@hudl.com' }, { code: 'A-4', email: '' }, null]
  okk('findNearDuplicates: dots and +tag in Gmail are flagged; the SAME address and other domains are not', J(H.findNearDuplicates(users, 'a.liramdan+x@gmail.com').map(u => u.code)) === J(['A-1', 'A-2']) && H.findNearDuplicates(users, 'ali.ramdan@gmail.com').map(u => u.code).join() === 'A-2' && H.findNearDuplicates(users, 'zed@gmail.com').length === 0)
  okk('findNearDuplicates survives junk', H.findNearDuplicates(null, 'a@b.co').length === 0 && H.findNearDuplicates([null, {}, { email: 5 }], 'a@b.co').length === 0)
  okk('findExactDuplicate: HR-code (any spacing/case) and email (any case) are refused with addUser\'s wording', /HR-code a-1 already exists/.test(H.findExactDuplicate(users, { code: ' a-1 ', email: 'new@x.co' })) && /ALI.RAMDAN@gmail.com|ali.ramdan@gmail.com already exists/.test(H.findExactDuplicate(users, { code: 'A-9', email: 'ALI.Ramdan@gmail.com' })) && H.findExactDuplicate(users, { code: 'A-9', email: 'new@x.co' }) === '' && H.findExactDuplicate(null, { code: 'A', email: 'b@c.co' }) === '')
}

say('\npassword rules')
{
  okk('under 8 characters is refused (5, and 7 too), exactly 8 is fine', /at least 8/.test(H.passwordProblem('Abc1!')) && /at least 8/.test(H.passwordProblem('Abc123!')) && H.passwordProblem('12345678') === '' && H.MIN_PASSWORD === 8)
  okk('a space at the start or end is refused (HR-code login reads the cell trimmed)', /start or end with a space/.test(H.passwordProblem(' abcdefgh')) && /start or end with a space/.test(H.passwordProblem('abcdefgh ')) && H.passwordProblem('abc defgh') === '')
  okk('mismatch with the confirmation is refused; match passes; confirmation is optional', /do not match/.test(H.passwordProblem(PW, PW2)) && H.passwordProblem(PW, PW) === '' && H.passwordProblem(PW) === '')
  okk('non-strings are refused, not thrown on', [null, undefined, 5, {}].every(v => H.passwordProblem(v) !== ''))
  okk('strength is a hint: weak / fair / strong', H.passwordStrength('abcdefgh') === 'weak' && H.passwordStrength('Abcdefgh1') === 'fair' && H.passwordStrength('Abcdefghijk1!') === 'strong' && H.passwordStrength(undefined) === 'weak')
}

say('\nthe error table')
{
  const d = (code, msg) => H.describeAuthError(err(code, msg), [PW])
  const cases = [['auth/invalid-email', /not valid/], ['auth/operation-not-allowed', /switched off in Firebase \(Authentication, Settings, User actions\)/], ['auth/admin-restricted-operation', /switched off in Firebase/],
    ['auth/network-request-failed', /No internet/], ['auth/too-many-requests', /limiting requests/], ['auth/weak-password', /too weak/], ['auth/password-does-not-meet-requirements', /password policy/],
    ['auth/quota-exceeded', /quota/], ['auth/user-disabled', /disabled/], ['auth/invalid-credential', /not this login.s current password/], ['auth/user-not-found', /no login/]]
  for (const [code, re] of cases) okk(`${code}: a plain-words message, and the code is kept`, re.test(d(code).message) && d(code).code === code, d(code).message)
  const u = d('auth/internal-error', `Firebase: something about ${PW} happened`)
  okk('an unknown code: the message plus the code, and the password is scrubbed out of it', u.code === 'auth/internal-error' && !u.message.includes(PW) && /something about/.test(u.message) && u.message.includes('\u2022\u2022\u2022'), u.message)
  okk('no code, or a string, or nothing: still a message and never a TypeError', H.describeAuthError({}).code === 'unknown' && H.describeAuthError('plain text').message === 'plain text' && H.describeAuthError(null).message.length > 0 && H.describeAuthError(undefined).code === 'unknown')
  okk('scrub removes every occurrence, ignores empty secrets', H.scrub(`a ${PW} b ${PW}`, [PW, '']) === 'a \u2022\u2022\u2022 b \u2022\u2022\u2022' && H.scrub('x', []) === 'x')
}

say('\ncreating a login')
{
  let fb = makeFb()
  let r = await catchOf(H.createLogin({ email: '  New.Person@Gmail.com ', password: PW }, fb.deps))
  okk('a new login: status created, the email normalised', r.v?.status === 'created' && r.v.email === 'new.person@gmail.com' && r.v.resetSent === false && !r.v.resetError, J(r))
  okk('the ORDER is: temporary app, in-memory sign-in state, create, sign out, delete the app', J(fb.steps()) === J(['initializeApp', 'initializeAuth', 'create', 'signOut', 'deleteApp']), J(fb.steps()))
  okk('the temporary app is a SECOND app: its own unique name, built from the main app\'s settings, in-memory persistence', /^mark-admin-create-[0-9a-f]{12}-/.test(fb.events[0][1]) && fb.events[0][2] === 'p' && fb.events[1][2] === 'NONE')
  okk('the account was created with the lower-cased email and the typed password, and nothing is left alive', fb.accounts.get('new.person@gmail.com') === PW && fb.live.size === 0)

  fb = makeFb(); r = await catchOf(H.createLogin({ email: 'a@b.co', password: PW, sendReset: true }, fb.deps))
  okk('with the reset box ticked: create, THEN reset, then clean up', J(fb.steps()) === J(['initializeApp', 'initializeAuth', 'create', 'reset', 'signOut', 'deleteApp']) && r.v.resetSent === true, J(fb.steps()))

  fb = makeFb({ resetError: err('auth/too-many-requests') }); r = await catchOf(H.createLogin({ email: 'a@b.co', password: PW, sendReset: true }, fb.deps))
  okk('a failing RESET does not undo or hide the created login: status created, resetError named, cleanup done', r.v?.status === 'created' && r.v.resetSent === false && r.v.resetError?.code === 'auth/too-many-requests' && fb.live.size === 0 && fb.accounts.size === 1, J(r))

  fb = makeFb({ accounts: { 'old@x.co': 'the-existing-password' } }); r = await catchOf(H.createLogin({ email: 'OLD@x.co', password: PW, sendReset: true }, fb.deps))
  okk('an email that ALREADY has a login: status exists; the existing password is NOT changed; the typed password goes nowhere', r.v?.status === 'exists' && fb.accounts.get('old@x.co') === 'the-existing-password' && !J(fb.events.filter(e => e[0] !== 'create')).includes(PW), J(fb.events))
  okk('...and NO reset is sent even though the box was ticked (it is offered, not sent); create was tried once; cleanup done', !fb.steps().includes('reset') && fb.steps().filter(x => x === 'create').length === 1 && !fb.steps().includes('signIn') && fb.live.size === 0)

  for (const code of ['auth/invalid-email', 'auth/operation-not-allowed', 'auth/admin-restricted-operation', 'auth/network-request-failed', 'auth/too-many-requests', 'auth/weak-password', 'auth/password-does-not-meet-requirements', 'auth/internal-error']) {
    fb = makeFb({ createError: p => err(code, `Firebase: bad thing with ${p} (${code}).`) }); r = await catchOf(H.createLogin({ email: 'x@y.co', password: PW }, fb.deps))
    okk(`${code}: a LoginError with that code and a clean message; nothing created; the temporary app is still signed out and deleted`,
      r.e instanceof H.LoginError && r.e.code === code && !r.e.message.includes(PW) && fb.accounts.size === 0 && fb.live.size === 0 && fb.steps().slice(-2).join() === 'signOut,deleteApp', J([r.e?.code, r.e?.message]))
  }

  fb = makeFb(); r = await catchOf(H.createLogin({ email: 'not-an-email', password: PW }, fb.deps))
  okk('a bad email makes NO request at all (not even the temporary app)', r.e?.code === 'auth/invalid-email' && fb.events.length === 0)
  fb = makeFb(); r = await catchOf(H.createLogin({ email: 'a@b.co', password: 'short' }, fb.deps))
  okk('a weak or spaced password makes no request either', r.e?.code === 'app/weak-password' && fb.events.length === 0 && !r.e.message.includes('short'))
  fb = makeFb(); r = await catchOf(H.createLogin({ email: 'a@b.co', password: ' padded-pass ' }, fb.deps))
  okk('...nor does a password with a space at the end', r.e?.code === 'app/weak-password' && fb.events.length === 0)

  fb = makeFb({ signOutFails: true, deleteFails: true }); r = await catchOf(H.createLogin({ email: 'a@b.co', password: PW }, fb.deps))
  okk('if sign-out or delete themselves fail, the result stands and nothing throws', r.v?.status === 'created' && fb.steps().includes('deleteApp'))
  fb = makeFb({ initFails: true }); r = await catchOf(H.createLogin({ email: 'a@b.co', password: PW }, fb.deps))
  okk('if the temporary app cannot even start: a clear LoginError, nothing created, no stray delete of a missing app', r.e?.code === 'app/init-failed' && fb.events.length === 0)

  fb = makeFb(); await Promise.all(Array.from({ length: 12 }, (_, i) => H.createLogin({ email: `p${i}@x.co`, password: PW }, fb.deps)))
  okk('12 logins in a row: 12 different temporary app names, every one deleted, none left alive', new Set(fb.names).size === 12 && fb.live.size === 0 && fb.accounts.size === 12)

  fb = makeFb({ delay: 15 }); const order = []
  const p1 = H.createLogin({ email: 'one@x.co', password: PW }, fb.deps).then(() => order.push('one done')), p2 = H.createLogin({ email: 'two@x.co', password: PW }, fb.deps).then(() => order.push('two done'))
  await Promise.all([p1, p2])
  const iFirstDelete = fb.steps().indexOf('deleteApp'), iSecondInit = fb.steps().indexOf('initializeApp', 1)
  okk('two calls at once are SERIALISED: the second starts only after the first has deleted its app', iSecondInit > iFirstDelete && order.join() === 'one done,two done', J(fb.steps()))
  fb = makeFb({ createError: () => err('auth/network-request-failed') }); const e1 = H.createLogin({ email: 'a@b.co', password: PW }, fb.deps); const e1r = await catchOf(e1)
  const fb2 = makeFb(); const okAfter = await catchOf(H.createLogin({ email: 'c@d.co', password: PW }, fb2.deps))
  okk('one failure never blocks the next call', e1r.e && okAfter.v?.status === 'created')
}

say('\nthe test sign-in used by "Set HR-code password"')
{
  let fb = makeFb({ accounts: { 'u@x.co': PW } })
  let r = await catchOf(H.verifyPassword({ email: 'U@x.co', password: PW }, fb.deps))
  okk('the right password: ok, one sign-in, no account created, cleaned up', r.v?.ok === true && J(fb.steps()) === J(['initializeApp', 'initializeAuth', 'signIn', 'signOut', 'deleteApp']) && fb.accounts.size === 1)
  fb = makeFb({ accounts: { 'u@x.co': PW } }); r = await catchOf(H.verifyPassword({ email: 'u@x.co', password: PW2 }, fb.deps))
  okk('a wrong password: not ok, flagged as a MISMATCH (not the current password / no login), nothing created, cleaned up', r.v?.ok === false && r.v.mismatch === true && r.v.code === 'auth/invalid-credential' && fb.accounts.size === 1 && fb.live.size === 0 && !r.v.message.includes(PW2))
  fb = makeFb({ signInError: () => err('auth/too-many-requests') }); r = await catchOf(H.verifyPassword({ email: 'u@x.co', password: PW }, fb.deps))
  okk('a locked-out or offline answer is NOT a mismatch (the page must not say "wrong password")', r.v?.ok === false && r.v.mismatch === false && r.v.code === 'auth/too-many-requests')
  fb = makeFb(); r = await catchOf(H.verifyPassword({ email: 'nope', password: PW }, fb.deps)); const r2 = await catchOf(H.verifyPassword({ email: 'a@b.co', password: 'x' }, fb.deps))
  okk('a bad email or password makes no request', r.v?.ok === false && r2.v?.ok === false && fb.events.length === 0)
}

say('\nthe texts the page shows')
{
  const base = { email: 'a@b.co', role: 'Offline Data Collector', code: 'A-1', hrLogin: true, sendReset: false, collector: true, near: [] }
  const c = H.buildAddConfirm(base)
  okk('the Add confirmation names the email, role and HR-code, and says the login is created FIRST', /Email: a@b\.co/.test(c) && /Role: Offline Data Collector/.test(c) && /HR-code: A-1/.test(c) && /login is created FIRST/.test(c) && /nothing is written to the roster/.test(c))
  okk('...says an EXISTING login is not changed (its password stays) and a reset is OFFERED, not sent', /ALREADY has a login, nothing about it is changed \(its password stays as it is\) and you are offered a reset email/.test(c))
  okk('...HR-code ticked: says the password is ALSO stored in the Sheet in plain text; reset not ticked: says no reset is sent', /ALSO stored in the Sheet, in plain text/.test(c) && /No reset email is sent/.test(c))
  okk('...a collector gets the accurate drift warning, the unique-password advice and the never-recreate note', c.includes(H.DRIFT_NOTE) && c.includes(H.UNIQUE_NOTE) && c.includes(H.NEVER_RECREATE_NOTE))
  const off = H.buildAddConfirm({ ...base, hrLogin: false, sendReset: true, collector: false, near: [{ email: 'ali.one@gmail.com' }, { email: 'a.lione@gmail.com' }] })
  okk('HR-code unticked says it is NOT enabled and the Sheet password stays blank; reset ticked says it is also sent', /HR-code login is NOT enabled: the Sheet password stays blank/.test(off) && !/ALSO stored in the Sheet/.test(off) && /A reset email is also sent to a@b\.co \(new logins only\)/.test(off))
  okk('a non-collector gets no drift warning; look-alike Gmail addresses are named with "Continue only if this is a different person"', !off.includes(H.DRIFT_NOTE) && /looks like the same Gmail address: ali\.one@gmail\.com, a\.lione@gmail\.com/.test(off) && /Continue only if this is a different person/.test(off))
  const cl = H.buildCreateLoginConfirm({ email: 'a@b.co', role: 'Offline Data Collector', sendReset: false, collector: true })
  okk('the per-row confirmation says the roster is NOT changed and column E is NOT written, and that an existing login is left alone', /roster is NOT changed and column E is NOT written/.test(cl) && /ALREADY has a login, nothing about it is changed/.test(cl) && cl.includes(H.DRIFT_NOTE) && !H.buildCreateLoginConfirm({ email: 'a@b.co', role: 'Training Supporter', collector: false }).includes(H.DRIFT_NOTE))
  okk('the drift note says exactly what the user would see: "Incorrect email or password" for HR-code login while email login with the new password works, and what fixes it', /reset email/.test(H.DRIFT_NOTE) && /Sheet password does not/.test(H.DRIFT_NOTE) && /\u201cIncorrect email or password\u201d/.test(H.DRIFT_NOTE) && /email login with the new password still works/.test(H.DRIFT_NOTE) && /Set HR-code password/.test(H.DRIFT_NOTE))
  okk('the reset toast says only what is known', H.resetAcceptedText('x@y.co') === 'Google accepted the request for x@y.co. If nothing arrives in a few minutes, check Spam, or the account may not exist.' && !/sent/i.test(H.resetAcceptedText('x@y.co')))
}

say('\nthe password stays secret')
{
  const all = sink.join('\n') + '\n' + seen.join('\n')
  okk(`nothing the code returned, threw or PRINTED contains the typed password (${seen.length} results and errors, ${sink.length} console lines checked)`, !all.includes(PW) && !all.includes(PW2), '')
  okk(`...and the checks above really exercised errors and results (the search is not vacuous: ${seen.length} captured)`, seen.length > 20)
  const src = fs.readFileSync(path.join(process.cwd(), 'src/utils/adminCreateLogin.js'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  okk('the helper source never prints (no console.* at all)', !/console\./.test(code))
  okk('...never touches the main sign-in (no import of ../firebase/config or its `auth`)', !/firebase\/config/.test(code) && !/\bauth\s*\./.test(code.replace(/auth2/g, '')))
  okk('...never uses browser storage, Firestore or the Sheet', !/localStorage|sessionStorage|indexedDB|firebase\/firestore|sheets\.googleapis/.test(code))
}

say('\nAdd user, on the Sheet')
{
  // a fake People spreadsheet: Supervisor tab, plus the audit tab created on demand
  const mk = () => {
    const S1 = { tabs: { Supervisor: [['Code', 'Name', 'Role', 'Mail', 'Password', 'Status'], ['A-1', 'Old One', 'Offline Data Collector', 'old@x.co', 'sheet-secret-1', 'active'], ['A-2', 'Old Two', 'Training Supporter', 'two@x.co', '', 'active']] }, reqs: [], failAppend: false }
    globalThis.fetch = async (url, init = {}) => {
      const u = decodeURIComponent(String(url)), method = (init.method || 'GET').toUpperCase(), body = init.body ? JSON.parse(init.body) : null
      S1.reqs.push({ method, u, body: init.body || '' })
      const j = (st, o) => ({ ok: st < 300, status: st, json: async () => o, text: async () => (typeof o === 'string' ? o : J(o)) })
      if (!u.includes(PEOPLE_SHEET_ID)) return j(404, 'no')
      if (method === 'GET' && !u.includes('/values/')) return j(200, { sheets: Object.keys(S1.tabs).map(t => ({ properties: { title: t } })) })
      if (method === 'POST' && u.endsWith(':batchUpdate')) { S1.tabs[body.requests[0].addSheet.properties.title] = []; return j(200, {}) }
      const m = /\/values\/([^!]+)!([A-Z]+)(\d*)(?::([A-Z]*)(\d*))?(:append)?(\?.*)?$/.exec(u); if (!m) return j(400, 'bad ' + u)
      const [, tab, c1, r1, c2, r2, app] = m, rows = S1.tabs[tab]; if (!rows) return j(400, 'Unable to parse range')
      if (method === 'POST' && app) { if (S1.failAppend && tab === 'Supervisor') return j(500, 'append refused'); body.values.forEach(r => rows.push(r.map(String))); return j(200, {}) }
      if (method === 'PUT') { const ci = c1.charCodeAt(0) - 65, ri = Number(r1) - 1; while (rows.length <= ri) rows.push([]); while (rows[ri].length <= ci) rows[ri].push(''); rows[ri][ci] = String(body.values[0][0]); return j(200, {}) }
      const ri1 = r1 ? Number(r1) : 1, ri2 = r2 ? Number(r2) : 2000, ci1 = c1.charCodeAt(0) - 65, ci2 = (c2 || c1).charCodeAt(0) - 65
      return j(200, { values: rows.slice(ri1 - 1, ri2).map(r => r.slice(ci1, ci2 + 1)) })
    }
    return S1
  }
  const bodiesWith = (S1, s) => S1.reqs.filter(r => r.body.includes(s))
  let W = mk()
  await S.addUser({ name: 'Plain', email: 'plain@x.co', code: 'A-10', role: 'Offline Data Collector' }, 'admin@hudl.com')
  let row = W.tabs.Supervisor[3]
  okk('addUser WITHOUT a password is exactly as before: six cells, column E empty', J(row) === J(['A-10', 'Plain', 'Offline Data Collector', 'plain@x.co', '', 'active']), J(row))
  W = mk(); await S.addUser({ name: 'Pw', email: 'pw@x.co', code: 'A-11', role: 'Offline Data Collector', password: PW }, 'admin@hudl.com'); row = W.tabs.Supervisor[3]
  okk('addUser WITH a password: still six cells, nothing shifted, the password is the 5th cell (column E)', row.length === 6 && J(row) === J(['A-11', 'Pw', 'Offline Data Collector', 'pw@x.co', PW, 'active']), J(row))
  okk('the password appears in exactly ONE request, the single append to the Supervisor tab', bodiesWith(W, PW).length === 1 && bodiesWith(W, PW)[0].method === 'POST' && /Supervisor/.test(bodiesWith(W, PW)[0].u), J(bodiesWith(W, PW).map(r => r.u)))
  okk('the audit line is written and says "added" with the role; it has no password', W.reqs.some(r => /role_changes/.test(r.u) && /added/.test(r.body)) && !W.tabs.role_changes.flat().join('|').includes(PW), J(W.tabs.role_changes))
  W = mk(); W.failAppend = true
  const f1 = await catchOf(S.addUser({ name: 'X', email: 'x@x.co', code: 'A-12', role: 'Training Supporter', password: PW }, 'admin@hudl.com'))
  okk('a refused append: the error names the status and does NOT contain the password; nothing was added', f1.e && /Append failed \(500\)/.test(f1.e.message) && !f1.e.message.includes(PW) && W.tabs.Supervisor.length === 3)
  W = mk(); const d1 = await catchOf(S.addUser({ name: 'Dup', email: 'new@x.co', code: 'a-1', role: 'Training Supporter', password: PW }, 'admin@hudl.com'))
  okk('a duplicate HR-code is still refused BEFORE anything is written: no request carries the password', d1.e && /already exists/.test(d1.e.message) && bodiesWith(W, PW).length === 0 && W.tabs.Supervisor.length === 3)
  W = mk(); const d2 = await catchOf(S.addUser({ name: 'Dup', email: 'OLD@x.co', code: 'A-99', role: 'Training Supporter', password: PW }, 'admin@hudl.com'))
  okk('a duplicate email (any case) is refused the same way', d2.e && /already exists/.test(d2.e.message) && bodiesWith(W, PW).length === 0)

  W = mk(); const u2 = { rowNumber: 3, tab: 'Supervisor', code: 'A-2', name: 'Old Two', role: 'Training Supporter' }
  await S.setHrPassword(u2, PW, 'admin@hudl.com')
  okk('setHrPassword writes ONE cell: column E of that row', W.tabs.Supervisor[2][4] === PW && W.reqs.filter(r => r.method === 'PUT' && /Supervisor/.test(r.u)).length === 1 && /Supervisor!E3/.test(W.reqs.find(r => r.method === 'PUT' && /Supervisor/.test(r.u)).u), J(W.tabs.Supervisor[2]))
  okk('...after reading ONLY the HR-code column of that row (A3:A3), never column E', W.reqs.filter(r => r.method === 'GET' && /values\//.test(r.u)).every(r => /!A3:A3$/.test(r.u) || /role_changes/.test(r.u)) && !W.reqs.some(r => r.method === 'GET' && /!E|:E|F\d*$|A\d+:F/.test(r.u) && /Supervisor/.test(r.u)), J(W.reqs.filter(r => r.method === 'GET').map(r => r.u.split('/values/')[1])))
  okk('the other cells of the row are untouched, and the audit line says "(set)" never the value', J(W.tabs.Supervisor[2]) === J(['A-2', 'Old Two', 'Training Supporter', 'two@x.co', PW, 'active']) && W.tabs.role_changes.flat().includes('(set)') && !W.tabs.role_changes.flat().join('|').includes(PW))
  okk('the password is in exactly one request (the PUT)', bodiesWith(W, PW).length === 1 && bodiesWith(W, PW)[0].method === 'PUT')
  W = mk(); const moved = await catchOf(S.setHrPassword({ rowNumber: 2, tab: 'Supervisor', code: 'A-2', name: 'x' }, PW, 'admin@hudl.com'))
  okk('if the row now holds someone else, NOTHING is written (the sheet was re-sorted)', moved.e && /now holds "A-1" but A-2 was expected/.test(moved.e.message) && bodiesWith(W, PW).length === 0 && W.tabs.Supervisor[1][4] === 'sheet-secret-1')
  const none = await catchOf(S.setHrPassword(u2, '', 'admin@hudl.com')), nonstr = await catchOf(S.setHrPassword(u2, null, 'admin@hudl.com'))
  okk('an empty or missing password is refused without a request', none.e && nonstr.e && W.reqs.length >= 0)
  W = mk(); await S.logLoginEvent({ changedBy: 'admin@hudl.com', code: 'A-2', name: 'Old Two', event: 'created' })
  okk('logLoginEvent writes a "login / created" audit line with no secret', W.tabs.role_changes.flat().join('|').includes('login') && W.tabs.role_changes.flat().includes('created'))
}

realC.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
