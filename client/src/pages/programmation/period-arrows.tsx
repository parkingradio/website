type PeriodArrowsProps = {
  // What screen readers name them.
  labels: { previous: string; next: string }
  // The month or the week shown, and the first and last that can be, months as "YYYY-MM", or weeks by their Sunday.
  shown: string
  range: { first: string; last: string }
  // The one that's `by` after `period`, or before if it's negative.
  shift: (period: string, by: number) => string
  onShow: (period: string) => void
}

// "←" and "→", which show the month before and the one after in the calendar, or the week in "cette semaine" (see
// docs/design/client/programmation.md).
export function PeriodArrows({ labels, shown, range, shift, onShow }: PeriodArrowsProps) {
  return (
    <div className="period-arrows">
      <ArrowButton label={labels.previous} atEnd={shown <= range.first} onClick={() => onShow(shift(shown, -1))}>
        ←
      </ArrowButton>
      <ArrowButton label={labels.next} atEnd={shown >= range.last} onClick={() => onShow(shift(shown, 1))}>
        →
      </ArrowButton>
    </div>
  )
}

// At the end, it's greyed out and does nothing, but keeps the focus.
function ArrowButton({ label, atEnd, onClick, children }: { label: string; atEnd: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-label={label} aria-disabled={atEnd || undefined} onClick={atEnd ? undefined : onClick}>
      {children}
    </button>
  )
}
