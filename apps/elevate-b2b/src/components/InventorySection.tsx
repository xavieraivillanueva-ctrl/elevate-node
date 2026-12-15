import React, { useState } from 'react'
import {
  ShoppingCart, Plus, Minus, Trash2, AlertTriangle, Check,
  Pencil, X, Loader2, PackageCheck
} from 'lucide-react'
import type { InventoryItem } from '../types'

interface InventorySectionProps {
  items: InventoryItem[]
  loading: boolean
  saving: boolean
  error: string | null
  categoryLabel: string
  categoryIcon: string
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
  categoryLabel,
  categoryIcon,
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

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editStock, setEditStock] = useState(0)
  const [editMin, setEditMin] = useState(0)
  const [editCost, setEditCost] = useState(0)

  const lowStockCount = items.filter(i => i.currentStock <= i.minStock).length
  const totalValue = items.reduce((acc, i) => acc + i.currentStock * i.unitCost, 0)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!itemName.trim()) return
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
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <ShoppingCart className="w-5 h-5 text-[#00F0FF]" />
            <span>Inventario & Insumos en Vivo</span>
          </h2>
          <p className="text-xs text-[#8CA4C0] mt-0.5">
            Control real de stock para {categoryLabel} ({categoryIcon}) conectado a Supabase
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd(v => !v)}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider hover:shadow-[0_0_15px_rgba(0,240,255,0.4)] transition cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Nuevo Insumo
        </button>
      </div>

      {/* KPIs rápidos de Inventario */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-3.5">
          <p className="text-[10px] font-bold text-[#8CA4C0] uppercase">Insumos Registrados</p>
          <p className="text-xl font-black text-white mt-1">{items.length}</p>
        </div>
        <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-3.5">
          <p className="text-[10px] font-bold text-[#8CA4C0] uppercase">Alertas Stock Bajo</p>
          <p className={`text-xl font-black mt-1 ${lowStockCount > 0 ? 'text-red-400' : 'text-[#00D4AA]'}`}>
            {lowStockCount}
          </p>
        </div>
        <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-3.5">
          <p className="text-[10px] font-bold text-[#8CA4C0] uppercase">Valor en Stock</p>
          <p className="text-xl font-black text-[#E5A93C] mt-1">${totalValue.toLocaleString()}</p>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-bold">
          ⚠️ {error}
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleCreate} className="bg-[#0D1B2E] border border-[#00F0FF]/40 rounded-2xl p-4 space-y-3">
          <p className="text-xs font-black text-[#00F0FF] uppercase tracking-wider">Registrar Nuevo Insumo</p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Nombre del Insumo *</label>
              <input
                type="text"
                required
                placeholder="ej. Adhesivo Grado Médico"
                value={itemName}
                onChange={e => setItemName(e.target.value)}
                className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Stock Actual</label>
              <input
                type="number"
                min={0}
                required
                value={currentStock}
                onChange={e => setCurrentStock(e.target.value)}
                className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Stock Mínimo</label>
              <input
                type="number"
                min={0}
                required
                value={minStock}
                onChange={e => setMinStock(e.target.value)}
                className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Costo Unitario (MXN)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={unitCost}
                onChange={e => setUnitCost(e.target.value)}
                className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Notas / Proveedor (opcional)</label>
              <input
                type="text"
                placeholder="ej. Marca, presentación o proveedor"
                value={description}
                onChange={e => setDescription(e.target.value)}
                className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Guardar Insumo'}
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 rounded-xl border border-[#1C2F4A] text-[#8CA4C0] text-xs font-bold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-10 flex flex-col items-center text-[#8CA4C0]">
          <Loader2 className="w-6 h-6 animate-spin text-[#00F0FF] mb-2" />
          <span className="text-xs">Cargando inventario desde la nube...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-8 text-center space-y-2">
          <PackageCheck className="w-8 h-8 text-[#3A4F6A] mx-auto" />
          <p className="text-sm font-bold text-white">Tu inventario está vacío</p>
          <p className="text-xs text-[#8CA4C0]">
            Agrega tu primer insumo con "Nuevo Insumo" para recibir alertas automáticas cuando baje del mínimo.
          </p>
        </div>
      ) : (
        <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl divide-y divide-[#1C2F4A]">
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
                      className="col-span-2 bg-[#111D35] border border-[#00F0FF] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                    <input
                      type="number"
                      min={0}
                      value={editStock}
                      onChange={e => setEditStock(Number(e.target.value))}
                      className="bg-[#111D35] border border-[#1C2F4A] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      title="Stock actual"
                    />
                    <input
                      type="number"
                      min={0}
                      value={editMin}
                      onChange={e => setEditMin(Number(e.target.value))}
                      className="bg-[#111D35] border border-[#1C2F4A] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                      title="Stock mínimo"
                    />
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={editCost}
                        onChange={e => setEditCost(Number(e.target.value))}
                        className="w-20 bg-[#111D35] border border-[#1C2F4A] rounded-lg px-2 py-1.5 text-xs text-white outline-none"
                        title="Costo unitario"
                      />
                      <button
                        type="button"
                        onClick={() => saveEdit(item.id)}
                        className="p-1.5 rounded-lg bg-[#00F0FF] text-[#070E1A] cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1.5 rounded-lg bg-[#1C2F4A] text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start gap-3 min-w-0">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${isLow ? 'text-red-400' : 'text-[#00D4AA]'}`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-black text-white truncate">{item.itemName}</p>
                          {isLow ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-red-500/20 text-red-300 border border-red-500/40">
                              Stock Crítico
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              OK
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#8CA4C0] mt-0.5">
                          Stock: <strong className="text-white">{item.currentStock}</strong> / Mín: {item.minStock}
                          {item.unitCost > 0 && ` · Costo: $${item.unitCost.toLocaleString()} MXN`}
                          {item.description && ` · ${item.description}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={saving || item.currentStock <= 0}
                        onClick={() => onAdjustStock(item.id, -1)}
                        className="p-1.5 rounded-lg bg-[#111D35] border border-[#1C2F4A] text-white hover:border-red-400 disabled:opacity-40 cursor-pointer"
                        title="Salida rápida (-1)"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onAdjustStock(item.id, 1)}
                        className="p-1.5 rounded-lg bg-[#111D35] border border-[#1C2F4A] text-[#00F0FF] hover:border-[#00F0FF] cursor-pointer"
                        title="Entrada rápida (+1)"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(item)}
                        className="p-1.5 rounded-lg bg-[#111D35] border border-[#1C2F4A] text-[#8CA4C0] hover:text-white cursor-pointer"
                        title="Editar insumo"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onDeleteItem(item.id)}
                        className="p-1.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 cursor-pointer"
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
