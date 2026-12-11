import { describe, expect, it } from 'vitest'
import type { Task } from '@/lib/deliveries/tasks'
import { isMine, shortCta, waitingFor, type Viewer } from './waiting'

const card = (over: Partial<Task>): Task => ({
  key: 'k', tone: 'do', icon: 'package', label: 'Пратка', title: 'Приеми П-000041', href: '/my-shipments/1', cta: 'Приеми пратката',
  ...over,
})

const seller: Viewer = { id: 'tanya', admin: false, office: false, ceo: false }
const office: Viewer = { id: 'nasi', admin: false, office: true, ceo: false }
const adminOnly: Viewer = { id: 'vlad', admin: true, office: false, ceo: false }
const adminOffice: Viewer = { id: 'desi', admin: true, office: true, ceo: false }
const ceo: Viewer = { id: 'mira', admin: true, office: true, ceo: true }

describe('isMine', () => {
  it('„Идва“ cards wait for nobody', () => {
    expect(isMine(card({ tone: 'coming' }), seller)).toBe(false)
  })

  it('a taken card is only for who has it', () => {
    const t = card({ claim: { kind: 'store', ref: 's1', by: 'maria', byName: 'Мариа', auto: 'today' } })
    expect(isMine(t, seller)).toBe(false)
    expect(isMine(t, { ...seller, id: 'maria' })).toBe(true)
    const label = card({ key: 'label-d1', claim: { kind: 'label', ref: 'd1', by: 'mira', byName: 'Мира' } })
    expect(isMine(label, ceo)).toBe(true)
    expect(isMine(label, office)).toBe(false)
  })

  it('a store acceptance nobody has: the whole store', () => {
    expect(isMine(card({ claim: { kind: 'store', ref: 's1', by: null } }), seller)).toBe(true)
  })

  it('labelling and packing not taken: Офис, not an admin without Офис, not the CEO', () => {
    for (const kind of ['label', 'pack'] as const) {
      const t = card({ key: `${kind}-x`, claim: { kind, ref: 'x', by: null } })
      expect(isMine(t, office)).toBe(true)
      expect(isMine(t, adminOffice)).toBe(true)
      expect(isMine(t, adminOnly)).toBe(false)
      expect(isMine(t, ceo)).toBe(false)
    }
  })

  it('a problem not taken: admins, not Офис, not the CEO', () => {
    const t = card({ tone: 'problem', claim: { kind: 'problem', ref: 'p', by: null } })
    expect(isMine(t, adminOnly)).toBe(true)
    expect(isMine(t, office)).toBe(false)
    expect(isMine(t, ceo)).toBe(false)
  })

  it('the CEO: the team pipeline is not hers, her own cards are', () => {
    for (const key of ['problems', 'receive', 'trip', 'plan-1', 'send-1', 'order-check-1', 'collect-1']) {
      expect(isMine(card({ key }), ceo)).toBe(false)
      expect(isMine(card({ key }), adminOnly)).toBe(true)
    }
    for (const key of ['manual-1', 'leave-ask-1', 'meeting:1', 'drive-1', 'handover-1']) {
      expect(isMine(card({ key }), ceo)).toBe(true)
    }
  })
})

describe('waitingFor', () => {
  it('counts only own cards and puts the most urgent on top', () => {
    const w = waitingFor([
      card({ key: 'a', title: 'обикновена' }),
      card({ key: 'b', tone: 'coming', title: 'идва' }),
      card({ key: 'c', tone: 'late', title: 'закъсняла', overdue: 'След срока с 5 ч.' }),
      card({ key: 'd', claim: { kind: 'store', ref: 'z', by: 'other' } }),
    ], 3, seller)
    expect(w.count).toBe(2)
    expect(w.unread).toBe(3)
    expect(w.top).toMatchObject({ key: 'c', tone: 'late', title: 'закъсняла', when: 'След срока с 5 ч.' })
  })

  it('nothing waits: no top, unread still told', () => {
    expect(waitingFor([], 2, seller)).toEqual({ count: 0, top: null, unread: 2 })
    expect(waitingFor([], -1, seller).unread).toBe(0)
  })

  it('a card without a button still shows', () => {
    const w = waitingFor([card({ href: undefined, cta: undefined, when: 'утре, 9:00' })], 0, seller)
    expect(w.top).toMatchObject({ href: null, cta: null, when: 'утре, 9:00' })
  })
})

describe('shortCta', () => {
  it('keeps the action word, else „Отвори“', () => {
    expect(shortCta('Приеми пратката')).toBe('Приеми')
    expect(shortCta('Опаковай')).toBe('Опаковай')
    expect(shortCta('Етикетиране')).toBe('Етикетиране')
    expect(shortCta('Към проблемите')).toBe('Отвори')
    expect(shortCta('Нов курс')).toBe('Отвори')
    expect(shortCta('Одобри или откажи')).toBe('Отвори')
    expect(shortCta(null)).toBe('Отвори')
  })
})
