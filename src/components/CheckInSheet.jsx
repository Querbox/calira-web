import { useEffect, useRef, useState } from 'react'
import { PAIN_TYPES, FUNCTIONAL_LEVELS, SYMPTOMS, painColor, painLabel, slotForTimestamp, slotMeta } from '../lib/pain'
import { actions } from '../lib/store'
import { useSwipe, useDragDownToDismiss } from '../lib/useSwipe'
import { fetchWeather, pressureSignal } from '../lib/weather'
import Icon from './Icon'
import TimePicker from './TimePicker'
import ScalePicker from './ScalePicker'

const SLOT_ICON = { morning: 'sun', midday: 'cloud', evening: 'moon' }

const TRIGGERS = [
  'Wetter', 'Stress', 'Schlafmangel', 'Bildschirm', 'Hunger',
  'Hormonell', 'Lärm', 'Alkohol', 'Nacken', 'Dehydriert',
]
const HEAD_LOCATIONS = ['links', 'rechts', 'beidseitig', 'Stirn', 'Hinterkopf', 'Nacken', 'überall']

export default function CheckInSheet({ defaultSlot, existing, onClose }) {
  const isEdit = !!existing
  const [step, setStep] = useState(0)
  const [timestamp, setTimestamp] = useState(() => existing?.timestamp ?? getDefaultCheckInTime(defaultSlot))
  const [painLevel, setPainLevel] = useState(existing?.painLevel ?? 3)
  // Multi-select: arrays
  const [types, setTypes] = useState(() => {
    if (existing?.dominantTypes) return existing.dominantTypes
    if (existing?.dominantType) return [existing.dominantType]
    return []
  })
  const [headLocation, setHeadLocation] = useState(existing?.headLocation ?? '')
  const [triggers, setTriggers] = useState(() => {
    if (existing?.triggers) return existing.triggers
    return []
  })
  const [symptoms, setSymptoms] = useState(() => {
    if (existing?.symptoms) return existing.symptoms
    return []
  })
  const [functional, setFunctional] = useState(existing?.functionalLevel ?? 'unaffected')
  const [stress, setStress] = useState(existing?.stressLevel ?? 3)
  const [neck, setNeck] = useState(existing?.neckTension ?? 3)
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [weather, setWeather] = useState(existing?.weather ?? null)
  const [weatherLoading, setWeatherLoading] = useState(() => !existing && !existing?.weather)

  const autoSlot = slotForTimestamp(timestamp)
  const currentSlotMeta = slotMeta(autoSlot)

  const sheetRef = useRef(null)
  const stepCount = 6 // pain, type, symptoms, triggers, function, weather+notes

  // Auto-fetch weather on mount (only for new check-ins)
  useEffect(() => {
    if (isEdit || weather) return
    let cancelled = false
    fetchWeather().then((w) => {
      if (!cancelled && w) setWeather(w)
    }).finally(() => { if (!cancelled) setWeatherLoading(false) })
    return () => { cancelled = true }
  }, [isEdit, weather])

  useDragDownToDismiss(sheetRef, {
    onDrag: (dy) => { if (sheetRef.current) sheetRef.current.style.transform = `translateY(${dy}px)` },
    onRelease: (dy) => {
      const el = sheetRef.current
      if (!el) return
      el.style.transform = ''
      if (dy > 140) onClose()
    },
  })

  useSwipe(sheetRef, {
    onLeft: () => setStep((s) => Math.min(s + 1, stepCount - 1)),
    onRight: () => setStep((s) => Math.max(s - 1, 0)),
    threshold: 70,
  })

  function toggleMulti(arr, setArr, val) {
    setArr(arr.includes(val) ? arr.filter((v) => v !== val) : [...arr, val])
  }

  function submit() {
    const payload = {
      timeSlot: autoSlot,
      painLevel,
      dominantType: types[0] || 'unclear', // backward compat
      dominantTypes: types,
      headLocation,
      triggers,
      symptoms,
      stressLevel: stress,
      neckTension: neck,
      functionalLevel: functional,
      notes,
      timestamp,
      weather,
    }
    if (isEdit) actions.updateCheckIn(existing.id, payload)
    else actions.addCheckIn(payload)
    onClose()
  }

  function quickPainFree() {
    // One-tap "schmerzfrei" check-in — minimal data, sensible defaults.
    const payload = {
      timeSlot: autoSlot,
      painLevel: 0,
      dominantType: 'unclear',
      dominantTypes: [],
      triggers: [],
      symptoms: [],
      stressLevel: 0,
      neckTension: 0,
      functionalLevel: 'unaffected',
      notes: '',
      timestamp,
      weather,
    }
    if (isEdit) actions.updateCheckIn(existing.id, payload)
    else actions.addCheckIn(payload)
    onClose()
  }

  function del() {
    if (!isEdit) return
    if (confirm('Diesen Check-in löschen?')) {
      actions.remove('checkIns', existing.id)
      onClose()
    }
  }

  const pressureSig = weather ? pressureSignal(weather.pressureChange3h) : null

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" ref={sheetRef} onClick={(e) => e.stopPropagation()}>
        <div className="sheet__grabber" data-sheet-handle />

        <div className="sheet__head" data-sheet-handle>
          <div>
            <div className="sheet__eyebrow">
              <Icon name={SLOT_ICON[autoSlot]} size={12} />
              {currentSlotMeta?.label} ({currentSlotMeta?.desc}) · {isEdit ? 'bearbeiten' : 'Check-in'}
            </div>
            <h2 className="sheet__title">
              {isEdit ? <>Diesen Moment <em>überschreiben.</em></> : <>Wie geht es <em>gerade?</em></>}
            </h2>
          </div>
          <button className="sheet__close" onClick={onClose} aria-label="Schließen">×</button>
        </div>

        <div className="sheet__steps">
          {Array.from({ length: stepCount }, (_, i) => (
            <div key={i} className={`sheet__step ${i === step ? 'is-active' : ''} ${i < step ? 'is-done' : ''}`} />
          ))}
        </div>
        <p className="sheet__progress" aria-live="polite">Schritt {step + 1} von {stepCount} · {['Schmerzstärke', 'Schmerz beschreiben', 'Begleitsymptome', 'Mögliche Auslöser', 'Alltag und Belastung', 'Wetter und Notiz'][step]}</p>

        {step === 0 && (
          <div className="sheet__body">
            {!isEdit && (
              <button className="painfree-shortcut" onClick={quickPainFree}>
                <div className="painfree-shortcut__icon">
                  <Icon name="check" size={16} />
                </div>
                <div className="painfree-shortcut__body">
                  <div className="painfree-shortcut__title">Gerade schmerzfrei</div>
                  <div className="painfree-shortcut__sub">Tippen — fertig, ohne weitere Fragen</div>
                </div>
                <Icon name="arrow" size={14} className="painfree-shortcut__chev" />
              </button>
            )}
            <div className="dial">
              <div className="dial__num" style={{ color: painColor(painLevel) }}>{painLevel}</div>
              <div className="dial__caption">{painLabel(painLevel)}</div>
            </div>
            <ScalePicker
              value={painLevel}
              onChange={setPainLevel}
              colored
              lowLabel="0 — keine"
              highLabel="10 — sehr stark"
            />
            <TimePicker timestamp={timestamp} onChange={setTimestamp} />
          </div>
        )}

        {step === 1 && (
          <div className="sheet__body">
            <div className="field-label">Charakter des Schmerzes <span style={{ color: 'var(--ink-faint)', fontWeight: 450 }}>· mehrere möglich</span></div>
            <div className="chips">
              {PAIN_TYPES.map((t) => (
                <button
                  key={t.id}
                  className={`chip ${types.includes(t.id) ? 'is-active' : ''}`}
                  onClick={() => toggleMulti(types, setTypes, t.id)}
                >
                  {t.label}
                </button>
              ))}
            <div className="field-label" style={{ marginTop: 18 }}>Wo sitzt der Schmerz? <span style={{ color: 'var(--ink-faint)', fontWeight: 450 }}>· optional</span></div>
            <div className="chips">
              {HEAD_LOCATIONS.map((location) => (
                <button key={location} className={`chip ${headLocation === location ? 'is-active' : ''}`} onClick={() => setHeadLocation(location)}>{location}</button>
              ))}
            </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="sheet__body">
            <div className="field-label">Begleitsymptome <span style={{ color: 'var(--ink-faint)', fontWeight: 450 }}>· mehrere möglich, optional</span></div>
            <p className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
              Was fühlst du noch außer dem Kopfschmerz selbst?
            </p>
            <div className="chips">
              {SYMPTOMS.map((s) => (
                <button
                  key={s.id}
                  className={`chip ${symptoms.includes(s.id) ? 'is-active' : ''}`}
                  onClick={() => toggleMulti(symptoms, setSymptoms, s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="sheet__body">
            <div className="field-label">Vermutete Auslöser <span style={{ color: 'var(--ink-faint)', fontWeight: 450 }}>· mehrere möglich, optional</span></div>
            <div className="chips">
              {TRIGGERS.map((t) => (
                <button
                  key={t}
                  className={`chip ${triggers.includes(t) ? 'is-active' : ''}`}
                  onClick={() => toggleMulti(triggers, setTriggers, t)}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="sheet__body">
            <div className="field-label">Funktionale Einschränkung</div>
            <div className="chips">
              {FUNCTIONAL_LEVELS.map((f) => (
                <button key={f.id} className={`chip ${functional === f.id ? 'is-active' : ''}`} onClick={() => setFunctional(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
            <SliderField label="Stresslevel" value={stress} onChange={setStress} />
            <SliderField label="Nackenverspannung" value={neck} onChange={setNeck} />
          </div>
        )}

        {step === 5 && (
          <div className="sheet__body">
            {weather && (
              <div className="weather-card">
                <div className="weather-card__head">
                  <Icon name="cloud" size={14} />
                  <span className="weather-card__title">Wetter beim Check-in</span>
                  {weatherLoading && <span className="weather-card__loading">lädt…</span>}
                </div>
                <div className="weather-card__row">
                  <div className="weather-card__stat">
                    <div className="weather-card__val">{weather.temperature}°</div>
                    <div className="weather-card__lbl">{weather.weatherLabel}</div>
                  </div>
                  <div className="weather-card__stat">
                    <div className="weather-card__val">{weather.pressure} hPa</div>
                    <div className="weather-card__lbl">Luftdruck</div>
                  </div>
                  {pressureSig && (
                    <div className={`weather-card__stat weather-card__stat--${pressureSig.level}`}>
                      <div className="weather-card__val">{pressureSig.icon} {weather.pressureChange3h > 0 ? '+' : ''}{weather.pressureChange3h}</div>
                      <div className="weather-card__lbl">{pressureSig.label} (3h)</div>
                    </div>
                  )}
                </div>
                {pressureSig && (pressureSig.level === 'drop-strong' || pressureSig.level === 'drop') && (
                  <div className="weather-card__warn">
                    <Icon name="bolt" size={12} /> Druckabfall — häufiger Migräne-Trigger
                  </div>
                )}
              </div>
            )}
            {!weather && !weatherLoading && (
              <div className="weather-card weather-card--empty">
                <Icon name="cloud" size={14} />
                <span>Kein Wetter verfügbar (Standort nicht freigegeben)</span>
              </div>
            )}

            <div className="field-label">Notiz (optional)</div>
            <textarea
              className="textarea"
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Auslöser, besondere Umstände…"
            />
            {isEdit && (
              <button className="btn btn-danger btn-block" onClick={del} style={{ marginTop: 8 }}>
                <Icon name="trash" size={14} /> Diesen Eintrag löschen
              </button>
            )}
          </div>
        )}

        <div className="sheet__actions">
          {step > 0 ? (
            <button className="btn btn-ghost" onClick={() => setStep(step - 1)}>
              <Icon name="arrow" size={14} style={{ transform: 'rotate(180deg)' }} /> zurück
            </button>
          ) : <span />}
          {step < stepCount - 1 ? (
            <button className="btn btn-primary" onClick={() => setStep(step + 1)}>
              weiter <Icon name="arrow" size={14} />
            </button>
          ) : (
            <button className="btn btn-accent" onClick={submit}>
              <Icon name="check" size={14} /> {isEdit ? 'überschreiben' : 'eintragen'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function getDefaultCheckInTime(slot) {
  const now = new Date()
  if (!slot || slotForTimestamp(now.getTime()) === slot) return now.getTime()
  const defaultHours = { morning: 8, midday: 13, evening: 20 }
  now.setHours(defaultHours[slot] ?? now.getHours(), 0, 0, 0)
  return now.getTime()
}

function SliderField({ label, value, onChange }) {
  return (
    <div className="slider-field">
      <div className="slider-field__head">
        <span className="slider-field__label">{label}</span>
        <span className="slider-field__value">{value} / 10</span>
      </div>
      <ScalePicker value={value} onChange={onChange} />
    </div>
  )
}
