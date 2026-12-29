/**
 * fieldSheetSync.js — FIELD mode Google Sheets sync + CSV export
 * ============================================================================
 * FIELD only. Never imported by Scout or Audit.
 *
 * Two-tab schema (v3):
 *   field_sessions — one row per session
 *   field_events   — one row per event (join on session_id)
 *
 * buildSessionRow() and buildEventRows() are the single serialisation source.
 * Both Sheet write and CSV download call them — outputs are identical.
 *
 * pair_id = ${sessionId.slice(0,8)}_${openEventSeq}
 * duration_ms = closeEvent.video_time_ms - openEvent.video_time_ms (integer arithmetic)
 * time_from_half_start_ms = empty for events before half_start; 0 for half_start itself
 *
 * video identity: video_size_bytes + video_duration_ms (separate columns per schema)
 * Mismatch is a flagged warning, not a hard block.
 */
import { invoke } from '@tauri-apps/api/core'
import {
  FIELD_SHEET_ID, FIELD_TAB_SESSIONS, FIELD_TAB_EVENTS,
  FIELD_SCHEMA_VERSION, SESSION_COLUMNS, EVENT_COLUMNS,
  EVENT_BY_CODE, GROUP_TO_ATTR_COL,
} from '../config/fieldConfig'
import { CURRENT_VERSION } from '../hooks/useUpdateCheck'
import { showToast } from './toast'
import { assertWritable } from './writeGuard'
import { identityOf, canIdentify, matchOwner } from './ownerMatch'

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets'

// ── Auth ────────────────────────────────────────────────────────────────────
export async function getToken() {
  try {
    const token = await invoke('get_google_access_token_cmd')
    if (!token) throw new Error('No token returned')
    return token
  } catch (e) {
    throw new Error(`Google auth failed: ${e.message || e}. Please sign in.`)
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────
export function msToReadable(ms) {
  if (ms === null || ms === undefined || ms === '') return ''
  const n = parseInt(ms)
  if (isNaN(n)) return ''
  const total = Math.floor(n / 1000)
  const m = Math.floor(total / 60), s = total % 60, mil = Math.floor(n % 1000)
  return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(mil).padStart(3,'0')}`
}
function isoOrEmpty(ms) {
  if (!ms) return ''
  try { return new Date(ms).toISOString() } catch { return '' }
}

// ── Pair index: build open-event seq map from events ──────────────────────
// Returns Map<pair_id, { openVideoTimeMs, status }>
function buildPairIndex(events) {
  const pairs = new Map()
  events.forEach(ev => {
    if (ev.pair_id && ev.pair_status) {
      if (!ev.closesEventId && !pairs.has(ev.pair_id)) {
        // open event
        pairs.set(ev.pair_id, { openVideoTimeMs: ev.video_time_ms ?? Math.round((ev.videoTimeSec||0)*1000) })
      }
    }
  })
  return pairs
}

// ── Half-start anchor for time_from_half_start_ms ─────────────────────────
function buildHalfStartMs(events) {
  const hs = events.find(e => e.eventId === 'half_start')
  if (!hs) return null
  return hs.video_time_ms ?? Math.round((hs.videoTimeSec||0)*1000)
}

// ── Session row serialiser ─────────────────────────────────────────────────
/**
 * The ONE place a half is formatted for the sheet. Returns 1H, 2H, ET1, ET2 or
 * PEN — never anything else.
 *
 * The writer used to append "H" itself (`${session.half}H`), which was right
 * when the save dialog stored "1"/"2". Once the half came from the start
 * screen already as "1H", that produced "1HH", "ET1H", "PENH" — and the
 * duplicate-half check, which compared against the same doubled string,
 * silently stopped matching. Accepting both forms here makes it safe whichever
 * one a session carries, including sessions saved before the change.
 */
const SHEET_HALVES = ['1H', '2H', 'ET1', 'ET2', 'PEN']
const PART_HALF = { '1':'1H', '2':'2H', '3':'ET1', '4':'ET2', '5':'PEN' }
export function toSheetHalf(v) {
  const x = String(v ?? '').trim().toUpperCase()
  if (!x) return ''
  if (SHEET_HALVES.includes(x)) return x
  if (PART_HALF[x]) return PART_HALF[x]            // "1" → "1H", legacy sessions
  // Repair a doubled value: "1HH" → "1H", "ET1H" → "ET1". After stripping,
  // only a real half or the old "1"/"2" is accepted — "3H" was never written,
  // so it must not be read as part 3 (ET1).
  const strip = x.replace(/H+$/, '')
  if (SHEET_HALVES.includes(strip)) return strip
  if (strip === '1' || strip === '2') return PART_HALF[strip]
  console.warn('[MARK save] unrecognised half', JSON.stringify(v), '— not written')
  return ''
}

export function buildSessionRow(session) {
  // The log requested for the model answer checkbox: what the session carries,
  // and what is about to be written.
  console.log('[MARK save] model answer checkbox → session.is_model =',
    JSON.stringify(session.is_model), '| writing is_model =',
    String(session.is_model) === '1' ? '1' : '0',
    '| model_version =', String(session.is_model) === '1' ? (session.model_version || '1') : '(blank)',
    '| model_status =', String(session.is_model) === '1' ? (session.model_status || 'approved') : '(blank)')
  const exportDate = new Date().toISOString().slice(0,10)
  const accMs     = session.accumulatedMs || 0
  const startMs   = session.collectionStartWallMs || null
  const endMs     = session.collectionEndWallMs   || null
  const sessionMs = (startMs && endMs && endMs > startMs) ? (endMs - startMs) : 0
  const totalMs   = accMs + sessionMs
  const elapsedMins = totalMs > 0 ? totalMs / 60000 : 0
  const evPerMin  = elapsedMins > 0 ? (session.totalEvents / elapsedMins).toFixed(2) : ''

  const half = toSheetHalf(session.half)   // 1H / 2H / ET1 / ET2 / PEN

  const row = {
    schema_version:            FIELD_SCHEMA_VERSION,
    session_id:                session.sessionId        || '',
    match_id:                  String(session.matchId || ''),
    half,
    collector_hr_code:         session.collectorHrCode  || '',
    collector_email:           session.collectorEmail   || '',
    video_filename:            session.videoName        || '',
    video_size_bytes:          String(session.videoSizeBytes || ''),
    video_duration_ms:         String(session.videoDurationMs || ''),
    home_team_name:            session.homeTeamName     || '',
    away_team_name:            session.awayTeamName     || '',
    // Read from the session. These were HARDCODED to '0' / '' / '', so every
    // model answer saved from Tag reached the sheet as a collector session —
    // invisible to Comparison once it began reading the sheet only (v7.10.2).
    is_model:                  String(session.is_model) === '1' ? '1' : '0',
    model_version:             String(session.is_model) === '1' ? String(session.model_version || '1') : '',
    model_status:              String(session.is_model) === '1' ? String(session.model_status || 'approved') : '',
    collection_method:         session.collectionMethod || '',
    part:                      session.part != null ? String(session.part) : '',
    scope_event_ids:           session.scopeEventIds    || '',
    mark_version:              CURRENT_VERSION,
    export_date:               exportDate,
    collection_start_wall_iso: isoOrEmpty(startMs),
    collection_end_wall_iso:   isoOrEmpty(endMs),
    collection_elapsed_raw_ms: String(totalMs || ''),
    collection_events_per_min: evPerMin,
    collection_incomplete:     session.collectionIncomplete ? '1' : '0',
  }
  return SESSION_COLUMNS.map(col => String(row[col] ?? ''))
}

// ── Event rows serialiser ──────────────────────────────────────────────────
export function buildEventRows(events) {
  // Sort by video_time_ms ascending — deterministic
  const sorted = [...events].sort((a,b) => {
    const aMs = a.video_time_ms ?? Math.round((a.videoTimeSec||0)*1000)
    const bMs = b.video_time_ms ?? Math.round((b.videoTimeSec||0)*1000)
    return aMs - bMs
  })

  const halfStartMs = buildHalfStartMs(sorted)
  const pairIndex   = buildPairIndex(sorted)

  // event_seq is written COMPACT: 1..n in the order the events were tagged (their stored event_seq, then time). A deleted event therefore leaves
  // no gap. pair_id is only a link ("{session}_{opener's seq at the time}") and stays as it is. When any event has no event_seq (the oldest
  // v1/v2 events) nothing is compacted and the old rule applies.
  const hasSeq = e => e.event_seq !== null && e.event_seq !== undefined && e.event_seq !== '' && Number.isFinite(Number(e.event_seq))
  const compact = new Map()
  if (sorted.every(hasSeq)) {
    [...sorted].sort((a, b) => Number(a.event_seq) - Number(b.event_seq)
      || (a.video_time_ms ?? Math.round((a.videoTimeSec||0)*1000)) - (b.video_time_ms ?? Math.round((b.videoTimeSec||0)*1000))
      || String(a.id).localeCompare(String(b.id))).forEach((e, i) => compact.set(e, i + 1))
  }

  return sorted.map((ev, idx) => {
    const videoMs  = ev.video_time_ms ?? Math.round((ev.videoTimeSec||0)*1000)
    const registry = EVENT_BY_CODE[ev.eventId] || {}
    const seq      = compact.has(ev) ? compact.get(ev) : (ev.event_seq ?? (idx + 1))

    // time_from_half_start_ms
    let timeFromHalf = ''
    if (ev.eventId === 'half_start') {
      timeFromHalf = '0'
    } else if (halfStartMs !== null) {
      timeFromHalf = String(videoMs - halfStartMs)
      // negative = event before half_start → empty
      if (Number(timeFromHalf) < 0) timeFromHalf = ''
    }

    // duration_ms for close events
    let durationMs = ''
    if (ev.pair_id && ev.pair_status === 'complete') {
      const open = pairIndex.get(ev.pair_id)
      if (open && ev.closesEventId) {
        durationMs = String(videoMs - open.openVideoTimeMs)
      }
    }

    // Named attr columns — map each collected group to its column
    const attrCols = Object.fromEntries(EVENT_COLUMNS
      .filter(c => c.startsWith('attr_'))
      .map(c => [c, '']))

    if (ev.groups && ev.groups.length > 0) {
      ev.groups.forEach(g => {
        const colName = GROUP_TO_ATTR_COL[g.groupId]
        if (!colName) return
        const codes = (g.selections || []).map(s => s.code || s.label || '').filter(Boolean)
        if (codes.length > 0) attrCols[colName] = codes.join('|')
      })
    } else if (ev.extras && ev.extras.length > 0) {
      // legacy v1/v2 events with flat extras array — put in attr_extras
      // pass "Lunch" through as-is (legacy value, no exception)
      attrCols['attr_extras'] = ev.extras.map(x => String(x)).join('|')
    }

    // inferred_type as optionCode
    const inferredType = ev.type?.code || ev.type || ''

    const row = {
      session_id:              ev.sessionId     || '',
      event_seq:               String(seq),
      event_id:                String(registry.numericId || ''),
      event_code:              ev.eventId       || '',
      event_label:             ev.eventLabel    || '',
      video_time_ms:           String(videoMs),
      video_time_readable:     msToReadable(videoMs),
      time_from_half_start_ms: timeFromHalf,
      team:                    ev.team          || '',
      team_source:             ev.teamSource    || '',
      inferred_type:           inferredType,
      type_source:             ev.typeSource    || '',
      pair_id:                 ev.pair_id       || '',
      pair_status:             ev.pair_status   || '',
      duration_ms:             durationMs,
      possession_certain: '',  // possession removed; column kept for old rows
      miscommunication_team:   ev.miscommunicationTeam || '',
      ...attrCols,
      model_shape:             ev.model_shape || '',  // Pressure Code on model rows; empty on live FIELD rows
      attr_pass_end:           ev.passEnd   || '',
      attr_play_phase:         ev.playPhase || '',
      attr_play_side:          ev.playSide  || '',
    }
    return EVENT_COLUMNS.map(col => String(row[col] ?? ''))
  })
}

// ── CSV download (Sheet and CSV from same serialiser) ─────────────────────
function toCsv(headers, rows) {
  function cell(v) {
    const s = String(v ?? '')
    return (s.includes(',') || s.includes('"') || s.includes('\n'))
      ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

export async function downloadFieldCsv(session, events) {
  const sessionCsv = toCsv(SESSION_COLUMNS, [buildSessionRow(session)])
  const eventsCsv  = toCsv(EVENT_COLUMNS, buildEventRows(events))

  const base     = (session.videoName || 'field').replace(/\.[^.]+$/, '').replace(/[/\\?%*:|"<>]/g,'-')
  const matchPart= session.matchId ? `_${session.matchId}` : ''
  const halfPart = session.half    ? `_${toSheetHalf(session.half)}` : ''
  const ts       = new Date().toISOString().slice(0,16).replace(/[T:]/g,'-')

  // Two files: sessions CSV and events CSV.
  //
  // These were <a download> anchors, which do nothing at all inside the Tauri
  // webview — no file was written anywhere. Each now goes through the native
  // save dialog so the user picks the location and is told where it landed.
  //
  // Two dialogs in a row is deliberate: they are two separate files, and
  // silently choosing a folder for the second would be worse than asking.
  // Cancelling the first still offers the second.
  const { invoke } = await import('@tauri-apps/api/core')
  const saved = []
  for (const [suffix, csv] of [['_sessions',sessionCsv],['_events',eventsCsv]]) {
    const name = `${base}${matchPart}${halfPart}${suffix}_${ts}.csv`
    try {
      const path = await invoke('save_text_file_dialog', { name, content: csv })
      if (path) saved.push(path)
    } catch (e) {
      showToast(`Could not save ${name}: ${e?.message || e}`, 'error')
    }
  }
  // FieldPage already toasts the returned path and drives its own button state,
  // so returning a STRING (not the array) keeps that caller working unchanged
  // and avoids a second toast on top of its own. The extra path is mentioned
  // once here because two files were written, which the caller cannot know.
  if (saved.length > 1) {
    showToast(`Also saved ${saved[0]}`)
  }
  return saved.length ? saved[saved.length - 1] : null
}

// ── Sheet helpers ─────────────────────────────────────────────────────────
async function readRange(token, tab, range) {
  const r = encodeURIComponent(`${tab}!${range}`)
  const res = await fetch(`${SHEETS_BASE}/${FIELD_SHEET_ID}/values/${r}`,
    { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) {
    const txt = await res.text().catch(()=>'')
    throw new Error(`Read ${tab}!${range} failed (${res.status}): ${txt.slice(0,200)}`)
  }
  return (await res.json()).values || []
}

async function appendRows(token, tab, values) {
  const range = encodeURIComponent(`${tab}!A:A`)
  const url   = `${SHEETS_BASE}/${FIELD_SHEET_ID}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`
  const res   = await fetch(url, {
    method:'POST',
    headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' },
    body: JSON.stringify({ values }),
  })
  if (!res.ok) {
    const txt = await res.text().catch(()=>'')
    throw new Error(`Append to ${tab} failed (${res.status}): ${txt.slice(0,200)}`)
  }
  const data = await res.json()
  const written = data.updates?.updatedRows || 0
  if (written === 0) throw new Error(`Append to ${tab} returned 0 rows written`)
  return written
}

/**
 * Numeric tab ids, looked up by tab NAME from the spreadsheet itself, never assumed. A tab id is an internal number that
 * differs from sheet to sheet; sending one that is wrong either fails the whole request or, worse, deletes rows in a
 * DIFFERENT tab that happens to own that number. Throws a clear error, before anything is deleted or written, if a tab
 * is not in the spreadsheet.
 */
export async function tabIdsByName(token, names) {
  const res = await fetch(`${SHEETS_BASE}/${FIELD_SHEET_ID}?fields=sheets.properties(sheetId,title)`,
    { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) {
    const txt = await res.text().catch(()=>'')
    throw new Error(`Could not read the tab list of the spreadsheet (${res.status}): ${txt.slice(0,200)}. Nothing was deleted or written.`)
  }
  const tabs = ((await res.json()).sheets || []).map(s => s.properties || {})
  const out = {}
  for (const name of names) {
    const hit = tabs.find(t => t.title === name)
    if (!hit || typeof hit.sheetId !== 'number')
      throw new Error(`Tab "${name}" was not found in the spreadsheet (tabs found: ${tabs.map(t => t.title).join(', ') || 'none'}). Nothing was deleted or written.`)
    out[name] = hit.sheetId
  }
  return out
}

// CHANGE 2: read the column that really holds the session id (events: A, sessions: B). It used to read 'A:A' and then
// compare row[1], which is never there, so the sessions row of a re-saved half was never found and never deleted.
async function deleteRowsBySessionId(token, tab, sessionId, colIndex = 0, sheetId) {
  if (typeof sheetId !== 'number') throw new Error(`No tab id for ${tab}: refusing to delete rows`)
  const letter = String.fromCharCode(65 + colIndex)
  const idCol = await readRange(token, tab, `${letter}:${letter}`)
  const toDelete = []
  idCol.forEach((row, idx) => {
    if (idx > 0 && row[0] === sessionId) toDelete.push(idx + 1)
  })
  if (toDelete.length === 0) return 0

  const requests = [...toDelete].reverse().map(rowNum => ({
    deleteDimension: {
      range: { sheetId,
               dimension: 'ROWS', startIndex: rowNum-1, endIndex: rowNum }
    }
  }))
  const res = await fetch(`${SHEETS_BASE}/${FIELD_SHEET_ID}:batchUpdate`, {
    method:'POST',
    headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' },
    body: JSON.stringify({ requests }),
  })
  if (!res.ok) {
    const txt = await res.text().catch(()=>'')
    throw new Error(`Delete rows in ${tab} failed (${res.status}): ${txt.slice(0,200)}`)
  }
  return toDelete.length
}

async function validateOrWriteHeader(token, tab, expectedHeaders) {
  const rows = await readRange(token, tab, '1:1')
  if (!rows.length || rows[0].length === 0) {
    await appendRows(token, tab, [expectedHeaders])
    return
  }
  const existing = rows[0]
  const mismatches = []
  expectedHeaders.forEach((col, i) => {
    if (existing[i] !== col)
      mismatches.push(`col ${i+1}: expected "${col}", found "${existing[i] || '(empty)'}"`)
  })
  if (existing.length !== expectedHeaders.length)
    mismatches.push(`count: expected ${expectedHeaders.length}, found ${existing.length}`)
  if (mismatches.length > 0)
    throw new Error(
      `Header mismatch in ${tab} — NOT writing to prevent misaligned data.\n` +
      `Fix the sheet or bump schema version.\n\n` + mismatches.join('\n')
    )
}

// ── "Have I already saved this half?" (asked on the Tag start screen, before Continue) ─────────────────────
const SAVED_LOCAL = ['completed', 'pending_sheet_upload']

/**
 * Pure. Is there already a saved session by THIS person for this match and half?  Ownership is ownerMatch.js: the row's email
 * first, the HR-code only for a row with no email.
 *   rows   field_sessions read as A:F, header first: A schema_version, B session_id, C match_id, D half, E collector_hr_code,
 *          F collector_email
 *   local  this PC's saved sessions (FieldPage's local list): used when the sheet cannot be read, and also as a
 *          second source, since a session that is saved locally but still waiting to upload is not in the sheet yet
 *   identity { email, hrCode } of the signed-in account (profile.email, never roleInfo.email). `email` + `hrCode` as separate
 *          arguments are accepted too.
 * Returns { sessionId, source, matchedBy } or null.
 */
export function findOwnHalfIn({ rows = [], local = [], matchId, half, hrCode, email, identity }) {
  const me = identityOf(identity || { email, hrCode })
  const id = String(matchId ?? '').trim(), h = toSheetHalf(half)
  if (!id || !h || !canIdentify(me)) return null
  for (const r of rows.slice(1)) {
    if (String(r?.[2] ?? '').trim() !== id || toSheetHalf(r?.[3]) !== h) continue
    const m = matchOwner(me, { email: r?.[5], hrCode: r?.[4] })
    if (m.match) return { sessionId: String(r[1] ?? ''), source: 'sheet', matchedBy: m.by }
  }
  for (const x of local) {
    if (!SAVED_LOCAL.includes(x?.status) || String(x.matchId ?? '').trim() !== id || toSheetHalf(x.half) !== h) continue
    const m = matchOwner(me, { email: x.collectorEmail, hrCode: x.collectorHrCode })
    if (m.match) return { sessionId: String(x.sessionId ?? ''), source: 'local', matchedBy: m.by }
  }
  return null
}

/**
 * Reads the sheet and answers the question above.
 * → { found, sessionId?, source?, matchedBy?, verified }   verified=false means the sheet could not be read (offline), so only
 * this PC's own list was checked. Never throws: a failed check must not stop anyone collecting.
 */
export async function findOwnSavedHalf({ matchId, half, hrCode, email, identity, local = [] }) {
  let rows = [], verified = true
  try {
    const token = await getToken()
    rows = await readRange(token, FIELD_TAB_SESSIONS, 'A:F')
  } catch (e) { verified = false; console.warn('[MARK Field] own-half check (sheet unreadable):', e?.message || e) }
  const hit = findOwnHalfIn({ rows, local, matchId, half, hrCode, email, identity })
  return hit ? { found: true, ...hit, verified } : { found: false, verified }
}

// ── Main sync ─────────────────────────────────────────────────────────────
export async function syncSessionToSheet(session, events) {
  assertWritable('saving to the sheet')   // view mode: a compared half never reaches the sheet
  const token = await getToken()

  // 1. Validate/write headers on both tabs
  await validateOrWriteHeader(token, FIELD_TAB_SESSIONS, SESSION_COLUMNS)
  await validateOrWriteHeader(token, FIELD_TAB_EVENTS,   EVENT_COLUMNS)

  // 2. Duplicate session check (same Match+Half+Collector, different session_id)
  let duplicateHalfWarning = null
  try {
    const sessRows = await readRange(token, FIELD_TAB_SESSIONS, 'A:E')
    const conflict = sessRows.slice(1).find(r =>
      r[0] && r[0] !== session.sessionId &&
      r[2] === String(session.matchId) &&
      toSheetHalf(r[3]) === toSheetHalf(session.half) &&   // also matches old 1HH rows
      r[4] === session.collectorHrCode
    )
    if (conflict) {
      duplicateHalfWarning = `DUPLICATE_HALF:${conflict[0]}`
      console.warn(`[MARK Field] Same match+half+collector under session ${conflict[0]}`)
    }
  } catch(e) { console.warn('[MARK Field] duplicate check (non-fatal):', e.message) }

  // 3. Delete existing rows for this session (idempotent retry safety). Tab ids come from the sheet, by name, first.
  const ids = await tabIdsByName(token, [FIELD_TAB_SESSIONS, FIELD_TAB_EVENTS])
  const [delSess, delEvs] = await Promise.all([
    deleteRowsBySessionId(token, FIELD_TAB_SESSIONS, session.sessionId, 1, ids[FIELD_TAB_SESSIONS]),
    deleteRowsBySessionId(token, FIELD_TAB_EVENTS,   session.sessionId, 0, ids[FIELD_TAB_EVENTS]),
  ])
  if (delSess + delEvs > 0)
    console.log(`[MARK Field] Deleted ${delSess} session rows, ${delEvs} event rows for retry`)

  // 4. Build and append
  const sessionRow = buildSessionRow(session)
  const eventRows  = buildEventRows(events)

  await appendRows(token, FIELD_TAB_SESSIONS, [sessionRow])
  if (eventRows.length > 0)
    await appendRows(token, FIELD_TAB_EVENTS, eventRows)

  return {
    success: true,
    rowsWritten: 1 + eventRows.length,
    duplicateHalfWarning,
  }
}
