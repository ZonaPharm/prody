/**
 * Names of the activity-log actions (audit_logs.action) as „Настройки → Логове“
 * shows them and offers them in its filter. Every action the code writes must
 * be here: audit-labels.test.ts reads the code and fails on a missing one.
 */
export const ACTION_GROUPS: { title: string; actions: Record<string, string> }[] = [
  {
    title: 'Продажби и каса',
    actions: {
      sale_group: '🛒 Продажба',
      sale: '🛒 Продажба (стара)',
      sale_void: '↩️ Сторнирана продажба',
      sale_price_differs: '⚠️ Цена, различна от каталога',
      sale_fifo_failed: '❌ Продажбата не извади стока',
      fiscal_device_added: '🧾 Добавен касов апарат',
      fiscal_device_changed: '🧾 Променен касов апарат',
      fiscal_xreport: '🧾 X отчет',
      fiscal_zreport: '🧾 Z отчет',
      fiscal_deposit: '🧾 Служебно въведени',
      fiscal_withdraw: '🧾 Служебно изведени',
      fiscal_duplicate: '🧾 Дубликат на бон',
    },
  },
  {
    title: 'Каталог',
    actions: {
      create_product: '📦 Създаден продукт',
      update_product: '✏️ Редактиран продукт',
      delete_product: '🗑️ Изтрит продукт',
      product_lot_without_delivery: '🏷️ Партида без доставка',
      wp_create: '🌐 Качен в сайта',
      wp_update: '🌐 Обновен в сайта',
      rehost_images: '🖼️ Снимки преместени',
      label_profile_created: '🏷️ Нов профил за етикети',
      label_profile_updated: '🏷️ Променен профил за етикети',
      label_profile_deleted: '🏷️ Изтрит профил за етикети',
    },
  },
  {
    title: 'Наличности и заявки',
    actions: {
      restock: '📥 Зареждане',
      transfer: '🔄 Трансфер',
      stock_correction: '🧮 Корекция на наличност',
      request_create: '📋 Заявка',
      request_accept: '👍 Приета заявка',
      request_ship: '🚚 Изпратена заявка',
      request_deliver: '📦 Доставена заявка',
      request_fulfill: '✅ Изпълнена заявка',
      request_confirm: '✔️ Потвърдена заявка',
      request_reject: '❌ Отказана заявка',
    },
  },
  {
    title: 'Доставки и пратки',
    actions: {
      delivery_saved: '📝 Записана доставка',
      delivery_received: '📥 Приета доставка',
      delivery_cancelled: '❌ Отказана доставка',
      delivery_labelled: '🏷️ Етикетирана доставка',
      delivery_item_lot: '🏷️ Партида на ред',
      delivery_signal_resolved: '✅ Решен проблем',
      delivery_draft_from_assistant: '🤖 Доставка от AI',
      shipment_packed: '📦 Опакована пратка',
      shipment_unpacked: '📦 Разопакована пратка',
      shipment_removed: '🗑️ Махната пратка',
      shipment_received: '✔️ Приета пратка в магазин',
      shipment_receipt_corrected: '🛠️ Поправено приемане',
      shipment_arrived: '📍 Пратката пристигна',
      shipment_collect_set: '📍 Вземане от куриера',
      shipment_collected: '📍 Взета от куриера',
      shipment_waybill_set: '🧾 Товарителница',
      shipment_waybill_created: '🧾 Създадена товарителница',
      shipment_waybill_cancelled: '🧾 Отказана товарителница',
      trip_created: '🚚 Нов курс',
      trip_planned: '🚚 Планиран курс',
      trip_changed: '🚚 Променен курс',
      trip_sent: '🚚 Изпратен курс',
      trip_cancelled: '🚚 Отказан курс',
      trip_carrier_set: '🚚 Избран куриер',
      trip_handover_set: '🚚 Предаване на куриера',
      trip_pickup_requested: '🚚 Поискано вземане',
    },
  },
  {
    title: 'Поръчки и доставчици',
    actions: {
      supplier_created: '🏭 Нов доставчик',
      supplier_updated: '🏭 Променен доставчик',
      supplier_order_sent: '📨 Изпратена поръчка',
      supplier_order_arrived: '📥 Пристигнала поръчка',
      supplier_order_cancelled: '❌ Отказана поръчка',
      supplier_order_deleted: '🗑️ Изтрита поръчка',
      supplier_order_plan_changed: '📊 Променено разпределение',
      supplier_order_from_assistant: '🤖 Поръчка от AI',
    },
  },
  {
    title: 'Задачи, CEO, отпуски, срещи',
    actions: {
      task_claimed: '🙋 Поета задача',
      task_unclaimed: '↩️ Пусната задача',
      task_done: '✅ Свършена задача',
      ceo_task_created: '📌 Нова задача от CEO',
      ceo_task_assigned: '📌 Възложена задача',
      ceo_task_released: '📌 Освободена задача',
      ceo_task_reassigned: '📌 Прехвърлена задача',
      ceo_task_cancelled: '📌 Отменена задача',
      ceo_reminded: '🔔 Напомняне',
      ceo_settings_changed: '👁️ Сумите за админите',
      ceo_targets_set: '🎯 План по обекти',
      ceo_deadlines_set: '⏱️ Срокове на задачите',
      leave_requested: '🏖️ Молба за отпуска',
      leave_approved: '🏖️ Одобрена отпуска',
      leave_refused: '🏖️ Отказана отпуска',
      leave_cancelled: '🏖️ Отменена отпуска',
      leave_allowance_set: '🏖️ Полагаеми дни',
      leave_substitutes_set: '🏖️ Заместници',
      meeting_scheduled: '🎥 Насрочена среща',
      meeting_cancelled: '🎥 Отменена среща',
      meeting_help: '🆘 Повикан администратор',
      meeting_recording_removed: '🎥 Махнат запис',
    },
  },
  {
    title: 'Хора и настройки',
    actions: {
      user_create: '👤 Създаден потребител',
      user_update: '✏️ Редактиран потребител',
      user_deactivate: '🚫 Деактивиран',
      user_activate: '♻️ Активиран отново',
      settings_update: '⚙️ Настройки',
      ai_access_granted: '🤖 Даден достъп до AI',
      ai_access_revoked: '🤖 Спрян достъп до AI',
      ai_cap_changed: '🤖 Лимит на AI',
      backup_manual: '💾 Ръчен бекъп',
      report_exported: '📊 Изтеглен отчет',
      report_emailed: '📧 Изпратен отчет',
      error: '❌ Грешка',
    },
  },
]

export const AUTH_LABELS: Record<string, string> = {
  login: '🔑 Вход',
  logout: '🚪 Изход',
}

export const ACTION_LABELS: Record<string, string> = Object.assign(
  {},
  ...ACTION_GROUPS.map(g => g.actions),
  AUTH_LABELS,
)

/** The label, or the raw name for an action from older code that is not listed. */
export function actionLabel(action: string): string {
  return ACTION_LABELS[action] || action
}
