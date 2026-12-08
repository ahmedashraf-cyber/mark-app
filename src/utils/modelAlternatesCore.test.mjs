// modelAlternatesCore.js: records, newest-wins, retire, anchors, fingerprint, builders, permission. Pure; SYNTHETIC data.
import { resolveAlternates, variantEvent, optionalEvent, buildAlternateRecord, buildOptionalRecord, buildRetireRecord, recordToRow, canEditAlternates, hash53 } from './modelAlternatesCore.js'
import { ALTERNATE_COLUMNS } from '../config/comparisonConfig.js'

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 260) + ']' : ''}`) }
const J = JSON.stringify
const E = (seq, code, t, team = 'home', extra = {}) => ({ event_seq: String(seq), event_code: code, video_time_ms: String(t), team, ...extra })
const MODEL = [E(1, 'tackle', 10000), E(2, 'pass', 15000)]
const REC = (o = {}) => ({ record_id: 'r1', model_session_id: 'M', event_seq: '1', kind: 'alternate', anchor_event_code: 'tackle', anchor_video_time_ms: '10000',
  alt_answer_json: J({ event_code: 'interception', team: 'home', attrs: { attr_a: 'X' } }), is_optional: '', from_collector_session_id: '', alt_added_by: 'a@hudl.com', alt_added_at_iso: '2026-12-01T10:00:00Z', schema_version: '1', row_seq: '1', ...o })
const OPT = (o = {}) => REC({ event_seq: 'opt_aaaaaaaa', kind: 'optional', anchor_event_code: 'foul', anchor_video_time_ms: '20000', is_optional: '1', from_collector_session_id: 'C9',
  alt_answer_json: J({ event_code: 'foul', team: 'away', attrs: {}, video_time_ms: 20000 }), ...o })
const res = (recs, ev = MODEL) => resolveAlternates(recs, ev, 'M')

console.log('validation: a bad record is a warning, never an exception')
{
  const bad = (json, kind = 'alternate') => res([REC({ alt_answer_json: json, kind })])
  const cases = [['', 'alt_answer_json is empty'], ['{nope', 'not valid JSON'], ['[]', 'not an object'], [J({ event_code: 'Tackle!' }), 'not a stable code'], [J({ event_code: '' }), 'not a stable code'],
    [J({ event_code: 'foul', team: 'both' }), 'not home or away'], [J({ event_code: 'foul', attrs: { team_side: 'X' } }), 'not an attr_ column'], [J({ event_code: 'foul', attrs: { attr_a: { x: 1 } } }), 'not a text value'],
    [J({ event_code: 'foul', attrs: [] }), 'attrs is not an object'], ['x'.repeat(4100), 'longer than']]
  cases.forEach(([json, why]) => { const r = bad(json); ok(`"${json.slice(0, 22)}": ignored, reported as "${why}"`, r.byEventSeq.size === 0 && r.warnings.length === 1 && r.warnings[0].reason.includes(why), J(r.warnings)) })
  const o1 = res([REC({ kind: 'optional', event_seq: 'opt_1', alt_answer_json: J({ event_code: 'foul', team: 'home' }) })])
  ok('an optional event with NO video_time_ms is invalid', o1.optionals.length === 0 && /video_time_ms/.test(o1.warnings[0]?.reason || ''), J(o1.warnings))
  ok('an unknown kind is reported', /unknown kind/.test(res([REC({ kind: 'bogus' })]).warnings[0]?.reason || ''))
  ok('a warning carries the event_seq and the code and time that were RECORDED', J(Object.keys(res([REC({ alt_answer_json: '{' })]).warnings[0]).sort()) === J(['event_seq', 'kind', 'reason', 'record_id', 'recorded_event_code', 'recorded_video_time_ms'].sort()))
  ok('garbage in, no throw: null, undefined, non-arrays, null rows', (() => { try { [null, undefined, {}, 'x', [null, undefined, 7, {}]].forEach(x => res(x)); res([REC()], null); res([REC()], [null, {}]); return true } catch { return false } })())
}

console.log('\nwhich records count')
{
  ok('only THIS model\'s records', res([REC({ model_session_id: 'OTHER' })]).byEventSeq.size === 0 && res([REC()]).byEventSeq.size === 1)
  const newer = REC({ record_id: 'r2', row_seq: '2', alt_added_at_iso: '2026-12-02T10:00:00Z', alt_answer_json: J({ event_code: 'clearance', team: '', attrs: {} }) })
  ok('the HIGHEST row_seq for an event_seq wins', res([REC(), newer]).byEventSeq.get('1').event_code === 'clearance')
  ok('...wherever the row sits: the same rows in the opposite order give the same answer (sorting the tab changes nothing)', res([newer, REC()]).byEventSeq.get('1').event_code === 'clearance')
  const oldClock = REC({ record_id: 'r2', row_seq: '2', alt_added_at_iso: '2020-01-01T00:00:00Z', alt_answer_json: J({ event_code: 'clearance', attrs: {} }) })
  ok('...and the TIMESTAMP decides nothing: a record with a higher row_seq wins even when its timestamp is years OLDER (a computer whose clock runs behind)', res([REC(), oldClock]).byEventSeq.get('1').event_code === 'clearance')
  const same = [REC({ record_id: 'a', row_seq: '1', alt_answer_json: J({ event_code: 'one_a', attrs: {} }) }), REC({ record_id: 'b', row_seq: '2', alt_answer_json: J({ event_code: 'two_b', attrs: {} }) })]
  ok('two records with the same timestamp: the higher row_seq wins, in either row order', res(same).byEventSeq.get('1').event_code === 'two_b' && res([...same].reverse()).byEventSeq.get('1').event_code === 'two_b')
  const retire = REC({ record_id: 'r3', kind: 'retire', row_seq: '3', alt_added_at_iso: '2026-12-03T10:00:00Z', alt_answer_json: '' })
  const skewed = REC({ record_id: 'r9', kind: 'retire', row_seq: '2', alt_added_at_iso: '2020-01-01T00:00:00Z', alt_answer_json: '' })
  ok('a Remove appended later works even from a computer whose clock is YEARS behind (its timestamp is older than the record it removes)', res([REC(), skewed]).byEventSeq.size === 0 && res([REC(), skewed]).warnings.length === 0 && res([REC(), skewed]).fingerprint === '')
  ok('a later retire removes it, silently (it is not a warning)', res([REC(), retire]).byEventSeq.size === 0 && res([REC(), retire]).warnings.length === 0 && res([REC(), retire]).fingerprint === '')
  ok('adding one AFTER a retire (a higher row_seq) brings it back', res([REC(), retire, REC({ record_id: 'r4', row_seq: '4', alt_added_at_iso: '2026-12-04T10:00:00Z' })]).byEventSeq.size === 1)
  ok('records are separated by event_seq: two alternates for two events both count', res([REC(), REC({ record_id: 'x', event_seq: '2', anchor_event_code: 'pass', anchor_video_time_ms: '15000' })]).byEventSeq.size === 2)
}

console.log('\nthe order does NOT depend on where the rows are (sorting, filtering or moving rows changes nothing)')
{
  const snap = r => J({ a: [...r.byEventSeq.entries()], o: r.optionals, w: r.warnings, f: r.fingerprint })
  const perms = a => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p])))
  const A1 = REC({ record_id: 'a1', row_seq: '1', alt_answer_json: J({ event_code: 'one', attrs: {} }) })
  const RT = REC({ record_id: 'a2', kind: 'retire', row_seq: '2', alt_answer_json: '' })
  ok('THE SCENARIO: the retire row sorted ABOVE the record it retires: the alternate stays removed', res([RT, A1]).byEventSeq.size === 0 && res([A1, RT]).byEventSeq.size === 0 && res([RT, A1]).warnings.length === 0)
  const A3 = REC({ record_id: 'a3', row_seq: '3', alt_answer_json: J({ event_code: 'three', attrs: {} }) })
  ok('...and an add after the retire is back in force wherever the three rows sit (all 6 orders)', perms([A1, RT, A3]).every(p => res(p).byEventSeq.get('1')?.event_code === 'three'))
  const five = [A1, RT, A3, REC({ record_id: 'a4', kind: 'retire', row_seq: '4', alt_answer_json: '' }), REC({ record_id: 'a5', row_seq: '5', alt_answer_json: J({ event_code: 'five', team: 'away', attrs: { attr_a: 'X' } }) }),
    OPT({ record_id: 'o1', event_seq: 'opt_1', row_seq: '1' }), REC({ record_id: 'w1', event_seq: '2', row_seq: '1', anchor_event_code: 'pass', anchor_video_time_ms: '99999' }), REC({ record_id: 'bad', event_seq: '7', row_seq: '', alt_answer_json: '{}' })]
  const first = snap(res(five)), ps = perms(five.slice(0, 5)).slice(0, 120)
  ok(`the full result (alternates, optionals, WARNINGS and their order, fingerprint) is identical for all 120 orders of 5 records`, ps.every(p => snap(res([...p, ...five.slice(5)])) === snap(res([...five.slice(5), ...p]))) && snap(res([...five].reverse())) === first, first.slice(0, 80))
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
  let bad = 0
  for (let n = 0; n < 500; n++) {
    const recs = Array.from({ length: 2 + Math.floor(rnd() * 8) }, (_, i) => REC({ record_id: `x${i}`, event_seq: ['1', '2'][Math.floor(rnd() * 2)], row_seq: String(1 + Math.floor(rnd() * 4)), kind: rnd() < 0.35 ? 'retire' : 'alternate', anchor_event_code: ['tackle', 'pass'][0], alt_answer_json: rnd() < 0.35 ? '' : J({ event_code: `c${i}`, attrs: {} }) }))
    const want = snap(res(recs)), shuffled = [...recs].sort(() => rnd() - 0.5)
    if (snap(res(shuffled)) !== want) bad++
  }
  ok('500 random sets of records (with equal row_seq on purpose): every shuffle gives the identical result', bad === 0, bad + ' differ')
  const t1 = REC({ record_id: 'aaa', row_seq: '5', alt_answer_json: J({ event_code: 'from_aaa', attrs: {} }) }), t2 = REC({ record_id: 'zzz', row_seq: '5', alt_answer_json: J({ event_code: 'from_zzz', attrs: {} }) })
  ok('two writers drew the SAME row_seq: the greater record_id wins, the same in either order (the same on every machine)', res([t1, t2]).byEventSeq.get('1').event_code === 'from_zzz' && res([t2, t1]).byEventSeq.get('1').event_code === 'from_zzz')
  ok('a record whose row_seq is blank, 0, negative, fractional or text is IGNORED and reported (never given a guessed place)', ['', '0', '-3', '1.5', 'abc', '2e0x'].every(v => { const r = res([REC({ row_seq: v })]); return r.byEventSeq.size === 0 && r.warnings.length === 1 && /row_seq/.test(r.warnings[0].reason) }))
  ok('...and an invalid one does not disturb the valid ones for the same event', (() => { const r = res([REC({ record_id: 'good', row_seq: '2', alt_answer_json: J({ event_code: 'good_one', attrs: {} }) }), REC({ record_id: 'bad', row_seq: 'x' })]); return r.byEventSeq.get('1').event_code === 'good_one' && r.warnings.length === 1 })())
  ok('the fingerprint does not depend on row_seq (the same answers re-recorded later have the same fingerprint)', res([REC({ row_seq: '1' })]).fingerprint === res([REC({ row_seq: '9' })]).fingerprint && res([REC()]).fingerprint !== '')
}

console.log('\nanchors: an edited model orphans an alternate, never re-attaches it')
{
  ok('the model event is unchanged: attached', res([REC()]).byEventSeq.has('1'))
  ok('the TIME changed: ignored and reported with the recorded code and time', (() => { const r = res([REC()], [E(1, 'tackle', 10001), E(2, 'pass', 15000)]); return r.byEventSeq.size === 0 && r.warnings[0].recorded_event_code === 'tackle' && r.warnings[0].recorded_video_time_ms === '10000' && /10001/.test(r.warnings[0].reason) })())
  ok('the CODE changed: ignored', res([REC()], [E(1, 'foul', 10000)]).warnings.length === 1)
  ok('the event_seq is gone: ignored', /no event with this event_seq/.test(res([REC()], [E(9, 'tackle', 10000)]).warnings[0].reason))
  ok('the same event now sits at ANOTHER seq: still ignored (it is not guessed to be the same event)', res([REC()], [E(5, 'tackle', 10000)]).byEventSeq.size === 0)
  ok('numeric time compares as a number ("10000" equals "10000.0")', res([REC({ anchor_video_time_ms: '10000.0' })]).byEventSeq.size === 1)
}

console.log('\nthe fingerprint')
{
  ok('blank for no records, for another model\'s records, and when all are ignored', res([]).fingerprint === '' && res([REC({ model_session_id: 'O' })]).fingerprint === '' && res([REC({ alt_answer_json: '{' })]).fingerprint === '')
  const f = res([REC()]).fingerprint
  ok('non-blank and 14 hex characters otherwise', /^[0-9a-f]{14}$/.test(f), f)
  ok('it ignores record_id, who and when (only the answer counts)', f === res([REC({ record_id: 'zzz', alt_added_by: 'b@hudl.com', alt_added_at_iso: '2027-01-01T00:00:00Z' })]).fingerprint)
  ok('any change of the answer changes it: code, team, attribute', new Set([f, res([REC({ alt_answer_json: J({ event_code: 'other', team: 'home', attrs: { attr_a: 'X' } }) })]).fingerprint, res([REC({ alt_answer_json: J({ event_code: 'interception', team: 'away', attrs: { attr_a: 'X' } }) })]).fingerprint, res([REC({ alt_answer_json: J({ event_code: 'interception', team: 'home', attrs: { attr_a: 'Y' } }) })]).fingerprint]).size === 4)
  ok('attribute order inside the JSON does not matter', res([REC({ alt_answer_json: J({ event_code: 'a', attrs: { attr_a: '1', attr_b: '2' } }) })]).fingerprint === res([REC({ alt_answer_json: J({ event_code: 'a', attrs: { attr_b: '2', attr_a: '1' } }) })]).fingerprint)
  ok('retiring brings it back to blank', res([REC(), REC({ record_id: 'z', kind: 'retire', row_seq: '2', alt_added_at_iso: '2027-01-01T00:00:00Z', alt_answer_json: '' })]).fingerprint === '')
  ok('hash53 is deterministic and differs for different text', hash53('a') === hash53('a') && hash53('a') !== hash53('b'))
}

console.log('\nthe events the engine builds')
{
  const prim = { event_seq: '1', event_code: 'tackle', team: 'home', video_time_ms: '10000', time_from_half_start_ms: '9000', attr_a: 'X', attr_b: 'Y', model_shape: 'z' }
  const v = variantEvent(prim, { event_code: 'interception', team: 'away', attrs: { attr_c: 'Q' } })
  ok('the alternate replaces code, team and EVERY attr_*; the time and the rest stay the primary\'s', v.event_code === 'interception' && v.team === 'away' && v.attr_a === '' && v.attr_b === '' && v.attr_c === 'Q' && v.video_time_ms === '10000' && v.time_from_half_start_ms === '9000' && v.model_shape === 'z')
  ok('an alternate with no team keeps the primary\'s', variantEvent(prim, { event_code: 'x', team: '', attrs: {} }).team === 'home')
  ok('the primary is not modified', prim.attr_a === 'X' && prim.event_code === 'tackle')
  const o = optionalEvent({ event_seq: 'opt_1', event_code: 'foul', team: 'away', video_time_ms: 20000, time_from_half_start_ms: null, attrs: { attr_s: 'HIGH' } })
  ok('an optional event has flat fields, both times as text (blank when unknown), and its attributes', o.video_time_ms === '20000' && o.time_from_half_start_ms === '' && o.attr_s === 'HIGH' && o.is_optional === '1')
}

console.log('\nbuilding records')
{
  const prim = E(1, 'tackle', 10000, 'home'), coll = E(4, 'interception', 10100, 'away', { attr_a: 'X', attr_b: '', attr_c: ' Q ', pair_id: 'p1', pair_status: 'complete', duration_ms: '900', video_time_readable: '0:10.1' })
  const a = buildAlternateRecord({ modelSessionId: 'M', primary: prim, collectorEvent: coll, addedBy: 'me@hudl.com', now: '2026-12-07T10:00:00Z' })
  ok('an alternate anchors to the PRIMARY (seq, code, time) and holds the COLLECTOR\'s answer', a.event_seq === '1' && a.anchor_event_code === 'tackle' && a.anchor_video_time_ms === '10000' && a.kind === 'alternate' && a.alt_added_by === 'me@hudl.com' && a.alt_added_at_iso === '2026-12-07T10:00:00Z' && a.schema_version === '1')
  const p = JSON.parse(a.alt_answer_json)
  ok('it stores stable codes only: code, team, non-empty attr_* values (trimmed), pair info; no label, no time of the collector', p.event_code === 'interception' && p.team === 'away' && J(p.attrs) === J({ attr_a: 'X', attr_c: 'Q' }) && p.pair.pair_id === 'p1' && !('video_time_readable' in p) && !('video_time_ms' in p))
  ok('and, once the writer has given it a row_seq, it resolves back to exactly what was accepted', (() => { const r = res([{ ...a, row_seq: '1' }]); const x = r.byEventSeq.get('1'); return x && x.event_code === 'interception' && x.team === 'away' && x.attrs.attr_c === 'Q' })())
  ok('a primary with no event_seq cannot carry an alternate (a plain error, nothing built)', (() => { try { buildAlternateRecord({ modelSessionId: 'M', primary: { event_code: 'x' }, collectorEvent: coll, addedBy: 'a@hudl.com' }); return false } catch (e) { return /no event_seq/.test(e.message) } })())
  ok('an unusable collector event (no code) is refused, not stored', (() => { try { buildAlternateRecord({ modelSessionId: 'M', primary: prim, collectorEvent: { team: 'home' }, addedBy: 'a@hudl.com' }); return false } catch (e) { return /Cannot record/.test(e.message) } })())
  const o = buildOptionalRecord({ modelSessionId: 'M', collectorEvent: E(7, 'foul', 20000, 'away', { time_from_half_start_ms: '18000', attr_s: 'HIGH' }), collectorSessionId: 'C9', addedBy: 'me@hudl.com' })
  ok('an optional record: opt_ key, is_optional 1, from_collector_session_id kept, both times, and it resolves', /^opt_[0-9a-f]{8}$/.test(o.event_seq) && o.is_optional === '1' && o.from_collector_session_id === 'C9' && (() => { const x = res([{ ...o, row_seq: '1' }]).optionals[0]; return x && x.video_time_ms === 20000 && x.time_from_half_start_ms === 18000 && x.attrs.attr_s === 'HIGH' && x.from_collector_session_id === 'C9' })())
  ok('an optional event with no usable time is refused', (() => { try { buildOptionalRecord({ modelSessionId: 'M', collectorEvent: { event_code: 'foul', team: 'home' }, collectorSessionId: 'C', addedBy: 'a@hudl.com' }); return false } catch { return true } })())
  const rt = buildRetireRecord({ modelSessionId: 'M', eventSeq: '1', anchorEventCode: 'tackle', anchorVideoTimeMs: '10000', addedBy: 'me@hudl.com' })
  ok('a retire record', rt.kind === 'retire' && rt.alt_answer_json === '' && rt.event_seq === '1')
  const row = recordToRow(a)
  ok('a record built here has NO row_seq: only the writer assigns it', !('row_seq' in a) && recordToRow(a)[ALTERNATE_COLUMNS.indexOf('row_seq')] === '')
  ok(`a row has exactly the ${ALTERNATE_COLUMNS.length} columns, in order, as text`, row.length === ALTERNATE_COLUMNS.length && row[0] === a.record_id && row[ALTERNATE_COLUMNS.indexOf('kind')] === 'alternate' && row.every(x => typeof x === 'string'))
  ok('record ids are unique', new Set(Array.from({ length: 500 }, () => buildRetireRecord({ modelSessionId: 'M', eventSeq: '1', addedBy: 'a@hudl.com' }).record_id)).size === 500)
}

console.log('\nthe permission (final ruling): modelAnswer AND a signed-in @hudl.com address')
{
  const yes = { modelAnswer: true }, no = { modelAnswer: false }
  ok('modelAnswer + @hudl.com: allowed', canEditAlternates(yes, { email: 'a@hudl.com' }) === true)
  ok('case and surrounding spaces do not matter', canEditAlternates(yes, { email: '  A.B@HUDL.COM ' }) === true)
  ok('a gmail account is refused even with modelAnswer (intentional)', canEditAlternates(yes, { email: 'a@gmail.com' }) === false)
  ok('@hudl.com without modelAnswer is refused', canEditAlternates(no, { email: 'a@hudl.com' }) === false && canEditAlternates({}, { email: 'a@hudl.com' }) === false)
  ok('look-alike domains are refused', ['a@hudl.com.evil.io', 'a@nothudl.com', 'a@hudl.co', 'hudl.com', 'a@evil-hudl.com'].every(e => canEditAlternates(yes, { email: e }) === false))
  ok('no profile, no caps: refused, no throw', canEditAlternates(null, null) === false && canEditAlternates(yes, undefined) === false && canEditAlternates(yes, { email: null }) === false)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
