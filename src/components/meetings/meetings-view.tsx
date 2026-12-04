'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarClock, CalendarPlus, Check, LifeBuoy, Loader2, Minus, Users, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, Hint, Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import type { MeetingItem, MeetingsPageData } from '@/lib/meetings/page-data'
import { COMMON_ROOM_NAME } from '@/lib/meetings/meetings'
import { MeetingRoom, type RoomTicket } from './meeting-room'
import { ScheduleForm } from './schedule-form'
import { RecordingList } from './recording-list'

/**
 * „Срещи“: the room that is always open, the meetings the person is invited to
 * (admins: all of them, with „Насрочи среща“), and the meeting itself on top.
 */
export function MeetingsView({ data, joinId, recId }: { data: MeetingsPageData; joinId?: string; recId?: string }) {
  const router = useRouter()
  const [ticket, setTicket] = useState<RoomTicket | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  const [scheduling, setScheduling] = useState(false)
  const [helpNote, setHelpNote] = useState('')
  const autoJoined = useRef(false)

  const join = useCallback(async (meetingId: string | null) => {
    const key = meetingId ?? 'common'
    setBusy(key)
    setError(null)
    try {
      const res = await fetch('/api/meetings/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meetingId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError({ id: key, text: json.error || (res.status === 401 ? 'Влез отново в Prody и опитай пак.' : res.status === 403 ? 'Нямаш достъп до тази среща.' : 'Не мина. Опитай пак.') })
        return
      }
      setTicket(json as RoomTicket)
    } catch {
      setError({ id: key, text: 'Няма връзка. Опитай пак.' })
    } finally {
      setBusy(null)
    }
  }, [])

  // „Искам помощ сега“: a meeting with the admins starts now; open it at once.
  async function askHelp() {
    setBusy('help')
    setError(null)
    try {
      const res = await fetch('/api/meetings/help', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: helpNote || null }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError({ id: 'help', text: json.error || 'Не мина. Опитай пак.' })
        setBusy(null)
        return
      }
      setHelpNote('')
      router.refresh()
      await join(json.id)
    } catch {
      setError({ id: 'help', text: 'Няма връзка. Опитай пак.' })
      setBusy(null)
    }
  }

  // From „Задачи“ or a notification: open the meeting at once when it can be entered.
  useEffect(() => {
    if (!joinId || autoJoined.current) return
    const m = data.items.find(i => i.id === joinId)
    const t = setTimeout(() => {
      autoJoined.current = true
      if (m?.state === 'open') void join(m.id)
      else document.getElementById(`meeting-${joinId}`)?.scrollIntoView({ block: 'center' })
    }, 0)
    return () => clearTimeout(t)
  }, [joinId, data.items, join])

  const upcoming = data.items.filter(i => i.state === 'open' || i.state === 'today' || i.state === 'later')
  // Past meetings (page-data.ts keeps the older ones only when they have a recording).
  const past = data.items.filter(i => i.state === 'over' || i.state === 'cancelled').reverse()

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Срещи"
        intro="Видео разговор с колегите, от телефона или компютъра."
        actions={data.canSchedule && !scheduling ? (
          <Button onClick={() => setScheduling(true)}><CalendarPlus />Насрочи среща</Button>
        ) : undefined}
      />

      {data.notReady && <Note tone="warn">Срещите още не са включени в базата. Кажи на администратора.</Note>}

      {scheduling && (
        <ScheduleForm people={data.people} request={!data.canSchedule} canRecord={data.canSchedule && data.recordingsOn}
          onDone={() => setScheduling(false)} />
      )}

      {data.canRequest && !scheduling && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 shadow-sm">
          <div className="flex gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-base font-semibold text-slate-900">Нужна ти е помощ?</p>
              <p className="text-sm text-slate-700">
                Администраторите получават известие и влизат при теб. Покажи им екрана си с „Сподели екрана“.
              </p>
              <Input value={helpNote} onChange={e => setHelpNote(e.target.value)} maxLength={300}
                placeholder="Какво не става? (по желание)" className="bg-white" />
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:ml-14 sm:flex-row">
            <Button className="h-11 bg-amber-600 hover:bg-amber-700 sm:px-6" onClick={askHelp} disabled={busy !== null}>
              {busy === 'help' ? <Loader2 className="animate-spin" /> : <LifeBuoy />}Искам помощ сега
            </Button>
            <Button variant="outline" className="h-11 bg-white" onClick={() => setScheduling(true)} disabled={busy !== null}>
              <CalendarPlus />Поискай среща за по-късно
            </Button>
          </div>
          {error?.id === 'help' && <p className="mt-2 text-sm text-red-700 sm:ml-14" role="alert">{error.text}</p>}
        </section>
      )}

      <section className="rounded-xl border border-primary/30 bg-white p-4 shadow-sm">
        <div className="flex gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Video className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold text-slate-900">{COMMON_ROOM_NAME}</p>
            <p className="text-sm text-slate-600">Винаги отворена. Влез, когато трябва да се чуете с някого.</p>
          </div>
        </div>
        <Button className="mt-3 h-11 w-full sm:ml-14 sm:w-auto sm:px-6" onClick={() => join(null)} disabled={busy !== null}>
          {busy === 'common' ? <Loader2 className="animate-spin" /> : <Video />}Влез в стаята
        </Button>
        {error?.id === 'common' && <p className="mt-2 text-sm text-red-700 sm:ml-14" role="alert">{error.text}</p>}
      </section>

      <section className="space-y-3" aria-labelledby="meetings-next">
        <SectionTitle count={upcoming.length ? `${upcoming.length}` : undefined}>
          <span id="meetings-next">Насрочени срещи</span>
        </SectionTitle>
        {upcoming.length === 0 ? (
          <Empty className="rounded-xl border bg-white">
            {data.canSchedule ? 'Няма насрочени срещи. Натисни „Насрочи среща“.' : 'Няма насрочени срещи за теб.'}
          </Empty>
        ) : (
          <ul className="space-y-3">
            {upcoming.map(m => (
              <MeetingCard key={m.id} m={m} canManage={data.canSchedule} canCancel={m.canCancel} highlight={m.id === joinId} recId={recId}
                busy={busy === m.id} disabled={busy !== null} error={error?.id === m.id ? error.text : null}
                onJoin={() => join(m.id)} onChanged={() => router.refresh()} />
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="space-y-3" aria-labelledby="meetings-past">
          <SectionTitle><span id="meetings-past">Минали срещи и записи</span></SectionTitle>
          <ul className="space-y-3">
            {past.map(m => (
              <MeetingCard key={m.id} m={m} canManage={false} canHide={data.canSchedule} canCancel={false} highlight={m.id === joinId} recId={recId}
                busy={false} disabled onJoin={() => {}} onChanged={() => {}} error={null} />
            ))}
          </ul>
        </section>
      )}

      {data.commonRecordings.length > 0 && (
        <section className="space-y-3" aria-labelledby="meetings-common-rec">
          <SectionTitle><span id="meetings-common-rec">Записи от {COMMON_ROOM_NAME}</span></SectionTitle>
          <div className="rounded-xl border bg-white p-3 shadow-sm [&>ul]:mt-0 [&>ul]:sm:ml-0">
            <RecordingList recordings={data.commonRecordings} canHide={data.canSchedule} openId={recId} />
          </div>
        </section>
      )}

      <Hint small>За презентация: от компютър натисни „Сподели екрана“ в долната лента на срещата. На телефона другите виждат екрана ти.</Hint>

      {ticket && (
        <MeetingRoom
          ticket={ticket}
          tip={data.canRequest && ticket.room.startsWith('prody-help-')
            ? 'Натисни „Сподели екрана“ в долната лента, за да види администраторът какво виждаш. Става от компютър; на телефон браузърът обикновено не го позволява.'
            : undefined}
          onClose={() => { setTicket(null); router.refresh() }}
        />
      )}
    </div>
  )
}

function MeetingCard({ m, canManage, canHide, canCancel, highlight, recId, busy, disabled, error, onJoin, onChanged }: {
  m: MeetingItem
  canManage: boolean
  /** Admins may take a recording off the list. */
  canHide?: boolean
  recId?: string
  canCancel: boolean
  highlight: boolean
  busy: boolean
  disabled: boolean
  error: string | null
  onJoin: () => void
  onChanged: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const open = m.state === 'open'
  const live = m.state === 'open' || m.state === 'today' || m.state === 'later'
  // Admins may enter before the start (to be there first); others from 15 minutes before.
  const canEnter = open || (canManage && live)

  async function cancel() {
    setCancelling(true)
    setCancelError(null)
    try {
      const res = await fetch(`/api/meetings/${m.id}/cancel`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setCancelError(json.error || 'Не мина. Опитай пак.')
      else onChanged()
    } catch {
      setCancelError('Няма връзка. Опитай пак.')
    } finally {
      setCancelling(false)
      setConfirm(false)
    }
  }

  const a = m.attendance
  const joined = a ? a.invited.filter(p => p.joined_at).length : 0

  return (
    <li id={`meeting-${m.id}`} className={cn('rounded-xl border bg-white p-4 shadow-sm',
      open ? 'border-emerald-300' : 'border-slate-200', highlight && 'ring-2 ring-primary/40', !live && m.recordings.length === 0 && 'opacity-80')}>
      <div className="flex gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full',
          open ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600')}>
          <Video className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className={cn('text-xs font-semibold uppercase tracking-wide',
            open ? 'text-emerald-700' : m.state === 'cancelled' ? 'text-red-700' : 'text-slate-500')}>
            {open ? 'Сега' : m.state === 'cancelled' ? 'Отменена' : m.state === 'over' ? 'Мина' : 'Предстои'}
          </p>
          <p className={cn('text-base font-semibold leading-snug text-slate-900 break-words', m.state === 'cancelled' && 'line-through')}>{m.title}</p>
          <p className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-sm font-medium text-slate-800">
            <CalendarClock className="h-4 w-4" />{m.when} – {m.until}
          </p>
          {m.notes && <p className="whitespace-pre-line text-sm text-slate-600 break-words">{m.notes}</p>}
          <Meta>
            {m.creator_name ? `Насрочена от ${m.creator_name}` : null}
            {m.audience === 'all' ? ' · за всички' : null}
            {m.record && live ? ' · ще се записва' : null}
          </Meta>
          {a && (
            <details className="text-sm">
              <summary className="inline-flex cursor-pointer items-center gap-1.5 text-slate-700">
                <Users className="h-4 w-4" />Влезли {joined} от {a.invited.length}
              </summary>
              <ul className="mt-2 grid grid-cols-1 gap-1 rounded-lg bg-slate-50 p-2.5 sm:grid-cols-2">
                {a.invited.map(p => (
                  <li key={p.id} className="flex min-w-0 items-center gap-1.5">
                    {p.joined_at ? <Check className="h-4 w-4 shrink-0 text-emerald-600" /> : <Minus className="h-4 w-4 shrink-0 text-slate-400" />}
                    <span className="truncate">{p.name}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      {live && (
        <div className="mt-3 flex flex-col gap-2 sm:ml-14 sm:flex-row sm:flex-wrap sm:items-center">
          {canEnter ? (
            <Button className={cn('h-11 sm:px-6', open && 'bg-emerald-600 hover:bg-emerald-700')} onClick={onJoin} disabled={disabled}>
              {busy ? <Loader2 className="animate-spin" /> : <Video />}{open ? 'Влез в срещата' : 'Влез по-рано'}
            </Button>
          ) : (
            <p className="text-sm text-slate-600">„Влез“ светва 15 минути преди началото.</p>
          )}
          {canCancel && !confirm && (
            <Button variant="outline" className="h-11" onClick={() => setConfirm(true)}>Отмени срещата</Button>
          )}
          {canCancel && confirm && (
            <span className="flex flex-wrap items-center gap-2">
              <Button variant="destructive" className="h-11" onClick={cancel} disabled={cancelling}>
                {cancelling && <Loader2 className="animate-spin" />}Да, отмени
              </Button>
              <Button variant="ghost" className="h-11" onClick={() => setConfirm(false)} disabled={cancelling}>Не</Button>
            </span>
          )}
        </div>
      )}
      {(error || cancelError) && <p className="mt-2 text-sm text-red-700 sm:ml-14" role="alert">{error || cancelError}</p>}
      <RecordingList recordings={m.recordings} canHide={canHide ?? canManage} openId={recId} />
    </li>
  )
}
