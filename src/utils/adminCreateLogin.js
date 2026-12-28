/**
 * adminCreateLogin.js: create (or check) a Firebase LOGIN for a roster person, from the Admin page. Admin only.
 * ============================================================================
 * Until now Admin "Add user" only wrote a roster row. A roster row is not a login: nothing in MARK created the Firebase account, so a
 * person added that way saw "Incorrect email or password", and "Reset password" said "sent" while nothing was sent (Firebase answers
 * success for an email that has no account).
 *
 * HOW. The account is created on a SECOND, temporary Firebase app (same project settings, own name, in-memory sign-in state), never
 * on the app the admin is signed in with. Creating a user signs that user in on the app that created them; doing it on the main app
 * would sign the ADMIN out. The temporary app is signed out and deleted in a `finally`, even on error. The main `auth` is never
 * imported here, never touched. Calls run one at a time.
 *
 * THE PASSWORD is typed by the admin. It is passed to exactly one Firebase request (create, or the test sign-in of verifyPassword) and
 * goes nowhere else from this file: never logged, never put in an error, never returned. Error text that could contain it is scrubbed.
 * An account that ALREADY EXISTS is never touched: its password is not changed (Firebase refuses: auth/email-already-in-use).
 *
 * Nothing here writes to the Sheet or to Firestore.
 */
import { getApp, initializeApp, deleteApp } from 'firebase/app'
import {
  initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut,
} from 'firebase/auth'

const REAL = {
  getApp, initializeApp, deleteApp, initializeAuth, inMemoryPersistence,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, signOut,
}

export const MIN_PASSWORD = 8

// ── email ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export const normEmail = v => String(v ?? '').trim().toLowerCase()
export const isValidEmail = v => { const e = normEmail(v); return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) }

/**
 * Gmail ignores dots and "+tag" in the part before the @, and googlemail.com is gmail.com. Firebase does NOT: a.b@gmail.com and
 * ab@gmail.com are different logins. So this key is used only to WARN about look-alikes, never to match or to merge.
 */
export function gmailKey(email) {
  const e = normEmail(email), at = e.lastIndexOf('@')
  if (at < 1) return e
  const local = e.slice(0, at), domain = e.slice(at + 1)
  if (domain === 'gmail.com' || domain === 'googlemail.com') return `${local.split('+')[0].replace(/\./g, '')}@gmail.com`
  return e
}

/** Roster rows whose email differs from this one but looks the same to Gmail (dots, +tag, googlemail). Warn only. */
export function findNearDuplicates(users, email) {
  const e = normEmail(email), key = gmailKey(email)
  return (Array.isArray(users) ? users : []).filter(u => u && u.email && normEmail(u.email) !== e && gmailKey(u.email) === key)
}

const normCode = v => String(v ?? '').trim().replace(/\s+/g, '').toUpperCase()
/** The same two checks addUser makes, made BEFORE any account exists so a refused add never leaves a login behind. */
export function findExactDuplicate(users, { code, email }) {
  const list = Array.isArray(users) ? users : []
  const e = normEmail(email)
  if (normCode(code) && list.some(u => u && normCode(u.code) === normCode(code))) return `HR-code ${String(code).trim()} already exists in the roster.`
  if (e && list.some(u => u && normEmail(u.email) === e)) return `${e} already exists in the roster.`
  return ''
}

// ── password ────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * '' when acceptable, else the first problem in plain words. HR-code login compares against the Sheet cell TRIMMED
 * (LoginPage.jsx:48), so a password with a space at either end could never match there: refused.
 */
export function passwordProblem(password, confirm) {
  const p = typeof password === 'string' ? password : ''
  if (p.length < MIN_PASSWORD) return `The password needs at least ${MIN_PASSWORD} characters.`
  if (p !== p.trim()) return 'The password cannot start or end with a space.'
  if (confirm !== undefined && p !== confirm) return 'The two passwords do not match.'
  return ''
}
/** A hint only: 'weak' | 'fair' | 'strong'. Never blocks. */
export function passwordStrength(password) {
  const p = typeof password === 'string' ? password : ''
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length
  if (p.length >= 12 && classes >= 3) return 'strong'
  if (p.length >= 9 && classes >= 2) return 'fair'
  return 'weak'
}

// ── errors ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A failure with a code the page can show in small text. Carries no request, no password, no original Firebase error. */
export class LoginError extends Error {
  constructor(code, message) { super(message); this.name = 'LoginError'; this.code = code }
}

const TEXT = {
  'auth/invalid-email': 'The email address is not valid.',
  'auth/operation-not-allowed': 'Creating logins is switched off in Firebase (Authentication, Settings, User actions).',
  'auth/admin-restricted-operation': 'Creating logins is switched off in Firebase (Authentication, Settings, User actions).',
  'auth/network-request-failed': 'No internet connection.',
  'auth/too-many-requests': 'Firebase is limiting requests from this computer. Wait a few minutes before trying again.',
  'auth/weak-password': 'Firebase rejected the password as too weak. Choose a longer or more varied one.',
  'auth/password-does-not-meet-requirements': 'Firebase rejected the password: it does not meet the project\u2019s password policy.',
  'auth/quota-exceeded': 'Firebase\u2019s daily quota for this was reached. Try again tomorrow.',
  'auth/user-disabled': 'This login is disabled in Firebase.',
  'auth/invalid-credential': 'Firebase does not accept that password for this email: either it is not this login\u2019s current password, or the login does not exist.',
  'auth/wrong-password': 'Firebase does not accept that password for this email: it is not this login\u2019s current password.',
  'auth/user-not-found': 'There is no login for this email in Firebase.',
}
const MISMATCH = new Set(['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'])

/** Remove any secret from a piece of text. */
export function scrub(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) if (typeof s === 'string' && s.length > 0) out = out.split(s).join('\u2022\u2022\u2022')
  return out
}

/** { code, message } for any error from the Firebase calls. The message never contains a secret passed in `secrets`. */
export function describeAuthError(err, secrets = []) {
  const code = typeof err?.code === 'string' && err.code ? err.code : 'unknown'
  const known = TEXT[code]
  const raw = scrub(err?.message || (typeof err === 'string' ? err : ''), secrets).replace(/^Firebase:\s*/i, '')
  return { code, message: known || (raw ? raw : 'Something went wrong.') }
}
export const isMismatchCode = code => MISMATCH.has(code)

// ── running on the temporary app ────────────────────────────────────────────────────────────────────────────────────
let chain = Promise.resolve()
/** One Firebase job at a time: two clicks can never interleave, and one failure never blocks the next. */
const serial = job => { const run = chain.then(() => job(), () => job()); chain = run.then(() => undefined, () => undefined); return run }

function randomName() {
  const bytes = new Uint8Array(6); (globalThis.crypto || {}).getRandomValues?.(bytes)
  return 'mark-admin-create-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') + '-' + Date.now().toString(36)
}

async function onTemporaryApp(deps, work) {
  let app = null, auth2 = null
  try {
    try {
      app = deps.initializeApp(deps.getApp().options, randomName())
      auth2 = deps.initializeAuth(app, { persistence: deps.inMemoryPersistence })
    } catch { throw new LoginError('app/init-failed', 'Could not start the temporary sign-in used to create logins. Nothing was created.') }
    return await work(auth2)
  } finally {
    // Always, even after an error: leave nothing signed in and no app (and no auth listeners) behind.
    if (auth2) { try { await deps.signOut(auth2) } catch { /* nothing to sign out of */ } }
    if (app) { try { await deps.deleteApp(app) } catch { /* already gone */ } }
  }
}

/**
 * Create the login for `email` with the password the admin typed.
 *   → { status: 'created' | 'exists', email, resetSent, resetError }
 * 'exists' means Firebase already had this email: NOTHING about that login was changed (its password included).
 * A reset email is sent only for a NEW login and only when `sendReset` is true; for an existing one the caller offers it.
 * Throws LoginError (code + message) when the account step fails: nothing was created. A bad email or password makes no request at all.
 */
export function createLogin({ email, password, sendReset = false }, deps = REAL) {
  const e = normEmail(email)
  if (!isValidEmail(e)) return Promise.reject(new LoginError('auth/invalid-email', TEXT['auth/invalid-email']))
  const bad = passwordProblem(password)
  if (bad) return Promise.reject(new LoginError('app/weak-password', bad))
  return serial(() => onTemporaryApp(deps, async auth2 => {
    let status
    try { await deps.createUserWithEmailAndPassword(auth2, e, password); status = 'created' }
    catch (err) {
      if (err?.code === 'auth/email-already-in-use') status = 'exists'
      else { const d = describeAuthError(err, [password]); throw new LoginError(d.code, d.message) }
    }
    const out = { status, email: e, resetSent: false, resetError: null }
    if (status === 'created' && sendReset) {
      try { await deps.sendPasswordResetEmail(auth2, e); out.resetSent = true }
      catch (err) { out.resetError = describeAuthError(err, [password]) }
    }
    return out
  }))
}

/**
 * Does Firebase accept this password for this email? A TEST sign-in on the temporary app, so the admin's own session is untouched.
 *   → { ok: true } | { ok: false, code, message, mismatch }   (mismatch: it is simply not the current password / there is no login)
 * This is how "Set HR-code password" proves a password before writing it to the Sheet. No Firebase password is ever read.
 */
export function verifyPassword({ email, password }, deps = REAL) {
  const e = normEmail(email)
  if (!isValidEmail(e)) return Promise.resolve({ ok: false, code: 'auth/invalid-email', message: TEXT['auth/invalid-email'], mismatch: false })
  const bad = passwordProblem(password)
  if (bad) return Promise.resolve({ ok: false, code: 'app/weak-password', message: bad, mismatch: false })
  return serial(() => onTemporaryApp(deps, async auth2 => {
    try { await deps.signInWithEmailAndPassword(auth2, e, password); return { ok: true } }
    catch (err) { const d = describeAuthError(err, [password]); return { ok: false, code: d.code, message: d.message, mismatch: isMismatchCode(d.code) } }
  }))
}

// ── the texts the page shows (kept here so they can be tested) ───────────────────────────────────────────────────────
export const DRIFT_NOTE = 'If this person later changes their password through a reset email, Firebase\u2019s password changes but the Sheet password does not, '
  + 'so HR-code login then fails with \u201cIncorrect email or password\u201d while email login with the new password still works. '
  + '\u201cSet HR-code password\u201d fixes it.'
export const UNIQUE_NOTE = 'Use a password nobody else uses: HR-code passwords sit in the Sheet in plain text and every installed copy of MARK can read them.'
export const NEVER_RECREATE_NOTE = 'Never delete and recreate a login: this person\u2019s history is keyed to their account, and a new account starts empty.'

/** The confirmation for Add user. States exactly what will happen. */
export function buildAddConfirm({ email, role, code, hrLogin, sendReset, collector, near = [] }) {
  const L = ['Create a login and add this person?', '', `Email: ${email}`, `Role: ${role}`, `HR-code: ${code}`, '',
    '\u2022 A Firebase login is created FIRST, with the password you typed. If nothing can be created, nothing is written to the roster.',
    '\u2022 If this email ALREADY has a login, nothing about it is changed (its password stays as it is) and you are offered a reset email.',
    '\u2022 Then the roster row is added.']
  L.push(hrLogin
    ? '\u2022 The password is ALSO stored in the Sheet, in plain text, so HR-code login works.'
    : '\u2022 HR-code login is NOT enabled: the Sheet password stays blank (email login only).')
  L.push(sendReset ? `\u2022 A reset email is also sent to ${email} (new logins only).` : '\u2022 No reset email is sent.')
  if (near.length) L.push('', `\u26A0 Another roster row looks like the same Gmail address: ${near.map(u => u.email).join(', ')}. Continue only if this is a different person.`)
  if (collector) L.push('', `\u26A0 ${DRIFT_NOTE}`)
  L.push('', UNIQUE_NOTE, NEVER_RECREATE_NOTE)
  return L.join('\n')
}
/** The confirmation for the per-row "Create login" (no roster change). */
export function buildCreateLoginConfirm({ email, role, sendReset, collector }) {
  const L = ['Create a login for this roster person?', '', `Email: ${email}`, `Role: ${role || '(no role)'}`, '',
    '\u2022 A Firebase login is created with the password you typed. The roster is NOT changed and column E is NOT written.',
    '\u2022 If this email ALREADY has a login, nothing about it is changed (its password stays as it is) and you are offered a reset email.']
  L.push(sendReset ? `\u2022 A reset email is also sent to ${email} (new logins only).` : '\u2022 No reset email is sent.')
  if (collector) L.push('', `\u26A0 ${DRIFT_NOTE}`)
  L.push('', UNIQUE_NOTE, NEVER_RECREATE_NOTE)
  return L.join('\n')
}
/** The honest reset toast: the library cannot know whether mail was sent. */
export const resetAcceptedText = email => `Google accepted the request for ${email}. If nothing arrives in a few minutes, check Spam, or the account may not exist.`
