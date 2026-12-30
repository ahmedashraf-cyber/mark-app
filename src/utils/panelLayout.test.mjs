// panelLayout.js: default / bounds / clamp / persistence / lane views. Pure.
import { TOP_BAR_H, HANDLE_H, CONTROL_H, MIN_PANEL, MIN_VIDEO, DEFAULT_RATIO, STORAGE_KEY, panelBounds, clampPanel, defaultPanel, effectivePanel, parseSaved, loadSaved, saveSaved, clearSaved, dragHeight, laneHeight, laneView, SLOT } from './panelLayout.js'
let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 220) + ']' : ''}`) }
const J = JSON.stringify
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m } }

console.log('defaults (CSS px, as a share of the window height)')
ok('the constants are the approved ones (top bar 38, control bar 35, min panel 100, min video 240)', TOP_BAR_H === 38 && CONTROL_H === 35 && MIN_PANEL === 100 && MIN_VIDEO === 240 && DEFAULT_RATIO === 0.19 && HANDLE_H === 8)
ok('default panel: 128 px at 675 tall (your real window), 146 at 768, 192 at 1012', defaultPanel(675) === 128 && defaultPanel(768) === 146 && defaultPanel(1012) === 192, J([defaultPanel(675), defaultPanel(768), defaultPanel(1012)]))
const videoArea = h => h - TOP_BAR_H - HANDLE_H - defaultPanel(h)
ok('video area at the default: 501 at 675 (74%), 576 at 768, 774 at 1012; every one is above the 240 minimum', videoArea(675) === 501 && videoArea(768) === 576 && videoArea(1012) === 774, J([675, 768, 1012].map(videoArea)))
ok('the default panel = control bar 35 + three lanes of about 31 (93)', defaultPanel(675) - CONTROL_H === 93 && laneHeight(defaultPanel(675) - CONTROL_H, 3) === 31)

console.log('\nbounds')
ok('minimum is 100, maximum leaves the video area 240: 675 → 389, 768 → 482, 1012 → 726', J(panelBounds(675)) === '{"min":100,"max":389}' && J(panelBounds(768)) === '{"min":100,"max":482}' && J(panelBounds(1012)) === '{"min":100,"max":726}', J(panelBounds(675)))
ok('banners shown above the video shrink the maximum by their height (a 40 px banner at 675 → 349)', panelBounds(675, 40).max === 349)
ok('a window too small for both never gives a maximum below the minimum', panelBounds(300).max === MIN_PANEL && panelBounds(0).max === MIN_PANEL && panelBounds(NaN).max === MIN_PANEL)
for (const h of [675, 768, 1012]) {
  const b = panelBounds(h)
  ok(`at ${h}: even at the MAXIMUM panel the video area is ${h - TOP_BAR_H - HANDLE_H - b.max} px (≥ 240), and at the minimum the panel is never out of view`, h - TOP_BAR_H - HANDLE_H - b.max >= MIN_VIDEO && clampPanel(-500, b) === 100 && clampPanel(99999, b) === b.max)
}
ok('clamp rounds, and junk becomes the minimum', clampPanel(150.4, panelBounds(675)) === 150 && clampPanel(NaN, panelBounds(675)) === 100 && clampPanel(null, panelBounds(675)) === 100 && clampPanel('x', panelBounds(675)) === 100)

console.log('\nsaved value: used, clamped to THIS window, never rewritten')
ok('nothing saved → the default', effectivePanel(null, 675) === 128 && effectivePanel(undefined, 675) === 128)
ok('a saved 200 is used on a tall window and clamped on a short one (389 max at 675, 482 at 768; a 300 px window → 100)', effectivePanel(200, 675) === 200 && effectivePanel(500, 675) === 389 && effectivePanel(500, 768) === 482 && effectivePanel(500, 300) === 100)
ok('resizing the window re-clamps the saved value each time, and growing the window gives the saved value back', effectivePanel(450, 600) === 314 && effectivePanel(450, 1000) === 450)
ok('parseSaved: numbers and numeric strings are fine', parseSaved('180') === 180 && parseSaved(180) === 180 && parseSaved(' 180 ') === 180 && parseSaved('180.6') === 181)
ok('parseSaved: missing, corrupt or absurd values are null (never an error): null, "", "abc", "{}", NaN, -5, 0, 39, 4001, Infinity, [], true', [null, undefined, '', 'abc', '{}', NaN, -5, 0, 39, 4001, Infinity, [], true, '12px'].every(v => parseSaved(v) === null), J([null, '', 'abc', '{}', NaN, -5].map(parseSaved)))
{
  const s = mem()
  ok('save then load round-trips under ONE key, as a plain number', saveSaved(s, 173) && loadSaved(s) === 173 && s._m.size === 1 && s._m.get(STORAGE_KEY) === '173' && STORAGE_KEY === 'mark.field.panelHeight')
  s.setItem(STORAGE_KEY, '{"corrupt":'); ok('a corrupt stored value loads as null → the default, no error', loadSaved(s) === null && effectivePanel(loadSaved(s), 675) === 128)
  ok('saving a junk value stores nothing', saveSaved(s, 'abc') === false && s.getItem(STORAGE_KEY) === '{"corrupt":')
  saveSaved(s, 200); clearSaved(s); ok('reset removes the key', s.getItem(STORAGE_KEY) === null && loadSaved(s) === null)
  const bad = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') } }
  ok('a storage that throws (blocked, full, private mode) never throws out of here', loadSaved(bad) === null && saveSaved(bad, 150) === false && clearSaved(bad) === false && loadSaved(null) === null && saveSaved(undefined, 150) === false)
}

console.log('\ndragging')
{
  const b = panelBounds(675)
  ok('dragging UP (smaller y) makes the panel taller; DOWN makes it shorter', dragHeight(128, 500, 450, b) === 178 && dragHeight(128, 500, 520, b) === 108 && dragHeight(128, 500, 500, b) === 128)
  ok('it can never go past the minimum or the maximum, however far the pointer goes (even off screen)', dragHeight(128, 500, 5000, b) === 100 && dragHeight(128, 500, -5000, b) === 389 && dragHeight(128, 500, NaN, b) === 128)
}

console.log('\nlanes')
ok('three lanes share the area equally; the heights add up to no more than the area', [93, 100, 200, 300, 61].every(a => laneHeight(a, 3) * 3 <= a) && laneHeight(93, 3) === 31 && laneHeight(65, 3) === 21)
ok('a lane is never below 14 px, and a zero row count is safe', laneHeight(10, 3) === 14 && laneHeight(0, 3) === 14 && laneHeight(93, 0) === 93)
ok('a fourth (Unassigned) row just divides the same area by 4', laneHeight(93, 4) === 23)
ok('view by lane height: markers below 26, bars 26-59, full cards from 60', laneView(14) === 'marker' && laneView(25) === 'marker' && laneView(26) === 'bar' && laneView(31) === 'bar' && laneView(59) === 'bar' && laneView(60) === 'full' && laneView(76) === 'full')
ok('at the default (31 px lanes) events show as bars with their name; at the minimum (21 px) as markers; fully dragged up (about 118 px lanes) as full cards', laneView(laneHeight(128 - CONTROL_H, 3)) === 'bar' && laneView(laneHeight(100 - CONTROL_H, 3)) === 'marker' && laneView(laneHeight(381 - CONTROL_H, 3)) === 'full')
ok('slot sizes: full and bar keep today\'s 100 + 10; markers are 10 + 4', J(SLOT.full) === '{"w":100,"gap":10}' && J(SLOT.bar) === '{"w":100,"gap":10}' && J(SLOT.marker) === '{"w":10,"gap":4}')
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
