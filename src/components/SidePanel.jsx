import { useEffect, useRef, useState } from 'react';
import PlaceCard from './PlaceCard';
import PlaceList from './PlaceList';
import { formatInt } from '../map/format';
import { germanyPlace, place } from '../map/places';

// Deutschland › Land › Bezirk › Kreis › Gemeinde; every level above the current one is a link.
const Breadcrumbs = ({ items }) => (
    <nav aria-label="Auswahl" className="crumbs">
        {items.map((item, i) => (
            <span key={item.label} className="crumb">
                {i > 0 && <span aria-hidden="true" className="sep">›</span>}
                {item.onClick
                    ? <button onClick={item.onClick}>{item.label}</button>
                    : <span className="current">{item.label}</span>}
            </span>
        ))}
    </nav>
);

// Phones: the panel is a bottom sheet with three heights; the handle cycles them, a drag picks
// the nearest one. Desktop ignores all of this (see .control-panel in index.css).
const SHEETS = ['peek', 'half', 'full'];

function useSheet(selectionKey) {
    const [sheet, setSheet] = useState('half');
    const drag = useRef(null);
    // A new selection from the map brings a collapsed sheet back up.
    useEffect(() => {
        setSheet(s => (s === 'peek' ? 'half' : s));
    }, [selectionKey]);

    const handleProps = {
        onClick: () => {
            if (drag.current?.moved) return;
            setSheet(s => SHEETS[(SHEETS.indexOf(s) + 1) % SHEETS.length]);
        },
        onPointerDown: (e) => { drag.current = { y: e.clientY, moved: false }; },
        onPointerUp: (e) => {
            if (!drag.current) return;
            const dy = e.clientY - drag.current.y;
            if (Math.abs(dy) > 30) {
                drag.current.moved = true;
                setSheet(s => {
                    const i = SHEETS.indexOf(s) + (dy < 0 ? 1 : -1);
                    return SHEETS[Math.max(0, Math.min(SHEETS.length - 1, i))];
                });
            }
            setTimeout(() => { drag.current = null; }, 0);
        },
    };
    return { sheet, handleProps };
}

const LIST_TITLES = {
    land: 'Bundesländer',
    bezirk: 'Regierungsbezirke',
    kreis: 'Landkreise und kreisfreie Städte',
    gemeinde: 'Gemeinden',
};
const RANK_OF = { land: 'Bundesländern', bezirk: 'Regierungsbezirken', kreis: 'Kreisen' };

/**
 * One view that drills down: the current place on top, then its children (or, for a leaf,
 * its siblings) as a list. The breadcrumbs and Esc go back up.
 * path: the selected node and its ancestors, from the Land down; empty for Germany.
 */
const SidePanel = ({
    laender, path, childrenOf, gemeindenLoaded, ranks, hoveredId, onSelect, onReset, onHover,
}) => {
    const [sort, setSort] = useState('population');
    const node = path.at(-1) ?? null;
    const id = node?.properties.id ?? null;
    const germany = germanyPlace(laender);
    const current = node ? place(node) : germany;
    const { sheet, handleProps } = useSheet(current.key);

    const crumbs = [{ label: 'Deutschland', onClick: node ? onReset : null }];
    path.forEach((n, i) => crumbs.push({
        label: n.properties.name,
        onClick: i < path.length - 1 ? () => onSelect(n.properties.id) : null,
    }));

    // Children of the current place, or its siblings when it has none. A Landkreis whose
    // Gemeinden are still loading shows an empty list until they arrive.
    const isLandkreis = node?.properties.kind === 'landkreis';
    const kids = childrenOf(id);
    let list;
    if (kids.length || (isLandkreis && !gemeindenLoaded)) {
        const level = kids[0]?.properties.level ?? 'gemeinde';
        list = { listId: id ?? 'germany', title: LIST_TITLES[level], places: kids.map(place), loading: kids.length === 0 };
    } else {
        const parent = node.properties.parent;
        const siblings = childrenOf(parent);
        list = {
            listId: parent ?? 'germany',
            title: LIST_TITLES[node.properties.level],
            places: siblings.map(place),
            selectedKey: id,
        };
    }

    // Number of Kreise below a Land or Bezirk.
    const countKreise = (nodeId) => childrenOf(nodeId).reduce(
        (n, c) => n + (c.properties.level === 'kreis' ? 1 : countKreise(c.properties.id)), 0);

    // Grid extra and the "share / rank" line for the card.
    const p = current.props;
    let extra = null;
    let context = null;
    const rankIn = (table, of) => ({
        population: table.population.get(current.key),
        density: table.density.get(current.key),
        total: table.total,
        of,
    });
    if (current.kind === 'germany') {
        extra = ['Kreise', formatInt(ranks.kreis.total)];
    } else if (current.kind === 'gemeinde') {
        const kreis = path.at(-2);
        context = {
            share: { of: `des ${kreis.properties.bez === 'Kreis' ? 'Kreises' : 'Landkreises'}`, value: p.population / kreis.properties.population },
            rank: rankIn(ranks.gemeinde, `kreisangehörigen Gemeinden in ${path[0].properties.name}`),
        };
    } else {
        if (current.kind === 'kreis') {
            if (isLandkreis && kids.length) extra = ['Gemeinden', formatInt(kids.length)];
        } else {
            const n = countKreise(id);
            if (n) extra = ['Kreise', formatInt(n)];
        }
        context = {
            share: { of: 'Deutschlands', value: p.population / germany.props.population },
            rank: rankIn(ranks[current.kind], RANK_OF[current.kind]),
        };
    }

    return (
        <div className={`control-panel sheet-${sheet}`}>
            <button className="sheet-handle" aria-label="Panel größer oder kleiner" {...handleProps}>
                <span />
            </button>
            {node && <Breadcrumbs items={crumbs} />}
            <PlaceCard place={current} extra={extra} context={context} />
            <PlaceList
                key={list.listId}
                title={list.title}
                places={list.places}
                loading={list.loading}
                selectedKey={list.selectedKey}
                hoveredKey={hoveredId}
                sort={sort}
                onSort={setSort}
                onSelect={(pl) => onSelect(pl.key)}
                onHover={onHover}
            />
            <p className="source">
                Stand: 31.12.2025 (Basis Zensus 2022) · Quelle: Destatis · Grenzen © GeoBasis-DE / BKG (2025)
                {/* On phones the sheet covers the map's attribution, so the legal links repeat here. */}
                <span className="legal-links">
                    {' · '}<a href="#impressum">Impressum</a>{' · '}<a href="#datenschutz">Datenschutz</a>
                </span>
            </p>
        </div>
    );
};

export default SidePanel;
