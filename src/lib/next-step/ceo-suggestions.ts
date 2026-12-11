/**
 * „Какво следва“ for the CEO's suggestions and the „Вземане“ that follows an
 * approved move (lib/ceo/suggestions.ts, lib/pickups/pickups.ts). Pure: the
 * screens pass what they already know.
 *
 *   approve order → draft ПР → someone checks and sends it (or „Поръчах я сам“)
 *   approve move  → A sets aside → driver takes to Офис → Офис: into a shipment
 *                   for B (together or separately) → pack, send → B accepts
 */

import { formatTripNumber } from '@/lib/deliveries/format'
import { unitsText, whenText } from '@/lib/deliveries/notify-text'
import { formatOrderNumber } from '@/lib/supplier-orders/format'
import { formatPickupNumber } from '@/lib/pickups/pickups'
import type { NextLine, NextStepInfo } from './types'

/** „в Бургас“, „във Варна“. */
const inPlace = (name: string) => `${/^[ВвФф]/.test(name) ? 'във' : 'в'} ${name}`

const ACCEPT = 'приемат пратката в „Пратки“: отметка ред по ред'

/** The CEO approved a reorder: a draft ПР exists now, nothing is sent yet. */
export function afterSuggestedOrder(o: { supplier: string; orderId: string | null; number: number | null; units: number }): NextStepInfo {
  const num = formatOrderNumber(o.number)
  return {
    kind: 'ceo-order-approved',
    title: `Черновата ${num || 'на поръчката'} е готова`,
    done: `${o.supplier}: ${unitsText(o.units)}, с разпределение по обекти. Още нищо не е изпратено.`,
    next: [
      { who: 'Вие или администратор', what: 'отваря черновата, проверява бройките и цените', you: true },
      { who: 'Вие или администратор', what: 'изпраща я по имейл или натиска „Поръчах я сам“ (Temu и др.)', you: true },
      { who: 'Администратор', what: 'натиска „Пристигна“, когато стоката дойде' },
      { who: 'Офис', what: 'слага етикетите и праща към магазините по разпределението' },
    ],
    expected: 'Отворете черновата и я изпратете, когато е наред. Можете и да я оставите на администратор.',
    action: o.orderId ? { label: 'Отвори черновата', href: `/deliveries/orders/${o.orderId}` } : null,
  }
}

export type PickupSnap = {
  id: string
  number: number | null
  from: string
  to: string
  units: number
  driver: string | null
  date: string | null
  tripNumber?: number | null
}

/** Keys of the pickup's own „Задачи“ cards (lib/pickups/pickups.ts pickupTasks). */
const pickupKeys = (id: string) => ['aside', 'plan', 'take', 'ship'].map(k => `pickup-${k}-${id}`)

function pickupWho(p: PickupSnap, today: string): string {
  if (!p.driver) return 'Шофьорът'
  return p.date ? `${p.driver} (${whenText(p.date, null, today)})` : p.driver
}

/** What comes after the goods are with Офис: shipment, send, B accepts. */
function fromOffice(p: PickupSnap): NextLine[] {
  return [
    { who: 'Офис', what: `слага ги в пратка за ${p.to}: заедно с пратка, която и без това отива там, или отделно` },
    { who: 'Офис', what: 'опакова и изпраща курса' },
    { who: `Продавачите ${inPlace(p.to)}`, what: ACCEPT },
  ]
}

/** The CEO approved a move between stores: a „Вземане“ exists now. */
export function afterPickupApproved(p: PickupSnap, today: string): NextStepInfo {
  const num = formatPickupNumber(p.number)
  return {
    kind: 'ceo-move-approved',
    title: `Вземане ${num} е одобрено`,
    done: `${p.from} → ${p.to}: ${unitsText(p.units)}. Още нищо не е мръднало.`,
    next: [
      { who: `Продавачите ${inPlace(p.from)}`, what: 'отделят стоката и натискат „Отделих ги“' },
      p.driver
        ? { who: pickupWho(p, today), what: `взима я от ${p.from} и натиска „Взех ги“: тогава бройките минават в Офис` }
        : { who: 'Офис', what: 'избира шофьор и ден („Кой и кога ще вземе“)' },
      ...(p.driver ? [] : [{ who: 'Шофьорът', what: `взима я от ${p.from} и натиска „Взех ги“` }]),
      ...fromOffice(p),
    ],
    expected: null,
    action: { label: 'Проследи вземането', href: `/deliveries/pickups/${p.id}` },
    related: pickupKeys(p.id),
  }
}

export type PickupStep = 'set_aside' | 'plan' | 'picked' | 'ship' | 'cancel'

/**
 * One step of a „Вземане“ is done (pickup page). `office`: the person works
 * with deliveries (they do the Офис steps). `together`: on ship, it went into
 * a shipment that already went to B.
 */
export function afterPickupStep(step: PickupStep, p: PickupSnap, today: string, o: { office: boolean; together?: boolean } = { office: false }): NextStepInfo {
  const num = formatPickupNumber(p.number)
  switch (step) {
    case 'set_aside':
      return {
        kind: 'pickup-set-aside',
        title: 'Отбелязано: стоката е отделена',
        done: `${unitsText(p.units)} за ${p.to} стоят настрана. Не ги продавайте.`,
        next: [
          p.driver
            ? { who: pickupWho(p, today), what: `идва да ги вземе и натиска „Взех ги“` }
            : { who: 'Офис', what: 'избира шофьор и ден, после шофьорът идва да ги вземе' },
          ...fromOffice(p),
        ],
        expected: 'Дайте ги на шофьора, когато дойде. Друго от вас не се иска.',
        related: pickupKeys(p.id),
      }
    case 'plan':
      return {
        kind: 'pickup-planned',
        title: 'Шофьорът и денят са записани',
        done: `${num}: взима ${pickupWho(p, today)}${p.tripNumber ? `, с курс ${formatTripNumber(p.tripNumber)}` : ''}.`,
        next: [
          { who: `Продавачите ${inPlace(p.from)}`, what: 'отделят стоката, ако още не са' },
          { who: pickupWho(p, today), what: `взима я и натиска „Взех ги“: бройките минават в Офис` },
          ...fromOffice(p),
        ],
        expected: null,
        related: pickupKeys(p.id),
      }
    case 'picked':
      return {
        kind: 'pickup-picked',
        title: 'Взето: бройките вече са в Офис',
        done: `${unitsText(p.units)} минаха от ${p.from} в Офис.`,
        next: [
          { who: 'Вие', what: 'занасяте стоката в Офис', you: true },
          ...fromOffice(p).map(l => (l.who === 'Офис' ? { ...l, you: o.office } : l)),
        ],
        expected: o.office
          ? `Занесете ги в Офис и ги сложете в пратка за ${p.to}: бутонът е на тази страница.`
          : 'Занесете ги в Офис. Оттам Офис ги праща нататък.',
        related: pickupKeys(p.id),
      }
    case 'ship':
      return {
        kind: 'pickup-shipped',
        title: o.together ? `Сложено в пратката за ${p.to}` : `Направен е нов курс за ${p.to}`,
        done: o.together
          ? `${unitsText(p.units)} са в пратката, която и без това отива ${inPlace(p.to)}.`
          : `${unitsText(p.units)} са в нова пратка за ${p.to}.`,
        next: [
          ...(o.together ? [] : [{ who: 'Офис', what: 'избира собствен шофьор или куриер в курса', you: o.office }]),
          { who: 'Офис', what: o.together ? 'опакова пратката наново и изпраща курса' : 'опакова и изпраща курса', you: o.office },
          { who: `Продавачите ${inPlace(p.to)}`, what: ACCEPT },
        ],
        expected: o.office ? 'Опаковайте пратката в курса, после го изпратете.' : null,
        related: pickupKeys(p.id),
      }
    case 'cancel':
      return {
        kind: 'pickup-cancelled',
        title: `Вземане ${num} е отказано`,
        done: `Бройките остават ${inPlace(p.from)}. Нищо не е мръднало.`,
        next: [{ who: `Продавачите ${inPlace(p.from)}`, what: 'продават стоката както досега' }],
        expected: null,
      }
  }
}
