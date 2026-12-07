// modelAlternates.js (write), comparisonSource.getAlternates (read) and comparisonSheet (scores/detail + the fingerprint in the duplicate key),
// against an in-memory Google Sheets. Real code under test. SYNTHETIC data.
globalThis.window = { __TAURI_INTERNALS__: { invoke: async () => 'test-token' } }
const { FIELD_SHEET_ID } = await import('../config/fieldConfig.js')
const { ALTERNATE_COLUMNS, TAB_MODEL_ALTERNATES, SCORES_COLUMNS, DETAIL_COLUMNS, ALGORITHM_VERSION, TOLERANCE_CONFIG_VERSION } = await import('../config/comparisonConfig.js')
const { appendAlternateRecord, computeImpact } = await import('./modelAlternates.js')
const { buildAlternateRecord, buildOptionalRecord, buildRetireRecord, resolveAlternates } = await import('./modelAlternatesCore.js')
const { createSource } = await import('./comparisonSource.js')
const { findExistingRun, writeComparisonResults } = await import('./comparisonSheet.js')
const { compare } = await import('./compareEngine.js')

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 260) + ']' : ''}`) }
const J = JSON.stringify

function makeSheet(tabs = {}) {
  const S = { tabs: Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v.map(r => r.slice())])), calls: [], dropAppends: false, raceCreate: false, failRead: 0, failBatch: false }
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), path = decodeURIComponent(u.pathname), method = (init.method || 'GET').toUpperCase(), body = init.body ? JSON.parse(init.body) : null
    S.calls.push({ method, path, q: u.search, body })
    const j = (status, o) => ({ ok: status < 300, status, json: async () => o, text: async () => (typeof o === 'string' ? o : JSON.stringify(o)) })
    if (!path.includes(FIELD_SHEET_ID)) return j(404, 'no')
    if (method === 'GET' && !path.includes('/values/')) return j(200, { sheets: Object.keys(S.tabs).map(t => ({ properties: { title: t } })) })
    if (method === 'POST' && path.endsWith(':batchUpdate')) {
      if (S.failBatch) return j(500, 'boom')
      const t = body.requests[0].addSheet.properties.title
      if (S.tabs[t] || S.raceCreate) { S.tabs[t] ||= []; return j(400, `A sheet with the name "${t}" already exists`) }
      S.tabs[t] = []; return j(200, {})
    }
    const m = /\/values\/([^!]+)!([^:]+:[^:?]+)(:append)?$/.exec(path); if (!m) return j(400, 'bad request')
    const [, tab, range, app] = m, rows = S.tabs[tab]
    if (!rows) return j(400, `Unable to parse range: ${tab}!${range}`)
    if (method === 'GET') {
      if (S.failRead > 0) { S.failRead--; return j(500, 'read boom') }
      return j(200, { values: range === '1:1' ? rows.slice(0, 1).map(r => r.map(String)) : rows.map(r => r.map(String)) })
    }
    if (method === 'PUT' && range === '1:1') { rows[0] = body.values[0].map(String); return j(200, {}) }
    if (method === 'POST' && app) { if (!S.dropAppends) body.values.forEach(r => rows.push(r.map(String))); return j(200, { updates: { updatedRows: body.values.length } }) }
    return j(400, 'unsupported')
  }
  return S
}
const appends = S => S.calls.filter(c => c.method === 'POST' && /:append$/.test(c.path))
const E = (seq, code, t, team = 'home') => ({ event_seq: String(seq), event_code: code, video_time_ms: String(t), team })
const prim = E(1, 'tackle', 10000), coll = E(4, 'interception', 10100)
const mkRec = (o = {}) => buildAlternateRecord({ modelSessionId: 'M1', primary: prim, collectorEvent: coll, addedBy: 'me@hudl.com', ...o })

console.log('reading the tab')
{
  let S = makeSheet({})
  let r = await createSource().getAlternates('M1')
  ok('no tab yet: status "none", no records, NOT an error', r.status === 'none' && r.records.length === 0 && !r.error, J(r))
  S = makeSheet({ [TAB_MODEL_ALTERNATES]: [ALTERNATE_COLUMNS.slice(), ALTERNATE_COLUMNS.map(c => ({ record_id: 'r1', model_session_id: 'M1', event_seq: '1' })[c] || ''), ALTERNATE_COLUMNS.map(c => ({ record_id: 'r2', model_session_id: 'OTHER', event_seq: '1' })[c] || '')] })
  r = await createSource().getAlternates('M1')
  ok('the tab exists: only THIS model\'s records, read by header name', r.status === 'ok' && r.records.length === 1 && r.records[0].record_id === 'r1', J(r))
  S = makeSheet({ [TAB_MODEL_ALTERNATES]: [ALTERNATE_COLUMNS.filter(c => c !== 'kind')] })
  r = await createSource().getAlternates('M1')
  ok('a header missing a column: status "error" naming the column (alternates are ignored, never guessed)', r.status === 'error' && /missing the column kind/.test(r.error), J(r))
  S = makeSheet({ [TAB_MODEL_ALTERNATES]: [ALTERNATE_COLUMNS.slice()] }); S.failRead = 1
  r = await createSource().getAlternates('M1')
  ok('a read failure (500): status "error" with the code in the message, no throw', r.status === 'error' && /500/.test(r.error), J(r))
  S = makeSheet({ [TAB_MODEL_ALTERNATES]: [ALTERNATE_COLUMNS.slice()] }); const src = createSource()
  await src.getAlternates('M1'); await src.getAlternates('M1'); const reads1 = S.calls.length
  await src.getAlternates('M1', { fresh: true })
  ok('one read per run, and { fresh: true } re-reads (after a record was just added)', reads1 === 1 && S.calls.length === 2, S.calls.length)
}

console.log('\nwriting a record')
{
  let S = makeSheet({})
  const rec = mkRec()
  const out = await appendAlternateRecord(rec)
  ok('the tab did not exist: it is CREATED, the header written, the row appended, and the call confirms', out.created === true && J(S.tabs[TAB_MODEL_ALTERNATES][0]) === J(ALTERNATE_COLUMNS) && S.tabs[TAB_MODEL_ALTERNATES].length === 2 && out.recordId === rec.record_id, J(S.tabs[TAB_MODEL_ALTERNATES]?.length))
  ok('the stored row is the record, cell for cell, and it resolves back to the accepted answer', (() => { const row = S.tabs[TAB_MODEL_ALTERNATES][1]; const o = Object.fromEntries(ALTERNATE_COLUMNS.map((c, i) => [c, row[i]])); return resolveAlternates([o], [prim], 'M1').byEventSeq.get('1')?.event_code === 'interception' })())
  const second = await appendAlternateRecord(mkRec())
  ok('a second record: no new tab, no second header, one more row', second.created === false && S.tabs[TAB_MODEL_ALTERNATES].length === 3 && S.tabs[TAB_MODEL_ALTERNATES].filter(r => r[0] === 'record_id').length === 1)
  ok('only ever APPENDS: no PUT, no delete, no clear on this tab', !S.calls.some(c => c.method === 'PUT' || c.method === 'DELETE' || /clear/.test(c.path)))
  ok('an optional event and a retire go through the same path', await (async () => { await appendAlternateRecord(buildOptionalRecord({ modelSessionId: 'M1', collectorEvent: { ...coll, event_seq: '9' }, collectorSessionId: 'C1', addedBy: 'me@hudl.com' })); await appendAlternateRecord(buildRetireRecord({ modelSessionId: 'M1', eventSeq: '1', addedBy: 'me@hudl.com' })); return S.tabs[TAB_MODEL_ALTERNATES].length === 5 })())
  const resolved = resolveAlternates(S.tabs[TAB_MODEL_ALTERNATES].slice(1).map(r => Object.fromEntries(ALTERNATE_COLUMNS.map((c, i) => [c, r[i]]))), [prim], 'M1')
  ok('read back through the tab: the retire removed the alternate, the optional event is there', resolved.byEventSeq.size === 0 && resolved.optionals.length === 1)

  S = makeSheet({ [TAB_MODEL_ALTERNATES]: [ALTERNATE_COLUMNS.map((c, i) => (i === 3 ? 'type' : c))] })
  let err = null; try { await appendAlternateRecord(mkRec()) } catch (e) { err = e }
  ok('a header that is not exactly ours: NOTHING is written, and the error names the column', err && /Header mismatch/.test(err.message) && /col 4: expected "kind", found "type"/.test(err.message) && appends(S).length === 0, err?.message)
  S = makeSheet({ [TAB_MODEL_ALTERNATES]: [ALTERNATE_COLUMNS.concat(['extra'])] }); err = null
  try { await appendAlternateRecord(mkRec()) } catch (e) { err = e }
  ok('an extra column is a mismatch too (count named)', err && /count: expected 12, found 13/.test(err.message) && appends(S).length === 0)
  S = makeSheet({}); err = null
  try { await appendAlternateRecord(mkRec({ addedBy: 'x@gmail.com' })) } catch (e) { err = e }
  ok('a non-@hudl.com author is refused BEFORE any request is made', err && /@hudl\.com/.test(err.message) && S.calls.length === 0, err?.message)
  for (const [label, bad] of [['no model', { model_session_id: '' }], ['no event_seq', { event_seq: '' }], ['unknown kind', { kind: 'bogus' }], ['no id', { record_id: '' }]]) {
    S = makeSheet({}); err = null; try { await appendAlternateRecord({ ...mkRec(), ...bad }) } catch (e) { err = e }
    ok(`a record with ${label}: refused before any request`, !!err && S.calls.length === 0, err?.message)
  }
  S = makeSheet({}); S.dropAppends = true; err = null
  try { await appendAlternateRecord(mkRec()) } catch (e) { err = e }
  ok('the sheet ACCEPTS the append but the row is not there when read back: an error that names the record, not a success', err && /could not be confirmed/.test(err.message) && err.message.includes('alt_'), err?.message)
  S = makeSheet({}); S.raceCreate = true; err = null
  let okRace = null; try { okRace = await appendAlternateRecord(mkRec()) } catch (e) { err = e }
  ok('two people creating the tab at once: "already exists" is not a failure', !err && okRace && S.tabs[TAB_MODEL_ALTERNATES].length === 2, err?.message)
  S = makeSheet({}); S.failBatch = true; err = null
  try { await appendAlternateRecord(mkRec()) } catch (e) { err = e }
  ok('the tab cannot be created: a plain error and nothing written', err && /Could not create/.test(err.message) && appends(S).length === 0, err?.message)
}

console.log('\nthe scores and detail tabs')
{
  // an OLD sheet: the headers as they were (without the new columns)
  const oldScores = SCORES_COLUMNS.slice(0, -2), oldDetail = DETAIL_COLUMNS.slice(0, -1)
  ok('the new columns are APPENDED at the end of both (nothing before them moves)', SCORES_COLUMNS.slice(-2).join() === 'variants_fingerprint,total_optional_events' && DETAIL_COLUMNS[DETAIL_COLUMNS.length - 1] === 'matched_variant' && oldScores.length === 43 && oldDetail.length === 23)
  const MS = { session_id: 'M1', match_id: '1', half: '1H', is_model: '1', scope_event_ids: '' }, CS = { session_id: 'C1', match_id: '1', half: '1H', collector_hr_code: 'A-1' }
  const mEv = [{ ...E(1, 'tackle', 10000) }, { ...E(2, 'pass', 15000) }], cEv = [E(1, 'interception', 10100), E(2, 'pass', 15000)]
  const rec = mkRec()
  const result = compare(MS, mEv, CS, cEv, { modelSessionId: 'M1', runId: 'run_1', alternateRecords: [Object.fromEntries(ALTERNATE_COLUMNS.map(c => [c, rec[c]]))] })
  let S = makeSheet({ scores: [oldScores.slice()], comparison_detail: [oldDetail.slice()] })
  await writeComparisonResults(MS, CS, result, 'run_1')
  ok('writing to an OLD sheet widens BOTH headers (45 and 24) and nothing else in row 1 moves', S.tabs.scores[0].length === 45 && J(S.tabs.scores[0]) === J(SCORES_COLUMNS) && S.tabs.comparison_detail[0].length === 24 && J(S.tabs.comparison_detail[0]) === J(DETAIL_COLUMNS))
  const sc = Object.fromEntries(SCORES_COLUMNS.map((c, i) => [c, S.tabs.scores[1][i]]))
  ok('the scores row carries the fingerprint and the optional count', sc.variants_fingerprint === result.variantsFingerprint && sc.variants_fingerprint !== '' && sc.total_optional_events === '0' && S.tabs.scores[1].length === 45)
  const dets = S.tabs.comparison_detail.slice(1).map(r => Object.fromEntries(DETAIL_COLUMNS.map((c, i) => [c, r[i]])))
  ok('the detail rows carry matched_variant: "alternate" for the tackle, "primary" for the pass; page-only keys are not written', dets.find(d => d.event_code === 'tackle').matched_variant === 'alternate' && dets.find(d => d.event_code === 'pass').matched_variant === 'primary' && S.tabs.comparison_detail[1].length === 24)
  ok('the score row stays about the PRIMARY\'s denominator: 2 model events', sc.total_model_events === '2' && sc.score === '100', J([sc.total_model_events, sc.score]))

  // the duplicate key
  const base = { model_session_id: 'M1', collector_session_id: 'C1', tolerance_config_version: String(TOLERANCE_CONFIG_VERSION), algorithm_version: String(ALGORITHM_VERSION) }
  const rowOf = (hdr, o) => hdr.map(c => o[c] ?? '')
  S = makeSheet({ scores: [oldScores.slice(), rowOf(oldScores, base)] })
  ok('an OLD row (the sheet has no fingerprint column) is the run of a model with no alternates: found when the fingerprint is blank', (await findExistingRun('M1', 'C1', ''))?.collector_session_id === 'C1' && (await findExistingRun('M1', 'C1')) !== null)
  ok('...and NOT found once the model has an alternate (the same pair is a new run)', (await findExistingRun('M1', 'C1', 'abc123')) === null)
  S = makeSheet({ scores: [SCORES_COLUMNS.slice(), rowOf(SCORES_COLUMNS, { ...base, variants_fingerprint: 'abc123' })] })
  ok('a row recorded WITH fingerprint abc123: found for abc123, not for blank, not for another fingerprint', (await findExistingRun('M1', 'C1', 'abc123')) !== null && (await findExistingRun('M1', 'C1', '')) === null && (await findExistingRun('M1', 'C1', 'zzz')) === null)
  S = makeSheet({ scores: [SCORES_COLUMNS.slice(), rowOf(SCORES_COLUMNS, { ...base, variants_fingerprint: '' })] })
  ok('a row recorded with a blank fingerprint (a model without alternates): found for blank', (await findExistingRun('M1', 'C1', '')) !== null)
  S = makeSheet({ scores: [SCORES_COLUMNS.slice(), rowOf(SCORES_COLUMNS, { ...base, algorithm_version: '7', variants_fingerprint: '' })] })
  ok('the other three parts of the key still matter: an older algorithm is not a duplicate', (await findExistingRun('M1', 'C1', '')) === null)
}

console.log('\nhow many collectors a record would change (the number the confirmation dialog shows)')
{
  const MS = { session_id: 'M1', match_id: '1', half: '1H', is_model: '1', scope_event_ids: '' }
  const mEv = [{ ...E(1, 'tackle', 10000) }, { ...E(2, 'pass', 15000) }]
  const col = (id, evs) => ({ session: { session_id: id, match_id: '1', half: '1H', collector_hr_code: id }, events: evs })
  const C1 = col('C1', [E(1, 'interception', 10100), E(2, 'pass', 15000)])        // tagged the alternate-to-be
  const C2 = col('C2', [E(1, 'tackle', 10100), E(2, 'pass', 15000)])               // tagged the primary
  const C3 = col('C3', [E(2, 'pass', 15000)])                                      // tagged neither (tackle missing)
  const C4 = col('C4', [E(1, 'tackle', 10000), E(2, 'pass', 15000), E(3, 'foul', 30000, 'away')])   // an extra foul
  const all = [C1, C2, C3, C4]
  const alt = buildAlternateRecord({ modelSessionId: 'M1', primary: mEv[0], collectorEvent: E(1, 'interception', 10100), addedBy: 'me@hudl.com' })
  let fetched = 0; globalThis.fetch = async () => { fetched++; throw new Error('the impact estimate must not touch the network') }
  const imp = (records, newRecord, collectors = all) => computeImpact({ modelSess: MS, modelEvents: mEv, records, newRecord, collectors })
  let r = await imp([], alt)
  ok('ADDING an alternate (tackle -> interception): exactly the collector who tagged the interception changes, and its score; the other three do not', r.total === 4 && r.changed === 1 && r.scoreChanged === 1 && r.failed === 0, J(r))
  const optRec = buildOptionalRecord({ modelSessionId: 'M1', collectorEvent: E(3, 'foul', 30000, 'away'), collectorSessionId: 'C4', addedBy: 'me@hudl.com' })
  r = await imp([], optRec)
  ok('ADDING an optional foul: only the collector who tagged that foul changes', r.changed === 1 && r.scoreChanged === 1 && r.total === 4, J(r))
  const rec1 = Object.fromEntries(ALTERNATE_COLUMNS.map(c => [c, alt[c]]))
  const retire = buildRetireRecord({ modelSessionId: 'M1', eventSeq: '1', anchorEventCode: 'tackle', anchorVideoTimeMs: '10000', addedBy: 'me@hudl.com', now: '2099-01-01T00:00:00Z' })
  r = await imp([rec1], retire)
  ok('RETIRING it: the same collector changes back (the estimate knows the records already in force)', r.changed === 1 && r.scoreChanged === 1, J(r))
  r = await imp([], retire)
  ok('retiring something that is not there changes nobody', r.changed === 0, J(r))
  const same = buildAlternateRecord({ modelSessionId: 'M1', primary: mEv[0], collectorEvent: E(1, 'tackle', 10000), addedBy: 'me@hudl.com' })
  r = await imp([], same)
  ok('an "alternate" identical to the primary changes nobody', r.changed === 0 && r.scoreChanged === 0, J(r))
  const orphan = { ...alt, anchor_video_time_ms: '9000' }
  r = await imp([], orphan)
  ok('a record that would be ignored (the model event is not where it says) changes nobody', r.changed === 0, J(r))
  const many = await imp([], alt, [C1, C2, C3, C4, col('C5', C1.events), col('C6', C1.events)])
  ok('three collectors who tagged the interception: 3 of 6 change', many.total === 6 && many.changed === 3 && many.scoreChanged === 3, J(many))
  r = await imp([], alt, [C1, { session: { session_id: 'BAD' }, events: null }, C2])
  ok('a collector the engine cannot compare is COUNTED as failed, the others are still counted, nothing throws', r.total === 3 && r.failed === 1 && r.changed === 1, J(r))
  r = await imp([], alt, [])
  ok('nobody to check: 0 of 0', r.total === 0 && r.changed === 0 && r.failed === 0)
  ok('the inputs are not modified, and NO request of any kind was made (a fetch spy counted ' + fetched + ')', fetched === 0 && J(mEv) === J([E(1, 'tackle', 10000), E(2, 'pass', 15000)]) && C1.events.length === 2)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
