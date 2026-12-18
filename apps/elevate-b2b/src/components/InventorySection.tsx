import React, { useState, useMemo } from 'react'
import {
  Package, Plus, Minus, Trash2, AlertTriangle, Check,
  Pencil, X, Loader2, PackageCheck, FlaskConical, History, ArrowUpRight, ArrowDownRight
} from 'lucide-react'
import type { InventoryItem, InventoryMovement, Service, ServiceInventoryRecipeItem } from '../types'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import { INVENTORY_UNITS } from '../hooks/useManageInventory'

interface InventorySectionProps {
  items: InventoryItem[]
  recipes: ServiceInventoryRecipeItem[]
  movements: InventoryMovement[]
  services: Service[]
  loading: boolean
  saving: boolean
  error: string | null
  personality: VerticalPersonality
  isDemoMode?: boolean
  onCreateItem: (payload: {
    itemName: string
    currentStock: number
    minStock: number
    unitCost?: number
    unitLabel?: string
    description?: string
  }) => Promise<boolean>
  onUpdateItem: (
    itemId: string,
    updates: {
      itemName?: string
      currentStock?: number
      minStock?: number
      unitCost?: number
      unitLabel?: string
      description?: string
    }
  ) => Promise<boolean>
  onAdjustStock: (itemId: string, delta: number, reason?: string) => Promise<boolean>
  onDeleteItem: (itemId: string) => Promise<boolean>
  onUpsertRecipeItem: (serviceId: string, inventoryItemId: string, quantityPerService: number) => Promise<boolean>
  onDeleteRecipeItem: (recipeId: string) => Promise<boolean>
}

export const InventorySection: React.FC<InventorySectionProps> = ({
  items,
  recipes,
  movements,
  services,
  loading,
  saving,
  error,
  personality,
  isDemoMode = false,
  onCreateItem,
  onUpdateItem,
  onAdjustStock,
  onDeleteItem,
  onUpsertRecipeItem,
  onDeleteRecipeItem,
}) => {
  const [subTab, setSubTab] = useState<'stock' | 'recipes' | 'kardex'>('stock')
  const [showAdd, setShowAdd] = useState(false)
  const [itemName, setItemName] = useState('')
  const [currentStock, setCurrentStock] = useState('10')
  const [minStock, setMinStock] = useState('3')
  const [unitCost, setUnitCost] = useState('0')
  const [unitLabel, setUnitLabel] = useState<string>('pzas')
  const [description, setDescription] = useState('')
  const [demoNotice, setDemoNotice] = useState<string | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editStock, setEditStock] = useState('0')
  const [editMin, setEditMin] = useState('0')
  const [editCost, setEditCost] = useState('0')
  const [editUnit, setEditUnit] = useState('pzas')

  // Recipe builder state
  const [selectedServiceId, setSelectedServiceId] = useState<string>('')
  const [recipeItemId, setRecipeItemId] = useState<string>('')
  const [recipeQty, setRecipeQty] = useState<string>('1')

  const lowStockCount = items.filter(i => i.currentStock <= i.minStock).length
  const totalValue = items.reduce((acc, i) => acc + i.currentStock * i.unitCost, 0)

  const serviceCapacity = useMemo(() => {
    return services.map(svc => {
      const svcRecipes = recipes.filter(r => r.serviceId === svc.id)
      if (svcRecipes.length === 0) {
        return { service: svc, recipes: svcRecipes, achievable: null as number | null, unitCost: 0, margin: svc.price, bottleneck: null as string | null }
      }
      let minCanMake = Infinity
      let bottleneckName: string | null = null
      let costSum = 0
      for (const rc of svcRecipes) {
        const stockItem = items.find(i => i.id === rc.inventoryItemId)
        const avail = stockItem ? stockItem.currentStock : Number(rc.currentStock ?? 0)
        const uCost = stockItem ? stockItem.unitCost : Number(rc.unitCost ?? 0)
        const qty = Math.max(0.001, Number(rc.quantityPerService || 0))
        const canMake = Math.floor(avail / qty)
        if (canMake < minCanMake) {
          minCanMake = canMake
          bottleneckName = `${stockItem?.itemName || rc.itemName || 'Insumo'} (${avail} ${stockItem?.unitLabel || rc.unitLabel || ''})`
        }
        costSum += qty * uCost
      }
      const roundCost = Math.round(costSum * 100) / 100
      return {
        service: svc,
        recipes: svcRecipes,
        achievable: Number.isFinite(minCanMake) ? minCanMake : 0,
        unitCost: roundCost,
        margin: Math.round((svc.price - roundCost) * 100) / 100,
        bottleneck: bottleneckName,
      }
    })
  }, [services, recipes, items])

  const guardDemo = () => {
    if (!isDemoMode) return false
    setDemoNotice('Estás explorando la demostración. Inicia sesión con tu cuenta para editar el inventario.')
    setTimeout(() => setDemoNotice(null), 4000)
    return true
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !itemName.trim()) return
    const ok = await onCreateItem({
      itemName,
      currentStock: Number(currentStock) || 0,
      minStock: Number(minStock) || 0,
      unitCost: Number(unitCost) || 0,
      unitLabel,
      description,
    })
    if (ok) {
      setItemName('')
      setCurrentStock('10')
      setMinStock('3')
      setUnitCost('0')
      setUnitLabel('pzas')
      setDescription('')
      setShowAdd(false)
    }
  }

  const startEdit = (item: InventoryItem) => {
    setEditingId(item.id)
    setEditName(item.itemName)
    setEditStock(String(item.currentStock))
    setEditMin(String(item.minStock))
    setEditCost(String(item.unitCost))
    setEditUnit(item.unitLabel || 'pzas')
  }

  const saveEdit = async (id: string) => {
    if (guardDemo()) return
    const ok = await onUpdateItem(id, {
      itemName: editName,
      currentStock: Number(editStock) || 0,
      minStock: Number(editMin) || 0,
      unitCost: Number(editCost) || 0,
      unitLabel: editUnit,
    })
    if (ok) setEditingId(null)
  }

  const handleAddRecipe = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo()) return
    const svcId = selectedServiceId || services[0]?.id
    const itemId = recipeItemId || items[0]?.id
    const qty = Number(recipeQty)
    if (!svcId || !itemId || !Number.isFinite(qty) || qty <= 0) return
    const ok = await onUpsertRecipeItem(svcId, itemId, qty)
    if (ok) setRecipeQty('1')
  }

  const activeServiceId = selectedServiceId || services[0]?.id || ''

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-[#D8B25A]" />
            <span>Inventario inteligente (BOM)</span>
          </h2>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            Control de stock decimal, recetas por servicio con descuento automático y kardex de consumo.
          </p>
        </div>
        {subTab === 'stock' && (
          <button
            type="button"
            onClick={() => !guardDemo() && setShowAdd(v => !v)}
            className="px-4 py-2.5 rounded-xl btn-gold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            {showAdd ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{showAdd ? 'Cancelar' : 'Nuevo insumo'}</span>
          </button>
        )}
      </div>

      {/* Sub-tabs */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { id: 'stock' as const, label: 'Insumos y stock', icon: Package },
          { id: 'recipes' as const, label: 'Recetas y capacidad', icon: FlaskConical },
          { id: 'kardex' as const, label: 'Kardex de consumo', icon: History },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition cursor-pointer ${
              subTab === t.id
                ? 'bg-[#D8B25A]/15 text-[#F4D584] border-[#D8B25A]/45'
                : 'bg-white/[0.03] text-[#8B93A7] border-white/[0.08] hover:text-white'
            }`}
          >
            <t.icon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t.label}</span>
          </button>
        ))}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] text-[#8B93A7]">Insumos registrados</p>
          <p className="text-xl font-bold text-white tabular-nums mt-0.5">{items.length}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] text-[#8B93A7]">Por surtir (alerta)</p>
          <p className={`text-xl font-bold tabular-nums mt-0.5 ${lowStockCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {lowStockCount}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] text-[#8B93A7]">Valor en stock</p>
          <p className="text-xl font-bold text-[#D8B25A] tabular-nums mt-0.5">${Math.round(totalValue).toLocaleString()}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] text-[#8B93A7]">Recetas activas</p>
          <p className="text-xl font-bold text-sky-400 tabular-nums mt-0.5">{recipes.length}</p>
        </div>
      </div>

      {(demoNotice || error) && (
        <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 font-medium">
          {demoNotice || error}
        </div>
      )}

      {/* SUB-TAB 1: INSUMOS Y STOCK */}
      {subTab === 'stock' && (
        <div className="space-y-4">
          {showAdd && (
            <form onSubmit={handleCreate} className="glass-card-gold rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Agregar insumo</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  required
                  value={itemName}
                  onChange={e => setItemName(e.target.value)}
                  placeholder={personality.inventoryPlaceholder}
                  className="lg:col-span-2 glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={currentStock}
                  onChange={e => setCurrentStock(e.target.value)}
                  placeholder="Stock actual"
                  className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={minStock}
                  onChange={e => setMinStock(e.target.value)}
                  placeholder="Mínimo alerta"
                  className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
                <select
                  value={unitLabel}
                  onChange={e => setUnitLabel(e.target.value)}
                  className="glass-input rounded-xl px-3.5 py-2.5 text-sm bg-[#0F172A]"
                >
                  {INVENTORY_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={unitCost}
                  onChange={e => setUnitCost(e.target.value)}
                  placeholder="Costo por unidad ($ MXN)"
                  className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
                <input
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Proveedor o nota (opcional)"
                  className="sm:col-span-2 glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>
              <button type="submit" disabled={saving} className="px-5 py-2.5 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50">
                {saving ? 'Guardando...' : 'Guardar insumo'}
              </button>
            </form>
          )}

          {loading ? (
            <div className="glass-card rounded-2xl p-10 text-center text-xs text-[#9AA3B8] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" /> Cargando insumos...
            </div>
          ) : items.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-2">
              <PackageCheck className="w-10 h-10 text-[#6E778B] mx-auto" />
              <p className="text-sm font-bold text-white">Aún no registras insumos</p>
              <p className="text-xs text-[#8B93A7]">
                Agrega tus productos consumibles (ml, gotas, tiras, pzas) para calcular cuántos servicios puedes dar.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map(item => {
                const isLow = item.currentStock <= item.minStock
                const isEditing = editingId === item.id
                return (
                  <div
                    key={item.id}
                    className={`glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
                      isLow ? 'border-rose-500/40 bg-rose-500/[0.04]' : 'border-white/[0.08]'
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex-1 grid grid-cols-2 sm:grid-cols-6 gap-2">
                        <input value={editName} onChange={e => setEditName(e.target.value)} className="col-span-2 glass-input rounded-lg px-2.5 py-1.5 text-xs" />
                        <input type="number" step="any" value={editStock} onChange={e => setEditStock(e.target.value)} className="glass-input rounded-lg px-2.5 py-1.5 text-xs" />
                        <input type="number" step="any" value={editMin} onChange={e => setEditMin(e.target.value)} className="glass-input rounded-lg px-2.5 py-1.5 text-xs" />
                        <input type="number" step="any" value={editCost} onChange={e => setEditCost(e.target.value)} className="glass-input rounded-lg px-2.5 py-1.5 text-xs" />
                        <select value={editUnit} onChange={e => setEditUnit(e.target.value)} className="glass-input rounded-lg px-2 py-1.5 text-xs bg-[#0F172A]">
                          {INVENTORY_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-white">{item.itemName}</h4>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            isLow
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          }`}>
                            {isLow ? 'Surtir pronto' : 'OK'}
                          </span>
                        </div>
                        <p className="text-xs text-[#9AA3B8] mt-0.5 tabular-nums">
                          Stock: <strong className="text-white">{item.currentStock} {item.unitLabel}</strong>
                          {' '}· Mínimo: {item.minStock} {item.unitLabel}
                          {' '}· Costo unit.: ${item.unitCost.toLocaleString()} MXN
                        </p>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isEditing ? (
                        <>
                          <button type="button" onClick={() => void saveEdit(item.id)} className="p-2 rounded-lg bg-emerald-500/20 text-emerald-300 cursor-pointer"><Check className="w-4 h-4" /></button>
                          <button type="button" onClick={() => setEditingId(null)} className="p-2 rounded-lg bg-white/[0.06] text-[#9AA3B8] cursor-pointer"><X className="w-4 h-4" /></button>
                        </>
                      ) : (
                        <>
                          <button type="button" onClick={() => !guardDemo() && void onAdjustStock(item.id, -1)} className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white cursor-pointer" title="Restar 1"><Minus className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => !guardDemo() && void onAdjustStock(item.id, 1)} className="p-2 rounded-lg bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 text-[#F4D584] cursor-pointer" title="Sumar 1"><Plus className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => startEdit(item)} className="p-2 rounded-lg bg-white/[0.06] text-[#9AA3B8] hover:text-white cursor-pointer"><Pencil className="w-3.5 h-3.5" /></button>
                          <button type="button" onClick={() => !guardDemo() && window.confirm(`¿Eliminar "${item.itemName}"?`) && void onDeleteItem(item.id)} className="p-2 rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: RECETAS Y CAPACIDAD */}
      {subTab === 'recipes' && (
        <div className="space-y-4">
          <form onSubmit={handleAddRecipe} className="glass-card-gold rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#D8B25A]" />
              <span>Vincular insumo a un servicio (Receta BOM)</span>
            </h3>
            <p className="text-[11px] text-[#9AA3B8]">
              Al marcar una cita como <strong>Completada</strong>, el sistema descontará automáticamente estas cantidades del inventario.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                value={activeServiceId}
                onChange={e => setSelectedServiceId(e.target.value)}
                className="glass-input rounded-xl px-3 py-2.5 text-xs bg-[#0F172A]"
              >
                {services.map(s => (
                  <option key={s.id} value={s.id}>{s.name} (${s.price})</option>
                ))}
              </select>
              <select
                value={recipeItemId || items[0]?.id || ''}
                onChange={e => setRecipeItemId(e.target.value)}
                className="glass-input rounded-xl px-3 py-2.5 text-xs bg-[#0F172A]"
              >
                {items.map(i => (
                  <option key={i.id} value={i.id}>{i.itemName} ({i.currentStock} {i.unitLabel})</option>
                ))}
              </select>
              <input
                type="number"
                step="any"
                min="0.001"
                required
                value={recipeQty}
                onChange={e => setRecipeQty(e.target.value)}
                placeholder="Cantidad por cita (ej. 0.5)"
                className="glass-input rounded-xl px-3 py-2.5 text-xs"
              />
              <button
                type="submit"
                disabled={saving || services.length === 0 || items.length === 0}
                className="py-2.5 px-4 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
              >
                Agregar a receta
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {serviceCapacity.map(({ service, recipes: svcRecipes, achievable, unitCost, margin, bottleneck }) => (
              <div key={service.id} className="glass-card rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white">{service.name}</h4>
                    <p className="text-[11px] text-[#9AA3B8] tabular-nums">
                      Precio: <strong className="text-white">${service.price.toLocaleString()}</strong>
                      {svcRecipes.length > 0 && (
                        <>
                          {' '}· Costo insumos: <strong className="text-amber-300">${unitCost.toLocaleString()}</strong>
                          {' '}· Margen bruto: <strong className="text-emerald-400">${margin.toLocaleString()}</strong>
                        </>
                      )}
                    </p>
                  </div>
                  {achievable !== null ? (
                    <span className={`px-3 py-1 rounded-full text-xs font-bold border tabular-nums ${
                      achievable <= 3
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                        : achievable <= 10
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    }`}>
                      Alcanza para {achievable} {achievable === 1 ? 'servicio' : 'servicios'}
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-white/[0.05] text-[#8B93A7]">
                      Sin receta asignada
                    </span>
                  )}
                </div>

                {bottleneck && achievable !== null && achievable <= 5 && (
                  <p className="text-[11px] text-rose-300 flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Cuello de botella / surtir pronto: <strong>{bottleneck}</strong></span>
                  </p>
                )}

                {svcRecipes.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {svcRecipes.map(rc => (
                      <div key={rc.id} className="flex items-center justify-between text-xs bg-white/[0.03] rounded-xl px-3 py-2">
                        <span className="text-[#C7CFDF]">
                          <strong className="text-white">{rc.itemName}</strong> · Consume {rc.quantityPerService} {rc.unitLabel} por cita
                        </span>
                        <button
                          type="button"
                          onClick={() => !guardDemo() && void onDeleteRecipeItem(rc.id)}
                          className="text-rose-400 hover:text-rose-300 p-1 cursor-pointer"
                          title="Quitar de la receta"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: KARDEX */}
      {subTab === 'kardex' && (
        <div className="space-y-2.5">
          {movements.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center text-xs text-[#9AA3B8]">
              Aún no hay movimientos de inventario. Se registrarán automáticamente al surtir o al completar citas con receta.
            </div>
          ) : (
            movements.map(m => {
              const isIn = m.quantityDelta > 0
              return (
                <div key={m.id} className="glass-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isIn ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'
                    }`}>
                      {isIn ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{m.itemName}</p>
                      <p className="text-[11px] text-[#9AA3B8] truncate">{m.reason || m.movementType}</p>
                      <p className="text-[10px] text-[#6E778B]">
                        {new Date(m.createdAt).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className={`text-sm font-bold ${isIn ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {isIn ? '+' : ''}{m.quantityDelta} {m.unitLabel}
                    </p>
                    <p className="text-[10px] text-[#8B93A7]">
                      {m.stockBefore} → {m.stockAfter}
                    </p>
                  </div>
                </div>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}
