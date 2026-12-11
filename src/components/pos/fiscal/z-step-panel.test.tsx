import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { ZStepPanel } from './z-step-panel'
import type { ZStep } from '@/lib/pos/z-step'

const noop = () => {}
const html = (step: ZStep | null) =>
  renderToStaticMarkup(createElement(ZStepPanel, { step, busy: false, disabled: false, onCount: noop, onRun: noop, onCancel: noop }))

describe('„Z отчет“ in Касов апарат', () => {
  it('offers only „Преброй касата“ before a count', () => {
    const h = html({ phase: 'count', stale: false })
    expect(h).toContain('Първо пребройте касата.')
    expect(h).toContain('data-testid="z-count"')
    expect(h).not.toContain('data-testid="z-run"')
  })

  it('says why a count from earlier is not enough', () => {
    expect(html({ phase: 'count', stale: true })).toContain('След последното броене има продажба')
  })

  it('shows the count result next to „Пусни Z отчет“', () => {
    // 17:00 UTC = 19:00 in Sofia (December)
    const h = html({ phase: 'ready', at: '2026-12-11T17:00:00Z', text: 'Липсват 2,00 €' })
    expect(h).toContain('Касата е преброена в 19:00')
    expect(h).toContain('Липсват 2,00 €')
    expect(h).toContain('data-testid="z-run"')
    expect(h).not.toContain('data-testid="z-count"')
  })

  it('still lets the Z report run without internet, with a warning', () => {
    const h = html({ phase: 'offline' })
    expect(h).toContain('Няма връзка с Prody')
    expect(h).toContain('data-testid="z-run"')
  })
})
