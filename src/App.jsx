import { useEffect, useRef, useState } from 'react'
import { SWATCHES } from './swatches.js'
import './App.css'

const AI_MAX_SIDE = 1536 // większe zdjęcia zmniejszamy przed wysłaniem do AI

const makeCanvas = (w, h) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })

/** Zmniejsza obraz do maxSide i zwraca data URL (JPEG) oraz wymiary. */
const toDataUrl = (img, maxSide, quality = 0.92) => {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height))
  const c = makeCanvas(Math.round(img.width * k), Math.round(img.height * k))
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return { url: c.toDataURL('image/jpeg', quality), width: c.width, height: c.height }
}

export default function App() {
  const [photo, setPhoto] = useState(null) // { url, width, height }
  const [swatchId, setSwatchId] = useState(SWATCHES[0].id)
  const [grain, setGrain] = useState('vertical')
  const [results, setResults] = useState([]) // [{ key, label, image }]
  const [shownKey, setShownKey] = useState('original')
  const [showOriginal, setShowOriginal] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const [aiEnabled, setAiEnabled] = useState(null) // null = sprawdzam
  const [loading, setLoading] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')

  const fileRef = useRef(null)
  const swatch = SWATCHES.find((s) => s.id === swatchId)
  const resultKey = `${swatch.id}|${swatch.texture ? grain : ''}`
  const resultLabel = swatch.texture ? `${swatch.name} (słoje ${grain === 'vertical' ? 'pionowo' : 'poziomo'})` : swatch.name
  const existing = results.find((r) => r.key === resultKey)
  const shown = results.find((r) => r.key === shownKey)

  // ---------- czy backend z kluczem OpenAI działa ----------
  useEffect(() => {
    fetch('/api/status')
      .then((r) => (r.ok ? r.json() : { aiEnabled: false }))
      .then((d) => setAiEnabled(!!d.aiEnabled))
      .catch(() => setAiEnabled(false))
  }, [])

  // licznik sekund podczas generowania
  useEffect(() => {
    if (!loading) return
    const t = setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [loading])

  // wybranie wariantu, który już był wygenerowany, od razu go pokazuje
  const pickSwatch = (id, g = grain) => {
    setSwatchId(id)
    const s = SWATCHES.find((x) => x.id === id)
    const key = `${id}|${s.texture ? g : ''}`
    if (results.some((r) => r.key === key)) setShownKey(key)
  }

  const pickGrain = (g) => {
    setGrain(g)
    pickSwatch(swatchId, g)
  }

  // ---------- wczytanie zdjęcia ----------
  const loadFile = async (file) => {
    if (!file || !file.type.startsWith('image/')) return
    const url = URL.createObjectURL(file)
    try {
      const img = await loadImage(url)
      setPhoto(toDataUrl(img, AI_MAX_SIDE))
      setResults([])
      setShownKey('original')
      setError('')
    } catch {
      setError('Nie udało się wczytać zdjęcia. Spróbuj pliku JPG lub PNG.')
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  // ---------- generowanie AI ----------
  const generate = async () => {
    setElapsed(0)
    setLoading(true)
    setError('')
    try {
      // dla dekoru drewna wysyłamy też próbkę tekstury jako wzór
      let reference = null
      if (swatch.texture) reference = toDataUrl(await loadImage(swatch.texture), 1024, 0.9).url

      const res = await fetch('/api/recolor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: photo.url,
          width: photo.width,
          height: photo.height,
          colorName: swatch.aiName,
          hex: swatch.hex,
          reference,
          grain: swatch.texture ? grain : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Błąd serwera (${res.status})`)
      setResults((rs) => [{ key: resultKey, label: resultLabel, image: data.image }, ...rs.filter((r) => r.key !== resultKey)])
      setShownKey(resultKey)
    } catch (err) {
      setError(err.message === 'Failed to fetch' ? 'Brak połączenia z serwerem.' : err.message)
    } finally {
      setLoading(false)
    }
  }

  const download = () => {
    if (!shown) return
    const a = document.createElement('a')
    a.href = shown.image
    a.download = `kuchnia-${shown.label.toLowerCase().replace(/[^a-z0-9ąćęłńóśźż]+/gi, '-')}.png`
    a.click()
  }

  const stageImage = !shown || showOriginal ? photo?.url : shown.image

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>▦</span>
          <div>
            <h1>Nowe fronty</h1>
            <p>Zobacz swoją kuchnię w innym kolorze, zanim zamówisz fronty.</p>
          </div>
        </div>
        {photo && (
          <button className="ghost" onClick={() => fileRef.current.click()} disabled={loading}>
            Zmień zdjęcie
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            loadFile(e.target.files[0])
            e.target.value = ''
          }}
        />
      </header>

      {!photo ? (
        <div
          className={`dropzone ${dragOver ? 'over' : ''}`}
          onClick={() => fileRef.current.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            loadFile(e.dataTransfer.files[0])
          }}
        >
          <div className="dz-icon" aria-hidden>⇪</div>
          <h2>Wgraj zdjęcie swojej kuchni</h2>
          <p>Przeciągnij plik tutaj albo kliknij, aby wybrać. JPG lub PNG, także prosto z telefonu.</p>
          <ol className="steps">
            <li><b>1.</b> Wgraj zdjęcie</li>
            <li><b>2.</b> Wybierz kolor lub dekor</li>
            <li><b>3.</b> Kliknij „Generuj”</li>
          </ol>
          <p className="tip">Najlepiej sprawdzają się zdjęcia robione na wprost, przy dziennym świetle.</p>
          {error && <p className="error">{error}</p>}
        </div>
      ) : (
        <main className="workspace">
          <section className="stage">
            <div className="view-tabs">
              <button className={shownKey === 'original' ? 'active' : ''} onClick={() => setShownKey('original')}>
                Oryginał
              </button>
              {results.map((r) => (
                <button key={r.key} className={shownKey === r.key ? 'active' : ''} onClick={() => setShownKey(r.key)}>
                  {r.label}
                </button>
              ))}
              <div className="spacer" />
              {shown && (
                <>
                  <button
                    className="ghost small"
                    onPointerDown={() => setShowOriginal(true)}
                    onPointerUp={() => setShowOriginal(false)}
                    onPointerLeave={() => setShowOriginal(false)}
                  >
                    Przytrzymaj: oryginał
                  </button>
                  <button className="ghost small" onClick={download}>
                    Pobierz
                  </button>
                </>
              )}
            </div>
            <div className="canvas-wrap">
              <img src={stageImage} alt={shown && !showOriginal ? `Kuchnia – ${shown.label}` : 'Twoja kuchnia'} />
              {loading && (
                <div className="loading">
                  <span className="spinner big" />
                  <b>Generuję: {resultLabel}</b>
                  <span>{elapsed} s – zwykle trwa to 20–60 s</span>
                </div>
              )}
            </div>
          </section>

          <aside className="panel">
            <div className="card">
              <h3><span className="num">1</span> Wybierz kolor lub dekor frontów</h3>
              <div className="swatches">
                {SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    className={`swatch ${swatchId === s.id ? 'active' : ''}`}
                    onClick={() => pickSwatch(s.id)}
                    title={s.name}
                    disabled={loading}
                  >
                    <span
                      className="chip"
                      style={s.texture ? { backgroundImage: `url(${s.texture})`, backgroundColor: s.hex } : { background: s.hex }}
                    />
                    <span className="sw-name">{s.name}</span>
                    <span className="sw-meta">{s.finish}</span>
                  </button>
                ))}
              </div>
              {swatch.texture && (
                <div className="seg" role="group" aria-label="Kierunek słojów">
                  <span>Słoje</span>
                  <button className={grain === 'vertical' ? 'active' : ''} onClick={() => pickGrain('vertical')} disabled={loading}>
                    Pionowo
                  </button>
                  <button className={grain === 'horizontal' ? 'active' : ''} onClick={() => pickGrain('horizontal')} disabled={loading}>
                    Poziomo
                  </button>
                </div>
              )}
            </div>

            <div className="card ai">
              <h3><span className="num">2</span> Wygeneruj wizualizację</h3>
              {aiEnabled === null && <p className="hint">Sprawdzam połączenie z serwerem…</p>}
              {aiEnabled === false && (
                <p className="hint">
                  Generowanie jest niedostępne: serwer nie ma klucza OpenAI (<code>OPENAI_API_KEY</code>). Instrukcja w README.
                </p>
              )}
              {aiEnabled && (
                <>
                  <p className="hint">
                    AI rozpozna fronty na zdjęciu i przemaluje je na <b>{resultLabel}</b>, zostawiając resztę kuchni bez zmian.
                  </p>
                  <button className="primary" onClick={generate} disabled={loading}>
                    {loading ? (
                      <>
                        <span className="spinner" /> Generuję…
                      </>
                    ) : existing ? (
                      'Wygeneruj ponownie'
                    ) : (
                      'Generuj'
                    )}
                  </button>
                  {existing && !loading && (
                    <p className="hint">Ten wariant już masz – kliknij, jeśli chcesz inną wersję.</p>
                  )}
                </>
              )}
              {error && <p className="error">{error}</p>}
            </div>
          </aside>
        </main>
      )}
    </div>
  )
}
