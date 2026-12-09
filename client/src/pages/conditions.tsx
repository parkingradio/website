import { Link } from 'react-router'
import { Contact, Out } from './text-page'
import './text-page.css'

// When the terms' text last changed (see docs/design/client/conditions.md).
const UPDATED = '8 décembre 2026'

// The site's terms of use: a part for every visitor, and one for the artists who apply through the Appliquer page, which
// they accept by sending it.
export function Conditions() {
  return (
    <div className="text-page">
      <article className="content">
        <h1>Conditions d'utilisation</h1>
        <p>
          Radio Parking («&nbsp;nous&nbsp;») est l'organisme sans but lucratif qui fait vivre Parking Radio et son site, parking.radio.
          Ces conditions comportent deux parties&nbsp;: la première s'applique à tous les visiteurs du site, la seconde aux artistes et aux
          collectifs qui posent leur candidature par la page <Link to="/appliquer">Appliquer</Link>.
        </p>

        <h2>Pour tous les visiteurs</h2>
        <h3>La vidéo de la radio</h3>
        <p>
          Le site utilise les services d'API de YouTube (YouTube API Services) pour montrer la vidéo de la radio. En utilisant la vidéo
          de la radio, vous acceptez d'être lié·e par les <Out href="https://www.youtube.com/t/terms">conditions d'utilisation de YouTube</Out>.
        </p>
        <h3>À qui appartient le contenu du site&nbsp;?</h3>
        <p>
          Le site et son contenu, comme ses textes, son logo, ses visuels et les enregistrements que nous faisons, nous appartiennent,
          sauf ce qui appartient à d'autres&nbsp;: par exemple, les photos et les bios des artistes, les flyers des collectifs, ou la
          musique que les artistes jouent.
        </p>

        <h2>Pour les artistes et les collectifs</h2>
        <p>
          Cette partie s'applique aux artistes et aux collectifs qui posent leur candidature par la page Appliquer&nbsp;: en envoyant
          votre candidature, vous acceptez ces conditions.
        </p>
        <h3>À qui appartiennent les enregistrements&nbsp;?</h3>
        <p>
          Les enregistrements audio et vidéo que nous faisons de vos prestations nous appartiennent. Vous conservez tous les
          droits de votre musique. La musique d'autres artistes que vous faites jouer, par exemple dans un DJ set,
          appartient à ses ayants droit.
        </p>
        <h3>Que nous autorisez-vous à faire&nbsp;?</h3>
        <p>
          Vous nous accordez, gratuitement, de façon irrévocable, pour une durée illimitée et sans exclusivité, la permission&nbsp;:
        </p>
        <ul>
          <li>
            d'enregistrer vos prestations faites dans le cadre de Parking Radio et la musique que vous y jouez, de les diffuser, en
            direct ou en différé, de les monter, de les publier et de les archiver, en tout ou en extraits, sur notre site, à la
            radio et sur les plateformes que nous utilisons, comme YouTube et SoundCloud&nbsp;;
          </li>
          <li>
            d'utiliser votre nom, vos photos et votre bio pour faire la promotion de vos prestations, de nos sessions et de Parking
            Radio, par exemple sur Instagram, sur nos flyers ou sur Resident Advisor.
          </li>
        </ul>
        <p>Cette permission n'est pas exclusive&nbsp;: vous demeurez libre de jouer et de publier votre musique ailleurs.</p>
        <p>
          Cette permission ne nous oblige pas à publier les enregistrements de vos prestations&nbsp;: nous pouvons, à notre
          discrétion et sans avoir à nous justifier, choisir de ne pas publier un enregistrement, de n'en publier que des extraits,
          ou de le retirer en tout temps.
        </p>
        <h3>Pouvez-vous partager les enregistrements de vos prestations&nbsp;?</h3>
        <p>
          Vous pouvez partager les liens vers nos publications et intégrer nos lecteurs YouTube et SoundCloud à votre site. Vous
          vous engagez toutefois à ne pas téléverser les enregistrements ailleurs, par exemple sur votre propre chaîne.
        </p>
        <h3>Qu'en est-il des collectifs&nbsp;?</h3>
        <p>
          Si vous postulez au nom d'un collectif, vous acceptez ces conditions en son nom, et vous confirmez que chacun de ses
          artistes les accepte. Le flyer que le collectif produit ne nous appartient pas&nbsp;: vous nous accordez, aux mêmes conditions, la
          permission de le publier et de l'utiliser pour faire la promotion de vos prestations, de nos sessions et de Parking Radio.
        </p>

        <p>
          Pour toute question sur ces conditions, écrivez à <Contact />.
        </p>

        <p className="updated">Dernière mise à jour&nbsp;: {UPDATED}</p>
      </article>
    </div>
  )
}
