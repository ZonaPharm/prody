'use client'

export function TopProductsChart({ data }: { data: { name: string; amount: number }[] }) {
  // A list with a bar under each name: the full name stays readable on a phone,
  // where a chart axis would leave no room for the bars.
  const sorted = [...data].sort((a, b) => b.amount - a.amount)
  const max = Math.max(1, ...sorted.map(d => d.amount))
  return (
    <ol className="space-y-2.5">
      {sorted.map((d, i) => (
        <li key={d.name} className="text-sm">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate"><span className="mr-1.5 text-xs text-muted-foreground tabular-nums">{i + 1}.</span>{d.name}</span>
            <span className="shrink-0 font-semibold tabular-nums">{Number(d.amount).toFixed(0)} €</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-slate-100">
            <div className="h-2 rounded-full bg-emerald-500" style={{ width: `${(d.amount / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  )
}
