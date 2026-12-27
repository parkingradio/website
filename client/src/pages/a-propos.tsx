import { Link, useSearchParams } from 'react-router'
import './text-page.css'
import './a-propos.css'

// The page in each language, in the order of the switch: its address, the language's name, and its text.
const LANGUAGES = [
  {
    language: 'fr',
    to: '/a-propos',
    name: 'français',
    title: 'À propos',
    paragraphs: [
      'Radio Parking, qui opère sous le nom parking.radio, a pour mission de soutenir, diffuser et faire rayonner la scène des musiques électroniques et des arts numériques de Québec.',
      "parking.radio capte et diffuse des performances (DJing, live sur instruments électroniques, projets numériques hybrides) et les accompagne d'une identité visuelle forte, en ligne comme en présentiel.",
      "L'organisme offre aux artistes, aux créateurs et aux citoyens un lieu de rencontre et d'expérimentation qui décloisonne les disciplines, les générations et les réseaux. Il favorise aussi la découvrabilité des artistes et contribue à la transmission et à la professionnalisation de la relève par des formations techniques et en gestion de carrière.",
    ],
  },
  {
    language: 'en',
    to: '/a-propos?lang=en',
    name: 'English',
    title: 'About',
    paragraphs: [
      "Radio Parking, operating as parking.radio, is dedicated to supporting, showcasing and raising the profile of Québec City's electronic music and digital arts scene.",
      'parking.radio captures and broadcasts performances, including DJ sets, live electronic instrument sets and hybrid digital projects, and presents them with a strong visual identity online and in person.',
      'The organization gives artists, creators and the public a place to meet and experiment, breaking down barriers between disciplines, generations and networks. It also makes artists easier to discover, and it helps emerging artists build professional careers through technical and career-management training.',
    ],
  },
]

// What Parking Radio is, in French or in English, as the address says (see docs/design/client/a-propos.md).
export function APropos() {
  const [params] = useSearchParams()
  const shown = LANGUAGES.find(({ language }) => language === params.get('lang')) ?? LANGUAGES[0]
  return (
    <div className="text-page a-propos">
      <article className="content" lang={shown.language}>
        <header>
          <h1>{shown.title}</h1>
          {/* The switch's name, « langue », is in French, like the rest of the site, whatever the page's language. */}
          <div className="languages" role="group" aria-label="langue" lang="fr">
            {LANGUAGES.map(({ language, to, name }) => (
              // Not a NavLink, which would take both for the current page, since it ignores the query.
              <Link key={language} to={to} lang={language} hrefLang={language} aria-label={name} aria-current={language === shown.language ? 'page' : undefined}>
                {language}
              </Link>
            ))}
          </div>
        </header>
        {shown.paragraphs.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </article>
    </div>
  )
}
