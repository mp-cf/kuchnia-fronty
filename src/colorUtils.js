// Konwersje kolorów i algorytm przemalowania frontów (bez AI).
// Pracujemy w przestrzeni CIELAB: z docelowego koloru bierzemy barwę (a, b)
// i bazową jasność, a z oryginalnego zdjęcia – różnice jasności (cienie,
// odblaski, faktura, krawędzie frontów). Dzięki temu nowy kolor wygląda
// naturalnie, a nie jak płaska plama farby.

const srgbToLinear = (c) => {
  c /= 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

const linearToSrgb = (c) => {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(v * 255)))
}

// Tablica przyspieszająca konwersję 0..255 -> liniowe
const LIN = new Float32Array(256)
for (let i = 0; i < 256; i++) LIN[i] = srgbToLinear(i)

const Xn = 0.95047
const Yn = 1.0
const Zn = 1.08883

const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
const fInv = (t) => {
  const t3 = t * t * t
  return t3 > 216 / 24389 ? t3 : (116 * t - 16) / (24389 / 27)
}

export function rgbToLab(r, g, b) {
  const R = LIN[r]
  const G = LIN[g]
  const B = LIN[b]
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / Xn
  const Y = (R * 0.2126 + G * 0.7152 + B * 0.0722) / Yn
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / Zn
  const fx = f(X)
  const fy = f(Y)
  const fz = f(Z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

export function labToRgb(L, a, b) {
  const fy = (L + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const X = fInv(fx) * Xn
  const Y = fInv(fy) * Yn
  const Z = fInv(fz) * Zn
  const R = X * 3.2406 + Y * -1.5372 + Z * -0.4986
  const G = X * -0.9689 + Y * 1.8758 + Z * 0.0415
  const B = X * 0.0557 + Y * -0.204 + Z * 1.057
  return [linearToSrgb(R), linearToSrgb(G), linearToSrgb(B)]
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Jasność L* (0..100) dla każdego piksela – liczona raz po wczytaniu zdjęcia. */
export function computeLightness(imageData) {
  const { data, width, height } = imageData
  const out = new Float32Array(width * height)
  for (let i = 0, p = 0; p < out.length; p++, i += 4) {
    out[p] = rgbToLab(data[i], data[i + 1], data[i + 2])[0]
  }
  return out
}

/**
 * Nakłada kolor na zaznaczone fronty.
 * @param {ImageData} src      oryginalne zdjęcie
 * @param {Float32Array} lightness  L* oryginału
 * @param {Uint8ClampedArray} maskAlpha  0..255 – siła zaznaczenia (wygładzona maska)
 * @param {string} hex        kolor docelowy
 * @param {object} opts       { contrast: ile zachować cieni/faktury, gloss: połysk }
 * @returns {ImageData}
 */
export function recolor(src, lightness, maskAlpha, hex, opts = {}) {
  const contrast = opts.contrast ?? 0.85
  const gloss = opts.gloss ?? 0
  const { width, height, data } = src
  const out = new ImageData(new Uint8ClampedArray(data), width, height)
  const o = out.data

  // średnia jasność zaznaczonego obszaru = "kolor bazowy" starych frontów
  let sum = 0
  let wsum = 0
  for (let p = 0; p < maskAlpha.length; p++) {
    const w = maskAlpha[p]
    if (w > 128) {
      sum += lightness[p]
      wsum++
    }
  }
  if (!wsum) return out
  const meanL = sum / wsum

  const [tr, tg, tb] = hexToRgb(hex)
  const [tL, ta, tb2] = rgbToLab(tr, tg, tb)

  // Bardzo ciemne/jasne kolory mają mniej "zapasu" jasności – skalujemy
  // różnice tak, by nie przepalać bieli ani nie zalewać czerni.
  const headroomUp = Math.max(4, 100 - tL)
  const headroomDown = Math.max(4, tL)

  // cache: ta sama jasność -> ten sam wynik (przyspiesza ~10x)
  const cache = new Map()

  for (let p = 0, i = 0; p < maskAlpha.length; p++, i += 4) {
    const m = maskAlpha[p]
    if (!m) continue
    let d = (lightness[p] - meanL) * contrast
    // miękkie ograniczenie różnic jasności
    d = d >= 0 ? headroomUp * Math.tanh(d / headroomUp) : headroomDown * Math.tanh(d / headroomDown)
    // połysk: wzmocnienie jasnych refleksów
    if (gloss && d > 0) d *= 1 + gloss
    const L = Math.max(0, Math.min(100, tL + d))
    const key = Math.round(L * 4)
    let rgb = cache.get(key)
    if (!rgb) {
      rgb = labToRgb(key / 4, ta, tb2)
      cache.set(key, rgb)
    }
    const a = m / 255
    o[i] = data[i] + (rgb[0] - data[i]) * a
    o[i + 1] = data[i + 1] + (rgb[1] - data[i + 1]) * a
    o[i + 2] = data[i + 2] + (rgb[2] - data[i + 2]) * a
  }
  return out
}

/**
 * "Różdżka": zaznacza sąsiadujące piksele o podobnym kolorze.
 * Zwraca Uint8Array (1 = zaznaczony).
 */
export function floodSelect(src, x, y, tolerance) {
  const { width, height, data } = src
  const sel = new Uint8Array(width * height)
  const seedI = (y * width + x) * 4
  const [L0, a0, b0] = rgbToLab(data[seedI], data[seedI + 1], data[seedI + 2])
  const tol2 = tolerance * tolerance
  const stack = [y * width + x]
  const visited = new Uint8Array(width * height)
  visited[y * width + x] = 1
  while (stack.length) {
    const p = stack.pop()
    const i = p * 4
    const [L, a, b] = rgbToLab(data[i], data[i + 1], data[i + 2])
    // jasność liczymy słabiej – cienie na jednym froncie mają się zaznaczać
    const dL = (L - L0) * 0.6
    const da = a - a0
    const db = b - b0
    if (dL * dL + da * da + db * db > tol2) continue
    sel[p] = 1
    const px = p % width
    const py = (p - px) / width
    if (px > 0 && !visited[p - 1]) { visited[p - 1] = 1; stack.push(p - 1) }
    if (px < width - 1 && !visited[p + 1]) { visited[p + 1] = 1; stack.push(p + 1) }
    if (py > 0 && !visited[p - width]) { visited[p - width] = 1; stack.push(p - width) }
    if (py < height - 1 && !visited[p + width]) { visited[p + width] = 1; stack.push(p + width) }
  }
  return sel
}

// Y (luminancja liniowa) z L*
const lToY = (L) => fInv((L + 16) / 116)

// tablica liniowe 0..1 -> sRGB 0..255 (4096 kroków)
const TO_SRGB = new Uint8ClampedArray(4097)
for (let i = 0; i <= 4096; i++) TO_SRGB[i] = linearToSrgb(i / 4096)

/** średnia jasność L* zaznaczonego obszaru */
function maskMeanL(lightness, maskAlpha) {
  let sum = 0
  let n = 0
  for (let p = 0; p < maskAlpha.length; p++) {
    if (maskAlpha[p] > 128) {
      sum += lightness[p]
      n++
    }
  }
  return n ? sum / n : null
}

/**
 * Nakłada dekor (np. drewno) na zaznaczone fronty.
 * `tex` to ImageData tekstury o rozmiarze zdjęcia (już ułożonej i przeskalowanej).
 * Z tekstury bierzemy kolor i usłojenie, a ze zdjęcia – cienie i odblaski.
 */
export function retexture(src, lightness, maskAlpha, tex, texHex, opts = {}) {
  const contrast = opts.contrast ?? 0.85
  const { width, height, data } = src
  const out = new ImageData(new Uint8ClampedArray(data), width, height)
  const o = out.data
  const t = tex.data
  const meanL = maskMeanL(lightness, maskAlpha)
  if (meanL === null) return out

  const [hr, hg, hb] = hexToRgb(texHex)
  const baseL = rgbToLab(hr, hg, hb)[0] // średnia jasność dekoru
  const baseY = lToY(baseL)
  const headroomUp = Math.max(4, 100 - baseL)
  const headroomDown = Math.max(4, baseL)
  const cache = new Map()

  for (let p = 0, i = 0; p < maskAlpha.length; p++, i += 4) {
    const m = maskAlpha[p]
    if (!m) continue
    let d = (lightness[p] - meanL) * contrast
    d = d >= 0 ? headroomUp * Math.tanh(d / headroomUp) : headroomDown * Math.tanh(d / headroomDown)
    const key = Math.round(d * 4)
    let k = cache.get(key)
    if (k === undefined) {
      k = lToY(Math.max(0, Math.min(100, baseL + key / 4))) / baseY
      cache.set(key, k)
    }
    const a = m / 255
    const r = TO_SRGB[Math.min(4096, (LIN[t[i]] * k * 4096) | 0)]
    const g = TO_SRGB[Math.min(4096, (LIN[t[i + 1]] * k * 4096) | 0)]
    const b = TO_SRGB[Math.min(4096, (LIN[t[i + 2]] * k * 4096) | 0)]
    o[i] = data[i] + (r - data[i]) * a
    o[i + 1] = data[i + 1] + (g - data[i + 1]) * a
    o[i + 2] = data[i + 2] + (b - data[i + 2]) * a
  }
  return out
}
