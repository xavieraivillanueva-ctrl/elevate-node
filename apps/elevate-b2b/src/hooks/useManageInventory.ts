import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type { InventoryItem } from '../types'
import { DEMO_INVENTORY } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function useManageInventory(businessId?: string) {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchInventory = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setItems(DEMO_INVENTORY)
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setItems([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data, error: sbError } = await supabase
        .from('inventory_stock')
        .select('*')
        .eq('business_id', businessId)
        .order('current_stock', { ascending: true })

      if (sbError) throw sbError
      setItems(
        (data || []).map((r: any) => ({
          id: r.id,
          businessId: r.business_id,
          itemName: r.item_name,
          currentStock: Number(r.current_stock ?? 0),
          minStock: Number(r.min_stock ?? 0),
          unitCost: Number(r.unit_cost ?? 0),
          severity: r.severity || 'sugerida',
          description: r.description || '',
          updatedAt: r.updated_at,
        }))
      )
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos cargar el inventario.'))
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchInventory()
  }, [fetchInventory])

  const createItem = async (payload: {
    itemName: string
    currentStock: number
    minStock: number
    unitCost?: number
    description?: string
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    setSaving(true)
    setError(null)
    try {
      const severity = payload.currentStock <= payload.minStock ? 'critica' : 'sugerida'
      const { data, error: err } = await supabase
        .from('inventory_stock')
        .insert({
          business_id: businessId,
          item_name: payload.itemName.trim(),
          current_stock: Math.max(0, Math.round(payload.currentStock)),
          min_stock: Math.max(0, Math.round(payload.minStock)),
          unit_cost: Math.max(0, Number(payload.unitCost || 0)),
          severity,
          description: payload.description?.trim() || '',
        })
        .select('*')
        .single()
      if (err) throw err
      if (data) {
        setItems(prev => [
          ...prev,
          {
            id: data.id,
            businessId: data.business_id,
            itemName: data.item_name,
            currentStock: Number(data.current_stock ?? 0),
            minStock: Number(data.min_stock ?? 0),
            unitCost: Number(data.unit_cost ?? 0),
            severity: data.severity,
            description: data.description || '',
            updatedAt: data.updated_at,
          },
        ])
      }
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateItem = async (
    itemId: string,
    updates: {
      itemName?: string
      currentStock?: number
      minStock?: number
      unitCost?: number
      description?: string
    }
  ) => {
    setSaving(true)
    setError(null)
    try {
      const current = items.find(i => i.id === itemId)
      const nextStock = updates.currentStock !== undefined ? Math.max(0, Math.round(updates.currentStock)) : (current?.currentStock ?? 0)
      const nextMin = updates.minStock !== undefined ? Math.max(0, Math.round(updates.minStock)) : (current?.minStock ?? 0)
      const nextSeverity = nextStock <= nextMin ? 'critica' : 'sugerida'

      const dbPayload: Record<string, any> = {
        updated_at: new Date().toISOString(),
        severity: nextSeverity,
      }
      if (updates.itemName !== undefined) dbPayload.item_name = updates.itemName.trim()
      if (updates.currentStock !== undefined) dbPayload.current_stock = nextStock
      if (updates.minStock !== undefined) dbPayload.min_stock = nextMin
      if (updates.unitCost !== undefined) dbPayload.unit_cost = Math.max(0, Number(updates.unitCost))
      if (updates.description !== undefined) dbPayload.description = updates.description.trim()

      const { error: err } = await supabase
        .from('inventory_stock')
        .update(dbPayload)
        .eq('id', itemId)
      if (err) throw err

      setItems(prev =>
        prev.map(i =>
          i.id === itemId
            ? {
                ...i,
                itemName: updates.itemName !== undefined ? updates.itemName.trim() : i.itemName,
                currentStock: nextStock,
                minStock: nextMin,
                unitCost: updates.unitCost !== undefined ? Math.max(0, Number(updates.unitCost)) : i.unitCost,
                severity: nextSeverity,
                description: updates.description !== undefined ? updates.description.trim() : i.description,
              }
            : i
        )
      )
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const adjustStock = async (itemId: string, delta: number) => {
    const target = items.find(i => i.id === itemId)
    if (!target) return false
    return updateItem(itemId, { currentStock: Math.max(0, target.currentStock + delta) })
  }

  const deleteItem = async (itemId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { error: err } = await supabase
        .from('inventory_stock')
        .delete()
        .eq('id', itemId)
      if (err) throw err
      setItems(prev => prev.filter(i => i.id !== itemId))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    items,
    loading,
    saving,
    error,
    refetch: fetchInventory,
    createItem,
    updateItem,
    adjustStock,
    deleteItem,
  }
}
