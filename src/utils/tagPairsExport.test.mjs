// (1) the Model Editor's pair derivation with the new closers and Shot (redirect) rows, and (2) the export's compact event_seq. Synthetic fixtures.
import { deriveEventFields } from './modelAnswers.js'
import { buildEventRows } from './fieldSheetSync.js'
import { rebuildFromEvents } from './tagRebuild.js'
import { EVENT_COLUMNS } from '../config/fieldConfig.js'
let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 300) + ']' : ''}`) }
const J = JSON.stringify
const row = (code, ms, o = {}) => ({ event_code: code, video_time_ms: String(ms), pair_id: o.pair_id || '', duration_ms: o.duration_ms || '', team: o.team || 'home', team_source: 'manual' })

console.log('Model Editor: durations of a pair')
{
  const r = deriveEventFields([row('shot', 10000, { pair_id: 'P1' }), row('end_shot', 12000, { pair_id: 'P1' })])
  ok('an old pair (Shot + End shot): the duration is measured from the Shot, as it always was', r[1].duration_ms === '2000' && r[0].duration_ms === '')
  const z = deriveEventFields([row('shot', 10000, { pair_id: 'P1' }), row('shot_redirect', 11000, { pair_id: 'P1' }), row('shot_redirect', 12000, { pair_id: 'P1' }), row('end_shot', 14000, { pair_id: 'P1' })])
  ok('Shot → Z → Z → End shot: the End shot measures from the FIRST Shot (4000 ms), not from the last Z (2000 ms)', z[3].duration_ms === '4000', z[3].duration_ms)
  ok('...the Shot and the Z rows get no duration of their own', z[0].duration_ms === '' && z[1].duration_ms === '' && z[2].duration_ms === '')
  const b = deriveEventFields([row('shot', 10000, { pair_id: 'P2' }), row('block', 11500, { pair_id: 'P2' })])
  ok('Shot → Block that closed it (it carries the pair_id): the Block gets the duration (1500 ms)', b[1].duration_ms === '1500', b[1].duration_ms)
  const g = deriveEventFields([row('shot', 10000, { pair_id: 'P3' }), row('shot_redirect', 10500, { pair_id: 'P3' }), row('goal_keeper', 11200, { pair_id: 'P3' })])
  ok('Shot → Z → Goal keeper: 1200 ms from the first Shot', g[2].duration_ms === '1200', g[2].duration_ms)
  const lone = deriveEventFields([row('block', 5000), row('goal_keeper', 6000), row('end_shot', 7000)])
  ok('a Block or Goal keeper with NO pair_id is untouched; an End shot with no opener has a blank duration, as before', lone[0].duration_ms === '' && lone[1].duration_ms === '' && lone[2].duration_ms === '')
  const mv = deriveEventFields([row('shot', 10000, { pair_id: 'P1' }), row('shot_redirect', 11000, { pair_id: 'P1' }), row('end_shot', 20000, { pair_id: 'P1' })])
  ok('editing a time moves the duration: the Z is moved later, the End shot still measures from the Shot', mv[2].duration_ms === '10000')
  const ev = deriveEventFields([row('shot', 10000, { pair_id: 'P1' }), row('shot_redirect', 11000, { pair_id: 'P1' })])
  ok('event_id and label are derived for the new event from the registry (1140, "Shot (redirect)")', ev[1].event_id === '1140' && ev[1].event_label === 'Shot (redirect)', J([ev[1].event_id, ev[1].event_label]))
}

console.log('\nexport: event_seq is compact')
const seqCol = EVENT_COLUMNS.indexOf('event_seq'), pairCol = EVENT_COLUMNS.indexOf('pair_id'), codeCol = EVENT_COLUMNS.indexOf('event_code')
const ev = (seq, id, sec, o = {}) => ({ id: 'e' + seq + id, sessionId: 'S1000000', event_seq: seq, eventId: id, eventLabel: id, videoTimeSec: sec, video_time_ms: Math.round(sec * 1000), team: 'home', groups: [], pair_id: o.pair_id || null, pair_status: o.pair_status || null, closesEventId: o.closesEventId || null })
{
  const rows = buildEventRows([ev(1, 'half_start', 1), ev(2, 'pass', 2), ev(4, 'tackle', 4), ev(7, 'pass', 7)])
  ok('a deleted event (2 of 1,2,4,7 are gone: 3, 5, 6) leaves NO gap: 1, 2, 3, 4', rows.map(r => r[seqCol]).join() === '1,2,3,4', rows.map(r => r[seqCol]).join())
  const t = buildEventRows([ev(5, 'pass', 20), ev(3, 'pass', 10), ev(9, 'pass', 5)])
  ok('the numbers follow the order the events were TAGGED (their stored sequence), not their video time', t.sort((a, b) => a[seqCol] - b[seqCol]).map(r => r[codeCol] + '@' + r[EVENT_COLUMNS.indexOf('video_time_ms')]).join() === 'pass@10000,pass@20000,pass@5000')
  const d = buildEventRows([ev(1, 'pass', 1), ev(1, 'pass', 2), ev(2, 'pass', 3)])
  ok('a repeated sequence number (older sessions) comes out unique and compact', new Set(d.map(r => r[seqCol])).size === 3 && d.map(r => r[seqCol]).sort().join() === '1,2,3')
  const pp = buildEventRows([ev(3, 'shot', 10, { pair_id: 'S1000000_3', pair_status: 'complete' }), ev(9, 'end_shot', 12, { pair_id: 'S1000000_3', pair_status: 'complete', closesEventId: 'shot' })])
  ok('pair_id is only a link and is NOT renumbered (the opener was seq 3, it is now seq 1, the pair_id still says _3 on both rows)', pp.every(r => r[pairCol] === 'S1000000_3') && pp.map(r => r[seqCol]).join() === '1,2')
  ok('the End shot still carries its duration (2000 ms) after compaction', pp[1][EVENT_COLUMNS.indexOf('duration_ms')] === '2000')
  const old = buildEventRows([{ ...ev(1, 'pass', 1), event_seq: undefined }, { ...ev(2, 'pass', 2), event_seq: undefined }])
  ok('when ANY event has no event_seq (the oldest events) nothing is compacted: the old rule applies (position)', old.map(r => r[seqCol]).join() === '1,2')
  ok('no event is exported twice or dropped', buildEventRows([ev(1, 'pass', 1), ev(3, 'pass', 3), ev(6, 'pass', 6)]).length === 3)
}
console.log('\nreopening a saved half rebuilds the open shot sequence')
{
  const e = (seq, id, sec, o = {}) => ({ id: 'r' + seq, sessionId: 'S1000000', event_seq: seq, eventId: id, videoTimeSec: sec, video_time_ms: sec * 1000, team: 'home', pair_id: o.pair_id || null, closesEventId: o.closesEventId || null })
  const a = rebuildFromEvents([e(1, 'shot', 10, { pair_id: 'P' }), e(2, 'shot_redirect', 11, { pair_id: 'P' }), e(3, 'block', 12, { pair_id: 'P', closesEventId: 'shot' })])
  ok('Shot → Z → Block (a Block that closed the shot): NOTHING is open after reopening', J(a.openPairs) === '{}' && J(a.openStates) === '{}', J(a.openPairs))
  const b = rebuildFromEvents([e(1, 'shot', 10, { pair_id: 'P' }), e(2, 'shot_redirect', 11, { pair_id: 'P' })])
  ok('Shot → Z with no closer: the shot is open, and BOTH rows are members of the open pair', b.openPairs.shot?.pairId === 'P' && J(b.openPairs.shot.memberIds) === '["r1","r2"]' && b.openStates.shot?.team === 'home', J(b.openPairs))
  const c = rebuildFromEvents([e(1, 'shot', 10, { pair_id: 'P' }), e(2, 'goal_keeper', 11, { pair_id: 'P', closesEventId: 'shot' }), e(3, 'shot', 20, { pair_id: 'Q' }), e(4, 'shot_redirect', 21, { pair_id: 'Q' })])
  ok('a closed pair then a new open one: only the new one is open', c.openPairs.shot.pairId === 'Q' && J(c.openPairs.shot.memberIds) === '["r3","r4"]')
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
