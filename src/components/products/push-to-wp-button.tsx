'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Loader2, Globe } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { useRouter } from 'next/navigation'
import { siteMissing } from '@/lib/products/site-ready'
import { cn } from '@/lib/utils'

type Props = {
  productId: string
  wpTitle: string | null
  wpProductId: number | null
  className?: string
}

/**
 * „Към сайта“ always looks like a normal button. When something the shop
 * needs is missing, it opens the „За уебсайта“ tab, which says what to fill in,
 * instead of sitting there grey and looking broken.
 */
export function PushToWpButton({ productId, wpTitle, wpProductId, className }: Props) {
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const router = useRouter()

  const ready = siteMissing({ wp_title: wpTitle }).length === 0
  const label = wpProductId ? 'Обнови в сайта' : 'Към сайта'

  if (!ready) {
    return (
      <Button variant="outline" className={className} asChild>
        <Link href={`/catalog/${productId}/edit?tab=website`}>
          <Globe className="mr-2 h-4 w-4" />
          {label}
        </Link>
      </Button>
    )
  }

  const push = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/products/${productId}/push-to-wp`, {
        method: 'POST',
        credentials: 'same-origin',
      })
      const body = await res.json().catch(() => ({}))

      if (res.ok) {
        toast({
          title: body.created ? 'Продуктът е качен в сайта' : 'Продуктът е обновен в сайта',
          description: body.warning
            ? `${body.permalink} — Снимката не се качи: ${body.warning}`
            : body.permalink,
        })
        router.refresh()
      } else {
        toast({
          title: 'Качването не мина',
          description: body.error || `Грешка ${res.status}`,
          variant: 'destructive',
        })
      }
    } catch {
      toast({ title: 'Няма връзка със сървъра', variant: 'destructive' })
    }
    setBusy(false)
  }

  return (
    <Button variant="outline" className={cn(className)} onClick={push} disabled={busy}>
      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Globe className="mr-2 h-4 w-4" />}
      {label}
    </Button>
  )
}
