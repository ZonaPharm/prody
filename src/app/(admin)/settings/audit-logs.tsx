'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DateField } from '@/components/ui/date-field'
import { sofiaDateTime } from '@/lib/date-utils'
import { usableDate, sofiaDayStartIso, sofiaDayEndIso } from '@/lib/date-ranges'
import { ACTION_GROUPS, actionLabel } from '@/lib/audit-labels'


export function AuditLogs() {
  const [logs, setLogs] = useState<any[]>([])
  const [type, setType] = useState('action')
  const [action, setAction] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams({ type, limit: '200' })
    if (action && action !== '__all__') params.set('action', action)
    // Whole Sofia days; a time with no zone was read as UTC (the day started at 02:00).
    if (usableDate(from)) params.set('from', sofiaDayStartIso(from))
    if (usableDate(to)) params.set('to', sofiaDayEndIso(to))
    const res = await fetch(`/api/audit-logs?${params}`)
    const data = await res.json()
    setLogs(Array.isArray(data) ? data : [])
    setLoading(false)
  }, [type, action, from, to])

  useEffect(() => { load() }, [load])

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="text-lg">Логове</CardTitle>
      </CardHeader>
      <CardContent>
        {/* Custom tab buttons */}
        <div className="flex gap-1 mb-4 bg-muted rounded-md p-1 w-fit">
          <button
            onClick={() => { setType('action'); setAction('') }}
            className={`px-3 py-1.5 text-sm font-medium rounded-sm transition-colors ${
              type === 'action' ? 'bg-white text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            📋 Действия
          </button>
          <button
            onClick={() => { setType('auth'); setAction('') }}
            className={`px-3 py-1.5 text-sm font-medium rounded-sm transition-colors ${
              type === 'auth' ? 'bg-white text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            🔑 Вход/Изход
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          {type === 'action' && (
            <Select value={action || '__all__'} onValueChange={v => setAction(v === '__all__' ? '' : v)}>
              <SelectTrigger className="w-[200px] h-8 text-xs"><SelectValue placeholder="Всички действия" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">Всички действия</SelectItem>
                {ACTION_GROUPS.map(g => (
                  <SelectGroup key={g.title}>
                    <SelectLabel className="text-[11px] text-muted-foreground">{g.title}</SelectLabel>
                    {Object.entries(g.actions).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          )}
          {type === 'auth' && (
            <Select value={action || '__all__'} onValueChange={v => setAction(v === '__all__' ? '' : v)}>
              <SelectTrigger className="w-[160px] h-8 text-xs"><SelectValue placeholder="Всички" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">Всички</SelectItem>
                <SelectItem value="login">Вход</SelectItem>
                <SelectItem value="logout">Изход</SelectItem>
              </SelectContent>
            </Select>
          )}
          <DateField value={from} onChange={setFrom} allowEmpty aria-label="От" className="w-[150px] h-8" inputClassName="md:text-xs" />
          <DateField value={to} onChange={setTo} allowEmpty aria-label="До" className="w-[150px] h-8" inputClassName="md:text-xs" />
        </div>

        {loading ? (
          <div className="text-center py-8 text-muted-foreground text-xs">Зареждане...</div>
        ) : logs.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground text-xs">
            Няма записи за този избор.
          </div>
        ) : type === 'action' ? (
          <div className="rounded-lg border overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className="text-left px-4 py-2 font-medium text-xs">Час</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Потребител</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Действие</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Детайли</th>
                </tr>
              </thead>
              <tbody>
                {logs.map(l => (
                  <tr key={l.id} className="border-b last:border-0 hover:bg-slate-50/50">
                    <td className="px-4 py-2 text-xs text-muted-foreground whitespace-nowrap">{sofiaDateTime(l.created_at)}</td>
                    <td className="px-4 py-2 text-xs">{l.user_name || '—'}</td>
                    <td className="px-4 py-2 text-xs">{actionLabel(l.action)}</td>
                    <td className="px-4 py-2 text-xs text-muted-foreground">{l.details || l.entity_type || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-lg border overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className="text-left px-4 py-2 font-medium text-xs">Час</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Потребител</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Действие</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Статус</th>
                  <th className="text-left px-4 py-2 font-medium text-xs">Детайли</th>
                </tr>
              </thead>
              <tbody>
                {logs.map(l => (
                  <tr key={l.id} className="border-b last:border-0 hover:bg-slate-50/50">
                    <td className="px-4 py-2 text-xs text-muted-foreground whitespace-nowrap">{sofiaDateTime(l.created_at)}</td>
                    <td className="px-4 py-2 text-xs">{l.user_name || l.details || '—'}</td>
                    <td className="px-4 py-2 text-xs">{actionLabel(l.action)}</td>
                    <td className="px-4 py-2 text-xs">
                      <Badge variant="secondary" className={`text-[10px] ${l.status === 'success' ? 'bg-green-100 text-green-800' : l.status === 'failed' ? 'bg-red-100 text-red-800' : 'bg-slate-100'}`}>
                        {l.status === 'success' ? '✅ Успех' : l.status === 'failed' ? '❌ Грешка' : l.status || '—'}
                      </Badge>
                    </td>
                    <td className="px-4 py-2 text-xs text-muted-foreground">{l.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
