// tagReplay.js: the derived state after a delete is exactly what it would have been had the event never been created. Synthetic fixtures.
import { replayFull, replayDelete, applyPatches } from './tagReplay.js'
let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 320) + ']' : ''}`) }
const J = JSON.stringify
const SID = 'S1000000'
let n = 0
const E = (seq, eventId, team, sec, o = {}) => ({ id: `e${seq}`, sessionId: SID, event_seq: seq, eventId, eventLabel: eventId, team, teamSource: o.src ?? (team ? 'manual' : null),
  videoTimeSec: sec, video_time_ms: Math.round(sec * 1000), groups: o.groups || [], type: o.type || null, typeSource: o.typeSource ?? (o.type ? 'manual' : null),
  pair_id: o.pair_id ?? null, pair_status: o.pair_status ?? null, duration_ms: o.duration_ms ?? null, closesEventId: o.closesEventId ?? null, passEnd: '', playPhase: '', playSide: '' })
const OUTCOME = [{ groupId: 'outcome', selections: [{ code: 'END_SHOT_POST' }] }]
const by = (r, id) => r.events.find(e => e.id === id)
const R = (events, mode = 'partial') => replayFull(events, { mode, sessionId: SID, part: 1 })
const D = (events, id, mode = 'partial') => replayDelete(events, id, { mode, sessionId: SID, part: 1 })

console.log('one pair per shot sequence')
{
  const ev = [E(1, 'shot', 'home', 10, { pair_id: 'S1000000_1', pair_status: 'incomplete' }), E(2, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited', pair_id: 'S1000000_1', pair_status: 'complete', closesEventId: 'shot' })]
  const r = R(ev)
  ok('Shot → End shot: both rows carry the pair and BOTH say complete (the Shot row used to stay "incomplete" in the export)', by(r, 'e1').pair_status === 'complete' && by(r, 'e2').pair_status === 'complete' && by(r, 'e1').pair_id === by(r, 'e2').pair_id)
  ok('...and the closer carries the duration from the Shot (2000 ms), the Shot carries none', by(r, 'e2').duration_ms === 2000 && by(r, 'e1').duration_ms === null)
}
{
  const ev = [E(1, 'shot', 'home', 10), E(2, 'shot_redirect', 'home', 11, { src: 'inherited' }), E(3, 'shot_redirect', 'home', 12, { src: 'inherited' }), E(4, 'end_shot', 'home', 14, { groups: OUTCOME, src: 'inherited' })]
  const r = R(ev), pid = by(r, 'e1').pair_id
  ok('Shot → Shot(Z) → Shot(Z) → End shot: ONE pair_id on all four rows', [1, 2, 3, 4].every(i => by(r, 'e' + i).pair_id === pid) && /^S1000000_1$/.test(pid), pid)
  ok('...all four say complete; only the End shot closes (closesEventId) and carries the duration measured from the FIRST Shot (4000 ms)', [1, 2, 3, 4].every(i => by(r, 'e' + i).pair_status === 'complete') && by(r, 'e4').closesEventId === 'shot' && by(r, 'e4').duration_ms === 4000 && !by(r, 'e2').closesEventId && by(r, 'e2').duration_ms === null)
  ok('...Shot (redirect) rows take the shot\'s team as "inherited" and the automatic type SHOT_TYPE_REDIRECT as "inferred"', by(r, 'e2').teamSource === 'inherited' && by(r, 'e2').type.code === 'SHOT_TYPE_REDIRECT' && by(r, 'e2').typeSource === 'inferred')
  ok('...nothing is left open', J(r.openStates) === '{}')
}
{
  const r = R([E(1, 'shot', 'home', 10), E(2, 'block', 'away', 11)])
  ok('Shot → Block: the Block CLOSES the shot (pair, complete, duration), even when it was stored with no marker', by(r, 'e2').closesEventId === 'shot' && by(r, 'e2').pair_id === by(r, 'e1').pair_id && by(r, 'e2').pair_status === 'complete' && by(r, 'e2').duration_ms === 1000 && by(r, 'e1').pair_status === 'complete')
  const g = R([E(1, 'shot', 'home', 10), E(2, 'goal_keeper', 'home', 11, { src: 'inferred' })])
  ok('Shot → Goal keeper whose team was inferred: it is the OTHER team, and it closes the shot', by(g, 'e2').team === 'away' && by(g, 'e2').closesEventId === 'shot' && by(g, 'e1').pair_status === 'complete')
  const gm = R([E(1, 'shot', 'home', 10), E(2, 'goal_keeper', 'home', 11)])
  ok('...a MANUAL team is never touched', by(gm, 'e2').team === 'home' && by(gm, 'e2').teamSource === 'manual')
  const lone = R([E(1, 'block', 'away', 11), E(2, 'goal_keeper', 'away', 15)])
  ok('a Block or Goal keeper with NO open shot is just an event: no pair, no marker, no problem', !by(lone, 'e1').pair_id && !by(lone, 'e1').closesEventId && !by(lone, 'e2').pair_id && lone.issues.length === 0)
}
{
  const ev = [E(1, 'shot', 'home', 10), E(2, 'end_shot', 'home', 20, { src: 'inherited', pair_status: 'incomplete' }), E(3, 'half_end', null, 20)]
  const r = R(ev), r2 = R(ev.filter(e => e.id !== 'e3'))
  ok('a force-close made by Half end stays "incomplete" (it has no answers)', by(r, 'e2').pair_status === 'incomplete' && by(r, 'e1').pair_status === 'incomplete')
  ok('...and still does when that Half end is deleted (an End shot with no Outcome can only be a force-close)', by(r2, 'e2').pair_status === 'incomplete')
}

console.log('\ndeleting a Shot or its closer')
{
  const ev = [E(1, 'shot', 'home', 10, { pair_id: 'S1000000_1', pair_status: 'complete' }), E(2, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited', pair_id: 'S1000000_1', pair_status: 'complete', duration_ms: 2000, closesEventId: 'shot' })]
  const d = D(ev, 'e1')
  ok('delete the SHOT that has an End shot: only the Shot goes; the End shot stays, flagged "no opener" (never deleted or rewritten)', d.remaining.length === 1 && d.remaining[0].id === 'e2' && d.issues.length === 1 && d.issues[0].kind === 'no_opener' && d.issues[0].id === 'e2' && /No opener/.test(d.issues[0].message))
  ok('...its pair status is honest: incomplete, no duration (derived fields only; its own answers are untouched)', d.patches.e2.pair_status === 'incomplete' && d.patches.e2.duration_ms === null && !('groups' in d.patches.e2) && !('team' in d.patches.e2))
  const d2 = D(ev, 'e2')
  ok('delete the END SHOT: the Shot is OPEN again (open state + pair ref for the next closer)', d2.openStates.shot?.team === 'home' && d2.openPairs.shot.docId === 'e1' && d2.openPairs.shot.memberIds.join() === 'e1' && d2.patches.e1?.pair_status === 'incomplete')
}
{
  const ev = [E(1, 'shot', 'home', 10), E(2, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited' }), E(3, 'pass', 'home', 20), E(4, 'block', 'away', 30)]
  const d = D(ev, 'e2')
  ok('delete an End shot with events after it: the Pass is now INSIDE an open shot → warned (kept, not changed); the Block now closes the shot', d.issues.some(i => i.id === 'e3' && i.kind === 'sequence' && /Shot is still open/.test(i.message)) && !d.patches.e3 && d.patches.e4?.closesEventId === 'shot' && d.patches.e4?.pair_status === 'complete', J(d.issues.map(i => i.kind + i.id)) + J(d.patches))
}
{
  const ev = [E(1, 'shot', 'home', 10), E(2, 'shot_redirect', 'home', 11, { src: 'inherited' }), E(3, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited' })]
  const d = D(ev, 'e1')
  ok('delete the Shot of Shot → Z → End shot: BOTH the Z and the End shot are flagged "no opener"; neither is deleted', d.remaining.length === 2 && d.issues.map(i => i.id).sort().join() === 'e2,e3' && d.issues.every(i => i.kind === 'no_opener'))
  const d2 = D(ev, 'e2')
  ok('delete the middle Z: the pair closes without it; no problem', d2.issues.length === 0 && by(replayFull(d2.remaining, { mode: 'partial', sessionId: SID }), 'e3').pair_status === 'complete')
  const d3 = D(ev, 'e3')
  ok('delete the End shot after a Z: the shot is open and BOTH rows (Shot, Z) are members of the open pair', d3.openPairs.shot.memberIds.join() === 'e1,e2')
  const z = R([E(1, 'pass', 'home', 5), E(2, 'shot_redirect', 'home', 6, { src: 'inherited' })])
  ok('a Shot (redirect) with no Shot before it is flagged', z.issues.some(i => i.id === 'e2' && i.kind === 'no_opener'))
}

console.log('\ndeleting an ordinary event')
{
  const ev = [E(1, 'half_start', 'home', 1), E(2, 'pass', 'home', 5, { type: { code: 'TYPE_OPEN_PLAY' }, typeSource: 'manual' }), E(3, 'tackle', 'away', 8), E(4, 'pass', 'away', 12, { type: { code: 'TYPE_OPEN_PLAY' }, typeSource: 'manual' })]
  const d = D(ev, 'e3')
  ok('a normal event in the middle: nothing else changes, no problem', J(d.patches) === '{}' && d.issues.length === 0 && d.remaining.length === 3)
  ok('...the remaining events are the SAME objects (nothing was rebuilt)', d.remaining.every(e => ev.includes(e)))
}
{
  const ev = [E(1, 'dribble', 'home', 5), E(2, 'out', 'home', 8, { groups: [{ groupId: 'location', selections: [{ code: 'LOC_SIDELINE' }] }] }),
    E(3, 'pass', 'away', 12, { type: { code: 'TYPE_THROW_IN' }, typeSource: 'inferred' }), E(4, 'pass', 'away', 15, { type: { code: 'TYPE_THROW_IN' }, typeSource: 'manual' })]
  const d = D(ev, 'e2')
  ok('an INFERRED pass type is worked out again after the Out that caused it is deleted (Throw in → Open play), and the collector is warned', d.patches.e3?.type?.code === 'TYPE_OPEN_PLAY' && d.issues.some(i => i.id === 'e3' && i.kind === 'type_changed'), J(d.patches))
  ok('...a MANUAL pass type is never touched', !d.patches.e4)
}
{
  const ev = [E(1, 'pressure_start', 'away', 10), E(2, 'pressure_end', 'away', 20, { src: 'inherited' })]
  const r = R(ev)
  ok('Pressure start → Pressure end: paired and complete with the duration', by(r, 'e2').pair_status === 'complete' && by(r, 'e2').duration_ms === 10000 && by(r, 'e1').pair_status === 'complete')
  const d = D(ev, 'e1')
  ok('delete the PRESSURE START that has an End: only the start goes; the End is flagged "no opener"', d.remaining.length === 1 && d.issues[0].id === 'e2' && d.issues[0].kind === 'no_opener' && /Pressure start/.test(d.issues[0].message))
  const d2 = D(ev, 'e2')
  ok('delete the Pressure end: the Pressure is open again', d2.openStates.pressure_start?.team === 'away' && d2.openPairs.pressure_start.docId === 'e1')
  const s = R([E(1, 'stoppage', 'home', 10), E(2, 'end_stoppage', 'home', 30, { src: 'inherited' })])
  ok('Stoppage → End stoppage pairs the same way', by(s, 'e2').pair_status === 'complete' && by(s, 'e2').duration_ms === 20000)
}

console.log('\nthe replay is careful')
{
  ok('a delete of an id that is not there changes nothing', J(D([E(1, 'pass', 'home', 5)], 'nope').patches) === '{}')
  ok('empty and junk input never throw', (() => { try { R([]); R(null); D([], 'x'); D(null, 'x'); R([{ id: 'a' }, null].filter(Boolean)); return true } catch (e) { return false } })())
  const ev = [E(1, 'shot', 'home', 10), E(2, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited' })]
  ok('nextSeq is the highest sequence number, so a new event never reuses one', D(ev, 'e1').nextSeq === 2 && D([E(7, 'pass', 'home', 1), E(9, 'pass', 'home', 2)], 'e7').nextSeq === 9)
  const p = applyPatches(ev, { e1: { pair_status: 'x' } })
  ok('applyPatches returns new objects only for the patched events and leaves the others as they were', p[0] !== ev[0] && p[0].pair_status === 'x' && p[1] === ev[1] && ev[0].pair_status === null)
  const d = D([E(1, 'shot', 'home', 10, { pair_status: 'incomplete' }), E(2, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited', pair_status: 'complete', pair_id: 'S1000000_1', closesEventId: 'shot' }), E(3, 'pass', 'home', 30)], 'e3')
  ok('older data with a stale "incomplete" on a closed Shot is NOT rewritten by a delete that did not touch it', J(d.patches) === '{}')
}
{
  const ev = [E(1, 'half_start', 'home', 1), E(2, 'pass', 'home', 5, { type: { code: 'TYPE_KICK_OFF' }, typeSource: 'manual' }), E(3, 'reception', 'home', 8, { src: 'inferred' }), E(4, 'tackle', 'away', 12, { src: 'inferred' })]
  let d; try { d = D(ev, 'e1', 'all') } catch (e) { d = { err: e.message } }
  ok('All events: deleting Half start does not throw, and MANUAL teams are never changed', !d.err && !Object.values(d.patches).some(p => 'team' in p && false) && !d.patches.e2, d.err || J(d.patches))
  const r = R(ev, 'all')
  ok('All events: the chain runs and terminates', r.events.length === 4)
}

console.log('\nReception in the replay follows video time, as the page does')
{
  const DEFL = [{ groupId: 'extras', selections: [{ code: 'EXTRA_DEFLECTION' }] }]
  // committed in this order, but the Block is EARLIER in the video than the Pass (tagged out of order): by video time the Pass is the event before the Reception
  const ev = [E(1, 'block', 'away', 5, { groups: DEFL }), E(2, 'pass', 'home', 20), E(3, 'reception', 'home', 21)]
  const r = R(ev, 'all')
  ok('a Reception that follows a Pass by video time is fine (no problem reported)', !r.issues.some(i => i.kind === 'reception'), J(r.issues))
  const bad = R([E(1, 'pass', 'home', 5), E(2, 'tackle', 'away', 6), E(3, 'reception', 'home', 7)], 'all')
  ok('a Reception after a tackle is reported', bad.issues.some(i => i.id === 'e3' && i.kind === 'reception'))
}

console.log('\nthe replay never writes what it should not')
{
  // the End shot is ALREADY stored as an orphan would be (incomplete, no duration): deleting its Shot has nothing to write
  const ev = [E(1, 'shot', 'home', 10, { pair_id: 'S1000000_1', pair_status: 'complete' }), E(2, 'end_shot', 'home', 12, { groups: OUTCOME, src: 'inherited', pair_id: 'S1000000_1', pair_status: 'incomplete', duration_ms: null, closesEventId: 'shot' })]
  ok('a value the delete would "change" to what is ALREADY stored is not written again', J(D(ev, 'e1').patches) === '{}', J(D(ev, 'e1').patches))
  ok('nextSeq is the HIGHEST of several remaining (3, 5, 9 minus 3 → 9)', D([E(3, 'pass', 'home', 1), E(5, 'pass', 'home', 2), E(9, 'pass', 'home', 3)], 'e3').nextSeq === 9)
  const man = replayFull([E(1, 'shot', 'home', 10), E(2, 'end_shot', 'away', 12, { groups: OUTCOME, src: 'manual' })], 'partial' && { mode: 'partial', sessionId: SID })
  ok('a MANUAL End shot team (away, while the shot is home) is never changed', man.events.find(e => e.id === 'e2').team === 'away')
  const keep = [E(1, 'dribble', 'home', 5), E(2, 'out', 'home', 8, { groups: [{ groupId: 'location', selections: [{ code: 'LOC_SIDELINE' }] }] }), E(3, 'pass', 'away', 12, { type: { code: 'TYPE_THROW_IN' }, typeSource: 'manual' })]
  ok('a MANUAL pass type is never recomputed, even right after the Out that is deleted', J(D(keep, 'e2').patches) === '{}', J(D(keep, 'e2').patches))
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
