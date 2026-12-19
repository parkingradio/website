import { Link } from 'react-router'
import './not-found.css'

// Shown for any URL that isn't a page of the site, and, as an `admin` page, for those under /admin, whose link leads
// there instead.
export function NotFound({ admin }: { admin?: boolean }) {
  return (
    <div className="not-found">
      <h1>Page introuvable</h1>
      <p>Cette page n'existe pas.</p>
      {admin ? <Link to="/admin">retour au calendrier&nbsp;→</Link> : <Link to="/">retour à l'accueil&nbsp;→</Link>}
    </div>
  )
}
