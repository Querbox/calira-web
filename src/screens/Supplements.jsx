import { useMemo, useState } from 'react'
import { dayKeyOf } from '../lib/storage'
import { useData, actions } from '../lib/store'
import Icon from '../components/Icon'

const CATEGORIES = [
  'Zellenergie',
  'Membranen & Muskeln',
  'Zyklus & Elektrolyte',
  'Darm & Zellschutz',
  'Eigene Kategorie',
]

function localParts(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  }
}

export default function Supplements() {
  const data = useData()
  const initial = useMemo(() => localParts(), [])
  const [name, setName] = useState('')
  const [category, setCategory] = useState(CATEGORIES[0])
  const [customCategory, setCustomCategory] = useState('')
  const [dose, setDose] = useState('')
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [note, setNote] = useState('')

  const supplements = Array.isArray(data.supplements) ? data.supplements : []
  const recent = [...supplements].sort((a, b) => b.timestamp - a.timestamp).slice(0, 40)
  const observations = useMemo(() => compareDays(data.checkIns, supplements), [data.checkIns, supplements])

  function submit(e) {
    e.preventDefault()
    if (!name.trim() || !date || !time) return
    const timestamp = new Date(`${date}T${time}:00`).getTime()
    if (!Number.isFinite(timestamp)) return
    actions.addSupplement({
      supplementName: name.trim(),
      category: category === 'Eigene Kategorie' ? (customCategory.trim() || 'Eigene Kategorie') : category,
      dosage: dose.trim(),
      note: note.trim(),
      timestamp,
    })
    setName('')
    setDose('')
    setNote('')
    setDate(localParts().date)
    setTime(localParts().time)
  }

  return (
    <>
      <header className="page-header">
        <div className="page-header__eyebrow"><Icon name="spark" size={12} /> Persönliches Tracking</div>
        <h1 className="page-header__title">Nährstoffe & <em>Supplements</em></h1>
      </header>

      <div className="card">
        <div className="section__head" style={{ padding: '0 0 8px' }}>
          <div className="section__title">Einnahme festhalten</div>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: '0 0 16px' }}>
          Trage ein, was du selbst beobachten möchtest. Calira bewertet keine Präparate und gibt keine Einnahmeempfehlungen.
        </p>
        <form onSubmit={submit}>
          <label className="field-label" htmlFor="supplement-name">Präparat oder Nährstoff</label>
          <input id="supplement-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. mein Präparat" maxLength={80} required />

          <label className="field-label" htmlFor="supplement-category" style={{ marginTop: 14 }}>Themenfeld</label>
          <select id="supplement-category" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((item) => <option key={item}>{item}</option>)}
          </select>
          {category === 'Eigene Kategorie' && (
            <input className="input" style={{ marginTop: 8 }} value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} placeholder="Eigene Kategorie" maxLength={50} />
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 14 }}>
            <label>
              <span className="field-label">Menge (optional)</span>
              <input className="input" value={dose} onChange={(e) => setDose(e.target.value)} placeholder="z. B. 1 Kapsel" maxLength={50} />
            </label>
            <label>
              <span className="field-label">Uhrzeit</span>
              <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
            </label>
          </div>
          <label className="field-label" htmlFor="supplement-date" style={{ marginTop: 14 }}>Datum</label>
          <input id="supplement-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />

          <label className="field-label" htmlFor="supplement-note" style={{ marginTop: 14 }}>Notiz (optional)</label>
          <textarea id="supplement-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Eigene Beobachtung oder Kontext" rows={2} maxLength={240} />

          <button className="btn btn-accent btn-block" type="submit" style={{ marginTop: 16 }}>
            <Icon name="check" size={15} /> Einnahme speichern
          </button>
        </form>
      </div>

      <div className="card">
        <div className="section__head" style={{ padding: '0 0 8px' }}>
          <div className="section__title">Persönlicher Verlauf</div>
          <div className="section__meta">letzte 30 Tage</div>
        </div>
        <p className="muted" style={{ fontSize: 12, margin: '0 0 14px' }}>
          Vergleich des durchschnittlichen Schmerzlevels an erfassten Tagen mit und ohne Einnahme desselben Eintrags.
        </p>
        {observations.length === 0 ? (
          <p className="muted" style={{ fontSize: 13 }}>Sobald du Einträge und Check-ins gesammelt hast, erscheinen hier deine persönlichen Tagesvergleiche.</p>
        ) : (
          <ul className="entries">
            {observations.map((item) => (
              <li key={item.key} className="entry">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="entry__title">{item.name}</div>
                  <div className="entry__meta">{item.category}</div>
                  <div className="entry__meta" style={{ marginTop: 6 }}>
                    Mit Einnahme: {formatAvg(item.withAvg)} ({item.withDays} Tage)
                    <br />
                    Ohne Einnahme: {formatAvg(item.withoutAvg)} ({item.withoutDays} Tage)
                  </div>
                </div>
                {item.withAvg != null && item.withoutAvg != null && (
                  <span className="entry__num" aria-label="Unterschied im Mittelwert">
                    {item.withAvg - item.withoutAvg > 0 ? '+' : ''}{(item.withAvg - item.withoutAvg).toFixed(1)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="muted" style={{ fontSize: 11, margin: '14px 0 0', lineHeight: 1.5 }}>
          Das sind zeitliche Beobachtungen, kein Wirkungsnachweis. Unterschiede können auch durch andere Faktoren oder wenige Datenpunkte entstehen.
        </p>
      </div>

      <div className="card">
        <div className="section__head" style={{ padding: '0 0 8px' }}>
          <div className="section__title">Zuletzt erfasst</div>
          <div className="section__meta">{supplements.length} Einträge</div>
        </div>
        {recent.length === 0 ? (
          <p className="muted" style={{ fontSize: 13 }}>Noch keine Einnahmen erfasst.</p>
        ) : (
          <ul className="entries">
            {recent.map((item) => (
              <li key={item.id}>
                <div className="entry">
                  <span className="entry__time">
                    {new Date(item.timestamp).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}
                    <br />
                    {new Date(item.timestamp).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="entry__title">{item.supplementName}</div>
                    <div className="entry__meta">{[item.category, item.dosage].filter(Boolean).join(' · ')}</div>
                    {item.note && <div className="entry__meta">{item.note}</div>}
                  </div>
                  <button className="btn btn-text" onClick={() => actions.remove('supplements', item.id)} aria-label={`${item.supplementName} löschen`}>×</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

function formatAvg(value) {
  return value == null ? '—' : `Ø ${value.toFixed(1)}/10`
}

function compareDays(checkIns, supplements) {
  const cutoff = Date.now() - 30 * 86400000
  const trackedDays = new Map()
  for (const entry of checkIns || []) {
    if (entry.timestamp < cutoff) continue
    const key = dayKeyOf(entry.timestamp)
    const values = trackedDays.get(key) || []
    values.push(entry.painLevel)
    trackedDays.set(key, values)
  }
  const dailyAvg = new Map([...trackedDays].map(([key, values]) => [key, values.reduce((sum, value) => sum + value, 0) / values.length]))
  const intakeDays = new Map()
  for (const entry of supplements || []) {
    if (entry.timestamp < cutoff) continue
    const key = `${(entry.supplementName || '').trim().toLocaleLowerCase()}|${entry.category || ''}`
    if (!key || key.startsWith('|')) continue
    const group = intakeDays.get(key) || { name: entry.supplementName, category: entry.category || 'Eigene Kategorie', days: new Set() }
    group.days.add(dayKeyOf(entry.timestamp))
    intakeDays.set(key, group)
  }
  return [...intakeDays.entries()].map(([key, group]) => {
    const yes = []
    const no = []
    for (const [day, avg] of dailyAvg) {
      if (group.days.has(day)) yes.push(avg)
      else no.push(avg)
    }
    const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
    return { key, ...group, withDays: yes.length, withoutDays: no.length, withAvg: average(yes), withoutAvg: average(no) }
  }).sort((a, b) => a.name.localeCompare(b.name, 'de'))
}
