import React, { useState } from 'react'
import {
  Package, Plus, Minus, Trash2, AlertTriangle, Check,
  Pencil, X, Loader2, PackageCheck
} from 'lucide-react'
import type { InventoryItem } from '../types'
import type { VerticalPersonality } from '../data/verticalPersonalities'

interface InventorySectionProps {
  items: InventoryItem[]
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
    description?: string
  }) => Promise<boolean>
  onUpdateItem: (
    itemId: string,
    updates: {
      itemName?: string
      currentStock?: number
      minStock?: number
      unitCost?: number
      description?: string
    }
  ) => Promise<boolean>
  onAdjustStock: (itemId: string, delta: number) => Promise<boolean>
  onDeleteItem: (itemId: string) => Promise<boolean>
}

export const InventorySection: React.FC<InventorySectionProps> = ({
  items,
  loading,
  saving,
  error,
  personality,
  isDemoMode = false,
  onCreateItem,
  onUpdateItem,
  onAdjustStock,
  onDeleteItem,
}) => {
  const [showAdd, setShowAdd] = useState(false)
  const [itemName, setItemName] = useState('')
  const [currentStock, setCurrentStock] = useState('10')
  const [minStock, setMinStock] = useState('5')
  const [unitCost, setUnitCost] = useState('0')
  const [description, setDescription] = useState('')
  const [demoNotice, setDemoNotice] = useState<string | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editStock, setEditStock] = useState(0)
  const [editMin, setEditMin] = useState(0)
  const [editCost, setEditCost] = useState(0)

  const lowStockCount = items.filter(i => i.currentStock <= i.minStock).length
  const totalValue = items.reduce((acc, i) => acc + i.currentStock * i.unitCost, 0)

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
      description,
    })
    if (ok) {
      setItemName('')
      setCurrentStock('10')
      setMinStock('5')
      setUnitCost('0')
      setDescription('')
      setShowAdd(false)
    }
  }

  const startEdit = (item: InventoryItem) => {
    setEditingId(item.id)
    setEditName(item.itemName)
    setEditStock(item.currentStock)
    setEditMin(item.minStock)
    setEditCost(item.unitCost)
  }

  const saveEdit = async (id: string) => {
    if (guardDemo()) return
    const ok = await onUpdateItem(id, {
      itemName: editName,
      currentStock: editStock,
      minStock: editMin,
      unitCost: editCost,
    })
    if (ok) setEditingId(null)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-[#D8B25A]" />
            <span>Inventario e insumos</span>
          </h2>
          <p className="text-xs text-[#8EA3BE] mt-0.5">
            Control de existencias y alertas de reposición para tu {personality.venueNoun} ({personality.label})
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd(v => !v)}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Nuevo insumo
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#8EA3BE]">Insumos registrados</p>
          <p className="text-2xl font-bold text-white mt-1 tabular-nums">{items.length}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#8EA3BE]">Existencia baja</p>
          <p className={`text-2xl font-bold mt-1 tabular-nums ${lowStockCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {lowStockCount}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-[#8EA3BE]">Valor en inventario</p>
          <p className="text-2xl font-bold text-[#E8C875] mt-1 tabular-nums">${totalValue.toLocaleString()} MXN</p>
        </div>
      </div>

      {(error || demoNotice) && (
        <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{demoNotice || error}</span>
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleCreate} className="glass-card-gold rounded-2xl p-4 sm:p-5 space-y-3">
          <p className="text-xs font-bold text-[#D8B25A] uppercase tracking-wider">Registrar nuevo insumo</p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="text-[11px] font-medium text-[#9AB0CA] block mb-1">Nombre del insumo *</label>
              <input
                type="text"
                required
                placeholder={personality.inventoryPlaceholder}
                value={itemName}
                onChange={e => setItemName(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#9AB0CA] block mb-1">Existencia actual</label>
              <input
                type="number"
                min={0}
                required
                value={currentStock}
                onChange={e => setCurrentStock(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-[#9AB0CA] block mb-1">Mínimo deseado</label>
              <input
                type="number"
                min={0}
                required
                value={minStock}
                onChange={e => setMinStock(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-medium text-[#9AB0CA] block mb-1">Costo unitario (MXN)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={unitCost}
                onChange={e => setUnitCost(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[11px] font-medium text-[#9AB0CA] block mb-1">Notas o proveedor (opcional)</label>
              <input
                type="text"
                placeholder="ej. Marca, presentación o proveedor"
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Guardar insumo'}
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 rounded-xl btn-glass text-[#8EA3BE] text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="glass-card rounded-2xl p-10 flex flex-col items-center text-[#8EA3BE]">
          <Loader2 className="w-6 h-6 animate-spin text-[#D8B25A] mb-2" />
          <span className="text-xs">Cargando inventario...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center space-y-2">
          <PackageCheck className="w-8 h-8 text-[#506684] mx-auto" />
          <p className="text-sm font-bold text-white">Tu inventario está vacío</p>
          <p className="text-xs text-[#8EA3BE]">
            Agrega tu primer insumo para recibir avisos cuando se acerque al mínimo.
          </p>
        </div>
      ) : (
        <div className="glass-card rounded-2xl divide-y divide-white/[0.07]">
          {items.map(item => {
            const isLow = item.currentStock <= item.minStock
            const isEditing = editingId === item.id
            return (
              <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {isEditing ? (
                  <div className="flex-1 grid grid-cols-2 sm:grid-cols-5 gap-2 items-center">
                    <input
                      type="text"
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      className="col-span-2 glass-input rounded-lg px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      value={editStock}
                      onChange={e => setEditStock(Number(e.target.value))}
                      className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                      title="Existencia actual"
                    />
                    <input
                      type="number"
                      min={0}
                      value={editMin}
                      onChange={e => setEditMin(Number(e.target.value))}
                      className="glass-input rounded-lg px-2.5 py-1.5 text-xs"
                      title="Mínimo deseado"
                    />
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={editCost}
                        onChange={e => setEditCost(Number(e.target.value))}
                        className="w-20 glass-input rounded-lg px-2 py-1.5 text-xs"
                        title="Costo unitario"
                      />
                      <button
                        type="button"
                        onClick={() => saveEdit(item.id)}
                        className="p-1.5 rounded-lg btn-gold cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1.5 rounded-lg btn-glass text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start gap-3 min-w-0">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${isLow ? 'text-rose-400' : 'text-emerald-400'}`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold text-white truncate">{item.itemName}</p>
                          {isLow ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/18 text-rose-300 border border-rose-400/35">
                              Bajo mínimo
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                              En orden
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#8EA3BE] mt-0.5 tabular-nums">
                          Existencias: <strong className="text-white">{item.currentStock}</strong> / Mín: {item.minStock}
                          {item.unitCost > 0 && ` · Costo: $${item.unitCost.toLocaleString()} MXN`}
                          {item.description && ` · ${item.description}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={saving || item.currentStock <= 0}
                        onClick={() => !guardDemo() && onAdjustStock(item.id, -1)}
                        className="p-1.5 rounded-lg btn-glass text-white hover:border-rose-400/50 disabled:opacity-40 cursor-pointer"
                        title="Descontar 1"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => !guardDemo() && onAdjustStock(item.id, 1)}
                        className="p-1.5 rounded-lg btn-glass text-[#E8C875] hover:border-[#D8B25A] cursor-pointer"
                        title="Sumar 1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(item)}
                        className="p-1.5 rounded-lg btn-glass text-[#8EA3BE] hover:text-white cursor-pointer"
                        title="Editar insumo"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => !guardDemo() && onDeleteItem(item.id)}
                        className="p-1.5 rounded-lg bg-rose-500/12 border border-rose-400/30 text-rose-300 hover:bg-rose-500/22 cursor-pointer"
                        title="Eliminar insumo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
