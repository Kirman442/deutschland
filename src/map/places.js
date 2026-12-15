// What the side panel shows: every map object as a "place" with one shape, whatever its level.

export const density = (p) => p.population / p.area;

const LEVEL_LABELS = {
    land: 'Bundesland',
    bezirk: 'Regierungsbezirk',
    gemeinde: 'Gemeinde',
};

export function place(feature) {
    const p = feature.properties;
    // Kreise: Landkreis, Kreis, Kreisfreie Stadt or Stadtkreis (VG250). Gemeinden: Stadt,
    // Große Kreisstadt, Markt or Gemeinde (Gemeindeverzeichnis).
    const label = p.level === 'kreis' ? p.bez : p.level === 'gemeinde' ? p.type ?? LEVEL_LABELS.gemeinde : LEVEL_LABELS[p.level];
    return { kind: p.level, key: p.id, title: p.name, label, props: p };
}

// The whole of Germany, summed from the Länder.
export function germanyPlace(laender) {
    const props = { name: 'Deutschland', population: 0, population_man: 0, population_woman: 0, area: 0 };
    for (const l of laender) {
        for (const k of ['population', 'population_man', 'population_woman', 'area']) props[k] += l.properties[k];
    }
    return { kind: 'germany', key: 'germany', title: 'Deutschland', label: 'Bundesrepublik', props };
}

// Rank (1 = largest) of every feature by population and by density, keyed by id.
export function rankTable(features) {
    const rank = (value) => {
        const sorted = [...features].sort((a, b) => value(b.properties) - value(a.properties));
        return new Map(sorted.map((f, i) => [f.properties.id, i + 1]));
    };
    return {
        total: features.length,
        population: rank(p => p.population),
        density: rank(density),
    };
}
