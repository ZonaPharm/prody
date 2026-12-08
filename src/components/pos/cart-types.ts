// src/components/pos/cart-types.ts

export type Product = {
  id: string
  name: string
  price: number | null
  quantity_on_hand: number
  image_url?: string | null
  category_id: string | null
  /** Factory barcode and the internal code: the till finds the product by either. */
  barcode?: string | null
  internal_barcode?: string | null
  /** ДДС група on the fiscal receipt (А/Б/В/Г); Б when not set. */
  vat_group?: string | null
  /** Sold out here: what Офис can send now (null/undefined = not known). */
  office_free?: number | null
}

export type CartItem = {
  product: Product
  qty: number
}

export type CartState = {
  items: CartItem[]
}

export type CartAction =
  | { type: 'ADD'; product: Product }
  | { type: 'REMOVE'; productId: string }
  | { type: 'SET_QTY'; productId: string; qty: number }
  | { type: 'CLEAR' }
