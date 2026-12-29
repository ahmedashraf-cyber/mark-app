/**
 * tagModes.js: what each Tag collection mode offers: its events, its keys, its palette. PURE.
 * ============================================================================
 * Three modes, chosen on the start screen and stored on the session as collectionMethod:
 *   'partial'        Selected events   (was "Not all events")
 *   'all'            Full half         (was "All events")
 *   'pressure_room'  Pressure          (was "Pressure room"): Pressure start / Pressure end (G, a toggle) plus Half start / Half end
 *
 * Until v7.12.40 there was ONE key map for every mode (EVENT_BY_KEY, built once). Now each mode has its own, built from the Tag definitions
 * and the events the mode offers, so switching mode swaps the whole map and nothing stale can stay bound:
 *   Not all events / All events   Pressure is not offered; Goal keeper is G; Shot (redirect) is Z.
 *   Pressure room                 only the four events above; G is Pressure start / Pressure end.
 * An older session with no method, or one this code does not know, behaves as Not all events (that is what it was collected as).
 */
import { TAG_EVENTS, TAG_OPEN_STATE_PAIRS } from './fieldExtras'
import { MODE_LABEL } from '../config/collectionModes'

export const MODE_PARTIAL = 'partial', MODE_ALL = 'all', MODE_PRESSURE_ROOM = 'pressure_room'
export const TAG_MODE_IDS = [MODE_PARTIAL, MODE_ALL, MODE_PRESSURE_ROOM]
export { MODE_LABEL }   // the names live in ONE place: src/config/collectionModes.js

/** What the session's collectionMethod means to Tag. null / '' / unknown = Not all events. */
export const normMode = m => (m === MODE_ALL || m === MODE_PRESSURE_ROOM) ? m : MODE_PARTIAL

const PRESSURE_IDS = ['pressure_start', 'pressure_end']
const ROOM_IDS = ['pressure_start', 'pressure_end', 'half_start', 'half_end']

/** Is this event offered in the mode? (Close events such as end_shot are offered wherever their opener is.) */
export function isEventInMode(mode, eventId) {
  const m = normMode(mode)
  return m === MODE_PRESSURE_ROOM ? ROOM_IDS.includes(eventId) : !PRESSURE_IDS.includes(eventId)
}

/** { 'E': [eventDef], … } for the keyboard events the mode offers. Close events share their opener's key by design and are handled by closePairsFor. */
export function keyMapFor(mode) {
  const out = {}
  TAG_EVENTS.forEach(e => {
    if (!e.hotkey || e.closesEventId || !isEventInMode(mode, e.id)) return
    ;(out[e.hotkey.toUpperCase()] ||= []).push(e)
  })
  return out
}

/** Keys bound to more than one event in this mode. Must be empty for every mode. */
export function keyCollisions(mode) {
  return Object.entries(keyMapFor(mode)).filter(([, evs]) => evs.length > 1).map(([k, evs]) => ({ key: k, events: evs.map(e => e.id) }))
}

/** The open-state pairs whose CLOSE event the mode offers: an old open Pressure must not turn G into "close pressure" in Not all events. */
export const closePairsFor = mode => TAG_OPEN_STATE_PAIRS.filter(p => isEventInMode(mode, p.closeId))

/** The key shown for an event in this mode, or null. */
export function keyOf(mode, eventId) {
  const hit = Object.entries(keyMapFor(mode)).find(([, evs]) => evs.some(e => e.id === eventId))
  return hit ? hit[0] : null
}

/**
 * What the two sidebars show. The sidebar is shared with Scout, so it is told, not changed:
 *   only        null = show everything the sidebar knows; otherwise the ONLY card ids to show
 *   hide        card ids to hide
 *   keys        card id -> the key to show on it in this mode
 *   addAfter    cards the sidebar does not know, to add after another card: { afterId, card }
 * Sidebar ids are the ones EventsSidebar uses ('pressure' is the Pressure card).
 */
export function sidebarFor(mode) {
  const m = normMode(mode)
  if (m === MODE_PRESSURE_ROOM) return { only: ['pressure', 'half_start', 'half_end'], hide: [], keys: { pressure: 'G' }, addAfter: [] }
  return {
    only: null, hide: ['pressure'], keys: { goal_keeper: 'G' },
    addAfter: [{ afterId: 'shot', card: { key: 'Z', label: 'Shot (redirect)', id: 'shot_redirect' } }],
  }
}

/** Events a collector can tag right after a Shot, in this mode (rule 7c). Used by the test that proves the rule can never trap anyone. */
export function offeredAfterShot(mode) {
  const need = ['end_shot', 'block', 'goal_keeper', 'shot_redirect', 'camera_off', 'camera_on', 'half_end']
  return need.filter(id => isEventInMode(mode, id))
}

// Fail loudly, at load, if a mode ever binds one key to two events.
;(() => {
  TAG_MODE_IDS.forEach(m => {
    const c = keyCollisions(m)
    if (c.length) console.error(`[MARK tagModes] key collision in mode ${m}: ${c.map(x => `${x.key} = ${x.events.join(', ')}`).join('; ')}`)
  })
})()
