import { useEffect, useState } from 'react'
import { emptyData, loadData, saveData, uid, getStorageIssue, setStorageIssue, subscribeStorageIssue } from './storage.js'

let _state = emptyData()
const listeners = new Set()
let initialized = false

export async function initializeData() {
  if (initialized) return _state
  try {
    _state = await loadData()
  } catch {
    _state = emptyData()
  }
  initialized = true
  listeners.forEach((listener) => listener(_state))
  return _state
}

function set(updater, { allowOverwriteCorrupt = false } = {}) {
  _state = typeof updater === 'function' ? updater(_state) : updater
  listeners.forEach((l) => l(_state))
  saveData(_state, { allowOverwriteCorrupt }).catch((error) => {
    setStorageIssue({
      kind: 'write',
      message: error.message || 'Calira konnte deine Änderung nicht dauerhaft speichern.',
    })
  })
}

export function useData() {
  const [state, setState] = useState(_state)
  useEffect(() => {
    const l = (s) => setState(s)
    listeners.add(l)
    return () => listeners.delete(l)
  }, [])
  return state
}

export function useStorageIssue() {
  const [issue, setIssue] = useState(getStorageIssue())
  useEffect(() => subscribeStorageIssue(setIssue), [])
  return issue
}

export const actions = {
  addCheckIn(entry) {
    set((s) => ({
      ...s,
      checkIns: [...s.checkIns, { id: uid(), timestamp: Date.now(), ...entry }],
    }))
  },
  addMedication(entry) {
    set((s) => ({
      ...s,
      medications: [...s.medications, { id: uid(), timestamp: Date.now(), ...entry }],
    }))
  },
  addSupplement(entry) {
    set((s) => ({
      ...s,
      supplements: [...(s.supplements || []), { id: uid(), timestamp: Date.now(), ...entry }],
    }))
  },
  addFlare(entry) {
    set((s) => ({
      ...s,
      flares: [...s.flares, { id: uid(), startTime: Date.now(), endTime: null, ...entry }],
    }))
  },
  endFlare(id, peakIntensity) {
    set((s) => ({
      ...s,
      flares: s.flares.map((f) => (f.id === id ? { ...f, endTime: Date.now(), peakIntensity } : f)),
    }))
  },
  adjustFlareIntensity(id, delta) {
    set((s) => ({
      ...s,
      flares: s.flares.map((f) =>
        f.id === id
          ? { ...f, peakIntensity: Math.max(1, Math.min(10, (f.peakIntensity || 5) + delta)) }
          : f
      ),
    }))
  },
  remove(kind, id) {
    set((s) => ({ ...s, [kind]: s[kind].filter((x) => x.id !== id) }))
  },
  updateCheckIn(id, patch) {
    set((s) => ({
      ...s,
      checkIns: s.checkIns.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }))
  },
  updateMedication(id, patch) {
    set((s) => ({
      ...s,
      medications: s.medications.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    }))
  },
  updateFlare(id, patch) {
    set((s) => ({
      ...s,
      flares: s.flares.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }))
  },
  reset() {
    set((s) => ({ checkIns: [], medications: [], supplements: [], flares: [], notes: {}, name: s.name }), { allowOverwriteCorrupt: true })
  },
  setName(name) {
    set((s) => ({ ...s, name: (name || '').trim() }))
  },
  setTheme(theme) {
    set((s) => ({ ...s, theme }))
    document.documentElement.setAttribute('data-theme', theme)
  },
  setFontMode(mode) {
    set((s) => ({ ...s, fontMode: mode }))
    document.documentElement.setAttribute('data-font', mode)
  },
  setScheme(scheme) {
    set((s) => ({ ...s, scheme }))
    if (scheme === 'dark') document.documentElement.setAttribute('data-scheme', 'dark')
    else document.documentElement.removeAttribute('data-scheme')
  },
  setMotion(motion) {
    set((s) => ({ ...s, motion }))
    if (motion === 'reduced') document.documentElement.setAttribute('data-motion', 'reduced')
    else document.documentElement.removeAttribute('data-motion')
  },
  importData(json, { merge = false } = {}) {
    if (!json || typeof json !== 'object') throw new Error('Ungültiges Format.')
    const ck = Array.isArray(json.checkIns) ? json.checkIns : null
    const md = Array.isArray(json.medications) ? json.medications : null
    const fl = Array.isArray(json.flares) ? json.flares : null
    const su = Array.isArray(json.supplements) ? json.supplements : null
    if (!ck && !md && !fl && !su) throw new Error('Datei enthält keine erkennbaren Einträge.')

    set((s) => {
      if (merge) {
        const dedupe = (a, b) => {
          const ids = new Set(a.map((x) => x.id))
          const additions = []
          for (const item of b) {
            if (!item || ids.has(item.id)) continue
            ids.add(item.id)
            additions.push(item)
          }
          return [...a, ...additions]
        }
        return {
          ...s,
          checkIns: ck ? dedupe(s.checkIns, ck) : s.checkIns,
          medications: md ? dedupe(s.medications, md) : s.medications,
          supplements: su ? dedupe(s.supplements || [], su) : (s.supplements || []),
          flares: fl ? dedupe(s.flares, fl) : s.flares,
          name: json.name || s.name,
        }
      }
      return {
        ...s,
        checkIns: ck ?? [],
        medications: md ?? [],
        supplements: su ?? [],
        flares: fl ?? [],
        notes: json.notes && typeof json.notes === 'object' ? json.notes : {},
        name: typeof json.name === 'string' ? json.name : s.name,
      }
    }, { allowOverwriteCorrupt: true })
    return {
      checkIns: ck?.length || 0,
      medications: md?.length || 0,
      supplements: su?.length || 0,
      flares: fl?.length || 0,
    }
  },
  async checkForUpdates() {
    // Wipe the service-worker cache and unregister so the next load fetches
    // fresh assets. LocalStorage (and therefore all entries) is untouched.
    try {
      if ('caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations()
        await Promise.all(regs.map((r) => r.unregister()))
      }
    } catch { /* We still reload if cache cleanup is unavailable. */ }
    // Bypass any HTTP cache on the navigation request itself
    window.location.reload()
  },
  seedDemo() {
    const now = Date.now()
    const day = 86400000
    const checkIns = []
    const meds = []
    for (let d = 13; d >= 0; d--) {
      const base = now - d * day
      ;[
        [8, 'morning'],
        [13, 'midday'],
        [20, 'evening'],
      ].forEach(([h, slot]) => {
        const dt = new Date(base)
        dt.setHours(h, 0, 0, 0)
        const variance = Math.sin(d * 0.7 + h * 0.3) * 3 + 4
        const pain = Math.max(0, Math.min(10, Math.round(variance + (d === 2 ? 3 : 0))))
        checkIns.push({
          id: uid(),
          timestamp: dt.getTime(),
          timeSlot: slot,
          painLevel: pain,
          dominantType: ['throbbing', 'pressing', 'dull'][d % 3],
          stressLevel: Math.min(10, pain + 1),
          neckTension: Math.max(0, pain - 1),
          functionalLevel: pain > 6 ? 'severe' : pain > 4 ? 'moderate' : pain > 2 ? 'light' : 'unaffected',
          notes: '',
        })
      })
      if (d % 2 === 0) {
        const dt = new Date(base)
        dt.setHours(14, 30, 0, 0)
        meds.push({
          id: uid(),
          timestamp: dt.getTime(),
          medicationName: 'Ibuprofen 400',
          dosage: '1 Tablette',
          perceivedEffect: 'gut',
          isAcute: true,
        })
      }
    }
    set((s) => ({ ...s, checkIns: [...s.checkIns, ...checkIns], medications: [...s.medications, ...meds] }))
  },
}
