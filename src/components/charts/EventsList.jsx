import { ChevronRight } from 'lucide-react'
import { T } from '../../constants/theme'
import { formatClock } from '../../utils/dates'
import { EVENT_COLOR, formatEventDuration } from './chartHelpers'

// AIRTRACE-FEATURE: the fullscreen destination for Events' own expand
// button, replacing what used to be a bigger version of the dot/cluster
// scatter chart — per direct user feedback, that big chart view was never
// actually used for events the way it genuinely is for a waveform channel
// (there's nothing to zoom into — events are discrete points, not a
// continuous signal). A flat, scrollable list of every event — type, time,
// duration — is what's actually wanted here. The small inline Events card
// (EventsChart.jsx, big=false) is untouched: its own scatter view stays,
// this only replaces the big=true destination.
//
// Tapping a row calls onSelectEvent exactly as tapping a single dot in
// EventsChart already does - same jump-to-this-moment-in-Individual-
// channels behavior, not a separate inline analysis popover. events
// arrives pre-sorted by time (parseNight.js), same assumption EventsChart
// itself already relies on.
export function EventsList({ events, startHour, usageHours, onSelectEvent }) {
  if (!events || events.length === 0) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: T.muted }}>
        No events recorded tonight.
      </div>
    )
  }
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      {events.map((e, i) => (
        <button key={i} onClick={() => onSelectEvent?.(e)}
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '13px 2px', borderTop: i > 0 ? `1px solid ${T.line}` : 'none', background: 'none', textAlign: 'left' }}>
          <span style={{ width: 11, height: 11, borderRadius: 6, background: EVENT_COLOR[e.type], flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="font-display" style={{ fontSize: 13.5, fontWeight: 700, color: T.ink, textTransform: 'capitalize' }}>{e.type}</div>
            <div style={{ fontSize: 11.5, color: T.muted, marginTop: 1 }}>{formatClock(startHour + e.x * usageHours)} · {formatEventDuration(e.durationSec)}</div>
          </div>
          <ChevronRight size={15} style={{ color: T.muted, flexShrink: 0 }} />
        </button>
      ))}
    </div>
  )
}
