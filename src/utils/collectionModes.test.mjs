// The three collection-mode names: ONE map, every screen reads it, and nothing stored changes. Pure.
import fs from 'node:fs'
// (run from the repository root, like the other suites)
import { MODE_LABEL, MODE_VALUES, modeLabel, modeFilterOptions } from '../config/collectionModes.js'
import { MODE_LABEL as TAG_LABEL, normMode, TAG_MODE_IDS } from './tagModes.js'
import { COLUMNS as HALF_COLS, buildSessionRows as halfRows } from './halvesScores.js'
import { COLUMNS as SESS_COLS } from './sessionScores.js'
import { describeHalfLine } from './savedHalf.js'
import { collectionDetails } from './myHalves.js'
let pass = 0, fail = 0
const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? '  ✓' : '  ✗'} ${n}${!c && d ? '   [' + String(d).slice(0, 260) + ']' : ''}`) }
const J = JSON.stringify

console.log('the map')
ok('the three names', J(MODE_LABEL) === J({ partial: 'Selected events', all: 'Full half', pressure_room: 'Pressure' }))
ok('the STORED values are exactly what they always were: partial / all / pressure_room', J(MODE_VALUES) === '["partial","all","pressure_room"]' && J(TAG_MODE_IDS) === '["partial","all","pressure_room"]')
ok('Tag reads the very same map (one place)', TAG_LABEL === MODE_LABEL)
ok('a blank, missing or unknown stored value has NO name (each screen keeps showing what it showed)', [undefined, null, '', ' ', 'xyz', 'ALL', 7, {}].every(v => modeLabel(v) === null))
ok('normMode is untouched: unknown still means the old "partial" behaviour', normMode('') === 'partial' && normMode('all') === 'all' && normMode('pressure_room') === 'pressure_room')
ok('filter options: the three names in order, with the STORED value as each option value', J(modeFilterOptions()) === '[{"value":"partial","label":"Selected events"},{"value":"all","label":"Full half"},{"value":"pressure_room","label":"Pressure"}]')

console.log('\nthe screens that print the name read from it')
const FILES = ['src/components/HalvesTable.jsx', 'src/components/SessionsTable.jsx', 'src/utils/myHalves.js', 'src/utils/savedHalf.js', 'src/utils/halvesScores.js', 'src/utils/sessionScores.js', 'src/pages/FieldPage.jsx']   // the two scores files print no name at all (their CSV keeps the stored code)
const OLD = ['Not all events', 'not all events', 'Pressure room']
for (const f of FILES) {
  const src = fs.readFileSync(f, 'utf8')
  const names = f.endsWith('FieldPage.jsx') ? OLD : [...OLD, 'All events']      // FieldPage also prints "All events cleared" (about events, not the mode)
  const lines = src.split('\n').filter(l => names.some(o => l.includes(o)) && !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l))
  ok(`${f}: no old mode name in a line of code (comments are history)`, lines.length === 0, lines.join(' | '))
}
{
  const src = fs.readFileSync('src/pages/FieldPage.jsx', 'utf8')
  ok('the start screen prints all three names from the map', ['partial', 'all', 'pressure_room'].every(k => src.includes(`{MODE_LABEL.${k}}`)))
}
{
  const get = (cols, key) => cols.find(c => c.key === key)
  for (const [name, cols] of [['halvesScores', HALF_COLS], ['sessionScores', SESS_COLS]]) {
    const m = get(cols, 'method')
    ok(`${name}: the exported Method column keeps the RAW stored codes (decision): partial / all / pressure_room, never the names`, m.csv({ collection_method: 'partial' }) === 'partial' && m.csv({ collection_method: 'all' }) === 'all' && m.csv({ collection_method: 'pressure_room' }) === 'pressure_room')
    ok(`${name}: a blank stays blank and an unknown value is exported as stored; sorting uses the STORED value too`, m.csv({ collection_method: '' }) === '' && m.csv({}) === '' && m.csv({ collection_method: 'xyz' }) === 'xyz' && m.sort({ collection_method: 'all' }) === 'all' && m.sort({ collection_method: 'pressure_room' }) === 'pressure_room')
  }
}
ok('saved-half line: "full half" / "selected events" / "pressure"; a blank method keeps "method ?", an unknown one is shown as stored', (() => {
  const line = m => describeHalfLine({ half: { exportDate: '2026-10-01 10:45', method: m, videoName: 'M.mp4' }, firestoreCount: 5, compared: false })
  return / · full half · /.test(line('all')) && / · selected events · /.test(line('partial')) && / · pressure · /.test(line('pressure_room')) && / · method \? · /.test(line('')) && / · xyz · /.test(line('xyz'))
})())
ok('My Halves details: the three names, and a dash for a blank or unknown value (as before)', (() => {
  const m = v => Object.fromEntries(collectionDetails({ collection_method: v })).Method
  return m('partial') === 'Selected events' && m('all') === 'Full half' && m('pressure_room') === 'Pressure' && m('') === '—' && m(undefined) === '—' && m('xyz') === '—'
})())
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
