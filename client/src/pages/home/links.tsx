import { Link } from 'react-router'
import './links.css'

// The links at the bottom of the home page (see "À propos and Appliquer" in docs/design/client/home.md).
export function HomeLinks() {
  return (
    <div className="home-links">
      <Link to="/a-propos">
        <strong>À propos&nbsp;→</strong> <small>le projet parking.radio</small>
      </Link>
      <Link to="/appliquer">
        <strong>Appliquer&nbsp;→</strong> <small>jouer à parking.radio</small>
      </Link>
    </div>
  )
}
