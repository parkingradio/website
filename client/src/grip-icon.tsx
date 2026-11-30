// Six dots, in two columns, on what drags something.
export function GripIcon({ className }: { className?: string }) {
  return (
    <svg className={className} aria-hidden="true" viewBox="0 0 10 16" width="10" height="16" fill="currentColor">
      {[3, 8, 13].flatMap((y) => [2.5, 7.5].map((x) => <circle key={`${x},${y}`} cx={x} cy={y} r="1.5" />))}
    </svg>
  )
}
