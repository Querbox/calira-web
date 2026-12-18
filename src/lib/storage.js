import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'

const KEY = 'calira:data:v1'

export const emptyData = () => ({ checkIns: [], medications: [], supplements: [], flares: [], notes: {}, name: '', theme: 'clay', fontMode: 'quiet', scheme: 'light', motion: 'auto' })

function parseData(raw) {
  if (!raw) return emptyData()
  try {
    return { ...emptyData(), ...JSON.parse(raw) }
  } catch {
    return emptyData()
  }
}

function readLocalData() {
  try {
    const raw = localStorage.getItem(KEY)
    return { raw, data: parseData(raw) }
  } catch {
    return { raw: null, data: emptyData() }
  }
}

export async function loadData() {
  const local = readLocalData()
  if (!Capacitor.isNativePlatform()) return local.data

  try {
    const { value } = await Preferences.get({ key: KEY })
    if (value) {
      const data = parseData(value)
      try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { /* Preferences is the native source of truth. */ }
      return data
    }
    // Migrate any existing WebView data into persistent native preferences.
    if (local.raw) await Preferences.set({ key: KEY, value: JSON.stringify(local.data) })
  } catch {
    // Keep the app usable if native preferences are temporarily unavailable.
  }
  return local.data
}

let persistQueue = Promise.resolve()

export function saveData(data) {
  const value = JSON.stringify(data)
  try { localStorage.setItem(KEY, value) } catch { /* Native Preferences remains the durable copy. */ }
  if (Capacitor.isNativePlatform()) {
    persistQueue = persistQueue
      .catch(() => {})
      .then(() => Preferences.set({ key: KEY, value }))
      .catch(() => {})
  }
  return persistQueue
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export function todayKey(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function dayKeyOf(ts) {
  return todayKey(new Date(ts))
}
