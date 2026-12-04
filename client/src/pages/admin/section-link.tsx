import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useSees } from './logged-in'
import { sectionOf } from './roles'
import type { PageName } from './admin-pages'

// A link to the section of `page`, one that's only for some roles, e.g. « configuration » in a sentence, or only its
// text for a team member whose role it isn't for, who would find « Page introuvable » there.
export function SectionLink({ page, children }: { page: PageName; children: ReactNode }) {
  const seen = useSees(page)
  const section = sectionOf(page)
  return seen && section ? <Link to={section.path}>{children}</Link> : children
}
