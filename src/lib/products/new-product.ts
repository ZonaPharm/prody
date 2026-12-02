/**
 * "Дата на поръчка" in the product form: the saved date when a product is
 * edited (empty stays empty), today's date (Sofia) for a new product.
 */
export function initialOrderDate(
  saved: string | null | undefined,
  isNew: boolean,
  today: string,
): string {
  if (saved) return saved.split('T')[0]
  return isNew ? today : ''
}

/** Where the "Нов продукт" window was opened from: a delivery or an order to a supplier. */
export type NewProductTarget = 'delivery' | 'order'

/**
 * The words that change with where a new product goes. In both, the number
 * typed in the form becomes the line's quantity and the product starts with
 * no stock: a delivery brings the stock, an order only asks for it.
 */
export function newProductTexts(target: NewProductTarget) {
  if (target === 'order') {
    return {
      intro: 'Попълнете го както в „Каталог“. Продуктът влиза в поръчката без наличност: тя идва, когато стоката пристигне.',
      quantityLabel: 'Поръчвам (бр.)',
      quantityHint: 'Отиват в поръчката като бройки на реда',
      save: 'Създай и добави в поръчката',
    }
  }
  return {
    intro: 'Попълнете го както в „Каталог“. Наличността идва с доставката.',
    quantityLabel: 'Наличност (бр.)',
    quantityHint: 'Отиват в доставката като бройки на реда',
    save: 'Създай и добави в доставката',
  }
}
