'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { logFromBrowser } from '@/lib/audit-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Check, Loader2, Pencil, Trash2, X } from 'lucide-react'
import { Hint, Meta, Note } from '@/components/ui/text'

interface Category {
  id: string
  name: string
  description: string | null
  parent_id: string | null
  sort_order: number
}

/** What stands in the way of deleting a category: its products and its subcategories. */
type DeleteCheck = { id: string; products: number; children: number }

/**
 * Categories are still the buttons on the till (Панацея, Витамаг…). „Изтрий“
 * used to delete at the first tap, with no question; now it says how many
 * products are in the category and asks first. A category with products or
 * subcategories cannot be deleted (the database refuses it anyway, with an
 * English message), so it says what to do instead.
 */
export function CategoriesManager() {
  const [categories, setCategories] = useState<Category[]>([])
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [nameHint, setNameHint] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [checking, setChecking] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<DeleteCheck | null>(null)

  const fetchCategories = async () => {
    const supabase = createClient()
    const { data } = await supabase
      .from('categories')
      .select('*')
      .order('sort_order')
      .order('name')
    setCategories((data as Category[]) || [])
  }

  useEffect(() => {
    fetchCategories()
  }, [])

  const handleAdd = async () => {
    if (!name.trim()) { setNameHint(true); return }
    setError('')
    setLoading(true)
    const supabase = createClient()
    const { data: created, error: insertError } = await (supabase.from('categories') as any).insert({
      name: name.trim(),
      parent_id: parentId,
    }).select('id').single()
    if (insertError) {
      setError(insertError.message)
      setLoading(false)
      return
    }
    if (created?.id) logFromBrowser('category_created', created.id)
    setName('')
    setParentId(null)
    await fetchCategories()
    setLoading(false)
  }

  const startEdit = (c: Category) => {
    setConfirm(null)
    setEditingId(c.id)
    setEditName(c.name)
  }

  const saveEdit = async (id: string) => {
    if (!editName.trim()) return
    setError('')
    setLoading(true)
    const supabase = createClient()
    const { error: updateError } = await (supabase.from('categories') as any)
      .update({ name: editName.trim() })
      .eq('id', id)
    setLoading(false)
    if (updateError) { setError(updateError.message); return }
    logFromBrowser('category_updated', id)
    setEditingId(null)
    await fetchCategories()
  }

  // First tap: count what is in the category, then ask.
  const askDelete = async (c: Category) => {
    setError('')
    setEditingId(null)
    setChecking(c.id)
    const supabase = createClient()
    const { count, error: countError } = await (supabase.from('products') as any)
      .select('id', { count: 'exact', head: true })
      .eq('category_id', c.id)
    setChecking(null)
    if (countError) { setError(countError.message); return }
    setConfirm({ id: c.id, products: count ?? 0, children: categories.filter(x => x.parent_id === c.id).length })
  }

  const handleDelete = async (id: string) => {
    setError('')
    setLoading(true)
    const supabase = createClient()
    const { error: deleteError } = await supabase.from('categories').delete().eq('id', id)
    setLoading(false)
    setConfirm(null)
    if (deleteError) {
      setError(deleteError.code === '23503'
        ? 'Категорията още се ползва (от продукти или подкатегории) и не може да се изтрие.'
        : deleteError.message)
      return
    }
    logFromBrowser('category_deleted', id, categories.find(c => c.id === id)?.name)
    await fetchCategories()
  }

  const topLevelCategories = categories.filter((c) => !c.parent_id)

  const row = (c: Category, child: boolean) => {
    const asking = confirm?.id === c.id ? confirm : null
    return (
      <div key={c.id} className={`border-b py-1.5 ${child ? 'ml-6' : ''}`}>
        {editingId === c.id ? (
          <div className="flex items-center gap-2">
            <Input className="h-9 flex-1" value={editName} autoFocus aria-label="Ново име"
              onChange={e => setEditName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') saveEdit(c.id); if (e.key === 'Escape') setEditingId(null) }} />
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Запази името" disabled={loading || !editName.trim()} onClick={() => saveEdit(c.id)}>
              <Check className="h-4 w-4 text-green-600" />
            </Button>
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Отказ" onClick={() => setEditingId(null)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <span className={`min-w-0 flex-1 ${child ? 'text-muted-foreground' : 'font-medium'}`}>
              {child && '↳ '}{c.name}
            </span>
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Преименувай ${c.name}`} onClick={() => startEdit(c)}>
              <Pencil className="h-4 w-4" />
            </Button>
            <Button size="icon" variant="ghost" className="h-9 w-9 text-slate-500 hover:text-red-600" aria-label={`Изтрий ${c.name}`}
              disabled={loading || checking !== null} onClick={() => askDelete(c)}>
              {checking === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            </Button>
          </div>
        )}
        {asking && (
          asking.products > 0 || asking.children > 0 ? (
            <Note tone="warn" small className="mt-1">
              <span className="block">
                „{c.name}“ не може да се изтрие: в нея
                {asking.products > 0 && ` има ${asking.products} ${asking.products === 1 ? 'продукт' : 'продукта'}`}
                {asking.products > 0 && asking.children > 0 && ' и'}
                {asking.children > 0 && ` има ${asking.children} ${asking.children === 1 ? 'подкатегория' : 'подкатегории'}`}.
                {asking.products > 0 && ' Първо ги преместете в друга категория от Каталога.'}
              </span>
              <Button size="sm" variant="ghost" className="mt-1 h-8 px-2" onClick={() => setConfirm(null)}>Разбрах</Button>
            </Note>
          ) : (
            <Note tone="danger" small className="mt-1">
              <span className="block">Да изтрия ли „{c.name}“? В нея няма продукти. {!child && 'Бутонът ѝ изчезва от касата.'}</span>
              <span className="mt-1 flex gap-2">
                <Button size="sm" variant="destructive" className="h-8" disabled={loading} onClick={() => handleDelete(c.id)}>Да, изтрий</Button>
                <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirm(null)}>Отказ</Button>
              </span>
            </Note>
          )
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <Hint small>Категориите са бутоните над продуктите на касата и в заявките. Продуктът се слага в категория от Каталога.</Hint>
      {error && <Note tone="danger">{error}</Note>}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label className="text-sm font-medium mb-1 block" htmlFor="new-category">Име на категория</label>
          <Input
            id="new-category"
            value={name}
            onChange={(e) => { setName(e.target.value); setNameHint(false) }}
            onKeyDown={(e) => { if (e.key === 'Enter') handleAdd() }}
            placeholder="Нова категория"
          />
        </div>
        <div className="sm:w-64">
          <label className="text-sm font-medium mb-1 block">Родителска категория</label>
          <Select
            value={parentId || 'none'}
            onValueChange={(v) => setParentId(v === 'none' ? null : v)}
          >
            <SelectTrigger>
              <SelectValue placeholder="Без родител" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Без родител</SelectItem>
              {topLevelCategories.map((cat) => (
                <SelectItem key={cat.id} value={cat.id}>
                  {cat.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {/* Always looks pressable: a grey disabled button read as broken. Empty name → a hint. */}
        <Button onClick={handleAdd} disabled={loading}>
          Добави
        </Button>
      </div>
      {nameHint && <Note tone="warn" small>Първо напишете името на категорията.</Note>}

      <div>
        {topLevelCategories.map((parent) => (
          <div key={parent.id}>
            {row(parent, false)}
            {categories.filter((c) => c.parent_id === parent.id).map((child) => row(child, true))}
          </div>
        ))}
        {categories.length === 0 && (
          <Meta>Няма създадени категории.</Meta>
        )}
      </div>
    </div>
  )
}
