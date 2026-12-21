# Pianoforte Blu Tenue — Web App PWA (`app/` — `v0.1.5`)

Web App statica **zero-dipendenze** installabile su schermata Home (**Android** e **iPhone/iPad**), ottimizzata per la **Modalità Leggio** su pianoforte reale.

## Funzionalità incluse (`v0.1.5`)
- **Microfono Piano Reale (senza cavi):** pulsante `🎤 MIC` nella barra Play con calibrazione rumore `0.6s`, rilevamento **accordi e ribattuti** in `WAIT` mode (FFT armonica) + **pitch libero** (YIN/autocorrelazione), anti-feedback automatico, slider sensibilità e riduzione eco opzionale.
- **Note di Fuoco Sceniche (`<canvas>` 60fps):** sfondo nero OLED `#000000` con barre infuocate animate (lingue di fiamma, nucleo incandescente, braci e scintille all'impatto). 3 stili: **Fuoco Vivo**, **Blu Tenue** e **Per Nota**.
- **Schermo Intero (`⛶`):** Fullscreen nativo su Android/PC + Vista Pulita su iPhone Safari.
- **Libreria con 4 brani demo pronti:** *Inno alla Gioia*, *Per Elisa*, *Tanti Auguri a Te* (con testi karaoke) e *Preludio in Do Maggiore (BWV 846 — Estratto)*.
- **Palco Nero OLED (`#000000`) a 60fps (`<canvas>`):** note a cascata proporzionali alla durata, tastiera interattiva multi-touch, **marcatore `Do4`** in blu tenue, auto-zoom per smartphone/tablet e `Screen Wake Lock`.
- **Modalità `WAIT` e `FLOW`:** si ferma sulla nota o accordo atteso oppure scorre continuamente con feedback e riepilogo finale.
- **Editor manuale & *step-entry*:** notazione italiana (`Do4 Re4 Mi4(2)`) o inglese (`C4 D4 E4`), accordi (`[Do4+Mi4+Sol4]`), testi karaoke e anteprima audio.
- **Import MIDI (`.mid`/`.midi`/`.kar`):** parser binario nativo nel browser senza librerie esterne + backup `.piano.json`.
- **Supporto opzionale Web MIDI (USB/BT)** su Android Chrome / Desktop e tasti PC (`A–K`, `Z`/`X` per ottava) per prove da computer.

## File Principali
- `index.html`, `manifest.json`, `sw.js`: struttura app e supporto PWA offline.
- `mascot.png`, `icon-512.png`, `apple-touch-icon.png`: mascotte e icone ufficiali del Mind Flayer elegante blu tenue.
- `css/theme.css`, `css/app.css`: palette blu notte / blu tenue e layout responsive leggio.
- `js/music.js`: teoria musicale, parser manuale, colori e formattazione.
- `js/demos.js`: dataset dei 4 brani demo in formato `SongJSON v1.0`.
- `js/midi-parser.js`: parser binario Standard MIDI File (Type 0 e Type 1).
- `js/storage.js`: salvataggio locale brani, preferenze e statistiche.
- `js/audio.js`: sintetizzatore pianoforte multi-armonico Web Audio con bus separati e metronomo.
- `js/mic-detector.js`: ascolto live dal pianoforte reale via microfono (FFT armonica per `WAIT`/accordi + YIN pitch detection, zero cavi).
- `js/renderer.js`: motore grafico `<canvas>` 60fps con note di fuoco animate e tastiera adattiva.
- `js/engine.js`: Master Clock `AudioContext.currentTime`, `Wait`/`Flow`, input touch/PC/Web MIDI e Wake Lock.
- `js/app.js`: controller UI e Service Worker.

## Avvio Locale o Pubblicazione
- **Locale rapido:** apri `index.html` nel browser oppure servi la cartella in HTTP (es. `py -m http.server 8765 --directory .`) per abilitare anche il Service Worker PWA.
- **Sul telefono (gratis, HTTPS):** pubblica la cartella `app/` su **GitHub Pages**, poi apri il link da **Chrome (Android)** o **Safari (iOS)** e scegli **Aggiungi a schermata Home**.
