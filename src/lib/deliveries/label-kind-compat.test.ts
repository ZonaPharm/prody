import { describe, expect, it } from 'vitest'
import { missingLabelKind, selectWithLabelKind, setProductsLabelKind, withoutLabelKind } from './label-kind-compat'

describe('before the label_kind migration', () => {
  it('recognises the missing column, and only that', () => {
    expect(missingLabelKind({ code: '42703', message: 'column products_1.label_kind does not exist' })).toBe(true)
    expect(missingLabelKind({ code: 'PGRST204', message: "Could not find the 'label_kind' column of 'products' in the schema cache" })).toBe(true)
    expect(missingLabelKind({ code: '42703', message: 'column products.foo does not exist' })).toBe(false)
    expect(missingLabelKind({ code: '23505', message: 'label_kind' })).toBe(false)
    expect(missingLabelKind(null)).toBe(false)
  })

  it('drops the column from a list, embedded or not', () => {
    expect(withoutLabelKind('id, name, needs_label, label_kind, quantity_on_hand')).toBe('id, name, needs_label, quantity_on_hand')
    expect(withoutLabelKind('product:products(name, needs_label, label_kind, images:product_images(url))')).toBe('product:products(name, needs_label, images:product_images(url))')
    expect(withoutLabelKind('label_kind, id')).toBe('id')
  })

  it('reads again without the column only when it is missing', async () => {
    const seen: string[] = []
    const res = await selectWithLabelKind('id, label_kind', async cols => {
      seen.push(cols)
      return cols.includes('label_kind')
        ? { data: null, error: { code: '42703', message: 'column products.label_kind does not exist' } }
        : { data: [{ id: 1 }], error: null }
    })
    expect(seen).toEqual(['id, label_kind', 'id'])
    expect(res.data).toEqual([{ id: 1 }])

    const once: string[] = []
    await selectWithLabelKind('id, label_kind', async cols => { once.push(cols); return { data: [], error: null } })
    expect(once).toEqual(['id, label_kind'])
  })
})

describe('setProductsLabelKind', () => {
  function db(rpcError: unknown) {
    const calls: unknown[] = []
    const q: any = { in: (...a: unknown[]) => { calls.push(['in', ...a]); return q }, neq: (...a: unknown[]) => { calls.push(['neq', ...a]); return Promise.resolve({ error: null }) } }
    return {
      calls,
      rpc: async (fn: string, args: unknown) => { calls.push(['rpc', fn, args]); return { data: 1, error: rpcError } },
      from: (t: string) => ({ update: (row: unknown) => { calls.push(['update', t, row]); return q } }),
    }
  }

  it('signs the change with the user', async () => {
    const d = db(null)
    expect(await setProductsLabelKind(d, 'u1', ['p1'], 'full')).toEqual({ error: null })
    expect(d.calls).toEqual([['rpc', 'set_products_label_kind', { p_user: 'u1', p_product_ids: ['p1'], p_kind: 'full' }]])
  })

  it('before the migration: a plain update', async () => {
    const d = db({ code: 'PGRST202', message: 'Could not find the function public.set_products_label_kind in the schema cache' })
    expect(await setProductsLabelKind(d, 'u1', ['p1'], 'price')).toEqual({ error: null })
    expect(d.calls.slice(1)).toEqual([['update', 'products', { label_kind: 'price' }], ['in', 'id', ['p1']], ['neq', 'label_kind', 'price']])
  })

  it('any other error is returned, nothing else written', async () => {
    const err = { code: 'P0001', message: 'Непознат потребител' }
    const d = db(err)
    expect(await setProductsLabelKind(d, 'u1', ['p1'], 'none')).toEqual({ error: err })
    expect(d.calls).toHaveLength(1)
    expect(await setProductsLabelKind(db(null), 'u1', [], 'none')).toEqual({ error: null })
  })
})
