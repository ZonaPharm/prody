'use client'

import { useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { expiryDots, formatExpiry, lastDayOfMonth, parseExpiry } from '@/lib/products/lots'
import { sofiaToday } from '@/lib/date-utils'
import { cn } from '@/lib/utils'

const MONTHS = ['Януари', 'Февруари', 'Март', 'Април', 'Май', 'Юни', 'Юли', 'Август', 'Септември', 'Октомври', 'Ноември', 'Декември']
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * „Годен до“: the phone's number pad is enough (the dots go in by themselves:
 * 052027 → 05.2027, 31052027 → 31.05.2027), and the calendar button opens
 * month, year and day to pick by scrolling (Владимир, 15.12.2026: the number
 * pad on the phone has no dot). The value stays the typed text, as before.
 */
export function ExpiryInput({
  value, onChange, onBlur, invalid, disabled, className, inputClassName, placeholder = 'ММ.ГГГГ', ...aria
}: {
  value: string
  onChange: (text: string) => void
  onBlur?: () => void
  invalid?: boolean
  disabled?: boolean
  className?: string
  inputClassName?: string
  placeholder?: string
  'aria-label'?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className={cn('relative', className)}>
      <Input
        value={value}
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        {...aria}
        className={cn('pr-9 tabular-nums', inputClassName)}
        onChange={e => onChange(expiryDots(e.target.value))}
        onBlur={onBlur}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" disabled={disabled} title="Избери месец и година"
            aria-label={`${aria['aria-label'] ?? 'Годен до'}: избери от списък`}
            className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-slate-500 hover:text-primary disabled:opacity-50">
            <CalendarDays className="h-4 w-4" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 space-y-3">
          {open && <ExpiryPicker value={value} onPick={text => { onChange(text); setOpen(false) }} />}
        </PopoverContent>
      </Popover>
    </div>
  )
}

function ExpiryPicker({ value, onPick }: { value: string; onPick: (text: string) => void }) {
  const today = sofiaToday()
  const thisYear = Number(today.slice(0, 4))
  const parsed = parseExpiry(value)
  const iso = parsed.ok ? parsed.iso : null
  const start = iso
    ? { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) }
    : { y: thisYear + 1, m: Number(today.slice(5, 7)), d: 0 }
  const [year, setYear] = useState(start.y)
  const [month, setMonth] = useState(start.m)
  // 0 = the whole month (packs usually say only the month).
  const [day, setDay] = useState(start.d === lastDayOfMonth(start.y, start.m) ? 0 : start.d)

  const firstYear = Math.min(thisYear - 1, start.y)
  const lastYear = Math.max(thisYear + 10, start.y)
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i)
  const days = lastDayOfMonth(year, month)
  const pickedDay = Math.min(day, days)
  const text = pickedDay === 0
    ? `${pad(month)}.${year}`
    : formatExpiry(`${year}-${pad(month)}-${pad(pickedDay)}`)

  const select = 'h-11 w-full rounded-md border border-input bg-background px-2 text-base'
  return (
    <>
      <p className="text-sm font-medium">Годен до</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-slate-600">
          <span>Месец</span>
          <select className={select} value={month} onChange={e => setMonth(Number(e.target.value))} aria-label="Месец">
            {MONTHS.map((name, i) => <option key={name} value={i + 1}>{pad(i + 1)} {name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs text-slate-600">
          <span>Година</span>
          <select className={select} value={year} onChange={e => setYear(Number(e.target.value))} aria-label="Година">
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label className="col-span-2 space-y-1 text-xs text-slate-600">
          <span>Ден (ако на опаковката има и ден)</span>
          <select className={select} value={pickedDay} onChange={e => setDay(Number(e.target.value))} aria-label="Ден">
            <option value={0}>Без ден, само месец</option>
            {Array.from({ length: days }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
          </select>
        </label>
      </div>
      <Button type="button" className="h-11 w-full" onClick={() => onPick(text)}>Готово: {text}</Button>
    </>
  )
}
