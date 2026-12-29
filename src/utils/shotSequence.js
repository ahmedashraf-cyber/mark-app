/**
 * shotSequence.js: what may be tagged while a Shot is open. PURE. One rule set for the whole shot sequence.
 * ============================================================================
 * After a Shot (and after a Shot (redirect)) the ONLY events allowed next are:
 *   End shot            same team as the shot          closes the shot
 *   Block               either team                    closes the shot
 *   Goal keeper         the OTHER team                 closes the shot
 *   Shot (redirect)     same team as the shot          continues it (same pair)
 *   Camera off / on     no team                        changes nothing
 *   Half end                                           force-closes everything, as it always did
 * Everything else (Pass, Foul, Card, Stoppage, Substitution, a duel, ...) is refused with a message that says a Shot is still open and lists
 * exactly what is allowed. Edit is never refused (re-tagging an older event must always be possible), and Delete never goes through here.
 *
 * Teams are SET, not asked, for End shot / Shot (redirect) (the shot's team, source 'inherited') and Goal keeper (the other team, source
 * 'inferred'), so the wrong team cannot be entered. Block still asks. If the shot's team is unknown (an old saved half) the team is asked and
 * not constrained: the rule must never leave a collector with nothing to press.
 */
export const SHOT_CLOSER_IDS = ['end_shot', 'block', 'goal_keeper']
export const SHOT_CONTINUE_IDS = ['shot_redirect']
const NEUTRAL_IDS = ['camera_off', 'camera_on', 'half_end']

export const otherTeam = t => t === 'home' ? 'away' : t === 'away' ? 'home' : null
export const teamWord = t => t === 'home' ? 'Home' : t === 'away' ? 'Away' : ''

/** The sentence listing what is allowed, as the collector reads it. */
export function allowedNextText(shotTeam) {
  const t = teamWord(shotTeam)
  return `End shot (S${t ? `, ${t}` : ', same team'}) · Block (B, either team) · Goal keeper (G${shotTeam ? `, ${teamWord(otherTeam(shotTeam))}` : ', other team'}) · Shot redirect (Z${t ? `, ${t}` : ', same team'}) · Camera off / Camera on · Half end`
}

export const NO_OPEN_SHOT_MESSAGE = 'Shot (redirect) can only follow a Shot (or another Shot (redirect)), and no Shot is open.'

/**
 * @param open     null when no shot is open, else { team: 'home' | 'away' | null }
 * @param eventId  the event about to be tagged
 * @param editing  true when an existing event is being re-tagged (exempt)
 * @param label    the event's name, for the message
 * @returns { ok, message?, role: 'none'|'closes'|'continues', team: null | { value, source, ask } }
 */
export function checkShotSequence({ open, eventId, editing = false, label = '' }) {
  if (editing) return { ok: true, role: 'none', team: null }
  if (!open) {
    if (eventId === 'shot_redirect') return { ok: false, message: NO_OPEN_SHOT_MESSAGE, role: 'none', team: null }
    return { ok: true, role: 'none', team: null }
  }
  const st = open.team === 'home' || open.team === 'away' ? open.team : null
  if (NEUTRAL_IDS.includes(eventId)) return { ok: true, role: 'none', team: null }
  if (eventId === 'end_shot')      return { ok: true, role: 'closes',    team: st ? { value: st, source: 'inherited', ask: false } : { value: null, source: null, ask: true } }
  if (eventId === 'shot_redirect') return { ok: true, role: 'continues', team: st ? { value: st, source: 'inherited', ask: false } : { value: null, source: null, ask: true } }
  if (eventId === 'goal_keeper')   return { ok: true, role: 'closes',    team: st ? { value: otherTeam(st), source: 'inferred', ask: false } : { value: null, source: null, ask: true } }
  if (eventId === 'block')         return { ok: true, role: 'closes',    team: { value: null, source: null, ask: true } }
  const who = label ? `${label} is not allowed` : 'That event is not allowed'
  return {
    ok: false, role: 'none', team: null,
    message: `${who} while a Shot is still open${st ? ` (${teamWord(st)} shot)` : ''}. Allowed next: ${allowedNextText(st)}.`,
  }
}
