// Mały backend, który trzyma klucz OpenAI po stronie serwera.
// Przeglądarka wysyła zdjęcie (+ próbkę dekoru drewna), serwer woła
// OpenAI Images API (edycja obrazu) i odsyła gotową wizualizację.
import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = process.env.PORT || 8787
const API_KEY = process.env.OPENAI_API_KEY
const QUALITY = process.env.OPENAI_IMAGE_QUALITY || 'medium' // low | medium | high
const OPENAI = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'

// OpenAI regularnie wycofuje starsze modele obrazów (np. gpt-image-1),
// dlatego nie wpisujemy jednej nazwy na sztywno. Kolejność:
// 1) OPENAI_IMAGE_MODEL z ustawień, 2) poniższa lista preferencji,
// 3) najnowszy model "gpt-image*" dostępny dla Twojego klucza.
const PREFERRED = [
  process.env.OPENAI_IMAGE_MODEL,
  'gpt-image-2.6-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
  'gpt-image-2',
  'gpt-image-1.5',
  'gpt-image-1',
].filter(Boolean)

let modelCandidates = null // ustalane przy pierwszym użyciu

async function getModelCandidates() {
  if (modelCandidates) return modelCandidates
  let available = []
  try {
    const r = await fetch(`${OPENAI}/models`, { headers: { Authorization: `Bearer ${API_KEY}` } })
    if (r.ok) {
      const json = await r.json()
      available = (json.data || []).map((m) => m.id).filter((id) => id.startsWith('gpt-image'))
    }
  } catch {
    // brak listy modeli – spróbujemy po kolei z listy preferencji
  }
  if (!available.length) return PREFERRED
  const preferred = PREFERRED.filter((m) => available.includes(m))
  const rest = available
    .filter((m) => !preferred.includes(m) && !/mini/.test(m))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  // model wpisany ręcznie w OPENAI_IMAGE_MODEL próbujemy zawsze jako pierwszy
  const manual = process.env.OPENAI_IMAGE_MODEL
  modelCandidates = [...new Set([manual, ...preferred, ...rest].filter(Boolean))]
  console.log('Modele obrazów do użycia:', modelCandidates.join(', '))
  return modelCandidates
}

const app = express()
app.use(express.json({ limit: '30mb' }))

app.get('/api/status', (_req, res) => {
  res.json({ aiEnabled: Boolean(API_KEY) })
})

const fileName = (base, dataUrl) => `${base}.${/^data:image\/(png|webp)/.exec(dataUrl)?.[1] || 'jpg'}`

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

const buildPrompt = (colorName, hex, { withReference, grain } = {}) =>
  [
    `Photorealistic edit of this kitchen photo: repaint ONLY the kitchen cabinet fronts`,
    `(cabinet doors, drawer fronts, tall unit doors, and visible cabinet side panels) in ${colorName} (${hex}).`,
    withReference
      ? `Use the wood decor from the second (reference) image exactly: same tone, grain pattern and texture. Do not copy anything else from it.`
      : '',
    grain ? `The wood grain runs ${grain === 'vertical' ? 'vertically' : 'horizontally'} on every front.` : '',
    `Keep exactly the same: room layout, camera angle and perspective, cabinet sizes and door divisions,`,
    `handles and knobs, countertop, backsplash, walls, floor, appliances, sink, decorations and lighting.`,
    `The new color must react naturally to the existing light: keep shadows, reflections and edges.`,
    `Do not add or remove any objects. Do not change anything that is not a cabinet front.`,
  ]
    .filter(Boolean)
    .join(' ')

// parametry opcjonalne – jeśli model któregoś nie zna, ponawiamy bez niego
const OPTIONAL = ['input_fidelity', 'quality', 'size']

async function callOpenAI({ model, image, reference, prompt, params }) {
  const form = new FormData()
  form.append('model', model)
  form.append('prompt', prompt)
  form.append('n', '1')
  for (const [k, v] of Object.entries(params)) form.append(k, v)
  if (reference) {
    // kilka obrazów: pierwszy to edytowane zdjęcie, drugi – wzór dekoru
    form.append('image[]', dataUrlToBlob(image), fileName('kitchen', image))
    form.append('image[]', dataUrlToBlob(reference), 'decor.jpg')
  } else {
    form.append('image', dataUrlToBlob(image), fileName('kitchen', image))
  }

  const r = await fetch(`${OPENAI}/images/edits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}` },
    body: form,
  })
  const json = await r.json().catch(() => ({}))
  return { ok: r.ok, status: r.status, json, message: json?.error?.message || '' }
}

const isModelMissing = (r) =>
  r.status === 404 ||
  r.json?.error?.code === 'model_not_found' ||
  /model.*(does not exist|not found|not exist|deprecated|no longer|not supported|shut ?down)/i.test(r.message)

app.post('/api/recolor', async (req, res) => {
  if (!API_KEY) return res.status(503).json({ error: 'Brak OPENAI_API_KEY na serwerze.' })
  const { image, colorName, hex, width, height, grain } = req.body || {}
  const originalReference = req.body?.reference || null
  let reference = originalReference
  if (!image || !hex) return res.status(400).json({ error: 'Brak zdjęcia lub koloru.' })

  try {
    const promptFor = () => buildPrompt(colorName || hex, hex, { withReference: Boolean(reference), grain })
    const candidates = await getModelCandidates()
    let last = null

    for (const model of candidates) {
      reference = originalReference // każdy model próbujemy najpierw ze wzorem dekoru
      const params = { size: pickSize(width || 3, height || 2), quality: QUALITY, input_fidelity: 'high' }
      let r = await callOpenAI({ model, image, reference, prompt: promptFor(), params })
      // model nie przyjmuje drugiego obrazu – próbujemy z samym opisem dekoru
      if (!r.ok && r.status === 400 && reference && /image/i.test(r.message) && !isModelMissing(r)) {
        reference = null
        r = await callOpenAI({ model, image, reference, prompt: promptFor(), params })
      }
      // usuń parametr, którego model nie obsługuje, i spróbuj jeszcze raz
      for (let i = 0; i < OPTIONAL.length && !r.ok && r.status === 400; i++) {
        const bad = OPTIONAL.find((p) => p in params && r.message.includes(p))
        if (!bad) break
        delete params[bad]
        r = await callOpenAI({ model, image, reference, prompt: promptFor(), params })
      }
      last = r
      if (r.ok) {
        const b64 = r.json?.data?.[0]?.b64_json
        if (!b64) return res.status(502).json({ error: 'OpenAI nie zwróciło obrazu.' })
        if (modelCandidates && modelCandidates[0] !== model) {
          modelCandidates = [model, ...modelCandidates.filter((m) => m !== model)] // zapamiętaj działający
        }
        console.log(`Wizualizacja gotowa (model: ${model})`)
        return res.json({ image: `data:image/png;base64,${b64}`, model })
      }
      console.warn(`Model ${model}: ${r.status} ${r.message}`)
      if (!isModelMissing(r)) break // inny błąd (np. klucz, limit, treść) – nie ma sensu próbować dalej
    }

    const msg = last?.message || `OpenAI zwróciło błąd ${last?.status}`
    res.status(502).json({ error: msg })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Nie udało się połączyć z OpenAI: ' + err.message })
  }
})

// produkcyjnie serwer podaje też zbudowany frontend (npm run build)
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
app.use(express.static(dist))

app.listen(PORT, () => {
  console.log(`API: http://localhost:${PORT}  |  AI: ${API_KEY ? 'włączone' : 'wyłączone – brak OPENAI_API_KEY'}`)
})
