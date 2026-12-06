'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Plus, Pencil, Ban, Loader2, Copy, RotateCcw } from 'lucide-react'
import { Hint, Meta, Note } from '@/components/ui/text'
import { ROLES, ROLE_HINT, ROLE_LABEL, needsStore, rolesOf, sortRoles, type Role } from '@/lib/roles'
import { STATUS_LABEL, lastSignInText, userStatus, type UserStatus } from '@/lib/users/status'

interface UserRow {
  id: string
  display_name: string
  email: string
  role: string
  roles?: string[] | null
  store_id: string | null
  is_active: boolean
  last_sign_in_at: string | null
  created_at: string
}

/** viewerIsCeo: only a CEO gives the CEO role or changes a CEO's account. */
export function UsersManager({ viewerIsCeo = false }: { viewerIsCeo?: boolean }) {
  const [users, setUsers] = useState<UserRow[]>([])
  const [stores, setStores] = useState<{ id: string; name: string; is_warehouse?: boolean }[]>([])
  const [loading, setLoading] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [toast, setToast] = useState('')
  const [toastBad, setToastBad] = useState(false)

  const [formName, setFormName] = useState('')
  const [formEmail, setFormEmail] = useState('')
  const [formRoles, setFormRoles] = useState<Role[]>(['seller'])
  const [formStoreId, setFormStoreId] = useState('')
  const [formPassword, setFormPassword] = useState('')
  const [formSendEmail, setFormSendEmail] = useState(true)
  const [saving, setSaving] = useState(false)
  const [returnedPassword, setReturnedPassword] = useState('')

  const loadUsers = async () => {
    const res = await fetch('/api/users')
    if (res.ok) setUsers(await res.json())
    setLoading(false)
  }

  useEffect(() => { loadUsers() }, [])
  useEffect(() => {
    fetch('/api/stores').then(r => r.json()).then(d => {
      if (Array.isArray(d)) setStores(d)
    }).catch(() => {})
  }, [])

  const genPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
    let pw = ''
    for (let i = 0; i < 12; i++) pw += chars[Math.floor(Math.random() * chars.length)]
    setFormPassword(pw)
  }

  const openNew = () => {
    setEditing(null)
    setFormName(''); setFormEmail(''); setFormRoles(['seller'])
    setFormStoreId(''); setFormSendEmail(true); setReturnedPassword('')
    genPassword()
    setDialogOpen(true)
  }

  const openEdit = (u: UserRow) => {
    setEditing(u)
    setFormName(u.display_name || '')
    setFormEmail(u.email || '')
    setFormRoles(rolesOf(u))
    setFormStoreId(u.store_id || '')
    setFormPassword('')
    setFormSendEmail(false)
    setReturnedPassword('')
    setDialogOpen(true)
  }

  const save = async () => {
    if (!formName || !formEmail) return
    setSaving(true)
    setReturnedPassword('')

    const body: any = {
      display_name: formName,
      email: formEmail,
      roles: formRoles,
      store_id: needsStore(formRoles) ? formStoreId : null,
      send_email: formSendEmail,
    }
    if (formPassword) body.password = formPassword

    try {
      const url = editing ? `/api/users/${editing.id}` : '/api/users'
      const method = editing ? 'PUT' : 'POST'
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)

      if (data.password) {
        // The dialog stays open to show the password; the list behind it is updated already.
        setReturnedPassword(data.password)
        loadUsers()
      } else {
        setDialogOpen(false)
        loadUsers()
      }
    } catch (e: any) {
      showToast(e.message || 'Грешка', true)
    }
    setSaving(false)
  }

  const showToast = (text: string, bad = false, ms = 3000) => {
    setToastBad(bad)
    setToast(text)
    setTimeout(() => setToast(''), ms)
  }

  const deactivate = async (u: UserRow) => {
    if (!confirm(`Деактивиране на ${u.display_name}? Няма да може да влиза, докато не го активирате отново.`)) return
    const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) showToast(data.error || 'Не се деактивира', true)
    loadUsers()
  }

  const activate = async (u: UserRow) => {
    const res = await fetch(`/api/users/${u.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active: true }),
    })
    const data = await res.json().catch(() => ({}))
    showToast(res.ok ? `${u.display_name} може да влиза отново` : (data.error || 'Не се активира'), !res.ok)
    loadUsers()
  }

  const copyPassword = () => {
    navigator.clipboard.writeText(returnedPassword)
    showToast('Паролата е копирана', false, 2000)
  }

  // CEO holds Администратор too: ticking CEO ticks it, and while CEO is ticked
  // Администратор stays on.
  const toggleRole = (r: Role, on: boolean) =>
    setFormRoles(prev => {
      if (!on && r === 'admin' && prev.includes('ceo')) return prev
      const next = on ? [...prev, r, ...(r === 'ceo' ? ['admin' as Role] : [])] : prev.filter(x => x !== r)
      return sortRoles(next)
    })
  // A non-CEO admin cannot touch the CEO tick, nor edit a CEO's account at all.
  const editingCeo = !!editing && rolesOf(editing).includes('ceo')
  const lockedForViewer = editingCeo && !viewerIsCeo

  if (loading) return <div className="p-4 text-muted-foreground">Зареждане...</div>

  // Deactivated people go to the bottom, so the list starts with who works now.
  const list = [...users].sort((a, b) => Number(a.is_active === false) - Number(b.is_active === false))
  const storeName = (u: UserRow) => stores.find(s => s.id === u.store_id)?.name

  return (
    <Card>
      {toast && (
        <div role="status" className={`fixed top-4 right-4 z-50 ${toastBad ? 'bg-red-600' : 'bg-green-600'} text-white px-4 py-3 rounded-lg shadow-lg text-sm`}>{toast}</div>
      )}
      <CardHeader className="flex flex-row items-center justify-between pb-4">
        <CardTitle className="text-lg">Потребители</CardTitle>
        <Button size="sm" onClick={openNew}><Plus className="mr-1.5 h-4 w-4" />Добави</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <Hint>Отметнете ролите на всеки човек: един човек може да има няколко и вижда всичко, което му дават те.</Hint>
        {/* Phone: one card per person, so the buttons are never cut off at the right edge. */}
        <ul className="divide-y rounded-lg border sm:hidden">
          {list.map(u => (
            <li key={u.id} className={`flex items-start gap-2 px-3 py-2.5 ${u.is_active === false ? 'opacity-60' : ''}`} data-testid="user-card">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-medium">{u.display_name}</div>
                <StatusLine u={u} />
                <div className="flex flex-wrap gap-1">
                  {rolesOf(u).map(r => (
                    <Badge key={r} variant="secondary" className={`text-[10px] ${ROLE_TONE[r]}`}>{ROLE_LABEL[r]}</Badge>
                  ))}
                </div>
                {storeName(u) && <Meta>Магазин: {storeName(u)}</Meta>}
              </div>
              <RowActions u={u} canToggle={viewerIsCeo || !rolesOf(u).includes('ceo')} onEdit={openEdit} onDeactivate={deactivate} onActivate={activate} />
            </li>
          ))}
        </ul>

        <div className="hidden overflow-x-auto rounded-lg border sm:block">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Име</th>
                <th className="text-left px-4 py-3 font-medium">Роли</th>
                <th className="text-left px-4 py-3 font-medium hidden md:table-cell">Магазин</th>
                <th className="text-left px-4 py-3 font-medium">Статус</th>
                <th className="w-20" />
              </tr>
            </thead>
            <tbody>
              {list.map(u => (
                <tr key={u.id} className={`border-b last:border-0 hover:bg-slate-50/50 ${u.is_active === false ? 'opacity-60' : ''}`}>
                  <td className="px-4 py-3">
                    <div className="font-medium">{u.display_name}</div>
                    <Meta className="whitespace-nowrap">{u.email}</Meta>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {rolesOf(u).map(r => (
                        <Badge key={r} variant="secondary" className={`text-[10px] ${ROLE_TONE[r]}`}>{ROLE_LABEL[r]}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground hidden md:table-cell">
                    {storeName(u) || '—'}
                  </td>
                  <td className="px-4 py-3"><StatusLine u={u} /></td>
                  <td className="px-2 py-3">
                    <RowActions u={u} canToggle={viewerIsCeo || !rolesOf(u).includes('ceo')} onEdit={openEdit} onDeactivate={deactivate} onActivate={activate} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Add/Edit Dialog */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="sm:max-w-[440px]">
            <DialogHeader>
              <DialogTitle>{editing ? 'Редактирай потребител' : 'Нов потребител'}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-4">
              <div className="space-y-1">
                <Label className="text-xs">Име</Label>
                <Input value={formName} onChange={e => setFormName(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Имейл</Label>
                <Input value={formEmail} onChange={e => setFormEmail(e.target.value)} className="h-9" />
              </div>
              <fieldset className="space-y-1">
                <legend className="text-xs font-medium">Роли <span className="font-normal text-muted-foreground">(може няколко)</span></legend>
                <div className="divide-y rounded-lg border">
                  {ROLES.filter(r => r !== 'ceo' || viewerIsCeo || formRoles.includes('ceo')).map(r => {
                    const disabled = lockedForViewer || (r === 'ceo' && !viewerIsCeo) || (r === 'admin' && formRoles.includes('ceo'))
                    return (
                    <label key={r} className={`flex items-start gap-3 px-3 py-2 ${disabled ? 'opacity-70' : 'cursor-pointer hover:bg-slate-50'}`} data-testid={`role-${r}`}>
                      <input type="checkbox" className="mt-1 h-4 w-4" checked={formRoles.includes(r)} disabled={disabled}
                        onChange={e => toggleRole(r, e.target.checked)} />
                      <span>
                        <span className="block text-sm font-medium">{ROLE_LABEL[r]}</span>
                        <Meta as="span" className="block">{ROLE_HINT[r]}</Meta>
                      </span>
                    </label>
                    )
                  })}
                </div>
                {lockedForViewer && <Note tone="info" small>Това е профил на CEO: ролите му се променят само от CEO.</Note>}
                {formRoles.length === 0 && <Note tone="danger" small>Изберете поне една роля.</Note>}
              </fieldset>
              {needsStore(formRoles) && (
                <div className="space-y-1">
                  <Label className="text-xs">Магазин</Label>
                  <Select value={formStoreId} onValueChange={setFormStoreId}>
                    <SelectTrigger className="h-9"><SelectValue placeholder="Изберете магазина, в който работи" /></SelectTrigger>
                    <SelectContent>
                      {stores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Hint small>Касата се отваря на този магазин. Ако човекът замества другаде, касата пита веднъж на ден.</Hint>
                </div>
              )}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Парола</Label>
                  <button type="button" onClick={genPassword} className="text-xs text-blue-600 hover:underline">
                    Генерирай
                  </button>
                </div>
                <Input
                  value={formPassword}
                  onChange={e => setFormPassword(e.target.value)}
                  className="h-9"
                  placeholder={editing ? 'Остави празно за без промяна' : ''}
                />
              </div>
              {!editing && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={formSendEmail} onChange={e => setFormSendEmail(e.target.checked)} />
                  <span className="text-sm">📧 Изпрати данни за вход на имейла</span>
                </label>
              )}
              {returnedPassword && (
                <Note tone="warn">
                  <p className="font-medium mb-1">Парола: копирайте я, преди да затворите</p>
                  <div className="flex items-center gap-2">
                    <code className="text-sm font-bold bg-white px-2 py-1 rounded border">{returnedPassword}</code>
                    <Button size="sm" variant="outline" onClick={copyPassword}>
                      <Copy className="mr-1 h-3 w-3" />Копирай
                    </Button>
                  </div>
                </Note>
              )}
              <div className="flex justify-end gap-3 pt-2">
                {returnedPassword ? (
                  // Saved already: a second „Създай“ would try to make the same account again.
                  <Button onClick={() => { setDialogOpen(false); setReturnedPassword('') }}>Готово</Button>
                ) : (
                  <>
                    <Button variant="ghost" onClick={() => setDialogOpen(false)}>Отказ</Button>
                    <Button onClick={save} disabled={saving || formRoles.length === 0 || (needsStore(formRoles) && !formStoreId)}>
                      {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                      {editing ? 'Запази' : 'Създай'}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  )
}

const ROLE_TONE: Record<Role, string> = {
  ceo: 'bg-slate-900 text-white',
  admin: 'bg-purple-100 text-purple-800',
  office: 'bg-amber-100 text-amber-800',
  seller: 'bg-blue-100 text-blue-800',
  driver: 'bg-emerald-100 text-emerald-800',
  accountant: 'bg-slate-200 text-slate-800',
}

const STATUS_TONE: Record<UserStatus, string> = {
  active: 'bg-green-100 text-green-800',
  invited: 'bg-amber-100 text-amber-800',
  inactive: 'bg-red-100 text-red-800',
}

/** „Активен · влизал днес“; the last sign-in comes from Supabase Auth. */
function StatusLine({ u }: { u: UserRow }) {
  const status = userStatus(u)
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <Badge variant="secondary" className={`text-[10px] ${STATUS_TONE[status]}`}>{STATUS_LABEL[status]}</Badge>
      {status !== 'invited' && u.last_sign_in_at && (
        <span title={new Date(u.last_sign_in_at).toLocaleString('bg-BG', { timeZone: 'Europe/Sofia' })}>
          <Meta as="span">{lastSignInText(u.last_sign_in_at)}</Meta>
        </span>
      )}
    </div>
  )
}

/** canToggle: a CEO's account is (de)activated only by a CEO. */
function RowActions({ u, canToggle, onEdit, onDeactivate, onActivate }: {
  u: UserRow
  canToggle: boolean
  onEdit: (u: UserRow) => void
  onDeactivate: (u: UserRow) => void
  onActivate: (u: UserRow) => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Промени ${u.display_name}`} onClick={() => onEdit(u)}>
        <Pencil className="h-4 w-4" />
      </Button>
      {!canToggle ? null : u.is_active === false ? (
        <Button size="icon" variant="ghost" className="h-9 w-9 text-green-700" aria-label={`Активирай ${u.display_name}`} title="Активирай отново" onClick={() => onActivate(u)}>
          <RotateCcw className="h-4 w-4" />
        </Button>
      ) : (
        <Button size="icon" variant="ghost" className="h-9 w-9 text-red-500" aria-label={`Деактивирай ${u.display_name}`} title="Деактивирай" onClick={() => onDeactivate(u)}>
          <Ban className="h-4 w-4" />
        </Button>
      )}
    </div>
  )
}
