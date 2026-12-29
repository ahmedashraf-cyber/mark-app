/**
 * receptionRule.js: may a Reception be tagged now, and by which team? PURE. "All events" only.
 * ============================================================================
 * A Reception must follow a Pass (camera off/on and pressure start/end may sit between). It may ALSO follow a Block, but only when BOTH hold:
 *   (a) the Block has the Deflection extra, and
 *   (b) the Block was a block of a PASS: the event before it (again skipping camera and pressure events) is a pass, and the Block did not
 *       close a Shot.
 * A Block that follows (or closed) a Shot / Shot (redirect) never allows a Reception, with or without Deflection. The Reception's team is then
 * the team that made the Pass, never the blocker's, with team_source 'inferred'. Not all events has no Reception gate and keeps asking.
 */
const PASS_FAMILY = new Set(['pass', 'pass_first_time', 'pass_interception', 'pass_recovery'])
const SKIP = new Set(['camera_off', 'camera_on', 'pressure_start', 'pressure_end'])

const hasDeflection = e => (e?.groups || []).some(g => (g.selections || []).some(s => s.code === 'EXTRA_DEFLECTION'))

/** events: committed events in commit order, newest LAST. Returns { allowed, viaBlock, team }. */
export function receptionDecision(events) {
  const list = Array.isArray(events) ? events : []
  let i = list.length - 1
  while (i >= 0 && SKIP.has(list[i]?.eventId)) i--
  if (i < 0) return { allowed: false, viaBlock: false, team: null }
  const prev = list[i]
  if (PASS_FAMILY.has(prev.eventId)) return { allowed: true, viaBlock: false, team: null }
  if (prev.eventId !== 'block') return { allowed: false, viaBlock: false, team: null }
  if (!hasDeflection(prev) || prev.closesEventId === 'shot') return { allowed: false, viaBlock: false, team: null }
  let j = i - 1
  while (j >= 0 && SKIP.has(list[j]?.eventId)) j--
  const pass = j >= 0 ? list[j] : null
  if (!pass || !PASS_FAMILY.has(pass.eventId)) return { allowed: false, viaBlock: false, team: null }
  const t = pass.team === 'home' || pass.team === 'away' ? pass.team : null
  return { allowed: true, viaBlock: true, team: t }
}
