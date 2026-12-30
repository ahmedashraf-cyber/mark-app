/**
 * PanelDivider.jsx: the thin handle between the video and the bottom panel (Tag only).
 * ============================================================================
 * Drag UP = the panel gets taller (the video shorter); drag DOWN = the opposite. Double-click = back to the default.
 *
 *   - pointer events with POINTER CAPTURE: the drag keeps following the mouse outside the window and ends when it is released anywhere
 *   - it NEVER takes keyboard focus (tabIndex -1, and a mouse press does not focus it), so event shortcuts, Delete, Esc and the video keys
 *     keep working during and right after a drag; it does not call stopPropagation on anything but the one Esc that cancels a drag
 *   - Esc during a drag cancels it (the height before the drag comes back); so does the window losing focus
 *   - it holds NO height of its own: the page owns the height, this only reports where the pointer is
 *
 * Props: height (current), bounds { min, max }, onChange(h) while dragging, onCommit(h) when a drag ends, onCancel(h) when it is cancelled
 * (h = the height before the drag), onReset().
 */
import { useRef, useState, useEffect } from 'react'
import { dragHeight, HANDLE_H } from '../utils/panelLayout'

export default function PanelDivider({ height, bounds, onChange, onCommit, onCancel, onReset }) {
  const drag = useRef(null)               // { id, startY, startH } while dragging
  const [active, setActive] = useState(false)
  const latest = useRef({ height, bounds, onChange, onCommit, onCancel }); latest.current = { height, bounds, onChange, onCommit, onCancel }

  // ONE pair of window listeners for the whole life of the component (stable identity): added when a drag starts, removed when it ends.
  const fns = useRef(null)
  if (!fns.current) {
    const finish = commit => {
      const d = drag.current; if (!d) return
      drag.current = null; setActive(false)
      window.removeEventListener('keydown', fns.current.esc, true); window.removeEventListener('blur', fns.current.blur)
      const L = latest.current
      if (commit) L.onCommit && L.onCommit(L.height); else { L.onChange && L.onChange(d.startH); L.onCancel && L.onCancel(d.startH) }
    }
    fns.current = {
      finish,
      esc: e => { if (e.key === 'Escape' && drag.current) { e.stopPropagation(); e.preventDefault(); finish(false) } },   // the only key this ever stops
      blur: () => { if (drag.current) finish(false) },
    }
  }
  useEffect(() => () => { window.removeEventListener('keydown', fns.current.esc, true); window.removeEventListener('blur', fns.current.blur) }, [])

  const down = e => {
    if (e.button != null && e.button !== 0) return
    e.preventDefault()                                    // no focus, no text selection
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* a synthetic event: no capture, the window listeners below still end it */ }
    drag.current = { id: e.pointerId, startY: e.clientY, startH: latest.current.height }
    setActive(true)
    window.addEventListener('keydown', fns.current.esc, true); window.addEventListener('blur', fns.current.blur)
  }
  const move = e => { const d = drag.current; if (!d || e.pointerId !== d.id) return; latest.current.onChange && latest.current.onChange(dragHeight(d.startH, d.startY, e.clientY, latest.current.bounds)) }
  const up = e => { const d = drag.current; if (!d || e.pointerId !== d.id) return; try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* already released */ } fns.current.finish(true) }
  const lost = e => { const d = drag.current; if (d && e.pointerId === d.id) fns.current.finish(true) }   // capture lost for any reason (released outside the window): the drag ends where it is

  return (
    <div role="separator" aria-orientation="horizontal" aria-label="Resize the video and the timeline" data-testid="panel-divider" data-active={active ? '1' : undefined}
      tabIndex={-1}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={lost}
      onDoubleClick={e => { e.preventDefault(); latest.current.onReset ? latest.current.onReset() : onReset && onReset() }}
      onMouseDown={e => e.preventDefault()}
      title="Drag to resize the video and the timeline · double-click to reset"
      style={{ flexShrink: 0, height: HANDLE_H, cursor: 'row-resize', touchAction: 'none', userSelect: 'none', position: 'relative', background: 'var(--bg)', zIndex: 5, outline: 'none' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', height: active ? 3 : 1, transform: 'translateY(-50%)', background: active ? 'var(--p2)' : 'var(--b-2)', transition: active ? 'none' : 'background .12s, height .12s' }}/>
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: 36, height: 3, borderRadius: 2, transform: 'translate(-50%,-50%)', background: active ? 'var(--p2)' : 'var(--t-3)', opacity: active ? 1 : 0.55 }}/>
    </div>
  )
}
