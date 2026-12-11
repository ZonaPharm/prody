import { redirect } from 'next/navigation'

/** Old address of one message: now under „Документи“. */
export default async function OldInboxMessagePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/documents/${encodeURIComponent(id)}`)
}
