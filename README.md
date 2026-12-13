# Orso Stream

WebApp e PWA mobile-first ottimizzata per **iOS (Safari / Home Screen)** basata sull'ecosistema **[AnantPlay/android](https://github.com/AnantPlay/android)**.

## Funzionalità incluse
- **Scoperta & Cataloghi**: Home, Film, Serie TV, Sport Live, Anime, IPTV, sezione 18+ sbloccabile (10 tocchi sulla versione in Impostazioni oppure pressione prolungata 10s sul logo).
- **Cataloghi & Metadati**: Cinemeta, Kitsu, TMDB Stremio addon, AIOMetadata (predefinito + URL personalizzato), Wikidata (Rotten Tomatoes + classificazione età), Raccomandazioni (`Recs` + AniList), Skip Intro/Recap/Credits (`TheIntroDB` + `AniSkip`).
- **iOS Mobile PWA**: Safe-area notch/Dynamic Island, bottom tab bar iOS, `OrsoPlayer` con HLS nativo iOS Safari, **AirPlay**, **Picture-in-Picture**, Lock Screen `MediaSession`, gesture touch (doppio tap `-10s/+10s`, hold `2x`, swipe luminosità/volume), sottotitoli multi-fonte (OpenSubtitles, TheSubtitleDB, SubDL, Stremio addon) con personalizzazione stile e timing `-0.1s/+0.1s`.
- **IPTV**: Liste M3U, stream singoli, Xtream Codes, portali **Stalker / Ministra (MAC)**, filtri categoria/paese/lingua, Pin, controllo offline automatico.
- **Sync & Aggiornamento automatico**:
  - **Runtime live**: ogni 6h/12h/15m sincronizza automaticamente `AnantPlay/scripts` (`frame.js`, `roles.js`, `spatnav.js`, `autosearch.js`), `AnantPlay/index`, `AnantPlay/scraper`, `AnantPlay/sources` e blocklist HaGeZi.
  - **Upstream Watcher**: controlla ogni ora i rilasci di `AnantPlay/android` + workflow GitHub Actions (`.github/workflows/upstream-sync.yml`).

## Avvio locale

```bash
npm install
npm --prefix server install
npm --prefix client install
npm run install:browser   # opzionale: installa Chromium per estrazione automatica stream
npm run dev
```

In produzione:
```bash
npm run build
npm start
```
Apri su iPhone Safari `http://<IP-DEL-TUO-SERVER>:3001` (oppure `5173` in dev) → Condividi → **Aggiungi alla schermata Home**.
