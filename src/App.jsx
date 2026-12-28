import { useState, useEffect, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { AuthProvider, useAuth } from './hooks/useAuth.jsx'
import { useInternalUser } from './hooks/useAdmin.js'
import { isBelowMinimum } from './utils/sheetRole.js'
import { checkForUpdate, CURRENT_VERSION } from './hooks/useUpdateCheck.js'
import LoginPage from './pages/LoginPage'
import SessionSetupPage from './pages/SessionSetupPage'
import { myHalvesOpener } from './utils/myHalvesNav'
import ReviewPage from './pages/ReviewPage'
import FieldPage from './pages/FieldPage'
import ComparisonPage from './pages/ComparisonPage'
import { canCompareHalves, isValidPreset, returnFocus } from './utils/halvesCompare'
import DrillPage from './pages/DrillPage'
import VideoWindow from './components/VideoWindow'
import SessionHistoryPage from './pages/SessionHistoryPage'
import AuditPage from './pages/AuditPage'
import AuditReportPage from './pages/AuditReportPage'
import ObserverPage from './pages/ObserverPage'
import UpdateBanner from './components/UpdateBanner'
import ToastContainer from './components/ToastContainer'

// Cinematic page wrapper — fades + slides in each time content changes
function PageTransition({ id, children }) {
  const [displayId,   setDisplayId]   = useState(id)
  const [displayChild, setDisplayChild] = useState(children)
  const [phase, setPhase] = useState('enter') // 'enter' | 'exit'
  const timerRef = useRef(null)

  useEffect(() => {
    if (id === displayId) return
    // Start exit animation
    setPhase('exit')
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      setDisplayId(id)
      setDisplayChild(children)
      setPhase('enter')
    }, 180) // matches pageExit duration
    return () => clearTimeout(timerRef.current)
  }, [id])

  // Update children without transition when id is same
  useEffect(() => {
    if (id === displayId) setDisplayChild(children)
  }, [children])

  return (
    <div
      key={displayId}
      className={phase === 'enter' ? 'page-enter' : 'page-exit'}
      style={{ height: '100vh', overflow: 'hidden' }}
    >
      {displayChild}
    </div>
  )
}

// ── Background decoration — fixed overlay, always visible above page backgrounds
function BackgroundDecoration() {
  return (
    <div style={{
      // zIndex 0, NOT 9999.
      //
      // This decoration covered the whole viewport at the highest z-index in
      // the app. pointerEvents:'none' does let clicks through, so it was not
      // swallowing them — but sitting on top of everything made it the first
      // thing DevTools reports under the cursor, which is exactly what makes a
      // "dead button" impossible to diagnose. Behind the content is where a
      // background belongs.
      position: 'fixed', inset: 0, pointerEvents: 'none',
      zIndex: 0, overflow: 'hidden',
    }}
    >
      <svg width="100%" height="100%" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg" style={{ position: 'absolute', inset: 0 }}>

        {/* Play button — top left */}
        <g opacity="0.045" transform="translate(60,60)">
          <circle cx="80" cy="80" r="76" fill="none" stroke="#E8590C" strokeWidth="2.5"/>
          <circle cx="80" cy="80" r="58" fill="none" stroke="#E8590C" strokeWidth="1" opacity="0.4"/>
          <polygon points="60,46 120,80 60,114" fill="#E8590C"/>
        </g>

        {/* Film strip — top right */}
        <g opacity="0.038" transform="translate(1180,24)" fill="none" stroke="#E8590C" strokeWidth="1.8">
          <rect x="0" y="0" width="200" height="130" rx="6"/>
          <rect x="8" y="8" width="22" height="22" rx="3" fill="#E8590C" opacity="0.5" stroke="none"/>
          <rect x="8" y="100" width="22" height="22" rx="3" fill="#E8590C" opacity="0.5" stroke="none"/>
          <rect x="170" y="8" width="22" height="22" rx="3" fill="#E8590C" opacity="0.5" stroke="none"/>
          <rect x="170" y="100" width="22" height="22" rx="3" fill="#E8590C" opacity="0.5" stroke="none"/>
          <line x1="0" y1="42" x2="200" y2="42"/>
          <line x1="0" y1="88" x2="200" y2="88"/>
          <line x1="38" y1="0" x2="38" y2="42"/>
          <line x1="100" y1="0" x2="100" y2="42"/>
          <line x1="162" y1="0" x2="162" y2="42"/>
          <line x1="38" y1="88" x2="38" y2="130"/>
          <line x1="100" y1="88" x2="100" y2="130"/>
          <line x1="162" y1="88" x2="162" y2="130"/>
        </g>

        {/* Crosshair — left center */}
        <g opacity="0.042" transform="translate(24,370)" fill="none" stroke="#E8590C" strokeWidth="1.8">
          <circle cx="70" cy="70" r="60"/>
          <circle cx="70" cy="70" r="36"/>
          <circle cx="70" cy="70" r="12"/>
          <circle cx="70" cy="70" r="3" fill="#E8590C" stroke="none"/>
          <line x1="70" y1="0" x2="70" y2="34"/>
          <line x1="70" y1="106" x2="70" y2="140"/>
          <line x1="0" y1="70" x2="34" y2="70"/>
          <line x1="106" y1="70" x2="140" y2="70"/>
        </g>

        {/* Timeline scrubber — bottom center */}
        <g opacity="0.04" transform="translate(320,830)">
          <rect x="0" y="14" width="800" height="4" rx="2" fill="#E8590C" opacity="0.2"/>
          <rect x="0" y="14" width="280" height="4" rx="2" fill="#E8590C" opacity="0.55"/>
          <circle cx="280" cy="16" r="8" fill="#E8590C" opacity="0.7"/>
          <line x1="100" y1="7" x2="100" y2="26" stroke="#E8590C" strokeWidth="1.5" opacity="0.35"/>
          <line x1="280" y1="4" x2="280" y2="30" stroke="#E8590C" strokeWidth="1.5" opacity="0.7"/>
          <line x1="480" y1="7" x2="480" y2="26" stroke="#E8590C" strokeWidth="1.5" opacity="0.25"/>
          <line x1="640" y1="7" x2="640" y2="26" stroke="#E8590C" strokeWidth="1.5" opacity="0.25"/>
          <line x1="760" y1="7" x2="760" y2="26" stroke="#E8590C" strokeWidth="1.5" opacity="0.25"/>
        </g>

        {/* Error tag — top center */}
        <g opacity="0.036" transform="translate(660,18)" fill="none" stroke="#E8590C" strokeWidth="1.8">
          <path d="M0 0 L100 0 L100 70 L50 100 L0 70 Z"/>
          <circle cx="50" cy="38" r="14"/>
          <line x1="50" y1="24" x2="50" y2="52"/>
          <line x1="36" y1="38" x2="64" y2="38"/>
        </g>

        {/* Waveform — right center */}
        <g opacity="0.036" transform="translate(1388,290)" fill="#E8590C">
          <rect x="0"  y="48" width="8" height="38" rx="2"/>
          <rect x="15" y="26" width="8" height="82" rx="2"/>
          <rect x="30" y="36" width="8" height="62" rx="2"/>
          <rect x="45" y="12" width="8" height="110" rx="2"/>
          <rect x="60" y="28" width="8" height="78" rx="2"/>
          <rect x="75" y="44" width="8" height="46" rx="2"/>
        </g>

        {/* Football pitch — bottom right */}
        <g opacity="0.028" transform="translate(820,540)" fill="none" stroke="#ffffff" strokeWidth="1.5">
          <rect x="0" y="0" width="380" height="240" rx="4"/>
          <line x1="190" y1="0" x2="190" y2="240"/>
          <circle cx="190" cy="120" r="50"/>
          <circle cx="190" cy="120" r="3" fill="#ffffff" stroke="none"/>
          <rect x="0" y="72" width="72" height="96" rx="2"/>
          <rect x="308" y="72" width="72" height="96" rx="2"/>
          <rect x="0" y="98" width="24" height="44" rx="2"/>
          <rect x="356" y="98" width="24" height="44" rx="2"/>
        </g>

        {/* Accent dots */}
        <circle cx="580" cy="260" r="2.5" fill="#E8590C" opacity="0.1"/>
        <circle cx="240" cy="660" r="2"   fill="#E8590C" opacity="0.08"/>
        <circle cx="920" cy="160" r="3"   fill="#E8590C" opacity="0.07"/>
        <circle cx="1100" cy="500" r="2"  fill="#E8590C" opacity="0.07"/>
        <circle cx="380" cy="120" r="1.5" fill="#E8590C" opacity="0.09"/>
        <circle cx="760" cy="750" r="2"   fill="#ffffff" opacity="0.04"/>
      </svg>
    </div>
  )
}

function AppInner() {
  const { user, loading, profile, role, roleInfo, caps, logout } = useAuth()
  // The ROLE now decides access, not the email domain. Passing it switches
  // useInternalUser off its transitional domain fallback.
  // caps already has the Role Access Manager's overrides applied.
  const isInternal = caps.scout
  const [session, setSession]         = useState(null)
  const [historySession, setHistorySession] = useState(null)
  const [showHistory, setShowHistory] = useState(false)
  const [lastResult, setLastResult]   = useState(null)
  const [update, setUpdate]           = useState(null)
  const [updateDismissed, setUpdateDismissed] = useState(false)
  const [selfReviewDirty, setSelfReviewDirty] = useState(false)
  const [openMyHalves, setOpenMyHalves] = useState(false)   // Tag's "See its errors in My halves": leave Tag, land on My halves
  const [comparePreset, setComparePreset] = useState(null)   // a half sent to Comparison from the Halves page's Compare button
  const [halvesFocus, setHalvesFocus] = useState(null)       // ...and where Halves reopens afterwards: { matchId, key }
  // Halves -> Comparison. Re-checked HERE as well as on the page: the permission, Comparison's own route guard (isInternal), and a usable preset.
  const openCompareFromHalves = preset => {
    if (!canCompareHalves(caps) || !isInternal || !isValidPreset(preset)) return
    setComparePreset(preset); setSession({ mode: 'comparison', sessionId: null })
  }
  // Comparison -> back. A comparison opened from Halves returns to Halves (which re-reads the sheets, so a newly written score is there); any other returns to the launcher as before.
  const leaveComparison = () => {
    if (comparePreset?.fromHalves) { setHalvesFocus(returnFocus(comparePreset)); setOpenMyHalves(true) }
    setComparePreset(null); setSession(null)
  }

  // Returns true when there is unsaved work in any mode.
  // Called by UpdateBanner before auto-installing so the user can cancel.
  function hasUnsavedWork() {
    // Active Scout session (ReviewPage open)
    if (session?.mode === 'scout' || session?.mode === 'review') return true
    // Active FIELD session
    if (session?.mode === 'field') return true
    // Self-Review: entries filled in on an un-saved half
    if (selfReviewDirty) return true
    return false
  }
  const [bridgeSyncStatus, setBridgeSyncStatus] = useState('disconnected')
  const [auditResults,   setAuditResults]   = useState(null)
  const [auditScore,     setAuditScore]     = useState(null)
  const [showAuditReport, setShowAuditReport] = useState(false)
  const [observingSession, setObservingSession] = useState(null)

  useEffect(() => {
    if (!user) return
    checkForUpdate().then(u => { if (u) setUpdate(u) })
  }, [user])

  // Closing the main window must close the pop-out video window with it. The pop-out is created at runtime (see
  // ComparisonPage / CollectorSelfReviewPage) and has no parent, so left alone it would keep the app process alive
  // after the main window is gone. (A non-remembered sign-in already ends with the main window: it lives in that
  // window's session storage. The pop-out itself never touches Firebase.) We do NOT preventDefault: the close goes on.
  useEffect(() => {
    let off = () => {}
    let stopped = false
    ;(async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        const me = getCurrentWindow()
        if (me.label !== 'main') return
        const un = await me.onCloseRequested(async () => {
          try {
            const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow')
            const pop = await WebviewWindow.getByLabel('mark-video')
            if (pop) await pop.close()
          } catch { /* nothing to close, or not running inside Tauri */ }
        })
        if (stopped) un(); else off = un
      } catch { /* not running inside Tauri (browser / tests) */ }
    })()
    return () => { stopped = true; try { off() } catch { /* ignore */ } }
  }, [])

  // Patch Tag Once shortcuts and app.asar on every MARK launch (idempotent).
  // asar patch re-enabled in v5.0.0 — embeds correct fiber-based event counting
  // bridge directly into the collection app. Runs silently, skips if already patched.
  useEffect(() => {
    invoke('patch_tag_once_shortcuts')
      .then(r => console.log('[MARK] shortcut patch:', r))
      .catch(e => console.warn('[MARK] shortcut patch failed:', e))
    invoke('patch_tag_once_asar')
      .then(r => console.log('[MARK] asar patch:', r))
      .catch(e => console.warn('[MARK] asar patch failed:', e))
  }, [])

  if (loading) {
    return (
      <div style={{minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',background:'var(--bg)'}}>
        <div className="fade-in" style={{textAlign:'center'}}>
          <div style={{width:48,height:48,borderRadius:14,background:'var(--p2)',margin:'0 auto 16px',display:'flex',alignItems:'center',justifyContent:'center',boxShadow:'0 8px 24px rgba(232,89,12,0.4)'}}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L3 7l9 5 9-5-9-5z" fill="white"/>
              <path d="M3 12l9 5 9-5" stroke="white" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </div>
          <div style={{fontFamily:'Inter',fontWeight:800,fontSize:18,color:'var(--t-1)',letterSpacing:-0.3}}>MARK</div>
          <div style={{fontSize:12,color:'var(--t-3)',marginTop:4}}>Loading…</div>
        </div>
      </div>
    )
  }

  if (!user) return (
    <PageTransition id="login">
      <LoginPage/>
    </PageTransition>
  )

  // ── MINIMUM VERSION ──────────────────────────────────────────────────────
  // Read alongside the role, so it cannot fail independently. Placed AFTER the
  // login gate on purpose: the minimum comes from the roster sheet, which is
  // only read once someone has signed in. Blocking before login would need a
  // second, unauthenticated read that could fail on its own — and a bad value
  // there would be unrecoverable.
  //
  // isBelowMinimum fails OPEN on anything unparseable, for the same reason.
  if (roleInfo) {
    const min = roleInfo.minimumVersion || ''
    const blocked = !!min && isBelowMinimum(CURRENT_VERSION, min)
    console.log(`[MARK] version check: current=${CURRENT_VERSION}, `
      + `minimum=${min || '(none set)'}, result=${blocked ? 'BLOCK' : 'PASS'}`)
  }

  if (roleInfo?.minimumVersion && isBelowMinimum(CURRENT_VERSION, roleInfo.minimumVersion)) return (
    <PageTransition id="outdated">
      <div style={{ height:'100vh', display:'flex', alignItems:'center',
        justifyContent:'center', background:'var(--bg)', padding:24 }}>
        <div className="card" style={{ padding:32, maxWidth:480, textAlign:'center' }}>
          <div style={{ fontSize:15, fontWeight:700, color:'#FF9500', marginBottom:10 }}>
            This version of MARK is outdated
          </div>
          <div style={{ fontSize:13, color:'var(--t-2)', lineHeight:1.6 }}>
            Please update to version {roleInfo.minimumVersion} or later.
          </div>
          <div style={{ fontSize:11, color:'var(--t-3)', marginTop:12,
            fontFamily:'JetBrains Mono,monospace' }}>
            you have v{CURRENT_VERSION} · minimum v{roleInfo.minimumVersion}
          </div>
          {(update?.downloadUrl || update?.url) && (
            // A <button> calling open_file, not an <a target="_blank">, which
            // is inert in a Tauri webview. downloadUrl is the .msi asset; the
            // old link used html_url, the release PAGE, inconsistent with the
            // banner which already targeted the asset.
            <button className="btn-orange" style={{ display:'inline-block', marginTop:18,
                padding:'9px 22px', fontSize:12 }}
              onClick={async () => {
                const url = update.downloadUrl || update.url
                try {
                  const { invoke } = await import('@tauri-apps/api/core')
                  await invoke('open_file', { path: url })
                } catch (e) {
                  alert('Could not open the download. Copy this link into your browser:\n\n' + url)
                }
              }}>
              Download v{update.version}
            </button>
          )}
          <button className="btn-ghost" style={{ marginTop:12, padding:'8px 20px',
            fontSize:12, display:'block', margin:'12px auto 0' }}
            onClick={logout}>Sign out</button>
        </div>
      </div>
    </PageTransition>
  )

  // ── ACCESS REFUSAL ────────────────────────────────────────────────────────
  // resolveRole already detected a deactivated or unregistered user and
  // returned role: null with a reason — but nothing ACTED on it. The role was
  // only fed into useInternalUser, so an inactive person signed in and merely
  // saw fewer modes. This is the gate, placed after sign-in because Firebase
  // Auth succeeding says nothing about whether the roster still permits them.
  //
  // Both login paths arrive here: email login resolves through useAuth, and
  // HR-code login also ends up here once Firebase has signed them in.
  // The bootstrap super admin is never denied. Without this exception, one bad
  // edit to the roster could lock out the only person able to repair it —
  // useAdmin keeps the same escape hatch for the admin page itself.
  const bootstrapAdmin = (user?.email || '').toLowerCase() === 'ahmed.ashraf@hudl.com'
  if (roleInfo && !roleInfo.role && !bootstrapAdmin) return (
    <PageTransition id="denied">
      <div style={{ height:'100vh', display:'flex', alignItems:'center',
        justifyContent:'center', background:'var(--bg)', padding:24 }}>
        <div className="card" style={{ padding:32, maxWidth:460, textAlign:'center' }}>
          <div style={{ fontSize:15, fontWeight:700, color:'#FF453A', marginBottom:10 }}>
            Access denied
          </div>
          <div style={{ fontSize:13, color:'var(--t-2)', lineHeight:1.6 }}>
            {roleInfo.reason || 'Your account is not permitted to use MARK.'}
          </div>
          <div style={{ fontSize:11, color:'var(--t-3)', marginTop:14 }}>
            {user?.email || ''}
          </div>
          {roleInfo.offline && (
            // The sheet could not be reached. A reload re-reads it with the same sign-in (the session survives a
            // reload), so the person can retry once the connection is back without signing out.
            <button className="btn-orange" style={{ marginTop:18, marginRight:8, padding:'8px 20px', fontSize:12 }}
              onClick={() => window.location.reload()}>Try again</button>
          )}
          <button className="btn-ghost" style={{ marginTop:18, padding:'8px 20px', fontSize:12 }}
            onClick={logout}>Sign out</button>
        </div>
      </div>
    </PageTransition>
  )

  const pageId = observingSession ? `observer-${observingSession.sessionId}` : showAuditReport ? 'audit-report' : session?.mode === 'audit' ? `audit-${session.sessionId}` : session?.mode === 'drill' ? `drill-${Date.now()}` : session?.mode === 'field' ? `field-${Date.now()}` : session ? `review-${session.sessionId}` : showHistory ? 'history' : 'setup'

  return (
    <>
      <BackgroundDecoration />
      <PageTransition id={pageId}>
        {observingSession ? (
          <ObserverPage
            session={observingSession}
            onBack={() => setObservingSession(null)}
          />
        ) : showAuditReport && auditResults ? (
          <AuditReportPage
            results={auditResults}
            score={auditScore}
            session={session}
            onBack={() => setShowAuditReport(false)}
          />
        ) : session?.mode === 'audit' ? (
          // Route guard: redirect external users back to setup
          !isInternal ? (setSession(null), null) :
          <AuditPage
            session={session}
            initialResults={auditResults}
            initialScore={auditScore}
            onBack={() => setSession(null)}
            onFullReport={(results, score, sess) => {
              setAuditResults(results)
              setAuditScore(score)
              setShowAuditReport(true)
            }}
          />
        ) : session?.mode === 'field' ? (
          <FieldPage
            session={session}
            onDone={() => setSession(null)}
            onBack={() => setSession(null)}
            onOpenMyHalves={myHalvesOpener(caps, () => { setOpenMyHalves(true); setSession(null) })}
          />
        ) : session?.mode === 'drill' ? (
          <DrillPage onBack={() => setSession(null)} />
        ) : session?.mode === 'comparison' ? (
          !isInternal ? (setSession(null), null) :
          <ComparisonPage onBack={leaveComparison} preset={comparePreset} />
        ) : session ? (
          // Scout mode (ReviewPage) — guard external users
          !isInternal ? (setSession(null), null) :
          <ReviewPage
            session={session}
            bridgeSyncStatus={bridgeSyncStatus}
            onBridgeSyncStatus={setBridgeSyncStatus}
            onDone={(result) => { setLastResult(result); setSession(null) }}
            onBack={() => setSession(null)}
          />
        ) : showHistory ? (
          <SessionHistoryPage onBack={() => { setShowHistory(false); setHistorySession(null) }} initialSession={historySession} />
        ) : (
          <SessionSetupPage
            onSessionStart={(s) => { setComparePreset(null); setSession(s) }}
            lastResult={lastResult}
            onShowHistory={(session) => { setHistorySession(session || null); setShowHistory(true) }}
            onWatchSession={(s) => setObservingSession(s)}
            onSelfReviewDirty={setSelfReviewDirty}
            openMyHalves={openMyHalves}
            onMyHalvesOpened={() => { setOpenMyHalves(false); setHalvesFocus(null) }}
            halvesFocus={halvesFocus}
            onCompareHalf={canCompareHalves(caps) ? openCompareFromHalves : undefined}
          />
        )}
      </PageTransition>

      {update && !updateDismissed && (
        <UpdateBanner
          update={update}
          onDismiss={() => setUpdateDismissed(true)}
          hasUnsavedWork={hasUnsavedWork}
        />
      )}
    </>
  )
}

export default function App() {
  // Second line of defence only. main.jsx routes the pop-out on the
  // #video-player hash BEFORE importing this module, so in normal operation
  // App is never even loaded in that window. This stays in case App is reached
  // by some other path — it must never boot the app tree in a video window.
  if (window.location.hash.startsWith('#video-player') ||
      new URLSearchParams(window.location.search).get('window') === 'video') {
    return <VideoWindow/>
  }

  return (
    <AuthProvider>
      <AppInner/>
      <ToastContainer/>
    </AuthProvider>
  )
}
