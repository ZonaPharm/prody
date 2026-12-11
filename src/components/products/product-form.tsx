'use client'

import { useState, useRef, useEffect, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { logFromBrowser } from '@/lib/audit-client'
import { getImageSrc } from '@/lib/images'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DateField } from '@/components/ui/date-field'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { STATUS_LABELS } from '@/lib/constants'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SalesTipField } from './sales-tip-field'
import { Checkbox } from '@/components/ui/checkbox'
import { RestockForm } from '@/components/inventory/restock-form'
import { Loader2, Upload, Star, ScanBarcode, Sparkles } from 'lucide-react'
import { factoryBarcodeProblem, normalizeCode } from '@/lib/barcodes'
import { IMPORTER_MAX, importerSuggestions, labelOptionsOf, labelOptionsToStore, type LabelOptions } from '@/lib/labels/options'
import { plainText } from '@/lib/labels/sheet'
import { LabelPreviewPanel, LabelSettings, labelCheck } from '@/components/products/label-settings'
import { labelKindOf, type LabelKind } from '@/lib/label-kind'
import { LabelKindSelect } from '@/components/deliveries/label-kind-select'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { sofiaToday } from '@/lib/date-utils'
import { initialOrderDate, newProductTexts, type NewProductTarget } from '@/lib/products/new-product'
import { cn } from '@/lib/utils'
import { productLabelFace } from '@/lib/labels/product-face'
import { listBg, siteMissing } from '@/lib/products/site-ready'
import { AiProposal, type AiResult } from '@/components/products/ai-proposal'
import type { ProductTexts, Proposal } from '@/lib/ai/describe'
import { VAT_GROUPS, VAT_GROUP_LABEL, type VatGroup } from '@/lib/fiscal/erpnet'
import { PriceChangeDialog, type PricePreview } from '@/components/price-changes/price-change-dialog'
import { showNextStep } from '@/components/next-step/next-step'
import type { Mode } from '@/lib/price-changes/model'

type CategoryOption = { id: string; name: string }

interface ProductFormProps {
  initialData?: {
    id?: string
    name?: string
    description?: string | null
    price?: number | null
    cost_price?: number | null
    sku?: string | null
    barcode?: string | null
    internal_barcode?: string | null
    small_item?: boolean | null
    label_kind?: string | null
    label_options?: unknown
    needs_label?: boolean | null
    category_id?: string | null
    source?: string | null
    source_url?: string | null
    source_order_date?: string | null
    importer?: string | null
    /** ДДС група on the fiscal receipt (migration 20261211_fiscal_devices). */
    vat_group?: string | null
    status?: string
    quantity_on_hand?: number
    min_quantity?: number
    images?: { id: string; url: string; is_primary: boolean; sort_order: number }[]
    label?: { title: string; content: string } | null
    wp_title?: string | null
    wp_description?: string | null
    wp_short_description?: string | null
    wp_ingredients?: string | null
    wp_usage?: string | null
    wp_warnings?: string | null
    sales_tip?: string | null
    wp_usage_tab_title?: string | null
    wp_category_ids?: number[] | null
  }
  categories: CategoryOption[]
  /**
   * The form opened from "Нов продукт" in a delivery or an order to a
   * supplier: no stock field (the stock comes with the delivery), and the saved
   * product goes back there as a line instead of to the catalogue.
   */
  inDelivery?: {
    /** Where the product goes; a delivery when left out. */
    target?: NewProductTarget
    /** "Източник" to start with: the delivery's or the order's supplier. */
    defaultSource?: string
    /** quantity: "Наличност (бр.)" as typed; it becomes the line's quantity, not stock. */
    onSaved: (productId: string, quantity: number | null) => void | Promise<void>
    onCancel: () => void
    /** A factory barcode just scanned that no product has: it starts filled in. */
    initialBarcode?: string
  }
  /** The tab to open with; „За уебсайта“ when the product page's „Към сайта“ sent here. */
  initialTab?: ProductFormTab
  /** Where to go after saving; the catalogue when left out. */
  afterSaveHref?: string
}

export type ProductFormTab = 'info' | 'about' | 'label' | 'website'

export default function ProductForm({ initialData, categories, inDelivery, initialTab, afterSaveHref }: ProductFormProps) {
  const router = useRouter()
  const lineTexts = inDelivery ? newProductTexts(inDelivery.target ?? 'delivery') : null

  const [name, setName] = useState(initialData?.name || '')
  const [description, setDescription] = useState(initialData?.description || '')
  const [price, setPrice] = useState(initialData?.price?.toString() || '')
  const [costPrice, setCostPrice] = useState(initialData?.cost_price?.toString() || '')
  const [categoryId, setCategoryId] = useState(initialData?.category_id || '__none__')
  const [source, setSource] = useState(initialData?.source || inDelivery?.defaultSource || '')
  const [sourceUrl, setSourceUrl] = useState(initialData?.source_url || '')
  const [importer, setImporter] = useState(initialData?.importer || '')
  /** Importers already typed on other products, offered while typing. */
  const [importerList, setImporterList] = useState<string[]>([])
  const [sourceOrderDate, setSourceOrderDate] = useState(() =>
    initialOrderDate(initialData?.source_order_date, !initialData?.id, sofiaToday())
  )
  const [status, setStatus] = useState(initialData?.status || 'active')
  const [quantityOnHand, setQuantityOnHand] = useState(
    initialData?.quantity_on_hand?.toString() || (inDelivery ? '' : '0')
  )
  const [minQuantity, setMinQuantity] = useState(
    initialData?.min_quantity?.toString() || '5'
  )
  const [barcode, setBarcode] = useState(initialData?.barcode || inDelivery?.initialBarcode || '')
  const [smallItem, setSmallItem] = useState(Boolean(initialData?.small_item))
  const [labelKind, setLabelKind] = useState<LabelKind>(initialData ? labelKindOf(initialData) : 'full')
  const barcodeProblem = factoryBarcodeProblem(barcode)

  const [files, setFiles] = useState<File[]>([])
  const [existingImages, setExistingImages] = useState<
    { id: string; url: string; is_primary: boolean; sort_order: number }[]
  >(initialData?.images || [])
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([])

  const [labelOptions, setLabelOptions] = useState<LabelOptions>(() => labelOptionsOf(initialData?.label_options))
  /** The old "Етикет" text (labels table): shown in the tab to move into the extra line, no longer printed or edited. */
  const oldLabelText = [initialData?.label?.title, initialData?.label?.content].filter(Boolean).join('\n')

  const [wpTitle, setWpTitle] = useState(initialData?.wp_title || '')
  const [wpShortDescription, setWpShortDescription] = useState(initialData?.wp_short_description || '')
  const [wpDescription, setWpDescription] = useState(initialData?.wp_description || '')
  const [wpIngredients, setWpIngredients] = useState(initialData?.wp_ingredients || '')
  const [wpUsage, setWpUsage] = useState(initialData?.wp_usage || '')
  const [wpWarnings, setWpWarnings] = useState(initialData?.wp_warnings || '')
  const [salesTip, setSalesTip] = useState(initialData?.sales_tip || '')
  const [vatGroup, setVatGroup] = useState<VatGroup>(VAT_GROUPS.includes(initialData?.vat_group as VatGroup) ? initialData!.vat_group as VatGroup : 'Б')
  const [wpUsageTabTitle, setWpUsageTabTitle] = useState(initialData?.wp_usage_tab_title || '')
  const [wpCategoryIds, setWpCategoryIds] = useState<number[]>(initialData?.wp_category_ids || [])
  const [wooCategories, setWooCategories] = useState<{ id: number; name: string }[]>([])

  // The label as it will print, from what is typed now (the preview in both tabs).
  const descPlain = (plainText(description) || plainText(wpShortDescription)).replace(/\s+/g, ' ').trim()
  const labelFace = productLabelFace({
    name, description, wp_short_description: wpShortDescription,
    wp_usage: wpUsage, wp_ingredients: wpIngredients, wp_warnings: wpWarnings,
    price, barcode, internal_barcode: initialData?.internal_barcode, sku: initialData?.sku, importer,
  }, labelOptions)
  const labelInfo = labelCheck(labelFace, labelKind, labelOptions)
  const labelProblems = labelInfo.problems

  useEffect(() => {
    // Without the column (migration 20261204_product_importer not run yet) the read fails: no suggestions.
    ;(createClient().from('products') as any).select('importer').not('importer', 'is', null).limit(1000)
      .then(({ data }: { data: { importer: string | null }[] | null }) => setImporterList(importerSuggestions(data ?? [])))
  }, [])

  useEffect(() => {
    fetch('/api/woocommerce/categories')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.categories) setWooCategories(d.categories) })
      .catch(() => { /* the shop may be unreachable; the rest of the form still works */ })
  }, [])

  const [submitLoading, setSubmitLoading] = useState(false)
  const [submitError, setSubmitError] = useState('')
  // A new price for a product with units somewhere: the choice for the stickers first
  // (src/components/price-changes/price-change-dialog.tsx); the price then goes through
  // the CEO's approval instead of the product row.
  const [priceAsk, setPriceAsk] = useState<PricePreview | null>(null)
  const pricePlan = useRef<{ mode: Mode; note: string; sticker: boolean | null } | null>(null)
  const [restockProductId, setRestockProductId] = useState<string | null>(null)
  const [restockProductName, setRestockProductName] = useState('')
  const [restockQty, setRestockQty] = useState(0)
  const [restockCost, setRestockCost] = useState(0)
  const [restockStores, setRestockStores] = useState<any[]>([])

  const fileInputRef = useRef<HTMLInputElement>(null)
  // The error is at the top of a long form: bring it into view (in the delivery's window too).
  const errorRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (submitError) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [submitError])

  // „Напиши с AI“: a proposal from the source link and the shared rules (Настройки → AI),
  // put into the form only with „Сложи“.
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiResult, setAiResult] = useState<AiResult | null>(null)
  const [aiApplied, setAiApplied] = useState(false)
  const currentTexts: ProductTexts = { description, wpDescription, usage: wpUsage, ingredients: wpIngredients, warnings: wpWarnings }
  // About how many characters of description fit on the label (none when it is not printed).
  // The chosen shop texts take part of the room, and the description is left out of the
  // label when it is switched off.
  const labelBody = labelInfo.counts.find(c => c.field === 'description')
  const labelDescMax = labelBody && labelOptions.description
    ? Math.max(0, labelBody.fit.max - (labelFace.description.length - descPlain.length)) || null
    : null
  const canAskAi = Boolean(sourceUrl.trim() || description.trim())

  const handleAiDescribe = async () => {
    if (!canAskAi) return
    setAiLoading(true)
    setAiError('')
    setAiApplied(false)
    try {
      const res = await fetch('/api/ai/describe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, sourceUrl: sourceUrl.trim(), ...currentTexts, labelMax: labelDescMax }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setAiError(data.error || 'AI грешка'); return }
      setAiResult({ proposal: data.proposal, pageNote: data.pageNote ?? null, usedPage: Boolean(data.usedPage), missing: Array.isArray(data.missing) ? data.missing : [] })
    } catch {
      setAiError('Грешка при свързване с AI')
    } finally {
      setAiLoading(false)
    }
  }

  const applyAi = (p: Proposal) => {
    if (p.description !== undefined) setDescription(p.description)
    if (p.wpDescription !== undefined) setWpDescription(p.wpDescription)
    if (p.usage !== undefined) setWpUsage(p.usage)
    if (p.ingredients !== undefined) setWpIngredients(p.ingredients)
    if (p.warnings !== undefined) setWpWarnings(p.warnings)
    setAiResult(null)
    setAiApplied(true)
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files
    if (!selected) return
    const newFiles = Array.from(selected)
    setFiles((prev) => [...prev, ...newFiles])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const removeExistingImage = (id: string) => {
    setExistingImages((prev) => prev.filter((img) => img.id !== id))
    setRemovedImageIds((prev) => [...prev, id])
  }

  const setPrimaryExistingImage = (id: string) => {
    setExistingImages((prev) =>
      prev.map((img) => ({ ...img, is_primary: img.id === id }))
    )
  }

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (barcodeProblem) {
      setSubmitError(`Фабричен баркод: ${barcodeProblem}`)
      return
    }
    setSubmitLoading(true)
    setSubmitError('')

    const asked = price ? Math.round(parseFloat(price) * 100) / 100 : null
    const before = initialData?.price == null ? null : Math.round(Number(initialData.price) * 100) / 100
    if (initialData?.id && !inDelivery && !pricePlan.current && asked != null && asked > 0 && asked !== before) {
      // Without the migration (or on any failure) the price saves as before.
      const preview: PricePreview | null = await fetch(`/api/price-changes/preview?product=${initialData.id}`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null)).catch(() => null)
      if (preview && preview.units > 0) {
        setPriceAsk(preview)
        setSubmitLoading(false)
        return
      }
    }
    const plan = pricePlan.current

    const supabase = createClient()
    try {
      const payload: Record<string, any> = {
        name: name.trim(),
        description: description.trim() || null,
        price: price ? parseFloat(price) : null,
        cost_price: costPrice ? parseFloat(costPrice) : null,
        category_id: categoryId === '__none__' ? null : (categoryId || null),
        source: source.trim() || null,
        source_url: sourceUrl.trim() || null,
        source_order_date: sourceOrderDate || null,
        importer: importer.replace(/\s+/g, ' ').trim().slice(0, IMPORTER_MAX) || null,
        status,
        min_quantity: minQuantity ? parseInt(minQuantity, 10) : 5,
        // The internal code is the database's; only the factory barcode is ours to set.
        barcode: normalizeCode(barcode) || null,
        small_item: smallItem,
        // The database derives needs_label from label_kind (migration
        // 20261112_product_label_kind); needs_label is sent too for a database without it.
        label_kind: labelKind,
        needs_label: labelKind === 'full',
        label_options: labelOptionsToStore(labelOptions),
        wp_title: wpTitle.trim() || null,
        wp_short_description: wpShortDescription.trim() || null,
        wp_description: wpDescription.trim() || null,
        wp_ingredients: wpIngredients.trim() || null,
        wp_usage: wpUsage.trim() || null,
        wp_warnings: wpWarnings.trim() || null,
        sales_tip: salesTip.trim() || null,
        vat_group: vatGroup,
        wp_usage_tab_title: wpUsageTabTitle.trim() || null,
        wp_category_ids: wpCategoryIds.length > 0 ? wpCategoryIds : null,
      }

      // Only set quantity_on_hand for new products; edits go through inventory system
      // From a delivery the stock arrives with the delivery itself, so the product starts at 0.
      if (!isEdit) {
        payload.quantity_on_hand = !inDelivery && quantityOnHand ? parseInt(quantityOnHand, 10) : 0
      }

      let productId: string

      // Until migrations 20261112_product_label_kind, 20261202_product_label_options,
      // 20261204_product_importer, 20261210_sales_hints and 20261211_fiscal_devices run, the
      // database has no label_kind / label_options / importer / sales_tip / vat_group: save
      // without them rather than not at all.
      const withoutMissingLabelKind = (error: { code?: string; message?: string } | null) => {
        for (const col of ['vat_group', 'sales_tip', 'importer', 'label_options', 'label_kind']) {
          if (error?.code === 'PGRST204' && new RegExp(col).test(error.message ?? '') && col in payload) {
            delete payload[col]
            return true
          }
        }
        return false
      }

      // The new price goes to the CEO (or in effect, the CEO's own) after the rest is saved.
      if (plan) delete payload.price

      if (initialData?.id) {
        const update = () => (supabase.from('products') as any).update(payload).eq('id', initialData.id)
        let { error } = await update()
        while (withoutMissingLabelKind(error)) ({ error } = await update())

        if (error) throw error
        productId = initialData.id
        // Audit: update product
        logFromBrowser('update_product', productId)
        if (plan) {
          const r = await fetch('/api/price-changes/propose', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ product_id: productId, price: asked, mode: plan.mode, note: plan.note || null, sticker: plan.sticker }),
          })
          const d = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(`Цената не е сменена: ${d.error || 'грешка'}. Останалите промени са записани.`)
          if (d.next) showNextStep({ kind: 'price-proposed', ...d.next, expected: null })
        }
      } else {
        const insert = () => (supabase.from('products') as any).insert(payload).select('id').single()
        let { data, error } = await insert()
        while (withoutMissingLabelKind(error)) ({ data, error } = await insert())

        if (error) throw error
        productId = data.id
        // Audit: create product
        logFromBrowser('create_product', productId)
      }

      // Delete individually removed images from storage and DB
      for (const imgId of removedImageIds) {
        const img = initialData?.images?.find(i => i.id === imgId)
        if (img) {
          const urlPath = img.url.split('/').slice(-2).join('/')
          const { error: removeErr } = await supabase.storage.from('products').remove([urlPath])
          if (removeErr) console.error('Storage remove error:', removeErr)
          const { error: deleteErr } = await (supabase.from('product_images') as any).delete().eq('id', imgId)
          if (deleteErr) console.error('DB delete error:', deleteErr)
        }
      }

      // Upload new images
      if (files.length > 0) {
        for (let i = 0; i < files.length; i++) {
          const file = files[i]
          const ext = file.name.split('.').pop() || 'jpg'
          const path = `${productId}/${Date.now()}-${i}.${ext}`

          const { error: uploadError } = await supabase.storage
            .from('products')
            .upload(path, file, { upsert: true })

          if (uploadError) {
            // Clean up: delete the product if it was just created and image upload fails
            if (!initialData?.id) {
              await supabase.from('products').delete().eq('id', productId)
            }
            throw uploadError
          }

          const { data: urlData } = supabase.storage.from('products').getPublicUrl(path)

          const { error: insertError } = await supabase
            .from('product_images')
            .insert({
              product_id: productId,
              url: urlData.publicUrl,
              is_primary: existingImages.length === 0 && i === 0,
              sort_order: existingImages.length + i,
            } as any)

          if (insertError) {
            // Clean up: remove uploaded file and product if newly created
            await supabase.storage.from('products').remove([path])
            if (!initialData?.id) {
              await supabase.from('products').delete().eq('id', productId)
            }
            throw insertError
          }
        }
      }

      // Sync primary image changes among existing images
      const existingPrimaryChanged = existingImages.find(img => img.is_primary)
      if (existingPrimaryChanged) {
        const prevPrimary = initialData?.images?.find(img => img.is_primary)
        if (prevPrimary && prevPrimary.id !== existingPrimaryChanged.id) {
          await (supabase.from('product_images') as any).update({ is_primary: false }).eq('id', prevPrimary.id)
        }
        if (!prevPrimary || prevPrimary.id !== existingPrimaryChanged.id) {
          await (supabase.from('product_images') as any).update({ is_primary: true }).eq('id', existingPrimaryChanged.id)
        }
      }

      // Move fetched images to product folder
      for (const img of existingImages) {
        if (img.id.startsWith('fetched/')) {
          try {
            const res = await fetch(img.url)
            const blob = await res.blob()
            const ext = img.id.split('.').pop() || 'jpg'
            const newPath = `${productId}/${img.sort_order}.${ext}`
            await supabase.storage.from('products').upload(newPath, blob)
            const { data: newUrlData } = supabase.storage.from('products').getPublicUrl(newPath)
            await (supabase.from('product_images') as any).update({ url: newUrlData.publicUrl }).eq('id', img.id)
            await supabase.storage.from('products').remove([img.id])
          } catch { /* skip failed moves */ }
        }
      }

      if (inDelivery) {
        const qty = parseInt(quantityOnHand, 10)
        await inDelivery.onSaved(productId, qty > 0 ? qty : null)
        return
      }

      // If new product with quantity, show RestockForm modal inline
      if (!isEdit && parseInt(quantityOnHand, 10) > 0) {
        const { data: storeList } = await (supabase.from('stores') as any).select('id, name, is_warehouse').eq('is_active', true).order('name')
        setRestockProductId(productId)
        setRestockProductName(name.trim())
        setRestockQty(parseInt(quantityOnHand, 10))
        setRestockCost(costPrice ? parseFloat(costPrice) : 0)
        setRestockStores(storeList || [])
      } else {
        router.push(afterSaveHref ?? '/catalog')
        router.refresh()
      }
    } catch (err) {
      const e = err as { code?: string; message?: string } | null
      if (e?.code === '23505' && /баркод|barcode/i.test(e.message ?? '')) {
        setSubmitError(`Баркодът ${normalizeCode(barcode)} вече е на друг продукт. Потърсете го в каталога.`)
      } else {
        setSubmitError(e?.message || 'Грешка при запазване')
      }
    } finally {
      pricePlan.current = null
      setSubmitLoading(false)
    }
  }

  const isEdit = Boolean(initialData?.id)

  return (
    <>
    <form onSubmit={handleSubmit} className="space-y-6">
      {submitError && (
        <div ref={errorRef} className="rounded-md bg-red-50 border border-red-200 p-4">
          <p className="text-sm text-red-700">{submitError}</p>
        </div>
      )}

      <Tabs defaultValue={isEdit ? initialTab ?? 'info' : 'info'} className="w-full">
        {/* A new product needs only "Информация"; label and website texts are added when editing it. */}
        {isEdit && (
          <TabsList>
            <TabsTrigger value="info">Информация</TabsTrigger>
            <TabsTrigger value="about">Описание</TabsTrigger>
            <TabsTrigger value="label">Етикет</TabsTrigger>
            <TabsTrigger value="website">За уебсайта</TabsTrigger>
          </TabsList>
        )}

        <TabsContent value="info" className={cn('space-y-6', isEdit && 'pt-4')}>

      {/* Row 1: Name — full width */}
      <div className="space-y-2">
        <Label htmlFor="name">Име *</Label>
        <Input id="name" required value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Име на продукта" />
      </div>

      {/* Row 2: Price, Cost, ДДС група, Category */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="space-y-2">
          <Label htmlFor="price">Цена *</Label>
          <Input id="price" type="number" step="0.01" min="0" required
            value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="cost_price">Доставна цена</Label>
          <Input id="cost_price" type="number" step="0.01" min="0"
            value={costPrice} onChange={(e) => setCostPrice(e.target.value)} placeholder="0.00" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="vat_group">ДДС група на касовия бон</Label>
          <Select value={vatGroup} onValueChange={v => setVatGroup(v as VatGroup)}>
            <SelectTrigger id="vat_group"><SelectValue /></SelectTrigger>
            <SelectContent>
              {VAT_GROUPS.map(g => <SelectItem key={g} value={g}>{VAT_GROUP_LABEL[g]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="category_id">Категория</Label>
          <Select value={categoryId} onValueChange={setCategoryId}>
            <SelectTrigger id="category_id"><SelectValue placeholder="Избери категория" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Без категория</SelectItem>
              {categories.map((cat) => (
                <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Row 3: SKU, Barcode, Status, Quantity, Min Qty */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="space-y-2">
          <Label htmlFor="status">Статус</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="status"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(STATUS_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="quantity">{lineTexts?.quantityLabel ?? 'Наличност (бр.)'}</Label>
          {lineTexts ? (
            <>
              <Input id="quantity" type="number" min="0" inputMode="numeric" value={quantityOnHand}
                onChange={(e) => setQuantityOnHand(e.target.value)} placeholder="0" />
              <p className="text-[10px] text-muted-foreground">{lineTexts.quantityHint}</p>
            </>
          ) : isEdit ? (
            <>
              <Input id="quantity" type="number" min="0" value={quantityOnHand} disabled
                className="bg-slate-50 text-muted-foreground" />
              <p className="text-[10px] text-muted-foreground">
                Количествата се управляват през{' '}
                <a href={`/catalog/${initialData?.id}`} className="text-blue-600 hover:underline">складова наличност</a>
              </p>
            </>
          ) : (
            <Input id="quantity" type="number" min="0" value={quantityOnHand}
              onChange={(e) => setQuantityOnHand(e.target.value)} placeholder="0" />
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="min_quantity">Мин. количество</Label>
          <Input id="min_quantity" type="number" min="0" value={minQuantity}
            onChange={(e) => setMinQuantity(e.target.value)} placeholder="5" />
          <p className="text-[10px] text-muted-foreground">Предупреждение при падане под този брой</p>
        </div>
      </div>

      {/* Row 3b: barcodes */}
      <div className="rounded-lg border p-4 space-y-4">
        <SectionTitle>
          <span className="inline-flex items-center gap-2"><ScanBarcode className="h-4 w-4" /> Баркод и етикет</span>
        </SectionTitle>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="barcode">Фабричен баркод</Label>
            <Input id="barcode" value={barcode} inputMode="numeric" autoComplete="off"
              onChange={(e) => setBarcode(e.target.value)}
              // A scanner types the code and presses Enter: keep that from saving the form.
              onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
              placeholder="Сканирайте баркода от опаковката"
              aria-invalid={Boolean(barcodeProblem)} />
            {barcodeProblem ? (
              <Note tone="danger" small>{barcodeProblem}</Note>
            ) : (
              <Hint small>Ако продуктът няма баркод, оставете празно: етикетът ще е с вътрешния код.</Hint>
            )}
          </div>
          <div className="space-y-2">
            <Label>Вътрешен код</Label>
            <div className="h-10 rounded-md border bg-slate-50 px-3 flex items-center font-mono text-sm">
              {initialData?.internal_barcode || <span className="font-sans text-muted-foreground">Ще се даде автоматично при запазване</span>}
            </div>
            <Meta>Дава се от системата и не се променя. Касата намира продукта и по него.</Meta>
          </div>
        </div>
        <label className="flex items-start gap-3 cursor-pointer">
          <Checkbox
            checked={smallItem}
            onCheckedChange={(v) => {
              setSmallItem(v === true)
              // No room for a label: it goes on the barcode card instead of "Етикетиране".
              if (v === true) setLabelKind('none')
            }}
            className="mt-0.5"
          />
          <span>
            <span className="text-sm font-medium">Малък продукт, няма място за етикет</span>
            <Meta as="span" className="block">
              Излиза на „Карта на касата“, от която продавачът го сканира, и не чака етикетиране.
            </Meta>
          </span>
        </label>
        <div className="space-y-2">
          <Label>Етикет</Label>
          <LabelKindSelect id="label_kind" value={labelKind} onChange={setLabelKind} />
          {smallItem && labelKind === 'full' && (
            <Note tone="warn" small>
              Малък продукт обикновено е „Готов“: няма място за етикет и се сканира от картата на касата.
            </Note>
          )}
        </div>
      </div>

      {/* Row 4: Source, Source URL and the order date: one row on a computer, the date as wide as a date. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_11rem] gap-4">
        <div className="space-y-2">
          <Label htmlFor="source">Източник</Label>
          <Input id="source" value={source}
            onChange={(e) => setSource(e.target.value)} placeholder="Име на доставчик" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="source_url">URL на източник</Label>
          <Input id="source_url" type="url"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://..." />
        </div>
        <div className="space-y-2">
          <Label htmlFor="source_order_date">Дата на поръчка</Label>
          <DateField id="source_order_date" className="w-44 lg:w-full" value={sourceOrderDate} allowEmpty
            onChange={setSourceOrderDate} />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="importer">Вносител</Label>
        <Input id="importer" className="max-w-xl" value={importer} maxLength={IMPORTER_MAX} list="importer_list"
          onChange={(e) => setImporter(e.target.value)} placeholder="Например: Арома ЕООД, София" />
        <datalist id="importer_list">{importerList.map(v => <option key={v} value={v} />)}</datalist>
        <Meta>По избор. Дали да е на етикета и къде, се избира в таб „Етикет“.</Meta>
      </div>

      {/* Row 5: Description + AI button, and the label as it will print while the name and
          the description are typed: side by side on a computer, the label under it on a phone. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="description">Описание</Label>
            <Button type="button" variant="outline" size="sm"
              onClick={handleAiDescribe}
              disabled={aiLoading || !canAskAi}
              title={canAskAi ? 'AI чете линка на източника и пише описанието по правилата в Настройки → AI' : 'Сложи линк на източника или няколко думи в описанието'}>
              {aiLoading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
              {aiLoading ? 'AI пише…' : 'Напиши с AI'}
            </Button>
          </div>
          <Textarea id="description" rows={4} value={description} className="lg:min-h-[14rem]"
            onChange={(e) => setDescription(e.target.value)} placeholder="Описание на продукта"
            aria-invalid={labelProblems.some(p => p.field === 'description')} />
          {!canAskAi && !aiResult && <Meta>За „Напиши с AI“ сложи линк на източника (AI чете страницата) или няколко думи тук.</Meta>}
          {aiError && <Note tone="danger" small>{aiError}</Note>}
          {aiApplied && <Note tone="success" small>Сложено. Провери текстовете и запази продукта.</Note>}
          {aiResult && (
            <AiProposal result={aiResult} current={currentTexts} labelMax={labelDescMax}
              onApply={applyAi} onCancel={() => setAiResult(null)} />
          )}
        </div>
        <LabelPreviewPanel face={labelFace} kind={labelKind} options={labelOptions} compact />
      </div>

        </TabsContent>

        <TabsContent value="about" className="space-y-4 pt-4">
          <Hint>
            Продавачите виждат тези текстове, когато натиснат „i“ върху снимката на продукта в касата и в „Заявки“.
            Описанието се печата и на етикета (колкото се побере). Начинът на употреба, съставът и предупрежденията отиват и в сайта, а на етикета само ако ги отметнеш в „Етикет“.
          </Hint>

          {/* The same description as under „Информация“ (one field, shown in both tabs), with
              „Напиши с AI“ and the label beside it on a computer. */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="about_description">Описание</Label>
                <Button type="button" variant="outline" size="sm"
                  onClick={handleAiDescribe}
                  disabled={aiLoading || !canAskAi}
                  title={canAskAi ? 'AI чете линка на източника и пише текстовете по правилата в Настройки → AI' : 'Сложи линк на източника (в „Информация“) или няколко думи в описанието'}>
                  {aiLoading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
                  {aiLoading ? 'AI пише…' : 'Напиши с AI'}
                </Button>
              </div>
              <Textarea id="about_description" rows={4} value={description} className="lg:min-h-[14rem]"
                onChange={(e) => setDescription(e.target.value)} placeholder="Описание на продукта"
                aria-invalid={labelProblems.some(p => p.field === 'description')} />
              {aiError && <Note tone="danger" small>{aiError}</Note>}
              {aiApplied && <Note tone="success" small>Сложено. Провери текстовете и запази продукта.</Note>}
              {aiResult && (
                <AiProposal result={aiResult} current={currentTexts} labelMax={labelDescMax}
                  onApply={applyAi} onCancel={() => setAiResult(null)} />
              )}
            </div>
            <LabelPreviewPanel face={labelFace} kind={labelKind} options={labelOptions} compact />
          </div>

          <SalesTipField value={salesTip} onChange={setSalesTip}
            texts={{ name, description, usage: wpUsage, ingredients: wpIngredients, warnings: wpWarnings }} />

          <div className="space-y-2">
            <label htmlFor="wp_usage" className="text-sm font-medium">
              Начин на употреба
            </label>
            <Textarea
              id="wp_usage"
              rows={3}
              value={wpUsage}
              onChange={e => setWpUsage(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="wp_ingredients" className="text-sm font-medium">
              Състав
            </label>
            <Textarea
              id="wp_ingredients"
              rows={4}
              value={wpIngredients}
              onChange={e => setWpIngredients(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="wp_warnings" className="text-sm font-medium">
              Предупреждения
            </label>
            <Textarea
              id="wp_warnings"
              rows={3}
              value={wpWarnings}
              onChange={e => setWpWarnings(e.target.value)}
            />
          </div>
        </TabsContent>

        <TabsContent value="label" className="pt-4">
          <LabelSettings face={labelFace} kind={labelKind} options={labelOptions} onChange={setLabelOptions} oldText={oldLabelText}
            sectionTexts={{ usage: wpUsage, ingredients: wpIngredients, warnings: wpWarnings }} importer={importer} />
        </TabsContent>

        <TabsContent value="website" className="space-y-4 pt-4">
          <p className="text-sm text-muted-foreground">
            Тези полета отиват в сайта при качване. Празните се пропускат. Начинът на употреба, съставът и предупрежденията са в „Описание“.
          </p>

          {siteMissing({ wp_title: wpTitle }).length > 0 && (
            <Note tone="warn">
              За да се качи в сайта, липсва {listBg(siteMissing({ wp_title: wpTitle }))}. Попълнете го и натиснете „Запази промените“.
            </Note>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="wp_title" className="text-sm font-medium">
                Заглавие за сайта
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setWpTitle(name)}
                disabled={!name.trim()}
              >
                Копирай от Prody
              </Button>
            </div>
            <Input
              id="wp_title"
              autoFocus={initialTab === 'website' && !wpTitle.trim()}
              value={wpTitle}
              onChange={e => setWpTitle(e.target.value)}
              placeholder="Както да се казва продуктът в сайта"
            />
            <p className="text-xs text-muted-foreground">
              Задължително за качване. Може да се различава от името в Prody.
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="wp_short_description" className="text-sm font-medium">
              Кратко описание
            </label>
            <Textarea
              id="wp_short_description"
              rows={3}
              value={wpShortDescription}
              onChange={e => setWpShortDescription(e.target.value)}
              placeholder="Показва се до бутона за поръчка"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="wp_description" className="text-sm font-medium">
              Пълно описание
            </label>
            <Textarea
              id="wp_description"
              rows={6}
              value={wpDescription}
              onChange={e => setWpDescription(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="wp_usage_tab_title" className="text-sm font-medium">
              Заглавие на таба с указания
            </label>
            <Input
              id="wp_usage_tab_title"
              value={wpUsageTabTitle}
              onChange={e => setWpUsageTabTitle(e.target.value)}
              placeholder="Указания за употреба"
            />
          </div>

          <div className="space-y-2">
            <span className="text-sm font-medium">Категории в сайта</span>
            {wooCategories.length > 0 ? (
              <div className="space-y-2">
                {wooCategories.map(cat => (
                  <div key={cat.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`wp_category_${cat.id}`}
                      checked={wpCategoryIds.includes(cat.id)}
                      onCheckedChange={checked => {
                        setWpCategoryIds(prev =>
                          checked
                            ? [...prev, cat.id]
                            : prev.filter(id => id !== cat.id)
                        )
                      }}
                    />
                    <label htmlFor={`wp_category_${cat.id}`} className="text-sm">
                      {cat.name}
                    </label>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Списъкът не можа да се зареди</p>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Row 7: Images */}
      {existingImages.length > 0 && (
        <div className="space-y-2">
          <Label>Текущи снимки</Label>
          <div className="flex flex-wrap gap-3">
            {existingImages.map((img) => (
              <div key={img.id} className="relative group">
                <img src={getImageSrc(img.url)} alt="" className="h-24 w-24 object-cover rounded-md border" />
                <button type="button" onClick={() => setPrimaryExistingImage(img.id)}
                  className={`absolute top-1 left-1 rounded-full w-5 h-5 text-xs flex items-center justify-center transition-opacity ${img.is_primary ? 'bg-yellow-400 text-white opacity-100' : 'bg-white/80 text-slate-500 opacity-0 group-hover:opacity-100'}`}
                  title="Задай като основна">
                  <Star className="h-3 w-3" />
                </button>
                <button type="button" onClick={() => removeExistingImage(img.id)}
                  className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">x</button>
                {img.is_primary && (
                  <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[10px] text-center py-0.5 rounded-b-md">Основна</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <Label>Снимки</Label>
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
            <Upload className="mr-2 h-4 w-4" /> Избери файлове
          </Button>
          <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden"
            onChange={handleFileChange} />
          <span className="text-sm text-muted-foreground">
            {files.length > 0
              ? `${files.length} избран${files.length === 1 ? '' : 'и'} файл${files.length === 1 ? '' : 'а'}`
              : 'Няма избрани файлове'}
          </span>
        </div>
        {files.length > 0 && (
          <div className="flex flex-wrap gap-3 mt-3">
            {files.map((file, i) => (
              <div key={`${file.name}-${i}`} className="relative group">
                <img src={URL.createObjectURL(file)} alt={file.name} className="h-24 w-24 object-cover rounded-md border" />
                <button type="button" onClick={() => removeFile(i)}
                  className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">x</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Submit: stays at the bottom of the screen (above the phone's tab bar)
          while the long form scrolls, so saving never means scrolling to the end. */}
      <div className={cn(
        'sticky z-20 flex items-center gap-3 border-t bg-white/95 py-3 backdrop-blur',
        // In the delivery's window: at the window's bottom edge, across its padding.
        inDelivery ? 'bottom-0 -mx-4 px-4 sm:-mx-6 sm:px-6' : 'bottom-[var(--bottom-nav-h)] -mx-4 lg:-mx-6 px-4 lg:px-6',
      )}>
        <Button type="submit" disabled={submitLoading} className="h-11 flex-1 sm:flex-none">
          {submitLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {submitLoading ? 'Запазва...' : isEdit ? 'Запази промените' : lineTexts ? lineTexts.save : 'Добави продукт'}
        </Button>
        <Button type="button" variant="outline" className="h-11" onClick={() => inDelivery ? inDelivery.onCancel() : router.push('/catalog')}>Отказ</Button>
      </div>
    </form>

      <PriceChangeDialog
        key={priceAsk ? 'open' : 'closed'}
        preview={priceAsk}
        newPrice={price ? Math.round(parseFloat(price) * 100) / 100 : null}
        busy={submitLoading}
        onCancel={() => setPriceAsk(null)}
        onConfirm={(mode, note, sticker) => {
          pricePlan.current = { mode, note, sticker }
          setPriceAsk(null)
          void handleSubmit()
        }}
      />

      {restockProductId && (
        <RestockForm
          productId={restockProductId}
          productName={restockProductName}
          stores={restockStores}
          autoOpen={true}
          initialQty={restockQty}
          initialCost={restockCost}
          onSuccess={() => {
            setRestockProductId(null)
            router.push('/catalog')
          }}
        />
      )}
    </>
  )
}
