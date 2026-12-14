import { useCallback, useEffect, useRef, useState } from 'react'
import { SWATCHES } from './swatches.js'
import { computeLightness, floodSelect, recolor } from './colorUtils.js'
import './App.css'

const MAX_SIDE = 1600 // większe zdjęcia skalujemy – szybciej i wystarczająco ostro
const AI_MAX_SIDE = 1536
const UNDO_LIMIT = 30

const TOOLS = [
  { id: 'polygon', label: 'Wielokąt', hint: 'Klikaj w narożniki frontu. Zamknij klikając w pierwszy punkt, dwuklikiem lub Enterem. Esc anuluje.' },
  { id: 'wand', label: 'Różdżka', hint: 'Kliknij w front – zaznaczy się obszar o podobnym kolorze. Tolerancję ustawisz suwakiem.' },
  { id: 'brush', label: 'Pędzel', hint: 'Zamaluj fronty. Przydatny do poprawek przy krawędziach.' },
  { id: 'eraser', label: 'Gumka', hint: 'Usuń zaznaczenie, np. z uchwytów, blatu czy AGD.' },
]

const makeCanvas = (w, h) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

export default function App() {
  const [hasImage, setHasImage] = useState(false)
  const [tool, setTool] = useState('polygon')
  const [brushSize, setBrushSize] = useState(40)
  const [tolerance, setTolerance] = useState(14)
  const [contrast, setContrast] = useState(0.85)
  const [swatchId, setSwatchId] = useState(SWATCHES[2].id)
  const [customHex, setCustomHex] = useState('#B5654A')
  const [showMask, setShowMask] = useState(true)
  const [showOriginal, setShowOriginal] = useState(false)
  const [maskVersion, setMaskVersion] = useState(0)
  const [hasMask, setHasMask] = useState(false)
  const [polyCount, setPolyCount] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const [imageId, setImageId] = useState(0)

  const [aiEnabled, setAiEnabled] = useState(null) // null = sprawdzam
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiImage, setAiImage] = useState(null)
  const [view, setView] = useState('local') // 'local' | 'ai'

  const displayRef = useRef(null)
  const fileRef = useRef(null)
  const srcCanvas = useRef(null)
  const srcData = useRef(null)
  const lightness = useRef(null)
  const maskCanvas = useRef(null)
  const resultCanvas = useRef(null)
  const undoStack = useRef([])
  const drawing = useRef(null)
  const poly = useRef([])
  const cursor = useRef(null)

  const swatch =
    swatchId === 'custom'
      ? { id: 'custom', name: 'Własny kolor', hex: customHex, finish: 'matowy', aiName: `color ${customHex}, matte` }
      : SWATCHES.find((s) => s.id === swatchId)

  // ---------- czy backend z kluczem OpenAI działa ----------
  useEffect(() => {
    fetch('/api/status')
      .then((r) => (r.ok ? r.json() : { aiEnabled: false }))
      .then((d) => setAiEnabled(!!d.aiEnabled))
      .catch(() => setAiEnabled(false))
  }, [])

  // ---------- rysowanie podglądu ----------
  const redraw = useCallback(() => {
    const canvas = displayRef.current
    if (!canvas || !srcCanvas.current) return
    const ctx = canvas.getContext('2d')
    const { width: w, height: h } = canvas
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(showOriginal ? srcCanvas.current : resultCanvas.current, 0, 0)

    if (showMask && !showOriginal) {
      const ov = makeCanvas(w, h)
      const octx = ov.getContext('2d')
      octx.drawImage(maskCanvas.current, 0, 0)
      octx.globalCompositeOperation = 'source-in'
      octx.fillStyle = '#ff2f6d'
      octx.fillRect(0, 0, w, h)
      ctx.globalAlpha = 0.35
      ctx.drawImage(ov, 0, 0)
      ctx.globalAlpha = 1
    }

    const scale = w / canvas.getBoundingClientRect().width || 1
    // wielokąt w trakcie rysowania
    const pts = poly.current
    if (pts.length) {
      ctx.lineWidth = 2 * scale
      ctx.strokeStyle = '#ff2f6d'
      ctx.fillStyle = 'rgba(255,47,109,0.18)'
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      if (cursor.current && tool === 'polygon') ctx.lineTo(cursor.current[0], cursor.current[1])
      ctx.fill()
      ctx.stroke()
      pts.forEach(([x, y], i) => {
        ctx.beginPath()
        ctx.arc(x, y, (i === 0 ? 7 : 4.5) * scale, 0, Math.PI * 2)
        ctx.fillStyle = i === 0 ? '#ffffff' : '#ff2f6d'
        ctx.fill()
        ctx.stroke()
      })
    }
    // kursor pędzla
    if (cursor.current && (tool === 'brush' || tool === 'eraser')) {
      ctx.beginPath()
      ctx.arc(cursor.current[0], cursor.current[1], brushSize / 2, 0, Math.PI * 2)
      ctx.lineWidth = 1.5 * scale
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.setLineDash([4 * scale, 4 * scale])
      ctx.strokeStyle = '#000'
      ctx.stroke()
      ctx.setLineDash([])
    }
  }, [showMask, showOriginal, tool, brushSize])

  // ---------- przeliczenie koloru ----------
  const updateResult = useCallback(() => {
    if (!srcData.current) return
    const { width: w, height: h } = srcData.current
    // wygładzamy krawędzie maski, żeby przejście było naturalne
    const soft = makeCanvas(w, h)
    const sctx = soft.getContext('2d', { willReadFrequently: true })
    sctx.filter = 'blur(1.2px)'
    sctx.drawImage(maskCanvas.current, 0, 0)
    const md = sctx.getImageData(0, 0, w, h).data
    const alpha = new Uint8ClampedArray(w * h)
    let any = false
    for (let p = 0, i = 3; p < alpha.length; p++, i += 4) {
      alpha[p] = md[i]
      if (md[i] > 128) any = true
    }
    setHasMask(any)
    const out = recolor(srcData.current, lightness.current, alpha, swatch.hex, {
      contrast,
      gloss: swatch.finish === 'satynowy' ? 0.25 : swatch.finish === 'połysk' ? 0.6 : 0,
    })
    resultCanvas.current.getContext('2d').putImageData(out, 0, 0)
    redraw()
  }, [swatch.hex, swatch.finish, contrast, redraw])

  useEffect(() => {
    updateResult()
  }, [updateResult, maskVersion])

  useEffect(() => {
    redraw()
  }, [redraw])

  useEffect(() => {
    const onResize = () => redraw()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [redraw])

  // po wczytaniu zdjęcia (canvas jest już w DOM) ustawiamy jego rozmiar
  useEffect(() => {
    const c = displayRef.current
    if (!imageId || !c || !srcCanvas.current) return
    c.width = srcCanvas.current.width
    c.height = srcCanvas.current.height
    setMaskVersion((v) => v + 1)
  }, [imageId])

  // ---------- wczytanie zdjęcia ----------
  const loadFile = (file) => {
    if (!file || !file.type.startsWith('image/')) return
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height))
      const w = Math.round(img.width * k)
      const h = Math.round(img.height * k)
      srcCanvas.current = makeCanvas(w, h)
      const sctx = srcCanvas.current.getContext('2d', { willReadFrequently: true })
      sctx.drawImage(img, 0, 0, w, h)
      srcData.current = sctx.getImageData(0, 0, w, h)
      lightness.current = computeLightness(srcData.current)
      maskCanvas.current = makeCanvas(w, h)
      maskCanvas.current.getContext('2d', { willReadFrequently: true })
      resultCanvas.current = makeCanvas(w, h)
      resultCanvas.current.getContext('2d').drawImage(srcCanvas.current, 0, 0)
      undoStack.current = []
      poly.current = []
      setPolyCount(0)
      setAiImage(null)
      setAiError('')
      setView('local')
      URL.revokeObjectURL(url)
      setHasImage(true)
      setImageId((n) => n + 1)
    }
    img.src = url
  }

  // ---------- maska: edycja i cofanie ----------
  const pushUndo = () => {
    const m = maskCanvas.current
    undoStack.current.push(m.getContext('2d').getImageData(0, 0, m.width, m.height))
    if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift()
  }

  const undo = () => {
    if (poly.current.length) {
      poly.current = poly.current.slice(0, -1)
      setPolyCount(poly.current.length)
      redraw()
      return
    }
    const prev = undoStack.current.pop()
    if (!prev) return
    maskCanvas.current.getContext('2d').putImageData(prev, 0, 0)
    setMaskVersion((v) => v + 1)
  }

  const clearMask = () => {
    if (!maskCanvas.current) return
    pushUndo()
    const m = maskCanvas.current
    m.getContext('2d').clearRect(0, 0, m.width, m.height)
    poly.current = []
    setPolyCount(0)
    setMaskVersion((v) => v + 1)
  }

  const closePolygon = useCallback(() => {
    const pts = poly.current
    if (pts.length >= 3) {
      pushUndo()
      const ctx = maskCanvas.current.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.closePath()
      ctx.fill()
    }
    poly.current = []
    setPolyCount(0)
    setMaskVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter') closePolygon()
      if (e.key === 'Escape') {
        poly.current = []
        setPolyCount(0)
        redraw()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const toImageCoords = (e) => {
    const c = displayRef.current
    const r = c.getBoundingClientRect()
    return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height]
  }

  const strokeTo = (from, to) => {
    const ctx = maskCanvas.current.getContext('2d')
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over'
    ctx.strokeStyle = '#fff'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = brushSize
    ctx.beginPath()
    ctx.moveTo(from[0], from[1])
    ctx.lineTo(to[0] + 0.01, to[1])
    ctx.stroke()
    ctx.globalCompositeOperation = 'source-over'
  }

  const onPointerDown = (e) => {
    if (view !== 'local') return
    const pt = toImageCoords(e)
    if (tool === 'polygon') {
      const pts = poly.current
      const c = displayRef.current
      const scale = c.width / c.getBoundingClientRect().width
      if (pts.length >= 3 && Math.hypot(pts[0][0] - pt[0], pts[0][1] - pt[1]) < 14 * scale) {
        closePolygon()
        return
      }
      poly.current = [...pts, pt]
      setPolyCount(poly.current.length)
      redraw()
    } else if (tool === 'wand') {
      pushUndo()
      const { width: w, height: h } = srcData.current
      const x = Math.max(0, Math.min(w - 1, Math.round(pt[0])))
      const y = Math.max(0, Math.min(h - 1, Math.round(pt[1])))
      const sel = floodSelect(srcData.current, x, y, tolerance)
      const ctx = maskCanvas.current.getContext('2d')
      const md = ctx.getImageData(0, 0, w, h)
      for (let p = 0, i = 0; p < sel.length; p++, i += 4) {
        if (sel[p]) {
          md.data[i] = md.data[i + 1] = md.data[i + 2] = md.data[i + 3] = 255
        }
      }
      ctx.putImageData(md, 0, 0)
      setMaskVersion((v) => v + 1)
    } else {
      e.currentTarget.setPointerCapture(e.pointerId)
      pushUndo()
      drawing.current = pt
      strokeTo(pt, pt)
      redraw()
    }
  }

  const onPointerMove = (e) => {
    if (view !== 'local') return
    const pt = toImageCoords(e)
    cursor.current = pt
    if (drawing.current) {
      strokeTo(drawing.current, pt)
      drawing.current = pt
    }
    if (drawing.current || tool !== 'wand') redraw()
  }

  const onPointerUp = () => {
    if (drawing.current) {
      drawing.current = null
      setMaskVersion((v) => v + 1)
    }
  }

  const onPointerLeave = () => {
    cursor.current = null
    redraw()
  }

  // ---------- pobieranie ----------
  const download = () => {
    const a = document.createElement('a')
    a.download = `kuchnia-${swatch.name.toLowerCase().replace(/\s+/g, '-')}${view === 'ai' ? '-ai' : ''}.png`
    if (view === 'ai' && aiImage) {
      a.href = aiImage
      a.click()
    } else {
      resultCanvas.current.toBlob((b) => {
        a.href = URL.createObjectURL(b)
        a.click()
      })
    }
  }

  // ---------- tryb AI (OpenAI, przez backend) ----------
  const generateAI = async () => {
    setAiLoading(true)
    setAiError('')
    try {
      const { width: w, height: h } = srcCanvas.current
      const k = Math.min(1, AI_MAX_SIDE / Math.max(w, h))
      const aw = Math.round(w * k)
      const ah = Math.round(h * k)
      const img = makeCanvas(aw, ah)
      img.getContext('2d').drawImage(srcCanvas.current, 0, 0, aw, ah)

      let mask = null
      if (hasMask) {
        // OpenAI: przezroczyste piksele maski = obszar do zmiany
        const m = makeCanvas(aw, ah)
        const mctx = m.getContext('2d')
        mctx.fillStyle = '#000'
        mctx.fillRect(0, 0, aw, ah)
        mctx.globalCompositeOperation = 'destination-out'
        mctx.drawImage(maskCanvas.current, 0, 0, aw, ah)
        mask = m.toDataURL('image/png')
      }

      const res = await fetch('/api/recolor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: img.toDataURL('image/png'),
          mask,
          colorName: swatch.aiName,
          hex: swatch.hex,
          width: aw,
          height: ah,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Błąd ${res.status}`)
      setAiImage(data.image)
      setView('ai')
    } catch (err) {
      setAiError(err.message)
    } finally {
      setAiLoading(false)
    }
  }

  const activeTool = TOOLS.find((t) => t.id === tool)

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
        {hasImage && (
          <button className="ghost" onClick={() => fileRef.current.click()}>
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

      {!hasImage ? (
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
          <p>Przeciągnij plik tutaj albo kliknij, aby wybrać. JPG, PNG lub HEIC z telefonu (jeśli przeglądarka obsługuje).</p>
          <ol className="steps">
            <li><b>1.</b> Wgraj zdjęcie</li>
            <li><b>2.</b> Zaznacz fronty</li>
            <li><b>3.</b> Wybierz kolor z próbnika</li>
          </ol>
          <p className="tip">Najlepiej sprawdzają się zdjęcia robione na wprost, przy dziennym świetle.</p>
        </div>
      ) : (
        <main className="workspace">
          <section className="stage">
            <div className="view-tabs">
              <button className={view === 'local' ? 'active' : ''} onClick={() => setView('local')}>
                Podgląd
              </button>
              {aiImage && (
                <button className={view === 'ai' ? 'active' : ''} onClick={() => setView('ai')}>
                  Wynik AI
                </button>
              )}
              <div className="spacer" />
              <button
                className="ghost small"
                onPointerDown={() => setShowOriginal(true)}
                onPointerUp={() => setShowOriginal(false)}
                onPointerLeave={() => setShowOriginal(false)}
                disabled={view !== 'local'}
              >
                Przytrzymaj: oryginał
              </button>
              <button className="ghost small" onClick={download}>
                Pobierz PNG
              </button>
            </div>
            <div className="canvas-wrap">
              <canvas
                ref={displayRef}
                className={`tool-${tool}`}
                style={{ display: view === 'local' ? 'block' : 'none' }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerLeave={onPointerLeave}
                onDoubleClick={() => tool === 'polygon' && closePolygon()}
              />
              {view === 'ai' && aiImage && <img src={aiImage} alt="Wizualizacja AI" />}
              {view === 'local' && !hasMask && polyCount === 0 && (
                <div className="hint-bubble">Zaznacz fronty narzędziem z panelu „Zaznacz fronty” – kolor naniesie się od razu.</div>
              )}
            </div>
          </section>

          <aside className="panel">
            <div className="card">
              <h3><span className="num">1</span> Zaznacz fronty</h3>
              <div className="tools">
                {TOOLS.map((t) => (
                  <button key={t.id} className={tool === t.id ? 'active' : ''} onClick={() => setTool(t.id)}>
                    {t.label}
                  </button>
                ))}
              </div>
              <p className="hint">{activeTool.hint}</p>
              {(tool === 'brush' || tool === 'eraser') && (
                <label className="slider">
                  Rozmiar pędzla <span>{brushSize}px</span>
                  <input type="range" min="4" max="160" value={brushSize} onChange={(e) => setBrushSize(+e.target.value)} />
                </label>
              )}
              {tool === 'wand' && (
                <label className="slider">
                  Tolerancja <span>{tolerance}</span>
                  <input type="range" min="3" max="40" value={tolerance} onChange={(e) => setTolerance(+e.target.value)} />
                </label>
              )}
              {tool === 'polygon' && polyCount > 0 && (
                <button className="primary small" onClick={closePolygon} disabled={polyCount < 3}>
                  Zamknij kształt ({polyCount} pkt)
                </button>
              )}
              <div className="row">
                <button className="ghost small" onClick={undo}>Cofnij</button>
                <button className="ghost small" onClick={clearMask}>Wyczyść</button>
                <label className="check">
                  <input type="checkbox" checked={showMask} onChange={(e) => setShowMask(e.target.checked)} />
                  Pokaż zaznaczenie
                </label>
              </div>
            </div>

            <div className="card">
              <h3><span className="num">2</span> Wybierz kolor frontów</h3>
              <div className="swatches">
                {SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    className={`swatch ${swatchId === s.id ? 'active' : ''}`}
                    onClick={() => setSwatchId(s.id)}
                    title={`${s.name} (${s.hex})`}
                  >
                    <span className="chip" style={{ background: s.hex }} />
                    <span className="sw-name">{s.name}</span>
                    <span className="sw-meta">{s.finish}</span>
                  </button>
                ))}
                <label className={`swatch ${swatchId === 'custom' ? 'active' : ''}`} title="Własny kolor">
                  <span className="chip custom" style={{ background: customHex }}>
                    <input
                      type="color"
                      value={customHex}
                      onChange={(e) => {
                        setCustomHex(e.target.value)
                        setSwatchId('custom')
                      }}
                      onClick={() => setSwatchId('custom')}
                    />
                  </span>
                  <span className="sw-name">Własny</span>
                  <span className="sw-meta">{customHex}</span>
                </label>
              </div>
              <label className="slider">
                Zachowanie cieni i faktury <span>{Math.round(contrast * 100)}%</span>
                <input type="range" min="0.3" max="1.3" step="0.05" value={contrast} onChange={(e) => setContrast(+e.target.value)} />
              </label>
            </div>

            <div className="card ai">
              <h3><span className="num">3</span> Fotorealistyczna wizualizacja <em>opcjonalnie</em></h3>
              {aiEnabled === null && <p className="hint">Sprawdzam, czy serwer AI jest dostępny…</p>}
              {aiEnabled === false && (
                <p className="hint">
                  Tryb AI jest wyłączony. Uruchom serwer z kluczem OpenAI (<code>OPENAI_API_KEY</code> w pliku <code>.env</code>) – instrukcja w README.
                  Podgląd powyżej działa bez niego.
                </p>
              )}
              {aiEnabled && (
                <>
                  <p className="hint">
                    Model OpenAI przerysuje fronty na kolor <b>{swatch.name}</b> z realistycznym światłem.
                    {hasMask ? ' Użyje Twojego zaznaczenia jako wskazówki.' : ' Bez zaznaczenia sam rozpozna fronty.'} Trwa to zwykle 20–60 s.
                  </p>
                  <button className="primary" onClick={generateAI} disabled={aiLoading}>
                    {aiLoading ? <><span className="spinner" /> Generuję…</> : 'Generuj wizualizację AI'}
                  </button>
                </>
              )}
              {aiError && <p className="error">{aiError}</p>}
            </div>
          </aside>
        </main>
      )}
    </div>
  )
}
