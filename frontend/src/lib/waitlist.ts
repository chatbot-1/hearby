/*
  The Spotify waitlist. While Hearby is on Spotify's Personal tier, Spotify only lets in accounts that are added
  by hand (developer.spotify.com → the app → User Management), and that needs each person's name and the email
  of their Spotify account. Everyone else is asked to email for a spot, with those details already asked for.
*/

export const WAITLIST_EMAIL = 'atulsingh.conn@gmail.com'

const SUBJECT = 'Hearby waitlist: add my Spotify'

const LINES = [
  'Hi,',
  '',
  "I'd like to use Hearby with my Spotify account. Please add me.",
  '',
  'My name: ',
  'Email I use for Spotify: ',
  '',
  'Thanks!',
]

const encode = encodeURIComponent

/** Opens the mail app with everything filled in. Line breaks are CRLF, as mailto links expect. */
export const waitlistMailto = `mailto:${WAITLIST_EMAIL}?subject=${encode(SUBJECT)}&body=${encode(LINES.join('\r\n'))}`

/** For a computer with no mail app set up: the same email, written in Gmail on the web. */
export const waitlistGmail = `https://mail.google.com/mail/?view=cm&fs=1&to=${encode(WAITLIST_EMAIL)}&su=${encode(SUBJECT)}&body=${encode(LINES.join('\n'))}`
