import { useMemo, useState } from 'react'
import { dayKeyOf } from '../lib/storage'
import { useData, actions } from '../lib/store'
import Icon from '../components/Icon'

function localParts(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  }
}

const EMPTY_SUPPLEMENTS = []

export default function Supplements() {
  const data = useData()
  const initial = useMemo(() => localParts(), [])
  const [name, setName] = useState('')
  const [dose, setDose] = useState('')
  const [date, setDate] = useState(initial.date)
  const [time, setTime] = useState(initial.time)
  const [note, setNote] = useState('')

  const supplements = Array.isArray(data.supplements) ? data.supplements : EMPTY_SUPPLEMENTS
  const recent = [...supplements].sort((a, b) => b.timestamp - a.timestamp).slice(0, 40)
  const suggestions = [...new Set(supplements.map((item) => item.supplementName).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'de'))
  const observations = useMemo(() => compareDays(data.checkIns, supplements), [data.checkIns, supplements])

  function submit(e) {
    e.preventDefault()
    if (!name.trim()) return
    const now = new Date()
    const timestamp = new Date(`${date || localParts(now).date}T${time || localParts(now).time}:00`).getTime()
    if (!Number.isFinite(timestamp)) return
    actions.addSupplement({
      supplementName: name.trim(),
      dosage: dose.trim(),
      note: note.trim(),
      timestamp,
    })
    setName('')
    setDose('')
    setNote('')
    setDate(localParts().date)
    setTime(localParts().time)
    document.getElementById('supplement-name')?.focus()
  }

  return (
    <>
      <header className="page-header">
        <div className="page-header__eyebrow"><Icon name="pill" size={12} /> Einfach festhalten</div>
        <h1 className="page-header__title">Meine <em>Supplements</em></h1>
      </header>

      <section className="card supplement-card" aria-labelledby="supplement-form-title">
        <div className="section__head" style={{ padding: '0 0 8px' }}>
          <div className="section__title" id="supplement-form-title">Was hast du genommen?</div>
        </div>
        <p className="muted supplement-card__intro">
          Ein kurzer Eintrag reicht. Calira gibt keine Einnahmeempfehlungen.
        </p>
        <form onSubmit={submit} className="supplement-form">
          <label className="field-label" htmlFor="supplement-name">Name</label>
          <input
            id="supplement-name"
            className="input supplement-form__name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="z. B. Magnesium"
            list="supplement-suggestions"
            maxLength={80}
            autoComplete="off"
            required
          />
          <datalist id="supplement-suggestions">
            {suggestions.map((item) => <option key={item} value={item} />)}
          </datalist>

          <label className="field-label" htmlFor="supplement-dose">Menge (optional)</label>
          <input
            id="supplement-dose"
            className="input"
            value={dose}
            onChange={(e) => setDose(e.target.value)}
            placeholder="z. B. 1 Kapsel"
            maxLength={50}
          />

          <details className="supplement-form__details">
            <summary>Anderen Zeitpunkt oder Notiz hinzufügen</summary>
            <div className="supplement-form__details-body">
              <label>
                <span className="field-label">Datum</span>
                <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label>
                <span className="field-label">Uhrzeit</span>
                <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
              <label className="supplement-form__note">
                <span className="field-label">Notiz (optional)</span>
                <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Was möchtest du dir merken?" rows={2} maxLength={240} />
              </label>
            </div>
          </details>

          <button className="btn btn-accent btn-block supplement-form__submit" type="submit">
            <Icon name="check" size={15} /> Einnahme speichern
          </button>
        </form>
      </section>

      <section className="card" aria-labelledby="supplement-observations-title">
        <div className="section__head" style={{ padding: '0 0 8px' }}>
          <div className="section__title" id="supplement-observations-title">Deine Einträge im Vergleich</div>
          <div className="section__meta">letzte 30 Tage</div>
        </div>
        <p className="muted supplement-card__copy">
          Durchschnittliche Check-ins an Tagen mit und ohne erfasste Einnahme.
        </p>
        {observations.length === 0 ? (
          <p className="supplement-empty">Mit ein paar Einträgen und Check-ins kannst du hier deinen Verlauf vergleichen.</p>
        ) : (
          <ul className="supplement-observations">
            {observations.map((item) => (
              <li className="supplement-observation" key={item.key}>
                <div className="supplement-observation__name">{item.name}</div>
                <div className="supplement-observation__values">
                  <span>Mit Einnahme <strong>{formatAvg(item.withAvg)}</strong><small>{item.withDays} {item.withDays === 1 ? 'Tag' : 'Tage'}</small></span>
                  <span>Ohne Einnahme <strong>{formatAvg(item.withoutAvg)}</strong><small>{item.withoutDays} {item.withoutDays === 1 ? 'Tag' : 'Tage'}</small></span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="supplement-card__fineprint">
          Das zeigt nur zeitliche Überschneidungen, keine Wirkung. Wenige Tage und andere Einflüsse können den Vergleich verändern.
        </p>
      </section>

      <section className="card" aria-labelledby="supplement-recent-title">
        <div className="section__head" style={{ padding: '0 0 8px' }}>
          <div className="section__title" id="supplement-recent-title">Zuletzt erfasst</div>
          <div className="section__meta">{supplements.length} {supplements.length === 1 ? 'Eintrag' : 'Einträge'}</div>
        </div>
        {recent.length === 0 ? (
          <p className="supplement-empty">Deine Einträge erscheinen hier.</p>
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
                  <div className="supplement-entry__body">
                    <div className="entry__title">{item.supplementName}</div>
                    {item.dosage && <div className="entry__meta">{item.dosage}</div>}
                    {item.note && <div className="entry__meta">{item.note}</div>}
                  </div>
                  <button className="btn btn-text supplement-entry__delete" onClick={() => actions.remove('supplements', item.id)} aria-label={`${item.supplementName} löschen`}>Löschen</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

function formatAvg(value) {
  return value == null ? '—' : `${value.toFixed(1)} von 10`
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
    const name = (entry.supplementName || '').trim()
    const key = name.toLocaleLowerCase()
    if (!key) continue
    const group = intakeDays.get(key) || { name, days: new Set() }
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
