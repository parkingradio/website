import type { ReactNode } from 'react'
import './text-page.css'

// When the policy's text last changed (see docs/design/client/confidentialite.md).
const UPDATED = '27 décembre 2026'

const CONTACT = 'contact@parking.radio'
const GOOGLE_PRIVACY = 'https://policies.google.com/privacy'
// Where a Google account's owner removes the access they gave. YouTube's policies require the privacy policy to link to it,
// at this address (https://developers.google.com/youtube/terms/developer-policies, III.A.2.i).
const GOOGLE_PERMISSIONS = 'https://security.google.com/settings/security/permissions'

// A link to another site, which opens in a new tab.
function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

const Contact = () => <a href={`mailto:${CONTACT}`}>{CONTACT}</a>

// The site's privacy policy, which is also Radio Parking's governance of personal information.
export function Confidentialite() {
  return (
    <div className="text-page">
      <article className="content">
        <h1>Politique de confidentialité</h1>
        <p>
          Radio Parking est l'organisme sans but lucratif qui fait vivre Parking Radio et son site, parking.radio. Cette
          politique explique quels renseignements personnels nous recueillons sur ce site, pourquoi, et ce que nous en faisons.
        </p>

        <h2>En bref</h2>
        <ul>
          <li>Vous n'avez pas besoin de compte pour écouter la radio ou parcourir le site.</li>
          <li>Nous n'affichons pas de publicité et ne vendons aucun renseignement.</li>
          <li>
            Nos serveurs notent l'adresse IP des visiteurs, pour protéger le site contre les abus. Sinon, nous ne recueillons
            de renseignements personnels que si vous posez votre candidature, par la page Appliquer, ou faites un don, par
            Zeffy.
          </li>
          <li>D'autres services, comme Cloudflare, YouTube ou SoundCloud, voient votre visite.</li>
          <li>Nos serveurs sont aux États-Unis.</li>
        </ul>

        <h2>Quels autres services voient votre visite&nbsp;?</h2>
        <p>
          Ces services reçoivent votre adresse IP et peuvent déposer leurs propres témoins (cookies), selon leur propre
          politique&nbsp;:
        </p>
        <ul>
          <li>
            Cloudflare (<Out href="https://www.cloudflare.com/fr-fr/privacypolicy/">politique de Cloudflare</Out>)&nbsp;;
          </li>
          <li>
            Amazon CloudFront, d'AWS (<Out href="https://aws.amazon.com/privacy/">politique d'AWS</Out>)&nbsp;;
          </li>
          <li>
            Google Fonts et YouTube, de Google (<Out href={GOOGLE_PRIVACY}>politique de Google</Out>)&nbsp;;
          </li>
          <li>
            SoundCloud (<Out href="https://soundcloud.com/pages/privacy">politique de SoundCloud</Out>)&nbsp;;
          </li>
          <li>
            WidgetBot et Discord&nbsp;: ce que vous écrivez dans le clavardage de la page d'accueil est publié sur le serveur
            Discord de Parking Radio (<Out href="https://widgetbot.io/privacy">politique de WidgetBot</Out>,{' '}
            <Out href="https://discord.com/privacy">politique de Discord</Out>)&nbsp;;
          </li>
          <li>
            Zeffy, qui recueille vos renseignements de donateur pour nous et nous transmet votre nom, votre courriel et le
            montant de votre don (<Out href="https://support.zeffy.com/legal-data-privacy-security">politique de Zeffy</Out>
            )&nbsp;;
          </li>
          <li>
            Cloudflare Turnstile (<Out href="https://www.cloudflare.com/turnstile-privacy-policy/">politique de Turnstile</Out>
            )&nbsp;;
          </li>
          <li>
            GeoNames (<Out href="https://www.geonames.org/about.html">à propos de GeoNames</Out>).
          </li>
        </ul>

        <h2>Comment utilisons-nous YouTube&nbsp;?</h2>
        <p>
          Le site utilise les services d'API de YouTube (YouTube API Services), mais ne lit aucune donnée de votre compte
          YouTube ou Google. En utilisant la vidéo de la radio, vous acceptez les{' '}
          <Out href="https://www.youtube.com/t/terms">conditions d'utilisation de YouTube</Out>, et Google traite vos
          données selon ses <Out href={GOOGLE_PRIVACY}>règles de confidentialité</Out>.
        </p>
        <p>
          Seul le compte Google de la chaîne YouTube de Parking Radio peut être connecté au site, par notre équipe. L'accès du
          site à ce compte peut être retiré en tout temps, dans nos pages d'administration ou dans les{' '}
          <Out href={GOOGLE_PERMISSIONS}>paramètres de sécurité de Google</Out>.
        </p>

        <h2>Que recueillons-nous quand vous posez votre candidature&nbsp;?</h2>
        <p>
          Tout ce que vous entrez dans le formulaire de la page Appliquer&nbsp;: votre profil d'artiste, vos coordonnées et
          les détails de votre demande, comme vos disponibilités. Pour un collectif, la personne-ressource envoie aussi le
          profil de chacun de ses artistes, et doit obtenir leur accord.
        </p>
        <p>
          Nous nous en servons pour étudier votre candidature, vous contacter, organiser vos sessions et faire la promotion
          de vos prestations.
        </p>
        <p>Le formulaire est destiné aux personnes de 14&nbsp;ans et plus.</p>

        <h2>Qui voit votre candidature&nbsp;?</h2>
        <ul>
          <li>L'équipe de Parking Radio.</li>
          <li>Google, qui héberge la boîte courriel où elle nous est envoyée.</li>
          <li>Les applications qu'un membre de l'équipe connecte pour agir en son nom, par exemple un assistant d'IA.</li>
          <li>
            Nos fournisseurs, par qui elle passe&nbsp;: Amazon Web Services (AWS), pour nos serveurs, notre base de données et
            nos courriels, et Cloudflare.
          </li>
        </ul>
        <p>Nous ne la transmettons à personne d'autre.</p>

        <h2>Qu'est-ce qui peut être publié&nbsp;?</h2>
        <p>Quand nous annonçons une session où vous jouez, sur le site ou ailleurs&nbsp;:</p>
        <ul>
          <li>
            votre profil public, sur le site&nbsp;: nom, pays, ville, genres, bio, liens et photo (pour un collectif&nbsp;: sa
            description plutôt que des genres et une bio, et le profil public de chacun de ses artistes)&nbsp;;
          </li>
          <li>le type et les genres de votre prestation&nbsp;;</li>
          <li>l'événement de la session sur Resident Advisor&nbsp;;</li>
          <li>nos publications et nos affiches sur Instagram&nbsp;;</li>
          <li>
            votre prestation, en direct sur YouTube, et ses enregistrements, sur YouTube, sur SoundCloud et à la radio.
          </li>
        </ul>
        <p>
          Ne sont jamais publiés&nbsp;: votre courriel, votre téléphone, vos disponibilités et vos questions.
        </p>

        <h2>Où sont vos renseignements&nbsp;?</h2>
        <p>
          Nos serveurs et notre base de données sont chez Amazon Web Services, aux États-Unis. Vos renseignements sont donc
          conservés à l'extérieur du Québec. Les autres services nommés ici peuvent aussi les traiter à l'extérieur du Québec.
        </p>

        <h2>Combien de temps les gardons-nous&nbsp;?</h2>
        <p>
          Nous conservons votre candidature tant qu'elle peut servir à vous programmer. Vous pouvez nous demander de la
          retirer en tout temps.
        </p>

        <h2>Comment les protégeons-nous&nbsp;?</h2>
        <ul>
          <li>Le site n'est accessible qu'en HTTPS.</li>
          <li>Seule l'équipe, une fois connectée, a accès aux candidatures sur le site.</li>
          <li>Les mots de passe de l'équipe sont conservés hachés, jamais en clair.</li>
        </ul>

        <h2>Quels sont vos droits&nbsp;?</h2>
        <p>
          Vous pouvez nous demander de consulter les renseignements que nous avons sur vous, d'en obtenir une copie, de les
          faire corriger ou retirer, ou de cesser de diffuser votre profil public. Écrivez-nous à <Contact />&nbsp;: nous vous
          répondrons dans les 30&nbsp;jours.
        </p>

        <h2>Qui est responsable&nbsp;?</h2>
        <p>
          Le président du conseil d'administration de Radio Parking est responsable de la protection des renseignements
          personnels. Pour toute question ou plainte, écrivez à <Contact />&nbsp;: nous traitons les plaintes et y répondons
          dans les 30&nbsp;jours.
        </p>

        <p className="updated">Dernière mise à jour&nbsp;: {UPDATED}</p>
      </article>
    </div>
  )
}
