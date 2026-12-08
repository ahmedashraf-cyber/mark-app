/**
 * compareEngine.js — pure symmetric comparison engine
 * ============================================================================
 * FIELD / Comparison only. No UI dependency. No Scout/Audit imports.
 *
 * compare(sessionA, eventsA, sessionB, eventsB, config)
 *   → { detailRows, verdictCounts, score, videoMatchStatus }
 *
 * Direction is an argument (config.modelSessionId), not an assumption.
 * The same function serves:
 *   - Scoring:   collector vs approved model answer
 *   - Consensus: two collector sessions (no model)
 *   - Agreement: any two sessions
 *
 * Algorithm: optimal assignment (Jonker-Volgenant, embedded below — no external dependency, keeps bundle clean).
 * Scope: when the model's scope_event_ids resolves to real event types, collector events of other types take no part in matching or scoring.
 *
 * Alignment key: time_from_half_start_ms when both sessions have it;
 *                falls back to video_time_ms.
 *
 * wrong_side: matched on event_code + timestamp first, team evaluated as attribute.
 * model_shape: carried into detail rows for analysis, never scored.
 */

import { toleranceFor, ERROR_VERDICTS, countErrors, computeScore } from '../config/comparisonConfig'
import { classifyEventModuleSplit, MODULES_SPLIT } from './defectTypes'
import { resolveScope } from './scopeResolve'
import { resolveAlternates, variantEvent, optionalEvent } from './modelAlternatesCore'

// ── Optimal assignment ────────────────────────────────────────────────────────
// Shortest-augmenting-path assignment with row/column potentials (Jonker-Volgenant / "Hungarian"). Two rules that the first
// version of this routine broke, and that every result here depends on:
//
//   1. THE SMALLER SIDE GOES ON THE ROWS. The algorithm gives every row a column, so it needs rows <= columns. The old code
//      transposed in the OPPOSITE direction (it put the larger side on the rows), so whenever the collector had more events
//      than the model (extras, or events of types the model does not cover) the surplus rows could not be placed and the
//      augmentation step displaced correct pairs: a model event came out "missing" and its same-code partner "extra", with
//      the damage starting where the rows outnumbered the columns. A pair of equal size was the only case that worked.
//
//   2. A FORBIDDEN PAIR (outside the tolerance) HAS A LARGE BUT FINITE COST, OUT_OF_TOLERANCE. It used to be 1e15, which the
//      routine also used as its own "infinity", so those entries leaked into the potentials, swamped the millisecond
//      differences that decide a pairing, and triggered an early exit. OUT_OF_TOLERANCE only has to exceed the cost of ANY
//      assignment of allowed pairs; the caller drops every pair that reaches it.
//
// cost: n x m matrix of FINITE numbers (a non-finite entry is treated as forbidden).
// Returns [rowIndex, colIndex] pairs of the original matrix, one per element of the smaller side (forbidden pairs included:
// the caller filters them).
export const OUT_OF_TOLERANCE = 1e12

export function solveAssignment(cost) {
  const n = cost.length
  if (n === 0) return []
  const m = cost[0].length
  if (m === 0) return []
  const flip = n > m                                                   // smaller side on the rows
  const at = flip ? (i, j) => cost[j][i] : (i, j) => cost[i][j]
  const R = flip ? m : n, K = flip ? n : m                             // R <= K
  const finite = x => (Number.isFinite(x) ? x : OUT_OF_TOLERANCE)

  const u = new Array(R + 1).fill(0), v = new Array(K + 1).fill(0)
  const p = new Array(K + 1).fill(0), way = new Array(K + 1).fill(0)   // p[j] = row assigned to column j (1-based, 0 = free)
  for (let i = 1; i <= R; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Array(K + 1).fill(Infinity), used = new Array(K + 1).fill(false)
    do {
      used[j0] = true
      const i0 = p[j0]
      let delta = Infinity, j1 = 0
      for (let j = 1; j <= K; j++) {
        if (used[j]) continue
        const cur = finite(at(i0 - 1, j - 1)) - u[i0] - v[j]
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0 }
        if (minv[j] < delta) { delta = minv[j]; j1 = j }
      }
      // Cannot happen with finite costs (every row can always reach a free column when rows <= columns). If it ever did, spinning
      // here would freeze the screen, so fail loudly instead.
      if (j1 === 0) throw new Error('solveAssignment: no column reachable (a cost was not a finite number)')
      for (let j = 0; j <= K; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta } else minv[j] -= delta }
      j0 = j1
    } while (p[j0] !== 0)
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1 } while (j0)       // augment along the path (always ends in a free column)
  }
  const out = []
  for (let j = 1; j <= K; j++) if (p[j] !== 0) out.push(flip ? [j - 1, p[j] - 1] : [p[j] - 1, j - 1])
  return out
}

/**
 * The three weights of the cost of a pair, scaled to the size of the problem so the ORDER of priorities holds at any size:
 *
 *   1. the number of pairs that can form        (a forbidden pair costs OUT: more than ANY assignment of allowed pairs)
 *   2. the fewest different-code pairs          (a different code costs CODE: more than the whole time budget of ANY assignment)
 *   3. the smallest total time difference       (the delta, in whole milliseconds)
 *   4. team, only to settle an EXACT tie        (TEAM per mismatch: all of them together stay below half a millisecond)
 *
 * Fixed weights (CODE 1e6, TEAM 0.1) were only right up to about 500 pairs. Beyond that, 1,200 pairs each 1 s off add up to more
 * than 1e6, so one different-code pair could be preferred to save time elsewhere; and 1,200 team mismatches at 0.1 add up to 120 ms,
 * so a team could override a real time difference. Deltas are whole milliseconds, which is what lets the team weight sit below 1.
 * (At several thousand pairs the team weight approaches the precision of a double and a tie may break either way. It still can
 * never override time.)
 *
 * pairs: how many pairs can form at most (the smaller side); maxTolMs: the largest tolerance in play.
 */
export function assignmentWeights(pairs, maxTolMs) {
  const k = Math.max(1, Math.floor(pairs) || 1)
  const tol = Math.max(0, Number(maxTolMs) || 0)
  const TEAM = 1 / (2 * (k + 1))
  const CODE = 2 * k * (tol + 1)
  const OUT = Math.max(OUT_OF_TOLERANCE, 100 * k * (CODE + tol + 1))
  return { TEAM, CODE, OUT }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
/** Does this event carry a usable time-from-half-start? */
function hasHalfStart(ev) {
  const raw = ev.time_from_half_start_ms
  if (raw === '' || raw === null || raw === undefined) return false
  const v = parseInt(raw)
  return !isNaN(v) && v >= 0
}

/**
 * Compact attribute summary for the detail table.
 *
 * Returns { short, full }. `short` strips the group prefix from each code —
 * SIDE_RIGHT becomes RIGHT — because the column header already says which side
 * it belongs to and the width is tight. `full` keeps group=value for the
 * tooltip, so nothing is hidden, only shortened.
 *
 * These land on the IN-MEMORY detail rows only. DETAIL_COLUMNS is untouched, so
 * the sheet writer ignores them and existing sheet data is unaffected.
 */
function attrSummary(ev) {
  if (!ev) return { short: '', full: '' }
  const shorts = [], fulls = []
  Object.keys(ev).filter(k => k.startsWith('attr_')).forEach(k => {
    const raw = String(ev[k] ?? '').trim()
    if (!raw) return
    const group = k.replace(/^attr_/, '')
    const vals = raw.split('|').map(x => x.trim()).filter(Boolean)
    shorts.push(vals.map(v => v.includes('_') ? v.slice(v.indexOf('_') + 1) : v).join('+'))
    fulls.push(group + '=' + vals.join('+'))
  })
  return { short: shorts.join(', '), full: fulls.join('  ·  ') }
}

/**
 * Pick ONE time origin for the whole comparison, used by both sides.
 *
 * Time from half start is preferred — half start is tagged at roughly the same
 * moment in both sessions, so it cancels out any difference in how much
 * pre-kickoff footage each video contains.
 *
 * But it is only usable when BOTH sides have it. Previously each event chose
 * its own origin and fell back to video_time_ms independently, with no check
 * that the two agreed — so a model measured from kickoff was compared against
 * a collector measured from video start. With six minutes of warm-up in the
 * file that is a 360,000 ms gap on every pair, far past any tolerance, and the
 * entire run collapses to missing + extra with nothing aligned.
 *
 * The detail rows render video_time_ms, which is why the timestamps looked
 * 84 ms apart on screen while the matcher saw minutes.
 */
function chooseTimeSource(modelEvents, collEvents) {
  const modelHas = modelEvents.length > 0 && modelEvents.every(hasHalfStart)
  const collHas  = collEvents.length  > 0 && collEvents.every(hasHalfStart)
  if (modelHas && collHas) return 'half_start'
  return 'video_time'
}

function alignTimeWith(ev, source) {
  if (source === 'half_start' && hasHalfStart(ev)) {
    return { ms: parseInt(ev.time_from_half_start_ms), source: 'half_start' }
  }
  const v = parseInt(ev.video_time_ms || 0)
  return { ms: isNaN(v) ? 0 : v, source: 'video_time' }
}

function videoMatchStatus(sessA, sessB) {
  const sizeA = sessA.video_size_bytes, sizeB = sessB.video_size_bytes
  const durA  = sessA.video_duration_ms,  durB  = sessB.video_duration_ms

  if (!sizeA || !sizeB || !durA || !durB) return 'unknown'

  const durDiff  = Math.abs(parseInt(durA) - parseInt(durB))
  const sizeDiff = Math.abs(parseInt(sizeA) - parseInt(sizeB))

  if (durDiff > 5000) return 'duration_mismatch'   // >5s different cut
  if (sizeDiff > 0)   return 'size_mismatch'        // re-encode
  return 'ok'
}

/** What the page needs to show about an alternate on a row. These keys are NOT in DETAIL_COLUMNS, so they are never written to the sheet. */
const altInfo = a => ({
  has_alternate: true, alt_event_seq: a.event_seq, alt_event_code: a.event_code, alt_team: a.team,
  alt_attrs: attrSummary({ ...a.attrs }).short, alt_attrs_full: attrSummary({ ...a.attrs }).full,
  alt_added_by: a.added_by || '', alt_added_at_iso: a.added_at || '',
})

/** Mildness of a verdict, used only to choose between a model event's PRIMARY and ALTERNATE answer. */
const VERDICT_RANK = { correct: 0, wrong_side: 1, missing_extra: 2, wrong_extra: 3, wrong_timestamp: 4, wrong_event: 5 }

function classifyPair(mEv, cEv, delta, tol) {
  // ── Attribute comparison ──────────────────────────────────────────────
  // This used to be wrapped in:
  //     if (mEv.groups || mEv.attr_extras || mEv.attr_outcome)
  // `groups` is not a field on a sheet row at all, so the gate only opened
  // when the model happened to populate extras or outcome. A separation_duel
  // carries attr_direction and nothing else, so the whole block was skipped
  // and attrs_differed came out empty — which is why wrong_extra was 0 on
  // every run ever recorded.
  //
  // There is no reason to gate it: the per-column check below already skips
  // any attribute the model left blank.
  const attrsDiffered = []
  const attrCols = Object.keys(mEv).filter(k => k.startsWith('attr_'))
  let attrVerdict = null
  for (const col of attrCols) {
    const mVal = String(mEv[col] ?? '').trim()
    const cVal = String(cEv[col] ?? '').trim()
    // Model blank means the model did not specify it, so it is not assessed.
    // A collector value there is extra detail, not an error.
    if (mVal === '') continue
    // Multi-select values are pipe-joined; order must not matter.
    const mSet = mVal.split('|').map(x => x.trim()).filter(Boolean).sort().join('|')
    const cSet = cVal.split('|').map(x => x.trim()).filter(Boolean).sort().join('|')
    if (mSet === cSet) continue
    attrsDiffered.push(col.replace('attr_', ''))
    // wrong_extra outranks missing_extra: a wrong value is worse than an
    // absent one, so one wrong value sets the verdict for the pair.
    if (cSet === '') { if (attrVerdict === null) attrVerdict = 'missing_extra' }
    else attrVerdict = 'wrong_extra'
  }

  // ── Verdict, most severe first ────────────────────────────────────────
  //   wrong_side > wrong_timestamp > wrong_extra > missing_extra > correct
  // One row per pair; attrs_differed lists every attribute that differs, so
  // nothing is lost by reporting a single verdict.
  const codeDiffers = cEv.event_code !== mEv.event_code
  const teamDiffers  = !!(mEv.team && cEv.team && mEv.team !== cEv.team)
  const timeDrifted  = delta > tol * 0.5 && delta <= tol

  // ── Verdict, most severe first ────────────────────────────────────────
  //   wrong_event > wrong_timestamp > wrong_extra/missing_extra > wrong_side
  //
  // NOTE ON ORDER — this departs from the hierarchy as written, deliberately.
  // wrong_side is no longer scored, so placing it ABOVE the attribute faults
  // would let it erase them: get the team wrong and your three wrong
  // attributes would vanish from the score with it. Scored faults therefore
  // outrank the unscored one, and wrong_side becomes the verdict only when
  // nothing scoreable is wrong. Nothing is lost either way, because every
  // fault is listed in attrs_differed regardless of which one names the row.
  let verdict = 'correct'
  if (codeDiffers)        verdict = 'wrong_event'
  else if (timeDrifted)   verdict = 'wrong_timestamp'
  else if (attrVerdict)   verdict = attrVerdict
  else if (teamDiffers)   verdict = 'wrong_side'

  // Faults that did not win the verdict are still recorded, so a feedback
  // session can see everything that was wrong with one event.
  if (codeDiffers && verdict !== 'wrong_event') attrsDiffered.unshift('event_code')
  if (teamDiffers && verdict !== 'wrong_side')  attrsDiffered.push('team')

  // ── How many errors this one pair represents ──────────────────────────
  // An attribute fault costs ONE ERROR PER ATTRIBUTE, so an event with three
  // wrong attributes is three errors, not one. Team and timestamp faults cost
  // one each, because there is only one of each to get wrong.
  //
  // The pair still produces ONE detail row carrying the most severe verdict,
  // with every difference listed in attrs_differed — the weight is what the
  // score uses, the row is what you read.
  //
  // When the verdict is wrong_side or wrong_timestamp the attribute
  // differences are recorded but NOT charged: the pair is already counted
  // once for the more severe fault, and charging both would mean a single
  // mis-set team costs more than the team error itself.
  // wrong_side carries weight 0: recorded for feedback, never scored. A
  // collector who tagged the right event at the right moment with the right
  // detail but picked the wrong team made a metadata slip, not a collection
  // error.
  const errorWeight =
    (verdict === 'correct' || verdict === 'wrong_side') ? 0
    : (verdict === 'wrong_extra' || verdict === 'missing_extra')
      // one error per differing attribute; event_code and team entries in
      // attrsDiffered are annotations, not attribute faults, so they are
      // excluded from the count
      ? Math.max(1, attrsDiffered.filter(a => a !== 'event_code' && a !== 'team').length)
      : 1
  return { verdict, attrsDiffered, errorWeight }
}

// ── Main engine ───────────────────────────────────────────────────────────────
/**
 * compare(sessA, eventsA, sessB, eventsB, config)
 *
 * config: {
 *   modelSessionId: string,   // which session is "model" (direction argument)
 *   runId: string,
 * }
 *
 * Events are plain objects with fields matching EVENT_COLUMNS.
 * Returns: { detailRows, verdictCounts, score, moduleStats, videoMatchStatus, modelEventCount, collectorEventCount }
 */
export function compare(sessA, eventsA, sessB, eventsB, config) {
  const { modelSessionId, runId } = config

  // Identify model vs collector — normalise both sides
  const sidA = sessA.session_id || sessA.sessionId || ''
  const sidB = sessB.session_id || sessB.sessionId || ''
  if (!modelSessionId) throw new Error('compare(): config.modelSessionId is required')
  if (sidA !== modelSessionId && sidB !== modelSessionId)
    throw new Error(`compare(): modelSessionId "${modelSessionId}" matches neither sessA ("${sidA}") nor sessB ("${sidB}")`)

  const isAModel      = sidA === modelSessionId
  const modelSess     = isAModel ? sessA : sessB
  const collectorSess = isAModel ? sessB : sessA
  let   modelEvents   = isAModel ? [...eventsA] : [...eventsB]
  let   collEvents    = isAModel ? [...eventsB] : [...eventsA]

  // ── Alternate answers ─────────────────────────────────────────────────────
  // config.alternateRecords: the raw rows of the model_alternates tab (absent for every caller that does not use the feature, and for
  // every model without records: then NOTHING below changes). resolveAlternates keeps only this model's newest, valid, still-anchored
  // records and reports the rest as warnings.
  const alt = Array.isArray(config.alternateRecords) && config.alternateRecords.length
    ? resolveAlternates(config.alternateRecords, modelEvents, modelSess.session_id) : null
  const hasAlt = !!(alt && (alt.byEventSeq.size || alt.optionals.length))
  const altOf = ev => (hasAlt ? alt.byEventSeq.get(String(ev.event_seq ?? '').trim()) || null : null)

  // ── Scope ─────────────────────────────────────────────────────────────────
  // A model can cover some event TYPES. The sheet's scope value is not always a list of types ("Duels", "TagOnce", a label such as
  // "Pressure start"): resolveScope turns it into a filter ONLY when every part of it is a real event type, otherwise there is NO
  // filter and a warning for the page. A collector event of a type outside a real filter is not matched (so it cannot steal a pairing
  // or be paired as a wrong_event) and is not an extra (so it costs nothing); it is returned in outOfScope for the page and never
  // becomes a detail row, so nothing new reaches the sheet.
  // One safeguard on top: a type the MODEL itself contains is never out of scope, whatever the declared scope says. Without it a
  // scope that omits a type the model really tags would call every collector event of that type out of scope and every model
  // event of it missing.
  const allCollectorEventCount = collEvents.length
  const scope = resolveScope(modelSess.scope_event_ids)
  const scopeIds = scope.mode === 'codes' ? scope.codes : []
  const altCodes = hasAlt ? [...alt.byEventSeq.values(), ...alt.optionals].map(a => a.event_code) : []
  const inScope = new Set([...scopeIds, ...modelEvents.map(e => e.event_code), ...altCodes])
  const outOfScope = scope.mode === 'codes' ? collEvents.filter(e => !inScope.has(e.event_code)) : []
  if (outOfScope.length) collEvents = collEvents.filter(e => inScope.has(e.event_code))

  // ── Stage 3: Align (optimal assignment) ───────────────────────────────────
  // Weights scaled to this problem's size (see assignmentWeights); OUT is finite on purpose: see solveAssignment
  const W   = assignmentWeights(Math.min(modelEvents.length, collEvents.length), modelEvents.reduce((mx, e) => Math.max(mx, toleranceFor(e.event_code)), 0))
  const OUT = W.OUT

  // ONE origin for both sides, decided once. Deciding per event — and never
  // checking the two agreed — is what collapsed whole runs to missing+extra.
  const timeSource = chooseTimeSource(modelEvents, collEvents)
  const alignTime  = ev => alignTimeWith(ev, timeSource)

  // The alternate version of each model event (null when it has none)
  const altEv = modelEvents.map(m => { const a = altOf(m); return a ? variantEvent(m, a) : null })

  // Build cost matrix: rows = model events, cols = collector events
  const costs = modelEvents.map((mEv, mi) => {
    const tol = toleranceFor(mEv.event_code)
    const mT  = alignTime(mEv)
    return collEvents.map(cEv => {
      // ALIGNMENT CRITERIA: TIMESTAMP ONLY.
      //
      // Neither event_code nor team gates a pair. Alignment answers one
      // question — "did both sides record something at this moment?" — and
      // everything about WHAT happened is judged afterwards. So a tackle logged
      // as a positioning_duel at the same instant is one wrong_event, not one
      // missing plus one extra.
      const cT    = alignTime(cEv)
      const delta = Math.abs(mT.ms - cT.ms)
      if (delta > tol) return OUT

      // Cost ordering matters. W.CODE exceeds the time budget of ANY assignment
      // (not just the largest single delta), so a same-code candidate ALWAYS
      // beats a different-code one however much closer, or however much total
      // time, the latter saves. Without that, a mis-coded event 50ms away would
      // steal the pairing from the correct code 1.5s away and manufacture a
      // missing+extra out of a clean match.
      let codeCost = (cEv.event_code === mEv.event_code) ? 0 : W.CODE
      // Team only settles an EXACT tie in time: all the nudges together stay
      // below half a millisecond (assignmentWeights), so it can never outweigh
      // a real time difference, however many events there are.
      let teamBonus = (mEv.team === cEv.team) ? 0 : W.TEAM
      const aV = altEv[mi]
      if (aV) {
        // the cheaper of the two accepted answers: a collector who tagged the ALTERNATE's event code at this moment is a same-code
        // candidate, not a wrong_event. Same time, same tolerance: only code and team can differ.
        const c2 = (cEv.event_code === aV.event_code) ? 0 : W.CODE, t2 = (aV.team === cEv.team) ? 0 : W.TEAM
        if (c2 + t2 < codeCost + teamBonus) { codeCost = c2; teamBonus = t2 }
      }
      return codeCost + delta + teamBonus
    })
  })

  const assignments = modelEvents.length > 0 && collEvents.length > 0
    ? solveAssignment(costs)
    : []

  // Drop every pair that was only forced together (outside the tolerance)
  const validPairs = assignments.filter(([mi, ci]) => costs[mi]?.[ci] < OUT)

  const matchedModelIdxs     = new Set(validPairs.map(([mi]) => mi))
  const matchedCollectorIdxs = new Set(validPairs.map(([,ci]) => ci))

  // ── Stage 3b: optional events — a SECOND, separate alignment ──────────────────────────────────────────────────────────
  // Optional events are aligned only against the collector events the mandatory alignment LEFT OVER, and only on the same event code
  // within tolerance. They are not in the first alignment at all, so they cannot take a mandatory event's partner, and they cannot push
  // one onto a worse partner either: the mandatory pairs above are final before an optional event is looked at.
  const optionalTaken = new Set(), optionalMatches = [], optionalUnused = [], optionalWarnings = []
  const optSummary = o => ({ event_seq: o.event_seq, event_code: o.event_code, team: o.team, video_time_ms: String(o.video_time_ms),
    attrs: attrSummary({ ...o.attrs }).short, attrs_full: attrSummary({ ...o.attrs }).full, added_by: o.added_by || '', added_at_iso: o.added_at || '',
    from_collector_session_id: o.from_collector_session_id || '' })
  if (hasAlt && alt.optionals.length) {
    const left = []; collEvents.forEach((_, ci) => { if (!matchedCollectorIdxs.has(ci)) left.push(ci) })
    const usable = []
    for (const o of alt.optionals) {
      const oEv = optionalEvent(o)
      if (timeSource === 'half_start' && !hasHalfStart(oEv)) {
        optionalWarnings.push({ record_id: o.record_id, event_seq: o.event_seq, kind: 'optional',
          reason: 'this optional event has no time from half start, so it cannot be aligned with these two sessions',
          recorded_event_code: o.event_code, recorded_video_time_ms: String(o.video_time_ms) })
        continue
      }
      usable.push({ o, oEv })
    }
    const taken = new Set()
    if (usable.length && left.length) {
      const W2 = assignmentWeights(Math.min(usable.length, left.length), usable.reduce((mx, u) => Math.max(mx, toleranceFor(u.oEv.event_code)), 0))
      const costs2 = usable.map(({ oEv }) => {
        const tol = toleranceFor(oEv.event_code), oT = alignTime(oEv)
        return left.map(ci => {
          const cEv = collEvents[ci]
          if (cEv.event_code !== oEv.event_code) return W2.OUT
          const delta = Math.abs(oT.ms - alignTime(cEv).ms)
          if (delta > tol) return W2.OUT
          return delta + ((oEv.team === cEv.team) ? 0 : W2.TEAM)
        })
      })
      for (const [r, c] of solveAssignment(costs2)) {
        if (!(costs2[r][c] < W2.OUT)) continue
        const { o, oEv } = usable[r], ci = left[c], cEv = collEvents[ci]
        const delta = Math.abs(alignTime(oEv).ms - alignTime(cEv).ms)
        // never charged: this only LISTS how the collector's event differs from the optional one
        const diff = classifyPair(oEv, cEv, delta, toleranceFor(oEv.event_code))
        optionalTaken.add(ci); taken.add(r)
        optionalMatches.push({ ...optSummary(o), collector_event_code: cEv.event_code, collector_team: cEv.team || '',
          collector_attrs: attrSummary(cEv).short, collector_attrs_full: attrSummary(cEv).full,
          collector_video_time_ms: cEv.video_time_ms || '', delta_ms: String(delta), attrs_differed: diff.attrsDiffered.slice() })
      }
    }
    usable.forEach(({ o }, r) => { if (!taken.has(r)) optionalUnused.push(optSummary(o)) })
  }

  // ── Stage 4: Classify ─────────────────────────────────────────────────────
  const detailRows = []
  let errorUnits = 0
  const verdictCounts = {
    correct:0, missing_event:0, extra_event:0,
    wrong_side:0, wrong_timestamp:0, wrong_extra:0, missing_extra:0, not_needed_extra:0,
  }

  // Matched pairs
  for (const [mi, ci] of validPairs) {
    const mEv = modelEvents[mi]
    const cEv = collEvents[ci]
    const mT  = alignTime(mEv)
    const cT  = alignTime(cEv)
    const delta = Math.abs(mT.ms - cT.ms)
    const tol   = toleranceFor(mEv.event_code)

    // The verdict, the attribute faults and the error weight of ONE pair live in classifyPair (unchanged logic, moved so a model event
    // that has an alternate answer can be judged against both variants). A model event WITHOUT an alternate takes exactly the path it always did.
    let cls = classifyPair(mEv, cEv, delta, tol)
    let variant = 'primary'
    const aEv = altEv[mi]
    if (aEv) {
      // The alternate shares the primary's timestamp and tolerance, so the time drift is identical for both variants; they can only
      // differ in event code, attributes and team. Best = fewest error units, then the mildest verdict, then the primary on a tie.
      const c2 = classifyPair(aEv, cEv, delta, tol)
      if (c2.errorWeight < cls.errorWeight || (c2.errorWeight === cls.errorWeight && VERDICT_RANK[c2.verdict] < VERDICT_RANK[cls.verdict])) { cls = c2; variant = 'alternate' }
    }
    const { verdict, attrsDiffered, errorWeight } = cls

    // OCCURRENCES here — one per pair — so the score card reports what actually
    // happened. Conflating this with the score's error units was a mistake:
    // wrong_side has weight 0, so it stopped appearing on the card at all, and
    // an event with three wrong attributes showed as three wrong_extra events
    // rather than one event with three faults.
    verdictCounts[verdict] = (verdictCounts[verdict] || 0) + 1
    // Error UNITS accumulate separately: per attribute for attribute faults,
    // zero for wrong_side, one for everything else.
    errorUnits += errorWeight

    detailRows.push({
      run_id:                runId,
      model_session_id:      modelSess.session_id,
      collector_session_id:  collectorSess.session_id,
      match_id:              modelSess.match_id || '',
      half:                  modelSess.half     || '',
      collector_hr_code:     collectorSess.collector_hr_code || '',
      event_code:            mEv.event_code,
      // separate sides, so the table can show and compare them independently
      model_event_code:      mEv.event_code,
      collector_event_code:  cEv.event_code,
      model_attrs:           attrSummary(mEv).short,
      model_attrs_full:      attrSummary(mEv).full,
      collector_attrs:       attrSummary(cEv).short,
      collector_attrs_full:  attrSummary(cEv).full,
      verdict,
      model_video_time_ms:   mEv.video_time_ms    || '',
      collector_video_time_ms: cEv.video_time_ms  || '',
      delta_ms:              String(delta),
      model_team:            mEv.team || '',
      collector_team:        cEv.team || '',
      model_shape:           mEv.model_shape || '',
      attrs_differed:        attrsDiffered.join('|'),
      error_weight:          String(errorWeight),
      override_verdict: '', override_by: '', override_at_iso: '', resolution_status: '',
      matched_variant:       variant,                              // 'primary' | 'alternate' (written to the sheet)
      model_event_seq: String(mEv.event_seq ?? ''), collector_event_seq: String(cEv.event_seq ?? ''),   // page only: which events this row is about
      ...(altOf(mEv) ? altInfo(altOf(mEv)) : {}),                  // page only
    })
  }

  // Unmatched model events → missing
  for (let mi = 0; mi < modelEvents.length; mi++) {
    if (matchedModelIdxs.has(mi)) continue
    const mEv = modelEvents[mi]
    verdictCounts.missing_event++
    errorUnits += 1   // one missing event is one error
    detailRows.push({
      run_id: runId, model_session_id: modelSess.session_id,
      collector_session_id: collectorSess.session_id,
      match_id: modelSess.match_id || '', half: modelSess.half || '',
      collector_hr_code: collectorSess.collector_hr_code || '',
      event_code: mEv.event_code, verdict: 'missing_event',
      model_event_code: mEv.event_code, collector_event_code: '',
      model_attrs: attrSummary(mEv).short, model_attrs_full: attrSummary(mEv).full,
      collector_attrs: '', collector_attrs_full: '',
      model_video_time_ms: mEv.video_time_ms || '', collector_video_time_ms: '',
      delta_ms: '', model_team: mEv.team || '', collector_team: '',
      error_weight: '1',   // one missing event is one error
      model_shape: mEv.model_shape || '', attrs_differed: '',
      override_verdict: '', override_by: '', override_at_iso: '', resolution_status: '',
      matched_variant: '', model_event_seq: String(mEv.event_seq ?? ''), ...(altOf(mEv) ? altInfo(altOf(mEv)) : {}),
    })
  }

  // Unmatched collector events → extra
  for (let ci = 0; ci < collEvents.length; ci++) {
    if (matchedCollectorIdxs.has(ci) || optionalTaken.has(ci)) continue
    const cEv = collEvents[ci]
    verdictCounts.extra_event++
    errorUnits += 1   // one extra event is one error
    detailRows.push({
      run_id: runId, model_session_id: modelSess.session_id,
      collector_session_id: collectorSess.session_id,
      match_id: modelSess.match_id || '', half: modelSess.half || '',
      collector_hr_code: collectorSess.collector_hr_code || '',
      event_code: cEv.event_code, verdict: 'extra_event',
      model_event_code: '', collector_event_code: cEv.event_code,
      model_attrs: '', model_attrs_full: '',
      collector_attrs: attrSummary(cEv).short, collector_attrs_full: attrSummary(cEv).full,
      model_video_time_ms: '', collector_video_time_ms: cEv.video_time_ms || '',
      delta_ms: '', model_team: '', collector_team: cEv.team || '',
      error_weight: '1',   // one extra event is one error
      model_shape: '', attrs_differed: '',
      override_verdict: '', override_by: '', override_at_iso: '', resolution_status: '',
      matched_variant: '', collector_event_seq: String(cEv.event_seq ?? ''),
    })
  }

  // Sort detail rows: model_video_time_ms asc, then collector_video_time_ms asc
  detailRows.sort((a, b) => {
    const aMs = parseInt(a.model_video_time_ms || a.collector_video_time_ms || 0)
    const bMs = parseInt(b.model_video_time_ms || b.collector_video_time_ms || 0)
    return aMs - bMs
  })

  // ── Stage 5: Score ────────────────────────────────────────────────────────
  // score = 100 - errors/modelEvents. The denominator is the model answer's
  // event count, never correct+errors — the old formula let a collector's
  // extras enlarge their own denominator and soften the penalty.
  const correct = verdictCounts.correct
  // errorUnits already excludes wrong_side (weight 0) and counts attribute
  // faults per attribute, so it is the figure the formula needs. countErrors on
  // the occurrence counts would charge one per event and re-include wrong_side.
  const errors  = errorUnits
  const score   = computeScore(errors, modelEvents.length)

  // ── Stage 6: Module breakdown ─────────────────────────────────────────────
  // Every detail row is stamped with its module and then tallied. Classifying
  // the ROWS rather than the model events separately is what makes the numbers
  // reconcile: each row is counted exactly once, so summing correct across
  // modules necessarily equals the overall correct count.
  //
  // extra_event rows are the one asymmetry — the collector tagged something the
  // model does not have, so they are errors in the numerator but contribute no
  // model event to the denominator. That is deliberate: extras must not inflate
  // what the collector was expected to tag.
  detailRows.forEach(r => { r.event_module = classifyEventModuleSplit(r.event_code) })

  const moduleStats = {}
  MODULES_SPLIT.forEach(mod => { moduleStats[mod] = { correct: 0, errors: 0, events: 0 } })
  detailRows.forEach(r => {
    const st = moduleStats[r.event_module]
    if (!st) return
    // error_weight is 1 for everything except an attribute fault, where it is
    // the number of attributes that differ. Using it here keeps the module
    // error counts in step with the overall count.
    const w = Number(r.error_weight || 1)
    if (r.verdict === 'correct') { st.correct++; st.events++ }
    else if (r.verdict === 'extra_event') { st.errors += w }   // no model event behind it
    else { st.errors += w; st.events++ }
  })
  MODULES_SPLIT.forEach(mod => {
    const st = moduleStats[mod]
    // Same formula as Overall, so the two agree when the model answer covers a
    // single module. st.events IS the model event count for this module:
    // correct and non-extra errors each have a model event behind them, extras
    // do not and are excluded from it by the tally above.
    // events === 0 means the model covers nothing here, so the score is
    // unknown, NOT zero — null becomes '' in the sheet and "no data" in the UI.
    st.score = computeScore(st.errors, st.events)
  })

  return {
    detailRows,
    verdictCounts,
    errorUnits,
    score,
    moduleStats,
    videoMatchStatus: videoMatchStatus(modelSess, collectorSess),
    modelEventCount:     modelEvents.length,
    collectorEventCount: allCollectorEventCount,          // everything the collector tagged
    scopedCollectorEventCount: collEvents.length,         // only what was compared (the model's scope)
    scopeEventIds: scopeIds,
    scopeMode: scope.mode,                                // 'all' | 'codes' | 'unresolved'
    scopeWarning: scope.warning,                          // shown on the page when the scope could not be applied
    outOfScope,                                           // not scored, not written to the sheet
    outOfScopeCount: outOfScope.length,
    // Alternate answers. Page-only except variantsFingerprint and optionalEventCount, which the scores row records.
    variantsFingerprint: alt ? alt.fingerprint : '',
    alternateCount: alt ? alt.byEventSeq.size : 0,
    optionalEventCount: alt ? alt.optionals.length : 0,          // active optional events: NOT in modelEventCount or any denominator
    optionalMatches,                                              // computed from the current alternates; never written to the sheet
    optionalUnused,
    alternateWarnings: [...(alt ? alt.warnings : []), ...optionalWarnings],
  }
}
