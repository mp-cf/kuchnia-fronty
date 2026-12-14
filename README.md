# Nowe fronty – wizualizer kuchni

Aplikacja React, w której użytkownik wgrywa zdjęcie swojej kuchni, zaznacza fronty
i wybiera kolor z próbnika. Nowy kolor nakłada się na fronty od razu, z zachowaniem cieni, odblasków i krawędzi.

## Dwa tryby

| | Podgląd (domyślny) | Wizualizacja AI (opcjonalna) |
|---|---|---|
| Potrzebny klucz | **nie** | tak – `OPENAI_API_KEY` |
| Szybkość | natychmiast | ok. 20–60 s |
| Koszt | 0 zł | płatne za każde zdjęcie wg cennika OpenAI |
| Zaznaczanie frontów | ręcznie (wielokąt, różdżka, pędzel) | niepotrzebne, maska jest tylko wskazówką |
| Jakość | realistyczne przebarwienie istniejących frontów | fotorealistycznie przerysowane fronty, ale AI potrafi zmienić drobne szczegóły |

Podgląd działa w całości w przeglądarce (canvas + przestrzeń barw CIELAB) i zdjęcie nigdzie nie jest wysyłane.

## Uruchomienie

```bash
npm install
npm run dev
```

Frontend: http://localhost:5173 (Vite), API: http://localhost:8787.

### Włączenie trybu AI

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
- `src/colorUtils.js` – konwersje RGB↔Lab, algorytm przemalowania, różdżka (flood fill)
- `src/App.jsx` – interfejs, narzędzia zaznaczania, cofanie, pobieranie PNG, wywołanie AI
- `server/index.js` – backend (proxy do OpenAI z kluczem po stronie serwera)

## Pomysły na dalszy rozwój

- Automatyczne wykrywanie frontów (np. model segmentacji SAM w przeglądarce albo przez API), żeby użytkownik nie musiał nic zaznaczać.
- Fronty drewnopodobne: nakładanie tekstury zamiast jednolitego koloru.
- Próbnik pobierany z katalogu producenta frontów (kolory, nazwy, ceny).
