// insightsCollectors.js: who made a mistake, for the Common Mistakes panel. SYNTHETIC data; the four malformed codes are the real strings
// found in the scores export (2229, a-1275, a-1655, A2470).
import { collectorEntries, buildRosterIndex, loadCollectorDirectory, directoryNote } from './insightsCollectors.js'

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 300) + ']' : ''}`) }
const J = JSON.stringify
const P = (code, name, email, role = 'Offline Data Collector') => ({ code, name, role, email })
// a pattern group as viewRows() returns it: the runs, and the rows of those runs (one is enough per run)
const run = (id, code, session) => ({ run_id: id, collector_hr_code: code, collector_session_id: session })
const grp = (rows, runs) => ({ contributingRuns: runs || [...new Set(rows.map(r => r.run_id))], rows })
const dirOf = (people, emailBySession, o = {}) => ({ roster: o.rosterFail ? { ok: false, error: 'HTTP 403' } : { ok: true, list: people }, sessions: o.sessionsFail ? { ok: false, error: 'x' } : { ok: true, byId: new Map(Object.entries(emailBySession)), codeById: new Map(Object.entries(o.codes || {})) } })
const labels = es => es.map(e => e.label)
const bad = es => es.some(e => /undefined|null|NaN|\[object/.test(e.label + e.title))

const ROSTER = [P('A-100', 'Amira Hassan', 'amira@hudl.com'), P('A-200', 'Omar Khaled', 'omar@gmail.com'), P('A-2229', 'Nour Salem', 'nour@gmail.com'), P('A-1275', 'Hala Youssef', 'hala@gmail.com'),
  P('A-1655', 'Karim Adel', 'karim@gmail.com'), P('A-2470', 'Dina Samir', 'dina@gmail.com'), P('A-10', 'Ten Person', 'ten@hudl.com'), P('A-2', 'Two Person', 'two@hudl.com')]

console.log('the plain case: one entry per collector, "HR-code · Name"')
{
  const g = grp([run('r1', 'A-100', 's1'), run('r2', 'A-200', 's2')]), d = dirOf(ROSTER, { s1: 'amira@hudl.com', s2: 'omar@gmail.com' })
  const es = collectorEntries(g, d)
  ok('each run becomes its collector: "A-100 · Amira Hassan", "A-200 · Omar Khaled"', J(labels(es)) === J(['A-100 · Amira Hassan', 'A-200 · Omar Khaled']), J(labels(es)))
  ok('no run id is shown as the label, but each is in the tooltip', es.every(e => !/run_|^r\d/.test(e.label)) && /Run: r1/.test(es[0].title) && /Run: r2/.test(es[1].title), es[0].title)
  ok('no warning marker, no "not found" line when the stored code is the roster\'s', es.every(e => !e.mismatch && !/Not found/.test(e.title)))
}

console.log('\nthe same collector in several runs: shown once, with a count; the frequency is run-based and unchanged')
{
  const rows = [run('r1', 'A-100', 's1'), run('r2', 'A-100', 's1b'), run('r3', 'A-200', 's2'), run('r4', 'A-100', 's1c')], g = grp(rows)
  const es = collectorEntries(g, dirOf(ROSTER, { s1: 'amira@hudl.com', s1b: 'AMIRA@hudl.com ', s1c: 'amira@hudl.com', s2: 'omar@gmail.com' }))
  ok('3 runs by one person (the email written in different cases and with a trailing space) are ONE entry with count 3; the other has 1', es.length === 2 && es[0].count === 3 && es[1].count === 1 && J(es[0].runIds) === J(['r1', 'r2', 'r4']), J(es.map(e => [e.label, e.count])))
  ok('the counts add up to the number of runs in the pattern (4): the "N / N runs" figure is not touched', es.reduce((n, e) => n + e.count, 0) === g.contributingRuns.length && g.contributingRuns.length === 4)
  ok('the entry with the most runs comes first', es[0].count >= es[1].count)
  ok('a collector with ONE run has count 1 (the page shows the badge only above 1)', es[1].count === 1)
}

console.log('\nan email that carries TWO codes')
{
  const g = grp([run('r1', 'A-100', 's1'), run('r2', 'A-200', 's2'), run('r3', 'A-200', 's3')]), es = collectorEntries(g, dirOf(ROSTER, { s1: 'amira@hudl.com', s2: 'amira@hudl.com', s3: 'amira@hudl.com' }))
  ok('one person, one entry (identity is the email, not the code), count 3', es.length === 1 && es[0].count === 3, J(labels(es)))
  ok('the code shown is the stored one written MOST often (A-200, twice), with the roster name', es[0].code === 'A-200' && es[0].label === 'A-200 · Amira Hassan', es[0].label)
  ok('a warning marker is raised because a stored code (A-200) differs from the roster\'s (A-100)', es[0].mismatch === true)
  ok('the tooltip says what the sessions stored AND what the roster has, and lists the runs', /Stored in the sessions: A-100, A-200/.test(es[0].title) || /Stored in the sessions: A-200, A-100/.test(es[0].title), es[0].title)
  ok('...', /Roster has: A-100 · Amira Hassan/.test(es[0].title) && /Runs: r1, r2, r3/.test(es[0].title))
}

console.log('\nthe four malformed codes found in the real scores (2229, a-1275, a-1655, A2470)')
{
  const rows = [run('r1', '2229', 'sa'), run('r2', 'a-1275', 'sb'), run('r3', 'a-1655', 'sc'), run('r4', 'A2470', 'sd')], g = grp(rows)
  const withEmail = collectorEntries(g, dirOf(ROSTER, { sa: 'nour@gmail.com', sb: 'hala@gmail.com', sc: 'karim@gmail.com', sd: 'dina@gmail.com' })), by = c => withEmail.find(e => e.code === c)
  ok('through the EMAIL all four people are found, and each code is shown exactly as stored', by('2229')?.name === 'Nour Salem' && by('a-1275')?.name === 'Hala Youssef' && by('a-1655')?.name === 'Karim Adel' && by('A2470')?.name === 'Dina Samir', J(labels(withEmail)))
  ok('2229 and A2470 get the warning (the roster has A-2229 and A-2470); a-1275 and a-1655 do NOT (the same code in another case)', by('2229').mismatch && by('A2470').mismatch && !by('a-1275').mismatch && !by('a-1655').mismatch, J(withEmail.map(e => [e.code, e.mismatch])))
  ok('...and the tooltip for 2229 shows both', /Stored in the session: 2229/.test(by('2229').title) && /Roster has: A-2229 · Nour Salem/.test(by('2229').title), by('2229').title)
  const noMail = collectorEntries(g, dirOf(ROSTER, {})), nb = c => noMail.find(e => e.code === c)
  ok('with NO session email, the tolerant code match finds a-1275 and a-1655 (case) and names them', nb('a-1275')?.name === 'Hala Youssef' && nb('a-1655')?.name === 'Karim Adel')
  ok('...but 2229 and A2470 cannot be matched by the code alone: the stored code is shown with no name, never a guess', nb('2229')?.label === '2229' && nb('A2470')?.label === 'A2470' && nb('2229').name === '', J(noMail.map(e => e.label)))
  const twice = collectorEntries(grp([run('r1', 'a-1275', 'x'), run('r2', 'A-1275', 'y')]), dirOf(ROSTER, {}))
  ok('the same code in two spellings, with no email to separate them, is one collector (tolerant key), count 2', twice.length === 1 && twice[0].count === 2, J(labels(twice)))
}

console.log('\nthe warning rule: a different code or a different FORMAT warns; letter case alone does not')
{
  const one = (stored, rosterCode) => collectorEntries(grp([run('r1', stored, 's1')]), dirOf([P(rosterCode, 'Pat Person', 'pat@x.com')], { s1: 'pat@x.com' }))[0]
  const rule = [['A-1275', 'A-1275', false, 'identical'], ['a-1275', 'A-1275', false, 'letter case only'], ['a-1655', 'A-1655', false, 'letter case only'], ['  A-1275 ', 'A-1275', false, 'surrounding spaces are trimmed'],
    ['2229', 'A-2229', true, 'digits only'], ['A2470', 'A-2470', true, 'missing dash'], ['A 1275', 'A-1275', true, 'a space instead of the dash'], ['A\u20131275', 'A-1275', true, 'an en-dash instead of the hyphen'],
    ['A-300', 'A-301', true, 'a different code'], ['A-1275', 'A-1276', true, 'a different person\'s code']]
  rule.forEach(([stored, roster, warn, why]) => ok(`stored ${J(stored)} against roster ${roster}: ${warn ? '⚠ warns' : 'no warning'} (${why}); and the person is still found by the email`, one(stored, roster).mismatch === warn && one(stored, roster).name === 'Pat Person', J([stored, one(stored, roster).mismatch])))
  ok('a warning never changes the displayed code: it is the stored one, as typed', one('2229', 'A-2229').code === '2229' && one('A2470', 'A-2470').label === 'A2470 · Pat Person')
  ok('found by CODE (no email), a case difference still does not warn, and nobody is matched across a format difference', (() => { const d = dirOf([P('A-1275', 'Hala', 'h@x.com')], {}); const a = collectorEntries(grp([run('r1', 'a-1275', 's9')]), d)[0], b = collectorEntries(grp([run('r2', '1275', 's9')]), d)[0]; return a.name === 'Hala' && a.mismatch === false && b.name === '' && b.mismatch === false })())
}

console.log('\nthe run\'s OWN code is blank: the code on the session record is used (then the run id, only if both are blank)')
{
  const one = (ownCode, sessCode, email = 'amira@hudl.com', roster = ROSTER) => collectorEntries(grp([run('run_77_x', ownCode, 's1')]), dirOf(roster, email ? { s1: email } : {}, { codes: sessCode ? { s1: sessCode } : {} }))[0]
  const a = one('', 'A-100')
  ok('blank run code, session code A-100 (= the roster\'s): shown as "A-100 · Amira Hassan", NOT as the run id, and NO warning', a.label === 'A-100 · Amira Hassan' && a.code === 'A-100' && !a.mismatch && !/^run_/.test(a.label), a.label)
  ok('the tooltip says the code came from the session record, and still lists the run', /HR-code taken from the session record \(the run's own code is blank\)/.test(a.title) && /Run: run_77_x/.test(a.title) && !/No HR-code stored/.test(a.title), a.title)
  const b = one('', 'A-999')
  ok('blank run code, session code A-999 (a DIFFERENT code from the roster\'s A-100): shown as stored, with the warning, and the tooltip gives both', b.label === 'A-999 · Amira Hassan' && b.mismatch && /Stored in the session: A-999/.test(b.title) && /Roster has: A-100 · Amira Hassan/.test(b.title) && /session record/.test(b.title), b.title)
  const c = one('', '2229', 'nour@gmail.com')
  ok('blank run code, session code 2229 (digits only) for a roster person A-2229: warns, as for any stored code', c.label === '2229 · Nour Salem' && c.mismatch, c.label)
  const d = one('', '')
  ok('BOTH blank, the person known by email: the run id plus the name (and "No HR-code stored")', d.label === 'run_77_x · Amira Hassan' && /No HR-code stored/.test(d.title) && !/session record/.test(d.title), d.label)
  const e = one('', '', '')
  ok('BOTH blank and nobody known: the run id alone', e.label === 'run_77_x' && !e.mismatch)
  const f = one('A-100', 'A-200')
  ok('the run\'s OWN code wins over the session\'s: A-100, and no "session record" line', f.code === 'A-100' && !/session record/.test(f.title) && !f.mismatch, f.title)
  const g = collectorEntries(grp([run('r1', 'A-100', 's1'), run('r2', '', 's1b')]), dirOf(ROSTER, { s1: 'amira@hudl.com', s1b: 'amira@hudl.com' }, { codes: { s1b: 'A-100' } }))
  ok('one person, one run with its own code and one blank (session code A-100): ONE entry x2, code A-100, and the tooltip says it applies to 1 of 2 runs', g.length === 1 && g[0].count === 2 && g[0].code === 'A-100' && /in 1 of 2 runs/.test(g[0].title), g[0]?.title)
  const h = collectorEntries(grp([run('r1', '', 's9')]), dirOf(ROSTER, {}, { codes: { s9: 'a-1275' } }))
  ok('blank run code, the session has a-1275 but NO email: the name is found by that code (tolerant), shown as stored, no warning', h[0].label === 'a-1275 · Hala Youssef' && !h[0].mismatch, h[0].label)
  const i = collectorEntries(grp([run('r1', '', 'unknown_session')]), dirOf(ROSTER, { s1: 'amira@hudl.com' }, { codes: { s1: 'A-100' } }))
  ok('a session id the sheet does not have: the run id (nothing to fall back to)', i[0].label === 'r1', i[0].label)
  const j = collectorEntries(grp([run('r1', '', 's1')]), { roster: { ok: true, list: ROSTER }, sessions: { ok: true, byId: new Map([['s1', 'amira@hudl.com']]) } })
  ok('a directory built without session codes (older shape, or the column is missing): no exception, the run id plus the name', j[0].label === 'r1 · Amira Hassan', j[0].label)
  const k = collectorEntries(grp([run('r1', '', 's1')]), dirOf(ROSTER, { s1: 'amira@hudl.com' }, { codes: { s1: 'A-100' }, sessionsFail: true }))
  ok('the sessions could not be read at all: the run id (the session code is unreachable too)', k[0].label === 'r1')
}

console.log('\nthe email is not in the roster: the code is tried next')
{
  const g = grp([run('r1', 'A-100', 's1')]), es = collectorEntries(g, dirOf(ROSTER, { s1: 'new.address@hudl.com' }))
  ok('the name is found by the HR-code, and the tooltip says so (it did not come from the email)', es[0].name === 'Amira Hassan' && /Name matched by HR-code: the session's email is not in the roster/.test(es[0].title), es[0].title)
  const es2 = collectorEntries(grp([run('r1', 'A-999', 's1')]), dirOf(ROSTER, { s1: 'stranger@x.com' }))
  ok('neither the email nor the code is in the roster: the stored code alone, and "Not found in the roster."', es2[0].label === 'A-999' && /Not found in the roster/.test(es2[0].title))
}

console.log('\na missing name, a missing code')
{
  const noName = [P('A-300', '', 'blank@hudl.com')], es = collectorEntries(grp([run('r1', 'A-300', 's1')]), dirOf(noName, { s1: 'blank@hudl.com' }))
  ok('a person in the roster with NO name: the code alone, no dangling separator', es[0].label === 'A-300' && !/·/.test(es[0].label), es[0].label)
  const nc = collectorEntries(grp([run('run_1795004376809_p8wt', '', 's9')]), dirOf(ROSTER, {}))
  ok('no stored code and nobody known: the RUN ID is the label (never blank, never undefined)', nc.length === 1 && nc[0].label === 'run_1795004376809_p8wt' && /No HR-code stored/.test(nc[0].title), J(labels(nc)))
  const ncn = collectorEntries(grp([run('run_1', '', 's9')]), dirOf(ROSTER, { s9: 'amira@hudl.com' }))
  ok('no stored code but the email identifies a person: the run id plus the name', ncn[0].label === 'run_1 · Amira Hassan', ncn[0].label)
  const two = collectorEntries(grp([run('run_a', '', 'sa'), run('run_b', '', 'sb')]), dirOf(ROSTER, {}))
  ok('two runs with no code and no email are TWO entries (nothing is merged on a guess)', two.length === 2)
}

console.log('\nordering')
{
  const g = grp([run('r1', 'A-10', 's1'), run('r2', 'A-2', 's2'), run('r3', 'A-100', 's3'), run('r4', 'A-100', 's3b')])
  const es = collectorEntries(g, dirOf(ROSTER, { s1: 'ten@hudl.com', s2: 'two@hudl.com', s3: 'amira@hudl.com', s3b: 'amira@hudl.com' }))
  ok('most runs first, then HR-code in natural order (A-2 before A-10)', J(es.map(e => e.code)) === J(['A-100', 'A-2', 'A-10']), J(es.map(e => e.code)))
}

console.log('\nthe roster itself repeats a person')
{
  const dup = [P('A-1', 'First Holder', 'one@x.com'), P('A-1', 'Second Holder', 'two@x.com')], idx = buildRosterIndex(dup)
  ok('a code held by two roster rows: the FIRST wins, deterministically', idx.byCode.get('A-1').name === 'First Holder' && idx.byEmail.get('two@x.com').name === 'Second Holder')
}

console.log('\nnothing throws, nothing prints "undefined"')
{
  const weird = [null, undefined, {}, { contributingRuns: null }, { contributingRuns: ['r1'] }, { contributingRuns: ['r1'], rows: null }, { contributingRuns: ['r1'], rows: [null, {}, { run_id: null }] }, { contributingRuns: [null, undefined, '', 'r1'], rows: [{ run_id: 'r1' }] }]
  const dirs = [null, undefined, {}, { roster: null, sessions: null }, { roster: { ok: true, list: null }, sessions: { ok: true, byId: null } }, { roster: { ok: true, list: [null, {}, 7] }, sessions: { ok: true, byId: new Map([[undefined, undefined]]) } }, dirOf(ROSTER, {}, { rosterFail: true, sessionsFail: true })]
  let threw = null, all = []
  for (const g of weird) for (const d of dirs) { try { all.push(...collectorEntries(g, d)) } catch (e) { threw = threw || e.message } }
  ok('8 odd groups x 7 odd directories (56 combinations): no exception', threw === null, threw)
  ok('...and no label or tooltip contains "undefined", "null", "NaN" or "[object"', all.length > 0 && !bad(all), J(all.filter(e => /undefined|null|NaN|\[object/.test(e.label + e.title)).slice(0, 1)))
  ok('a group with no runs gives no entries', collectorEntries({ contributingRuns: [], rows: [] }, null).length === 0)
  ok('a run with no row of its own still appears (as its run id)', collectorEntries({ contributingRuns: ['r7'], rows: [] }, dirOf(ROSTER, {}))[0].label === 'r7')
  ok('the roster is down: codes stay, names go, and the tooltip says why', (() => { const e = collectorEntries(grp([run('r1', 'A-100', 's1')]), dirOf(ROSTER, {}, { rosterFail: true }))[0]; return e.label === 'A-100' && /Names could not be loaded/.test(e.title) })())
}

console.log('\nthe two reads')
{
  const calls = []
  const sheetRows = { roster: [['Code', 'Name', 'Role', 'Mail'], ['A-100', 'Amira Hassan', 'Offline Data Collector', 'amira@hudl.com'], ['A-200', 'Omar Khaled', 'Offline Data Collector', 'omar@gmail.com']] }
  const fieldRows = [['x', 'collector_email', 'y', 'session_id', 'collector_hr_code'], ['_', 'AMIRA@hudl.com', '_', 's1', 'A-100'], ['_', '', '_', 's2', 'A-200'], ['_', 'omar@gmail.com', '_', 's3', 'A-200']]   // SHUFFLED columns
  const getJson = async url => { calls.push(decodeURIComponent(url)); if (/Supervisor!A1:D2000/.test(decodeURIComponent(url))) return { values: sheetRows.roster }; if (/field_sessions/.test(url)) return { values: fieldRows }; throw new Error('Read failed (404)') }
  const d = await loadCollectorDirectory({ getJson })
  ok('the roster is requested as A1:D2000 ONLY (the password column, E, is never asked for)', calls.some(c => /Supervisor!A1:D2000$/.test(c)) && !calls.some(c => /:E|:F|:Z|A:ZZ.*Supervisor|Supervisor!A:/.test(c) && /Supervisor/.test(c)), calls.join(' | '))
  ok('the sessions tab is read by HEADER NAME: shuffled columns still give session -> lowercase email (blank emails left out)', d.sessions.ok && d.sessions.byId.get('s1') === 'amira@hudl.com' && d.sessions.byId.get('s3') === 'omar@gmail.com' && !d.sessions.byId.has('s2'))
  ok('the sessions read also keeps each session\'s OWN stored code, by header name: s1 A-100, s2 A-200 (it has no email), s3 A-200', d.sessions.codeById instanceof Map && d.sessions.codeById.get('s1') === 'A-100' && d.sessions.codeById.get('s2') === 'A-200' && d.sessions.codeById.get('s3') === 'A-200' && d.sessions.codeById.size === 3, J([...d.sessions.codeById]))
  ok('the roster comes back as { code, name, role, email } only', d.roster.ok && d.roster.list.length === 2 && J(Object.keys(d.roster.list[0])) === J(['code', 'name', 'role', 'email']))
  const withPass = await loadCollectorDirectory({ getJson: async url => (/Supervisor/.test(decodeURIComponent(url)) ? { values: [['Code', 'Name', 'Role', 'Mail', 'Password'], ['A-1', 'N', 'R', 'm@x.com', 'SECRET-PW', 'Active']] } : { values: fieldRows }) })
  ok('even if the sheet sent a fifth column, the password never reaches the result', withPass.roster.ok && !/SECRET-PW/.test(J(withPass)) && J(Object.keys(withPass.roster.list[0])) === J(['code', 'name', 'role', 'email']))
  const noCol = await loadCollectorDirectory({ getJson: async url => (/Supervisor/.test(decodeURIComponent(url)) ? { values: sheetRows.roster } : { values: [['session_id', 'collector_hr_code'], ['s1', 'A-1']] }) })
  ok('field_sessions without a collector_email column: sessions fail LOUDLY (named column), the roster is still fine', !noCol.sessions.ok && /no collector_email column/.test(noCol.sessions.error) && noCol.roster.ok, noCol.sessions.error)
  const noCodeCol = await loadCollectorDirectory({ getJson: async url => (/Supervisor/.test(decodeURIComponent(url)) ? { values: sheetRows.roster } : { values: [['session_id', 'collector_email'], ['s1', 'a@x.com']] }) })
  ok('field_sessions without a collector_hr_code column: the sessions still load (emails work), there are simply no session codes', noCodeCol.sessions.ok && noCodeCol.sessions.byId.get('s1') === 'a@x.com' && noCodeCol.sessions.codeById.size === 0)
  const rosterDown = await loadCollectorDirectory({ getJson: async url => { if (/supervisor/i.test(decodeURIComponent(url))) throw new Error('Read failed (403): nope'); return { values: fieldRows } } })
  ok('a roster that cannot be read (403): roster fails with its reason, sessions still load', !rosterDown.roster.ok && /403/.test(rosterDown.roster.error) && rosterDown.sessions.ok)
  const second = []
  const alt = await loadCollectorDirectory({ getJson: async url => { const u = decodeURIComponent(url); second.push(u); if (/Supervisor!/.test(u) && !/Supervisors!/.test(u)) throw new Error('Read failed (400)'); if (/Supervisors!/.test(u)) return { values: sheetRows.roster }; return { values: fieldRows } } })
  ok('the roster tab is found under the alternate names the app already knows ("Supervisors")', alt.roster.ok && second.some(u => /Supervisors!A1:D2000/.test(u)))
  ok('directoryNote says what is missing, and is empty when all is well', directoryNote(d) === '' && /names \(the roster\)/.test(directoryNote(rosterDown)) && /collector emails/.test(directoryNote(noCol)) && directoryNote(null) === '')
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
