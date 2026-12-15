# Deutschland auf einen Blick

Interaktive Karte der Bevölkerung Deutschlands: Bundesländer, Regierungsbezirke, Kreise und Gemeinden.
Live: https://gis.krmn.app/deutschland/

- Vite + React + deck.gl (interleaved in MapLibre), Grundkarte CARTO Positron
- Daten: Destatis Gemeindeverzeichnis (GV-ISys, Stand 31.12.2025, Basis Zensus 2022);
  Verwaltungsgrenzen © GeoBasis-DE / BKG (2025), VG250, dl-de/by-2-0

```
npm install
npm run dev      # lokal
npm run data     # public/data neu erzeugen (lädt VG250 und GV-ISys herunter)
npm run deploy   # Build und Veröffentlichung auf gh-pages
```
