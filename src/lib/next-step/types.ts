/**
 * „Какво следва“ (Владимир, 2026-12-11): after a person finishes a step, a
 * window says what happens next, who does it and what (if anything) is expected
 * from them, so nobody has to guess the process. One shape for every flow in
 * the app; the words come from src/lib/next-step/build.ts.
 */

/** One step after this one: who does what. */
export type NextLine = {
  /** „Офис“, „Иван (шофьор)“, „Продавачите в Бургас“, „Вие“. */
  who: string
  /** „слага етикети на 24 бр.“ */
  what: string
  /** The person who just finished does this one. */
  you?: boolean
}

export type NextStepInfo = {
  /**
   * Which step this follows: the same for every time the step is done, so a
   * person can say „не показвай повече“ for it (kept on that device).
   */
  kind: string
  /** „Етикетирането е записано“. */
  title: string
  /** One line on what just happened: „С етикет са 24 бр.; 10 бр. са готови за магазините.“ */
  done?: string
  /** What happens after this, in order. Empty: nothing more along this process. */
  next: NextLine[]
  /**
   * What the person is expected to do now, in a sentence. Null: nothing more
   * („От вас нищо повече не се иска“).
   */
  expected: string | null
  /** The one button to that, when it is theirs to do. */
  action?: { label: string; href: string } | null
  /** A short warning or tip under the steps: „Не правете нова заявка за същото.“ */
  note?: string | null
  /**
   * Keys (or key beginnings) of „Задачи“ cards about this same thing: the
   * window does not repeat them under „Чака ви още“.
   */
  related?: string[]
}

/** Nothing to say: the step ends the process and nothing is expected. */
export function isEmpty(info: NextStepInfo): boolean {
  return info.next.length === 0 && !info.expected && !info.action && !info.note
}
