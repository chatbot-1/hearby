import { useEffect } from 'react'
import { api, ApiError, tokenStore } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { Me } from '../lib/types'
import {
  forgetWebPlayer,
  onWebPlayerEvent,
  startWebPlayer,
  takeWebPlayerResume,
  WEB_PLAYER_NAME,
  webPlayerSupported,
} from '../lib/webplayer'
import { useToast } from './Toasts'

/** Once per page load, even with StrictMode running effects twice. */
let checked = false

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

/** Spotify can take a moment to see a brand-new browser player, so the move is tried up to three times. */
async function transferHere(id: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await api.transfer(id)
    } catch (e) {
      const retry = e instanceof ApiError && (e.code === 'no_device' || e.status === 0 || e.status >= 500)
      if (!retry || attempt >= 3) throw e
      await wait(1000 * attempt)
    }
  }
}

/** The page reloaded while the music played here: pick it back up, unless another device has it now. */
async function resumeHere(setMe: (me: Me) => void) {
  try {
    const id = await startWebPlayer()
    const { me } = await api.me()
    const np = me.nowPlaying
    // The old page's player can still show as playing for a few seconds; that one doesn't count.
    if (np?.playing && np.device && np.device !== WEB_PLAYER_NAME) {
      forgetWebPlayer()
      if (tokenStore.get()) setMe(me)
      return
    }
    const result = await transferHere(id)
    if (tokenStore.get()) setMe(result.me)
  } catch {
    // Quiet: the music stays stopped, and the play button still works.
    forgetWebPlayer()
  }
}

/** Keeps this tab's Spotify player going: picks the music up after a reload and unblocks it after a tap. */
export function WebPlayerKeeper() {
  const { status, me, setMe } = useAuth()
  const toast = useToast()

  useEffect(
    () =>
      onWebPlayerEvent((e) => {
        if (e.type === 'autoplay-failed') toast('Your browser paused the music. Tap anywhere to keep it going.')
        else if (e.type === 'me' && tokenStore.get()) setMe(e.me)
      }),
    [toast, setMe],
  )

  useEffect(() => {
    if (checked || status === 'loading' || (status === 'ready' && !me)) return
    checked = true
    const spotify = me?.sources.spotify
    if (!spotify?.connected || spotify.needsReauth || spotify.needsUpgrade) return
    if (!webPlayerSupported() || !takeWebPlayerResume()) return
    void resumeHere(setMe)
  }, [status, me, setMe])

  return null
}
