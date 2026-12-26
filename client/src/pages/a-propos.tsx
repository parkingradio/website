import './text-page.css'

// What Parking Radio is (see docs/design/client/a-propos.md).
export function APropos() {
  return (
    <div className="text-page">
      <article className="content">
        <h1>À propos</h1>
        <p>
          Parking Radio est une plateforme indépendante qui capte et diffuse des performances de musique électronique à Québec,
          une scène encore peu représentée dans la région.
        </p>
        <p>
          Notre pratique prend vie dans une démarche numérique qui lui donne une identité visuelle forte, en ligne comme en
          présentiel, par la vidéo, l'animation et le design. La plateforme accueille autant le DJing et le live sur instruments
          électroniques que des projets numériques hybrides.
        </p>
      </article>
    </div>
  )
}
