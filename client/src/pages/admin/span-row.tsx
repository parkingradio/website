import type { ReactNode, Ref } from 'react'
import { ErrorMessage } from './error-message'
import { useBroughtIntoView } from './use-brought-into-view'

// The class of a row that the next one continues, when it's `continued`, along with its own.
const rowClass = (own?: string, continued?: boolean) => [own, continued && 'admin-table-continued'].filter(Boolean).join(' ') || undefined

// A row across a table's `columns`, in place of another, e.g. the form that changes it, or under the one it continues,
// e.g. the line that says why changing that one failed. `className` is the row's. `headers` is the id of the header its
// cell is under, rather than the columns'. `continued` when the next row continues it. `content` is the element with
// what's in it, which stays within the screen wherever the table is scrolled to sideways, unlike the row.
export function SpanRow({
  columns,
  className,
  headers,
  continued,
  content,
  children,
}: {
  columns: number
  className?: string
  headers?: string
  continued?: boolean
  content?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  return (
    <tr className={rowClass(className, continued)}>
      <td colSpan={columns} className="admin-table-span" headers={headers}>
        <div ref={content}>{children}</div>
      </td>
    </tr>
  )
}

// An entry's row, with its cells, `children`, in a table of `columns`, colored by `className`, its status's, if it has
// one, then, when changing it from there failed, a line that says why, `error`, which is brought into view.
export function EntryRow({ columns, className, error, children }: { columns: number; className?: string; error: ReactNode; children: ReactNode }) {
  const line = useBroughtIntoView<HTMLDivElement>(error)
  return (
    <>
      <tr className={rowClass(className, Boolean(error))}>{children}</tr>
      {error && (
        <SpanRow columns={columns} className={className} content={line}>
          <ErrorMessage error={error} />
        </SpanRow>
      )}
    </>
  )
}
