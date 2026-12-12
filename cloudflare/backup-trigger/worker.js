// Cloudflare Worker „prody-backup-trigger“: starts the nightly full backup on time.
//
// Why: GitHub does not promise to start a scheduled workflow. From 07.12.2026 the
// 00:37 UTC start of „Пълен бекъп на базата“ (.github/workflows/full-backup.yml)
// came 10–15 hours late or not at all, every night. A start by API
// (workflow_dispatch) begins within seconds, so this Worker asks for it.
//
// What: Cloudflare runs it every hour from 00:45 to 05:45 UTC (cron in
// wrangler.toml). Each time it looks at tonight's runs of the workflow
// (since 00:00 UTC):
//   - one is queued or running    -> nothing (wait for it)
//   - one has succeeded           -> nothing (tonight is done; a fallback start
//                                     that the gate job skipped also counts:
//                                     it only skips when a good backup exists)
//   - MAX_ATTEMPTS have failed    -> nothing (each failure already went to
//                                     Discord; do not hammer)
//   - otherwise                   -> start one
//
// Needs one secret, GITHUB_ACTIONS_TOKEN: a fine-grained GitHub token for
// ZonaPharm/prody only, permission „Actions: Read and write“. Without it the
// Worker only logs that it is missing. Nothing here can read or change the
// database: the token can only start and read GitHub Actions runs.
//
// The source is kept in the repo; it is deployed to Cloudflare by hand
// (see README.md next to this file). It has no public address (workers.dev off).

export const REPO = 'ZonaPharm/prody'
export const WORKFLOW = 'full-backup.yml'
export const MAX_ATTEMPTS = 3

/** 00:00 UTC of the day `now` falls in, as YYYY-MM-DD and as milliseconds. */
export function tonight(now) {
  const ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return { day: new Date(ms).toISOString().slice(0, 10), ms }
}

/**
 * What to do, from the workflow's runs (GitHub's workflow_runs, any order).
 * Returns { action: 'start' | 'wait' | 'done' | 'give_up', reason }.
 */
export function decide(runs, now) {
  const since = tonight(now).ms
  const mine = runs.filter((r) => Date.parse(r.created_at) >= since)
  if (mine.some((r) => r.status !== 'completed')) {
    return { action: 'wait', reason: 'тази нощ вече има пуснат бекъп, чака се да свърши' }
  }
  if (mine.some((r) => r.conclusion === 'success')) {
    return { action: 'done', reason: 'тази нощ вече има успешен бекъп' }
  }
  if (mine.length >= MAX_ATTEMPTS) {
    return { action: 'give_up', reason: `${mine.length} неуспешни опита тази нощ, не опитвам повече` }
  }
  return {
    action: 'start',
    reason: mine.length ? `${mine.length} неуспешен опит тази нощ, пускам нов` : 'тази нощ още няма бекъп',
  }
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'prody-backup-trigger',
  }
}

/** One check. Never throws: returns what happened, for the log. */
export async function check(env, now = new Date(), fetchImpl = (url, init) => fetch(url, init)) {
  // GITHIB_…: the name the secret was first saved under in the dashboard (11.12.2026).
  const token = env.GITHUB_ACTIONS_TOKEN || env.GITHIB_ACTIONS_TOKEN
  if (!token) return { action: 'none', reason: 'липсва тайната GITHUB_ACTIONS_TOKEN' }
  const base = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}`
  try {
    const list = await fetchImpl(`${base}/runs?per_page=50&created=${encodeURIComponent('>=' + tonight(now).day)}`, {
      headers: headers(token),
    })
    if (!list.ok) return { action: 'error', reason: `GitHub отговори ${list.status} при четене на пусканията` }
    const body = await list.json()
    const d = decide(body.workflow_runs ?? [], now)
    if (d.action !== 'start') return d
    const res = await fetchImpl(`${base}/dispatches`, {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main' }),
    })
    if (res.status === 204 || res.ok) return { action: 'started', reason: d.reason }
    const why = (await res.text().catch(() => '')).slice(0, 300)
    return { action: 'error', reason: `GitHub отговори ${res.status} при пускане (${d.reason}): ${why}` }
  } catch (e) {
    return { action: 'error', reason: e instanceof Error ? e.message : String(e) }
  }
}

const worker = {
  async scheduled(event, env) {
    const result = await check(env, new Date(event.scheduledTime))
    console.log(JSON.stringify({ at: new Date().toISOString(), ...result }))
  },
  // No public use: any web request gets 404.
  async fetch() {
    return new Response('Not found', { status: 404 })
  },
}

export default worker
