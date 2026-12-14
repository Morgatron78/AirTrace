import { useEffect, useState } from 'react'
import { Clock, Activity, Gauge, LockKeyhole, PowerOff, Moon, ChevronRight, Sparkles, Flame, Pencil } from 'lucide-react'
import { T, C } from '../constants/theme'
import { EQUIPMENT } from '../constants/equipment'
import { computeStreak, currentSetPressure, getEffectiveNights, getPrimaryInsight, isConcern } from '../utils/scoring'
import { NavCard } from '../components/NavCard'
import { ScoreRing } from '../components/ScoreRing'
import { EventRing } from '../components/EventRing'
import { StatRow, StatDetailRow } from '../components/StatRow'
import { MiniDots } from '../components/MiniDots'
import { CardTitle } from '../components/CardTitle'
import { LeakIcon } from '../components/icons/LeakIcon'
import { useNightDetail } from '../db/detail.js'
import { getMeta } from '../db/meta.js'
import { formatDuration, formatClock, formatDurationSec } from '../utils/dates'

export function TodayScreen({ nights, onNavigate, onSelectNight, targets, equipment, untaggedDates, onOpenTagEntry, onOpenImport, onOpenSettings, tagsEnabled = true, oneDriveSyncEnabled = false }) {
  // getEffectiveNights peels off a still-pending "today" placeholder (see
  // its own comment in scoring.js) so this whole card — rings, stat rows,
  // deltas, the "View full night detail" button, and getPrimaryInsight's
  // own banner below — all describe the same real night as the header
  // above them (App.jsx's own todayTitle runs through the same function).
  // `last`/`prev` stay real elements of the original `nights` array (the
  // slice doesn't clone), so nights.indexOf(last) below still finds the
  // right index for navigation even when a trailing placeholder was peeled.
  const effectiveNights = getEffectiveNights(nights)
  const last = effectiveNights[effectiveNights.length - 1]
  const prev = effectiveNights[effectiveNights.length - 2]
  // Same useNightDetail hook Night View uses (db/detail.js) — "last
  // night" is always inside the last-90-used-nights waveform-detail
  // retention window, so detailStatus here should realistically only
  // ever land on 'ready'
  // or 'loading', never the pruned/never-imported 'unavailable' case
  // Night View has to handle for older history — but the same three
  // states are checked regardless, rather than assuming. A second call
  // for the previous night is only ever used for the delta below, never
  // for the row's own displayed value — its own 'unavailable' (e.g. no
  // previous night exists yet, on day one) just means no delta shows.
  const { status: detailStatus, detail: lastDetail } = useNightDetail(last.date)
  const { detail: prevDetail } = useNightDetail(prev?.date)
  const timeInApneaSec = lastDetail?.timeInApneaSec ?? 0
  const prevTimeInApneaSec = prevDetail ? (prevDetail.timeInApneaSec ?? 0) : null
  const apneaPct = (timeInApneaSec / (last.usage * 3600)) * 100
  // Deliberately the raw `nights`, not effectiveNights — this is a literal
  // calendar strip, not a status view, so today's own dot should still
  // show as empty/pending here even while the big card above shows last
  // night. A different question ("what does my week look like") than the
  // card's ("how did I sleep most recently").
  const week = nights.slice(-7)
  // AIRTRACE-FIX: this used to walk the raw `nights`, so a still-pending
  // placeholder for today silently consumed one of the month's 4 streak
  // freezes (or broke the streak outright) every single evening before
  // the card was even checked — for a night that hadn't happened yet.
  // Same root cause as the card above, same fix.
  const streak = computeStreak(effectiveNights, targets)
  // Same screen-local read-on-mount pattern SettingsScreen already uses
  // for these two meta keys — nothing else needs them threaded through
  // App.jsx. Both a manual export and an automatic OneDrive push count as
  // a real backup (see getPrimaryInsight's own comment) — fetched
  // separately since they're independent meta keys, combined inside
  // getPrimaryInsight itself so the "what counts as backed up" policy
  // lives in one place, not duplicated at every call site.
  const [lastBackupExport, setLastBackupExport] = useState(null)
  const [lastOneDriveBackupPush, setLastOneDriveBackupPush] = useState(null)
  useEffect(() => { getMeta('lastBackupExport').then((v) => v && setLastBackupExport(v)) }, [])
  useEffect(() => { getMeta('lastOneDriveBackupPush').then((v) => v && setLastOneDriveBackupPush(v)) }, [])
  const insight = getPrimaryInsight(effectiveNights, targets, equipment, lastBackupExport, lastOneDriveBackupPush, oneDriveSyncEnabled)
  const setPressure = currentSetPressure(nights, EQUIPMENT.fixedPressure)
  // prevVal == null means "no previous night to compare" (already
  // guarded separately at each call site below) or "no previous data at
  // all" — genuinely nothing to show either way. prevVal === 0 is
  // different: a real reading of zero. curr === prevVal (both zero, or
  // any other exact match) is an honest 0% — no change — rather than
  // the "nothing to show" case. Only an actual zero-to-nonzero move has
  // no sensible percentage (division by zero) and stays unshown, same
  // as the app's existing "don't assert a number that doesn't mean
  // anything" rule elsewhere (Trends' own insufficient-data fallback).
  const pctDelta = (curr, prevVal) => {
    if (prevVal == null) return undefined
    if (curr === prevVal) return 0
    if (prevVal === 0) return undefined
    return Math.round(((curr - prevVal) / prevVal) * 100)
  }
  const goToInsight = () => (
    insight.target === 'night' ? onSelectNight(nights.indexOf(last)) :
    insight.target === 'import' ? onOpenImport() :
    // Settings is its own App.jsx-level overlay (showSettings), not one
    // of the bottom-tab targets onNavigate/setTab already understands —
    // same special-case shape as 'import' above, for the same reason.
    insight.target === 'settings' ? onOpenSettings() :
    onNavigate(insight.target)
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <NavCard icon={insight.icon} dot={insight.dot} title={insight.title} subtitle={insight.subtitle} onClick={goToInsight} />

      <div style={{ background: T.surface, borderRadius: 22, padding: '28px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'center', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <ScoreRing night={last} size={140} />
          </div>
          <div style={{ flex: 1 }}>
            <EventRing night={last} size={140} />
          </div>
        </div>
        <div style={{ marginTop: 24 }}>
          {prev && <div className="font-display" style={{ fontSize: 11, fontWeight: 600, color: T.muted, marginBottom: 4, textAlign: 'right' }}>Change vs. last night</div>}
          <StatRow icon={Clock} iconColor={C.blue} label="Usage" value={formatDuration(last.usage)} warn={!last.noUsage && isConcern('usage', last, targets)} delta={prev ? pctDelta(last.usage, prev.usage) : undefined}
            detail={!last.noUsage ? (
              <>
                <StatDetailRow label="Start" value={formatClock(last.startHour)} />
                <StatDetailRow label="Finish" value={formatClock(last.startHour + last.usage)} />
              </>
            ) : undefined}
            description="Time your machine was actively delivering therapy. Most guidelines treat 4+ hours as a full night of therapeutic use." />
          <StatRow icon={Activity} iconColor={C.pink} label="AHI" value={last.ahi} warn={isConcern('ahi', last, targets)} delta={prev ? pctDelta(last.ahi, prev.ahi) : undefined} />
          <StatRow icon={LeakIcon} iconColor={C.purple} label="Avg leak" value={`${last.leak} L/min`} warn={isConcern('leak', last, targets)} delta={prev ? pctDelta(last.leak, prev.leak) : undefined}
            description="Air escaping around the mask edge rather than through it. Under ~24 L/min is generally considered an acceptable seal." />
          <StatRow icon={Gauge} iconColor={C.orange} label="Set pressure" value={`${setPressure} cmH₂O`}
            description={`Your machine is set to a fixed pressure of ${setPressure} cmH₂O rather than auto-adjusting. This confirms it held steady overnight.`} />
          <StatRow icon={LockKeyhole} iconColor={C.pink} label="Mask seal" value={last.seal} warn={isConcern('seal', last, targets)}
            description="A rating of how consistently your mask held its seal overnight. Poor seals usually show up as a rising leak rate — check Avg leak above alongside this." />
          <StatRow icon={PowerOff} iconColor={T.muted} label="Mask-off events" value={last.maskOff} warn={isConcern('maskOff', last, targets)} />
          {/* Same stat Night View shows, added here since "last night" is
              always inside the last-90-used-nights retention window — no
              reason to wait until you drill in to see it. detailStatus-gated for
              the same reason as there: "0s" would otherwise be
              indistinguishable from "not loaded yet". */}
          <StatRow icon={Clock} iconColor={C.pink} label="Time in apnea"
            value={detailStatus === 'ready' ? `${formatDurationSec(timeInApneaSec)} (${apneaPct.toFixed(2)}%)` : 'Not available'}
            delta={detailStatus === 'ready' ? pctDelta(timeInApneaSec, prevTimeInApneaSec) : undefined} last
            description={detailStatus === 'ready'
              ? "Total time spent within a scored obstructive or central apnea event tonight — a duration-based view alongside AHI's per-hour count. Hypopnea isn't included, matching OSCAR's own 'Total time in apnoea' convention."
              : "Per-event detail isn't stored for this night yet — the AHI above comes from your device's own permanent nightly summary, so it's still accurate regardless."} />
        </div>
        <button onClick={() => onSelectNight(nights.indexOf(last))} style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%',
          marginTop: 16, height: 44, borderRadius: 14, background: T.bg,
        }}>
          <Moon size={15} style={{ color: T.ink }} />
          <span className="font-display" style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>View full night detail</span>
          <ChevronRight size={14} style={{ color: T.muted }} />
        </button>
      </div>

      {tagsEnabled && untaggedDates.length > 0 && (
        <NavCard icon={Pencil} dot={untaggedDates.length > 1 ? `linear-gradient(135deg,${C.orange},${C.red})` : `linear-gradient(135deg,${C.blue},${C.purple})`}
          title={untaggedDates.length === 1 ? 'Tag last night' : `${untaggedDates.length} nights untagged`}
          subtitle={untaggedDates.length === 1 ? 'What happened? Takes a few seconds' : 'Catch up before you forget what happened'}
          onClick={() => onOpenTagEntry(untaggedDates[0])} />
      )}

      <div style={{ background: T.surface, borderRadius: 22, padding: 20 }}>
        <CardTitle sub="Tap a night for detail">This week</CardTitle>
        <MiniDots nights={week} allNights={nights} targets={targets} onSelect={onSelectNight} />
      </div>

      {tagsEnabled && <NavCard icon={Sparkles} dot={`linear-gradient(135deg,${C.blue},${C.purple})`} title="Tag correlation" subtitle="See what's actually driving your AHI" onClick={() => onNavigate('stats')} />}
      <NavCard icon={Flame} dot={`linear-gradient(135deg,${C.orange},${C.red})`} title={streak > 0 ? `${streak}-night streak` : 'No active streak'}
        subtitle={streak > 0 ? 'Consistency is the biggest lever you have' : `${targets.usage}+ hours is what builds a streak — tonight's a good night to start one`} onClick={() => onNavigate('trends')} />
    </div>
  )
}
