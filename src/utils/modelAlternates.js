/**
 * modelAlternates.js — WRITING to the model_alternates tab. Comparison only.
 * ============================================================================
 * Reading is in comparisonSource.js (getAlternates); the pure rules are in modelAlternatesCore.js.
 *
 * This edit is SHEET-ONLY. Model answers are read from the Sheet, so an alternate takes effect there; Firestore is NOT updated (the
 * known Firestore/Sheet difference for model answers is untouched, and the page says so before anything is written).
 *
 * ORDER. Which record is newest is decided by row_seq, a number this module assigns (1 + the highest row_seq of that model's records in the tab,
 * read just before appending) and then verifies on read-back. It lives in the row, so sorting the tab changes nothing. If two writers on the
 * same model draw the same number in the same instant, the read-back sees it and the caller is told (`collided`); record_id breaks the tie
 * identically everywhere, and the page shows the settled result from a fresh read.
 *
 * APPEND-ONLY. A record is added, never edited or deleted, so:
 *   - nothing already in the tab can be overwritten, and no row number is ever "found and updated" (rows do not shift under us);
 *   - two people adding at the same moment both land; the newest wins when the tab is read;
 *   - Tag, Tag Editor, Halves and Audit never touch this tab, and the model editor rewriting a model cannot erase it.
 *
 * Order of events for one record: (1) the tab exists, created if missing; (2) its header is EXACTLY ALTERNATE_COLUMNS, else nothing is
 * written and the error names the first column that differs; (3) one row is appended; (4) the row is read back and compared cell for
 * cell. Only then does the caller get a success.
 */
import { invoke } from '@tauri-apps/api/core'
import { FIELD_SHEET_ID } from '../config/fieldConfig'
import { TAB_MODEL_ALTERNATES, ALTERNATE_COLUMNS, ALTERNATE_KINDS } from '../config/comparisonConfig'
import { recordToRow } from './modelAlternatesCore'
import { compare } from './compareEngine'

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets'
const norm = v => String(v ?? '').trim()

async function token() {
  const t = await invoke('get_google_access_token_cmd')
  if (!t) throw new Error('Google auth unavailable')
  return t
}
async function call(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await token()}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) } })
  if (!res.ok) { const e = new Error(`${init.method || 'GET'} failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`); e.status = res.status; throw e }
  return res.json()
}
const valuesUrl = (range, q = '') => `${BASE}/${FIELD_SHEET_ID}/values/${encodeURIComponent(range)}${q}`

async function tabExists() {
  const j = await call(`${BASE}/${FIELD_SHEET_ID}?fields=sheets.properties.title`)
  return (j.sheets || []).some(s => s.properties?.title === TAB_MODEL_ALTERNATES)
}

/** Create the tab when it is missing. Two people creating it at once: the loser's "already exists" is fine. */
async function ensureTab() {
  if (await tabExists()) return false
  try {
    await call(`${BASE}/${FIELD_SHEET_ID}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: TAB_MODEL_ALTERNATES } } }] }) })
  } catch (e) { if (!(await tabExists())) throw new Error(`Could not create the ${TAB_MODEL_ALTERNATES} tab. ${e.message}`) }
  return true
}

async function appendRow(row) {
  return call(valuesUrl(`${TAB_MODEL_ALTERNATES}!A:A`, ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS'),
    { method: 'POST', body: JSON.stringify({ values: [row] }) })
}

/** The header must be EXACTLY ALTERNATE_COLUMNS. An empty tab gets it written. Anything else stops before a single cell is written. */
async function ensureHeader() {
  const rows = (await call(valuesUrl(`${TAB_MODEL_ALTERNATES}!1:1`))).values || []
  if (!rows.length || !rows[0].length) { await appendRow(ALTERNATE_COLUMNS); return }
  const have = rows[0].map(norm), bad = []
  ALTERNATE_COLUMNS.forEach((c, i) => { if (have[i] !== c) bad.push(`col ${i + 1}: expected "${c}", found "${have[i] || '(empty)'}"`) })
  if (have.length !== ALTERNATE_COLUMNS.length) bad.push(`count: expected ${ALTERNATE_COLUMNS.length}, found ${have.length}`)
  if (bad.length) throw new Error(`Header mismatch in ${TAB_MODEL_ALTERNATES} — nothing was written.\n${bad.join('\n')}`)
}

function validate(rec) {
  if (!rec || typeof rec !== 'object') throw new Error('No record to write.')
  if (!norm(rec.record_id)) throw new Error('The record has no record_id.')
  if (!norm(rec.model_session_id)) throw new Error('The record has no model_session_id.')
  if (!norm(rec.event_seq)) throw new Error('The record has no event_seq.')
  if (!ALTERNATE_KINDS.includes(norm(rec.kind))) throw new Error(`Unknown kind "${rec.kind}".`)
  if (!/@hudl\.com$/i.test(norm(rec.alt_added_by))) throw new Error('Alternates can only be recorded by a signed-in @hudl.com account.')
}

/** The next row_seq for a model: 1 + the highest valid row_seq among THAT model's rows (a per-model counter: other models never interfere). */
export function nextRowSeq(rows, modelSessionId) {
  const head = (rows[0] || []).map(norm), iM = head.indexOf('model_session_id'), iS = head.indexOf('row_seq')
  if (iM < 0 || iS < 0) return 1
  let max = 0
  rows.slice(1).forEach(r => { if (norm(r[iM]) === norm(modelSessionId)) { const n = Number(norm(r[iS])); if (Number.isInteger(n) && n > max) max = n } })
  return max + 1
}

/** The sentence the page shows after a record or a removal: what happened, and (rarely) that someone else wrote to the same model at the same instant. */
export function recordedNote(kind, out) {
  const base = kind === 'retire' ? 'Removed. This run was recomputed without it.'
    : 'Recorded. This run was recomputed with it. Nothing has been written to the results: press "Write Results to Sheet" to record this score.'
  return out && out.collided ? `${base} Another change to this model was recorded at the same moment: the result shown is what the tab decides, so check that it is what you intended.` : base
}

/**
 * Append ONE record and confirm it. Resolves { recordId, rowSeq, created, collided }: created = the tab was made by this call; collided = another
 * record of the same model drew the same row_seq in the same instant (nothing is lost: record_id settles the order, and the caller says so).
 * Throws with a plain message on any failure; a throw before the append means nothing was written, a throw after it names the record_id.
 */
export async function appendAlternateRecord(rec) {
  validate(rec)
  const created = await ensureTab()
  await ensureHeader()
  const before = (await call(valuesUrl(`${TAB_MODEL_ALTERNATES}!A:ZZ`))).values || []
  const rowSeq = nextRowSeq(before, rec.model_session_id)
  const row = recordToRow({ ...rec, row_seq: String(rowSeq) })               // the writer owns row_seq: whatever the caller put there is replaced
  await appendRow(row)
  const rows = (await call(valuesUrl(`${TAB_MODEL_ALTERNATES}!A:ZZ`))).values || []
  const iId = ALTERNATE_COLUMNS.indexOf('record_id'), iM = ALTERNATE_COLUMNS.indexOf('model_session_id'), iS = ALTERNATE_COLUMNS.indexOf('row_seq')
  const back = rows.find(r => norm(r[iId]) === norm(rec.record_id))
  if (!back || ALTERNATE_COLUMNS.some((_, i) => norm(back[i]) !== norm(row[i]))) {
    throw new Error(`The record ${rec.record_id} was sent but could not be confirmed in ${TAB_MODEL_ALTERNATES}. Reload the comparison before trying again.`)
  }
  const collided = rows.some(r => norm(r[iId]) !== norm(rec.record_id) && norm(r[iM]) === norm(rec.model_session_id) && norm(r[iS]) === String(rowSeq))
  return { recordId: rec.record_id, rowSeq, created, collided }
}

/**
 * How many collectors would get a DIFFERENT result if the model's alternates changed by this one record (an addition, a replacement or a
 * retire) and they were compared again? It runs the engine twice per collector, in memory, on events already loaded: nothing is written,
 * nothing stored changes. Alternates are decided per MODEL, so one record can change dozens of collectors; the confirmation dialog says how many.
 *   collectors: [{ session, events }] for every collector of the model's match and half.
 * A collector the engine cannot compare is counted in `failed`, never hidden and never fatal.
 */
export async function computeImpact({ modelSess, modelEvents, records, newRecord, collectors, shouldStop }) {
  const run = (c, recs) => compare({ ...modelSess, session_id: modelSess.session_id }, modelEvents, { ...c.session, session_id: c.session.session_id }, c.events,
    { modelSessionId: modelSess.session_id, runId: 'impact', alternateRecords: recs })
  const sig = r => JSON.stringify([r.score, r.verdictCounts, r.detailRows.map(d => [d.model_event_seq, d.collector_event_seq, d.verdict, d.error_weight, d.matched_variant]), r.optionalMatches.map(o => o.event_seq)])
  const before = Array.isArray(records) ? records : []
  // the new record would be the NEWEST for this model, exactly as the writer will make it
  const top = before.reduce((m, r) => { const n = Number(String(r?.row_seq ?? '').trim()); return Number.isInteger(n) && n > m ? n : m }, 0)
  const after = [...before, { ...newRecord, row_seq: String(top + 1) }]
  const list = Array.isArray(collectors) ? collectors : []
  const out = { total: list.length, changed: 0, scoreChanged: 0, failed: 0, cancelled: false }
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now())
  let sliceStart = now()
  for (let i = 0; i < list.length; i++) {
    if (typeof shouldStop === 'function' && shouldStop()) { out.cancelled = true; break }
    try {
      const a = run(list[i], before), b = run(list[i], after)
      if (sig(a) !== sig(b)) { out.changed++; if (a.score !== b.score) out.scoreChanged++ }
    } catch { out.failed++ }
    // Give the page back to the browser every ~25 ms of work, whatever the speed of the computer: the dialog never freezes on a big half.
    if (now() - sliceStart > 25) { await new Promise(r => setTimeout(r, 0)); sliceStart = now() }
  }
  return out
}
