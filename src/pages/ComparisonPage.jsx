/**
 * ComparisonPage.jsx — run comparisons between Field sessions
 * ============================================================================
 * Separate mode — collector never sees model answer before submitting.
 * Reads from the Google Sheet only (field_sessions + field_events), via
 * utils/comparisonSource.js. Firestore is not consulted for comparisons.
 * Falls back to Sheet for the 6 legacy model imports (no Firestore record).
 *
 * Flow:
 *   1. Enter match_id + half → resolve model session + list collector sessions
 *   2. Select collector session (or enter HR-code)
 *   3. Run comparison → show results inline
 *   4. Write to Sheet (comparison_detail + scores tabs)
 *
 * FIELD only. Scout and Audit untouched.
 */
import { useState, useEffect, useRef, useMemo } from 'react'
import { createSource } from '../utils/comparisonSource'
import { invoke } from '@tauri-apps/api/core'
import { useAuth } from '../hooks/useAuth.jsx'
import { compare } from '../utils/compareEngine'
import { MODULES_SPLIT, MODULE_LABELS } from '../utils/defectTypes'
import MultiFilter from '../components/MultiFilter'
import { scoreRows, rowMatchesEvents, summaryLine } from '../utils/comparisonScope'
import { writeComparisonResults, findExistingRun } from '../utils/comparisonSheet'
import { FIELD_SHEET_ID } from '../config/fieldConfig'
import { CURRENT_VERSION } from '../hooks/useUpdateCheck'
import { msToReadable } from '../utils/fieldSheetSync'
import { ALGORITHM_VERSION } from '../config/comparisonConfig'
import { isValidPreset, MSG as COMPARE_MSG } from '../utils/halvesCompare'
import { appendAlternateRecord, computeImpact, recordedNote } from '../utils/modelAlternates'
import { canEditAlternates, buildAlternateRecord, buildOptionalRecord, buildRetireRecord } from '../utils/modelAlternatesCore'

const SHEETS_BASE = `https://sheets.googleapis.com/v4/spreadsheets/${FIELD_SHEET_ID}`

async function getToken() {
  const token = await invoke('get_google_access_token_cmd')
  if (!token) throw new Error('Google auth required.')
  return token
}

// ── Data source ─────────────────────────────────────────────────────────────
// Every Firestore reader that used to live here is gone: loadFirestoreEvents,
// loadSheetEvents, resolveModelSession, loadSessionEvents, and groupsToAttrCols,
// the flattener that turned Firestore's nested groups into attr_* columns.
// Comparisons now read the Sheet only, through utils/comparisonSource.js, so
// there is no second format to translate from.


function VerdictBadge({ verdict }) {
  const colors = {
    correct:       { bg:'rgba(48,209,88,0.15)',   color:'#30D158' },
    missing_event: { bg:'rgba(255,69,58,0.15)',   color:'#FF453A' },
    extra_event:   { bg:'rgba(255,149,0,0.15)',   color:'#FF9500' },
    wrong_side:    { bg:'rgba(191,90,242,0.15)',  color:'#BF5AF2' },
    wrong_timestamp:{ bg:'rgba(100,210,255,0.15)',color:'#64D2FF' },
    wrong_extra:   { bg:'rgba(255,159,10,0.15)', color:'#FF9F0A' },
    missing_extra: { bg:'rgba(255,69,58,0.1)',   color:'#FF6B6B' },
  }
  const s = colors[verdict] || { bg:'rgba(255,255,255,0.08)', color:'var(--t-3)' }
  return (
    <span style={{ fontSize:10, fontWeight:700, background:s.bg, color:s.color,
      padding:'2px 7px', borderRadius:4, whiteSpace:'nowrap' }}>
      {verdict}
    </span>
  )
}

// Same palette as the module breakdown cards, so a badge in the table and a
// card above it read as the same thing.
const MODULE_COLOR = {
  A:'#FF453A', B:'#30D158', C:'#64D2FF', D:'#FFD60A', TO:'#BF5AF2', PRESSURE:'#E8590C',
}

const cellStyle = {
  padding:'3px 6px', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
}

const selStyle = {
  background:'var(--bg-3)', border:'1px solid var(--b-1)', borderRadius:6,
  padding:'5px 8px', fontSize:10, color:'var(--t-1)', outline:'none',
  maxWidth:150,
}

/**
 * preset (optional)  a half sent here by the Halves page's Compare button: { collectorSessionId, modelSessionId, matchId, half, collectorCode,
 * stored, fromHalves }. It pre-fills "Run by session ID" with those EXACT sessions and runs the comparison once, in memory, without the
 * video dialog. It never writes: the user reviews the result and presses "Write Results to Sheet" themselves, and the duplicate rule is
 * the same as for any run. Without a preset this page is exactly what it was.
 */
export default function ComparisonPage({ onBack, preset = null }) {
  const { profile, caps } = useAuth()
  const presetOk = isValidPreset(preset)
  const autoRan = useRef(false)
  // Alternate answers. Adding one needs the model-answer permission AND a signed-in @hudl.com address (everyone else sees the results, not the buttons).
  const canEditAlt = canEditAlternates(caps, profile)
  const [altState,  setAltState]  = useState({ status: 'idle', error: '' })   // the last read of model_alternates: none | ok | error
  const loadedRef = useRef(null)          // sessions, events and source of the LAST run: a re-run after recording needs no reload and no video dialog
  const [altDialog, setAltDialog] = useState(null)
  const [altBusy,   setAltBusy]   = useState(false)
  const [altNote,   setAltNote]   = useState('')
  const impactToken = useRef(0)           // the "how many collectors" figure is worked out in the background; closing the dialog or pressing Record cancels it

  const [matchId,      setMatchId]      = useState('')
  const [half,         setHalf]         = useState('')
  const [hrCode,       setHrCode]       = useState('')
  const [error,        setError]        = useState(preset && !presetOk ? COMPARE_MSG.badPreset : '')
  const [loading,      setLoading]      = useState(false)
  const [loadingMsg,   setLoadingMsg]   = useState('')

  const [modelSess,    setModelSess]    = useState(null)
  const [collSess,     setCollSess]     = useState(null)
  const [result,       setResult]       = useState(null)
  const [written,      setWritten]      = useState(false)
  const [existingRun,  setExistingRun]  = useState(null)   // an identical run already in the sheet
  // Local review video. Cleared at the start of every run so a new picker
  // opens and the previous file is unloaded — the next comparison may be a
  // different match entirely.
  // Run by session ID — bypasses the match/half/HR-code lookup entirely.
  const [bySessionId, setBySessionId] = useState(!!preset)
  const [modelSessionIdInput, setModelSessionIdInput] = useState(presetOk ? preset.modelSessionId : '')
  const [collSessionIdInput,  setCollSessionIdInput]  = useState(presetOk ? preset.collectorSessionId : '')
  const [videoUrl,  setVideoUrl]  = useState('')
  const [videoName, setVideoName] = useState('')
  // Remembered so "Reopen video" needs no second file picker.
  const [videoPath, setVideoPath] = useState('')
  const [popOpen,   setPopOpen]   = useState(false)
  // Confirmed by a pong from the pop-out. popOpen only says we created a
  // window; this says the channel actually carries messages, which is the thing
  // that was silently false while the banner claimed otherwise.
  const [popLinked, setPopLinked] = useState(false)
  const [videoNote, setVideoNote] = useState('')
  const resultsScrollRef = useRef(null)
  const [seekRow, setSeekRow] = useState(-1)   // briefly highlighted row
  // Detail-table filters. Arrays now, and an EMPTY array means "all" rather
  // than "none" — so a filter starts inert and clearing it stops filtering
  // instead of hiding every row.
  const [fEvents,   setFEvents]   = useState([])
  const [fVerdicts, setFVerdicts] = useState([])
  const [fModules,  setFModules]  = useState([])

  /**
   * Open the player in its own OS window.
   *
   * A second Tauri window loads index.html fresh, so the video URL, filename
   * and match status are passed in the query string — the two windows share no
   * React state. Seeks then travel as Tauri events.
   *
   * The URL is MARK's own local server (http://127.0.0.1:port/video), which is
   * reachable from either window, so nothing needs re-serving.
   */
  async function openVideoWindow(url, name, status) {
    console.log('[COMPARE][video] open requested', { url, name, status })
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow')

      // Reuse rather than recreate. Constructing a second WebviewWindow with a
      // label that already exists is the one operation here whose failure mode
      // is not well defined, and the previous version always closed-then-created
      // — a needless round trip that also left a window in flight.
      const existing = await WebviewWindow.getByLabel('mark-video')
      if (existing) {
        console.log('[COMPARE][video] reusing existing window')
        try {
          await existing.setFocus()
          // the file may have changed, so tell it what to load
          const { emit } = await import('@tauri-apps/api/event')
          await emit('mark:video-load', { url, name, status })
          setPopOpen(true)
          return true
        } catch (e) {
          console.warn('[COMPARE][video] reuse failed, recreating:', e)
          try { await existing.close() } catch {}
        }
      }

      // ABSOLUTE url. A relative 'index.html?…' is resolved by the webview
      // against the current document, and getting that wrong is the likeliest
      // way a create call ends up navigating the window that issued it rather
      // than opening a new one.
      const qs = new URLSearchParams({
        url, name: name || '', status: status || 'unknown',
      })
      // Everything goes in the HASH. main.jsx routes on it before importing the
      // app, so the pop-out never loads a page module, Firebase, or the auth
      // provider — and a hash cannot be stripped by URL normalisation the way a
      // query string can.
      const target = new URL(window.location.href)
      target.search = ''
      target.hash = '#video-player?' + qs.toString()
      console.log('[COMPARE][video] creating window at', target.href)

      const win = new WebviewWindow('mark-video', {
        url: target.href,
        title: 'MARK — ' + (name || 'video'),
        width: 960, height: 620, resizable: true, maximizable: true,
      })

      // Listeners must be awaited. `.once()` returns a promise for the
      // unlisten fn; firing before it resolves means the event is missed, which
      // would leave popOpen false for a window that did open.
      await win.once('tauri://created', () => {
        console.log('[COMPARE][video] created OK')
        setPopOpen(true)
      })
      await win.once('tauri://error', e => {
        console.error('[COMPARE][video] creation error:', e)
        setVideoNote('Could not open the video window: ' +
          (e?.payload || e?.message || 'unknown error'))
        setPopOpen(false)
      })
      await win.once('tauri://destroyed', () => {
        console.log('[COMPARE][video] window destroyed')
        setPopOpen(false)
      })

      // Ping once the window has had a moment to register its listeners, and
      // let the pong confirm the channel.
      setTimeout(async () => {
        try {
          const { emit } = await import('@tauri-apps/api/event')
          console.log('[COMPARE][link] pinging video window')
          await emit('mark:video-ping', { at: Date.now() })
        } catch (e) { console.warn('[COMPARE][link] ping failed:', e) }
      }, 900)

      // Belt and braces: if neither event lands, ask Tauri directly.
      setTimeout(async () => {
        try {
          const w = await WebviewWindow.getByLabel('mark-video')
          console.log('[COMPARE][video] post-create check, exists:', !!w)
          if (w) setPopOpen(true)
        } catch {}
      }, 700)

      return true
    } catch (e) {
      console.error('[COMPARE][video] open threw:', e)
      setVideoNote('Could not open the video window: ' + (e?.message || e))
      setPopOpen(false)
      return false
    }
  }

  async function closeVideoWindow() {
    setPopLinked(false)
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow')
      const w = await WebviewWindow.getByLabel('mark-video')
      if (w) await w.close()
    } catch {}
    setPopOpen(false)
  }

  // Listen for the pop-out's reply for as long as Comparison is open.
  useEffect(() => {
    let un = null, alive = true
    ;(async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')
        un = await listen('mark:video-pong', ev => {
          console.log('[COMPARE][link] pong from video window', ev.payload)
          if (alive) setPopLinked(true)
        })
      } catch (e) {
        console.warn('[COMPARE][link] could not listen for pong:', e)
      }
    })()
    return () => { alive = false; if (un) un() }
  }, [])

  // Options come from the RESULT, not a fixed list, so a verdict or module that
  // never occurs is not offered.
  const filterOptions = useMemo(() => {
    const rows = result?.detailRows || []
    const events = new Set(), verdicts = new Set(), modules = new Set()
    rows.forEach(r => {
      if (r.model_event_code) events.add(r.model_event_code)
      if (r.collector_event_code) events.add(r.collector_event_code)
      if (r.verdict) verdicts.add(r.verdict)
      if (r.event_module) modules.add(r.event_module)
    })
    return {
      events: [...events].sort(),
      verdicts: [...verdicts].sort(),
      modules: MODULES_SPLIT.filter(m => modules.has(m)),
    }
  }, [result])

  // ANY within a filter, AND across filters: a row must match one of the
  // selected events AND one of the selected verdicts AND one of the selected
  // modules. The original index is carried along so the seek highlight still
  // targets the right row after filtering.
  const shownRows = useMemo(() => {
    const rows = result?.detailRows || []
    return rows
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => {
        if (fEvents.length &&
            !fEvents.includes(row.model_event_code) &&
            !fEvents.includes(row.collector_event_code)) return false
        if (fVerdicts.length && !fVerdicts.includes(row.verdict)) return false
        if (fModules.length && !fModules.includes(row.event_module)) return false
        return true
      })
  }, [result, fEvents, fVerdicts, fModules])

  // ── Scope: rescore the cards for the selected event types ────────────────
  // View-only. `result` — what the engine produced and what gets written to
  // the sheet — is never changed; `shown` is what the score cards display.
  // Only the EVENT filter rescopes the score: narrowing by verdict or module
  // would rescore a meaningless subset (only the correct rows → 100%).
  const scopeActive = fEvents.length > 0
  const shown = useMemo(() => {
    if (!result || !fEvents.length) return result
    const rows = result.detailRows.filter(r => rowMatchesEvents(r, fEvents))
    return { ...result, ...scoreRows(rows, Object.keys(result.verdictCounts || {})) }
  }, [result, fEvents])

  const anyShape = useMemo(
    () => (result?.detailRows || []).some(r => r.model_shape), [result])

  // A preset runs once, on arrival (the states above already hold its session ids). It is not a button press, so it skips the video dialog.
  useEffect(() => {
    if (preset && presetOk && !autoRan.current) { autoRan.current = true; handleRun({ skipVideo: true }) }
  }, [])

  // Load a video after a pre-filled run (the run itself did not open the file dialog).
  async function chooseVideoAfterRun() {
    try {
      setVideoNote('')
      const path = await invoke('pick_video_file')
      if (!path) { setVideoNote('No video chosen. Results are unaffected.'); return }
      const url = await invoke('get_video_url', { path })
      const name = String(path).split(/[/\\]/).pop()
      setVideoUrl(url); setVideoName(name); setVideoPath(path)
      await openVideoWindow(url, name, result?.videoMatchStatus)
    } catch (e) { setVideoNote('Could not open that video: ' + (e?.message || e)) }
  }

  async function handleRun(opts) {
    const skipVideo = opts?.skipVideo === true       // a click passes the event here, which has no such field
    setError(''); setResult(null); setWritten(false)
    setFEvents([]); setFVerdicts([]); setFModules([])
    if (bySessionId) {
      if (!modelSessionIdInput.trim() || !collSessionIdInput.trim()) {
        setError('Both session IDs are required.'); return
      }
    } else if (!matchId.trim() || !half || !hrCode.trim()) {
      setError('Match ID, Half and Collector HR-Code are all required.'); return
    }

    // Fresh video every run — never reuse the previous file.
    // Locals, because the values are needed later in this same invocation and
    // state will not have flushed by then.
    let pickedUrl = '', pickedName = ''

    // a new run closes the old pop-out and forgets the old file
    await closeVideoWindow()
    setVideoUrl(''); setVideoName(''); setVideoPath(''); setVideoNote('')
    if (skipVideo) {
      setVideoNote('No video loaded: press "Choose video…" to load one. Results are unaffected.')
    } else try {
      setLoadingMsg('Choose the match video…')
      const path = await invoke('pick_video_file')
      if (path) {
        const url = await invoke('get_video_url', { path })
        const name = String(path).split(/[/\\]/).pop()
        setVideoUrl(url); setVideoName(name); setVideoPath(path)
        // Held in LOCALS as well. The open call further down used to read the
        // `videoUrl` state, which is still '' in this same invocation — React
        // has not re-rendered yet — so the `if` never fired and the window was
        // never created. The banner then reported it "closed" for a window that
        // had never existed.
        pickedUrl  = url
        pickedName = name
      } else {
        // Cancelling does not block the run: the scores never needed the video,
        // it is only there for the reviewer to verify events by eye.
        setVideoNote('No video loaded — the seek buttons are disabled. Results are unaffected.')
      }
    } catch (e) {
      setVideoNote('Could not open that video: ' + (e?.message || e))
    }

    setLoading(true)

    try {
      // ── 1–3. Sessions and events, ALL from the Sheet ────────────────────
      // Firestore is no longer read anywhere in this flow. Both sides come
      // from field_sessions / field_events — same tab, same columns, same
      // format — so there is nothing to translate between them. One source
      // object per run, so the lookup and the events share one snapshot.
      const src = createSource()
      let mSess, cSess

      if (bySessionId) {
        // The escape hatch: direct lookup, ignoring match_id, half and
        // is_model, so a mislabelled row is still reachable.
        setLoadingMsg('Looking up sessions by ID…')
        mSess = await src.findById(modelSessionIdInput.trim())
        if (!mSess) { setError(`No session "${modelSessionIdInput.trim()}" in field_sessions.`); return }
        cSess = await src.findById(collSessionIdInput.trim())
        if (!cSess) { setError(`No session "${collSessionIdInput.trim()}" in field_sessions.`); return }
        if (mSess.session_id === cSess.session_id) {
          setError('The model and collector session IDs are the same session.'); return
        }
      } else {
        setLoadingMsg('Looking up model answer…')
        mSess = await src.findSession({ matchId, half, isModel: true })
        if (!mSess) {
          const seen = await src.candidatesFor({ matchId, half })
          console.warn('[COMPARE] no model answer. Sessions for this match:', seen)
          setError(`No model answer found for match ${matchId} ${half}.`
            + (seen.length ? ` ${seen.length} other session(s) exist for this match — `
              + 'see the console, or use Run by session ID.' : '')); return
        }
        setLoadingMsg('Looking up collector session…')
        cSess = await src.findSession({ matchId, half, hrCode, isModel: false })
        if (!cSess) {
          const seen = await src.candidatesFor({ matchId, half })
          console.warn('[COMPARE] no collector session. Sessions for this match:', seen)
          setError(`No collector session found for match ${matchId} ${half} HR-Code ${hrCode}.`
            + ' See the console for what exists, or use Run by session ID.'); return
        }
      }
      setModelSess(mSess)
      setCollSess(cSess)

      setLoadingMsg('Loading model events…')
      const mEvents = await src.loadEvents(mSess.session_id)
      console.log('[COMPARE] model', mSess.session_id, '→', mEvents.length, 'events')
      if (mEvents.length === 0)
        throw new Error(`Model session "${mSess.session_id}" has 0 events in field_events.`)

      setLoadingMsg('Loading collector events…')
      const cEvents = await src.loadEvents(cSess.session_id)
      console.log('[COMPARE] collector', cSess.session_id, '→', cEvents.length, 'events')

      // Alternate answers recorded for THIS model. An unreadable tab never blocks the run, but it blocks Write (see handleWriteToSheet).
      setLoadingMsg('Reading alternate answers…')
      const alts = await src.getAlternates(mSess.session_id)
      setAltState({ status: alts.status, error: alts.error || '' }); setAltNote(''); setAltDialog(null)

      // 4. Run comparison
      setLoadingMsg('Running comparison…')
      const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2,6)}`
      console.log('[COMPARE] calling compare(), modelSessionId:', mSess.session_id)
      const compResult = compare(
        { ...mSess, session_id: mSess.session_id },
        mEvents,
        { ...cSess, session_id: cSess.session_id },
        cEvents,
        { modelSessionId: mSess.session_id, runId, alternateRecords: alts.status === 'ok' ? alts.records : [] }
      )
      console.log('[COMPARE] result:', compResult.score, compResult.verdictCounts)
      setResult({ ...compResult, runId })
      loadedRef.current = { src, mSess, cSess, mEvents, cEvents, altRecords: alts.status === 'ok' ? alts.records : [] }

      // The pop-out needs videoMatchStatus, which only exists after compare(),
      // so it opens here rather than at file-pick time.
      if (pickedUrl) {
        await openVideoWindow(pickedUrl, pickedName, compResult.videoMatchStatus)
      }
      setWritten(false); setExistingRun(null)

    } catch(e) {
      console.error('[COMPARE CRASH]', e, e?.stack)
      setError(e.message || String(e))
    } finally {
      setLoading(false); setLoadingMsg('')
    }
  }

  async function handleWriteToSheet() {
    if (!result || !modelSess || !collSess) return
    if (altState.status === 'error') {
      setError('Alternate answers could not be read, so this score may be missing them and nothing was written: ' + altState.error)
      return
    }
    setLoading(true); setLoadingMsg('Writing to Sheet…')
    try {
      const mSessNorm = { ...modelSess,
        session_id: modelSess.sessionId || modelSess.session_id,  // Firestore uses sessionId
        collector_hr_code: modelSess.collectorHrCode || modelSess.collector_hr_code || '',
      }
      const cSessNorm = { ...collSess,
        session_id: collSess.sessionId || collSess.session_id,
        collector_hr_code: collSess.collectorHrCode || collSess.collector_hr_code || '',
      }
      // Same model + collector + tolerance version + algorithm version means
      // byte-identical rows, so show the earlier run rather than appending a
      // duplicate the cross-collector report would double-count.
      //
      // FAIL CLOSED. If the check itself cannot complete we do not know whether
      // a duplicate exists, and writing on a guess is the worse outcome — it is
      // what produced the duplicate rows. So a failed check blocks the write
      // and reports it.
      let prior
      try {
        prior = await findExistingRun(mSessNorm.session_id, cSessNorm.session_id, result.variantsFingerprint || '')
      } catch (checkErr) {
        console.error('[COMPARE] duplicate check failed', checkErr)
        setError('Could not check for an existing run, so nothing was written: '
          + (checkErr.message || String(checkErr))
          + ' — the sheet is unchanged. Try again.')
        return
      }

      if (prior) {
        setExistingRun(prior)
        setWritten(true)
        return
      }

      setExistingRun(null)
      await writeComparisonResults(mSessNorm, cSessNorm, result, result.runId)
      setWritten(true)
    } catch(e) {
      console.error('[COMPARE WRITE CRASH]', e, e?.stack)
      setError(e.message || String(e))
    } finally { setLoading(false); setLoadingMsg('') }
  }

  // ── Alternate answers: record, retire, re-run ─────────────────────────────────────────────────────────────────────────
  // Re-run the SAME two sessions with the alternates as they are NOW (a fresh read of the tab). In memory only: nothing reaches the results tabs.
  async function recompute(note) {
    const L = loadedRef.current; if (!L) return
    const alts = await L.src.getAlternates(L.mSess.session_id, { fresh: true })
    setAltState({ status: alts.status, error: alts.error || '' })
    L.altRecords = alts.status === 'ok' ? alts.records : []
    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2,6)}`
    const r = compare({ ...L.mSess, session_id: L.mSess.session_id }, L.mEvents, { ...L.cSess, session_id: L.cSess.session_id }, L.cEvents,
      { modelSessionId: L.mSess.session_id, runId, alternateRecords: alts.status === 'ok' ? alts.records : [] })
    setResult({ ...r, runId }); setWritten(false); setExistingRun(null); setAltNote(note || '')
  }
  const eventBySeq = (list, seq) => list.find(e => String(e.event_seq ?? '').trim() === String(seq ?? '').trim()) || null
  const evText = e => `${e.event_code} · ${e.team || 'no team'} · ${msToReadable(e.video_time_ms)}`
  // Open the confirmation for ONE action; the record is built here so the dialog shows exactly what would be written.
  function askAlt(kind, row, optional, warning) {
    const L = loadedRef.current; if (!L || !profile?.email) return
    try {
      let record, lines = [], title
      if (kind === 'alternate') {
        const primary = eventBySeq(L.mEvents, row.model_event_seq), coll = eventBySeq(L.cEvents, row.collector_event_seq)
        if (!primary || !coll) throw new Error('That event is not in the loaded sessions any more. Run the comparison again.')
        record = buildAlternateRecord({ modelSessionId: L.mSess.session_id, primary, collectorEvent: coll, addedBy: profile.email })
        title = row.has_alternate ? 'Replace the alternate answer' : 'Accept as alternate answer'
        lines = [`Model event (the primary, kept): ${evText(primary)}`, `Collector's event (becomes the alternate): ${evText(coll)}`,
          'From now on a collector who tags EITHER one at this moment is scored against the better of the two.',
          ...(row.has_alternate ? [`This REPLACES the current alternate (${row.alt_event_code}).`] : [])]
      } else if (kind === 'optional') {
        const coll = eventBySeq(L.cEvents, row.collector_event_seq)
        if (!coll) throw new Error('That event is not in the loaded sessions any more. Run the comparison again.')
        record = buildOptionalRecord({ modelSessionId: L.mSess.session_id, collectorEvent: coll, collectorSessionId: L.cSess.session_id, addedBy: profile.email })
        title = 'Accept as optional event'
        lines = [`Collector's event: ${evText(coll)}`, 'It becomes an OPTIONAL event of the model: a collector who tags it is not penalised, and one who does not is not marked missing. It counts in no denominator.']
      } else if (warning) {
        // an ignored record (orphaned or invalid): it changes no score, but it stays in the warnings until it is retired
        record = buildRetireRecord({ modelSessionId: L.mSess.session_id, eventSeq: warning.event_seq, anchorEventCode: warning.recorded_event_code,
          anchorVideoTimeMs: warning.recorded_video_time_ms, addedBy: profile.email })
        title = 'Remove this ignored record'
        lines = [`event_seq ${warning.event_seq}: recorded ${warning.recorded_event_code || '—'} at ${warning.recorded_video_time_ms || '—'} ms. ${warning.reason}.`,
          'It is not used in any score now: removing it only clears this warning. Earlier records stay in the tab as history.']
      } else {
        const primary = optional ? null : eventBySeq(L.mEvents, row.model_event_seq)
        record = buildRetireRecord({ modelSessionId: L.mSess.session_id, eventSeq: optional ? optional.event_seq : row.model_event_seq,
          anchorEventCode: optional ? optional.event_code : primary?.event_code, anchorVideoTimeMs: optional ? optional.video_time_ms : primary?.video_time_ms, addedBy: profile.email })
        title = optional ? 'Remove this optional event' : 'Remove the alternate answer'
        lines = [optional ? `Optional event: ${optional.event_code} · ${msToReadable(optional.video_time_ms)}` : `Alternate of ${row.model_event_code}: ${row.alt_event_code}`, 'Earlier records stay in the tab as history.']
      }
      setAltDialog({ kind, title, lines, record, error: '', impact: { status: 'computing' } })
      estimateImpact(record)
    } catch (e) { setAltNote(e.message || String(e)) }
  }
  // How many collectors of this half would get a different result if this one record were in force and they were compared again.
  async function estimateImpact(record) {
    const L = loadedRef.current, my = ++impactToken.current, stopped = () => impactToken.current !== my
    const put = impact => { if (!stopped()) setAltDialog(d => (d && d.record === record ? { ...d, impact } : d)) }
    try {
      const sessions = await L.src.collectorSessionsOf(L.mSess), collectors = []
      for (let i = 0; i < sessions.length; i++) {
        if (stopped()) return
        collectors.push({ session: sessions[i], events: await L.src.loadEvents(sessions[i].session_id) })
        if (i % 6 === 5) await new Promise(r => setTimeout(r, 0))     // gathering the events of a big half must not freeze the dialog either
      }
      const out = await computeImpact({ modelSess: L.mSess, modelEvents: L.mEvents, records: L.altRecords, newRecord: record, collectors, shouldStop: stopped })
      if (!out.cancelled) put({ status: 'ok', ...out })
    } catch (e) { put({ status: 'error', error: e?.message || String(e) }) }
  }
  async function confirmAlt() {
    const d = altDialog; if (!d) return
    impactToken.current++                                    // Record never waits for the figure: stop calculating it
    setAltBusy(true)
    try {
      const out = await appendAlternateRecord(d.record)
      setAltDialog(null)
      await recompute(recordedNote(d.kind, out))
    } catch (e) { setAltDialog(x => ({ ...x, error: e.message || String(e) })) }
    finally { setAltBusy(false) }
  }

  const vc = shown?.verdictCounts || {}

  return (
    <div style={{ height:'100vh', display:'flex', flexDirection:'column',
      background:'var(--bg)', color:'var(--t-1)', overflow:'hidden' }}>

      {/* Top bar */}
      <div style={{ flexShrink:0, height:48, background:'var(--bg-2)',
        borderBottom:'1px solid var(--b-1)', display:'flex', alignItems:'center',
        padding:'0 16px', gap:12 }}>
        <button onClick={onBack} style={{ background:'none', border:'none',
          color:'var(--t-3)', cursor:'pointer', fontSize:11, padding:'4px 8px', borderRadius:6 }}>
          {preset?.fromHalves ? '← Back to Halves' : '← Back'}
        </button>
        <div style={{ width:1, height:20, background:'var(--b-1)' }}/>
        <div style={{ fontFamily:'JetBrains Mono,monospace', fontSize:9, fontWeight:800,
          color:'#64D2FF', letterSpacing:1.5, background:'rgba(100,210,255,0.1)',
          padding:'2px 8px', borderRadius:4 }}>
          COMPARISON
        </div>
        <div style={{ flex:1 }}/>
      </div>

      {altDialog && (
        <div data-testid="alt-dialog" style={{ position:'fixed', inset:0, zIndex:60, background:'rgba(0,0,0,0.55)', display:'flex', alignItems:'center', justifyContent:'center' }}>
          <div className="card" style={{ width:480, maxWidth:'92vw', padding:20 }}>
            <div style={{ fontSize:14, fontWeight:700, marginBottom:8 }}>{altDialog.title}</div>
            {altDialog.lines.map((l, i) => <div key={i} style={{ fontSize:11, color:'var(--t-2)', lineHeight:1.5, marginBottom:4 }}>{l}</div>)}
            {altDialog.impact && (
              <div data-testid="alt-impact" style={{ fontSize:11, lineHeight:1.5, color:'var(--t-1)', margin:'8px 0', padding:'6px 10px', borderRadius:6, background:'rgba(100,210,255,0.07)', border:'1px solid rgba(100,210,255,0.25)' }}>
                {altDialog.impact.status === 'computing' ? 'Checking how many collectors this affects…'
                  : altDialog.impact.status === 'error' ? `Could not work out how many collectors this affects (${altDialog.impact.error}). You can still record it.`
                  : altDialog.impact.changed === 0 ? `No collector's result of this match and half (${altDialog.impact.total} checked) would change.${altDialog.impact.failed ? ` ${altDialog.impact.failed} could not be checked.` : ''}`
                  : <>If re-compared, <b>{altDialog.impact.changed} of {altDialog.impact.total}</b> collector{altDialog.impact.total === 1 ? '' : 's'} of this match and half would get a different result ({altDialog.impact.scoreChanged} a different score).{altDialog.impact.failed ? ` ${altDialog.impact.failed} could not be checked.` : ''} This is a decision about the MODEL, not about this collector. Stored runs never change; nothing is re-scored until someone compares again.</>}
              </div>
            )}
            <div data-testid="alt-dialog-sheetonly" style={{ fontSize:11, lineHeight:1.5, color:'#FFD60A', margin:'10px 0', padding:'6px 10px', borderRadius:6, background:'rgba(255,214,10,0.08)', border:'1px solid rgba(255,214,10,0.30)' }}>
              This is recorded in the Sheet only (tab model_alternates). Firestore is not updated. Nothing is written to the comparison results until you press "Write Results to Sheet".
            </div>
            {altDialog.error && <div data-testid="alt-dialog-error" style={{ fontSize:11, color:'#FF453A', marginBottom:8, whiteSpace:'pre-wrap' }}>{altDialog.error}</div>}
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button data-testid="alt-cancel" onClick={() => { impactToken.current++; setAltDialog(null) }} disabled={altBusy} style={{ ...selStyle, cursor:'pointer', fontSize:11, padding:'6px 14px' }}>Cancel</button>
              <button data-testid="alt-confirm" className="btn-orange" onClick={confirmAlt} disabled={altBusy} style={{ padding:'6px 16px', fontSize:11 }}>{altBusy ? 'Recording…' : 'Record'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Content */}
      {/* Video on top at full width, results scrolling independently beneath.
          The video is OUTSIDE the scroll container so it stays put while the
          reviewer works down the table — that is the whole point of the layout.
          minHeight:0 on both is what lets the lower pane actually scroll rather
          than growing the page. */}
      <div style={{ flex:1, display:'flex', flexDirection:'column', minHeight:0 }}>

        {/* The player lives in its own OS window now, so the main window only
            reports the link and offers to reopen it. Reopening reuses the
            remembered path — no second file picker. */}
        {result && videoPath && (
          <div style={{ flexShrink:0, padding:'10px 24px 0' }}>
            <div className="card" style={{ padding:'9px 14px', display:'flex',
              alignItems:'center', gap:10 }}>
              <span style={{ width:7, height:7, borderRadius:'50%', flexShrink:0,
                background: popLinked ? '#30D158' : popOpen ? '#FFD60A' : 'var(--t-3)' }}/>
              <span style={{ fontSize:11, color:'var(--t-2)', flex:1, overflow:'hidden',
                textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {!popOpen
                  ? <>Video window closed. Seek buttons are disabled.</>
                  : popLinked
                    ? <>Video window linked — <b>{videoName}</b>. Seek buttons control it.</>
                    : <>Video window open — <b>{videoName}</b> — but not answering yet.
                        If seeks do nothing, close and reopen it.</>}
              </span>
              {popOpen ? (
                <button onClick={closeVideoWindow}
                  style={{ padding:'5px 11px', fontSize:11, background:'transparent',
                    border:'1px solid var(--b-1)', borderRadius:6, color:'var(--t-3)',
                    cursor:'pointer' }}>Close video</button>
              ) : (
                <button onClick={async () => {
                    setVideoNote('')
                    const url = videoUrl || await invoke('get_video_url', { path: videoPath })
                    setVideoUrl(url)
                    await openVideoWindow(url, videoName, result.videoMatchStatus)
                  }}
                  className="btn-orange"
                  style={{ padding:'5px 12px', fontSize:11 }}>Reopen video</button>
              )}
            </div>
          </div>
        )}

        {/* 1500px, not 760. The detail table's fixed columns alone come to
            682px, which left 23px per attribute column at the old width and
            forced a horizontal scrollbar. At 1500 the two flexing columns get
            roughly 400px each on a 1920 monitor, and the cap still collapses to
            the viewport on a laptop. */}
        <div style={{ flex:1, overflowY:'auto', minHeight:0, padding:24,
          maxWidth:1500, margin:'0 auto', width:'100%' }} ref={resultsScrollRef}>

        {/* Input form */}
        <div className="card" style={{ padding:20, marginBottom:16 }}>
          <div style={{ fontSize:14, fontWeight:700, color:'var(--t-1)', marginBottom:16 }}>
            Run Comparison
          </div>

          {/* The escape hatch for any lookup problem — a wrong match_id, a
              half stored as "1" instead of "1H", a mislabelled is_model. The
              IDs are matched directly against session_id, so none of those
              fields are consulted. */}
          <label style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12,
            fontSize:11, color:'var(--t-2)', cursor:'pointer', width:'fit-content' }}>
            <input type="checkbox" checked={bySessionId}
              onChange={e => setBySessionId(e.target.checked)}
              style={{ accentColor:'var(--p2)', cursor:'pointer' }}/>
            Run by session ID
          </label>

          {bySessionId ? (
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginBottom:14 }}>
              {[
                ['Model session ID', modelSessionIdInput, setModelSessionIdInput, 'model_1366067_1H'],
                ['Collector session ID', collSessionIdInput, setCollSessionIdInput, 'field_…'],
              ].map(([label, val, set, ph]) => (
                <div key={label}>
                  <div style={{ fontSize:10, fontWeight:700, color:'var(--t-3)',
                    letterSpacing:0.8, marginBottom:4, textTransform:'uppercase' }}>{label}</div>
                  <input value={val} onChange={e => set(e.target.value)} placeholder={ph}
                    style={{ width:'100%', background:'var(--bg-3)', border:'1px solid var(--b-1)',
                      borderRadius:7, padding:'8px 12px', fontSize:12, color:'var(--t-1)',
                      fontFamily:'JetBrains Mono,monospace', outline:'none',
                      boxSizing:'border-box' }}/>
                </div>
              ))}
            </div>
          ) : (
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:10, marginBottom:14 }}>
            <div>
              <div style={{ fontSize:10, fontWeight:700, color:'var(--t-3)',
                letterSpacing:0.8, marginBottom:4, textTransform:'uppercase' }}>
                Match ID
              </div>
              <input value={matchId} onChange={e=>setMatchId(e.target.value)}
                placeholder="e.g. 1454815"
                style={{ width:'100%', background:'var(--bg-3)', border:'1px solid var(--b-1)',
                  borderRadius:7, padding:'8px 12px', fontSize:13, color:'var(--t-1)',
                  fontFamily:'JetBrains Mono,monospace', outline:'none', boxSizing:'border-box' }}/>
            </div>
            <div>
              <div style={{ fontSize:10, fontWeight:700, color:'var(--t-3)',
                letterSpacing:0.8, marginBottom:4, textTransform:'uppercase' }}>
                Half
              </div>
              <div style={{ display:'flex', gap:6 }}>
                {['1H','2H'].map(h => (
                  <button key={h} onClick={()=>setHalf(h)}
                    style={{ flex:1, padding:'8px 0', fontSize:13, fontWeight:700,
                      background: half===h ? 'rgba(100,210,255,0.15)' : 'var(--bg-3)',
                      border:`1px solid ${half===h ? '#64D2FF' : 'var(--b-1)'}`,
                      borderRadius:7, color:half===h?'#64D2FF':'var(--t-2)', cursor:'pointer' }}>
                    {h}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div style={{ fontSize:10, fontWeight:700, color:'var(--t-3)',
                letterSpacing:0.8, marginBottom:4, textTransform:'uppercase' }}>
                Collector HR-Code
              </div>
              <input value={hrCode} onChange={e=>setHrCode(e.target.value)}
                placeholder="e.g. 3416"
                style={{ width:'100%', background:'var(--bg-3)', border:'1px solid var(--b-1)',
                  borderRadius:7, padding:'8px 12px', fontSize:13, color:'var(--t-1)',
                  fontFamily:'JetBrains Mono,monospace', outline:'none', boxSizing:'border-box' }}/>
            </div>
          </div>
          )}

          {error && (
            <div style={{ fontSize:11, color:'#FF453A', background:'rgba(255,69,58,0.08)',
              padding:'8px 12px', borderRadius:6, marginBottom:12 }}>
              {error}
            </div>
          )}

          <button className="btn-orange" style={{ width:'100%', padding:'10px 0', fontSize:13 }}
            disabled={loading} onClick={handleRun}>
            {loading ? loadingMsg : 'Run Comparison'}
          </button>
        </div>

        {/* A comparison opened from the Halves page: what is stored for this half, and what this run says. Nothing has been written. */}
        {preset && presetOk && (
          <div data-testid="preset-banner" style={{ background:'rgba(232,89,12,0.07)', border:'1px solid rgba(232,89,12,0.28)', borderRadius:7,
            padding:'9px 12px', marginBottom:12, fontSize:11, color:'var(--t-2)', lineHeight:1.7 }}>
            <div><b>Opened from Halves</b> · match {preset.matchId} {preset.half}{preset.collectorCode ? ` · collector ${preset.collectorCode}` : ''}{preset.collectorName ? ` (${preset.collectorName})` : ''}</div>
            <div data-testid="stored-run">
              {preset.stored
                ? <>Stored result: <b>{preset.stored.score === null || preset.stored.score === undefined ? 'no score' : `${preset.stored.score}%`}</b> · algorithm <b>{preset.stored.recorded ? preset.stored.algorithm : 'not recorded'}</b> (current {ALGORITHM_VERSION}) · run {preset.stored.runId || '?'}{preset.stored.at ? ` · ${preset.stored.at.replace('T', ' ').slice(0, 16)}` : ''}{preset.stored.stale ? ' · stale: the match or half was edited after it' : ''}</>
                : <>No stored run for this half.</>}
            </div>
            {loading && <div data-testid="preset-running">Running the comparison…</div>}
            {result && (
              <div data-testid="this-run">
                This run: <b>{result.score}%</b> · algorithm <b>{ALGORITHM_VERSION}</b>.{' '}
                {preset.stored && preset.stored.current
                  ? 'The stored result already used the current algorithm, so pressing Write Results will say it is already in the sheet.'
                  : 'Nothing has been written. Review it, then press "Write Results to Sheet" if you want it recorded.'}
              </div>)}
          </div>
        )}

        {/* Results */}
        {videoNote && (
          <div style={{ background:'rgba(255,214,10,0.07)', border:'1px solid rgba(255,214,10,0.25)',
            borderRadius:7, padding:'9px 12px', marginBottom:12, fontSize:11, color:'var(--t-2)' }}>
            {videoNote}
            {preset && result && !videoUrl && (
              <button data-testid="choose-video" onClick={chooseVideoAfterRun} className="btn-orange" style={{ marginLeft:10, padding:'4px 11px', fontSize:11 }}>Choose video…</button>
            )}
          </div>
        )}

        {result && (
          <>
            {/* Session info */}
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginBottom:12 }}>
              {[
                { label:'Model', sess:modelSess, color:'#30D158' },
                { label:'Collector', sess:collSess, color:'#64D2FF' },
              ].map(({ label, sess, color }) => (
                <div key={label} className="card" style={{ padding:12 }}>
                  <div style={{ fontSize:9, fontWeight:800, color, letterSpacing:1,
                    marginBottom:6, textTransform:'uppercase' }}>{label}</div>
                  <div style={{ fontSize:11, color:'var(--t-2)', fontFamily:'JetBrains Mono,monospace' }}>
                    {sess?.session_id?.slice(0,24)}…
                  </div>
                  <div style={{ fontSize:10, color:'var(--t-3)', marginTop:2 }}>
                    v{sess?.model_version || '—'} · {sess?.model_source || (sess?.is_model==='1'?'model':'collector')}
                  </div>
                </div>
              ))}
            </div>

            {/* Score card */}
            <div className="card" style={{ padding:20, marginBottom:12 }}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                marginBottom:12 }}>
                <div style={{ fontSize:14, fontWeight:700 }}>Score</div>
                {result.videoMatchStatus !== 'ok' && (
                  <div style={{ fontSize:10, color:'#FF9500', background:'rgba(255,149,0,0.1)',
                    padding:'3px 8px', borderRadius:4 }}>
                    ⚠ video: {result.videoMatchStatus}
                  </div>
                )}
              </div>
              {scopeActive && (
                // Makes it unmistakable that the figures below are a subset.
                <div style={{ fontSize:11, fontWeight:700, color:'#FFD60A', marginBottom:6,
                  padding:'5px 10px', borderRadius:6, background:'rgba(255,214,10,0.10)',
                  border:'1px solid rgba(255,214,10,0.35)', display:'inline-block' }}>
                  Showing score for: {fEvents.join(', ')}
                </div>
              )}
              <div style={{ display:'flex', alignItems:'baseline', gap:8, marginBottom:16 }}>
                <span style={{ fontSize:48, fontWeight:900,
                  color: shown.score >= 90 ? '#30D158' : shown.score >= 75 ? '#FFD60A' : '#FF453A' }}>
                  {shown.score !== null ? shown.score : '—'}
                </span>
                {shown.score !== null && <span style={{ fontSize:20, color:'var(--t-3)' }}>%</span>}
              </div>

              <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:8 }}>
                {[
                  { key:'correct',       label:'Correct',    color:'#30D158' },
                  { key:'missing_event', label:'Missing',    color:'#FF453A' },
                  { key:'extra_event',   label:'Extra',      color:'#FF9500' },
                  { key:'wrong_event',   label:'Wrong event',color:'#FF453A' },
                  // recorded for feedback, excluded from the percentage
                  { key:'wrong_side',    label:'Wrong side', color:'#BF5AF2', unscored:true },
                  { key:'wrong_timestamp',label:'Wrong time',color:'#64D2FF' },
                  { key:'wrong_extra',   label:'Wrong extra',color:'#FF9F0A' },
                  { key:'missing_extra', label:'Miss extra', color:'#FF6B6B' },
                ].map(({ key, label, color, unscored }) => (
                  <div key={key} style={{ background:'var(--bg-3)', borderRadius:8,
                    padding:'8px', textAlign:'center',
                    // dimmed and outlined so it reads as information, not a penalty
                    opacity: unscored ? 0.55 : 1,
                    border: unscored ? '1px dashed var(--b-2)' : 'none' }}
                    title={unscored ? 'Recorded for review but excluded from the score' : ''}>
                    <div style={{ fontSize:20, fontWeight:800, color }}>{vc[key] || 0}</div>
                    <div style={{ fontSize:9, color:'var(--t-3)', marginTop:2 }}>{label}</div>
                    {unscored && (
                      <div style={{ fontSize:8, color:'var(--t-3)', marginTop:1,
                        fontStyle:'italic' }}>not scored</div>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ marginTop:12, fontSize:10, color:'var(--t-3)' }}>
                {summaryLine(shown, result)}
              </div>
              {result.scopeWarning && (
                // The model's scope could not be turned into a filter: say so. Never a silent zero, never a silent no-op.
                <div data-testid="scope-warning" style={{ marginTop:8, fontSize:11, lineHeight:1.5, color:'#FFD60A', padding:'6px 10px',
                  borderRadius:6, background:'rgba(255,214,10,0.08)', border:'1px solid rgba(255,214,10,0.30)' }}>
                  ⚠ {result.scopeWarning}
                </div>
              )}
              {altState.status === 'error' && (
                <div data-testid="alt-error" style={{ marginTop:8, fontSize:11, lineHeight:1.5, color:'#FF453A', padding:'6px 10px', borderRadius:6,
                  background:'rgba(255,69,58,0.08)', border:'1px solid rgba(255,69,58,0.30)' }}>
                  ⚠ Alternate answers could not be read: {altState.error} This run does NOT use them, so "Write Results to Sheet" is disabled.
                </div>
              )}
              {(result.alternateCount > 0 || result.optionalEventCount > 0) && (
                <div data-testid="alt-info" style={{ marginTop:8, fontSize:11, lineHeight:1.5, color:'var(--t-2)', padding:'6px 10px', borderRadius:6,
                  background:'rgba(100,210,255,0.07)', border:'1px solid rgba(100,210,255,0.25)' }}>
                  This run uses {result.alternateCount} alternate answer{result.alternateCount === 1 ? '' : 's'} and {result.optionalEventCount} optional event{result.optionalEventCount === 1 ? '' : 's'} recorded for this model
                  (fingerprint {result.variantsFingerprint}). They live in the Sheet only (tab model_alternates): Firestore is not updated.
                </div>
              )}
              {(result.alternateWarnings || []).length > 0 && (
                <div data-testid="alt-warnings" style={{ marginTop:8, fontSize:11, lineHeight:1.5, color:'#FFD60A', padding:'6px 10px', borderRadius:6,
                  background:'rgba(255,214,10,0.08)', border:'1px solid rgba(255,214,10,0.30)' }}>
                  ⚠ {result.alternateWarnings.length} recorded {result.alternateWarnings.length === 1 ? 'answer was' : 'answers were'} IGNORED (not used in this score):
                  {result.alternateWarnings.map((w, i) => (
                    <div key={i} data-testid="alt-warning" style={{ marginLeft:12 }}>
                      event_seq {w.event_seq}: recorded {w.recorded_event_code || '—'} at {w.recorded_video_time_ms || '—'} ms — {w.reason}
                      {canEditAlt && !altBusy && altState.status !== 'error' && <button data-testid="act-retire-warning" onClick={() => askAlt('retire', null, null, w)} style={{ ...selStyle, cursor:'pointer', fontSize:9, padding:'1px 6px', marginLeft:8 }}>Remove</button>}
                    </div>
                  ))}
                </div>
              )}
              {altNote && (
                <div data-testid="alt-note" style={{ marginTop:8, fontSize:11, lineHeight:1.5, color:'#30D158', padding:'6px 10px', borderRadius:6,
                  background:'rgba(48,209,88,0.08)', border:'1px solid rgba(48,209,88,0.28)' }}>{altNote}</div>
              )}
              {(result.outOfScopeCount || 0) > 0 && (
                // Not scored, not matched, not written to the sheet: shown here so nothing the collector tagged is hidden.
                <details data-testid="out-of-scope" style={{ marginTop:8, fontSize:11, color:'var(--t-2)' }}>
                  <summary style={{ cursor:'pointer' }}>
                    {result.outOfScopeCount} collector event{result.outOfScopeCount === 1 ? '' : 's'} out of scope (not scored): the model covers {(result.scopeEventIds || []).join(', ')}
                  </summary>
                  <div style={{ maxHeight:180, overflowY:'auto', marginTop:6, fontFamily:'JetBrains Mono,monospace', fontSize:10, lineHeight:1.6 }}>
                    {result.outOfScope.slice(0, 500).map((e, i) => (
                      <div key={i}>{msToReadable(e.video_time_ms)} · {e.event_code}{e.team ? ` · ${e.team}` : ''}</div>
                    ))}
                    {result.outOfScope.length > 500 && <div>…and {result.outOfScope.length - 500} more</div>}
                  </div>
                </details>
              )}
            </div>

            {/* ── Module breakdown ─────────────────────────────────────────
                Pressure is its own module here, lifted out of C, so this will
                NOT match Audit's C. Deliberate — Audit can follow later.
                A module the model answer does not cover reads "no data", never
                0% and never 100%. ───────────────────────────────────────── */}
            {shown.moduleStats && (
              <div className="card" style={{ padding:16, marginBottom:14 }}>
                <div style={{ display:'flex', alignItems:'baseline', gap:10, marginBottom:4 }}>
                  <div style={{ fontSize:14, fontWeight:700 }}>By module</div>
                  <div style={{ fontSize:10, color:'var(--t-3)' }}>
                    denominator is the model answer's events for that module
                  </div>
                </div>

                {/* Scope filtering is gone, so a collector who only worked one
                    module now shows 0% on the rest and a low overall. That is
                    arithmetically right but easy to misread as bad work, so say
                    plainly what the collector actually covered. */}
                {(() => {
                  // A detail row exists for every model event; verdict
                  // 'missing_event' means the collector tagged nothing there.
                  // So a module is "covered" if it has any row that is NOT
                  // missing_event — that is the only evidence the collector
                  // worked in it. There is no collector_event_code field.
                  const rows = result.detailRows || []
                  const covered = MODULES_SPLIT.filter(m =>
                    rows.some(r => r.event_module === m && r.verdict !== 'missing_event'))
                  const withModel = MODULES_SPLIT.filter(m => (shown.moduleStats?.[m]?.events || 0) > 0)
                  if (!withModel.length || !covered.length || covered.length === withModel.length) return null
                  return (
                    <div style={{ background:'rgba(255,214,10,0.07)',
                      border:'1px solid rgba(255,214,10,0.25)', borderRadius:7,
                      padding:'9px 12px', marginTop:10, fontSize:11,
                      color:'var(--t-2)', lineHeight:1.5 }}>
                      Collector covered{' '}
                      <b>{covered.map(m => MODULE_LABELS[m]).join(', ')}</b> only —
                      read the module scores rather than the overall. The other modules
                      are 0% because every model event in them is missing, which drags
                      the overall down.
                    </div>
                  )
                })()}
                <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:8, marginTop:10 }}>
                  {/* Overall first, then the six modules */}
                  {(() => {
                    const coveredMods = MODULES_SPLIT.filter(m => {
                      const st = shown.moduleStats?.[m]
                      return st && st.events > 0 && st.score > 0
                    })
                    const modelMods = MODULES_SPLIT.filter(m => {
                      const st = shown.moduleStats?.[m]
                      return st && st.events > 0
                    })
                    const partialCoverage = coveredMods.length > 0 && coveredMods.length < modelMods.length
                    return (
                      <div style={{ background:'var(--bg-3)', borderRadius:8, padding:'10px 6px',
                        textAlign:'center', border:'1px solid var(--b-1)' }}>
                        <div style={{ fontSize:18, fontWeight:900,
                          color: shown.score === null ? 'var(--t-3)'
                            : shown.score >= 90 ? '#30D158' : shown.score >= 75 ? '#FFD60A' : '#FF453A' }}>
                          {shown.score !== null ? shown.score + '%' : '—'}
                        </div>
                        <div style={{ fontSize:9, fontWeight:800, color:'var(--t-2)', marginTop:3,
                          letterSpacing:0.6 }}>OVERALL</div>
                        <div style={{ fontSize:8, color:'var(--t-3)', marginTop:2 }}>
                          {(shown.verdictCounts?.correct || 0)}/{shown.modelEventCount}
                        </div>
                        {partialCoverage && (
                          <div style={{ fontSize:8, color:'#FF9500', marginTop:4, lineHeight:1.4 }}>
                            {coveredMods.length === 1
                              ? `${MODULE_LABELS[coveredMods[0]]} only`
                              : coveredMods.map(m => MODULE_LABELS[m]).join(', ')}
                            {' — see modules'}
                          </div>
                        )}
                      </div>
                    )
                  })()}
                  {MODULES_SPLIT.map(mod => {
                    const st = shown.moduleStats[mod] || { score:null, correct:0, errors:0, events:0 }
                    const noData = st.events === 0
                    return (
                      <div key={mod} style={{ background:'var(--bg-3)', borderRadius:8,
                        padding:'10px 6px', textAlign:'center',
                        opacity: noData ? 0.45 : 1 }}>
                        <div style={{ fontSize:18, fontWeight:900,
                          color: noData ? 'var(--t-3)'
                            : st.score >= 90 ? '#30D158' : st.score >= 75 ? '#FFD60A' : '#FF453A' }}>
                          {noData ? '—' : st.score + '%'}
                        </div>
                        <div style={{ fontSize:9, fontWeight:800, color:'var(--t-2)', marginTop:3,
                          letterSpacing:0.6 }}>{MODULE_LABELS[mod].toUpperCase()}</div>
                        <div style={{ fontSize:8, color:'var(--t-3)', marginTop:2 }}>
                          {noData ? 'no data' : `${st.correct}/${st.events} · ${st.errors} err`}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div style={{ marginTop:10, fontSize:9, color:'var(--t-3)', lineHeight:1.5 }}>
                  Module correct counts sum to the overall correct count — the overall score is
                  across all events, not an average of the module scores. Pressure is separated
                  from C here, so C covers ball recovery and pass recovery only.
                </div>
              </div>
            )}

            {/* ── Detail table ──────────────────────────────────────────────
                Every row, no cap. The old 100-row limit meant a 1059-event
                comparison could only be read in the sheet, which defeated the
                seek buttons for 90% of the data.

                Width is managed by giving every column a fixed narrow width
                except the two attribute columns, which flex and fall back to a
                tooltip — they are the only genuinely variable content. ───── */}
            <div className="card" style={{ padding:16, marginBottom:12 }}>
              <div style={{ display:'flex', alignItems:'center', gap:10,
                flexWrap:'wrap', marginBottom:10 }}>
                <div style={{ fontSize:13, fontWeight:700 }}>
                  Event Detail ({shownRows.length === result.detailRows.length
                    ? `${result.detailRows.length} rows`
                    : `${shownRows.length} of ${result.detailRows.length} rows — filtered`})
                </div>
                <div style={{ flex:1 }}/>
                <MultiFilter label="All events" options={filterOptions.events}
                  selected={fEvents} onChange={setFEvents} width={186}
                  title="Matches either side's event code"/>
                <MultiFilter label="All verdicts" options={filterOptions.verdicts}
                  selected={fVerdicts} onChange={setFVerdicts} width={168}/>
                <MultiFilter label="All modules"
                  options={filterOptions.modules.map(v => ({ value: v, label: MODULE_LABELS[v] || v }))}
                  selected={fModules} onChange={setFModules} width={132}
                  labelFor={v => MODULE_LABELS[v] || v}/>
                {(fEvents.length || fVerdicts.length || fModules.length) ? (
                  <button onClick={() => { setFEvents([]); setFVerdicts([]); setFModules([]) }}
                    style={{ ...selStyle, cursor:'pointer', color:'var(--p2)',
                      maxWidth:'none', width:'auto' }}>Clear filters</button>
                ) : null}
              </div>

              <div>
                <table style={{ width:'100%', borderCollapse:'collapse', fontSize:10,
                  tableLayout:'fixed' }}>
                  <colgroup>
                    <col style={{ width:26 }}/>{/* seek */}
                    <col style={{ width:92 }}/>{/* verdict */}
                    <col style={{ width:74 }}/>{/* variant */}
                    <col style={{ width:112 }}/>{/* model event */}
                    <col/>{/* model attrs — flexes */}
                    <col style={{ width:74 }}/>{/* model time */}
                    <col style={{ width:112 }}/>{/* coll event */}
                    <col/>{/* coll attrs — flexes */}
                    <col style={{ width:74 }}/>{/* coll time */}
                    <col style={{ width:34 }}/>{/* module */}
                    <col style={{ width:44 }}/>{/* delta */}
                    <col style={{ width:64 }}/>{/* team */}
                    <col style={{ width:50 }}/>{/* shape */}
                    <col style={{ width:118 }}/>{/* alternate actions */}
                  </colgroup>
                  <thead>
                    <tr style={{ borderBottom:'1px solid var(--b-1)' }}>
                      <th/>
                      {['Verdict','Variant','Model event','Model attrs','Model time',
                        'Coll event','Coll attrs','Coll time','Mod','Δ','Team',
                        ...(anyShape ? ['Shape'] : ['']), ''].map((h, hi) => (
                        <th key={hi} style={{ padding:'4px 6px', textAlign:'left',
                          fontSize:8, fontWeight:700, color:'var(--t-3)', letterSpacing:0.4,
                          textTransform:'uppercase', whiteSpace:'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.map(({ row, i }) => {
                      const codeDiff = row.model_event_code && row.collector_event_code &&
                        row.model_event_code !== row.collector_event_code
                      const attrDiff = row.model_attrs !== row.collector_attrs &&
                        !!(row.model_attrs || row.collector_attrs)
                      const teamDiff = row.model_team && row.collector_team &&
                        row.model_team !== row.collector_team
                      const mod = row.event_module
                      return (
                      <tr key={i} style={{
                        borderBottom:'1px solid rgba(255,255,255,0.04)',
                        background: seekRow === i ? 'rgba(232,89,12,0.13)' : 'transparent',
                        transition: 'background .25s',
                      }}>
                        <td style={{ padding:'3px 2px 3px 4px' }}>
                          {(() => {
                            const ms = row.verdict === 'extra_event'
                              ? row.collector_video_time_ms
                              : (row.model_video_time_ms || row.collector_video_time_ms)
                            const has = ms !== '' && ms != null
                            const ready = popOpen
                            return (
                              <button
                                disabled={!ready || !has}
                                title={!ready ? 'Load video to seek'
                                  : !has ? 'No timestamp on this row'
                                  : `Seek to ${msToReadable(ms)}`}
                                onClick={async e => {
                                  try {
                                    const { emit } = await import('@tauri-apps/api/event')
                                    const payload = { ms: Number(ms), label: row.event_code }
                                    console.log('[COMPARE][seek] emitting mark:video-seek',
                                      payload, '-> window mark-video')
                                    await emit('mark:video-seek', payload)
                                    console.log('[COMPARE][seek] emit resolved')
                                  } catch (err) {
                                    console.error('[COMPARE][seek] emit FAILED:', err)
                                  }
                                  setSeekRow(i)
                                  setTimeout(() => setSeekRow(r => r === i ? -1 : r), 2200)
                                  e.currentTarget.closest('tr')?.scrollIntoView({
                                    block: 'center', behavior: 'smooth',
                                  })
                                }}
                                style={{ width:19, height:19, borderRadius:4,
                                  cursor:(ready && has) ? 'pointer' : 'default',
                                  background:(ready && has) ? 'rgba(232,89,12,0.14)' : 'transparent',
                                  border:`1px solid ${(ready && has) ? 'var(--p2)' : 'var(--b-1)'}`,
                                  color:(ready && has) ? 'var(--p2)' : 'var(--b-2)',
                                  fontSize:8, lineHeight:1, padding:0 }}>▶</button>
                            )
                          })()}
                        </td>
                        <td style={cellStyle}><VerdictBadge verdict={row.verdict}/></td>
                        <td style={cellStyle} data-testid="variant-cell">
                          {row.matched_variant === 'alternate' ? (
                            <span data-testid="variant-alt" style={{ fontSize:8, fontWeight:800, color:'#FF9F0A', border:'1px solid rgba(255,159,10,0.5)', borderRadius:4, padding:'1px 5px' }}
                              title={`Matched the ALTERNATE answer: ${row.alt_event_code}${row.alt_attrs ? ' · ' + row.alt_attrs : ''}\nThe primary is ${row.model_event_code}\nRecorded by ${row.alt_added_by || '—'} at ${row.alt_added_at_iso || '—'}`}>
                              ALT · {row.alt_event_code}</span>
                          ) : row.has_alternate ? (
                            <span data-testid="variant-has-alt" style={{ fontSize:8, color:'var(--t-3)', border:'1px dashed var(--b-2)', borderRadius:4, padding:'1px 5px' }}
                              title={`This model event has an alternate answer: ${row.alt_event_code}${row.alt_attrs ? ' · ' + row.alt_attrs : ''}\nRecorded by ${row.alt_added_by || '—'} at ${row.alt_added_at_iso || '—'}`}>
                              has alt</span>
                          ) : ''}
                        </td>
                        <td style={{ ...cellStyle, color:'var(--t-2)' }}
                          title={row.model_event_code || ''}>{row.model_event_code || '—'}</td>
                        <td style={{ ...cellStyle, color:'var(--t-3)',
                          fontFamily:'JetBrains Mono,monospace' }}
                          title={row.model_attrs_full || ''}>{row.model_attrs || '—'}</td>
                        <td style={{ ...cellStyle, color:'var(--t-3)',
                          fontFamily:'JetBrains Mono,monospace' }}>
                          {row.model_video_time_ms ? msToReadable(row.model_video_time_ms) : '—'}</td>
                        <td style={{ ...cellStyle, fontWeight: codeDiff ? 700 : 400,
                          color: codeDiff ? '#FF453A' : 'var(--t-2)' }}
                          title={row.collector_event_code || ''}>
                          {row.collector_event_code || '—'}</td>
                        <td style={{ ...cellStyle, fontFamily:'JetBrains Mono,monospace',
                          color: attrDiff ? '#FF9F0A' : 'var(--t-3)' }}
                          title={row.collector_attrs_full || ''}>{row.collector_attrs || '—'}</td>
                        <td style={{ ...cellStyle, color:'var(--t-3)',
                          fontFamily:'JetBrains Mono,monospace' }}>
                          {row.collector_video_time_ms ? msToReadable(row.collector_video_time_ms) : '—'}</td>
                        <td style={cellStyle}>
                          {mod && (
                            <span title={MODULE_LABELS[mod] || mod}
                              style={{ fontSize:8, fontWeight:800, padding:'1px 4px',
                                borderRadius:3, color:MODULE_COLOR[mod] || 'var(--t-3)',
                                background:(MODULE_COLOR[mod] || '#888') + '22' }}>
                              {mod === 'PRESSURE' ? 'P' : mod}
                            </span>
                          )}
                        </td>
                        <td style={{ ...cellStyle, fontFamily:'JetBrains Mono,monospace',
                          color: parseInt(row.delta_ms) > 1000 ? '#FF9500' : 'var(--t-3)' }}>
                          {row.delta_ms === '' || row.delta_ms == null
                            ? '—' : (Number(row.delta_ms) / 1000).toFixed(1) + 's'}</td>
                        <td style={{ ...cellStyle, fontFamily:'JetBrains Mono,monospace',
                          color: teamDiff ? '#BF5AF2' : 'var(--t-3)',
                          fontWeight: teamDiff ? 700 : 400 }}
                          title={`model ${row.model_team || '—'} / collector ${row.collector_team || '—'}`}>
                          {(row.model_team ? row.model_team[0].toUpperCase() : '–')}
                          /
                          {(row.collector_team ? row.collector_team[0].toUpperCase() : '–')}</td>
                        <td style={{ ...cellStyle, fontFamily:'JetBrains Mono,monospace',
                          color:'#BF5AF2' }}>{row.model_shape || ''}</td>
                        <td style={{ ...cellStyle, overflow:'visible' }} data-testid="alt-actions">
                          {canEditAlt && !altBusy && altState.status !== 'error' && (<>
                            {row.verdict === 'extra_event' && row.collector_event_seq !== '' && (
                              <button data-testid="act-optional" onClick={() => askAlt('optional', row)} style={{ ...selStyle, cursor:'pointer', fontSize:9, padding:'2px 6px' }}>Accept as optional</button>
                            )}
                            {['wrong_event', 'wrong_extra', 'missing_extra', 'wrong_side'].includes(row.verdict) && row.matched_variant !== 'alternate' && row.model_event_seq !== '' && row.collector_event_seq !== '' && (
                              <button data-testid="act-alternate" onClick={() => askAlt('alternate', row)} style={{ ...selStyle, cursor:'pointer', fontSize:9, padding:'2px 6px' }}>{row.has_alternate ? 'Replace alternate' : 'Accept as alternate'}</button>
                            )}
                            {row.has_alternate && (
                              <button data-testid="act-retire" onClick={() => askAlt('retire', row)} style={{ ...selStyle, cursor:'pointer', fontSize:9, padding:'2px 6px', marginTop:2 }}>Remove alternate</button>
                            )}
                          </>)}
                        </td>
                      </tr>
                    )})}
                    {!shownRows.length && (
                      <tr><td colSpan={14} style={{ padding:'18px 0', textAlign:'center',
                        fontSize:11, color:'var(--t-3)' }}>
                        No rows match those filters.
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {result.optionalEventCount > 0 && (
              <div className="card" data-testid="optional-section" style={{ padding:16, marginBottom:12 }}>
                <div style={{ fontSize:13, fontWeight:700 }}>Optional events</div>
                <div data-testid="optional-subtitle" style={{ fontSize:10, color:'var(--t-3)', margin:'2px 0 10px' }}>
                  Computed from current alternates, not stored in the saved run.
                </div>
                {(result.optionalMatches || []).map(o => (
                  <div key={o.event_seq} data-testid="optional-matched" style={{ fontSize:11, lineHeight:1.6, display:'flex', gap:8, alignItems:'baseline', flexWrap:'wrap', padding:'3px 0' }}>
                    <span data-testid="optional-badge" style={{ fontSize:8, fontWeight:800, color:'#64D2FF', border:'1px solid rgba(100,210,255,0.5)', borderRadius:4, padding:'1px 5px' }}>OPTIONAL</span>
                    <span style={{ fontFamily:'JetBrains Mono,monospace' }}>{o.event_code}</span>
                    <span style={{ color:'var(--t-3)' }}>
                      tagged by the collector at {msToReadable(o.collector_video_time_ms)} (Δ {(Number(o.delta_ms) / 1000).toFixed(1)}s) · no penalty ·{' '}
                      {o.attrs_differed.length ? <span data-testid="optional-diff">differs: {o.attrs_differed.join(', ')}</span> : 'no differences'}
                    </span>
                    {canEditAlt && !altBusy && altState.status !== 'error' && <button data-testid="act-retire-optional" onClick={() => askAlt('retire', null, o)} style={{ ...selStyle, cursor:'pointer', fontSize:9, padding:'2px 6px' }}>Remove</button>}
                  </div>
                ))}
                {(result.optionalUnused || []).map(o => (
                  <div key={o.event_seq} data-testid="optional-unused" style={{ fontSize:11, lineHeight:1.6, display:'flex', gap:8, alignItems:'baseline', flexWrap:'wrap', padding:'3px 0', color:'var(--t-3)' }}>
                    <span style={{ fontSize:8, fontWeight:800, border:'1px dashed var(--b-2)', borderRadius:4, padding:'1px 5px' }}>OPTIONAL</span>
                    <span style={{ fontFamily:'JetBrains Mono,monospace' }}>{o.event_code}</span>
                    <span>at {msToReadable(o.video_time_ms)}: not tagged by this collector (not counted as missing)</span>
                    {canEditAlt && !altBusy && altState.status !== 'error' && <button data-testid="act-retire-optional" onClick={() => askAlt('retire', null, o)} style={{ ...selStyle, cursor:'pointer', fontSize:9, padding:'2px 6px' }}>Remove</button>}
                  </div>
                ))}
              </div>
            )}

            {/* Write to Sheet */}
            {!written ? (
              <button className="btn-orange" style={{ width:'100%', padding:'12px 0', fontSize:13,
                  opacity: (scopeActive || altState.status === 'error') ? 0.45 : 1 }}
                // Only the full comparison may be written. The sheet always holds
                // every event; a scoped score is a view, not a result.
                disabled={loading || scopeActive || altState.status === 'error'}
                title={altState.status === 'error' ? 'Alternate answers could not be read, so this score may be missing them: nothing can be written.'
                  : scopeActive ? 'Clear filter to write full results.' : ''}
                onClick={handleWriteToSheet}>
                {loading ? loadingMsg : 'Write Results to Sheet'}
              </button>
            ) : existingRun ? (
              <div style={{ textAlign:'center', fontSize:13, color:'#FFD60A',
                padding:'12px 14px', background:'rgba(255,214,10,0.07)',
                border:'1px solid rgba(255,214,10,0.28)', borderRadius:8, lineHeight:1.6 }}>
                Showing previous run from{' '}
                {existingRun.run_timestamp_iso
                  ? new Date(existingRun.run_timestamp_iso).toLocaleString()
                  : 'an earlier session'} — no changes detected.
                <div style={{ fontSize:10, color:'var(--t-3)', marginTop:6 }}>
                  Same model and collector sessions, tolerance v{existingRun.tolerance_config_version}
                  {' '}and algorithm v{existingRun.algorithm_version}, so the rows would be identical.
                  Nothing was written.
                  {existingRun.score !== '' && existingRun.score != null &&
                    ` That run scored ${existingRun.score}%.`}
                </div>
                <div style={{ fontSize:10, color:'var(--t-3)', marginTop:4,
                  fontFamily:'JetBrains Mono,monospace' }}>
                  run_id {existingRun.run_id}
                </div>
              </div>
            ) : (
              <div style={{ textAlign:'center', fontSize:13, color:'#30D158',
                padding:'12px', background:'rgba(48,209,88,0.08)',
                border:'1px solid rgba(48,209,88,0.2)', borderRadius:8 }}>
                ✓ Written to Sheet — comparison_detail + scores tabs updated
              </div>
            )}
          </>
        )}
        </div>
      </div>
    </div>
  )
}
