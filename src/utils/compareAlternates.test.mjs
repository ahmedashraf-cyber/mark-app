// compareEngine with ALTERNATE ANSWERS and OPTIONAL EVENTS. SYNTHETIC events; the real-data check is the all-pairs run and the Duels run.
import { compare } from './compareEngine.js'
import { toleranceFor, DETAIL_COLUMNS } from '../config/comparisonConfig.js'

let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 300) + ']' : ''}`) }
const J = JSON.stringify
const MS = { session_id: 'M1', match_id: '1', half: '1H', is_model: '1', scope_event_ids: '' }
const CS = { session_id: 'C1', match_id: '1', half: '1H', is_model: '', collector_hr_code: 'A-1' }
const E = (seq, code, t, team = 'home', attrs = {}) => ({ session_id: 'x', event_seq: String(seq), event_code: code, video_time_ms: String(t), team, ...attrs })
const run = (m, c, recs, ms = MS) => compare(ms, m, CS, c, { modelSessionId: ms.session_id, runId: 'r', ...(recs ? { alternateRecords: recs } : {}) })
// a record exactly as the tab holds it
const REC = (o = {}) => ({ record_id: 'alt_1', model_session_id: 'M1', event_seq: '1', kind: 'alternate', anchor_event_code: 'tackle', anchor_video_time_ms: '10000',
  alt_answer_json: JSON.stringify({ event_code: 'interception', team: 'home', attrs: {} }), is_optional: '', from_collector_session_id: '', alt_added_by: 'a@hudl.com',
  alt_added_at_iso: '2026-12-01T10:00:00Z', schema_version: '1', row_seq: '1', ...o })
const OPT = (o = {}) => REC({ event_seq: 'opt_aaaaaaaa', kind: 'optional', anchor_event_code: 'foul', anchor_video_time_ms: '20000', is_optional: '1', from_collector_session_id: 'C9',
  alt_answer_json: JSON.stringify({ event_code: 'foul', team: 'away', attrs: {}, video_time_ms: 20000 }), ...o })
const row = (r, code) => r.detailRows.find(x => x.model_event_code === code || x.collector_event_code === code)

console.log('no records: exactly today')
{
  const m = [E(1, 'tackle', 10000), E(2, 'pass', 15000)], c = [E(1, 'tackle', 10100), E(2, 'shot', 15100)]
  const a = run(m, c), b = run(m, c, []), d = run(m, c, [REC({ model_session_id: 'OTHER' })])
  const strip = r => { const x = JSON.parse(J(r)); delete x.variantsFingerprint; return J(x) }
  ok('records for ANOTHER model are ignored: the result equals the one with no records', strip(a) === strip(d) && d.variantsFingerprint === '' && d.alternateCount === 0)
  ok('an empty list equals no list', J(a) === J(b))
  ok('every matched row says "primary", every missing/extra row is blank', a.detailRows.every(r => r.matched_variant === (['missing_event', 'extra_event'].includes(r.verdict) ? '' : 'primary')))
}

console.log('\nan alternate with ANOTHER event code')
{
  const m = [E(1, 'tackle', 10000), E(2, 'pass', 15000)]
  const c = [E(1, 'interception', 10100), E(2, 'pass', 15000)]
  const without = run(m, c), withAlt = run(m, c, [REC()])
  ok('without it: a wrong_event', row(without, 'tackle').verdict === 'wrong_event' && without.score < 100, row(without, 'tackle').verdict)
  const r = row(withAlt, 'tackle')
  ok('with it: the collector\'s interception is CORRECT, matched via the alternate', r.verdict === 'correct' && r.matched_variant === 'alternate', J([r.verdict, r.matched_variant]))
  ok('...the row keeps the PRIMARY\'s event code and so its module, and says it has an alternate', r.event_code === 'tackle' && r.model_event_code === 'tackle' && r.collector_event_code === 'interception' && r.has_alternate === true && r.alt_event_code === 'interception')
  ok('the score is 100, from the same denominator (2 model events)', withAlt.score === 100 && withAlt.modelEventCount === 2 && withAlt.errorUnits === 0)
  const prim = run(m, [E(1, 'tackle', 10100), E(2, 'pass', 15000)], [REC()])
  ok('a collector who tagged the PRIMARY is matched via the primary, even though an alternate exists', row(prim, 'tackle').matched_variant === 'primary' && row(prim, 'tackle').verdict === 'correct')
  const neither = run(m, [E(1, 'foul', 10100), E(2, 'pass', 15000)], [REC()])
  ok('a code that is neither answer is still a wrong_event, matched via the primary (nothing is invented)', row(neither, 'tackle').verdict === 'wrong_event' && row(neither, 'tackle').matched_variant === 'primary')
  ok('the page-only keys (has_alternate, alt_*) are NOT sheet columns, and matched_variant IS the last one', !DETAIL_COLUMNS.some(c => c === 'has_alternate' || c.startsWith('alt_')) && DETAIL_COLUMNS[DETAIL_COLUMNS.length - 1] === 'matched_variant', J(DETAIL_COLUMNS.slice(-3)))
}

console.log('\nthe MODULE is always the primary\'s (tackle is module B; the alternate "shot" is module A)')
{
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'shot', 10100)]
  const rec = REC({ alt_answer_json: JSON.stringify({ event_code: 'shot', team: 'home', attrs: {} }) })
  const r = run(m, c, [rec]), plain = run(m, [E(1, 'tackle', 10100)])
  ok('matched via the alternate, the row is filed under the PRIMARY (tackle, B): module B has 1 event and 1 correct, module A has none', r.detailRows[0].matched_variant === 'alternate' && r.detailRows[0].event_module === 'B' && r.moduleStats.B.events === 1 && r.moduleStats.B.correct === 1 && r.moduleStats.A.events === 0 && r.moduleStats.A.correct === 0, J([r.detailRows[0].event_module, r.moduleStats.B, r.moduleStats.A]))
  ok('the module scores equal those of a collector who tagged the primary', r.moduleStats.B.score === plain.moduleStats.B.score && r.score === plain.score)
  const miss = run(m, [], [rec])
  ok('an unmatched event with an alternate is a plain missing_event in the PRIMARY\'s module, flagged "has alternate"', miss.detailRows[0].verdict === 'missing_event' && miss.detailRows[0].event_module === 'B' && miss.detailRows[0].has_alternate === true && miss.moduleStats.B.events === 1)
}

console.log('\nbest of two: fewest error units, then the mildest verdict, then the primary')
{
  const mk = (pAttrs, aAttrs, cAttrs, cCode = 'tackle', aCode = 'tackle') => {
    const m = [E(1, 'tackle', 10000, 'home', pAttrs)], c = [E(1, cCode, 10000, 'home', cAttrs)]
    const rec = REC({ alt_answer_json: JSON.stringify({ event_code: aCode, team: 'home', attrs: aAttrs }) })
    return row(run(m, c, [rec]), 'tackle')
  }
  const r1 = mk({ attr_a: 'X', attr_b: 'Y', attr_c: 'Z' }, { attr_a: 'X' }, { attr_a: 'X' })
  ok('primary has 3 wrong attributes, the alternate 0: the ALTERNATE wins, correct', r1.verdict === 'correct' && r1.matched_variant === 'alternate', J([r1.verdict, r1.matched_variant]))
  const r2 = mk({ attr_a: 'X' }, { attr_a: 'X', attr_b: 'Y' }, { attr_a: 'X', attr_b: 'Q' })
  ok('primary 0 faults (the model has no attr_b), alternate 1: the PRIMARY keeps it', r2.verdict === 'correct' && r2.matched_variant === 'primary')
  const r3 = mk({ attr_a: 'X', attr_b: 'Y' }, { attr_a: 'X', attr_b: 'Y' }, { attr_a: 'Q', attr_b: 'Q' })
  ok('identical outcomes: a TIE goes to the primary', r3.matched_variant === 'primary' && r3.verdict === 'wrong_extra' && r3.error_weight === '2', J([r3.verdict, r3.matched_variant, r3.error_weight]))
  const r4 = mk({ attr_a: 'X', attr_b: 'Y', attr_c: 'Z' }, { attr_a: 'X' }, { attr_a: 'Q' })
  ok('3 faults against the primary, 1 against the alternate: the alternate wins with ITS verdict and weight', r4.matched_variant === 'alternate' && r4.verdict === 'wrong_extra' && r4.error_weight === '1', J([r4.verdict, r4.matched_variant, r4.error_weight]))
  const r5 = mk({ attr_a: 'X' }, { attr_a: 'X' }, { attr_a: 'X' }, 'foul', 'clearance')
  ok('both variants wrong_event (collector foul; primary tackle; alternate clearance): the primary', r5.verdict === 'wrong_event' && r5.matched_variant === 'primary')
  // both variants share the time drift, so it can never make the alternate "better"
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'interception', 11500)]
  const rd = row(run(m, c, [REC()]), 'tackle')
  ok('a drifted timestamp (1500 of 2000 ms) is wrong_timestamp for the alternate too: the same time penalty on both variants', rd.verdict === 'wrong_timestamp' && rd.matched_variant === 'alternate', J([rd.verdict, rd.matched_variant]))
}

console.log('\nthe alternate decides WHICH collector event is paired, not only how it is judged')
{
  // two candidates for the tackle: a "foul" 100 ms away and the "interception" 900 ms away (within tolerance)
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'foul', 10100), E(2, 'interception', 10900)]
  const without = run(m, c), withAlt = run(m, c, [REC()])
  ok('WITHOUT the alternate the closer foul is paired (a wrong_event) and the interception is an extra', row(without, 'tackle').collector_event_code === 'foul' && without.verdictCounts.extra_event === 1, J(without.detailRows.map(r => [r.verdict, r.collector_event_code])))
  ok('WITH it the interception is paired (correct, via the alternate) and the foul is the extra: the alternate\'s code is a same-code candidate in the alignment', row(withAlt, 'tackle').collector_event_code === 'interception' && row(withAlt, 'tackle').verdict === 'correct' && row(withAlt, 'tackle').matched_variant === 'alternate' && withAlt.verdictCounts.extra_event === 1, J(withAlt.detailRows.map(r => [r.verdict, r.collector_event_code, r.matched_variant])))
}

console.log('\nthe algorithm version is NOT bumped (the duplicate key carries the change instead)')
{
  const { ALGORITHM_VERSION, TOLERANCE_CONFIG_VERSION } = await import('../config/comparisonConfig.js')
  ok('ALGORITHM_VERSION is still "8" and TOLERANCE_CONFIG_VERSION still "2"', ALGORITHM_VERSION === '8' && TOLERANCE_CONFIG_VERSION === '2', ALGORITHM_VERSION + '/' + TOLERANCE_CONFIG_VERSION)
}

console.log('\nthe alternate\'s code counts as in scope')
{
  const ms = { ...MS, scope_event_ids: 'tackle' }
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'interception', 10100)]
  const a = run(m, c, null, ms), b = run(m, c, [REC()], ms)
  ok('a model scoped to "tackle": WITHOUT the alternate an interception is out of scope and the tackle is missing', a.outOfScopeCount === 1 && a.verdictCounts.missing_event === 1, J(a.verdictCounts))
  ok('WITH it, the interception stays in scope and is matched via the alternate', b.outOfScopeCount === 0 && b.verdictCounts.correct === 1 && b.detailRows[0].matched_variant === 'alternate')
}

console.log('\noptional events')
{
  const m = [E(1, 'tackle', 10000)]
  const base = run(m, [E(1, 'tackle', 10000)])
  const unmatched = run(m, [E(1, 'tackle', 10000)], [OPT()])
  ok('an optional event the collector did NOT tag: no missing_event, nothing changes, 100', unmatched.verdictCounts.missing_event === 0 && unmatched.score === base.score && unmatched.detailRows.length === base.detailRows.length && unmatched.optionalUnused.length === 1)
  ok('...and it is in NO denominator: modelEventCount stays 1; the active optional count is reported separately', unmatched.modelEventCount === 1 && unmatched.optionalEventCount === 1)
  const matched = run(m, [E(1, 'tackle', 10000), E(2, 'foul', 20300, 'away')], [OPT()])
  ok('a collector who DID tag it: it is not an extra, no penalty, the score is unchanged', matched.verdictCounts.extra_event === 0 && matched.score === 100 && matched.errorUnits === 0, J(matched.verdictCounts))
  ok('...it is NOT counted in verdictCounts.correct and NOT written as a detail row', matched.verdictCounts.correct === 1 && matched.detailRows.length === 1)
  ok('...it is listed for the page, with its delta', matched.optionalMatches.length === 1 && matched.optionalMatches[0].event_code === 'foul' && matched.optionalMatches[0].delta_ms === '300' && matched.optionalMatches[0].attrs_differed.length === 0, J(matched.optionalMatches[0]))
  const withAttr = run(m, [E(1, 'tackle', 10000), E(2, 'foul', 20000, 'home', { attr_severity: 'HIGH' })], [OPT({ alt_answer_json: JSON.stringify({ event_code: 'foul', team: 'away', attrs: { attr_severity: 'LOW' }, video_time_ms: 20000 }) })])
  ok('different attributes AND team: still no penalty, the differences are LISTED', withAttr.errorUnits === 0 && withAttr.score === 100 && withAttr.optionalMatches[0].attrs_differed.includes('severity') && withAttr.optionalMatches[0].attrs_differed.includes('team'), J(withAttr.optionalMatches[0]?.attrs_differed))
  const otherCode = run(m, [E(1, 'tackle', 10000), E(2, 'pass', 20000)], [OPT()])
  ok('a collector event at that moment with ANOTHER code is not "having it": it stays an extra', otherCode.verdictCounts.extra_event === 1 && otherCode.optionalMatches.length === 0)
  const tooFar = run(m, [E(1, 'tackle', 10000), E(2, 'foul', 23000)], [OPT()])
  ok('the same code beyond the tolerance (3 s): not matched, an ordinary extra', tooFar.verdictCounts.extra_event === 1 && tooFar.optionalMatches.length === 0)
  const wrong = run(m, [E(1, 'pass', 10100)], [OPT()]), wrongPlain = run(m, [E(1, 'pass', 10100)])
  ok('the SCORE\'s denominator ignores optional events: one wrong mandatory event is 0%, with or without an optional event on the model (not 50%)', wrong.score === 0 && wrongPlain.score === 0 && wrong.errorUnits === 1, J([wrong.score, wrongPlain.score]))
  const modScore = run(m, [E(1, 'tackle', 10000), E(2, 'foul', 20000)], [OPT()])
  const totalModuleEvents = Object.values(modScore.moduleStats).reduce((n, s) => n + s.events, 0)
  ok('no module counts an optional event (module events add up to the 1 mandatory event)', totalModuleEvents === 1, J(modScore.moduleStats))
}

console.log('\nan optional event can NEVER take the partner of a mandatory event')
{
  const tol = toleranceFor('tackle')
  // (a) the steal case: the collector event is 900 ms from the mandatory event and exactly on the optional one
  const m = [E(1, 'tackle', 10900)], c = [E(1, 'tackle', 10000)]
  const o = OPT({ anchor_event_code: 'tackle', anchor_video_time_ms: '10000', alt_answer_json: JSON.stringify({ event_code: 'tackle', team: 'home', attrs: {}, video_time_ms: 10000 }) })
  const without = run(m, c), withO = run(m, c, [o])
  ok('(a) STEAL: mandatory 900 ms away, optional exactly on the collector event: the MANDATORY event keeps its partner', J(withO.detailRows) === J(without.detailRows) && withO.verdictCounts.missing_event === 0 && withO.optionalMatches.length === 0 && withO.optionalUnused.length === 1, J(withO.verdictCounts))
  // (b) the reassignment case: the mandatory event could settle for a worse partner if an optional row took its best one
  const m2 = [E(1, 'tackle', 10000)], c2 = [E(1, 'tackle', 10000), E(2, 'interception', 10400)]
  const o2 = OPT({ anchor_event_code: 'tackle', anchor_video_time_ms: '10000', alt_answer_json: JSON.stringify({ event_code: 'tackle', team: 'home', attrs: {}, video_time_ms: 10000 }) })
  const w2 = run(m2, c2), wo2 = run(m2, c2, [o2])
  ok('(b) REASSIGNMENT: the mandatory event keeps its best partner (verdict correct, not a wrong_event with the other one)', row(wo2, 'tackle').verdict === 'correct' && J(wo2.detailRows.map(r => [r.model_event_code, r.collector_event_code, r.verdict])) === J(w2.detailRows.map(r => [r.model_event_code, r.collector_event_code, r.verdict])), J(wo2.detailRows.map(r => [r.model_event_code, r.collector_event_code, r.verdict])))
  // (c) a property over many random instances: the mandatory pairs are identical with and without optional events
  let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
  const CODES = ['tackle', 'pass', 'shot'], TEAMS = ['home', 'away']
  let bad = 0, optionalMatchedTotal = 0, instances = 0
  for (let n = 0; n < 2000; n++) {
    const nm = 1 + Math.floor(rnd() * 6), nc = Math.floor(rnd() * 8), no = 1 + Math.floor(rnd() * 3)
    const mm = Array.from({ length: nm }, (_, i) => E(i + 1, CODES[Math.floor(rnd() * 3)], Math.floor(rnd() * 12000), TEAMS[Math.floor(rnd() * 2)]))
    const cc = Array.from({ length: nc }, (_, i) => E(i + 1, CODES[Math.floor(rnd() * 3)], Math.floor(rnd() * 12000), TEAMS[Math.floor(rnd() * 2)]))
    const recs = Array.from({ length: no }, (_, i) => { const code = CODES[Math.floor(rnd() * 3)], t = Math.floor(rnd() * 12000)
      return OPT({ event_seq: `opt_${i}`, record_id: `r${i}`, anchor_event_code: code, anchor_video_time_ms: String(t), alt_answer_json: JSON.stringify({ event_code: code, team: TEAMS[Math.floor(rnd() * 2)], attrs: {}, video_time_ms: t }) }) })
    mm.sort((a, b) => Number(a.video_time_ms) - Number(b.video_time_ms)); cc.sort((a, b) => Number(a.video_time_ms) - Number(b.video_time_ms))
    const a = run(mm, cc), b = run(mm, cc, recs)
    const mand = r => J(r.detailRows.filter(x => x.model_event_code !== '').map(x => [x.model_event_code, x.model_video_time_ms, x.collector_event_code, x.collector_video_time_ms, x.verdict, x.error_weight]))
    const extrasA = a.detailRows.filter(x => x.verdict === 'extra_event').map(x => x.collector_video_time_ms + x.collector_event_code), extrasB = b.detailRows.filter(x => x.verdict === 'extra_event').map(x => x.collector_video_time_ms + x.collector_event_code)
    instances++; optionalMatchedTotal += b.optionalMatches.length
    // each optional match removes EXACTLY one extra (one error unit); nothing else may move
    if (mand(a) !== mand(b) || a.errorUnits - b.errorUnits !== b.optionalMatches.length || extrasA.length - extrasB.length !== b.optionalMatches.length || !extrasB.every(x => extrasA.includes(x)) || b.modelEventCount !== a.modelEventCount || J(a.verdictCounts) !== J({ ...b.verdictCounts, extra_event: b.verdictCounts.extra_event + b.optionalMatches.length })) bad++
  }
  ok(`(c) PROPERTY over ${instances} random instances (${optionalMatchedTotal} optional matches made): the mandatory pairs, verdicts, score and denominator are IDENTICAL with and without optional events; each optional match removes exactly one extra (one error unit) and nothing else moves`, bad === 0 && optionalMatchedTotal > 200, `${bad} instances differ; matched ${optionalMatchedTotal}`)
}

console.log('\norphans and bad records are ignored, and reported')
{
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'interception', 10100)]
  const moved = run(m, c, [REC({ anchor_video_time_ms: '9000' })])
  ok('the model event moved since the alternate was recorded: IGNORED (still a wrong_event) and reported with event_seq and the recorded code and time', row(moved, 'tackle').verdict === 'wrong_event' && moved.alternateWarnings.length === 1 && moved.alternateWarnings[0].event_seq === '1' && moved.alternateWarnings[0].recorded_event_code === 'tackle' && moved.alternateWarnings[0].recorded_video_time_ms === '9000', J(moved.alternateWarnings))
  const renum = run([E(7, 'tackle', 10000)], c, [REC()])
  ok('the model was renumbered (event_seq 1 no longer exists): ignored and reported, never attached to another event', row(renum, 'tackle').verdict === 'wrong_event' && /no event with this event_seq/.test(renum.alternateWarnings[0]?.reason || ''), J(renum.alternateWarnings))
  const bad = run(m, c, [REC({ alt_answer_json: '{not json' })])
  ok('unreadable JSON: ignored and reported, never a crash', row(bad, 'tackle').verdict === 'wrong_event' && /not valid JSON/.test(bad.alternateWarnings[0]?.reason || ''))
  ok('an ignored alternate does not change the fingerprint (it is as if it were not there)', moved.variantsFingerprint === '' && bad.variantsFingerprint === '')
  const retired = run(m, c, [REC(), REC({ record_id: 'alt_2', kind: 'retire', row_seq: '2', alt_added_at_iso: '2026-12-02T10:00:00Z', alt_answer_json: '' })])
  ok('a newer retire record removes it', row(retired, 'tackle').verdict === 'wrong_event' && retired.variantsFingerprint === '' && retired.alternateWarnings.length === 0)
  const newer = run(m, c, [REC(), REC({ record_id: 'alt_3', row_seq: '2', alt_added_at_iso: '2026-12-03T10:00:00Z', alt_answer_json: JSON.stringify({ event_code: 'clearance', team: 'home', attrs: {} }) })])
  ok('the HIGHEST row_seq wins: the alternate is now "clearance", so the interception is a wrong_event again', row(newer, 'tackle').verdict === 'wrong_event' && newer.alternateCount === 1)
}

console.log('\nthe order is the row_seq: not the row position, not the clock')
{
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'interception', 10100)]
  const RT = REC({ record_id: 'alt_9', kind: 'retire', row_seq: '2', alt_added_at_iso: '2019-01-01T00:00:00Z', alt_answer_json: '' })
  const behind = run(m, c, [REC(), RT])
  ok('a Remove with a higher row_seq removes the alternate even though its (wrong-clock) timestamp is years older', row(behind, 'tackle').verdict === 'wrong_event' && behind.variantsFingerprint === '' && behind.alternateCount === 0, J([row(behind, 'tackle').verdict, behind.alternateCount]))
  const sorted = run(m, c, [RT, REC()])
  ok('THE SORTED TAB: the retire row ABOVE the record it removes: the same result through the whole engine (verdict, score, fingerprint, count)', J(sorted) === J(behind) && row(sorted, 'tackle').verdict === 'wrong_event', row(sorted, 'tackle').verdict)
  const recs = [REC(), REC({ record_id: 'a2', kind: 'retire', row_seq: '2', alt_answer_json: '' }), REC({ record_id: 'a3', row_seq: '3', alt_answer_json: JSON.stringify({ event_code: 'clearance', team: 'home', attrs: {} }) }), OPT({ row_seq: '1' }), OPT({ record_id: 'alt_o2', event_seq: 'opt_bbbbbbbb', row_seq: '1', anchor_video_time_ms: '25000', alt_answer_json: JSON.stringify({ event_code: 'pass', team: 'home', attrs: {}, video_time_ms: 25000 }) })]
  const cc = [E(1, 'clearance', 10100), E(2, 'foul', 20100, 'away'), E(3, 'pass', 25100)]
  const base = J(run(m, cc, recs)); let diff = 0
  const perms = a => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p])))
  perms(recs).forEach(p => { if (J(run(m, cc, p)) !== base) diff++ })
  ok(`all ${perms(recs).length} orders of 5 records give a BYTE-IDENTICAL engine result (optional matches, warnings, fingerprint, every row)`, diff === 0 && run(m, cc, recs).alternateCount === 1 && run(m, cc, recs).optionalEventCount === 2, diff + ' orders differ')
  const noSeq = run(m, c, [REC({ row_seq: '' })])
  ok('a record with no row_seq is not used by the engine either: reported, and the result is as if it did not exist', row(noSeq, 'tackle').verdict === 'wrong_event' && noSeq.alternateWarnings.length === 1 && /row_seq/.test(noSeq.alternateWarnings[0].reason))
}

console.log('\nthe fingerprint')
{
  const m = [E(1, 'tackle', 10000)], c = [E(1, 'tackle', 10000)]
  const a = run(m, c, [REC()]).variantsFingerprint, b = run(m, c, [REC({ record_id: 'other_id', alt_added_by: 'someone@hudl.com' })]).variantsFingerprint
  ok('it is not blank when there is an alternate, and it ignores who added it and when (only the content counts)', a !== '' && a === b, a + ' ' + b)
  ok('a different alternate gives a different fingerprint', a !== run(m, c, [REC({ alt_answer_json: JSON.stringify({ event_code: 'clearance', team: 'home', attrs: {} }) })]).variantsFingerprint)
  const both = run(m, c, [REC(), OPT()]).variantsFingerprint, rev = run(m, c, [OPT(), REC()]).variantsFingerprint
  ok('record order does not matter', both === rev && both !== a)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
