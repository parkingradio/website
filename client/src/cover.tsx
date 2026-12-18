import './cover.css'

// What the public pages show in place of an image they don't have, e.g. for an event without a flyer, or a set without a
// cover, in the box of cover.css.
export function Placeholder() {
  return (
    <span className="cover-placeholder">
      parking
      <br />
      .radio
    </span>
  )
}
