'use client'

import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Download, RefreshCw, Database, ShieldCheck, ExternalLink } from 'lucide-react'
import { sofiaDateTime } from '@/lib/date-utils'

interface Backup {
  name: string
  size: number
  created: string
}

interface FullRun {
  finished_at: string
  status: 'ok' | 'warning' | 'failed'
  stored_in: 'r2' | 'github' | null
  size_bytes: number | null
  tables: number | null
  total_rows: number | null
  restore_checked: boolean
  files: number | null
  error: string | null
  run_url: string | null
}

interface FullState {
  level: 'ok' | 'warning' | 'failed' | 'not_set_up'
  message: string
  runs: FullRun[]
}

const LEVEL_BOX: Record<FullState['level'], string> = {
  ok: 'bg-green-50 border-green-200 text-green-800',
  warning: 'bg-amber-50 border-amber-200 text-amber-900',
  failed: 'bg-red-50 border-red-200 text-red-800',
  not_set_up: 'bg-muted border-border text-muted-foreground',
}

const RUN_BADGE: Record<FullRun['status'], { label: string; variant: 'default' | 'secondary' | 'destructive' }> = {
  ok: { label: 'Наред', variant: 'default' },
  warning: { label: 'С бележка', variant: 'secondary' },
  failed: { label: 'Не мина', variant: 'destructive' },
}

export function BackupSettings() {
  const [backups, setBackups] = useState<Backup[]>([])
  const [full, setFull] = useState<FullState | null>(null)
  const [successMail, setSuccessMail] = useState(false)
  const [savingMail, setSavingMail] = useState(false)
  const [loading, setLoading] = useState(true)
  const [backing, setBacking] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fetchBackups = useCallback(async () => {
    try {
      const res = await fetch('/api/backups')
      const data = await res.json()
      if (res.ok) {
        setBackups(data.backups || [])
        setFull(data.full || null)
        setSuccessMail(data.successMail === true)
        setError(null)
      } else {
        setError(data.error)
      }
    } catch {
      setError('Грешка при зареждане на бекъпи')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchBackups()
  }, [fetchBackups])

  async function triggerBackup() {
    setBacking(true)
    setResult(null)
    setError(null)
    try {
      const res = await fetch('/api/backups/trigger', { method: 'POST' })
      const data = await res.json()
      if (res.ok) {
        setResult(`Бекъпът е създаден успешно. ${data.rows} реда в ${data.tables} таблици.`)
        fetchBackups()
      } else {
        setError(data.error || 'Грешка при бекъп')
      }
    } catch {
      setError('Грешка при бекъп')
    } finally {
      setBacking(false)
    }
  }

  async function saveSuccessMail(value: boolean) {
    setSavingMail(true)
    setError(null)
    try {
      const res = await fetch('/api/backups/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ successMail: value }),
      })
      const data = await res.json()
      if (res.ok) setSuccessMail(data.successMail === true)
      else setError(data.error || 'Настройката не можа да се запази')
    } catch {
      setError('Настройката не можа да се запази')
    } finally {
      setSavingMail(false)
    }
  }

  async function downloadBackup(name: string) {
    try {
      const res = await fetch(`/api/backups/download/${name}`)
      if (res.ok) {
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = name
        a.click()
        URL.revokeObjectURL(url)
      }
    } catch {
      setError('Грешка при сваляне на бекъп')
    }
  }

  function formatSize(bytes: number) {
    if (!bytes) return '—'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  function formatDate(date: string) {
    return sofiaDateTime(date)
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            Пълен бекъп на цялата база
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Всяка нощ се копира цялата база: всички таблици, акаунтите за вход и правата.
            Копието веднага се възстановява в празна база и се проверява ред по ред.
            Пази се криптирано в Cloudflare R2 за 90 дни, заедно със снимките на продуктите.
          </p>
          <label className="flex items-start gap-3 rounded-md border p-3 text-sm cursor-pointer">
            <Checkbox
              checked={successMail}
              disabled={loading || savingMail}
              onCheckedChange={(v) => saveSuccessMail(v === true)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">Прати имейл и при успех</span>
              <span className="block text-muted-foreground">
                Изключено: администраторите получават имейл само когато нещо с бекъпа не е наред.
              </span>
            </span>
          </label>
          {loading ? (
            <p className="text-sm text-muted-foreground">Зареждане...</p>
          ) : full ? (
            <>
              <div className={`border rounded-md p-3 text-sm ${LEVEL_BOX[full.level]}`}>{full.message}</div>
              {full.runs.length > 0 && (
                <div className="space-y-2">
                  {full.runs.map((r) => (
                    <div key={r.finished_at} className="flex items-center justify-between gap-3 py-2 px-3 border rounded-md">
                      <div className="min-w-0">
                        <p className="text-sm font-medium flex items-center gap-2">
                          {formatDate(r.finished_at)}
                          <Badge variant={RUN_BADGE[r.status].variant}>{RUN_BADGE[r.status].label}</Badge>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {r.status === 'failed'
                            ? r.error || 'Не мина'
                            : `${r.tables ?? '?'} таблици · ${(r.total_rows ?? 0).toLocaleString('bg-BG')} реда · ${formatSize(r.size_bytes ?? 0)}` +
                              ` · ${r.stored_in === 'r2' ? 'Cloudflare R2' : 'GitHub'}` +
                              (r.restore_checked ? ' · проверен' : '') +
                              (r.files != null ? ` · ${r.files} снимки` : '') +
                              (r.status === 'warning' && r.error ? ` · ${r.error}` : '')}
                        </p>
                      </div>
                      {r.run_url && (
                        <a href={r.run_url} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Подробности">
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="h-5 w-5" />
            Бекъп в приложението
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Втори, по-прост бекъп: данните от таблиците на приложението, всеки ден в 3:00 сутринта.
            Запазват се последните 7. С отметката горе се изпраща и на имейла на администраторите.
          </p>

          <div className="flex items-center gap-3">
            <Button onClick={triggerBackup} disabled={backing}>
              <RefreshCw className={`mr-2 h-4 w-4 ${backing ? 'animate-spin' : ''}`} />
              {backing ? 'Създаване...' : 'Създай бекъп сега'}
            </Button>
          </div>

          {result && (
            <div className="bg-green-50 border border-green-200 rounded-md p-3 text-sm text-green-800">
              {result}
            </div>
          )}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800">
              {error}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Последни бекъпи</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-muted-foreground">Зареждане...</p>
          ) : backups.length === 0 ? (
            <p className="text-sm text-muted-foreground">Няма намерени бекъпи.</p>
          ) : (
            <div className="space-y-2">
              {backups.slice(0, 7).map((b) => (
                <div
                  key={b.name}
                  className="flex items-center justify-between py-2 px-3 border rounded-md"
                >
                  <div>
                    <p className="text-sm font-medium">{b.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(b.created)} · {formatSize(b.size)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => downloadBackup(b.name)}
                  >
                    <Download className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
