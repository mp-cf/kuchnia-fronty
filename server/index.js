// Mały backend, który trzyma klucz OpenAI po stronie serwera.
// Przeglądarka wysyła zdjęcie (+ opcjonalną maskę), serwer woła
// OpenAI Images API (edycja obrazu) i odsyła gotową wizualizację.
import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = process.env.PORT || 8787
const API_KEY = process.env.OPENAI_API_KEY
const MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1'
const QUALITY = process.env.OPENAI_IMAGE_QUALITY || 'medium' // low | medium | high

const app = express()
app.use(express.json({ limit: '30mb' }))

app.get('/api/status', (_req, res) => {
  res.json({ aiEnabled: Boolean(API_KEY), model: MODEL })
})

const dataUrlToBlob = (dataUrl) => {
  const [meta, b64] = dataUrl.split(',')
  const type = /data:(.*?);base64/.exec(meta)?.[1] || 'image/png'
  return new Blob([Buffer.from(b64, 'base64')], { type })
}

// OpenAI obsługuje kilka formatów wyjściowych – wybieramy najbliższy proporcjom zdjęcia
const pickSize = (w, h) => {
  const r = w / h
  if (r > 1.2) return '1536x1024'
  if (r < 0.83) return '1024x1536'
  return '1024x1024'
}

const buildPrompt = (colorName, hex) =>
  [
    `Photorealistic edit of this kitchen photo: repaint ONLY the kitchen cabinet fronts`,
    `(cabinet doors, drawer fronts, tall unit doors, and visible cabinet side panels) in ${colorName} (${hex}).`,
    `Keep exactly the same: room layout, camera angle and perspective, cabinet sizes and door divisions,`,
    `handles and knobs, countertop, backsplash, walls, floor, appliances, sink, decorations and lighting.`,
    `The new color must react naturally to the existing light: keep shadows, reflections and edges.`,
    `Do not add or remove any objects. Do not change anything that is not a cabinet front.`,
  ].join(' ')

async function callOpenAI({ image, mask, prompt, size, withFidelity }) {
  const form = new FormData()
  form.append('model', MODEL)
  form.append('prompt', prompt)
  form.append('size', size)
  form.append('quality', QUALITY)
  form.append('n', '1')
  if (withFidelity) form.append('input_fidelity', 'high') // lepsze zachowanie szczegółów zdjęcia
  form.append('image', dataUrlToBlob(image), 'kitchen.png')
  if (mask) form.append('mask', dataUrlToBlob(mask), 'mask.png')

  const r = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}` },
    body: form,
  })
  const json = await r.json().catch(() => ({}))
  return { ok: r.ok, status: r.status, json }
}

app.post('/api/recolor', async (req, res) => {
  if (!API_KEY) return res.status(503).json({ error: 'Brak OPENAI_API_KEY na serwerze.' })
  const { image, mask, colorName, hex, width, height } = req.body || {}
  if (!image || !hex) return res.status(400).json({ error: 'Brak zdjęcia lub koloru.' })

  try {
    const prompt = buildPrompt(colorName || hex, hex)
    const size = pickSize(width || 3, height || 2)
    let r = await callOpenAI({ image, mask, prompt, size, withFidelity: true })
    // starsze/inne modele mogą nie znać parametru input_fidelity – ponawiamy bez niego
    if (!r.ok && /input_fidelity/i.test(r.json?.error?.message || '')) {
      r = await callOpenAI({ image, mask, prompt, size, withFidelity: false })
    }
    if (!r.ok) {
      const msg = r.json?.error?.message || `OpenAI zwróciło błąd ${r.status}`
      return res.status(502).json({ error: msg })
    }
    const b64 = r.json?.data?.[0]?.b64_json
    if (!b64) return res.status(502).json({ error: 'OpenAI nie zwróciło obrazu.' })
    res.json({ image: `data:image/png;base64,${b64}` })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Nie udało się połączyć z OpenAI: ' + err.message })
  }
})

// produkcyjnie serwer podaje też zbudowany frontend (npm run build)
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
app.use(express.static(dist))

app.listen(PORT, () => {
  console.log(`API: http://localhost:${PORT}  |  AI: ${API_KEY ? `włączone (${MODEL})` : 'wyłączone – brak OPENAI_API_KEY'}`)
})
