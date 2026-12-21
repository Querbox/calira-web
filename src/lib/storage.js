import { Capacitor } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'

const KEY = 'calira:data:v1'
let writesBlockedByCorruption = false
let storageIssue = null
const storageIssueListeners = new Set()

export const emptyData = () => ({ checkIns: [], medications: [], supplements: [], flares: [], notes: {}, name: '', theme: 'clay', fontMode: 'quiet', scheme: 'light', motion: 'auto' })

function parseData(raw) {
  if (!raw) return emptyData()
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Datenformat ist ungültig.')
  for (const key of ['checkIns', 'medications', 'supplements', 'flares']) {
    if (parsed[key] != null && !Array.isArray(parsed[key])) throw new Error(`Datenfeld „${key}“ ist ungültig.`)
  }
  if (parsed.notes != null && (typeof parsed.notes !== 'object' || Array.isArray(parsed.notes))) {
    throw new Error('Notizdaten sind ungültig.')
  }
  return { ...emptyData(), ...parsed }
}

export function setStorageIssue(issue) {
  storageIssue = issue
  storageIssueListeners.forEach((listener) => listener(storageIssue))
}

export function getStorageIssue() {
  return storageIssue
}

export function subscribeStorageIssue(listener) {
  storageIssueListeners.add(listener)
  return () => storageIssueListeners.delete(listener)
}

function readLocalData() {
  try {
    const raw = localStorage.getItem(KEY)
    try {
      return { raw, data: parseData(raw), corrupt: false }
    } catch (error) {
      return { raw, data: emptyData(), corrupt: true, error }
    }
  } catch (error) {
    return { raw: null, data: emptyData(), unavailable: true, error }
  }
}

export async function loadData() {
  const local = readLocalData()
  if (!Capacitor.isNativePlatform()) {
    writesBlockedByCorruption = local.corrupt
    if (local.corrupt) {
      setStorageIssue({ kind: 'corrupt', message: 'Calira kann die vorhandenen Tagebuchdaten nicht lesen. Die Originaldaten bleiben unangetastet. Sichere sie zuerst oder importiere eine bekannte Sicherung.' , raw: local.raw })
    } else if (local.unavailable) {
      writesBlockedByCorruption = true
      setStorageIssue({ kind: 'unavailable', message: 'Calira kann den Browserspeicher nicht lesen oder beschreiben. Änderungen sind möglicherweise nicht dauerhaft gespeichert.' })
    }
    return local.data
  }

  try {
    const { value } = await Preferences.get({ key: KEY })
    if (value) {
      let data
      try { data = parseData(value) } catch (error) {
        writesBlockedByCorruption = true
        setStorageIssue({ kind: 'corrupt', message: 'Calira kann die vorhandenen iPhone-Daten nicht lesen. Die Originaldaten bleiben unangetastet. Exportiere eine Sicherung oder importiere eine bekannte Datei.', raw: value, error })
        return emptyData()
      }
      writesBlockedByCorruption = false
      setStorageIssue(null)
      try { localStorage.setItem(KEY, JSON.stringify(data)) } catch { /* Preferences is the native source of truth. */ }
      return data
    }
    // Migrate any existing WebView data into persistent native preferences.
    if (local.raw && !local.corrupt) await Preferences.set({ key: KEY, value: JSON.stringify(local.data) })
    writesBlockedByCorruption = local.corrupt
    if (local.corrupt) setStorageIssue({ kind: 'corrupt', message: 'Calira kann die vorhandenen iPhone-Daten nicht lesen. Die Originaldaten bleiben unangetastet. Exportiere eine Sicherung oder importiere eine bekannte Datei.', raw: local.raw, error: local.error })
  } catch (error) {
    if (local.corrupt) {
      writesBlockedByCorruption = true
      setStorageIssue({ kind: 'corrupt', message: 'Calira kann die vorhandenen iPhone-Daten nicht lesen. Die Originaldaten bleiben unangetastet. Exportiere eine Sicherung oder importiere eine bekannte Datei.', raw: local.raw, error })
    } else if (!local.raw) {
      setStorageIssue({ kind: 'unavailable', message: 'Calira konnte den iPhone-Speicher nicht prüfen. Änderungen sind möglicherweise nicht dauerhaft gespeichert.', error })
    }
    // Keep the app usable, but do not overwrite unreadable legacy data.
  }
  return local.data
}

let persistQueue = Promise.resolve()

export async function saveData(data, { allowOverwriteCorrupt = false } = {}) {
  if (writesBlockedByCorruption && !allowOverwriteCorrupt) {
    throw new Error('Calira hat vorhandene Daten nicht überschrieben. Importiere eine Sicherung oder bestätige das Zurücksetzen.')
  }
  const value = JSON.stringify(data)
  let localError = null
  try { localStorage.setItem(KEY, value) } catch (error) { localError = error }
  if (Capacitor.isNativePlatform()) {
    persistQueue = persistQueue
      .catch(() => {})
      .then(() => Preferences.set({ key: KEY, value }))
    await persistQueue
  } else if (localError) {
    throw new Error(`Calira konnte deine Änderung nicht speichern: ${localError.message || localError}`)
  }
  writesBlockedByCorruption = false
  setStorageIssue(null)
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
