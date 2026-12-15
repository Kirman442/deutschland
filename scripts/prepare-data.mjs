// Builds the map data in public/data from official open data; run with `npm run data`
// after a source changes. The output is committed.
//
// - Boundaries: BKG VG250 (Verwaltungsgebiete 1:250 000, Ebenen, Stand 31.12.),
//   © GeoBasis-DE / BKG, dl-de/by-2-0. Polygons are simplified for zoom 5–10, coordinates
//   rounded to ~1 m. Gemeinden become points: VG250_PK, the place of each Gemeinde.
// - Figures: Destatis Gemeindeverzeichnis (GV-ISys). Population and area per Gemeinde,
//   merged by AGS; Kreise, Regierungsbezirke and Länder are sums of their Gemeinden
//   (including gemeindefreie Gebiete, which add area but no population).
//
// Output: laender.json, bezirke.json (only the four Länder that have Regierungsbezirke),
// kreise.json, boundary.json (outline of Germany), gemeinden/<Land>.json (loaded per Land).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { unzipSync } from 'fflate';
import mapshaper from 'mapshaper';
import { readSheet } from 'read-excel-file/node';

const { applyCommands } = mapshaper;

const OUT = new URL('../public/data/', import.meta.url);
const CACHE = new URL('./.cache/', import.meta.url);

// Stand 31.12.2025, Bevölkerung auf Grundlage des Zensus 2022. For a newer year, change
// the date here and the "Stand" line in src/components/SidePanel.jsx.
const GV_DATE = '31122025';
const GV_URL = 'https://www.destatis.de/DE/Themen/Laender-Regionen/Regionales/Gemeindeverzeichnis/' +
    `Administrativ/Archiv/GVAuszugJ/${GV_DATE}_Auszug_GV.xlsx?__blob=publicationFile`;
// VG250 with the same territorial status as the Gemeindeverzeichnis (31.12. of that year),
// so every AGS matches (Hanau, for one, is kreisfrei only since 1.1.2026).
const VG_URL = 'https://daten.gdz.bkg.bund.de/produkte/vg/vg250_ebenen_1231/' +
    `${GV_DATE.slice(4)}/vg250_12-31.utm32s.shape.ebenen.zip`;
const VG_LAYERS = ['VG250_STA', 'VG250_LAN', 'VG250_RBZ', 'VG250_KRS', 'VG250_PK'];

// Textkennzeichen of the Gemeindeverzeichnis for kreisangehörige Gemeinden. Kreisfreie
// Städte (61, 62) are their own Kreis and get no point; gemeindefreie Gebiete (65, 66) neither.
const GEMEINDE_TYPES = { '60': 'Markt', '63': 'Stadt', '64': 'Gemeinde', '67': 'Große Kreisstadt' };
const FIGURES = ['population', 'population_man', 'population_woman', 'area'];

// Downloads once into scripts/.cache, so a rerun does not fetch 70 MB again.
async function cached(name, url) {
    const file = new URL(name, CACHE);
    if (existsSync(file)) return readFile(file);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    await mkdir(CACHE, { recursive: true });
    await writeFile(file, buffer);
    return buffer;
}

// Figures per Gemeinde and their sums per Kreis, Regierungsbezirk and Land, keyed by AGS
// prefix: '09' Land, '091' Bezirk, '09162' Kreis, '09162000' Gemeinde. Gemeinden also carry
// name, type and Grad der Verstädterung.
async function readGemeindeverzeichnis() {
    const xlsx = await cached(`${GV_DATE}_Auszug_GV.xlsx`, GV_URL);
    const rows = await readSheet(xlsx, `Onlineprodukt_Gemeinden${GV_DATE}`);
    const figures = new Map();
    const add = (key, values) => {
        const sum = figures.get(key) ?? { population: 0, population_man: 0, population_woman: 0, area: 0 };
        for (const k of FIGURES) sum[k] += values[k];
        figures.set(key, sum);
    };
    const gemeinden = [];
    for (const row of rows) {
        const [satzart, textkennzeichen, land, rb, kreis, , gem, , area, population, man, woman] = row;
        if (satzart !== '60') continue;
        const values = { population: population || 0, population_man: man || 0, population_woman: woman || 0, area };
        const ags = `${land}${rb}${kreis}${gem}`;
        add(ags, values);
        add(`${land}${rb}${kreis}`, values);
        add(`${land}${rb}`, values);
        add(land, values);
        if (GEMEINDE_TYPES[textkennzeichen]) {
            // Grad der Verstädterung (EU DEGURBA): 1 dicht, 2 mittel, 3 gering besiedelt.
            gemeinden.push({ ags, type: GEMEINDE_TYPES[textkennzeichen], urban: row[18] ? Number(row[18]) : undefined });
        }
    }
    for (const sum of figures.values()) sum.area = Math.round(sum.area * 100) / 100;
    return { figures, gemeinden };
}

// The VG250 shapefiles we need, as { 'VG250_LAN.shp': Buffer, … } for mapshaper.
async function readVg250() {
    const zip = unzipSync(new Uint8Array(await cached(`vg250_1231_${GV_DATE.slice(4)}.zip`, VG_URL)), {
        filter: f => VG_LAYERS.some(l => f.name.includes(`/${l}.`)),
    });
    return Object.fromEntries(Object.entries(zip).map(([path, bytes]) => [path.split('/').pop(), Buffer.from(bytes)]));
}

// One layer in WGS84 as GeoJSON features. Only land areas (GF 4): VG250 also has the
// Bodensee and the coastal waters as separate parts. interval: simplification in metres.
async function vgLayer(files, layer, interval) {
    const inputs = Object.fromEntries(Object.entries(files).filter(([name]) => name.startsWith(`${layer}.`)));
    const simplify = interval ? `-simplify interval=${interval} keep-shapes` : '';
    const filter = layer === 'VG250_PK' ? '' : '-filter "GF == 4"';
    const output = await applyCommands(
        `-i ${layer}.shp encoding=utf8 ${filter} ${simplify} -proj wgs84 ` +
        `-o ${layer}.json format=geojson geojson-type=FeatureCollection precision=0.00001`,
        inputs,
    );
    return JSON.parse(output[`${layer}.json`]).features;
}

function withFigures(feature, figures, properties) {
    const values = figures.get(properties.id);
    if (!values) throw new Error(`No figures for ${properties.id} (${properties.name})`);
    return { type: 'Feature', geometry: feature.geometry, properties: { ...properties, ...values } };
}

async function write(name, data) {
    const json = JSON.stringify(data);
    await writeFile(new URL(name, OUT), json);
    console.log(`${name}: ${(json.length / 1024).toFixed(0)} KB`);
}

const collection = (features) => ({ type: 'FeatureCollection', features });

await mkdir(new URL('gemeinden/', OUT), { recursive: true });
const [{ figures, gemeinden }, files] = await Promise.all([readGemeindeverzeichnis(), readVg250()]);

const outline = await vgLayer(files, 'VG250_STA', 1000);
await write('boundary.json', collection(outline.map(f => ({ type: 'Feature', geometry: f.geometry, properties: {} }))));

const laender = await vgLayer(files, 'VG250_LAN', 800);
await write('laender.json', collection(laender.map(f =>
    withFigures(f, figures, { id: f.properties.AGS, name: f.properties.GEN }))));

const bezirke = await vgLayer(files, 'VG250_RBZ', 500);
await write('bezirke.json', collection(bezirke.map(f =>
    withFigures(f, figures, { id: f.properties.AGS, name: f.properties.GEN }))));

// Landkreis, Kreis, Kreisfreie Stadt or Stadtkreis; kind tells the two groups apart.
const STADT = new Set(['Kreisfreie Stadt', 'Stadtkreis']);
const kreise = await vgLayer(files, 'VG250_KRS', 400);
await write('kreise.json', collection(kreise.map(f => withFigures(f, figures, {
    id: f.properties.AGS,
    name: f.properties.GEN,
    bez: f.properties.BEZ,
    kind: STADT.has(f.properties.BEZ) ? 'stadt' : 'landkreis',
}))));

// Gemeinde points, one file per Land.
const round = (n) => Math.round(n * 1e5) / 1e5;
const places = new Map((await vgLayer(files, 'VG250_PK')).map(f => [f.properties.AGS, f]));
const byLand = new Map();
for (const g of gemeinden) {
    const place = places.get(g.ags);
    if (!place) throw new Error(`No VG250 point for Gemeinde ${g.ags}`);
    const feature = {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: place.geometry.coordinates.map(round) },
        properties: { id: g.ags, name: place.properties.GEN, type: g.type, urban: g.urban, ...figures.get(g.ags) },
    };
    const land = g.ags.slice(0, 2);
    if (!byLand.has(land)) byLand.set(land, []);
    byLand.get(land).push(feature);
}
for (const [land, features] of [...byLand].sort()) {
    await write(`gemeinden/${land}.json`, collection(features));
}
