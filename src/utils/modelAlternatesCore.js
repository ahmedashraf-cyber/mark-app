/**
 * modelAlternatesCore.js — alternate answers and optional events on a MODEL answer. Pure: no network, no UI.
 * ============================================================================
 * Comparison only. The engine imports this to decide WHICH variants of a model event exist; modelAlternates.js (the IO half) reads and
 * writes the model_alternates tab.
 *
 * Two kinds of record (see ALTERNATE_COLUMNS in comparisonConfig.js for the tab):
 *   alternate  one extra accepted answer for ONE model event. It shares the primary's timestamp and tolerance and is anchored to the
 *              primary's event_seq + event_code + video_time_ms as they were when it was recorded.
 *   optional   a whole extra event the model never tagged but that a collector may legitimately tag. It is never counted: not in
 *              total_model_events, not in any module denominator, not as missing when absent.
 *   retire     removes the newest alternate/optional record for the same (model_session_id, event_seq).
 *
 * The tab is APPEND-ONLY. A record is never edited; the newest one for (model_session_id, event_seq) wins. "Newest" is decided by row_seq, a
 * whole number the writer assigns and keeps IN the row, so it survives sorting, filtering or moving rows. Neither the row's position in the
 * tab nor its timestamp (the author's own clock) decides anything. Equal row_seq (two writers at the same instant) is broken by record_id,
 * which is the same on every machine. A record with no valid row_seq is ignored and reported, never guessed. That is why two people adding at the same moment cannot overwrite each other: both rows exist, one wins, the other is history.
 *
 * ORPHANS. The model editor can renumber or change a model's events. An alternate whose anchor (code and time at that event_seq) no
 * longer matches the model is IGNORED and reported, never attached to whatever event now has that number.
 */
import { ALTERNATE_COLUMNS, ALTERNATE_KINDS, ALTERNATE_SCHEMA_VERSION } from '../config/comparisonConfig'

const norm = v => String(v ?? '').trim()
const MAX_JSON = 4000
const SLUG = /^[a-z0-9_]+$/
const TEAMS = new Set(['', 'home', 'away'])

/** A small deterministic 53-bit string hash (cyrb53). The fingerprint is a change detector, not a secret. */
export function hash53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}

const sortedAttrs = attrs => Object.keys(attrs || {}).sort().map(k => `${k}=${attrs[k]}`).join('&')

// ── payloads ────────────────────────────────────────────────────────────────────────────────────────────────────────
function parseAttrs(a) {
  if (a == null) return { ok: true, value: {} }
  if (typeof a !== 'object' || Array.isArray(a)) return { ok: false, reason: 'attrs is not an object' }
  const out = {}
  for (const [k, v] of Object.entries(a)) {
    if (!/^attr_[a-z0-9_]+$/.test(k)) return { ok: false, reason: `"${k}" is not an attr_ column` }
    if (v == null) continue
    if (typeof v === 'object') return { ok: false, reason: `${k} is not a text value` }
    const s = norm(v); if (s !== '') out[k] = s
  }
  return { ok: true, value: out }
}

function parsePayload(text, kind) {
  const t = norm(text)
  if (!t) return { ok: false, reason: 'alt_answer_json is empty' }
  if (t.length > MAX_JSON) return { ok: false, reason: `alt_answer_json is longer than ${MAX_JSON} characters` }
  let p; try { p = JSON.parse(t) } catch { return { ok: false, reason: 'alt_answer_json is not valid JSON' } }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, reason: 'alt_answer_json is not an object' }
  const code = norm(p.event_code)
  if (!code || !SLUG.test(code)) return { ok: false, reason: 'event_code is missing or is not a stable code' }
  const team = norm(p.team).toLowerCase()
  if (!TEAMS.has(team)) return { ok: false, reason: `team "${p.team}" is not home or away` }
  const a = parseAttrs(p.attrs); if (!a.ok) return a
  const out = { event_code: code, team, attrs: a.value }
  if (p.pair && typeof p.pair === 'object') out.pair = { pair_id: norm(p.pair.pair_id), pair_status: norm(p.pair.pair_status), duration_ms: norm(p.pair.duration_ms) }
  if (kind === 'optional') {
    const t1 = Number(p.video_time_ms)
    if (norm(p.video_time_ms) === '' || !Number.isFinite(t1) || t1 < 0) return { ok: false, reason: 'video_time_ms is missing or not a number' }
    out.video_time_ms = Math.round(t1)
    const hs = norm(p.time_from_half_start_ms)
    out.time_from_half_start_ms = hs === '' ? null : (Number.isFinite(Number(hs)) ? Math.round(Number(hs)) : NaN)
    if (Number.isNaN(out.time_from_half_start_ms)) return { ok: false, reason: 'time_from_half_start_ms is not a number' }
  }
  return { ok: true, value: out }
}

// ── resolving the records of ONE model ──────────────────────────────────────────────────────────────────────────────
/**
 * records: objects keyed by ALTERNATE_COLUMNS (any model; filtered here). modelEvents: the model's events as the engine got them.
 * Returns { byEventSeq: Map(seq -> alternate), optionals: [...], warnings: [...], fingerprint, recordCount }.
 * Never throws; a record it cannot use becomes a warning that names the event_seq and what was recorded.
 */
export function resolveAlternates(records, modelEvents, modelSessionId) {
  const out = { byEventSeq: new Map(), optionals: [], warnings: [], fingerprint: '', recordCount: 0 }
  const mine = (Array.isArray(records) ? records : [])
    .map((r, i) => ({ r: r || {}, i }))
    .filter(({ r }) => norm(r.model_session_id) === norm(modelSessionId) && norm(r.event_seq) !== '')
  out.recordCount = mine.length
  if (!mine.length) return out

  // The NEWEST record per event_seq is the one with the highest row_seq (ties: the greater record_id). Not the last row (a sort would move it),
  // and not the timestamp (the author's own clock). Both inputs are in the row itself, so ANY order of the same rows gives the same answer.
  const seqOf = r => { const t = norm(r.row_seq), n = Number(t); return t !== '' && Number.isInteger(n) && n >= 1 ? n : 0 }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)                      // plain code-point order: identical on every machine and locale
  const withSeq = mine.filter(({ r }) => seqOf(r) > 0).map(({ r }) => r).sort((a, b) => seqOf(a) - seqOf(b) || cmp(norm(a.record_id), norm(b.record_id)))
  const noSeq = mine.filter(({ r }) => seqOf(r) === 0).map(({ r }) => r).sort((a, b) => cmp(norm(a.record_id), norm(b.record_id)))
  const newest = new Map()
  withSeq.forEach(r => newest.set(norm(r.event_seq), r))

  const bySeq = new Map()
  ;(Array.isArray(modelEvents) ? modelEvents : []).forEach(e => { const k = norm(e?.event_seq); if (k && !bySeq.has(k)) bySeq.set(k, e) })

  const warn = (r, reason) => out.warnings.push({
    record_id: norm(r.record_id), event_seq: norm(r.event_seq), kind: norm(r.kind), reason,
    recorded_event_code: norm(r.anchor_event_code), recorded_video_time_ms: norm(r.anchor_video_time_ms),
  })

  noSeq.forEach(r => warn(r, 'row_seq is missing or is not a whole number of 1 or more, so its place in the order is unknown'))
  const parts = []
  for (const [seq, r] of newest) {
    const kind = norm(r.kind).toLowerCase()
    if (kind === 'retire') continue
    if (!ALTERNATE_KINDS.includes(kind)) { warn(r, `unknown kind "${norm(r.kind)}"`); continue }
    const p = parsePayload(r.alt_answer_json, kind)
    if (!p.ok) { warn(r, p.reason); continue }
    const meta = { record_id: norm(r.record_id), added_by: norm(r.alt_added_by), added_at: norm(r.alt_added_at_iso) }

    if (kind === 'alternate') {
      const m = bySeq.get(seq)
      const recCode = norm(r.anchor_event_code), recTime = Number(norm(r.anchor_video_time_ms))
      if (!m) { warn(r, 'the model has no event with this event_seq any more'); continue }
      if (norm(m.event_code) !== recCode || Number(norm(m.video_time_ms)) !== recTime) {
        warn(r, `the model event at this event_seq is now ${norm(m.event_code)} at ${norm(m.video_time_ms)} ms`); continue
      }
      out.byEventSeq.set(seq, { event_seq: seq, event_code: p.value.event_code, team: p.value.team, attrs: p.value.attrs, pair: p.value.pair || null, ...meta })
      parts.push(`A|${seq}|${recCode}|${recTime}|${p.value.event_code}|${p.value.team}|${sortedAttrs(p.value.attrs)}`)
    } else {
      out.optionals.push({ event_seq: seq, event_code: p.value.event_code, team: p.value.team, attrs: p.value.attrs, pair: p.value.pair || null,
        video_time_ms: p.value.video_time_ms, time_from_half_start_ms: p.value.time_from_half_start_ms,
        from_collector_session_id: norm(r.from_collector_session_id), ...meta })
      parts.push(`O|${seq}|${p.value.event_code}|${p.value.video_time_ms}|${p.value.time_from_half_start_ms ?? ''}|${p.value.team}|${sortedAttrs(p.value.attrs)}`)
    }
  }
  out.optionals.sort((a, b) => a.video_time_ms - b.video_time_ms || a.event_seq.localeCompare(b.event_seq))
  parts.sort()
  out.fingerprint = parts.length ? hash53(parts.join('\n')) : ''
  return out
}

/** The primary event with the alternate's answer in place of its event_code, team and attr_* (everything else, time included, is the primary's). */
export function variantEvent(primary, alt) {
  const v = { ...primary }
  Object.keys(v).forEach(k => { if (k.startsWith('attr_')) v[k] = '' })
  v.event_code = alt.event_code
  if (alt.team) v.team = alt.team
  Object.entries(alt.attrs || {}).forEach(([k, val]) => { v[k] = val })
  return v
}

/** An optional event as the engine treats an event: flat fields, attr_* columns, both time fields. */
export function optionalEvent(o) {
  const e = { event_seq: o.event_seq, event_code: o.event_code, team: o.team, video_time_ms: String(o.video_time_ms),
    time_from_half_start_ms: o.time_from_half_start_ms == null ? '' : String(o.time_from_half_start_ms), is_optional: '1' }
  Object.entries(o.attrs || {}).forEach(([k, val]) => { e[k] = val })
  return e
}

// ── building records (what gets appended) ───────────────────────────────────────────────────────────────────────────
const newId = () => `alt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
const attrsOf = ev => { const a = {}; Object.keys(ev || {}).forEach(k => { if (k.startsWith('attr_') && norm(ev[k]) !== '') a[k] = norm(ev[k]) }); return a }
const pairOf = ev => (norm(ev?.pair_id) ? { pair_id: norm(ev.pair_id), pair_status: norm(ev.pair_status), duration_ms: norm(ev.duration_ms) } : undefined)
const base = ({ modelSessionId, addedBy, now }) => ({
  record_id: newId(), model_session_id: norm(modelSessionId), alt_added_by: norm(addedBy),
  alt_added_at_iso: now || new Date().toISOString(), schema_version: ALTERNATE_SCHEMA_VERSION,
})

/** Accept the COLLECTOR's event as the alternate answer of ONE model event (the primary). */
export function buildAlternateRecord({ modelSessionId, primary, collectorEvent, addedBy, now }) {
  if (!norm(primary?.event_seq)) throw new Error('The model event has no event_seq, so an alternate cannot be anchored to it.')
  const payload = { event_code: norm(collectorEvent?.event_code), team: norm(collectorEvent?.team).toLowerCase(), attrs: attrsOf(collectorEvent) }
  const pr = pairOf(collectorEvent); if (pr) payload.pair = pr
  const rec = { ...base({ modelSessionId, addedBy, now }), event_seq: norm(primary.event_seq), kind: 'alternate',
    anchor_event_code: norm(primary.event_code), anchor_video_time_ms: norm(primary.video_time_ms),
    alt_answer_json: JSON.stringify(payload), is_optional: '', from_collector_session_id: '' }
  const check = parsePayload(rec.alt_answer_json, 'alternate'); if (!check.ok) throw new Error(`Cannot record this alternate: ${check.reason}.`)
  return rec
}

/** Accept a COLLECTOR-ONLY event (an extra) as an optional event of the model. */
export function buildOptionalRecord({ modelSessionId, collectorEvent, collectorSessionId, addedBy, now }) {
  // Number('') is 0: a blank time must be REFUSED, not recorded as the first millisecond of the video
  const t = norm(collectorEvent?.video_time_ms)
  if (t === '' || !Number.isFinite(Number(t))) throw new Error('Cannot record this optional event: it has no video time.')
  const payload = { event_code: norm(collectorEvent?.event_code), team: norm(collectorEvent?.team).toLowerCase(), attrs: attrsOf(collectorEvent),
    video_time_ms: Number(t) }
  const hs = norm(collectorEvent?.time_from_half_start_ms); if (hs !== '') payload.time_from_half_start_ms = Number(hs)
  const pr = pairOf(collectorEvent); if (pr) payload.pair = pr
  const rec = { ...base({ modelSessionId, addedBy, now }), event_seq: `opt_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`, kind: 'optional',
    anchor_event_code: payload.event_code, anchor_video_time_ms: String(payload.video_time_ms),
    alt_answer_json: JSON.stringify(payload), is_optional: '1', from_collector_session_id: norm(collectorSessionId) }
  const check = parsePayload(rec.alt_answer_json, 'optional'); if (!check.ok) throw new Error(`Cannot record this optional event: ${check.reason}.`)
  return rec
}

/** Remove the current alternate or optional event for (model, event_seq). The old record stays in the tab as history. */
export function buildRetireRecord({ modelSessionId, eventSeq, anchorEventCode, anchorVideoTimeMs, addedBy, now }) {
  return { ...base({ modelSessionId, addedBy, now }), event_seq: norm(eventSeq), kind: 'retire', anchor_event_code: norm(anchorEventCode),
    anchor_video_time_ms: norm(anchorVideoTimeMs), alt_answer_json: '', is_optional: '', from_collector_session_id: '' }
}

export const recordToRow = rec => ALTERNATE_COLUMNS.map(c => String(rec?.[c] ?? ''))

/** Who may add or retire an alternate: the model-answer permission AND a signed-in @hudl.com address (final ruling; gmail reviewers are excluded on purpose). */
export function canEditAlternates(caps, profile) {
  return !!(caps && caps.modelAnswer) && /@hudl\.com$/i.test(norm(profile?.email))
}
