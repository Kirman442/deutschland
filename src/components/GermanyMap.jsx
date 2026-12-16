import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { Map as MapView, useControl } from '@vis.gl/react-maplibre';
import SidePanel from './SidePanel';
import LegalModal from './LegalModal';
import MapLegend from './MapLegend';
import CityList from './CityList';
import { rankTable } from '../map/places';
import { formatArea, formatDensity, formatPeople, formatUrban } from '../map/format';
import { MAX_ZOOM, MIN_ZOOM, boundsOf, viewStateFor } from '../map/camera';
import useGermanyData, { levelOf } from '../map/useGermanyData';
import { selectionFromHash, selectionReducer, selectionToHash } from '../map/selection';
import {
    areaLabelsLayer,
    areasLayer,
    bezirkeBaseLayer,
    boundaryGlowLayers,
    cityPointsLayer,
    laenderLabelsLayer,
    laenderLayer,
} from '../map/layers';

// Carto Positron vector style (no API key). deck.gl draws into MapLibre's own WebGL context
// (interleaved), so the polygons can sit below the basemap's place and river names.
const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

// Impressum and Datenschutz sit in MapLibre's attribution ("i"), next to the CARTO credits.
// The links only set the hash; the app opens them as a dialog (see legalFromHash).
const ATTRIBUTION = {
    customAttribution: 'Grenzen © GeoBasis-DE / BKG (2025) | <a href="#impressum">Impressum</a> | <a href="#datenschutz">Datenschutz</a>',
};
const LEGAL_IDS = ['impressum', 'datenschutz'];
const legalFromHash = () => LEGAL_IDS.find(id => `#${id}` === window.location.hash) ?? null;

// The overlay applies this to MapLibre's canvas: a hand over everything clickable.
const getCursor = ({ isHovering, isDragging }) =>
    isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab';

function DeckOverlay(props) {
    const overlay = useControl(() => new MapboxOverlay({ ...props, interleaved: true }));
    overlay.setProps(props);
    return null;
}

// Basemap labels that only add noise at close zoom: street names, house numbers, POIs and the
// names of villages and hamlets (our Gemeinde points already mark those). Matched by layer id
// and by OpenMapTiles source layer, so a renamed layer in Carto's style still falls under it.
const NOISY_LABEL_ID = /road|street|housenum|poi|hamlet|suburb|neighbou?rhood|village|airport|aeroway|rail|transit|shield|building/i;
const NOISY_SOURCE_LAYERS = new Set(['transportation_name', 'housenumber', 'poi', 'aerodrome_label', 'mountain_peak']);

function hideNoisyLabels(map) {
    for (const layer of map.getStyle().layers) {
        if (layer.type !== 'symbol') continue;
        if (NOISY_LABEL_ID.test(layer.id) || NOISY_SOURCE_LAYERS.has(layer['source-layer'])) {
            map.setLayoutProperty(layer.id, 'visibility', 'none');
        }
    }
}

// The first symbol layer of the style: map polygons go below it, our own labels above.
function firstLabelLayerId(map) {
    return map.getStyle().layers.find(l => l.type === 'symbol')?.id ?? null;
}

// Phones get the panel as a sheet at the bottom; see .control-panel in index.css.
const MOBILE_BREAKPOINT = 640;
const PANEL_WIDTH = 390;

function useWindowSize() {
    const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
    useEffect(() => {
        const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return size;
}

// Space around the fitted area: keep it clear of the panel and, once something is open, of the
// town list at the top left.
const CITY_LIST_WIDTH = 300;

function cameraPadding({ width, height }, withCityList) {
    if (width <= MOBILE_BREAKPOINT) {
        return { top: 20, left: 20, right: 20, bottom: Math.round(height * 0.45) + 20 };
    }
    const right = Math.min(PANEL_WIDTH, width / 2) + 40;
    const left = withCityList ? Math.min(CITY_LIST_WIDTH, (width - right) / 3) + 40 : 40;
    return { top: 40, left, bottom: 40, right };
}

const TOOLTIP_TITLES = { land: 'Bundesland', bezirk: 'Regierungsbezirk' };

// Hover card for any map object; drawn by React next to the pointer.
function MapTooltip({ info }) {
    const p = info.object.properties;
    const title = p.level === 'gemeinde' ? p.type ?? 'Gemeinde' : p.level === 'kreis' ? p.bez : TOOLTIP_TITLES[p.level];
    return (
        <div className="map-tooltip" style={{ left: info.x + 16, top: info.y + 18 }}>
            <div><b>{title}</b></div>
            <div><b>Name:</b> {p.name}</div>
            <div><b>Bevölkerung:</b> {formatPeople(p.population)}</div>
            <div><b>Fläche:</b> {formatArea(p.area)}</div>
            <div><b>Dichte:</b> {formatDensity(p)}</div>
            {p.urban && <div><b>Verstädterung:</b> {formatUrban(p.urban)}</div>}
        </div>
    );
}

const EMPTY = [];
const TOWN_TYPES = new Set(['Stadt', 'Große Kreisstadt']);

const GermanyMap = () => {
    const data = useGermanyData();
    const { nodes, children, gemeinden, loadGemeinden } = data;
    const [selection, dispatch] = useReducer(selectionReducer, window.location.hash, selectionFromHash);
    const windowSize = useWindowSize();
    const selectedId = selection.id;
    const landId = selectedId?.slice(0, 2) ?? null;

    // The Gemeinden of the open Land are loaded on demand.
    useEffect(() => { loadGemeinden(landId); }, [landId, loadGemeinden]);
    const landGemeinden = (landId && gemeinden[landId]) || EMPTY;
    const gemeindeById = useMemo(() => new Map(landGemeinden.map(g => [g.properties.id, g])), [landGemeinden]);
    const gemeindenByKreis = useMemo(() => {
        const m = new Map();
        for (const g of landGemeinden) {
            if (!m.has(g.properties.parent)) m.set(g.properties.parent, []);
            m.get(g.properties.parent).push(g);
        }
        return m;
    }, [landGemeinden]);

    const nodeOf = useCallback(
        // Nothing until the Kreise are in: a Gemeinde needs its Kreis for the path.
        (id) => (id && nodes ? (levelOf(id) === 'gemeinde' ? gemeindeById.get(id) : nodes.get(id)) ?? null : null),
        [nodes, gemeindeById]
    );
    const childrenOf = useCallback(
        (id) => (levelOf(id) === 'kreis' ? gemeindenByKreis.get(id) : children?.get(id ?? null)) ?? EMPTY,
        [children, gemeindenByKreis]
    );
    const parentOf = useCallback((id) => nodeOf(id)?.properties.parent ?? null, [nodeOf]);

    // Path from the Land down to the selection; an unknown id (old link) is ignored.
    const current = nodeOf(selectedId);
    const path = useMemo(() => {
        const list = [];
        for (let n = current; n; n = nodeOf(n.properties.parent)) list.unshift(n);
        return list;
    }, [current, nodeOf]);
    const kreis = path.find(n => n.properties.level === 'kreis') ?? null;

    // Impressum / Datenschutz dialog: open while the hash is #impressum or #datenschutz.
    const [legal, setLegal] = useState(legalFromHash);
    useEffect(() => {
        const onHashChange = () => {
            const tab = legalFromHash();
            if (tab) setLegal(tab);
        };
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, []);

    const goBack = useCallback(() => dispatch({ type: 'back', parent: parentOf(selectedId) }), [parentOf, selectedId]);

    // Esc closes the dialog, otherwise goes one level up, like a click on an empty part of the map.
    useEffect(() => {
        const onKeyDown = (e) => {
            if (e.key !== 'Escape') return;
            if (legal) setLegal(null);
            else goBack();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [legal, goBack]);

    // Keep the URL hash in sync with the selection or the open dialog (replaceState: no history
    // entry per click).
    useEffect(() => {
        const hash = legal ? `#${legal}` : selectionToHash(selection);
        if (hash !== window.location.hash) {
            const { pathname, search } = window.location;
            window.history.replaceState(null, '', `${pathname}${search}${hash}`);
        }
    }, [selection, legal]);

    // The polygons on top of the Länder: children of the open Land or Bezirk; for a selected
    // Kreis or Gemeinde, the Kreis and its siblings.
    const areaParent = !current ? null
        : current.properties.level === 'gemeinde' ? kreis.properties.parent
            : current.properties.level === 'kreis' ? current.properties.parent
                : childrenOf(selectedId).length ? selectedId : null;
    const areas = areaParent ? childrenOf(areaParent) : EMPTY;
    const selectedAreaId = path.find(n => n.properties.parent === areaParent)?.properties.id ?? null;

    // Towns of the open Land, Bezirk or Landkreis (for a Gemeinde: of its Kreis) for the list at
    // the top left: kreisfreie Städte, Gemeinden with town rights, and Berlin and Hamburg
    // themselves. A kreisfreie Stadt is one town, so it keeps the list of its Bezirk or Land.
    const scope = kreis?.properties.kind === 'stadt' ? nodeOf(kreis.properties.parent) : kreis ?? current;
    const towns = useMemo(() => {
        if (!scope) return null;
        const prefix = scope.properties.id;
        const kreisName = (g) => nodes.get(g.properties.parent)?.properties.name;
        const list = [];
        if (scope.properties.level === 'land' && childrenOf(prefix).length === 0) {
            list.push({ ...scope.properties, label: 'Stadtstaat' });
        }
        for (const n of nodes.values()) {
            const p = n.properties;
            if (p.level === 'kreis' && p.kind === 'stadt' && p.id.startsWith(prefix)) list.push({ ...p, label: p.bez });
        }
        for (const g of landGemeinden) {
            const p = g.properties;
            if (TOWN_TYPES.has(p.type) && p.id.startsWith(prefix)) list.push({ ...p, label: p.type, kreis: kreisName(g) });
        }
        return list.sort((a, b) => b.population - a.population);
    }, [scope, nodes, childrenOf, landGemeinden]);

    // Gemeinde points: of the selected Landkreis (or the Kreis of the selected Gemeinde), else of
    // the open Bezirk. A kreisfreie Stadt has none, so the Gemeinden of its Bezirk stay visible.
    // A whole Land shows none: up to 2,300 points (Rheinland-Pfalz) hide its Kreise.
    const visibleCities = useMemo(() => {
        if (kreis?.properties.kind === 'landkreis') return gemeindenByKreis.get(kreis.properties.id) ?? EMPTY;
        const bezirk = path.find(n => n.properties.level === 'bezirk');
        if (!bezirk) return EMPTY;
        return landGemeinden.filter(g => g.properties.id.startsWith(bezirk.properties.id));
    }, [path, kreis, gemeindenByKreis, landGemeinden]);
    const selectedCityId = current?.properties.level === 'gemeinde' ? selectedId : null;

    // The camera flies to the selected Kreis (also for a Gemeinde), Bezirk or Land, or shows Germany.
    const focus = kreis ?? current;
    const viewState = useMemo(() => {
        const features = focus ? [focus] : data.laender;
        if (!features) return null;
        return viewStateFor(boundsOf(features), { ...windowSize, padding: cameraPadding(windowSize, Boolean(focus)) });
    }, [focus, data.laender, windowSize]);

    // Ranks for the "Platz … von …" line of the card.
    const ranks = useMemo(() => {
        if (!children) return null;
        const all = [...nodes.values()];
        return {
            land: rankTable(all.filter(n => n.properties.level === 'land')),
            bezirk: rankTable(all.filter(n => n.properties.level === 'bezirk')),
            kreis: rankTable(all.filter(n => n.properties.level === 'kreis')),
            gemeinde: rankTable(landGemeinden),
        };
    }, [nodes, children, landGemeinden]);

    // Hover from the map pointer, or from a row in the panel list. Kept apart: deck.gl reports
    // "nothing hovered" a frame after the pointer leaves the map for the panel, which would
    // wipe the row's highlight.
    const [mapHover, setMapHover] = useState(null);
    const [listHover, setListHover] = useState(null);
    const hoveredId = listHover?.key ?? mapHover?.object.properties.id ?? null;

    const dimmed = Boolean(areaParent);
    const glowLayers = useMemo(() => boundaryGlowLayers(data.boundary), [data.boundary]);
    const landLayer = useMemo(
        () => data.laender && laenderLayer(data.laender, { dimmed, selectedId: landId, hoveredId: levelOf(hoveredId) === 'land' ? hoveredId : null }),
        [data.laender, dimmed, landId, hoveredId]
    );
    const landLabels = useMemo(
        () => data.laender && laenderLabelsLayer(data.laender, dimmed ? landId : null),
        [data.laender, dimmed, landId]
    );
    // With a Bezirk open, its neighbours in the same Land stay on the map and clickable.
    const bezirke = levelOf(areaParent) === 'bezirk' ? childrenOf(landId) : null;
    const hoveredBezirk = levelOf(hoveredId) === 'bezirk' ? hoveredId : null;
    const bezirkLayer = useMemo(() => bezirkeBaseLayer(bezirke, hoveredBezirk), [bezirke, hoveredBezirk]);
    const bezirkLabels = useMemo(
        () => bezirke && laenderLabelsLayer(bezirke, areaParent, 'bezirke-labels'),
        [bezirke, areaParent]
    );
    const hoveredArea = areas.some(a => a.properties.id === hoveredId) ? hoveredId : null;
    const areaLayer = useMemo(() => areasLayer(areas, selectedAreaId, hoveredArea), [areas, selectedAreaId, hoveredArea]);
    const areaNames = useMemo(() => areaLabelsLayer(areas, selectedAreaId), [areas, selectedAreaId]);
    const hoveredCity = levelOf(hoveredId) === 'gemeinde' ? hoveredId : null;
    const citiesLayer = useMemo(
        () => cityPointsLayer(visibleCities, selectedCityId, hoveredCity),
        [visibleCities, selectedCityId, hoveredCity]
    );
    const [beforeId, setBeforeId] = useState(null);
    const layers = useMemo(() => {
        const under = [...glowLayers, landLayer, bezirkLayer, areaLayer].filter(Boolean)
            .map(l => (beforeId ? l.clone({ beforeId }) : l));
        const over = [landLabels, bezirkLabels, citiesLayer, areaNames].filter(Boolean);
        return [...under, ...over];
    }, [glowLayers, landLayer, bezirkLayer, areaLayer, landLabels, bezirkLabels, citiesLayer, areaNames, beforeId]);

    // The camera follows the selection: fly to every new target after the first one.
    const mapRef = useRef(null);
    // The Map is mounted only once data has loaded, so the first non-null target is its start.
    const initialViewState = useRef(null);
    if (!initialViewState.current && viewState) initialViewState.current = viewState;
    const [mapLoaded, setMapLoaded] = useState(false);
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !mapLoaded || !viewState) return;
        const { longitude, latitude, zoom, pitch, bearing } = viewState;
        map.flyTo({ center: [longitude, latitude], zoom, pitch, bearing, duration: 800 });
    }, [viewState, mapLoaded]);

    const handleClick = useCallback(({ object }) => {
        const id = object?.properties?.id;
        if (!id) goBack();
        // A click on the dimmed Land around the open one goes to that Land.
        else if (id !== landId || levelOf(id) !== 'land') dispatch({ type: 'select', id });
    }, [goBack, landId]);

    const handleHover = useCallback(({ object, x, y }) => {
        setMapHover(object?.properties ? { object, x, y } : null);
    }, []);

    // No tooltip over what is already selected (the card shows the same figures) or over the
    // dimmed open Land.
    const showTooltip = mapHover
        && !path.includes(mapHover.object)
        && !(dimmed && mapHover.object.properties.id === landId);

    if (data.error && !data.laender) {
        return (
            <div className="flex items-center justify-center h-screen">
                <div className="text-lg">Die Daten konnten nicht geladen werden.</div>
            </div>
        );
    }

    if (!viewState || !ranks) {
        return (
            <div className="flex items-center justify-center h-screen">
                <div className="text-lg">Daten werden geladen…</div>
            </div>
        );
    }

    return (
        <div className="map-root">
            <MapView
                ref={mapRef}
                mapStyle={MAP_STYLE}
                attributionControl={ATTRIBUTION}
                initialViewState={initialViewState.current}
                minZoom={MIN_ZOOM}
                maxZoom={MAX_ZOOM}
                onLoad={(e) => {
                    hideNoisyLabels(e.target);
                    setBeforeId(firstLabelLayerId(e.target));
                    setMapLoaded(true);
                }}
            >
                <DeckOverlay
                    layers={layers}
                    onClick={handleClick}
                    onHover={handleHover}
                    getCursor={getCursor}
                    pickingRadius={4}
                />
            </MapView>
            {showTooltip && <MapTooltip info={mapHover} />}
            {legal && <LegalModal tab={legal} onTab={setLegal} onClose={() => setLegal(null)} />}
            <MapLegend showCities={visibleCities.length > 0} />
            {towns && (
                <CityList
                    scopeName={scope.properties.name}
                    cities={towns}
                    loading={!gemeinden[landId]}
                    selectedId={selectedId}
                    hoveredId={hoveredId}
                    onSelect={(id) => { setListHover(null); dispatch({ type: 'select', id }); }}
                    onHover={(id) => setListHover(id && { key: id })}
                />
            )}
            <SidePanel
                laender={data.laender}
                path={path}
                childrenOf={childrenOf}
                gemeindenLoaded={Boolean(landId && gemeinden[landId])}
                ranks={ranks}
                hoveredId={hoveredId}
                onSelect={(id) => { setListHover(null); dispatch({ type: 'select', id }); }}
                onReset={() => dispatch({ type: 'reset' })}
                onHover={(place) => setListHover(place && { key: place.key })}
            />
        </div>
    );
};

export default GermanyMap;
