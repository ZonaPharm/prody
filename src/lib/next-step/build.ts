/**
 * The words of „Какво следва“ for every step. Pure: the server reads the state
 * after the step (src/lib/next-step/load.ts) or a screen passes what it knows,
 * and these say who does what next. The order of the goods' path is the same
 * as on Задачи (src/lib/deliveries/tasks.ts):
 *
 *   доставка → получаване в Офис → етикети → курс → опаковане →
 *   шофьор / куриер → магазинът приема
 *
 * Stock is sellable in a store as soon as the trip leaves (Владимир's rule), so
 * the store's acceptance is a check, not the moment the goods arrive in stock.
 */

import { CARRIER_NAME, isCarrier } from '@/lib/deliveries/carriers'
import { formatDeliveryNumber, formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import { listText, unitsText, whenText } from '@/lib/deliveries/notify-text'
import type { TripDetail } from '@/lib/deliveries/work'
import type { NextLine, NextStepInfo } from './types'

/** Who looks: decides which of the next steps are theirs. */
export type NextViewer = {
  id?: string
  admin: boolean
  office: boolean
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** Parts joined with „;“, ending with one full stop („24 бр.“ keeps its own). */
function sentence(parts: string[]): string {
  const s = parts.filter(Boolean).join('; ')
  return s.endsWith('.') ? s : `${s}.`
}

function storesWho(stores: string[]): string {
  return stores.length ? `Продавачите в ${listText(stores)}` : 'Магазините'
}

const ACCEPT = 'приемат пратката в „Пратки“: отметка ред по ред'

// ---------------------------------------------------------------------------
// Deliveries: saved / received in Офис
// ---------------------------------------------------------------------------

export type DeliverySnap = {
  id: string
  number: number | null
  units: number
  received: number
  /** Received units still without a label (needs_label products only). */
  toLabel: number
  /** Stores (not Офис) with units planned and not yet sent. */
  stores: string[]
  cancelled?: boolean
}

export function afterDelivery(d: DeliverySnap, v: NextViewer): NextStepInfo {
  const num = formatDeliveryNumber(d.number)
  const left = Math.max(0, d.units - d.received)
  const next: NextLine[] = []
  let expected: string | null = null
  let action: NextStepInfo['action'] = null

  if (left > 0) {
    next.push({ who: 'Администратор', what: `получава останалите ${unitsText(left)}, когато пристигнат`, you: v.admin })
    if (v.admin) {
      expected = `Когато пристигнат останалите ${unitsText(left)}, отметнете ги в „Получаване“.`
      action = { label: 'Получи останалите', href: `/deliveries/${d.id}/receive` }
    }
  }
  if (d.toLabel > 0) {
    next.push({ who: 'Офис', what: `слага етикети на ${unitsText(d.toLabel)} („Етикетиране“)`, you: v.office })
    if (!expected && v.office) {
      expected = 'Сложете етикетите, отметнете „С етикет“ и подпишете. Печатът е по избор.'
      action = { label: 'Към етикетирането', href: `/deliveries/labels?delivery=${d.id}` }
    }
  }
  if (d.stores.length > 0) {
    next.push(
      { who: 'Офис', what: `прави курс до ${listText(d.stores)} и опакова пратките` },
      { who: 'Шофьор или куриер', what: 'носи кашоните до магазините' },
      { who: storesWho(d.stores), what: ACCEPT },
    )
  } else if (left === 0) {
    next.push({ who: 'Офис', what: 'стоката остава в Офис; магазините я виждат и могат да я заявят' })
  }

  return {
    kind: 'delivery-saved',
    related: ['receive', `label-${d.id}`, 'trip'],
    title: `Доставка ${num} е записана`,
    done: d.received >= d.units
      ? `Всичко (${unitsText(d.units)}) е получено в Офис.`
      : `Получени в Офис: ${d.received} от ${unitsText(d.units)}`,
    next,
    expected,
    action,
  }
}

// ---------------------------------------------------------------------------
// Labelling
// ---------------------------------------------------------------------------

export type LabelledSnap = {
  labelled: number
  /** Of them, ready for the stores. */
  ready: number
  /** Problems sent to the admins with this signature. */
  signals: number
  /** Units still waiting for a label in Офис (all deliveries). */
  leftToLabel: number
  /** The first delivery still to label, for the button. */
  nextDeliveryId: string | null
  /** Stores with labelled stock on no trip yet. */
  readyStores: { name: string; units: number }[]
}

export function afterLabelling(s: LabelledSnap, v: NextViewer): NextStepInfo {
  const next: NextLine[] = []
  let expected: string | null = null
  let action: NextStepInfo['action'] = null
  const stores = s.readyStores.map(r => r.name)

  if (s.signals > 0) {
    next.push({ who: 'Администратор', what: `решава ${plural(s.signals, 'сигнал', 'сигнала')} в „Проблеми“`, you: v.admin })
  }
  if (s.leftToLabel > 0) {
    next.push({ who: 'Офис', what: `още ${unitsText(s.leftToLabel)} чакат етикет`, you: v.office })
    expected = 'Продължете със следващите етикети.'
    action = {
      label: 'Следващите етикети',
      href: s.nextDeliveryId ? `/deliveries/labels?delivery=${s.nextDeliveryId}` : '/deliveries/labels',
    }
  }
  if (stores.length > 0) {
    next.push(
      { who: 'Офис', what: `прави курс до ${listText(stores)}: избира шофьор (или куриер) и ден`, you: true },
      { who: 'Офис', what: 'опакова пратките' },
      { who: 'Шофьор или куриер', what: 'носи кашоните до магазините' },
      { who: storesWho(stores), what: ACCEPT },
    )
    if (!expected) {
      expected = `Направете курс до ${listText(stores)}.`
      action = { label: 'Нов курс', href: '/deliveries/trips' }
    }
  } else if (s.leftToLabel === 0 && s.signals === 0) {
    next.push({ who: 'Офис', what: 'етикетираната стока остава в Офис, докато не се разпредели към магазин' })
  }

  return {
    kind: 'labelled',
    related: ['label-', 'trip'],
    title: 'Етикетирането е записано',
    done: sentence([
      `С етикет: ${unitsText(s.labelled)}`,
      s.ready ? `${unitsText(s.ready)} са готови за магазините` : '',
      s.signals ? `${plural(s.signals, 'сигнал отиде', 'сигнала отидоха')} към администраторите` : '',
    ]),
    next,
    expected,
    action,
  }
}

// ---------------------------------------------------------------------------
// Trips: made, packed, sent, handed to a courier
// ---------------------------------------------------------------------------

export type TripSnap = {
  id: string
  number: number
  status: 'open' | 'departed' | 'completed' | 'cancelled'
  carrier: string | null
  /** Open: the chosen driver; departed: who signed. */
  driver: string | null
  /** „утре, 9:00“, or null without a day. */
  when: string | null
  /** Stores of the shipments not cancelled. */
  stores: string[]
  /** Shipments still to pack. */
  toPack: { id: string; store: string }[]
  /** Shipments without a waybill (courier trips). */
  withoutWaybill: number
  handover: { mode: 'dropoff' | 'pickup' | null; person: string | null; personId: string | null; when: string | null; office: string | null }
}

/** A trip as read on its page, in the few words the next steps need. */
export function tripSnap(t: TripDetail, today: string): TripSnap {
  const live = t.shipments.filter(s => s.status !== 'cancelled')
  const h = t.handover
  const hours = h.from && h.to ? `${h.from}–${h.to}` : h.from ?? ''
  return {
    id: t.id,
    number: t.number,
    status: t.status as TripSnap['status'],
    carrier: t.carrier,
    driver: t.status === 'open' ? t.planned_driver : t.driver ?? t.planned_driver,
    when: t.planned_date ? whenText(t.planned_date, t.planned_time, today) : null,
    stores: live.map(s => s.store_name),
    toPack: live.filter(s => s.status === 'packing').map(s => ({ id: s.id, store: s.store_name })),
    withoutWaybill: live.filter(s => !s.waybill_number).length,
    handover: {
      mode: h.mode,
      person: h.person,
      personId: h.person_id,
      when: h.date ? [whenText(h.date, null, today), hours].filter(Boolean).join(', ') : hours || null,
      office: h.office,
    },
  }
}

function tripLines(t: TripSnap, v: NextViewer): NextLine[] {
  const out: NextLine[] = []
  const courier = isCarrier(t.carrier) ? CARRIER_NAME[t.carrier] : null
  const stores = listText(t.stores)
  if (t.status === 'open') {
    if (t.toPack.length === 1) out.push({ who: 'Офис', what: `опакова пратката за ${t.toPack[0].store}`, you: v.office || v.admin })
    else if (t.toPack.length > 1) out.push({ who: 'Офис', what: `опакова ${t.toPack.length} пратки (${listText(t.toPack.map(s => s.store))})`, you: v.office || v.admin })
    if (courier) {
      if (t.withoutWaybill > 0) out.push({ who: 'Офис', what: `въвежда ${plural(t.withoutWaybill, 'товарителница', 'товарителници')}` })
      const h = t.handover
      const by = h.person ?? 'Офис'
      const mine = !!v.id && h.personId === v.id
      const when = h.when ? ` (${h.when})` : ''
      out.push(h.mode === 'pickup'
        ? { who: by, what: `дава кашоните на ${courier}, когато дойде в Офис${when}, и натиска „Предадох на куриера“`, you: mine }
        : h.mode === 'dropoff'
          ? { who: by, what: `занася кашоните в ${h.office ? `офис ${h.office}` : `офис на ${courier}`}${when} и натиска „Предадох на куриера“`, you: mine }
          : { who: 'Офис', what: `предава кашоните на ${courier} и натиска „Предадох на куриера“` })
      out.push({ who: courier, what: `носи пратките до ${stores || 'магазините'}` })
    } else {
      out.push({
        who: t.driver ? `${t.driver} (шофьор)` : 'Шофьор (още не е избран)',
        what: `подписва с паролата си, взема кашоните и тръгва${t.when ? ` ${t.when}` : ''}`,
      })
    }
  } else if (t.status === 'departed') {
    out.push(courier
      ? { who: courier, what: `носи пратките до ${stores || 'магазините'}` }
      : { who: t.driver ? `${t.driver} (шофьор)` : 'Шофьорът', what: `носи кашоните до ${stores || 'магазините'}` })
  }
  if (t.status === 'open' || t.status === 'departed') out.push({ who: storesWho(t.stores), what: ACCEPT })
  return out
}

/** What the Офис person on this trip is to do now, and the button. */
function tripExpected(t: TripSnap, v: NextViewer): Pick<NextStepInfo, 'expected' | 'action'> {
  if (t.status !== 'open') return { expected: null, action: null }
  const courier = isCarrier(t.carrier) ? CARRIER_NAME[t.carrier] : null
  const tripHref = `/deliveries/trips/${t.id}`
  if (t.toPack.length > 0) {
    return {
      expected: t.toPack.length === 1
        ? `Опаковайте пратката за ${t.toPack[0].store}: отметка ред по ред, брой кашони и подпис.`
        : `Опаковайте следващата пратка (за ${t.toPack[0].store}): отметка ред по ред, брой кашони и подпис.`,
      action: { label: 'Опаковай', href: `/deliveries/shipments/${t.toPack[0].id}/pack` },
    }
  }
  if (courier) {
    if (t.withoutWaybill > 0) return { expected: 'Въведете товарителниците в курса.', action: { label: 'Към курса', href: tripHref } }
    const mine = !t.handover.personId || t.handover.personId === v.id
    return mine
      ? { expected: `Предайте кашоните на ${courier} и натиснете „Предадох на куриера“ в курса.`, action: { label: 'Към курса', href: tripHref } }
      : { expected: null, action: null }
  }
  if (!t.driver) return { expected: 'Изберете шофьор и ден в курса, за да знае кой кара.', action: { label: 'Избери шофьор', href: tripHref } }
  return {
    expected: `Когато ${t.driver} дойде за кашоните, нека подпише с паролата си в курса („Шофьорът подписва и тръгва“).`,
    action: { label: 'Към курса', href: tripHref },
  }
}

export type TripStep = 'trip-created' | 'packed' | 'trip-sent' | 'handover-set'

export function afterTrip(step: TripStep, t: TripSnap, v: NextViewer, opts: { packedStore?: string | null } = {}): NextStepInfo {
  const num = formatTripNumber(t.number)
  const courier = isCarrier(t.carrier) ? CARRIER_NAME[t.carrier] : null
  const title = step === 'trip-created'
    ? `Курс ${num} е създаден`
    : step === 'packed'
      ? `Пратката${opts.packedStore ? ` за ${opts.packedStore}` : ''} е опакована`
      : step === 'handover-set'
        ? 'Предаването на куриера е записано'
        : courier ? `Курс ${num} е предаден на ${courier}` : `Курс ${num} тръгна`
  const done = step === 'trip-sent'
    ? `Стоката вече се продава в ${listText(t.stores) || 'магазините'}.`
    : step === 'packed' && t.toPack.length === 0 && t.status === 'open'
      ? `Всички пратки в курс ${num} са опаковани.`
      : undefined
  return {
    kind: step,
    related: ['trip', `plan-${t.id}`, `pack-${t.id}`, `send-${t.id}`, `handover-${t.id}`, `drive-${t.id}`, `pool-${t.id}`],
    title,
    done,
    next: tripLines(t, v),
    ...tripExpected(t, v),
  }
}

// ---------------------------------------------------------------------------
// The store: accepted, took something from the courier
// ---------------------------------------------------------------------------

export type AcceptedSnap = {
  id: string
  number: number
  /** Lines where the store counted other than sent, or marked a problem. */
  differences: number
  /** Still to take from the courier with this shipment („Вземи от куриера“). */
  collect: { note: string; carrier: string | null } | null
  /** Other shipments to this store still to accept. */
  otherWaiting: { id: string; number: number }[]
}

export function afterAccepted(s: AcceptedSnap): NextStepInfo {
  const next: NextLine[] = []
  let expected: string | null = null
  let action: NextStepInfo['action'] = null
  if (s.differences > 0) {
    next.push({ who: 'Администратор', what: `проверява ${plural(s.differences, 'разлика', 'разлики')} и решава в „Проблеми“; може да ви потърси` })
  }
  if (s.collect) {
    const courier = isCarrier(s.collect.carrier) ? CARRIER_NAME[s.collect.carrier] : 'куриера'
    expected = `Вземете от ${courier}: ${s.collect.note}. После натиснете „Взех го“ в пратката.`
    action = { label: 'Към пратката', href: `/my-shipments/${s.id}` }
  } else if (s.otherWaiting.length > 0) {
    const o = s.otherWaiting[0]
    expected = s.otherWaiting.length === 1
      ? `Чака ви още една пратка: ${formatShipmentNumber(o.number)}.`
      : `Чакат ви още ${s.otherWaiting.length} пратки.`
    action = { label: s.otherWaiting.length === 1 ? 'Приеми я' : 'Към пратките', href: s.otherWaiting.length === 1 ? `/my-shipments/${o.id}` : '/my-shipments' }
  }
  return {
    kind: 'store-accepted',
    related: [`accept-${s.id}`, `collect-${s.id}`],
    title: `Пратка ${formatShipmentNumber(s.number)} е приета`,
    done: 'Стоката е във вашата наличност.',
    next,
    expected,
    action,
  }
}

export function afterCollected(s: { id: string; number: number; accepted: boolean }): NextStepInfo {
  return {
    kind: 'collected',
    related: [`accept-${s.id}`, `collect-${s.id}`],
    title: 'Отбелязано: взехте го от куриера',
    next: [],
    // The checklist to accept it is on the same screen, under this.
    expected: s.accepted ? null : `Приемете пратка ${formatShipmentNumber(s.number)} отдолу: отметка ред по ред и подпис.`,
    action: null,
  }
}

// ---------------------------------------------------------------------------
// Steps whose next part the screen already knows (no reading needed)
// ---------------------------------------------------------------------------

/** A store asked Офис for goods („Заявки“). */
export function afterRequest(r: { products: number; units: number }): NextStepInfo {
  return {
    kind: 'request-sent',
    title: 'Заявката е изпратена',
    done: `${plural(r.products, 'продукт', 'продукта')}, ${unitsText(r.units)}`,
    next: [
      { who: 'Администратор', what: 'я преглежда и одобрява или отказва' },
      { who: 'Офис', what: 'опакова одобреното и го праща към вас' },
      { who: 'Вие', what: 'когато пристигне, приемате го ред по ред', you: true },
    ],
    expected: null,
    note: 'Не правете нова заявка за същите продукти: тази вече е при администратора. Докъде е, виждате в „Заявки“.',
  }
}

/** An order went to the supplier (by e-mail, or the admin ordered by phone). */
export function afterOrderSent(o: { supplier: string; emailed: boolean }): NextStepInfo {
  return {
    kind: 'order-sent',
    title: o.emailed ? 'Поръчката е изпратена' : 'Поръчката е записана',
    done: o.emailed ? `${o.supplier} я получи по имейл.` : `Отбелязано е, че сте поръчали от ${o.supplier} сами.`,
    next: [
      { who: o.supplier, what: 'праща стоката' },
      { who: 'Администратор', what: 'натиска „Пристигна“ в поръчката и записва доставката', you: true },
      { who: 'Офис', what: 'слага етикетите и праща към магазините по разпределението' },
    ],
    expected: 'Когато стоката пристигне, отворете поръчката и натиснете „Пристигна“.',
  }
}

/** The CEO gave someone a task by hand („Нова задача“). */
export function afterTaskGiven(t: { person: string; due: string | null }): NextStepInfo {
  return {
    kind: 'task-given',
    title: `Задачата е дадена на ${t.person}`,
    next: [
      { who: t.person, what: `я вижда в „Задачи“ и в лентата „Чака те“; напомняне всяка сутрин в 7:00${t.due ? `, срок ${t.due}` : ''}` },
      { who: t.person, what: 'натиска „Готово“, когато я свърши' },
      { who: 'Вие', what: 'я виждате като свършена в „Табло по хора“', you: true },
    ],
    expected: null,
  }
}

/** A person finished a task the CEO gave them. */
export function afterTaskDone(t: { from: string | null }): NextStepInfo {
  return {
    kind: 'task-done',
    title: 'Задачата е отбелязана като свършена',
    next: [{ who: t.from ?? 'CEO', what: 'вижда, че е свършена' }],
    expected: null,
  }
}

/** „Поемам“: a task on one's own name. */
export function afterClaim(t: { title: string; href: string | null; cta: string | null }): NextStepInfo {
  return {
    kind: 'claimed',
    title: 'Задачата е на ваше име',
    done: t.title,
    next: [{ who: 'Колегите', what: 'виждат, че вие я правите, и не я пипат' }],
    expected: 'Свършете я. Ако не можете, натиснете „Пусни“, за да я поеме друг.',
    action: t.href ? { label: t.cta || 'Отвори', href: t.href } : null,
  }
}

/** A person asked for leave (or the CEO entered it for someone). */
export function afterLeaveAsked(l: { forOther: string | null; byCeo: boolean }): NextStepInfo {
  if (l.byCeo) {
    return {
      kind: 'leave-asked',
      title: l.forOther ? `Отпуската на ${l.forOther} е записана` : 'Отпуската е записана',
      next: [{ who: l.forOther ?? 'Вие', what: 'я вижда в „Отпуски“ и в календара' }],
      expected: null,
    }
  }
  return {
    kind: 'leave-asked',
    title: 'Молбата за отпуска е изпратена',
    next: [
      { who: 'CEO', what: 'одобрява или отказва и избира кой ви замества' },
      { who: 'Вие', what: 'виждате отговора в „Задачи“', you: true },
    ],
    expected: null,
    note: 'Ако плановете ви се променят, можете да я откажете от „Отпуски“, докато не е започнала.',
  }
}

/** The CEO answered a leave request. */
export function afterLeaveAnswered(l: { approved: boolean; person: string; substitute: string | null }): NextStepInfo {
  const next: NextLine[] = [{ who: l.person, what: `вижда в „Задачи“, че е ${l.approved ? 'одобрена' : 'отказана'}` }]
  if (l.approved && l.substitute) next.push({ who: l.substitute, what: `вижда в „Задачи“, че замества ${l.person} (от 30 дни преди нея)` })
  return {
    kind: 'leave-answered',
    title: l.approved ? 'Отпуската е одобрена' : 'Отпуската е отказана',
    next,
    expected: null,
  }
}

// ---------------------------------------------------------------------------
// Incoming documents by e-mail („Документи“, only the CEO)
// ---------------------------------------------------------------------------

const orderNo = (n: number) => `ПР-${String(n).padStart(6, '0')}`

/** A document became a delivery draft (and maybe a new order ПР first). */
export function afterInboxDelivery(d: { deliveryId: string; supplier: string; orderNumber: number | null; madeOrder: boolean; lines: number; units: number }): NextStepInfo {
  const order = d.orderNumber != null ? orderNo(d.orderNumber) : null
  return {
    kind: 'inbox-delivery',
    related: ['inbox-docs', 'receive'],
    title: 'Черновата на доставката е готова',
    done: sentence([
      d.madeOrder && order ? `Prody направи поръчка ${order} към ${d.supplier} по документа` : order ? `По поръчка ${order} към ${d.supplier}` : `От ${d.supplier}`,
      `${plural(d.lines, 'ред', 'реда')}, ${unitsText(d.units)}; наличностите още не са променени`,
    ]),
    next: [
      { who: 'Вие', what: 'проверявате разпределението и натискате „Запиши и приеми“', you: true },
      { who: 'Офис', what: 'слага етикетите, където трябват' },
      { who: 'Офис', what: 'прави курс и праща към магазините по разпределението' },
    ],
    expected: 'Проверете бройките и разпределението по обекти и натиснете „Запиши и приеми“. Чак тогава стоката влиза в Офис.',
    action: { label: 'Към доставката', href: `/deliveries/${d.deliveryId}` },
  }
}

/** An outgoing document: goods written out to a client (from Офис or an external storage). */
export function afterInboxDispatch(d: { number: number; client: string; store: string; office: string | null; fromOffice: boolean; units: number; topup: number }): NextStepInfo {
  const num = `И-${String(d.number).padStart(6, '0')}`
  const next: NextLine[] = []
  if (d.topup > 0) {
    next.push({ who: d.office ?? 'Офис', what: `занася физически ${unitsText(d.topup)} до ${d.store} (в Prody вече са прехвърлени)` })
  }
  next.push({ who: d.fromOffice ? (d.office ?? 'Офис') : d.store, what: `предава ${unitsText(d.units)} на ${d.client}` })
  return {
    kind: 'inbox-dispatch',
    related: ['inbox-docs'],
    title: `Изписано към ${d.client}`,
    done: sentence([
      `${num}: ${unitsText(d.units)} излязоха от ${d.store}`,
      d.topup > 0 ? `първо ${unitsText(d.topup)} бяха прехвърлени от ${d.office ?? 'Офис'}` : '',
      'това не е продажба и не влиза в оборота на касите',
    ]),
    next,
    expected: d.topup > 0 ? `Кажете на ${d.office ?? 'Офиса'} да занесе ${unitsText(d.topup)} до ${d.store}.` : null,
    note: 'Ако нещо не е излязло, изписването се отменя в „Доставки“ → „Към клиент“: стоката се връща в същите партиди.',
  }
}

/** The CEO marked a document paid or not paid. */
export function afterInboxPaid(p: { paid: boolean; docNumber: string | null }): NextStepInfo {
  return {
    kind: 'inbox-paid',
    title: p.paid ? 'Отбелязано като платено' : 'Отбелязано като неплатено',
    done: p.docNumber ? `Документ № ${p.docNumber}.` : undefined,
    next: [{ who: 'Вие', what: p.paid ? 'го виждате като платено в „Развитие“ → Продажби → „Оборот по документи“' : 'го виждате в „Неплатени“ в „Развитие“ → Продажби → „Оборот по документи“', you: true }],
    expected: null,
    note: 'Плащането вижда само CEO.',
  }
}
