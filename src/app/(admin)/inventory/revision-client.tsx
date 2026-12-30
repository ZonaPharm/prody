'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Loader2, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { useToast } from '@/hooks/use-toast'
import { sofiaDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import {
  diffOf, differences, exactBarcode, expectedOf, filterRows, inScope, parseCount, scannedCount, signed, sortRows, summarize,
  type RevisionFilter, type RevisionLine, type RevisionRow,
} from '@/lib/revision/rows'
import type { RevisionData } from '@/lib/revision/server'
import { counters, mergeLines, type LiveLine } from '@/lib/revision/live'
import { CameraScanButton, ScanNoticeBanner, useScanNotice } from '@/components/scan/scan-ui'
import { useBarcodeScanner } from '@/components/scan/use-barcode-scanner'

type Store = { id: string; name: string }
type SaveState = 'saving' | 'saved' | 'error'

const FILTERS: { value: RevisionFilter; label: string }[] = [
  { value: 'todo', label: 'Непреброени' },
  { value: 'diff', label: 'С разлика' },
  { value: 'counted', label: 'Преброени' },
  { value: 'all', label: 'Всички' },
]

/** How often an open revision picks up what others counted. */
const POLL_MS = 8000

/** "−3 / +6 бр.", leaving out a side that is 0. */
const unitsText = (minus: number, plus: number) =>
  [minus ? `−${minus}` : '', plus ? `+${plus}` : ''].filter(Boolean).join(' / ') + ' бр.'

const euro = (n: number) => `${n.toFixed(2).replace('.', ',')} €`

/**
 * Ревизия: an admin counts a whole store on one screen. Type what is on the
 * shelf next to each product (Enter goes to the next one), or tap „= N“ when
 * it matches. Each count is saved at once, so the count can stop and go on
 * later, from another computer too. „Прегледай и потвърди“ shows only the
 * differences and applies them together.
 *
 * Several admins can count the same store at once: every few seconds each
 * screen picks up the others' counts, each counted row says who counted it,
 * and a number typed over someone else's newer count is not saved until it is
 * entered again (src/lib/revision/live.ts).
 *
 * Scanning (scanner anywhere on the page, or the camera) adds one piece to that
 * product and puts it on top under „Сканиран сега“ with its box selected: scan
 * every piece, or scan once and type the number.
 */
export function RevisionClient({ stores }: { stores: Store[] }) {
  const { toast } = useToast()
  const [storeId, setStoreId] = useState('')
  const [data, setData] = useState<RevisionData | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RevisionFilter>('todo')
  const [category, setCategory] = useState('')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [done, setDone] = useState<{ number: number; changed: number; plus: number; minus: number } | null>(null)
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({})
  const inputs = useRef<Map<string, HTMLInputElement>>(new Map())
  const [scannedId, setScannedId] = useState<string | null>(null)
  const { notice, show, clear } = useScanNotice()
  // Counts asked for by scans and not yet saved, so quick scans add up; one save at a time per product.
  const pending = useRef<Map<string, number>>(new Map())
  const saving = useRef<Map<string, Promise<void>>>(new Map())
  // Saves still on their way, and when each product was last saved here: a poll
  // that started before that must not take the count back.
  const inFlight = useRef<Map<string, number>>(new Map())
  const savedAt = useRef<Map<string, number>>(new Map())
  const dataRef = useRef<RevisionData | null>(null)
  dataRef.current = data

  const load = useCallback(async (sid: string) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/inventory/revision?store_id=${sid}`)
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      setData(body)
    } catch (e: any) {
      toast({ title: e?.message || 'Грешка при зареждане', variant: 'destructive' })
      setData(null)
    }
    setLoading(false)
  }, [toast])

  useEffect(() => {
    if (storeId) { setDone(null); setSaveState({}); setScannedId(null); pending.current.clear(); load(storeId) }
  }, [storeId, load])

  const rows = useMemo(() => sortRows(data?.rows ?? []), [data])
  const visible = useMemo(
    () => filterRows(rows, { query, filter, category: category || null }),
    [rows, query, filter, category],
  )
  const summary = useMemo(() => summarize(rows), [rows])
  const categories = useMemo(
    () => [...new Set(rows.filter(inScope).map(r => r.category || ''))]
      .filter(Boolean).sort((a, b) => a.localeCompare(b, 'bg')),
    [rows],
  )
  const storeName = stores.find(s => s.id === storeId)?.name ?? ''

  const setLine = (productId: string, line: RevisionLine | null) =>
    setData(d => d && ({ ...d, rows: d.rows.map(r => r.id === productId ? { ...r, line } : r) }))

  /**
   * Saves one count. `prev` is when the count the person was looking at was
   * made (null: none); if someone else has counted the product since, the
   * server keeps theirs and this screen shows it instead.
   */
  const save = useCallback(async (row: RevisionRow, qty: number | null, prev?: string | null) => {
    if (!data?.count) return
    const current = dataRef.current?.rows.find(r => r.id === row.id) ?? row
    if (qty === (current.line?.counted ?? null)) return
    const before = prev === undefined ? current.line?.countedAt ?? null : prev
    setSaveState(s => ({ ...s, [row.id]: 'saving' }))
    inFlight.current.set(row.id, (inFlight.current.get(row.id) || 0) + 1)
    try {
      const res = await fetch(`/api/inventory/revision/${data.count.id}/lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: row.id, qty, prev_counted_at: before }),
      })
      const body = await res.json()
      if (res.status === 409 && body.conflict) {
        setLine(row.id, body.line)
        setSaveState(s => ({ ...s, [row.id]: 'error' }))
        toast({
          title: `${row.name}: ${body.error}`,
          description: qty === null
            ? 'Вашето изтриване не е записано. Ако е нужно, изтрийте пак.'
            : `Вашите ${qty} бр. не са записани. Ако на рафта са ${qty}, въведете ${qty} пак.`,
          variant: 'destructive',
        })
        return
      }
      if (!res.ok) {
        if (body.closed) await load(storeId)
        throw new Error(body.error)
      }
      setLine(row.id, body.line)
      setSaveState(s => ({ ...s, [row.id]: 'saved' }))
    } catch (e: any) {
      setSaveState(s => ({ ...s, [row.id]: 'error' }))
      toast({ title: `${row.name}: ${e?.message || 'не е записано'}`, variant: 'destructive' })
    } finally {
      const n = (inFlight.current.get(row.id) || 1) - 1
      if (n > 0) inFlight.current.set(row.id, n); else inFlight.current.delete(row.id)
      savedAt.current.set(row.id, Date.now())
    }
  }, [data?.count, load, storeId, toast])

  // Picks up what others count in the same revision, and notices when someone
  // confirms or cancels it. Only while the page is in front.
  const countId = data?.count?.id ?? null
  useEffect(() => {
    if (!countId || !storeId) return
    let stopped = false
    let running = false
    const poll = async () => {
      if (running || stopped || document.visibilityState !== 'visible') return
      running = true
      const startedAt = Date.now()
      try {
        const res = await fetch(`/api/inventory/revision/${countId}/lines`, { cache: 'no-store' })
        if (!res.ok || stopped) return
        const body: { status: string; closedBy: string | null; lines: LiveLine[] } = await res.json()
        if (stopped || dataRef.current?.count?.id !== countId) return
        if (body.status !== 'open') {
          toast({
            title: body.status === 'applied' ? 'Ревизията е потвърдена' : 'Ревизията е отказана',
            description: body.closedBy ? `от ${body.closedBy}` : undefined,
          })
          await load(storeId)
          return
        }
        const skip = new Set<string>(inFlight.current.keys())
        for (const [id, at] of savedAt.current) if (at >= startedAt) skip.add(id)
        setData(d => {
          if (!d || d.count?.id !== countId) return d
          const rows = mergeLines(d.rows, body.lines, skip)
          return rows === d.rows ? d : { ...d, rows }
        })
      } catch {
        // No connection for a moment: the next poll tries again.
      } finally {
        running = false
      }
    }
    const timer = setInterval(poll, POLL_MS)
    const onShow = () => { if (document.visibilityState === 'visible') poll() }
    document.addEventListener('visibilitychange', onShow)
    window.addEventListener('focus', onShow)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onShow)
      window.removeEventListener('focus', onShow)
    }
  }, [countId, storeId, load, toast])

  const focusNext = (id: string) => {
    const i = visible.findIndex(r => r.id === id)
    const next = visible[i + 1]
    if (next) {
      const el = inputs.current.get(next.id)
      el?.focus()
      el?.select()
    }
  }

  const start = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/inventory/revision', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ store_id: storeId }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      await load(storeId)
    } catch (e: any) {
      toast({ title: e?.message || 'Грешка', variant: 'destructive' })
    }
    setBusy(false)
  }

  const apply = async () => {
    if (!data?.count) return
    setBusy(true)
    try {
      const res = await fetch(`/api/inventory/revision/${data.count.id}/apply`, { method: 'POST' })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      setReviewOpen(false)
      setDone(body.summary)
      await load(storeId)
    } catch (e: any) {
      toast({ title: e?.message || 'Грешка', variant: 'destructive' })
    }
    setBusy(false)
  }

  const cancel = async () => {
    if (!data?.count) return
    if (!window.confirm('Да се откаже ли ревизията? Преброеното се изтрива, наличностите не се променят.')) return
    setBusy(true)
    try {
      const res = await fetch(`/api/inventory/revision/${data.count.id}/cancel`, { method: 'POST' })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error)
      await load(storeId)
    } catch (e: any) {
      toast({ title: e?.message || 'Грешка', variant: 'destructive' })
    }
    setBusy(false)
  }

  const onScan = (code: string) => {
    if (!data?.count) return
    const hit = exactBarcode(rows, code)
    if (!hit) {
      show('error', 'Няма продукт с този баркод', `Код ${code.trim()}. Нищо не е преброено.`)
      return
    }
    const qty = scannedCount(hit, pending.current.get(hit.id))
    pending.current.set(hit.id, qty)
    const before = saving.current.get(hit.id) ?? Promise.resolve()
    const next = before.then(() => save(hit, qty)).finally(() => {
      if (pending.current.get(hit.id) === qty) pending.current.delete(hit.id)
    })
    saving.current.set(hit.id, next)
    setScannedId(hit.id)
    setQuery('')
    if (inScope(hit)) show('ok', hit.name, `Преброени ${qty} · в системата ${expectedOf(hit)}`)
    else show('warn', `${hit.name}: няма го по системата в ${storeName}`, `Преброени ${qty}. Ще се запише като намерено в повече.`)
    setTimeout(() => { const el = inputs.current.get(hit.id); el?.focus(); el?.select() }, 0)
  }
  useBarcodeScanner(onScan, { enabled: !!data?.count && !reviewOpen && !busy })

  const onSearchEnter = () => {
    const hit = exactBarcode(rows, query)
    if (!hit) return
    // A scanned barcode: show that product and put the cursor in its box.
    setFilter('all')
    setTimeout(() => { const el = inputs.current.get(hit.id); el?.focus(); el?.select() }, 0)
  }

  const diffs = useMemo(() => differences(rows), [rows])
  const who = useMemo(() => counters(rows), [rows])
  const scannedRow = scannedId ? rows.find(r => r.id === scannedId) ?? null : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Обект">
        {stores.map(s => (
          <Button
            key={s.id}
            variant={s.id === storeId ? 'default' : 'outline'}
            size="sm"
            role="radio"
            aria-checked={s.id === storeId}
            onClick={() => setStoreId(s.id)}
          >
            {s.name}
          </Button>
        ))}
      </div>

      {!storeId && <Hint>Изберете обекта, който ще броите.</Hint>}
      {storeId && loading && !data && <Meta>Зареждане…</Meta>}

      {done && (
        <Note tone="success">
          Ревизия №{done.number} е потвърдена: {done.changed
            ? `променени ${done.changed} продукта (${unitsText(done.minus, done.plus)})`
            : 'всичко преброено съвпадна'}. Всяка промяна е записана като корекция в историята на продукта.
        </Note>
      )}

      {storeId && data && !data.count && (
        <Card>
          <CardContent className="space-y-3 p-4 sm:p-6">
            <SectionTitle>Ревизия на {storeName}</SectionTitle>
            <Hint>
              Ще видите продуктите с наличност в обекта и бройката им в системата. Пишете колко има на рафта (Enter минава на
              следващия) или натиснете „= N“, когато съвпада. Всичко се пази веднага, може да спрете и да продължите
              по-късно. Накрая „Прегледай и потвърди“ показва само разликите.
            </Hint>
            {data.onWayShipments.length > 0 && <OnWayNote data={data} storeName={storeName} />}
            <InactiveNote rows={data.rows} storeName={storeName} />
            <Button onClick={start} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Започни ревизия
            </Button>
            {data.recent.length > 0 && (
              <div className="space-y-1 pt-2">
                <SectionTitle>Последни ревизии</SectionTitle>
                {data.recent.map(c => (
                  <Meta key={c.id}>
                    №{c.number} · {sofiaDateTime(c.closedAt || c.startedAt)} · {c.closedBy || c.startedBy} ·{' '}
                    {c.status === 'cancelled' ? 'отказана' : c.summary
                      ? `преброени ${c.summary.lines}, променени ${c.summary.changed}${c.summary.changed ? ` (${unitsText(c.summary.minus, c.summary.plus)})` : ''}`
                      : 'потвърдена'}
                  </Meta>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {storeId && data?.count && (
        <>
          {/* Sticky on a computer only: on a phone it would cover most of the screen. */}
          <div className="z-10 space-y-2 rounded-md border bg-white/95 p-3 shadow-sm backdrop-blur sm:sticky sm:top-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">Ревизия №{data.count.number} · {storeName}</p>
                <Meta>
                  Преброени {summary.counted} от {summary.total}
                  {summary.withDiff > 0 && <> · разлики {summary.withDiff} ({unitsText(summary.minus, summary.plus)})</>}
                  {' '}· започната {sofiaDateTime(data.count.startedAt)} от {data.count.startedBy}
                </Meta>
                {who.length > 0 && (
                  <div data-testid="revision-counters">
                    <Meta>Броят: {who.map(w => `${w.name} ${w.products}`).join(' · ')}</Meta>
                  </div>
                )}
              </div>
              <div className="ml-auto flex gap-2">
                <Button variant="outline" size="sm" onClick={cancel} disabled={busy}>Откажи</Button>
                <Button size="sm" onClick={() => setReviewOpen(true)} disabled={busy || summary.counted === 0}>
                  Прегледай и потвърди
                </Button>
              </div>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-slate-100" aria-hidden>
              <div className="h-full bg-emerald-500" style={{ width: `${summary.total ? (100 * summary.counted) / summary.total : 0}%` }} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 basis-56">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  className="pl-9 pr-8"
                  placeholder="Име или баркод"
                  value={query}
                  data-scan-own
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') onSearchEnter() }}
                  aria-label="Търсене"
                />
                {query && (
                  <button className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400" onClick={() => setQuery('')} aria-label="Изчисти">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <CameraScanButton onScan={onScan} notice={notice} onCloseNotice={clear} />
              <select
                className="h-9 max-w-[12rem] rounded-md border border-input bg-white px-2 text-sm"
                value={category}
                onChange={e => setCategory(e.target.value)}
                aria-label="Доставчик"
              >
                <option value="">Всички доставчици</option>
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.map(f => (
                <Button
                  key={f.value}
                  size="sm"
                  variant={filter === f.value ? 'default' : 'outline'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setFilter(f.value)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
            <Meta>
              В списъка са само продуктите с наличност в обекта. Намерихте на рафта продукт, който го няма? Потърсете го
              по име или баркод и въведете бройката. Със скенер или „Камера“ всяко сканиране добавя 1 бр.
            </Meta>
          </div>

          <ScanNoticeBanner notice={notice} onClose={clear} />
          {scannedRow && (
            <div className="rounded-md border-2 border-emerald-500 bg-white" data-testid="revision-scanned">
              <p className="flex items-center justify-between border-b bg-emerald-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-emerald-800">
                Сканиран сега
                <button type="button" className="p-1 text-emerald-700" onClick={() => setScannedId(null)} aria-label="Скрий">
                  <X className="h-3.5 w-3.5" />
                </button>
              </p>
              <CountRow
                key={scannedRow.id}
                row={scannedRow}
                state={saveState[scannedRow.id]}
                inputRef={el => { if (el) inputs.current.set(scannedRow.id, el); else inputs.current.delete(scannedRow.id) }}
                onSave={(qty, prev) => save(scannedRow, qty, prev)}
                onNext={() => inputs.current.get(scannedRow.id)?.blur()}
              />
            </div>
          )}

          {data.onWayShipments.length > 0 && <OnWayNote data={data} storeName={storeName} />}
          <InactiveNote rows={data.rows} storeName={storeName} />

          <div className="divide-y rounded-md border bg-white">
            {visible.length === 0 && (
              <Empty>
                {filter === 'todo' && !query ? 'Всичко е преброено. Натиснете „Прегледай и потвърди“.' : 'Няма продукти по това търсене.'}
              </Empty>
            )}
            {visible.filter(r => r.id !== scannedRow?.id).map(r => (
              <CountRow
                key={r.id}
                row={r}
                state={saveState[r.id]}
                inputRef={el => { if (el) inputs.current.set(r.id, el); else inputs.current.delete(r.id) }}
                onSave={(qty, prev) => save(r, qty, prev)}
                onNext={() => focusNext(r.id)}
              />
            ))}
          </div>
        </>
      )}

      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Разлики при ревизията</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {diffs.length === 0 ? (
              <Note tone="success">Всичко преброено съвпада със системата. Потвърждението само приключва ревизията.</Note>
            ) : (
              <>
                <p>
                  {summary.minus > 0 && <>Липсват <strong>{summary.minus} бр.</strong> ({euro(summary.minusValue)} по продажна цена)</>}
                  {summary.minus > 0 && summary.plus > 0 && ', '}
                  {summary.plus > 0 && <>в повече <strong>{summary.plus} бр.</strong> ({euro(summary.plusValue)})</>}.
                </p>
                <div className="divide-y rounded-md border">
                  {diffs.map(r => (
                    <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate">{r.name}</p>
                        <Meta>
                          в системата {r.line!.expectedAtCount}, преброени {r.line!.counted}
                          {r.line!.countedBy && <> ({r.line!.countedBy})</>}
                        </Meta>
                      </div>
                      <DiffBadge diff={diffOf(r)!} />
                    </div>
                  ))}
                </div>
              </>
            )}
            {summary.notCountedWithStock > 0 && (
              <Note tone="warn">
                {summary.notCountedWithStock} продукта с наличност не са преброени. Те остават, както са. Ако ги няма на
                рафта, напишете 0 при тях.
              </Note>
            )}
            <Meta>
              Всяка разлика става корекция „Установено при инвентаризация“ с бележка „Ревизия №{data?.count?.number}“.
              Продадено след преброяването не се брои за липса.
            </Meta>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReviewOpen(false)} disabled={busy}>Назад към броенето</Button>
            <Button onClick={apply} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {diffs.length ? `Потвърди ${diffs.length} ${diffs.length === 1 ? 'разлика' : 'разлики'}` : 'Приключи ревизията'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Inactive products that still hold units in this store: counted like the rest, then cleared on the product page. */
function InactiveNote({ rows, storeName }: { rows: RevisionData['rows']; storeName: string }) {
  const list = rows.filter(r => r.inactive && r.stock > 0)
  if (list.length === 0) return null
  const units = list.reduce((s, r) => s + r.stock, 0)
  return (
    <Note tone="danger">
      {list.length === 1 ? '1 неактивен продукт' : `${list.length} неактивни продукта`} още {list.length === 1 ? 'има' : 'имат'} {units} бр. в {storeName}
      (с червено „Неактивен“). Пребройте ги като всички други. После от „Неактивен · разчисти“ запишете какво е станало
      с бройките: преместени към друг продукт или отписани с причина.
    </Note>
  )
}

function OnWayNote({ data, storeName }: { data: RevisionData; storeName: string }) {
  return (
    <Note tone="warn">
      Към {storeName} има изпратена и още неприета пратка:{' '}
      {data.onWayShipments.map(s => `№${s.number}${s.sentAt ? ` от ${sofiaDateTime(s.sentAt)}` : ''} (${s.units} бр.)`).join(', ')}.
      Броят се като „на път“, не като липса. Ако вече е пристигнала, първо я приемете в „Пратки“.
    </Note>
  )
}

function DiffBadge({ diff }: { diff: number }) {
  if (diff === 0) return <span className="inline-flex items-center text-xs text-emerald-700"><Check className="h-4 w-4" /></span>
  return (
    <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums',
      diff < 0 ? 'bg-red-100 text-red-800' : 'bg-sky-100 text-sky-800')}>
      {signed(diff)}
    </span>
  )
}

function CountRow({ row, state, inputRef, onSave, onNext }: {
  row: RevisionRow
  state?: SaveState
  inputRef: (el: HTMLInputElement | null) => void
  onSave: (qty: number | null, prev: string | null) => void
  onNext: () => void
}) {
  const [text, setText] = useState(row.line ? String(row.line.counted) : '')
  const [bad, setBad] = useState(false)
  // The count the person saw when they started typing: if someone else counts
  // the product meanwhile, the save is refused instead of overwriting theirs.
  const focused = useRef(false)
  const seenAt = useRef<string | null>(row.line?.countedAt ?? null)
  // Keep the box in step when the line changes from outside (reload, another
  // person's count), but never under the person's fingers while they type.
  const shown = row.line ? String(row.line.counted) : ''
  const lastShown = useRef(shown)
  if (lastShown.current !== shown && !focused.current) {
    lastShown.current = shown
    if (text !== shown) setText(shown)
  }
  if (!focused.current) seenAt.current = row.line?.countedAt ?? null

  const expected = expectedOf(row)
  const diff = diffOf(row)

  const commit = (value = text, prev = seenAt.current) => {
    const n = parseCount(value)
    if (n === 'invalid') { setBad(true); return false }
    setBad(false)
    onSave(n, prev)
    return true
  }

  return (
    <div className={cn('flex items-center gap-3 px-3 py-2', diff != null && diff !== 0 && 'bg-amber-50/60')}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-slate-900" title={row.name}>
          {row.inactive && (
            <a href={`/catalog/${row.id}?clear=1`} target="_blank" rel="noreferrer"
              className="mr-1.5 rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800 hover:bg-red-200"
              title="Неактивен в каталога, а има бройки. Запишете какво е станало с тях.">
              Неактивен · разчисти
            </a>
          )}
          {row.name}
        </p>
        <Meta className="truncate">
          в системата <span className="font-semibold text-slate-800">{expected}</span>
          {row.onWay > 0 && <span className="text-amber-700"> · още {row.onWay} на път</span>}
          {!inScope(row) && <span className="text-sky-700"> · извън списъка</span>}
          {/* On a phone the row is narrow: the name alone (the header says „Броят: …“). */}
          {row.line?.countedBy && (
            <span className="text-slate-700"> · <span className="hidden sm:inline">преброи </span>{row.line.countedBy}</span>
          )}
          {row.category && <> · {row.category}</>}
          {row.barcode && <> · {row.barcode}</>}
        </Meta>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 px-2 text-xs"
          title="Съвпада със системата"
          onClick={() => { setText(String(expected)); commit(String(expected), row.line?.countedAt ?? null); onNext() }}
        >
          = {expected}
        </Button>
        <Input
          ref={inputRef}
          inputMode="numeric"
          pattern="[0-9]*"
          className={cn('h-9 w-16 text-center tabular-nums', bad && 'border-red-500')}
          placeholder="брой"
          aria-label={`Преброени: ${row.name}`}
          value={text}
          onChange={e => setText(e.target.value)}
          onFocus={e => { focused.current = true; seenAt.current = row.line?.countedAt ?? null; e.currentTarget.select() }}
          onBlur={() => { focused.current = false; commit() }}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); if (commit()) onNext() }
          }}
        />
        <span className="flex w-10 justify-end">
          {state === 'saving' ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
            : state === 'error' ? <span className="text-xs text-red-600">!</span>
            : diff != null ? <DiffBadge diff={diff} /> : null}
        </span>
      </div>
    </div>
  )
}
