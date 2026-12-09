export const toDateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function daysAgo(dateStr) {
  return Math.floor((Date.now() - new Date(dateStr)) / 86400000)
}

// Compact duration display used everywhere a measured length of time
// (usage, session length, averages) is shown — "4h 36m", never a decimal
// like "4.6h". Distinct from a target/threshold label like "4h+ usage",
// which is a round configured number, not a measurement, and stays as-is.
export function formatDuration(hoursDecimal) {
  const totalMin = Math.round(hoursDecimal * 60)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${h}h ${m}m`
}

// Distinct from formatDuration above — that one's for an hours-decimal
// measurement (usage), this is for a small seconds count (time in
// apnea). Needed on both Today and Night View now that both show the
// same stat, so it lives here rather than as a local function in either.
export function formatDurationSec(totalSec) {
  const m = Math.floor(totalSec / 60), s = Math.round(totalSec % 60)
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

export function formatClock(hourFloat) {
  const h24 = ((hourFloat % 24) + 24) % 24
  const h = Math.floor(h24)
  // AIRTRACE-FIX: confirmed live — Math.round() pushed any time ≥30s past
  // the minute into the *next* minute (e.g. a real 3:53:39 event showed
  // as "3:54 AM"), inconsistent with how a clock actually reads (3:54
  // means you're inside that minute, not 21 seconds from it) and with
  // this chart's own axis labels, which only ever feed in exact whole
  // minutes so rounding vs. truncating never showed a difference there —
  // only real fractional-second values like an event's own timestamp
  // exposed it. Math.floor() also sidesteps a second latent bug: a value
  // within a few hundredths of the next minute (e.g. 59.996) could round
  // all the way up to a literal "60", an invalid minute display.
  // +1e-9 guards against float imprecision landing a genuine whole-minute
  // value (e.g. 5/60) a hair under its own integer (4.9999999999999996),
  // which plain floor() would wrongly truncate down to the minute before -
  // confirmed by testing this fix against exact-minute inputs, not just
  // the fractional-second case it was written for.
  const m = Math.floor((h24 - h) * 60 + 1e-9)
  const ampm = h < 12 ? 'AM' : 'PM'
  let h12 = h % 12
  if (h12 === 0) h12 = 12
  return `${h12}:${m.toString().padStart(2, '0')} ${ampm}`
}
