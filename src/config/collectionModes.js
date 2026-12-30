/**
 * collectionModes.js: the ONE place the three collection modes get their names. No imports, so any screen or module can use it.
 * ============================================================================
 * The STORED values never change and are never read from here: collectionMethod on the session, field_sessions.collection_method,
 * and scope_event_ids keep 'partial' / 'all' / 'pressure_room' exactly as they always were. Only what a person READS comes from this map.
 *
 *   'partial'        Selected events   (it was "Not all events")
 *   'all'            Full half         (it was "All events")
 *   'pressure_room'  Pressure          (it was "Pressure room")
 *
 * A blank, missing or unknown stored value has NO name here (modeLabel returns null), so every screen keeps showing what it always
 * showed for it (a dash, "(not recorded)", or the raw value).
 */
export const MODE_VALUES = ['partial', 'all', 'pressure_room']
export const MODE_LABEL = { partial: 'Selected events', all: 'Full half', pressure_room: 'Pressure' }

/** The name of a stored collection method, or null when it is blank or not one of the three. */
export const modeLabel = value => (typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODE_LABEL, value)) ? MODE_LABEL[value] : null

/** Options for a filter that lists the modes, in the order above ({ value, label }); the caller appends its own "not recorded" entry. */
export const modeFilterOptions = () => MODE_VALUES.map(value => ({ value, label: MODE_LABEL[value] }))
