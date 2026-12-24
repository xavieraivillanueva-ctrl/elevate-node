import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { Check, CheckCircle2, ClipboardCheck, Download, Loader2, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { ComplianceLog, ComplianceTask } from '../types'
import { exportComplianceLogsCsv } from '../lib/csvExport'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const SANITARY_TEMPLATE_TASKS: Array<{ title: string; category: string; frequency: string }> = [
  { title: 'Limpieza y desinfección de estaciones de trabajo', category: 'higiene', frequency: 'diaria' },
  { title: 'Cambio y esterilización de barbicida', category: 'esterilizacion', frequency: 'diaria' },
  { title: 'Sanitización profunda de áreas comunes y sanitarios', category: 'higiene', frequency: 'diaria' },
  { title: 'Retiro y disposición de residuos generales', category: 'residuos', frequency: 'diaria' },
  { title: 'Monitoreo y control de fauna nociva', category: 'cofepris', frequency: 'semanal' },
  { title: 'Bitácora y protocolo de recolección RPBI', category: 'rpbi', frequency: 'semanal' },
]

interface ComplianceSectionProps {
  businessId?: string
  businessName: string
  businessSlug?: string
  operatorName: string
  isDemoMode?: boolean
}

function getMexicoDateKey(iso?: string): string {
  const dt = iso ? new Date(iso) : new Date()
  return dt.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
}

export const ComplianceSection: React.FC<ComplianceSectionProps> = ({
  businessId,
  businessName,
  businessSlug,
  operatorName,
  isDemoMode = false,
}) => {
  const [tasks, setTasks] = useState<ComplianceTask[]>([])
  const [logs, setLogs] = useState<ComplianceLog[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({})
  const [newTitle, setNewTitle] = useState('')
  const [newCategory, setNewCategory] = useState('higiene')
  const [newFrequency, setNewFrequency] = useState('diaria')

  const loadData = useCallback(async () => {
    if (isDemoMode || !businessId || !UUID_REGEX.test(businessId)) {
      setTasks([])
      setLogs([])
      return
    }
    setLoading(true)
    setErrorMsg(null)
    try {
      const [tasksRes, logsRes] = await Promise.all([
        supabase
          .from('compliance_tasks')
          .select('*')
          .eq('business_id', businessId)
          .eq('is_active', true)
          .order('created_at', { ascending: true }),
        supabase
          .from('compliance_logs')
          .select('*')
          .eq('business_id', businessId)
          .order('completed_at', { ascending: false })
          .limit(200),
      ])
      if (tasksRes.error) throw tasksRes.error
      if (logsRes.error) throw logsRes.error
      setTasks((tasksRes.data || []) as ComplianceTask[])
      setLogs((logsRes.data || []) as ComplianceLog[])
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudieron cargar las bitácoras sanitarias.')
    } finally {
      setLoading(false)
    }
  }, [businessId, isDemoMode])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const todayKey = getMexicoDateKey()
  const taskMap = useMemo(() => {
    const m = new Map<string, ComplianceTask>()
    for (const t of tasks) m.set(t.id, t)
    return m
  }, [tasks])

  const completedTodayIds = useMemo(() => {
    const s = new Set<string>()
    for (const l of logs) {
      if (getMexicoDateKey(l.completed_at) === todayKey) s.add(l.task_id)
    }
    return s
  }, [logs, todayKey])

  const handleLoadTemplate = async () => {
    if (isDemoMode || !businessId || !UUID_REGEX.test(businessId)) return
    setBusyId('template')
    setErrorMsg(null)
    try {
      const existingTitles = new Set(tasks.map(t => t.title.trim().toLowerCase()))
      const missing = SANITARY_TEMPLATE_TASKS.filter(t => !existingTitles.has(t.title.toLowerCase()))
      if (missing.length === 0) {
        setBusyId(null)
        return
      }
      const { error } = await supabase.from('compliance_tasks').insert(
        missing.map(t => ({
          business_id: businessId,
          title: t.title,
          category: t.category,
          frequency: t.frequency,
          is_active: true,
        }))
      )
      if (error) throw error
      await loadData()
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo cargar la plantilla sanitaria.')
    } finally {
      setBusyId(null)
    }
  }

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemoMode || !businessId || !newTitle.trim()) return
    setBusyId('add')
    setErrorMsg(null)
    try {
      const { error } = await supabase.from('compliance_tasks').insert({
        business_id: businessId,
        title: newTitle.trim(),
        category: newCategory,
        frequency: newFrequency,
        is_active: true,
      })
      if (error) throw error
      setNewTitle('')
      await loadData()
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo crear la tarea.')
    } finally {
      setBusyId(null)
    }
  }

  const handleCheckIn = async (task: ComplianceTask) => {
    if (isDemoMode || !businessId) return
    setBusyId(task.id)
    setErrorMsg(null)
    try {
      const { error } = await supabase.from('compliance_logs').insert({
        business_id: businessId,
        task_id: task.id,
        completed_by_name: operatorName || 'Administrador',
        completed_at: new Date().toISOString(),
        notes: noteDraft[task.id]?.trim() || null,
      })
      if (error) throw error
      setNoteDraft(prev => ({ ...prev, [task.id]: '' }))
      await loadData()
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo registrar el cumplimiento.')
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteTask = async (taskId: string) => {
    if (isDemoMode || !window.confirm('¿Desactivar esta tarea sanitaria? Su historial previo permanecerá guardado.')) return
    setBusyId(taskId)
    try {
      const { error } = await supabase.from('compliance_tasks').update({ is_active: false }).eq('id', taskId)
      if (error) throw error
      await loadData()
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo desactivar la tarea.')
    } finally {
      setBusyId(null)
    }
  }

  const handleExportCsv = () => {
    exportComplianceLogsCsv({
      businessName,
      businessSlug,
      rows: logs.map(l => {
        const t = taskMap.get(l.task_id)
        return {
          completedAt: new Date(l.completed_at).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' }),
          taskTitle: t?.title || 'Tarea archivada',
          category: t?.category || 'general',
          frequency: t?.frequency || 'diaria',
          completedByName: l.completed_by_name,
          notes: l.notes,
        }
      }),
    })
  }

  return (
    <div className="space-y-5">
      <div className="glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <span>Bitácoras Sanitarias (COFEPRIS / RPBI)</span>
          </h2>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            Cumplimiento de hoy: <strong className="text-white">{completedTodayIds.size}/{tasks.length}</strong> tareas registradas con firma y sello de tiempo.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={busyId === 'template' || isDemoMode}
            onClick={() => void handleLoadTemplate()}
            className="px-3.5 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busyId === 'template' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ClipboardCheck className="w-3.5 h-3.5" />}
            <span>Cargar plantilla sanitaria</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="p-2 rounded-xl btn-glass text-[#C7CFDF] cursor-pointer"
            title="Actualizar bitácora"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Alta rápida */}
      <form onSubmit={handleAddTask} className="glass-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-6">
          <label className="text-[11px] text-[#9AA3B8] block mb-1">Nueva tarea sanitaria</label>
          <input
            value={newTitle}
            onChange={e => setNewTitle(e.target.value)}
            placeholder="Ej. Cambio de navajas y desinfección de máquinas"
            className="w-full glass-input rounded-xl px-3 py-2 text-xs"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] text-[#9AA3B8] block mb-1">Categoría</label>
          <select value={newCategory} onChange={e => setNewCategory(e.target.value)} className="w-full glass-input rounded-xl px-2.5 py-2 text-xs bg-[#0F172A]">
            <option value="higiene">Higiene</option>
            <option value="esterilizacion">Esterilización</option>
            <option value="rpbi">RPBI</option>
            <option value="residuos">Residuos</option>
            <option value="cofepris">COFEPRIS</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="text-[11px] text-[#9AA3B8] block mb-1">Frecuencia</label>
          <select value={newFrequency} onChange={e => setNewFrequency(e.target.value)} className="w-full glass-input rounded-xl px-2.5 py-2 text-xs bg-[#0F172A]">
            <option value="diaria">Diaria</option>
            <option value="semanal">Semanal</option>
            <option value="mensual">Mensual</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={busyId === 'add' || !newTitle.trim() || isDemoMode}
          className="sm:col-span-2 py-2 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Agregar</span>
        </button>
      </form>

      {/* Checklist operativo de hoy */}
      <div className="space-y-2.5">
        {tasks.length === 0 ? (
          <div className="glass-card rounded-2xl p-8 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-[#D8B25A] mx-auto opacity-70" />
            <p className="text-xs font-bold text-white">Sin tareas sanitarias configuradas</p>
            <p className="text-[11px] text-[#8B93A7]">
              Usa "Cargar plantilla sanitaria" para instalar el checklist base COFEPRIS / RPBI en un clic.
            </p>
          </div>
        ) : tasks.map(t => {
          const doneToday = completedTodayIds.has(t.id)
          return (
            <div key={t.id} className="glass-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-bold text-white">{t.title}</p>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.06] text-[#C7CFDF] border border-white/10 uppercase">
                    {t.category}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/30 capitalize">
                    {t.frequency}
                  </span>
                  {doneToday && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Hecho hoy
                    </span>
                  )}
                </div>
                <input
                  value={noteDraft[t.id] || ''}
                  onChange={e => setNoteDraft(prev => ({ ...prev, [t.id]: e.target.value }))}
                  placeholder="Observaciones opcionales (lote, proveedor, etc.)"
                  className="mt-2 w-full lg:max-w-md glass-input rounded-lg px-2.5 py-1.5 text-[11px]"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === t.id || isDemoMode}
                  onClick={() => void handleCheckIn(t)}
                  className="px-4 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {busyId === t.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>{doneToday ? 'Registrar otro' : 'Marcar hecho'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyId === t.id || isDemoMode}
                  onClick={() => void handleDeleteTask(t.id)}
                  className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 cursor-pointer"
                  title="Desactivar tarea"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Historial auditable */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08]">
          <h3 className="text-xs font-bold text-white uppercase tracking-wider">
            Historial auditable ({logs.length} registros)
          </h3>
        </div>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-[#8B93A7]">
                <th className="py-2.5 px-4">Fecha / Hora</th>
                <th className="py-2.5 px-3">Tarea</th>
                <th className="py-2.5 px-3">Responsable</th>
                <th className="py-2.5 px-4">Notas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-[#8B93A7]">
                    Aún no hay registros de cumplimiento.
                  </td>
                </tr>
              ) : logs.map(l => (
                <tr key={l.id}>
                  <td className="py-2.5 px-4 text-[#C7CFDF] whitespace-nowrap tabular-nums">
                    {new Date(l.completed_at).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'short' })}
                  </td>
                  <td className="py-2.5 px-3 font-semibold text-white">{taskMap.get(l.task_id)?.title || 'Tarea archivada'}</td>
                  <td className="py-2.5 px-3 text-emerald-300 font-medium">{l.completed_by_name}</td>
                  <td className="py-2.5 px-4 text-[#9AA3B8]">{l.notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
