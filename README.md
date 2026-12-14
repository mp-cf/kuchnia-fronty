# Nowe fronty – wizualizer kuchni

Aplikacja React, w której użytkownik wgrywa zdjęcie swojej kuchni, wybiera kolor lub dekor drewna
z próbnika i klika „Generuj”. Model obrazów OpenAI rozpoznaje fronty i przemalowuje je, zostawiając
resztę kuchni bez zmian. Wygenerowane warianty zostają w zakładkach, więc łatwo je porównać.

Aplikacja wymaga klucza `OPENAI_API_KEY` na serwerze. Każde wygenerowanie jest płatne według cennika OpenAI
i trwa zwykle 20–60 s. Przy dekorach drewna do OpenAI wysyłana jest też próbka tekstury jako wzór.

## Uruchomienie

```bash
npm install
npm run dev
```

Frontend: http://localhost:5173 (Vite), API: http://localhost:8787.

### Klucz OpenAI

```bash
cp .env.example .env
```

W pliku `.env` wpisz `OPENAI_API_KEY=sk-...` i uruchom ponownie `npm run dev`.
Klucz zostaje na serwerze (`server/index.js`) i nie trafia do przeglądarki. Nie wstawiaj go do kodu frontendu.

Serwer wywołuje `POST /v1/images/edits` i sam wybiera model: najpierw `OPENAI_IMAGE_MODEL` (jeśli ustawiony), potem najnowszy model `gpt-image*` dostępny dla Twojego klucza. Gdy OpenAI wycofa model, serwer przejdzie na kolejny.

### Produkcja

```bash
npm run build
npm start
```

`npm run build` buduje frontend do `dist/`, a `npm start` uruchamia serwer Express, który podaje frontend i API (port ze zmiennej `PORT`, domyślnie 8787).

## Struktura

- `src/swatches.js` – próbnik kolorów (dodanie koloru = nowy obiekt w tablicy)
- `public/textures/` – zdjęcia dekorów drewna
- `src/App.jsx` – interfejs: wgrywanie zdjęcia, próbnik, generowanie, porównanie wariantów, pobieranie
- `server/index.js` – backend (proxy do OpenAI z kluczem po stronie serwera)
