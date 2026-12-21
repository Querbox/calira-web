import { useEffect, useRef, useState } from 'react'
import { actions, useData } from '../lib/store'
import Icon from './Icon'

const STUN = [{ urls: 'stun:stun.l.google.com:19302' }]
const MAX_TRANSFER_BYTES = 5 * 1024 * 1024
const CHUNK_SIZE = 12000

function waitForIce(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Die Verbindung konnte nicht vorbereitet werden. Bitte versuche es noch einmal.')), 20000)
    const done = () => {
      if (pc.iceGatheringState !== 'complete') return
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', done)
      resolve()
    }
    pc.addEventListener('icegatheringstatechange', done)
  })
}

function QR({ value, label }) {
  const ref = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    import('qrcode').then(({ default: QRCode }) => QRCode.toCanvas(ref.current, value, { errorCorrectionLevel: 'L', margin: 2, width: 300, color: { dark: '#201b16', light: '#ffffff' } }))
      .catch(() => { if (active) setError('Der Code ist zu groß. Bitte versuche es erneut.') })
    return () => { active = false }
  }, [value])
  return <div className="device-transfer__qr-wrap">
    {error ? <p className="device-transfer__error">{error}</p> : <canvas ref={ref} aria-label={label} />}
  </div>
}

function QRScanner({ onScan, onCancel }) {
  const video = useRef(null)
  const onScanRef = useRef(onScan)
  const [error, setError] = useState('')
  useEffect(() => { onScanRef.current = onScan }, [onScan])
  useEffect(() => {
    let active = true
    let controls
    import('@zxing/browser').then(({ BrowserQRCodeReader }) => {
      if (!active) return
      const reader = new BrowserQRCodeReader()
      return reader.decodeFromVideoDevice(undefined, video.current, (result, scanError, control) => {
        controls = control
        if (!active || !result) return
        active = false
        controls?.stop()
        onScanRef.current(result.getText())
      })
    }).catch(() => { if (active) setError('Kamera nicht verfügbar. Erlaube den Kamerazugriff oder öffne Calira über eine sichere HTTPS-Verbindung.') })
    return () => { active = false; controls?.stop() }
  }, [])
  return <div className="device-transfer__scanner">
    <video ref={video} muted playsInline />
    {error && <p className="device-transfer__error">{error}</p>}
    <button className="btn btn-soft btn-block" onClick={onCancel}>Abbrechen</button>
  </div>
}

function parseSignal(text, expected) {
  if (typeof text !== 'string' || text.length > 30000) throw new Error('Der Kopplungscode ist zu groß oder ungültig.')
  const parsed = JSON.parse(text)
  if (parsed?.calira !== 'pair-v1' || parsed.type !== expected || typeof parsed.sdp !== 'string') {
    throw new Error('Das ist kein gültiger Calira-Kopplungscode.')
  }
  return parsed
}

export default function DeviceTransfer() {
  const data = useData()
  const [phase, setPhase] = useState('idle')
  const [qr, setQr] = useState('')
  const [scanning, setScanning] = useState(false)
  const [manualSignal, setManualSignal] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(null)
  const [sendPending, setSendPending] = useState(false)
  const pcRef = useRef(null)
  const channelRef = useRef(null)
  const partsRef = useRef([])

  function closePeer() {
    channelRef.current?.close()
    pcRef.current?.close()
    channelRef.current = null
    pcRef.current = null
  }
  useEffect(() => () => closePeer(), [])

  function receiveChannel(channel, sendData = false) {
    channelRef.current = channel
    channel.onmessage = (event) => {
      try {
        const part = JSON.parse(event.data)
        if (part.kind !== 'data' || !Number.isInteger(part.index) || !Number.isInteger(part.total) || part.total < 1 || part.total > Math.ceil(MAX_TRANSFER_BYTES / CHUNK_SIZE) || part.index < 0 || part.index >= part.total || typeof part.value !== 'string' || part.value.length > CHUNK_SIZE) return
        if (partsRef.current.reduce((sum, item) => sum + (item?.length || 0), 0) + part.value.length > MAX_TRANSFER_BYTES) throw new Error('Der Datentransfer überschreitet 5 MB.')
        partsRef.current[part.index] = part.value
        if (partsRef.current.filter(Boolean).length !== part.total) return
        const incoming = JSON.parse(partsRef.current.join(''))
        partsRef.current = []
        if (!incoming || typeof incoming !== 'object' || !['checkIns', 'medications', 'supplements', 'flares'].some((key) => Array.isArray(incoming[key]))) throw new Error('Das Datenpaket ist ungültig.')
        setPending(incoming)
        setPhase('received')
        setMessage('Daten angekommen. Entscheide, wie du sie übernehmen möchtest.')
      } catch {
        setMessage('Der Datentransfer konnte nicht gelesen werden.')
      }
    }
    channel.onopen = () => {
      setPhase('connected')
      setMessage(sendData ? 'Verbunden. Freigabe für den Versand erforderlich.' : 'Verbunden.')
      if (sendData) setSendPending(true)
    }
    channel.onclose = () => {
      if (phase !== 'received') setMessage('Verbindung beendet.')
    }
  }

  function sendDataNow() {
    const serialized = JSON.stringify(data)
    if (serialized.length > MAX_TRANSFER_BYTES) { setMessage('Der Datenexport ist zu groß (maximal 5 MB). Bitte exportiere eine Datei in den Einstellungen.'); return }
    const channel = channelRef.current
    if (!channel || channel.readyState !== 'open') { setMessage('Die Verbindung ist nicht mehr offen.'); return }
    const total = Math.ceil(serialized.length / CHUNK_SIZE)
    for (let index = 0; index < total; index++) channel.send(JSON.stringify({ kind: 'data', index, total, value: serialized.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE) }))
    setSendPending(false)
    setMessage('Übertragung läuft. Lass beide Geräte geöffnet.')
  }

  async function createDesktopCode() {
    closePeer()
    setMessage('Erstelle den einmaligen Kopplungscode …')
    try {
      const pc = new RTCPeerConnection({ iceServers: STUN })
      pcRef.current = pc
      receiveChannel(pc.createDataChannel('calira-data'))
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await waitForIce(pc)
      setQr(JSON.stringify({ calira: 'pair-v1', type: 'offer', sdp: pc.localDescription.sdp }))
      setPhase('offer')
      setMessage('Scanne diesen Code mit Calira auf deinem Handy.')
    } catch (error) {
      closePeer()
      setMessage(error.message || 'Der Kopplungscode konnte nicht erstellt werden.')
    }
  }

  async function acceptPhoneCode(text) {
    setScanning(false)
    try {
      const answer = parseSignal(text, 'answer')
      if (!pcRef.current) throw new Error('Erstelle zuerst am Desktop einen Kopplungscode.')
      await pcRef.current.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
      setPhase('connecting')
      setMessage('Code erkannt. Stelle Direktverbindung her …')
    } catch (error) { setMessage(error.message || 'Der Code konnte nicht gelesen werden.') }
  }

  async function scanDesktopCode(text) {
    setScanning(false)
    closePeer()
    try {
      const offer = parseSignal(text, 'offer')
      const pc = new RTCPeerConnection({ iceServers: STUN })
      pcRef.current = pc
      pc.ondatachannel = (event) => receiveChannel(event.channel, true)
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp })
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      await waitForIce(pc)
      setQr(JSON.stringify({ calira: 'pair-v1', type: 'answer', sdp: pc.localDescription.sdp }))
      setPhase('answer')
      setMessage('Jetzt diesen Code mit der Desktop-Kamera scannen.')
    } catch (error) { closePeer(); setMessage(error.message || 'Kopplung fehlgeschlagen.') }
  }

  function applyIncoming(merge) {
    try {
      const counts = actions.importData(pending, { merge })
      setPending(null)
      setQr('')
      closePeer()
      setPhase('done')
      setMessage(`Übernommen: ${counts.checkIns} Check-ins, ${counts.medications} Medikamente, ${counts.supplements} Supplements und ${counts.flares} Schübe.`)
    } catch (error) { setMessage(error.message || 'Die Daten konnten nicht übernommen werden.') }
  }

  function reset() {
    closePeer()
    setPhase('idle')
    setQr('')
    setScanning(false)
    setManualSignal('')
    setPending(null)
    setMessage('')
    partsRef.current = []
  }

  return <section className="device-transfer card">
    <div className="settings-card__head">
      <div className="settings-card__title"><span className="settings-card__icon"><Icon name="refresh" size={14} /></span><span>Geräte verbinden</span></div>
      <span className="settings-card__meta">ohne Konto</span>
    </div>
    <div className="settings-card__body">
      <p className="settings-row__hint">Übertrage dein Tagebuch einmalig zwischen Handy und Desktop. Der QR-Code enthält nur Verbindungsdaten; deine Einträge gehen direkt und verschlüsselt zwischen den Geräten.</p>
      {phase === 'idle' && <div className="device-transfer__actions">
        <button className="btn btn-soft" onClick={createDesktopCode}><Icon name="download" size={15} /> Desktop vorbereiten</button>
        <button className="btn btn-soft" onClick={() => { setScanning(true); setMessage('Scanne den QR-Code am Desktop.') }}><Icon name="spark" size={15} /> Handy verbinden</button>
      </div>}
      {message && <p className="device-transfer__message" role="status">{message}</p>}
      {sendPending && <div className="device-transfer__confirm"><strong>Daten jetzt übertragen?</strong><span>Dein Calira-Tagebuch wird direkt an das verbundene Gerät gesendet (max. 5 MB).</span><button className="btn btn-soft btn-block" onClick={sendDataNow}>Übertragung freigeben</button></div>}
      {qr && <QR key={qr} value={qr} label="Einmaliger Calira-Kopplungscode" />}
      {phase === 'offer' && <button className="btn btn-soft btn-block" onClick={() => { setScanning(true); setMessage('Scanne jetzt den Antwort-Code auf deinem Handy.') }}>Antwort-Code scannen</button>}
      {phase === 'answer' && <button className="btn btn-soft btn-block" onClick={async () => {
        try { await navigator.clipboard.writeText(qr); setMessage('Antwort-Code kopiert. Du kannst ihn am Desktop einfügen.') }
        catch { setMessage('Kopieren nicht möglich. Scanne den Code mit der Desktop-Kamera.') }
      }}>Antwort-Code kopieren</button>}
      {phase === 'answer' && <p className="device-transfer__hint">Lass den Code sichtbar, bis die Übertragung abgeschlossen ist.</p>}
      {scanning && <>
        <QRScanner onScan={phase === 'offer' ? acceptPhoneCode : scanDesktopCode} onCancel={() => setScanning(false)} />
        <details className="device-transfer__manual">
          <summary>Code manuell einfügen</summary>
          <textarea className="input" rows={3} value={manualSignal} onChange={(event) => setManualSignal(event.target.value)} placeholder="Kopplungscode hier einfügen" />
          <button className="btn btn-soft btn-block" disabled={!manualSignal.trim()} onClick={() => (phase === 'offer' ? acceptPhoneCode(manualSignal) : scanDesktopCode(manualSignal))}>Code übernehmen</button>
        </details>
      </>}
      {pending && <div className="device-transfer__confirm">
        <strong>{pending.name ? `Daten von ${pending.name}` : 'Daten vom Handy'}</strong>
        <span>{pending.checkIns?.length || 0} Check-ins · {pending.medications?.length || 0} Medikamente · {pending.supplements?.length || 0} Supplements · {pending.flares?.length || 0} Schübe</span>
        <button className="btn btn-soft btn-block" onClick={() => applyIncoming(true)}>Zusammenführen</button>
        <button className="btn btn-danger btn-block" onClick={() => { if (confirm('Vorhandene Einträge ersetzen?')) applyIncoming(false) }}>Vorhandene Daten ersetzen</button>
      </div>}
      {phase !== 'idle' && phase !== 'received' && <button className="btn btn-soft btn-block" onClick={reset}>Kopplung beenden</button>}
      <p className="device-transfer__hint">Das ist kein dauerhaft synchronisiertes Konto. Beide Geräte müssen gleichzeitig geöffnet sein; ein späterer Transfer braucht einen neuen QR-Code. Für die Kamera muss die Seite über HTTPS laufen.</p>
      {phase === 'idle' && <p className="device-transfer__hint">Desktop: „Desktop vorbereiten“ wählen. Handy: „Handy verbinden“ wählen.</p>}
    </div>
  </section>
}
