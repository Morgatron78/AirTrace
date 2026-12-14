import { TrendingUp, TriangleAlert, Trophy, Sparkles, RefreshCw, Droplets, Wind, Upload, Download } from 'lucide-react'
import { C, SEV, T } from '../constants/theme'
import { daysAgo, formatDuration } from './dates'
import { isOverdue, isApproaching, filterIntervalDays, ahiTrend } from './nagLogic.js'

// Several real machine settings (STR.edf's S.C.Press, S.RampEnable, etc —
// see parseSummaries.js) aren't fixed constants — they genuinely change
// over time as a prescription or preference is adjusted, so there's no
// single "current" value baked into a night that predates the latest
// change. For UI that wants one current figure rather than a specific
// night's own (Equipment, Insights, Clinician Report), this walks
// backward for the most recent night that actually recorded a non-null
// value for the given field. Returns fallback if no night ever has (e.g.
// nothing imported yet, or this field predates when it started being
// parsed).
export function mostRecentValue(nights, field, fallback) {
  for (let i = nights.length - 1; i >= 0; i--) {
    if (nights[i][field] != null) return nights[i][field]
  }
  return fallback
}

export function currentSetPressure(nights, fallback) {
  return mostRecentValue(nights, 'setPressure', fallback)
}

// Defined in nagLogic.js (imported above), not here — the service worker
// needs it too. Re-exported under this same name so EquipmentScreen.jsx's
// existing `import { filterIntervalDays } from '../utils/scoring'` keeps
// working unchanged. One implementation now, not two independent copies
// of the same antibacterial-filter-lifespan arithmetic.
export { filterIntervalDays }

export function status(ahi, targets) {
  if (ahi < targets.ahi * 0.4) return ['Excellent score!', 'Your therapy is working really well.']
  if (ahi < targets.ahi * 0.6) return ["That's a great score!", "You're well on your way to good sleep."]
  if (ahi < targets.ahi) return ['A solid score.', 'A couple of things worth keeping an eye on.']
  return ['A rougher night.', 'Worth checking your mask and settings.']
}

// Points-earned, not penalties-subtracted, across four capped categories
// that sum to 100 — matches ResMed's own published myAir methodology.
// All four tables below are the exact, real lookup tables from myAir's
// own in-app info screens (user-supplied screenshots), not derived or
// approximated — every category turns out to be a flat, universal table,
// the same for every user, none of them scaled by the user's own
// targets. That means the targets configured in Settings no longer feed
// the score itself (they still drive Stats/warning-triangle thresholds
// elsewhere in the app, unaffected by this).
//
// Single source of truth for both the score number and its breakdown —
// scoreOf sums these points, ScoreRing's tap-reveal shows them
// individually, so the two can never drift out of sync with each other.
const MASK_OFF_POINTS = { 0: 5, 1: 5, 2: 5, 3: 4, 4: 3, 5: 1 } // 6+ -> 0, the ?? 0 fallback below
const LEAK_POINTS_TABLE = [
  [16, 20], [18, 19], [20, 18], [22, 17], [24, 16], [26, 15], [28, 14],
  [30, 13], [32, 12], [34, 11], [36, 10], [38, 9], [40, 8], [42, 7],
  [44, 6], [46, 5], [48, 4], [50, 3], [52, 2], [54, 1],
] // 55+ L/min -> 0
const AHI_POINTS_TABLE = [[6, 5], [9, 4], [12, 3], [15, 2], [18, 1]] // 19+ events/hr -> 0
function tablePoints(table, value) {
  for (const [maxInclusive, points] of table) {
    if (value <= maxInclusive) return points
  }
  return 0
}
export function scoreBreakdown(night) {
  const usage = Math.max(0, Math.min(70, night.usage * 10))
  const leak = tablePoints(LEAK_POINTS_TABLE, night.leak)
  const ahi = tablePoints(AHI_POINTS_TABLE, night.ahi)
  const maskOff = MASK_OFF_POINTS[night.maskOff] ?? 0
  return [
    { label: 'Usage', points: usage, max: 70 },
    { label: 'Leak', points: leak, max: 20 },
    { label: 'AHI', points: ahi, max: 5 },
    { label: 'Mask-off', points: maskOff, max: 5 },
  ]
}

export function scoreOf(night) {
  if (night.noUsage) return 0
  const total = scoreBreakdown(night).reduce((s, b) => s + b.points, 0)
  return Math.round(Math.max(0, Math.min(100, total)))
}

export function scoreColor(ahi, targets) {
  return ahi < targets.ahi * 0.6 ? SEV.good : ahi < targets.ahi ? SEV.fair : SEV.bad
}

// A night with only a minute or two of real usage — a brief "fit check"
// mask contact rather than a real overnight session (see CLAUDE.md) —
// can trivially win "best night" purely by having too little time worn
// to register any events at all: 0 AHI off 1 minute of use isn't a good
// night, it's not really a night. Deliberately not folded into the
// plain !noUsage filter used everywhere else (averages, tag
// correlation, etc.) — diluting one such outlier into an average is
// harmless, but PICKING it as THE single best/worst night is far more
// sensitive to exactly this kind of degenerate short session.
export const MIN_USAGE_FOR_EXTREME_HOURS = 1
export function nightsForExtremes(nights) {
  return nights.filter((n) => !n.noUsage && n.usage >= MIN_USAGE_FOR_EXTREME_HOURS)
}

// Thresholds themselves live in nagLogic.js (isOverdue/isApproaching) —
// the push-notification service worker needs the exact same "is this
// actually overdue" check, dependency-free (no theme colors, which are
// UI-only). This keeps just the color-mapping role here.
export function dueColor(days, intervalDays) {
  if (isOverdue(days, intervalDays)) return SEV.bad
  if (isApproaching(days, intervalDays)) return SEV.fair
  return T.ink
}

export function isConcern(kind, night, targets) {
  if (kind === 'usage') return night.usage < targets.usage
  if (kind === 'ahi') return night.ahi >= targets.ahi
  if (kind === 'leak') return night.leak >= targets.leak
  if (kind === 'seal') return night.seal === 'Poor'
  if (kind === 'maskOff') return night.maskOff >= targets.maskOff
  return false
}

// myAir gives 4 free "streak freezes" per calendar month — a night that
// misses the usage goal doesn't reset the streak (it's just skipped, not
// counted) as long as a freeze is still available for the month it falls
// in. Applies from the very first night scanned (last night itself can
// be freeze-protected, not just an already-running streak), and budgets
// reset per calendar month, not a rolling 30-day window — myAir's own
// wording is "4 free freezes a month."
export const STREAK_FREEZES_PER_MONTH = 4

// How long since the last backup export before Today's insight banner
// nags about it — see getPrimaryInsight below.
export const BACKUP_REMINDER_DAYS = 14

// How late into the morning after a placeholder date before it's treated
// as "overdue to import" rather than "that night hasn't happened yet" —
// see getEffectiveNights below for where this is actually applied.
export const IMPORT_NAG_HOUR = 9

// STR.edf's placeholder record for "today" exists from local noon of that
// same calendar day (see CLAUDE.md on MaskOn/MaskOff's noon anchoring) —
// hours before that night's own session even starts. So a trailing
// noUsage night isn't necessarily "nothing happened"; for most of any
// given day it just means "hasn't happened yet". True only while the
// night it's for could still be ahead, or in progress, and there's been
// no reasonable chance yet to import it the next morning.
function isPendingPlaceholder(night) {
  if (!night.noUsage) return false
  const placeholderDate = new Date(`${night.date}T00:00:00`)
  const cutoff = new Date(placeholderDate.getFullYear(), placeholderDate.getMonth(), placeholderDate.getDate() + 1, IMPORT_NAG_HOUR)
  return new Date() < cutoff
}

// AIRTRACE-FIX: Today's whole card (score/event rings, every stat row and
// its delta, "View full night detail") and its header date (App.jsx's
// todayTitle) all used to key off nights[nights.length - 1] with no
// further thought. Confirmed live as a real problem: for most of any
// given day that's the placeholder above, not real data — "Usage down
// 100%" was comparing a real completed night against an empty
// placeholder, and the header made it look even more like a glitch:
// today's real calendar date sitting right above someone else's results,
// with nothing tying the two together.
//
// The night before that placeholder is genuinely "last night" from the
// user's own perspective at any point before the cutoff above — a
// session dated the 13th runs the evening of the 13th into the morning
// of the 14th, so on the evening of the 14th, before anything's been
// imported for it yet, the 13th's session really is the one that
// happened most recently. Every caller that treated nights[nights.length
// - 1] as "now" reads through this instead, so the header and the card
// it sits above can never again show two different nights — "Today"
// keeps meaning what it always has in this domain (MyAir, Oura, Whoop
// all do the same thing): today's view of your most recently completed
// night, not a literal claim about the calendar date of the data itself.
//
// Only ever peels the one trailing record, never further back: an
// earlier night that's genuinely noUsage (travelled without the machine,
// etc.) is real, already-reviewable data and stays exactly as before —
// this is specifically about the single night that hasn't happened yet,
// not a general "skip past any gap" rule. Guarded against nights.length
// <= 1 so a brand-new install's very first placeholder (nothing to fall
// back to) renders as-is rather than producing an empty array.
export function getEffectiveNights(nights) {
  if (nights.length > 1 && isPendingPlaceholder(nights[nights.length - 1])) {
    return nights.slice(0, -1)
  }
  return nights
}
export function computeStreak(nights, targets) {
  let streak = 0
  const freezesUsedByMonth = {} // 'YYYY-MM' -> count already spent
  for (let i = nights.length - 1; i >= 0; i--) {
    const n = nights[i]
    if (!n.noUsage && n.usage >= targets.usage) { streak++; continue }
    const month = n.date.slice(0, 7)
    const used = freezesUsedByMonth[month] || 0
    if (used < STREAK_FREEZES_PER_MONTH) { freezesUsedByMonth[month] = used + 1; continue }
    break
  }
  return streak
}

// The longest freeze-protected run anywhere in history, not just the
// current trailing one — same freeze rule as computeStreak above (a
// calendar month's 4 freezes are a real, continuous budget, shared by
// whichever run(s) pass through that month, not reset per attempt), but
// scanned forward tracking a max instead of backward stopping at the
// first break. A different traversal and termination condition, not
// just a copy of computeStreak, so kept as its own function.
export function computeBestStreak(nights, targets) {
  let streak = 0, best = 0
  const freezesUsedByMonth = {}
  for (const n of nights) {
    if (!n.noUsage && n.usage >= targets.usage) {
      streak++
      best = Math.max(best, streak)
      continue
    }
    const month = n.date.slice(0, 7)
    const used = freezesUsedByMonth[month] || 0
    if (used < STREAK_FREEZES_PER_MONTH) { freezesUsedByMonth[month] = used + 1; continue }
    streak = 0
  }
  return best
}

// How many of this month's 4 free freezes are already spent — deliberately
// not read off computeStreak's own freezesUsedByMonth map, since that walk
// stops dead the instant it hits an unprotected miss, so it never reaches
// (and can't report on) any month whose run already ended. A freeze is
// consumed by a miss whether or not that miss is still part of an active
// streak, so this can just count this month's misses directly instead of
// re-deriving them from a streak walk built for a different question.
export function freezesUsedThisMonth(nights, targets) {
  const last = nights[nights.length - 1]
  if (!last) return 0
  const month = last.date.slice(0, 7)
  const misses = nights.filter((n) => n.date.slice(0, 7) === month && (n.noUsage || n.usage < targets.usage)).length
  return Math.min(STREAK_FREEZES_PER_MONTH, misses)
}

// The single most relevant thing to surface right now — used for Today's
// proactive banner. Insights itself shows the fuller list.
export function getPrimaryInsight(nights, targets, equipment, lastBackupExport, lastOneDriveBackupPush, oneDriveSyncEnabled) {
  const last = nights[nights.length - 1]
  // Same fixes as InsightsScreen.jsx's own copies of this exact logic (a
  // separate implementation here, never got the same pass):
  // - "4 nights running" needs 4 real *used* nights, not the last 4
  //   calendar entries — a no-usage night's zeroed leak landing at the
  //   front made the non-decreasing check trivially true forever after.
  // - The non-decreasing-within-1 step check alone only verifies "never
  //   dropped much," not "actually rose" — confirmed live as a real false
  //   positive: a real card showed "Leak trending up" off four nights that
  //   were ALL exactly 0 L/min (flat, as good as leak gets), because 0 is
  //   trivially ">= 0 - 1" every single night. Requiring a real net rise
  //   across the window (not just absence of a big single-night drop) is
  //   what actually distinguishes a genuine upward trend from noise/flat
  //   readings at low leak levels, where "didn't fall" is nearly always true.
  const last4Used = nights.filter((n) => !n.noUsage).slice(-4)
  const leakUp = last4Used.length === 4
    && last4Used.every((n, i) => i === 0 || n.leak >= last4Used[i - 1].leak - 1)
    && last4Used[3].leak - last4Used[0].leak >= 2
  // Trajectory: this used to be its own inline 60-night-window/half split,
  // completely independent of what tapping the resulting banner's "trends"
  // target would then show — confirmed live as a real, user-visible
  // contradiction (this banner said AHI up 32%, the Trends screen it links
  // to said AHI down 49%, because they were two different computations
  // over two different windows). Trends' own default view (Month: last 30
  // nights, split 15/15) is exactly what the 'trends' target lands on, so
  // using that same window and the same shared ahiTrend (nagLogic.js) —
  // already used by TrendsScreen and the weekly push for this identical
  // reason — means this banner can never again tell a different story
  // than the screen it sends you to.
  const monthWindow = nights.slice(-30)
  const monthHalf = Math.floor(monthWindow.length / 2)
  const monthFirstHalf = monthWindow.slice(0, monthHalf), monthSecondHalf = monthWindow.slice(monthHalf)
  const { diffPct: trajDiff } = ahiTrend(monthFirstHalf, monthSecondHalf)
  const cushionDays = daysAgo(equipment.cushionChanged)
  const headgearDays = daysAgo(equipment.headgearWashed)
  const filterDays = daysAgo(equipment.filterChanged)

  // AIRTRACE-FIX: this function now expects the caller to have already
  // run `nights` through getEffectiveNights (TodayScreen does) — so by
  // the time `last` is noUsage here, it's never still-pending (that case
  // was already peeled off upstream), only a genuinely overdue placeholder
  // or a real confirmed skipped night. Both get the same "go check it"
  // treatment, which is correct for either: a real skip is just as much
  // "nothing to show you here" as an overdue import is.
  if (last.noUsage) {
    return {
      icon: Upload, dot: `linear-gradient(135deg,${C.blue},${C.purple})`, title: 'No data imported for today yet',
      subtitle: oneDriveSyncEnabled ? "OneDrive syncs this automatically — or tap to check now" : "Import your SD card to see last night's results",
      target: 'import',
    }
  }
  // Tonight's own warning-triangle stats take priority — the banner should
  // never say "nothing urgent" while a triangle is visible right below it.
  // These route straight to last night's Drill-down, not the vaguer Insights tab.
  if (isConcern('ahi', last, targets)) {
    return { icon: TriangleAlert, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: "Last night's AHI was high", subtitle: `${last.ahi} events/hr — worth a look at what might have caused it`, target: 'night' }
  }
  if (isConcern('usage', last, targets)) {
    return { icon: TriangleAlert, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Short night last night', subtitle: `Only ${formatDuration(last.usage)} of usage — under your ${targets.usage}-hour target`, target: 'night' }
  }
  if (isConcern('leak', last, targets)) {
    return { icon: TriangleAlert, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'High leak last night', subtitle: `${last.leak} L/min — worth checking your mask seal`, target: 'night' }
  }
  if (isConcern('seal', last, targets)) {
    return { icon: TriangleAlert, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Mask seal rated poor last night', subtitle: 'Worth checking cushion fit and headgear tension', target: 'night' }
  }
  if (trajDiff > 8) {
    return { icon: TrendingUp, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Trending in the wrong direction', subtitle: `AHI up ${Math.abs(trajDiff)}% over the last ${monthSecondHalf.length} nights vs the ${monthFirstHalf.length} before — worth a closer look`, target: 'trends' }
  }
  if (leakUp) {
    return {
      icon: TriangleAlert, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Leak trending up',
      subtitle: cushionDays > 60 ? `4 nights running — your cushion is ${cushionDays} days old, likely why` : '4 nights running — check your mask seal', target: 'trends',
    }
  }
  // Overdue equipment — same thresholds MaintenanceRow uses to show its own triangle
  if (cushionDays >= targets.cushionIntervalDays) {
    return { icon: RefreshCw, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Cushion overdue for replacement', subtitle: `${cushionDays} days since it was last changed`, target: 'equipment' }
  }
  if (headgearDays >= targets.headgearIntervalDays) {
    return { icon: Droplets, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Headgear overdue for a wash', subtitle: `${headgearDays} days since it was last washed`, target: 'equipment' }
  }
  if (filterDays >= filterIntervalDays(nights)) {
    return { icon: Wind, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Filter overdue for replacement', subtitle: `${filterDays} days since it was last changed`, target: 'equipment' }
  }
  // Data-loss risk, not a therapy/comfort one — deliberately ranked below
  // every equipment check above, not above them.
  //
  // AIRTRACE-FIX: this used to check lastBackupExport alone (the manual
  // Export button), completely blind to the automatic daily push
  // onedrive/autoSync.js already does whenever OneDrive sync is enabled -
  // confirmed live, this nagged "20 days since your last export" for a
  // user whose data was in fact being backed up to OneDrive every single
  // day, just never via the manual button. SettingsScreen.jsx's own "Last
  // backup" line already correctly treats an automatic push as just as
  // real a backup as a manual export (see its own comment) - this now
  // applies that exact same policy here instead of silently diverging
  // from it. !lastBackup (never backed up at all, by either route) counts
  // as overdue too, not just a stale date: by the time this function runs
  // there's real data worth protecting already (the last.noUsage guard
  // above only returns for "nothing imported for today", not "nothing
  // imported ever"), so "never" is a real case to nag about, not a
  // first-run artifact to special-case away. daysAgo(undefined) is NaN,
  // which every >= comparison silently treats as false — the explicit
  // !lastBackup check is what actually catches that case, not a gap in
  // daysAgo.
  const lastBackup = [lastBackupExport, lastOneDriveBackupPush].filter(Boolean).sort().at(-1)
  if (!lastBackup || daysAgo(lastBackup) >= BACKUP_REMINDER_DAYS) {
    return {
      icon: Download, dot: `linear-gradient(135deg,${C.orange},${C.red})`, title: 'Backup overdue',
      subtitle: lastBackup ? `${daysAgo(lastBackup)} days since your last backup` : "You haven't backed up your data yet", target: 'settings',
    }
  }
  if (trajDiff < -8) {
    return { icon: Trophy, dot: `linear-gradient(135deg,${C.blue},${SEV.good})`, title: 'Trending in the right direction', subtitle: `AHI down ${Math.abs(trajDiff)}% over the last ${monthSecondHalf.length} nights vs the ${monthFirstHalf.length} before — keep it up`, target: 'trends' }
  }
  return { icon: Sparkles, dot: `linear-gradient(135deg,${C.blue},${C.purple})`, title: 'Nothing urgent right now', subtitle: 'Check Insights for the full picture', target: 'insights' }
}
