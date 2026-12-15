import { useCallback, useEffect, useRef, useState } from 'react';
import centroid from '@turf/centroid';

// Built by scripts/prepare-data.mjs and served from public/data, next to the app.
const dataUrl = (name) => `${import.meta.env.BASE_URL}data/${name}`;

async function loadJson(url, signal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
}

// Every map object is a node of one tree, keyed by its AGS prefix:
// Land '09' › Regierungsbezirk '091' (only BW, Bayern, Hessen, NRW) › Kreis '09162' › Gemeinde '09162000'.
// Berlin and Hamburg are one Kreis each; the Land stands for it and has no children.
const LEVEL_BY_LENGTH = { 2: 'land', 3: 'bezirk', 5: 'kreis', 8: 'gemeinde' };
export const levelOf = (id) => LEVEL_BY_LENGTH[id?.length] ?? null;

// Label points where the centroid doesn't fit: Brandenburg's falls on Berlin.
const LABEL_POINTS = { '12': [13.3, 53.05] };

function withCentroids(json, extra) {
    return json.features.map(f => ({
        ...f,
        centroid: LABEL_POINTS[f.properties.id] ?? centroid(f).geometry.coordinates,
        properties: { ...f.properties, ...extra(f.properties) },
    }));
}

/**
 * Loads the Länder, Bezirke and Kreise once; the Gemeinden of a Land arrive when the user
 * opens that Land (loadGemeinden). nodes: Map from id to feature; children: Map from a parent
 * id (null for Germany) to its child features.
 */
export default function useGermanyData() {
    const [data, setData] = useState({ boundary: null, laender: null, nodes: null, children: null, error: null });
    const [gemeinden, setGemeinden] = useState({});
    const loading = useRef(new Set());

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        Promise.all(['laender.json', 'bezirke.json', 'kreise.json'].map(n => loadJson(dataUrl(n), signal)))
            .then(([laender, bezirke, kreise]) => {
                const bezirkIds = new Set(bezirke.features.map(f => f.properties.id));
                const singleKreisLaender = new Set(['02', '11']);
                const nodes = new Map();
                const children = new Map();
                const add = (f) => {
                    nodes.set(f.properties.id, f);
                    const parent = f.properties.parent;
                    if (!children.has(parent)) children.set(parent, []);
                    children.get(parent).push(f);
                };
                withCentroids(laender, () => ({ level: 'land', parent: null })).forEach(add);
                withCentroids(bezirke, p => ({ level: 'bezirk', parent: p.id.slice(0, 2) })).forEach(add);
                kreise.features = kreise.features.filter(f => !singleKreisLaender.has(f.properties.id.slice(0, 2)));
                withCentroids(kreise, p => ({
                    level: 'kreis',
                    parent: bezirkIds.has(p.id.slice(0, 3)) ? p.id.slice(0, 3) : p.id.slice(0, 2),
                })).forEach(add);
                setData(d => ({ ...d, laender: children.get(null), nodes, children }));
            })
            .catch(error => {
                if (signal.aborted) return;
                console.error('Error loading map data:', error);
                setData(d => ({ ...d, error }));
            });
        loadJson(dataUrl('boundary.json'), signal)
            .then(boundary => setData(d => ({ ...d, boundary })))
            .catch(() => {});
        return () => controller.abort();
    }, []);

    // Gemeinden of one Land as nodes under their Kreis; a Land without any (Berlin, Hamburg,
    // Bremen: kreisfreie Städte only) is marked loaded with none.
    const loadGemeinden = useCallback((land) => {
        if (!land || loading.current.has(land)) return;
        loading.current.add(land);
        if (['02', '04', '11'].includes(land)) {
            setGemeinden(g => ({ ...g, [land]: [] }));
            return;
        }
        loadJson(dataUrl(`gemeinden/${land}.json`))
            .then(json => setGemeinden(g => ({
                ...g,
                [land]: json.features.map(f => ({
                    ...f,
                    properties: { ...f.properties, level: 'gemeinde', parent: f.properties.id.slice(0, 5) },
                })),
            })))
            .catch(error => {
                loading.current.delete(land);
                console.error(`Error loading Gemeinden of ${land}:`, error);
            });
    }, []);

    return { ...data, gemeinden, loadGemeinden };
}
