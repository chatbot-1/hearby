/**
 * Spotify's Web Playback SDK: turns this browser tab into a Spotify speaker named "Hearby web player",
 * so a host can play music from Hearby without touching their phone. Premium only, desktop browsers only
 * (Spotify's rule). One player per tab; it keeps playing while you move between screens.
 *
 * It also keeps the music going on its own:
 * - A reload picks the song back up in the new page (WebPlayerKeeper does that on load, using
 *   takeWebPlayerResume), because a reload ends the old page's player and its sound with it.
 * - When what it was playing runs out (a playlist, Liked Songs, an album) with nothing next, it asks the server
 *   for more, so the music only stops when someone stops it.
 */
import { api } from './api'
import type { Me } from './types'

interface SdkTrack {
  uri: string
  id: string | null
  name: string
}

/** What the SDK reports in player_state_changed. Null there means playback moved to another device. */
interface SdkState {
  paused: boolean
  position: number
  duration: number
  loading?: boolean
  track_window: {
    current_track: SdkTrack | null
    next_tracks: SdkTrack[]
    previous_tracks: SdkTrack[]
  }
}

interface SdkPlayer {
  connect(): Promise<boolean>
  disconnect(): void
  activateElement?(): Promise<void>
  resume(): Promise<void>
  getCurrentState(): Promise<SdkState | null>
  addListener(event: 'player_state_changed', cb: (state: SdkState | null) => void): boolean
  addListener(event: 'autoplay_failed', cb: () => void): boolean
  addListener(event: string, cb: (payload: { device_id?: string; message?: string }) => void): boolean
}

interface SdkPlayerOptions {
  name: string
  volume?: number
  getOAuthToken: (cb: (token: string) => void) => void
}

declare global {
  interface Window {
    Spotify?: { Player: new (opts: SdkPlayerOptions) => SdkPlayer }
    onSpotifyWebPlaybackSDKReady?: () => void
  }
}

/** The device name Spotify shows for this tab's player. */
export const WEB_PLAYER_NAME = 'Hearby web player'

const SDK_URL = 'https://sdk.scdn.co/spotify-player.js'

/** Set while this browser's player is the one playing. */
const FLAG_KEY = 'hearby.webplayer'
/** This tab only (it survives a reload): when the page went away while its player was playing. */
const LEFT_KEY = 'hearby.webplayer.left'
/** A reload, or a quick trip to Spotify's sign-in, comes back well inside this. */
const RESUME_WINDOW_MS = 2 * 60 * 1000

/** A song counts as finished when it stops this close to either end. */
const END_SLACK_MS = 1500
/** And when, counting from its last report, it had played to within this of its length. */
const RAN_OUT_SLACK_MS = 3000
const KEEP_GOING_COOLDOWN_MS = 30 * 1000

let player: SdkPlayer | null = null
let deviceId: string | null = null
let starting: Promise<string> | null = null
let sdkLoading: Promise<void> | null = null
/** Bumped by stopWebPlayer, so a start that was under way when it ran throws its player away. */
let generation = 0

let lastState: SdkState | null = null
let lastStateAt = 0
let autoplayBlocked = false
let lastKeepGoingAt = 0
let unloading = false

export type WebPlayerEvent =
  /** The browser wouldn't let it make sound without a click. The next tap or key press starts it. */
  | { type: 'autoplay-failed' }
  /** The server answered a command this player sent on its own. */
  | { type: 'me'; me: Me }

const listeners = new Set<(e: WebPlayerEvent) => void>()

/** Hear what the player does on its own. Returns the unsubscribe. */
export function onWebPlayerEvent(cb: (e: WebPlayerEvent) => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function emit(e: WebPlayerEvent) {
  for (const cb of [...listeners]) {
    try {
      cb(e)
    } catch {
      // One listener's trouble shouldn't stop the others.
    }
  }
}

function setFlag(on: boolean) {
  try {
    if (on) localStorage.setItem(FLAG_KEY, '1')
    else localStorage.removeItem(FLAG_KEY)
  } catch {
    // Storage off: the music just won't pick up again after a reload.
  }
}

/** Forget that this browser was playing, so the next load doesn't pick the music back up here. */
export function forgetWebPlayer(): void {
  setFlag(false)
  try {
    sessionStorage.removeItem(LEFT_KEY)
  } catch {
    // Nothing to forget.
  }
}

/**
 * True once per load, when this tab's player was playing as the last page went away (a reload, usually) and
 * that was under two minutes ago. A new tab, or this tab coming back the next day, gets false.
 */
export function takeWebPlayerResume(): boolean {
  let left: string | null = null
  let flag: string | null = null
  try {
    left = sessionStorage.getItem(LEFT_KEY)
    sessionStorage.removeItem(LEFT_KEY)
    flag = localStorage.getItem(FLAG_KEY)
  } catch {
    return false
  }
  if (!left || flag !== '1') return false
  const age = Date.now() - Number(left)
  return age >= 0 && age <= RESUME_WINDOW_MS
}

function playingHere(): boolean {
  return !!player && !!lastState && (!lastState.paused || autoplayBlocked)
}

/** The page is going away, maybe for a reload: note whether the music was playing here, before anything stops it. */
function onLeave(e: Event) {
  unloading = true
  // beforeunload doesn't always end in leaving (a download link, say). pagehide comes again if it really goes.
  if (e.type === 'beforeunload') window.setTimeout(() => (unloading = false), 3000)
  if (!playingHere()) return
  setFlag(true)
  try {
    sessionStorage.setItem(LEFT_KEY, String(Date.now()))
  } catch {
    // Storage off: no pick-up after the reload.
  }
}

let watchingLeave = false

/** Capture phase, added before the SDK loads, so these run before anything the SDK does on the way out. */
function watchLeave() {
  if (watchingLeave) return
  watchingLeave = true
  window.addEventListener('beforeunload', onLeave, { capture: true })
  window.addEventListener('pagehide', onLeave, { capture: true })
}

if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', () => {
    unloading = false
  })
}

/** Spotify's browser player works on desktop Chrome, Edge, Firefox and Safari, not on phones. */
export function webPlayerSupported(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext) return false
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) return false
  return typeof navigator.requestMediaKeySystemAccess === 'function'
}

/** The device id of this tab's player, once it's running. */
export function webDeviceId(): string | null {
  return deviceId
}

function loadSdk(): Promise<void> {
  if (window.Spotify) return Promise.resolve()
  if (sdkLoading) return sdkLoading
  sdkLoading = new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    const fail = () => {
      sdkLoading = null
      s.remove()
      reject(new Error('Spotify’s browser player didn’t load. Check your connection and try again.'))
    }
    const timer = window.setTimeout(fail, 20000)
    window.onSpotifyWebPlaybackSDKReady = () => {
      window.clearTimeout(timer)
      resolve()
    }
    s.src = SDK_URL
    s.async = true
    s.onerror = () => {
      window.clearTimeout(timer)
      fail()
    }
    document.head.appendChild(s)
  })
  return sdkLoading
}

/**
 * Did the song that was playing just run out with nothing after it? Never true for a pause made mid-song:
 * - the state before was playing, and this one is paused (and not loading);
 * - it stopped at 0, or within 1.5s of the end;
 * - counting on from the state before, the song had played to within 3s of its length;
 * - nothing was next: the same song with an empty next_tracks, or (if Spotify went back to the top of the list)
 *   the song before had an empty next_tracks and this one sits at 0 with nothing before it.
 */
function ranOut(prev: SdkState, prevAt: number, next: SdkState): boolean {
  if (prev.paused || !next.paused || next.loading) return false
  if (autoplayBlocked) return false
  const atEdge = next.position === 0 || (next.duration > 0 && next.duration - next.position <= END_SLACK_MS)
  if (!atEdge) return false
  if (!(prev.duration > 0) || prev.position + (Date.now() - prevAt) < prev.duration - RAN_OUT_SLACK_MS) return false
  const was = prev.track_window.current_track
  const now = next.track_window.current_track
  if (!was || !now) return false
  if (now.uri === was.uri) return next.track_window.next_tracks.length === 0
  return (
    prev.track_window.next_tracks.length === 0 && next.position === 0 && next.track_window.previous_tracks.length === 0
  )
}

/** The music ran out: ask the server to carry on. At most once every 30 seconds, and quiet if it can't. */
function keepGoing(p: SdkPlayer) {
  const now = Date.now()
  if (now - lastKeepGoingAt < KEEP_GOING_COOLDOWN_MS) return
  lastKeepGoingAt = now
  api.keepGoing(deviceId ?? undefined).then(
    ({ me }) => {
      if (player === p) emit({ type: 'me', me })
    },
    () => undefined,
  )
}

function onState(p: SdkPlayer, state: SdkState | null) {
  if (player !== p) return
  const prev = lastState
  const prevAt = lastStateAt
  lastState = state
  lastStateAt = Date.now()
  if (!state) {
    // Playback moved to another device.
    if (!unloading) setFlag(false)
    return
  }
  const ended = !!prev && ranOut(prev, prevAt, state)
  if (!state.paused) setFlag(true)
  else if (!ended && !unloading && !autoplayBlocked && !state.loading) setFlag(false)
  if (ended) keepGoing(p)
}

let unlockArmed = false
const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'keydown'] as const

function armUnlock() {
  if (unlockArmed) return
  unlockArmed = true
  for (const type of UNLOCK_EVENTS) document.addEventListener(type, unlock, { capture: true })
}

function disarmUnlock() {
  if (!unlockArmed) return
  unlockArmed = false
  for (const type of UNLOCK_EVENTS) document.removeEventListener(type, unlock, { capture: true })
}

/** The first tap or key press after the browser blocked the sound: allowed to play now, so carry on. */
function unlock() {
  // A touch pointerdown doesn't count as a click to the browser yet; its pointerup does.
  const activation = (navigator as { userActivation?: { isActive: boolean } }).userActivation
  if (activation && !activation.isActive) return
  disarmUnlock()
  autoplayBlocked = false
  const p = player
  if (!p) return
  // activateElement has to run inside the gesture itself, before anything async.
  let activated: Promise<void> | undefined
  try {
    activated = p.activateElement?.()
  } catch {
    activated = undefined
  }
  Promise.resolve(activated)
    .catch(() => undefined)
    .then(() => (player === p ? p.resume() : undefined))
    .catch(() => undefined)
}

/**
 * Start this tab's player and return its device id. Call it from a click, so the browser lets it make sound.
 * Safe to call again: it returns the same player.
 */
export function startWebPlayer(): Promise<string> {
  if (deviceId && player) return Promise.resolve(deviceId)
  if (starting) return starting
  const gen = generation
  const stopped = () => new Error('Spotify’s browser player was turned off. Try again.')
  watchLeave()
  const run = (async () => {
    await api.playerToken()
    await loadSdk()
    if (gen !== generation) throw stopped()
    const Sdk = window.Spotify?.Player
    if (!Sdk) throw new Error('Spotify’s browser player didn’t load. Try again.')
    // One that dropped offline and never came back: start over with a fresh one.
    if (player) {
      player.disconnect()
      player = null
      lastState = null
    }
    const p = new Sdk({
      name: WEB_PLAYER_NAME,
      volume: 0.8,
      getOAuthToken: (cb) => {
        api
          .playerToken()
          .then((t) => cb(t.accessToken))
          .catch(() => cb(''))
      },
    })
    try {
      const id = await new Promise<string>((resolve, reject) => {
        const fail = (fallback: string) => (e: { message?: string }) => reject(new Error(fallback || e.message))
        p.addListener('ready', ({ device_id }) => device_id && resolve(device_id))
        p.addListener('initialization_error', fail('This browser can’t play Spotify. Try Chrome, Edge or Firefox on a computer.'))
        p.addListener('authentication_error', fail('Spotify needs you to connect again. Reconnect it in You.'))
        p.addListener('account_error', fail('Playing in the browser needs Spotify Premium.'))
        p.connect().then(
          (ok) => {
            if (!ok) reject(new Error('Spotify’s browser player didn’t start. Try again.'))
          },
          () => reject(new Error('Spotify’s browser player didn’t start. Try again.')),
        )
        window.setTimeout(() => reject(new Error('Spotify’s browser player took too long to start. Try again.')), 15000)
      })
      if (gen !== generation) throw stopped()
      p.addListener('ready', ({ device_id }) => {
        if (device_id && player === p) deviceId = device_id
      })
      p.addListener('not_ready', () => {
        if (player === p) deviceId = null
      })
      p.addListener('player_state_changed', (state) => onState(p, state))
      p.addListener('autoplay_failed', () => {
        if (player !== p || autoplayBlocked) return
        autoplayBlocked = true
        armUnlock()
        emit({ type: 'autoplay-failed' })
      })
      // Safari and some setups only allow sound after this runs inside a click.
      p.activateElement?.().catch(() => undefined)
      player = p
      deviceId = id
      lastState = null
      autoplayBlocked = false
      return id
    } catch (e) {
      p.disconnect()
      throw e
    }
  })()
  starting = run
  const done = () => {
    if (starting === run) starting = null
  }
  run.then(done, done)
  return run
}

/** Stop this tab's player and forget it was playing, for example on sign-out. */
export function stopWebPlayer(): void {
  generation += 1
  disarmUnlock()
  const p = player
  player = null
  deviceId = null
  starting = null
  lastState = null
  autoplayBlocked = false
  forgetWebPlayer()
  try {
    p?.disconnect()
  } catch {
    // Already gone.
  }
}
