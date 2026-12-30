/**
 * panelLayout.js: the sizes of the Tag screen's bottom panel (control bar + Home / Away / Game lanes) and the divider above it. PURE.
 * ============================================================================
 * All numbers are CSS px. The panel's height is the ONLY thing a person changes; the video area takes whatever is left, so nothing here
 * depends on the video. Nothing in this file touches session data: the chosen height is a per-device local setting (one localStorage key).
 *
 *   default   about 19% of the window height (128 px at 675, 146 at 768, 192 at 1012), clamped
 *   minimum   100 px = the control bar (35) + three lanes of about 21, so Home / Away / Game stay readable
 *   maximum   whatever leaves the video area at least 240 px, counting the top bar, any banners and the divider
 */
export const TOP_BAR_H = 38        // the Tag top bar (it was 48)
export const HANDLE_H = 8          // the divider's grab area
export const CONTROL_H = 35        // play / time / seek
export const MIN_PANEL = 100
export const MIN_VIDEO = 240
export const DEFAULT_RATIO = 0.19
export const STORAGE_KEY = 'mark.field.panelHeight'

const num = v => (typeof v === 'number' && Number.isFinite(v)) ? v : null

/** Smallest and largest panel height for a window of this height, with `bannersH` px of banners showing above the video. */
export function panelBounds(winH, bannersH = 0) {
  const h = num(winH) ?? 0, b = Math.max(0, num(bannersH) ?? 0)
  const max = Math.max(MIN_PANEL, Math.round(h - TOP_BAR_H - b - HANDLE_H - MIN_VIDEO))
  return { min: MIN_PANEL, max }
}

export const clampPanel = (v, bounds) => Math.min(bounds.max, Math.max(bounds.min, Math.round(num(v) ?? bounds.min)))

/** What the panel is used for a window of this height when nothing is saved. */
export const defaultPanel = (winH, bannersH = 0) => clampPanel(Math.round((num(winH) ?? 0) * DEFAULT_RATIO), panelBounds(winH, bannersH))

/** The height actually used: the saved one (or the default), clamped to THIS window. The saved value itself is never rewritten by a resize. */
export function effectivePanel(saved, winH, bannersH = 0) {
  const bounds = panelBounds(winH, bannersH)
  const base = num(saved)
  return clampPanel(base == null ? defaultPanel(winH, bannersH) : base, bounds)
}

/** A stored value that is a sensible height, or null (missing, corrupt, a string that is not a number, absurd). */
export function parseSaved(raw) {
  if (raw == null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
  return Number.isFinite(n) && n >= 40 && n <= 4000 ? Math.round(n) : null
}

export function loadSaved(storage) {
  try { return parseSaved(storage.getItem(STORAGE_KEY)) } catch { return null }
}
export function saveSaved(storage, v) {
  try { const n = parseSaved(v); if (n == null) return false; storage.setItem(STORAGE_KEY, String(n)); return true } catch { return false }
}
export function clearSaved(storage) { try { storage.removeItem(STORAGE_KEY); return true } catch { return false } }

/** The panel's new height while dragging: moving the pointer UP (smaller y) makes the panel TALLER. */
export const dragHeight = (startH, startY, y, bounds) => clampPanel((num(startH) ?? bounds.min) - ((num(y) ?? startY) - (num(startY) ?? 0)), bounds)

/** Height of each lane when `laneArea` px is shared equally by `n` rows (a row never gets less than 14 px). */
export const laneHeight = (laneArea, n) => Math.max(14, Math.floor((num(laneArea) ?? 0) / Math.max(1, n)))

/** How events are drawn in a lane of this height: the full card (today's), a one-line bar with the name, or a thin marker. */
export const laneView = rowH => rowH >= 60 ? 'full' : rowH >= 26 ? 'bar' : 'marker'

/** Width and gap of one event slot in each view (the strip is shared by all lanes, so every lane uses the same pitch). */
export const SLOT = { full: { w: 100, gap: 10 }, bar: { w: 100, gap: 10 }, marker: { w: 10, gap: 4 } }
