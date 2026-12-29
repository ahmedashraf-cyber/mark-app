/**
 * EventsSidebar.jsx — the two event palettes flanking the video.
 * ============================================================================
 *
 * Renders the catalogue of taggable events the reviewer can pick from:
 *   • LEFT_EVENTS  — "offence" side (Pass family, Shot, Dribble, set-piece /
 *                    admin mouse-events like Card, Substitution, Camera On/Off…)
 *   • RIGHT_EVENTS — "defence" side (Block, Tackle, duels, Goal Keeper, Pressure)
 *
 * IMPORTANT: the `key` shown here is DISPLAY-ONLY. The real keyboard handling
 * lives in ReviewPage via shortcuts.js (KEY_TO_EVENT). These arrays must be
 * kept in sync with shortcuts.js by hand — if a key changes there, change the
 * label here too, or the on-screen hint will lie. (The v7.3.3 reshuffle and the
 * Camera On/Off additions were applied in both places for exactly this reason.)
 *
 * `key: null` entries are mouse-only events: their card is clickable and fires
 * onMouseEvent(ev); keyed entries are tagged via the keyboard.
 *
 * Props: side ('left'|'right'), activeKey (currently-pressed key, for the active
 * highlight), onMouseEvent (handler for clicking a mouse-only card).
 */
import { memo, Fragment } from 'react'

const LEFT_EVENTS = [
  { key: 'E',    label: 'Pass',              id: 'pass' },
  { key: 'I',    label: 'Pass Interception', id: 'pass_interception' },
  { key: 'P',    label: 'Pass Recovery',     id: 'pass_recovery' },
  { key: 'Q',    label: 'Pass (First time)', id: 'pass_first_time' },
  { key: 'S',    label: 'Shot',              id: 'shot' },
  { key: 'D',    label: 'Dribble',         id: 'dribble' },
  { key: 'W',    label: 'Reception',       id: 'reception' },
  { key: 'T',    label: 'Miscontrol',      id: 'miscontrol' },
  { key: null,  label: 'Fifty Fifty',     id: 'fifty_fifty' },
  { key: 'O',    label: 'Out',             id: 'out' },
  { key: 'X',    label: 'Foul Committed',  id: 'foul_committed' },
  { key: 'C',    label: 'Shield',          id: 'shield' },
  { key: null,   label: 'Card',            id: 'card' },
  { key: null,   label: 'Error',           id: 'error' },
  { key: null,   label: 'Own Goal Against',id: 'own_goal_against' },
  { key: null,   label: 'Stoppage',        id: 'stoppage' },
  { key: null,   label: 'Substitution',    id: 'substitution' },
  { key: null,   label: 'Tactical Shift',  id: 'tactical_shift' },
  { key: null,   label: 'Formation',       id: 'formation' },
  { key: null,   label: 'Camera Off',      id: 'camera_off' },
  { key: null,   label: 'Camera On',       id: 'camera_on' },
  { key: null,   label: 'Half start',      id: 'half_start' },
  { key: null,   label: 'Half end',        id: 'half_end' },
  { key: null,   label: 'Referee ball drop', id: 'referee_ball_drop' },
  { key: null,   label: 'Match status',    id: 'match_status' },
]

const RIGHT_EVENTS = [
  { key: 'B',    label: 'Block',            id: 'block' },
  { key: 'V',    label: 'Interception',     id: 'interception' },
  { key: 'A',    label: 'Tackle',           id: 'tackle' },
  { key: 'R',    label: 'Ball Recovery',    id: 'ball_recovery' },
  { key: 'F',    label: 'Clearance',        id: 'clearance' },
  { key: 'H',    label: 'Hold Up Duel',     id: 'hold_up_duel' },
  { key: 'Y',    label: 'Positioning Duel', id: 'positioning_duel' },
  { key: 'J',    label: 'Separation Duel',  id: 'separation_duel' },
  { key: 'U',    label: 'Leg Stretch Duel', id: 'leg_stretch_duel' },
  { key: 'K',    label: 'Goal Keeper',      id: 'goal_keeper' },
  { key: 'G',    label: 'Pressure',         id: 'pressure' },
  // shown in every panel, click only
  { key: null,   label: 'Referee ball drop', id: 'referee_ball_drop' },
  { key: null,   label: 'Match status',     id: 'match_status' },
]

function EventCard({ ev, active, onClick, disabled = false }) {
  const isMouseOnly = ev.key === null
  return (
    <div
      onClick={disabled ? undefined : onClick}
      data-disabled={disabled ? '1' : undefined} aria-disabled={disabled || undefined}
      title={disabled ? 'View only. This half has been compared.' : undefined}
      className={`event-card ${active ? 'active' : ''} ${isMouseOnly ? 'mouse-only' : ''}`}
      style={{ cursor: disabled ? 'not-allowed' : isMouseOnly || active ? 'pointer' : 'default', ...(disabled ? { opacity: 0.4 } : {}) }}
    >
      <span style={{
        fontSize: 12,
        color: active ? 'var(--p2)' : isMouseOnly ? 'var(--t-3)' : 'var(--t-2)',
        fontWeight: active ? 700 : 400,
        fontFamily: 'DM Sans, sans-serif',
        letterSpacing: active ? 0.1 : 0,
        transition: 'color 0.15s ease, font-weight 0.1s ease',
      }}>
        {ev.label}
      </span>
      {ev.key !== null ? (
        <span style={{
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10, fontWeight: 700,
          color: active ? 'var(--p2)' : 'var(--t-3)',
          background: active ? 'rgba(232,89,12,0.18)' : 'var(--bg-3)',
          border: `1px solid ${active ? 'rgba(232,89,12,0.45)' : 'var(--b-2)'}`,
          borderRadius: 4, padding: '1px 6px',
          minWidth: 20, textAlign: 'center',
          transition: 'all 0.15s ease',
          boxShadow: active ? '0 0 6px rgba(232,89,12,0.3)' : 'none',
        }}>
          {ev.key}
        </span>
      ) : (
        <span style={{
          fontSize: 9, color: 'var(--t-3)', fontStyle: 'italic',
          opacity: 0.6,
        }}>
          click
        </span>
      )}
    </div>
  )
}

// insertAfter (optional, FIELD only): { [eventId]: node } — a node rendered directly under that
// event's card. Scout passes nothing, so its panel is exactly as before.
// tagMode (FIELD only, from tagModes.sidebarFor): { only, hide, keys, addAfter } for the collection mode. Scout passes nothing, so its panel is exactly as before.
function EventsSidebar({ side, activeKey, onMouseEvent, extraItems, insertAfter, readOnly = false, tagMode = null }) {
  let events = side === 'left' ? LEFT_EVENTS : RIGHT_EVENTS
  if (tagMode) {
    events = events
      .filter(e => (!tagMode.only || tagMode.only.includes(e.id)) && !(tagMode.hide || []).includes(e.id))
      .map(e => (tagMode.keys && Object.prototype.hasOwnProperty.call(tagMode.keys, e.id)) ? { ...e, key: tagMode.keys[e.id] } : e)
    const adds = (tagMode.addAfter || []).filter(a => side === 'left')      // Shot (redirect) sits in the left panel, right under Shot
    events = events.flatMap(e => [e, ...adds.filter(a => a.afterId === e.id).map(a => a.card)])
  }
  const activeUpper = activeKey ? activeKey.toUpperCase() : null

  return (
    <div style={{
      width: 168, flexShrink: 0,
      background: 'linear-gradient(180deg, var(--bg-2) 0%, rgba(10,10,18,0.95) 100%)',
      borderLeft:  side === 'right' ? '1px solid var(--b-1)' : 'none',
      borderRight: side === 'left'  ? '1px solid var(--b-1)' : 'none',
      display: 'flex', flexDirection: 'column',
      overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        padding: '9px 12px 7px',
        borderBottom: '1px solid var(--b-1)',
        fontSize: 9, fontWeight: 800,
        color: side === 'left' ? 'var(--p2)' : '#0A84FF',
        letterSpacing: 1.5,
        textTransform: 'uppercase',
        fontFamily: 'Inter, sans-serif',
        background: side === 'left'
          ? 'rgba(232,89,12,0.06)'
          : 'rgba(10,132,255,0.06)',
      }}>
        {side === 'left' ? 'Offense' : 'Defense'}
      </div>

      {/* Events — extraItems rendered inside the same scroll container */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
        {events.map(ev => (
          insertAfter && insertAfter[ev.id] ? (
            <Fragment key={ev.id}>
              <EventCard
                ev={ev}
                active={ev.key !== null && activeUpper === ev.key} disabled={readOnly}
                onClick={ev.key === null ? () => onMouseEvent?.(ev) : undefined}
              />
              {insertAfter[ev.id]}
            </Fragment>
          ) : (
            <EventCard
              key={ev.id}
              ev={ev}
              active={ev.key !== null && activeUpper === ev.key} disabled={readOnly}
              onClick={ev.key === null ? () => onMouseEvent?.(ev) : undefined}
            />
          )
        ))}
        {extraItems}
      </div>
    </div>
  )
}

// Memoised: re-renders only when side/activeKey/onMouseEvent change — NOT on the
// parent's currentTime ticks during playback (keeps the video smooth).
export default memo(EventsSidebar)
