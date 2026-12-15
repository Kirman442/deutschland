import { GeoJsonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { CITY_COLOR_SCALE, CITY_RADIUS_SCALE, DENSITY_COLOR_SCALE, density } from './scales';

// Warm colours stand out against the blue-green density scale; hover is lighter than selection.
const HOVER_COLOR = [254, 196, 79, 255];
const SELECTED_COLOR = [253, 141, 60, 255];
const CITY_OUTLINE = [45, 45, 60, 220];
const LABEL_FONT = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

// Soft shadow around the border of Germany, drawn as three lines of decreasing width.
export function boundaryGlowLayers(boundary) {
    if (!boundary) return [];
    return [
        { id: 'outer', width: 8, opacity: 0.06 },
        { id: 'middle', width: 4, opacity: 0.12 },
        { id: 'inner', width: 1.5, opacity: 0.3 },
    ].map(({ id, width, opacity }) => new GeoJsonLayer({
        id: `border-glow-${id}`,
        data: boundary,
        filled: false,
        stroked: true,
        pickable: false,
        // Alpha in the colour rather than layer opacity: the interleaved map ignored the latter.
        getLineColor: [0, 0, 0, Math.round(opacity * 255)],
        lineWidthMinPixels: width,
        lineJointRounded: true,
    }));
}

// Hover is drawn from state (hoveredId) instead of deck.gl's autoHighlight: autoHighlight
// also lit the polygon under a Gemeinde point and flickered between the two.
// Länder are always drawn: coloured on the overview, a light neutral underneath once a Land is
// open (they stay clickable, to switch to a neighbour). A Land without children (Berlin,
// Hamburg) stays on the overview and is marked as selected.
export function laenderLayer(laender, { dimmed, selectedId, hoveredId }) {
    return new GeoJsonLayer({
        id: 'laender',
        data: laender,
        pickable: true,
        stroked: true,
        filled: true,
        lineWidthUnits: 'pixels',
        getFillColor: d => {
            if (dimmed) return d.properties.id === hoveredId ? [222, 226, 234, 220] : [236, 238, 242, 200];
            if (d.properties.id === selectedId) return SELECTED_COLOR;
            if (d.properties.id === hoveredId) return HOVER_COLOR;
            return DENSITY_COLOR_SCALE(density(d));
        },
        getLineColor: d => (!dimmed && d.properties.id === selectedId ? [60, 30, 10, 255] : [255, 255, 255, 230]),
        getLineWidth: d => (!dimmed && d.properties.id === selectedId ? 2.5 : 1.5),
        updateTriggers: {
            getFillColor: [dimmed, selectedId, hoveredId],
            getLineColor: [dimmed, selectedId],
            getLineWidth: [dimmed, selectedId],
        }
    });
}

// Inside a Land with Regierungsbezirke, once a Bezirk is open: all Bezirke of the Land in a light
// neutral, between the Länder and the Kreise, so a click on a neighbouring Bezirk goes there.
export function bezirkeBaseLayer(bezirke, hoveredId) {
    if (!bezirke) return null;
    return new GeoJsonLayer({
        id: 'bezirke-base',
        data: bezirke,
        pickable: true,
        stroked: true,
        filled: true,
        lineWidthUnits: 'pixels',
        getFillColor: d => (d.properties.id === hoveredId ? [210, 216, 228, 230] : [228, 231, 238, 220]),
        getLineColor: [255, 255, 255, 230],
        getLineWidth: 2,
        updateTriggers: { getFillColor: [hoveredId] },
    });
}

// Names of the Länder (or of the Bezirke around the open one); the open one's name is hidden
// so it doesn't sit on its Kreise.
export function laenderLabelsLayer(laender, openLandId, id = 'laender-labels') {
    return new TextLayer({
        id,
        data: laender,
        getPosition: d => d.centroid,
        getText: d => d.properties.name,
        getSize: 14,
        getColor: d => d.properties.id === openLandId ? [0, 0, 0, 0] : [40, 44, 70, 255],
        fontFamily: LABEL_FONT,
        fontWeight: 600,
        // A light plate behind the name reads on every fill; an SDF outline smeared the glyphs.
        background: true,
        getBackgroundColor: d => d.properties.id === openLandId ? [0, 0, 0, 0] : [255, 255, 255, 210],
        backgroundPadding: [5, 2],
        characterSet: 'auto',
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'center',
        parameters: {
            depthTest: false
        },
        updateTriggers: {
            getColor: [openLandId],
            getBackgroundColor: [openLandId],
        }
    });
}

// Names of the shown areas (Bezirke or Kreise); kreisfreie Städte are set darker. A Landkreis named like its kreisfreie Stadt (Augsburg, Passau, …) usually lies
// around it, so only one of the two names is shown: the Stadt, unless the Landkreis is selected.
// (deck.gl's CollisionFilterExtension does not work with the map interleaved into MapLibre.)
export function areaLabelsLayer(districts, selectedDistrictId) {
    if (districts.length === 0) return null;
    const byName = new Map();
    districts.forEach(d => {
        const list = byName.get(d.properties.name) ?? [];
        byName.set(d.properties.name, [...list, d]);
    });
    const visible = districts.filter(d => {
        const twins = byName.get(d.properties.name);
        if (twins.length === 1) return true;
        const selectedTwin = twins.find(t => t.properties.id === selectedDistrictId);
        if (selectedTwin) return d === selectedTwin;
        return d.properties.kind === 'stadt';
    });
    return new TextLayer({
        id: 'area-labels',
        data: visible,
        getPosition: d => d.centroid,
        getText: d => d.properties.name,
        getSize: d => (d.properties.kind === 'stadt' ? 13 : 12),
        getColor: d => d.properties.kind === 'stadt' ? [20, 24, 50, 255] : [55, 60, 80, 235],
        fontFamily: LABEL_FONT,
        fontWeight: 600,
        background: true,
        getBackgroundColor: d => d.properties.id === selectedDistrictId
            ? [255, 236, 214, 235]
            : [255, 255, 255, 190],
        backgroundPadding: [4, 1],
        characterSet: 'auto',
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'center',
        parameters: { depthTest: false },
        updateTriggers: { getBackgroundColor: [selectedDistrictId] },
    });
}

// Children of the open Land or Bezirk, or the siblings of the selected Kreis.
export function areasLayer(districts, selectedDistrictId, hoveredId) {
    if (districts.length === 0) return null;
    return new GeoJsonLayer({
        id: 'areas',
        data: districts,
        pickable: true,
        stroked: true,
        filled: true,
        getFillColor: d => {
            // The selected district keeps its colour under the pointer.
            if (d.properties.id === selectedDistrictId) return SELECTED_COLOR;
            if (d.properties.id === hoveredId) return HOVER_COLOR;
            return DENSITY_COLOR_SCALE(density(d));
        },
        // White borders between neighbours; the selected one gets a dark, wider outline.
        lineWidthUnits: 'pixels',
        getLineColor: d => d.properties.id === selectedDistrictId ? [60, 30, 10, 255] : [255, 255, 255, 220],
        getLineWidth: d => d.properties.id === selectedDistrictId ? 2.5 : 1,
        updateTriggers: {
            getFillColor: [selectedDistrictId, hoveredId],
            getLineColor: [selectedDistrictId],
            getLineWidth: [selectedDistrictId],
        }
    });
}

// Gemeinden as circles; the selected one is drawn bigger, in orange with a black outline.
// Hover comes from state (map pointer or a row in the panel list), like the polygons.
export function cityPointsLayer(cities, selectedCityKey, hoveredCityKey) {
    if (cities.length === 0) return null;
    return new ScatterplotLayer({
        id: 'city-points',
        data: cities,
        pickable: true,
        opacity: 0.9,
        stroked: true,
        filled: true,
        radiusUnits: 'pixels',
        radiusMinPixels: 3,
        lineWidthMinPixels: 1,
        getPosition: d => d.geometry.coordinates,
        getRadius: d => CITY_RADIUS_SCALE(d.properties.population)
            * (d.properties.id === selectedCityKey ? 1.6 : d.properties.id === hoveredCityKey ? 1.3 : 1),
        // Dark blue: an orange dot would vanish on its selected (orange) Landkreis.
        getFillColor: d => d.properties.id === selectedCityKey
            ? [37, 52, 148, 255]
            : d.properties.id === hoveredCityKey ? [255, 255, 0, 255] : CITY_COLOR_SCALE(d.properties.population),
        // A dark outline keeps even the white, small Gemeinden visible on any fill colour.
        getLineColor: d => d.properties.id === selectedCityKey ? [0, 0, 0, 255] : CITY_OUTLINE,
        getLineWidth: d => d.properties.id === selectedCityKey ? 2 : 1,
        lineWidthUnits: 'pixels',
        parameters: {
            depthTest: false
        },
        updateTriggers: {
            getFillColor: [selectedCityKey, hoveredCityKey],
            getLineColor: [selectedCityKey],
            getLineWidth: [selectedCityKey],
            getRadius: [selectedCityKey, hoveredCityKey]
        }
    });
}
