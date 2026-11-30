import { createContext, use } from 'react'
import type { PictureView } from './youtube-picture'

// The radio's picture, which every page shares (see PictureProvider in picture-provider.tsx). This lives in its own
// file because a module exporting both a component and a hook breaks Fast Refresh.
export type Picture = {
  view: PictureView
  // Whether YouTube's player is in the home page's box, rather than floating or not shown.
  docked: boolean
  // Gives the home page's box, which YouTube's player docks into, or null once the page goes away. Stable, so that it
  // can be a ref.
  dock: (box: HTMLElement | null) => void
}

export const PictureContext = createContext<Picture | null>(null)

export function usePicture(): Picture {
  const picture = use(PictureContext)
  if (!picture) throw new Error('usePicture must be used inside a PictureProvider')
  return picture
}
