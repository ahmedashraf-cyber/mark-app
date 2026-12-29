// The per-mode tables and key maps, the post-shot sequence rule (7c) and the Reception rule. Pure; synthetic fixtures.
import { EVENT_REGISTRY } from '../config/fieldConfig.js'
import { TAG_EVENTS, TAG_EVENT_BY_ID, EVENT_BY_ID, FIELD_EVENTS, optionsWithLegacy, legacyLabel, tagGroupsForEvent, getGroupOptions } from './fieldExtras.js'
import { normMode, keyMapFor, keyCollisions, keyOf, closePairsFor, isEventInMode, sidebarFor, offeredAfterShot, TAG_MODE_IDS, MODE_LABEL } from './tagModes.js'
import { checkShotSequence, allowedNextText, NO_OPEN_SHOT_MESSAGE } from './shotSequence.js'
import { receptionDecision } from './receptionRule.js'
let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 300) + ']' : ''}`) }
const J = JSON.stringify

console.log('the three modes')
ok('older / blank / unknown sessions behave as Not all events', ['', null, undefined, 'partial', 'x', 'ALL'].every(m => normMode(m) === 'partial') && normMode('all') === 'all' && normMode('pressure_room') === 'pressure_room')
ok('the labels (the central map: Selected events / Full half / Pressure)', MODE_LABEL.partial === 'Selected events' && MODE_LABEL.all === 'Full half' && MODE_LABEL.pressure_room === 'Pressure')
ok('NO mode binds one key to two events (checked for every mode)', TAG_MODE_IDS.every(m => keyCollisions(m).length === 0), J(TAG_MODE_IDS.map(m => keyCollisions(m))))
for (const m of ['partial', 'all']) {
  const km = keyMapFor(m)
  ok(`${m}: G is Goal keeper, and ONLY Goal keeper`, J((km.G || []).map(e => e.id)) === '["goal_keeper"]')
  ok(`${m}: K is bound to nothing (it was Goal keeper)`, !km.K)
  ok(`${m}: Z is Shot (redirect)`, J((km.Z || []).map(e => e.id)) === '["shot_redirect"]')
  ok(`${m}: Pressure start / Pressure end are not offered, and no key opens them`, !isEventInMode(m, 'pressure_start') && !isEventInMode(m, 'pressure_end') && !Object.values(km).flat().some(e => /^pressure/.test(e.id)))
  ok(`${m}: every other event is still offered (nothing else was removed)`, TAG_EVENTS.filter(e => !/^pressure_/.test(e.id)).every(e => isEventInMode(m, e.id)))
  ok(`${m}: an old open Pressure cannot turn G into "close pressure" (the pressure close pair is not in this mode)`, !closePairsFor(m).some(p => p.closeId === 'pressure_end') && closePairsFor(m).some(p => p.closeId === 'end_shot') && keyOf(m, 'goal_keeper') === 'G')
}
{
  const km = keyMapFor('pressure_room')
  ok('Pressure room: G is Pressure start (End is the same key, closed through the open-state pair)', J((km.G || []).map(e => e.id)) === '["pressure_start"]' && closePairsFor('pressure_room').some(p => p.closeId === 'pressure_end' && p.closeKey === 'G'))
  ok('Pressure room: no other keyboard event at all (K, Z, B, E ... are nothing)', Object.keys(km).join() === 'G')
  ok('Pressure room offers EXACTLY Pressure start, Pressure end, Half start, Half end', TAG_EVENTS.filter(e => isEventInMode('pressure_room', e.id)).map(e => e.id).sort().join() === 'half_end,half_start,pressure_end,pressure_start')
  ok('Pressure room keeps G for Goal keeper nowhere: Goal keeper is not offered', !isEventInMode('pressure_room', 'goal_keeper'))
  ok('switching mode rebuilds the WHOLE map: nothing from one mode is in another', J(Object.keys(keyMapFor('partial')).filter(k => keyMapFor('pressure_room')[k] && keyMapFor('partial')[k][0].id === keyMapFor('pressure_room')[k][0].id)) === '[]')
}
ok('the sidebar is told, per mode: Pressure card hidden and Goal keeper shows G; Pressure room shows only 3 cards', sidebarFor('all').hide.includes('pressure') && sidebarFor('all').keys.goal_keeper === 'G' && sidebarFor('all').addAfter[0].card.key === 'Z' && J(sidebarFor('pressure_room').only) === '["pressure","half_start","half_end"]' && sidebarFor('pressure_room').keys.pressure === 'G')
ok("FIELD_EVENTS (Drill's) is untouched: Goal keeper is still K, there is no Shot (redirect), Shot still has Diving/Standing", EVENT_BY_ID.goal_keeper.hotkey === 'K' && !EVENT_BY_ID.shot_redirect && FIELD_EVENTS.length === 40 && EVENT_BY_ID.shot.variants.variants[0].groups.find(g => g.id === 'gk_body_state').options.map(o => o.code).join() === 'GK_BODY_DIVING,GK_BODY_STANDING')

console.log('\nrule 7c can never trap the collector')
for (const m of ['partial', 'all']) {
  const need = ['end_shot', 'block', 'goal_keeper', 'shot_redirect', 'camera_off', 'camera_on', 'half_end']
  ok(`${m}: End shot, Block, Goal keeper, Shot (redirect), Camera off/on and Half end are ALL offered, and each can be tagged while a Shot is open`,
    J(offeredAfterShot(m)) === J(need) && need.every(id => checkShotSequence({ open: { team: 'home' }, eventId: id }).ok))
  ok(`${m}: each one has a KEY or a click (End shot S while open, Block B, Goal keeper G, Z; the camera and Half end cards)`,
    keyOf(m, 'block') === 'B' && keyOf(m, 'goal_keeper') === 'G' && keyOf(m, 'shot_redirect') === 'Z' && closePairsFor(m).find(p => p.closeId === 'end_shot').closeKey === 'S' && TAG_EVENT_BY_ID.camera_off.mouseOnly && TAG_EVENT_BY_ID.half_end.mouseOnly)
}

console.log('\nafter a Shot: the only events allowed')
const open = { team: 'home' }
const allowed = TAG_EVENTS.filter(e => checkShotSequence({ open, eventId: e.id }).ok).map(e => e.id)
ok('EXACTLY End shot, Block, Goal keeper, Shot (redirect), Camera off, Camera on, Half end are allowed', J(allowed.sort()) === J(['block', 'camera_off', 'camera_on', 'end_shot', 'goal_keeper', 'half_end', 'shot_redirect'].sort()), J(allowed))
for (const id of ['pass', 'foul_committed', 'card', 'stoppage', 'substitution', 'reception', 'out', 'shot', 'positioning_duel', 'pressure_start', 'end_stoppage', 'half_start', 'fifty_fifty']) {
  const r = checkShotSequence({ open, eventId: id, label: TAG_EVENT_BY_ID[id].label })
  ok(`${id} is refused, with a message that says a Shot is still open and lists what is allowed`, !r.ok && /Shot is still open/.test(r.message) && /End shot \(S, Home\)/.test(r.message) && /Block \(B, either team\)/.test(r.message) && /Goal keeper \(G, Away\)/.test(r.message) && /Shot redirect \(Z, Home\)/.test(r.message) && /Camera off \/ Camera on/.test(r.message) && r.message.includes(TAG_EVENT_BY_ID[id].label), r.message)
}
ok('the message names the shot\'s team', /\(Home shot\)/.test(checkShotSequence({ open: { team: 'home' }, eventId: 'pass', label: 'Pass' }).message) && /\(Away shot\)/.test(checkShotSequence({ open: { team: 'away' }, eventId: 'pass', label: 'Pass' }).message))
ok('teams are SET, not asked: End shot = the shot\'s team ("inherited"), Shot (redirect) = the same, Goal keeper = the OTHER team ("inferred"), Block asks',
  J(checkShotSequence({ open: { team: 'home' }, eventId: 'end_shot' }).team) === J({ value: 'home', source: 'inherited', ask: false })
  && J(checkShotSequence({ open: { team: 'away' }, eventId: 'shot_redirect' }).team) === J({ value: 'away', source: 'inherited', ask: false })
  && J(checkShotSequence({ open: { team: 'home' }, eventId: 'goal_keeper' }).team) === J({ value: 'away', source: 'inferred', ask: false })
  && J(checkShotSequence({ open: { team: 'away' }, eventId: 'goal_keeper' }).team) === J({ value: 'home', source: 'inferred', ask: false })
  && checkShotSequence({ open: { team: 'home' }, eventId: 'block' }).team.ask === true)
ok('roles: End shot, Block and Goal keeper CLOSE the shot; Shot (redirect) CONTINUES it; the camera events change nothing', ['end_shot', 'block', 'goal_keeper'].every(id => checkShotSequence({ open, eventId: id }).role === 'closes') && checkShotSequence({ open, eventId: 'shot_redirect' }).role === 'continues' && checkShotSequence({ open, eventId: 'camera_off' }).role === 'none')
ok('an UNKNOWN shot team (an old saved half) never traps: End shot / Shot (redirect) / Goal keeper ask the team and are allowed', ['end_shot', 'shot_redirect', 'goal_keeper', 'block'].every(id => { const r = checkShotSequence({ open: { team: null }, eventId: id }); return r.ok && r.team.ask === true }))
ok('Shot (redirect) with NO open shot is refused, with its own message', J(checkShotSequence({ open: null, eventId: 'shot_redirect' }).ok) === 'false' && checkShotSequence({ open: null, eventId: 'shot_redirect' }).message === NO_OPEN_SHOT_MESSAGE)
ok('with no open shot every other event is simply allowed', TAG_EVENTS.filter(e => e.id !== 'shot_redirect').every(e => checkShotSequence({ open: null, eventId: e.id }).ok))
ok('EDIT is never refused, even for an event the rule would refuse', checkShotSequence({ open, eventId: 'pass', editing: true }).ok && checkShotSequence({ open: null, eventId: 'shot_redirect', editing: true }).ok)
ok('the allowed text works without a team too', /same team/.test(allowedNextText(null)) && /other team/.test(allowedNextText(null)))

console.log('\nReception (All events)')
const E = (id, team, extra = {}) => ({ eventId: id, team, groups: [], ...extra })
const DEFL = { groups: [{ groupId: 'extras', selections: [{ code: 'EXTRA_DEFLECTION' }] }] }
const r1 = receptionDecision([E('half_start', 'home'), E('pass', 'home')])
ok('after a Pass: allowed (the phase decides the team, as before)', r1.allowed && !r1.viaBlock && r1.team === null)
ok('camera off/on and pressure start/end between a Pass and the Reception are skipped', receptionDecision([E('pass', 'home'), E('camera_off', null), E('pressure_start', 'away'), E('pressure_end', 'away')]).allowed)
const r2 = receptionDecision([E('pass', 'home'), E('block', 'away', DEFL)])
ok('Pass → Block(Deflection) → Reception: ALLOWED, and the team is the PASSER\'S (home), not the blocker\'s (away)', r2.allowed && r2.viaBlock && r2.team === 'home', J(r2))
ok('...the passer may be the away team too (the blocker is then home)', receptionDecision([E('pass', 'away'), E('block', 'home', DEFL)]).team === 'away')
ok('...a camera event between the Block and the Reception, or between the Pass and the Block, does not matter', receptionDecision([E('pass', 'home'), E('camera_on', null), E('block', 'away', DEFL), E('camera_off', null)]).allowed)
ok('Pass → Block (NO Deflection) → Reception: BLOCKED', !receptionDecision([E('pass', 'home'), E('block', 'away')]).allowed)
ok('Shot → Block(Deflection) → Reception: BLOCKED (the Block closed the shot)', !receptionDecision([E('shot', 'home'), E('block', 'away', { ...DEFL, closesEventId: 'shot' })]).allowed)
ok('...also when the Block carries no marker: the event before it is a Shot, not a Pass', !receptionDecision([E('shot', 'home'), E('block', 'away', DEFL)]).allowed)
ok('Shot (redirect) → Block(Deflection) → Reception: BLOCKED', !receptionDecision([E('shot', 'home'), E('shot_redirect', 'home'), E('block', 'away', { ...DEFL, closesEventId: 'shot' })]).allowed)
ok('a Block that CLOSED a shot is never a block of a Pass, even when, by video time, a Pass sits right before it (shot at 10 s, Pass at 20 s, Block at 21 s)', !receptionDecision([E('shot', 'home'), E('pass', 'home'), E('block', 'away', { ...DEFL, closesEventId: 'shot' })]).allowed && receptionDecision([E('shot', 'home'), E('pass', 'home'), E('block', 'away', DEFL)]).allowed)
ok('Reception → Block(Deflection) → Reception: BLOCKED (the Block is not a block of a Pass)', !receptionDecision([E('reception', 'home'), E('block', 'away', DEFL)]).allowed)
ok('a Block alone, a Reception first, a Card after a Pass: all BLOCKED', !receptionDecision([E('block', 'away', DEFL)]).allowed && !receptionDecision([]).allowed && !receptionDecision([E('pass', 'home'), E('card', 'home')]).allowed)
ok('a passer with no team gives allowed with no team (the page then asks, never guesses)', J(receptionDecision([E('pass', null), E('block', 'away', DEFL)])) === J({ allowed: true, viaBlock: true, team: null }))
ok('junk input never throws', J(receptionDecision(null)) === J({ allowed: false, viaBlock: false, team: null }) && !receptionDecision([null, {}, { eventId: 5 }]).allowed)


console.log('\nlegacy codes stay readable (Tag Editor, old sessions)')
{
  const g = tagGroupsForEvent('shot', ['BODY_RIGHT_FOOT']).find(x => x.id === 'gk_body_state')
  const offered = getGroupOptions(g, [], [])
  ok('the Shot now offers Set / Prone / Moving, with keys 1 2 3', offered.map(o => o.label).join() === 'Set,Prone,Moving' && offered.map(o => o.toggleKey).join() === '1,2,3')
  const shown = optionsWithLegacy(offered, 'GK_BODY_STANDING')
  ok('a saved "Standing" is SHOWN as "Standing (legacy)", selected, and the offered ones are still there', shown.length === 4 && shown[3].code === 'GK_BODY_STANDING' && shown[3].label === 'Standing (legacy)' && shown[3].legacy)
  ok('a saved code that IS offered adds nothing; nothing saved adds nothing', optionsWithLegacy(offered, 'GK_STANCE_SET').length === 3 && optionsWithLegacy(offered, '').length === 3 && optionsWithLegacy(offered, null).length === 3)
  ok('End shot "Redirect", Goal keeper "Save (Success / SE)" and "Diving" all have readable labels', legacyLabel('END_SHOT_REDIRECT') === 'Redirect' && legacyLabel('GK_TYPE_SAVE_SUCCESS') === 'Save (Success / SE)' && legacyLabel('GK_BODY_DIVING') === 'Diving')
  ok('a code nobody knows shows as itself (never a blank, never a crash)', legacyLabel('SOMETHING_NEW') === 'SOMETHING_NEW' && optionsWithLegacy(offered, 'SOMETHING_NEW')[3].label === 'SOMETHING_NEW (legacy)')
  const multi = optionsWithLegacy([{ code: 'EXTRA_AERIAL_WON', label: 'Aerial won' }, { code: 'EXTRA_THROUGH_BALL', label: 'Through ball' }], 'EXTRA_AERIAL_WON|EXTRA_THROUGH_BALL')
  ok('a multi-select cell is ONE read-only entry "A + B", and it is not called legacy when every part is still offered', multi.length === 3 && multi[2].label === 'Aerial won + Through ball' && !multi[2].legacy)
  ok('the Tag Editor groups come from the Tag definitions: Shot (redirect) has a chain, End shot has no Redirect', tagGroupsForEvent('shot_redirect', ['BODY_HEAD']).map(x => x.id).join() === 'body_part,extras,technique,gk_body_state' && tagGroupsForEvent('end_shot').find(x => x.id === 'outcome').options.length === 3)
  ok('every Tag event that has groups resolves a chain without throwing (no unknown event, no empty variant)', TAG_EVENTS.every(e => { try { return Array.isArray(tagGroupsForEvent(e.id)) } catch { return false } }))
}

console.log('\nthe Tag definitions (each approved item), and the untouched ones Drill reads')
{
  const T = TAG_EVENT_BY_ID, F = EVENT_BY_ID
  const types = d => d.typeGroup.options.map(o => o.code)
  ok('Goal keeper (Tag): 6 offered types in Not all events, no "Save (Success / SE)"; the 2 All-events types stay', !types(T.goal_keeper).includes('GK_TYPE_SAVE_SUCCESS') && types(T.goal_keeper).length === 7 && types(T.goal_keeper).includes('GK_TYPE_SAVE_ATTEMPT') && types(T.goal_keeper).includes('GK_TYPE_CONCEDED_NO_SAVE'))
  ok('...Drill still sees all 8 (with Save (Success / SE) at key 5)', types(F.goal_keeper).length === 8 && F.goal_keeper.typeGroup.options.find(o => o.code === 'GK_TYPE_SAVE_SUCCESS').toggleKey === '5')
  ok('...the Save (Success / SE) VARIANT is still there, so an old saved event still resolves its groups', T.goal_keeper.variants.variants.some(v => v.when.includes('GK_TYPE_SAVE_SUCCESS')))
  const sa = d => d.variants.variants.find(v => v.when.includes('GK_TYPE_SAVE_ATTEMPT')).groups.map(g => g.id).join()
  ok('Save attempt (Tag) does NOT ask Miscommunication; every other GK type still does', sa(T.goal_keeper) === 'outcome' && sa(F.goal_keeper) === 'outcome,miscommunication' && ['GK_TYPE_COLLECTED', 'GK_TYPE_PUNCH', 'GK_TYPE_KEEPER_SWEEPER', 'GK_TYPE_SAVE_WON', 'GK_TYPE_SAVE_SUCCESS'].every(c => T.goal_keeper.variants.variants.find(v => v.when.includes(c)).groups.some(g => g.id === 'miscommunication')))
  ok('Fifty fifty (Tag) asks Outcome first, then the extras; Drill keeps extras first; toggle keys of every option are unchanged', T.fifty_fifty.groups.map(g => g.id).join() === 'outcome,extras' && F.fifty_fifty.groups.map(g => g.id).join() === 'extras,outcome' && J(T.fifty_fifty.groups[0].options.map(o => o.toggleKey)) === '["1","2"]' && J(T.fifty_fifty.groups[1].options.map(o => o.toggleKey)) === '["1","2"]')
  ok('Camera off / on (Tag) are noTeam; the original definitions are not', T.camera_off.noTeam && T.camera_on.noTeam && !F.camera_off.noTeam && !F.camera_on.noTeam)
  ok('End shot (Tag): Post, Wayward, Out endline (keys 1 2 3); no Redirect; Drill keeps Redirect at 4', J(T.end_shot.groups[0].options.map(o => o.code)) === '["END_SHOT_POST","END_SHOT_WAYWARD","END_SHOT_OUT_ENDLINE"]' && F.end_shot.groups[0].options.some(o => o.code === 'END_SHOT_REDIRECT' && o.toggleKey === '4'))
  ok('Shot (redirect): key Z, offered after Shot, Drill-hidden, tag-only, type SHOT_TYPE_REDIRECT, continues "shot", asks no Outcome', T.shot_redirect.hotkey === 'Z' && T.shot_redirect.drillHidden && T.shot_redirect.tagOnly && T.shot_redirect.autoType.code === 'SHOT_TYPE_REDIRECT' && T.shot_redirect.continuesEventId === 'shot' && !T.shot_redirect.variants.variants.some(v => v.groups.some(g => g.id === 'outcome')) && T.shot.variants.variants.every(v => v.groups.some(g => g.id === 'outcome')))
  ok('Shot (redirect) has the SAME other groups as Shot, including the new body-state group, for every body part', T.shot.variants.variants.every((v, i) => J(v.groups.filter(g => g.id !== 'outcome').map(g => g.id)) === J(T.shot_redirect.variants.variants[i].groups.map(g => g.id)) && v.groups.find(g => g.id === 'gk_body_state') === T.shot_redirect.variants.variants[i].groups.find(g => g.id === 'gk_body_state')))
  ok('Shot (Tag) body state: Set / Prone / Moving on the SAME group id and the existing GK_STANCE_* codes (no old code reused for a new label)', J(T.shot.variants.variants[0].groups.find(g => g.id === 'gk_body_state').options.map(o => o.code)) === '["GK_STANCE_SET","GK_STANCE_PRONE","GK_STANCE_MOVING"]')
  ok('the other events are the SAME objects as Drill reads (nothing else was copied or changed)', TAG_EVENTS.filter(e => !['shot', 'shot_redirect', 'end_shot', 'goal_keeper', 'fifty_fifty', 'camera_off', 'camera_on'].includes(e.id)).every(e => e === EVENT_BY_ID[e.id]))
  const reg = EVENT_REGISTRY.find(e => e.code === 'shot_redirect')
  ok('registry: shot_redirect is id 1140 (in the 1xxx Offense range; Self-Review groups 2xxx Defense, 3xxx-8xxx Close), with no duplicate id', reg?.numericId === 1140 && reg.label === 'Shot (redirect)' && new Set(EVENT_REGISTRY.map(e => e.numericId)).size === EVENT_REGISTRY.length)
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
