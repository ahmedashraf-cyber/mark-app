/**
 * tagReplay.js: replay a Tag session's events through the collection rules. PURE: no React, no state, no network.
 * ============================================================================
 * Deleting an event must leave the session exactly as it would be had that event never been created. Patching state cannot promise that
 * (the old delete forgot the open states, the pair refs and the sequence counter). So the derived state is RECOMPUTED from the remaining events,
 * walking them in commit order through the same rules collection uses:
 *
 *   pairs           pair_id / pair_status / duration_ms / closesEventId. ONE pair per shot sequence: the Shot, every Shot (redirect) and
 *                   the closer (End shot, Block or Goal keeper) share the shot's pair_id and the final status; the closer carries the duration.
 *   open states     which Shot / Stoppage / Pressure is still open, and the pair refs the page keeps for the next closer
 *   teams           only where team_source says the app, not the collector, chose it: 'inherited' (End shot / Shot (redirect) / Pressure end /
 *                   End stoppage take the opener's team), 'inferred' (Goal keeper after a shot = the other team; a Reception after a
 *                   Pass-Block = the passer's team; in All events, the phase chain). 'manual' is NEVER touched.
 *   pass types      only where type_source is 'inferred'
 *   chain fields    passEnd / playPhase / playSide (All events)
 *   problems        reported, never "fixed": a closer with no opener ("no opener"), an event that is no longer allowed where it sits
 *                   (rule 7c), a Reception that no longer follows a Pass, a pass whose type changed
 *
 * A delete is applied DIFFERENTIALLY (replayDelete): the state is computed with and without the event, and only what the DELETE changed is
 * written. Values that merely differ from what today's rules would compute (older data) are never rewritten.
 * Events are never deleted, re-ordered or renumbered here. Sequence numbers are compacted at export.
 */
import { TAG_EVENT_BY_ID, inferPassType, PASS_TYPE_OPTIONS, SHOT_REDIRECT_TYPE } from './fieldExtras'
import { runChain, teamDecision, validTypes } from './phaseChain'
import { checkShotSequence, otherTeam } from './shotSequence'
import { receptionDecision } from './receptionRule'
import { inCommitOrder } from './tagRebuild'
import { normMode, MODE_ALL, MODE_PRESSURE_ROOM } from './tagModes'

const seqOf = e => Number(e?.event_seq) || 0
const msOf  = e => e?.video_time_ms != null ? Number(e.video_time_ms) : Math.round(Number(e?.videoTimeSec || 0) * 1000)
const labelOf = e => e?.eventLabel || TAG_EVENT_BY_ID[e?.eventId]?.label || String(e?.eventId || 'Event')
const passCode = t => (t && typeof t === 'object') ? (t.code || '') : (t || '')
/** Values are equal when they are both empty, or both the same text; a type object is its code. */
const norm = v => (v == null || v === '') ? '' : (typeof v === 'object' ? String(v.code ?? '') : String(v))
const same = (a, b) => norm(a) === norm(b)

/** The fields the replay is allowed to recompute. Nothing else on an event is ever touched. */
export const REPLAY_FIELDS = ['team', 'teamSource', 'type', 'typeSource', 'pair_id', 'pair_status', 'duration_ms', 'closesEventId', 'passEnd', 'playPhase', 'playSide']

const OPENERS = { shot: 'shot', stoppage: 'stoppage', pressure_start: 'pressure_start' }
const CLOSERS = { end_stoppage: 'stoppage', pressure_end: 'pressure_start' }

/**
 * One full pass over the events. Returns computed copies (never the inputs), the problems found, and the open states.
 * opts: { mode, sessionId, part }
 */
export function replayFull(input, opts = {}) {
  const mode = normMode(opts.mode)
  const part = Number(opts.part) || 1
  const sid8 = String(opts.sessionId || input?.[0]?.sessionId || '').slice(0, 8)
  const list = inCommitOrder(input || []).map(e => ({ ...e }))
  const autoTeam = new Set()
  let issues = []
  let open = { shot: null, stoppage: null, pressure_start: null }

  const issue = (e, kind, message) => issues.push({ id: e.id, eventId: e.eventId, kind, message })
  const mineTeam = () => { const ks = list.filter(e => e.eventId === 'half_start' && e.team); return ks.length ? ks[ks.length - 1].team : null }

  /** pairs, open states, closers, teams that follow from the pair, sequence problems. Idempotent for given teams. */
  function structure() {
    issues = []
    open = { shot: null, stoppage: null, pressure_start: null }
    autoTeam.clear()
    // A close made by Half end (the force-close): no answers, and Half end at the same moment. An End shot always has a required Outcome, so an
    // End shot with no answers can ONLY be a force-close, even if the Half end that made it is gone.
    const forcedClose = (e, i) => (e.groups || []).length === 0
      && (e.eventId === 'end_shot' || list.some((x, k) => k > i && x.eventId === 'half_end' && msOf(x) === msOf(e)))
    const finalize = (o, status) => { if (o) o.members.forEach(m => { m.pair_status = status }) }

    list.forEach((e, i) => {
      const id = e.eventId
      // (a Shot (redirect) with no open shot is reported once, as "no opener" below; not again as a sequence problem)
      if (mode !== MODE_PRESSURE_ROOM && !(id === 'shot_redirect' && !open.shot)) {
        const chk = checkShotSequence({ open: open.shot ? { team: open.shot.team } : null, eventId: id, label: labelOf(e) })
        if (!chk.ok) issue(e, 'sequence', chk.message)
      }
      if (mode === MODE_ALL && id === 'reception') {
        // the page judges "the event before" by VIDEO time (its list is time-sorted), so the replay does the same
        const d = receptionDecision(list.slice(0, i).sort((a, b) => (a.videoTimeSec || 0) - (b.videoTimeSec || 0)))
        if (!d.allowed) issue(e, 'reception', 'This Reception no longer follows a Pass (or a deflected Block of a Pass).')
        else if (d.viaBlock && d.team && e.teamSource === 'inferred') { e.team = d.team; autoTeam.add(e.id) }
      }

      if (OPENERS[id]) {
        const key = OPENERS[id]
        const pairId = e.pair_id || `${sid8}_${seqOf(e)}`
        e.pair_id = pairId; e.pair_status = 'incomplete'; e.closesEventId = null; e.duration_ms = null
        open[key] = { pairId, team: e.team || null, openMs: msOf(e), members: [e] }
        return
      }
      if (id === 'shot_redirect') {
        const o = open.shot
        if (o) {
          e.pair_id = o.pairId; e.pair_status = 'incomplete'; e.closesEventId = null; e.duration_ms = null
          if (o.team && (e.teamSource === 'inherited' || !e.teamSource)) { e.team = o.team; e.teamSource = 'inherited' }
          o.members.push(e)
        } else {
          e.pair_status = 'incomplete'; e.duration_ms = null
          issue(e, 'no_opener', 'No opener: there is no open Shot before this Shot (redirect).')
        }
        if (e.typeSource === 'inferred' || !e.typeSource) { e.type = { ...SHOT_REDIRECT_TYPE }; e.typeSource = 'inferred' }
        return
      }
      if (id === 'end_shot' || id === 'block' || id === 'goal_keeper') {
        const o = open.shot
        if (o) {
          if (id === 'end_shot' && e.teamSource === 'inherited' && o.team) e.team = o.team
          if (id === 'goal_keeper' && e.teamSource === 'inferred' && o.team) { e.team = otherTeam(o.team); autoTeam.add(e.id) }
          const forced = forcedClose(e, i)
          e.pair_id = o.pairId; e.closesEventId = 'shot'
          e.duration_ms = msOf(e) - o.openMs
          e.pair_status = forced ? 'incomplete' : 'complete'
          finalize(o, e.pair_status); e.pair_status = forced ? 'incomplete' : 'complete'
          open.shot = null
        } else if (id === 'end_shot' || e.closesEventId === 'shot') {
          e.pair_status = 'incomplete'; e.duration_ms = null
          issue(e, 'no_opener', `No opener: the Shot this ${labelOf(e)} closed is not in the session.`)
        }
        return
      }
      if (CLOSERS[id]) {
        const o = open[CLOSERS[id]]
        if (o) {
          if (e.teamSource === 'inherited' && o.team) e.team = o.team
          const forced = forcedClose(e, i)
          e.pair_id = o.pairId; e.closesEventId = CLOSERS[id]
          e.duration_ms = msOf(e) - o.openMs
          e.pair_status = forced ? 'incomplete' : 'complete'
          finalize(o, e.pair_status); e.pair_status = forced ? 'incomplete' : 'complete'
          open[CLOSERS[id]] = null
        } else {
          e.pair_status = 'incomplete'; e.duration_ms = null
          issue(e, 'no_opener', `No opener: the ${TAG_EVENT_BY_ID[CLOSERS[id]]?.label || 'opening event'} this ${labelOf(e)} closed is not in the session.`)
        }
        return
      }
      if (id === 'half_end') { Object.keys(open).forEach(k => { finalize(open[k], 'incomplete'); open[k] = null }) }
    })
  }

  /** All events: one correction to a chain-inferred team, or the derived chain fields once nothing needs correcting. true = something changed. */
  function chainStep() {
    const mine = mineTeam()
    if (!mine) return false
    const rel = t => !t ? null : (t === mine ? 'mine' : 'opponent')
    const abs = r => r === 'mine' ? mine : (mine === 'home' ? 'away' : 'home')
    const run = runChain(list.map(e => ({ code: e.eventId, team: rel(e.team), groups: e.groups || [], passType: passCode(e.type) })), { part })
    for (let i = 0; i < list.length; i++) {
      const e = list[i]
      if (e.teamSource !== 'inferred' || autoTeam.has(e.id)) continue
      const dec = teamDecision(run[i].phaseBefore, e.eventId)
      if (dec !== 'mine' && dec !== 'opponent') continue
      const t = abs(dec)
      if (t && t !== e.team) { e.team = t; return true }
    }
    list.forEach((e, i) => {
      const f = run[i].docEvent.fields
      const one = k => (f[k] && f[k].size) ? [...f[k]][0] : ''
      e.passEnd = one('pass-end')
      e.playPhase = e.eventId === 'foul_committed' ? one('phase') : ''
      e.playSide = e.eventId === 'block' ? one('side') : ''
    })
    return false
  }

  structure()
  if (mode === MODE_ALL) {
    for (let guard = 0; guard < 80; guard++) {
      if (!chainStep()) break
      structure()
    }
  }

  // inferred pass types, only where the type was inferred
  const mine = mode === MODE_ALL ? mineTeam() : null
  const run = mine ? runChain(list.map(e => ({ code: e.eventId, team: !e.team ? null : (e.team === mine ? 'mine' : 'opponent'), groups: e.groups || [], passType: passCode(e.type) })), { part }) : null
  list.forEach((e, i) => {
    if (e.eventId !== 'pass' || e.typeSource !== 'inferred') return
    let code = null
    if (run && e.team) {
      const v = validTypes(run[i].phaseBefore, 'pass', e.team === mine ? 'mine' : 'opponent', part, PASS_TYPE_OPTIONS.map(o => o.code))
      if (v.restricted && v.codes.length === 1) code = v.codes[0]
    }
    if (!code) {
      const before = list.slice(0, i).slice().sort((a, b) => (a.videoTimeSec || 0) - (b.videoTimeSec || 0))
      code = inferPassType(before, { team: null, certain: false }).type?.code || null
    }
    if (code && code !== passCode(e.type)) {
      const type = PASS_TYPE_OPTIONS.find(o => o.code === code)
      if (type) {
        e.type = { code: type.code, label: type.label, toggleKey: type.toggleKey }
        issue(e, 'type_changed', `This Pass's type was worked out again as ${type.label} after a deletion. Check its answers.`)
      }
    }
  })

  const openStates = {}, openPairs = {}
  Object.entries(open).forEach(([k, o]) => {
    if (!o) return
    const opener = o.members[0]
    openStates[k] = { team: o.team, videoTimeSec: Number(opener.videoTimeSec ?? msOf(opener) / 1000) }
    openPairs[k] = { pairId: o.pairId, openVideoTimeMs: o.openMs, eventSeq: seqOf(opener), docId: opener.id, memberIds: o.members.map(m => m.id) }
  })
  return { events: list, issues, openStates, openPairs, nextSeq: list.reduce((m, e) => Math.max(m, seqOf(e)), 0) }
}

/**
 * Delete one event and replay. Returns what changed BECAUSE of the delete:
 *   remaining   the events left (inputs, untouched except for `patches`)
 *   patches     { eventId: { field: newValue } }  only fields the deletion changed
 *   issues      problems the deletion CREATED (a problem that already existed is not repeated)
 *   resolved    problems that existed before and are gone now
 *   openStates, openPairs, nextSeq   the state to continue collecting from
 */
export function replayDelete(events, deleteId, opts = {}) {
  const before = replayFull(events, opts)
  const remaining = (events || []).filter(e => e.id !== deleteId)
  const after = replayFull(remaining, opts)
  const was = new Map(before.events.map(e => [e.id, e]))
  const stored = new Map((events || []).map(e => [e.id, e]))
  const patches = {}
  after.events.forEach(e => {
    const w = was.get(e.id), s = stored.get(e.id); if (!w || !s) return
    const p = {}
    // a field is written only when the DELETE changed it (differs from the same replay without the delete) AND it differs from what is stored
    REPLAY_FIELDS.forEach(f => { if (!same(e[f], w[f]) && !same(e[f], s[f])) p[f] = e[f] ?? null })
    if (Object.keys(p).length) patches[e.id] = p
  })
  const key = i => `${i.id}|${i.kind}`
  const oldKeys = new Set(before.issues.map(key)), newKeys = new Set(after.issues.map(key))
  return {
    remaining, patches,
    issues: after.issues.filter(i => !oldKeys.has(key(i))),
    resolved: before.issues.filter(i => !newKeys.has(key(i)) && i.id !== deleteId),
    all: after.issues,
    openStates: after.openStates, openPairs: after.openPairs, nextSeq: after.nextSeq,
  }
}

/** Apply the patches to events (returns new objects only for the ones that change). */
export function applyPatches(events, patches) {
  return (events || []).map(e => patches[e.id] ? { ...e, ...patches[e.id] } : e)
}
