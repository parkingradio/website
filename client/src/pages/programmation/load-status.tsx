import { RA_PROMOTER_URL } from '../../ra'

// What Programmation says while the events are loading, or once they couldn't be, whatever its version: then, it links to
// the promoter page on RA instead.
export function LoadStatus({ failed }: { failed: boolean }) {
  return failed ? (
    <p className="status">
      La programmation n'a pas pu être chargée.{' '}
      <a href={RA_PROMOTER_URL} target="_blank" rel="noreferrer">
        {/* A non-breaking space keeps the arrow from wrapping onto a line of its own. */}
        Voir nos événements sur Resident Advisor&nbsp;→
      </a>
    </p>
  ) : (
    <p className="status">Chargement…</p>
  )
}
