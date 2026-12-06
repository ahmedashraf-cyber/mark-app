/**
 * insightsCollectors.js: who made a mistake, for the Common Mistakes detail panel. Insights only; read-only.
 * ============================================================================
 * The panel used to list RUN IDS ("run_1795004376809_p8wt"). It now lists the COLLECTORS: "A-1234 · Full Name", once each, with a
 * small count when they made the mistake in more than one run. This module only decides WHO a run belongs to and how to print
 * it. It does not touch the analysis: the run list, the frequency figures ("11 / 11 runs") and the scoring are insightsData.js's
 * and stay exactly as they were.
 *
 * WHO a run belongs to, in this order (the rule the Halves page has used since 7.12.34, because the HR-code written on a session is
 * sometimes mistyped or someone else's):
 *   1. the collector's EMAIL, found through the run's collector_session_id in field_sessions.collector_email
 *   2. else the HR-code stored on the run's detail rows, matched with the same tolerant matcher as everywhere else (case, spaces,
 *      dash variants), and ONLY when the email did not lead to anyone (no email on the session, or an email the roster does not have)
 *   3. else the run id itself (a run we know nothing about is its own "collector")
 * The HR-CODE SHOWN is the one stored on the run's own detail rows. When the run's own code is BLANK, the code stored on the collector's
 * SESSION (field_sessions.collector_hr_code) is used instead, and the tooltip says it came from the session record. Only when both are
 * blank is the run id shown.
 * The NAME comes from the People roster (columns A to D: code, name, role, mail; the password column is never requested): by the
 * mail column first, then by code. The CODE shown is the one STORED on the run, exactly as typed ("a-1275", "2229"); when the
 * roster holds a different code for that person (another code, or the same one in another FORMAT: digits only, no dash, a space), a
 * warning marker says so and the tooltip gives both. A difference in letter case alone ('a-1275') is not warned about.
 */
import { invoke } from '@tauri-apps/api/core'
import { FIELD_SHEET_ID } from '../config/fieldConfig'
import { PEOPLE_SHEET_ID, PEOPLE_TAB_NAMES } from '../config/drillConfig'
import { canonHr } from './hrCode'

const norm = v => String(v ?? '').trim()
const normEmail = v => norm(v).toLowerCase()
const BASE = 'https://sheets.googleapis.com/v4/spreadsheets'
const enc = encodeURIComponent

// ── the two reads ───────────────────────────────────────────────────────────────────────────────────────────────────
async function defaultGetJson(url) {
  const token = await invoke('get_google_access_token_cmd')
  if (!token) throw new Error('Google auth required.')
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(`Read failed (${res.status}): ${(await res.text()).slice(0, 160)}`)
  return res.json()
}
const settle = p => p.then(v => ({ ok: true, v }), e => ({ ok: false, error: e?.message || String(e) }))

/** Name, role and email by HR-code, from the People roster. Columns A to D ONLY: the password column is never requested. */
async function readRoster(getJson) {
  let last
  for (const tab of PEOPLE_TAB_NAMES) {
    try {
      const rows = (await getJson(`${BASE}/${PEOPLE_SHEET_ID}/values/${enc(`${tab}!A1:D2000`)}`)).values || []
      if (rows.length < 2) { last = new Error('roster tab empty'); continue }
      return rows.slice(1).filter(r => (r || []).some(c => norm(c))).map(r => ({ code: norm(r[0]), name: norm(r[1]), role: norm(r[2]), email: norm(r[3]) }))
    } catch (e) { last = e }
  }
  throw last || new Error('roster tab not found')
}

/** session_id -> { email, code }, by HEADER NAME (never by position). The code is the one stored on the session itself (optional column). */
async function readSessionEmails(getJson) {
  const rows = (await getJson(`${BASE}/${FIELD_SHEET_ID}/values/${enc('field_sessions!A1:ZZ')}`)).values || []
  const head = (rows[0] || []).map(norm)
  const iId = head.indexOf('session_id'), iMail = head.indexOf('collector_email')
  if (iId < 0 || iMail < 0) throw new Error(`field_sessions has no ${iId < 0 ? 'session_id' : 'collector_email'} column`)
  const iCode = head.indexOf('collector_hr_code')                 // missing column: no session codes, the emails still work
  const byId = new Map(), codeById = new Map()
  rows.slice(1).forEach(r => { const id = norm(r?.[iId]), m = normEmail(r?.[iMail]), c = iCode >= 0 ? norm(r?.[iCode]) : ''; if (id && m) byId.set(id, m); if (id && c) codeById.set(id, c) })
  return { byId, codeById }
}

/**
 * Everything the panel needs, read once. Each half can fail on its own and the panel degrades to what it has:
 *   roster fails   -> HR-codes without names
 *   sessions fail  -> identity by the stored HR-code only
 * Returns { roster:{ok,list|error}, sessions:{ok,byId,codeById|error} }.
 */
export async function loadCollectorDirectory({ getJson = defaultGetJson } = {}) {
  const [ro, se] = await Promise.all([settle(readRoster(getJson)), settle(readSessionEmails(getJson))])
  return {
    roster: ro.ok ? { ok: true, list: ro.v } : { ok: false, error: ro.error },
    sessions: se.ok ? { ok: true, byId: se.v.byId, codeById: se.v.codeById } : { ok: false, error: se.error },
  }
}

// ── who is this ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** Roster lookups. The first person wins when the roster itself repeats an email or a code (the roster is being cleaned up). */
export function buildRosterIndex(list) {
  const byEmail = new Map(), byCode = new Map()
  ;(Array.isArray(list) ? list : []).forEach(p => {
    if (!p) return
    const e = normEmail(p.email), c = canonHr(p.code)
    if (e && !byEmail.has(e)) byEmail.set(e, p)
    if (c && !byCode.has(c)) byCode.set(c, p)
  })
  return { byEmail, byCode }
}

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })

/**
 * The collectors behind ONE pattern. group: { contributingRuns, rows } as viewRows() returns it (every run listed has at least one
 * of its own rows in group.rows, which is where its stored HR-code and collector_session_id come from). dir: loadCollectorDirectory().
 * Never throws; never returns the text "undefined".
 * Returns [{ key, label, code, name, count, runIds, mismatch, title }], most runs first, then by HR-code.
 */
export function collectorEntries(group, dir) {
  const runs = Array.isArray(group?.contributingRuns) ? group.contributingRuns.map(norm).filter(Boolean) : []
  if (!runs.length) return []
  const info = new Map()
  ;(Array.isArray(group?.rows) ? group.rows : []).forEach(r => {
    const id = norm(r?.run_id)
    if (id && !info.has(id)) info.set(id, { code: norm(r?.collector_hr_code), sessionId: norm(r?.collector_session_id) })
  })
  const emails = dir?.sessions?.ok && dir.sessions.byId instanceof Map ? dir.sessions.byId : null
  const sessionCodes = dir?.sessions?.ok && dir.sessions.codeById instanceof Map ? dir.sessions.codeById : null
  const idx = dir?.roster?.ok ? buildRosterIndex(dir.roster.list) : null

  const groups = new Map()                                      // identity key -> { runs, codes[], person, via }
  runs.forEach(runId => {
    const own = info.get(runId) || { code: '', sessionId: '' }
    // the run's own stored code first; when it is blank, the code on the collector's session record; the run id only if both are blank
    const sessCode = !own.code && sessionCodes ? norm(sessionCodes.get(own.sessionId)) : ''
    const i = { code: own.code || sessCode, sessionId: own.sessionId }
    const email = emails ? normEmail(emails.get(i.sessionId)) : ''
    let person = null, via = 'none'
    if (idx && email && idx.byEmail.has(email)) { person = idx.byEmail.get(email); via = 'email' }
    else if (idx && canonHr(i.code) && idx.byCode.has(canonHr(i.code))) { person = idx.byCode.get(canonHr(i.code)); via = email ? 'code-after-email' : 'code' }
    const key = email ? `e:${email}` : canonHr(i.code) ? `c:${canonHr(i.code)}` : `r:${runId}`
    if (!groups.has(key)) groups.set(key, { runs: [], codes: [], person: null, via: 'none', fromSession: [] })
    const g = groups.get(key)
    g.runs.push(runId)
    if (i.code) g.codes.push(i.code)
    if (sessCode) g.fromSession.push(runId)
    if (person && !g.person) { g.person = person; g.via = via }
  })

  const out = [...groups.entries()].map(([key, g]) => {
    const tally = new Map()                                     // the stored code that was written most often, as typed
    g.codes.forEach(c => tally.set(c, (tally.get(c) || 0) + 1))
    const stored = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''
    const name = norm(g.person?.name), rosterCode = norm(g.person?.code)
    const base = stored || g.runs[0]                            // no stored code: the run id stands in
    const label = name ? `${base} · ${name}` : base
    // The warning is STRICTER than the matching: finding a person tolerates spaces, dash variants and case, but a stored code only escapes
    // the warning when it differs from the roster's in LETTER CASE alone ('a-1275' vs 'A-1275'). A different code, digits only ('2229'), a
    // missing dash ('A2470'), a space or an en-dash all warn.
    const mismatch = !!(g.person && rosterCode && g.codes.some(c => norm(c).toLowerCase() !== rosterCode.toLowerCase()))
    const lines = []
    if (mismatch) {
      lines.push(`Stored in the session${tally.size > 1 ? 's' : ''}: ${[...tally.keys()].join(', ')}`)
      lines.push(`Roster has: ${rosterCode}${name ? ` · ${name}` : ''}`)
    } else if (!g.person && dir) {
      lines.push(!dir.roster?.ok ? 'Names could not be loaded.' : 'Not found in the roster.')
    }
    if (g.via === 'code-after-email') lines.push('Name matched by HR-code: the session\'s email is not in the roster.')
    if (g.fromSession.length) lines.push(`HR-code taken from the session record (the run's own code is blank${g.fromSession.length < g.runs.length ? ` in ${g.fromSession.length} of ${g.runs.length} runs` : ''}).`)
    if (!stored) lines.push('No HR-code stored: showing the run id.')
    lines.push(`Run${g.runs.length > 1 ? 's' : ''}: ${g.runs.join(', ')}`)
    return { key, label, code: stored, name, count: g.runs.length, runIds: g.runs.slice(), mismatch, title: lines.join('\n') }
  })
  out.sort((a, b) => b.count - a.count || natural(a.code || a.label, b.code || b.label) || natural(a.label, b.label))
  return out
}

/** One line for the panel when part of the directory could not be read; '' when everything is there. */
export function directoryNote(dir) {
  if (!dir) return ''
  const bits = []
  if (dir.roster && !dir.roster.ok) bits.push('names (the roster)')
  if (dir.sessions && !dir.sessions.ok) bits.push('collector emails (sessions)')
  return bits.length ? `Could not load ${bits.join(' and ')}: showing what is stored on the runs.` : ''
}
