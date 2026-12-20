/**
 * The two inks the whole UI is built from: Spotify green on black. global.css sets them as --c-dark and
 * --c-light; every other colour is a mix of the two.
 */
export const PALETTE_EVENT = 'hearby:palette'
const OLD_KEY = 'hearby.palette' // a pick from the old dev colour picker

/** Forget a palette picked with the old dev colour picker, so everyone sees the Spotify inks. */
export function initPalette(): void {
  localStorage.removeItem(OLD_KEY)
}
