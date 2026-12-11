import { redirect } from 'next/navigation'

/** Входящите документи имат свое меню „Документи“ (Владимир 11.12), само за CEO. */
export default function OldInboxPage() {
  redirect('/documents')
}
