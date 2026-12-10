// Subscribing to the calendar feed of the public events (see `GET /calendar.ics` in docs/design/server/events.md), which
// a webcal:// link opens in the calendar app, on both versions of Programmation.
export function CalendarLink({ className }: { className: string }) {
  return (
    <a className={className} href={`webcal://${window.location.host}/calendar.ics`}>
      s'abonner au calendrier
    </a>
  )
}
