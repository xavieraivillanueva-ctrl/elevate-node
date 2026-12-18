import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type { InventoryItem, InventoryMovement, ServiceInventoryRecipeItem } from '../types'
import { DEMO_INVENTORY } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const INVENTORY_UNITS = ['pzas', 'ml', 'g', 'gotas', 'tiras', 'pares', 'usos'] as const

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

export function useManageInventory(businessId?: string) {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [recipes, setRecipes] = useState<ServiceInventoryRecipeItem[]>([])
  const [movements, setMovements] = useState<InventoryMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchInventory = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setItems(DEMO_INVENTORY.map(i => ({ ...i, unitLabel: (i as any).unitLabel || 'pzas' })))
      setRecipes([])
      setMovements([])
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setItems([])
      setRecipes([])
      setMovements([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [stockRes, recipeRes, movRes] = await Promise.all([
        supabase
          .from('inventory_stock')
          .select('*')
          .eq('business_id', businessId)
          .order('current_stock', { ascending: true }),
        supabase
          .from('service_inventory_items')
          .select('*, inventory_stock ( item_name, unit_label, current_stock, unit_cost )')
          .eq('business_id', businessId),
        supabase
          .from('inventory_movements')
          .select('*, inventory_stock ( item_name, unit_label )')
          .eq('business_id', businessId)
          .order('created_at', { ascending: false })
          .limit(60),
      ])

      if (stockRes.error) throw stockRes.error
      setItems(
        (stockRes.data || []).map((r: any) => ({
          id: r.id,
          businessId: r.business_id,
          itemName: r.item_name,
          currentStock: round3(Number(r.current_stock ?? 0)),
          minStock: round3(Number(r.min_stock ?? 0)),
          unitCost: Number(r.unit_cost ?? 0),
          unitLabel: r.unit_label || 'pzas',
          severity: r.severity || 'sugerida',
          description: r.description || '',
          updatedAt: r.updated_at,
        }))
      )

      if (!recipeRes.error && recipeRes.data) {
        setRecipes(
          recipeRes.data.map((rc: any) => ({
            id: rc.id,
            businessId: rc.business_id,
            serviceId: rc.service_id,
            inventoryItemId: rc.inventory_item_id,
            quantityPerService: round3(Number(rc.quantity_per_service ?? 0)),
            itemName: rc.inventory_stock?.item_name || 'Insumo',
            unitLabel: rc.inventory_stock?.unit_label || 'pzas',
            currentStock: round3(Number(rc.inventory_stock?.current_stock ?? 0)),
            unitCost: Number(rc.inventory_stock?.unit_cost ?? 0),
          }))
        )
      } else {
        setRecipes([])
      }

      if (!movRes.error && movRes.data) {
        setMovements(
          movRes.data.map((m: any) => ({
            id: m.id,
            businessId: m.business_id,
            inventoryItemId: m.inventory_item_id,
            itemName: m.inventory_stock?.item_name || 'Insumo',
            unitLabel: m.inventory_stock?.unit_label || 'pzas',
            appointmentId: m.appointment_id || null,
            movementType: m.movement_type,
            quantityDelta: round3(Number(m.quantity_delta ?? 0)),
            stockBefore: round3(Number(m.stock_before ?? 0)),
            stockAfter: round3(Number(m.stock_after ?? 0)),
            reason: m.reason || null,
            createdAt: m.created_at,
          }))
        )
      } else {
        setMovements([])
      }
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos cargar el inventario.'))
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchInventory()
  }, [fetchInventory])

  const logMovement = async (params: {
    inventoryItemId: string
    movementType: 'restock' | 'consume' | 'adjust' | 'reversal'
    stockBefore: number
    stockAfter: number
    reason: string
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return
    const delta = round3(params.stockAfter - params.stockBefore)
    if (delta === 0) return
    await supabase.from('inventory_movements').insert({
      business_id: businessId,
      inventory_item_id: params.inventoryItemId,
      movement_type: params.movementType,
      quantity_delta: delta,
      stock_before: round3(params.stockBefore),
      stock_after: round3(params.stockAfter),
      reason: params.reason,
    })
  }

  const createItem = async (payload: {
    itemName: string
    currentStock: number
    minStock: number
    unitCost?: number
    unitLabel?: string
    description?: string
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    setSaving(true)
    setError(null)
    try {
      const nextStock = Math.max(0, round3(payload.currentStock))
      const nextMin = Math.max(0, round3(payload.minStock))
      const severity = nextStock <= nextMin ? 'critica' : 'sugerida'
      const { data, error: err } = await supabase
        .from('inventory_stock')
        .insert({
          business_id: businessId,
          item_name: payload.itemName.trim(),
          current_stock: nextStock,
          min_stock: nextMin,
          unit_cost: Math.max(0, Number(payload.unitCost || 0)),
          unit_label: payload.unitLabel || 'pzas',
          severity,
          description: payload.description?.trim() || '',
        })
        .select('*')
        .single()
      if (err) throw err
      if (data) {
        await logMovement({
          inventoryItemId: data.id,
          movementType: 'restock',
          stockBefore: 0,
          stockAfter: nextStock,
          reason: 'Stock inicial registrado',
        })
        await fetchInventory()
      }
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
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
      unitLabel?: string
      description?: string
    },
    movementReason?: string
  ) => {
    setSaving(true)
    setError(null)
    try {
      const current = items.find(i => i.id === itemId)
      const prevStock = current?.currentStock ?? 0
      const nextStock = updates.currentStock !== undefined ? Math.max(0, round3(updates.currentStock)) : prevStock
      const nextMin = updates.minStock !== undefined ? Math.max(0, round3(updates.minStock)) : (current?.minStock ?? 0)
      const nextSeverity = nextStock <= nextMin ? 'critica' : 'sugerida'

      const dbPayload: Record<string, any> = {
        updated_at: new Date().toISOString(),
        severity: nextSeverity,
      }
      if (updates.itemName !== undefined) dbPayload.item_name = updates.itemName.trim()
      if (updates.currentStock !== undefined) dbPayload.current_stock = nextStock
      if (updates.minStock !== undefined) dbPayload.min_stock = nextMin
      if (updates.unitCost !== undefined) dbPayload.unit_cost = Math.max(0, Number(updates.unitCost))
      if (updates.unitLabel !== undefined) dbPayload.unit_label = updates.unitLabel
      if (updates.description !== undefined) dbPayload.description = updates.description.trim()

      const { error: err } = await supabase
        .from('inventory_stock')
        .update(dbPayload)
        .eq('id', itemId)
      if (err) throw err

      if (updates.currentStock !== undefined && nextStock !== prevStock) {
        await logMovement({
          inventoryItemId: itemId,
          movementType: nextStock > prevStock ? 'restock' : 'adjust',
          stockBefore: prevStock,
          stockAfter: nextStock,
          reason: movementReason || (nextStock > prevStock ? 'Entrada / reabastecimiento manual' : 'Ajuste manual de stock'),
        })
      }

      await fetchInventory()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const adjustStock = async (itemId: string, delta: number, reason?: string) => {
    const target = items.find(i => i.id === itemId)
    if (!target) return false
    return updateItem(
      itemId,
      { currentStock: Math.max(0, round3(target.currentStock + delta)) },
      reason || (delta > 0 ? `Resurtido (+${delta} ${target.unitLabel})` : `Ajuste (${delta} ${target.unitLabel})`)
    )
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
      setRecipes(prev => prev.filter(r => r.inventoryItemId !== itemId))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const upsertRecipeItem = async (serviceId: string, inventoryItemId: string, quantityPerService: number) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    setSaving(true)
    setError(null)
    try {
      const qty = Math.max(0.001, round3(quantityPerService))
      const { error: err } = await supabase
        .from('service_inventory_items')
        .upsert(
          {
            business_id: businessId,
            service_id: serviceId,
            inventory_item_id: inventoryItemId,
            quantity_per_service: qty,
          },
          { onConflict: 'service_id,inventory_item_id' }
        )
      if (err) throw err
      await fetchInventory()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const deleteRecipeItem = async (recipeId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { error: err } = await supabase
        .from('service_inventory_items')
        .delete()
        .eq('id', recipeId)
      if (err) throw err
      setRecipes(prev => prev.filter(r => r.id !== recipeId))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    items,
    recipes,
    movements,
    loading,
    saving,
    error,
    refetch: fetchInventory,
    createItem,
    updateItem,
    adjustStock,
    deleteItem,
    upsertRecipeItem,
    deleteRecipeItem,
  }
}
