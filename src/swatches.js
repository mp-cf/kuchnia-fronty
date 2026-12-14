// Próbnik frontów. Dodanie nowego = nowy obiekt w tablicy.
// - kolor jednolity: podaj `hex`
// - dekor drewna: podaj też `texture` (plik w public/textures); `hex` to kolor średni (dla trybu AI i podpowiedzi)
export const SWATCHES = [
  { id: 'bialy', name: 'Biały mat', hex: '#F1EFEA', finish: 'matowy', aiName: 'warm matte white' },
  { id: 'kaszmir', name: 'Kaszmir', hex: '#D6C8B3', finish: 'matowy', aiName: 'cashmere beige, matte' },
  { id: 'antracyt', name: 'Antracyt', hex: '#3B3E42', finish: 'matowy', aiName: 'anthracite dark grey, matte' },
  {
    id: 'dab-bielony',
    name: 'Dąb bielony',
    hex: '#E3D1BE',
    texture: 'textures/dab-bielony.webp',
    finish: 'drewno',
    aiName: 'light bleached oak wood veneer with fine straight grain, matte',
  },
  {
    id: 'dab-naturalny',
    name: 'Dąb naturalny',
    hex: '#956E42',
    texture: 'textures/dab-naturalny.webp',
    finish: 'drewno',
    aiName: 'natural rustic golden-brown oak wood with visible knots and grain, matte',
  },
  {
    id: 'orzech',
    name: 'Orzech',
    hex: '#4F3E34',
    texture: 'textures/orzech.webp',
    finish: 'drewno',
    aiName: 'dark walnut wood veneer with fine flowing grain, matte',
  },
]
