/**
 * The CEO's choice of which Umami sites count (table umami_sites). Every site
 * Prody sees is recorded; a new one is not counted until it is ticked.
 * Service role only (RLS without policies).
 */
import type { Site } from './umami'

export type SiteChoice = { website_id: string; name: string; domain: string; included: boolean; decided_at: string | null }
export type SiteRow = Site & { included: boolean; isNew: boolean; isShop: boolean }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

/** Records the sites (new ones as not counted, names refreshed) and reads every choice. */
export async function syncSites(admin: Db, sites: Site[]): Promise<SiteChoice[]> {
  if (sites.length) {
    const { error } = await admin.from('umami_sites')
      .upsert(sites.map(s => ({ website_id: s.id, name: s.name.slice(0, 300), domain: s.domain.slice(0, 300) })), { onConflict: 'website_id' })
    if (error) throw error
  }
  const { data, error } = await admin.from('umami_sites').select('website_id, name, domain, included, decided_at').order('name')
  if (error) throw error
  return (data || []) as SiteChoice[]
}

export async function readIncluded(admin: Db): Promise<Set<string>> {
  const { data, error } = await admin.from('umami_sites').select('website_id').eq('included', true)
  if (error) throw error
  return new Set(((data || []) as { website_id: string }[]).map(r => r.website_id))
}

/** The rows for the „Кои сайтове се броят“ list: the shop first, then new ones, then by name. */
export function siteRows(sites: Site[], choices: SiteChoice[], shopId: string): SiteRow[] {
  const by = new Map(choices.map(c => [c.website_id, c]))
  return sites
    .map(s => {
      const c = by.get(s.id)
      const isShop = s.id === shopId
      return { ...s, isShop, included: isShop || !!c?.included, isNew: !isShop && !c?.decided_at }
    })
    .sort((a, b) => Number(b.isShop) - Number(a.isShop) || Number(b.isNew) - Number(a.isNew) || a.name.localeCompare(b.name, 'bg'))
}

export async function setIncluded(admin: Db, websiteId: string, included: boolean, userId: string): Promise<boolean> {
  const { data, error } = await admin.from('umami_sites')
    .update({ included, decided_at: new Date().toISOString(), decided_by: userId })
    .eq('website_id', websiteId)
    .select('website_id')
  if (error) throw error
  return Array.isArray(data) && data.length > 0
}
