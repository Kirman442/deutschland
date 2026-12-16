import { useEffect, useState } from 'react';
import { formatInt } from '../map/format';

// Thresholds offered as buttons; any other value can be typed in.
const PRESETS = [10000, 20000, 30000, 50000, 100000];
const STORAGE_KEY = 'deutschland.cityThreshold';

function useThreshold() {
    const [threshold, setThreshold] = useState(() => Number(localStorage.getItem(STORAGE_KEY)) || 20000);
    useEffect(() => { localStorage.setItem(STORAGE_KEY, String(threshold)); }, [threshold]);
    return [threshold, setThreshold];
}

// "20 Tsd.", "100 Tsd." for the preset buttons.
const short = (n) => `${formatInt(n / 1000)} Tsd.`;

function downloadCsv(rows, scopeName, threshold) {
    const lines = ['ags;name;art;kreis;population', ...rows.map(r => [r.id, r.name, r.label, r.kreis ?? '', r.population].join(';'))];
    const blob = new Blob([`${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `staedte_${scopeName.replace(/[^\p{L}\d]+/gu, '_')}_ab_${threshold}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
}

/**
 * The largest towns of the open Land, Bezirk or Kreis: Gemeinden with town rights (Stadt,
 * Große Kreisstadt) and kreisfreie Städte with at least `threshold` inhabitants.
 * cities: [{ id, name, label, kreis, population }], sorted by population.
 */
const CityList = ({ scopeName, cities, loading, selectedId, hoveredId, onSelect, onHover }) => {
    const [open, setOpen] = useState(() => window.innerWidth > 640);
    const [threshold, setThreshold] = useThreshold();
    const rows = cities.filter(c => c.population >= threshold);

    return (
        <section className={`city-list ${open ? '' : 'collapsed'}`} aria-label="Städte">
            <button className="city-list-toggle" onClick={() => setOpen(o => !o)} aria-expanded={open}>
                Städte ab {formatInt(threshold)} Einw. · {scopeName}
                {!loading && <span className="count">{rows.length}</span>}
                <span aria-hidden="true">{open ? ' ▾' : ' ▸'}</span>
            </button>
            {open && (
                <>
                    <div className="threshold" role="group" aria-label="Mindesteinwohnerzahl">
                        {PRESETS.map(v => (
                            <button key={v} className={threshold === v ? 'active' : ''} onClick={() => setThreshold(v)}>
                                {short(v)}
                            </button>
                        ))}
                        <input
                            type="number"
                            min="0"
                            step="5000"
                            value={threshold}
                            aria-label="Eigene Schwelle in Einwohnern"
                            onChange={e => setThreshold(Math.max(0, Number(e.target.value) || 0))}
                        />
                    </div>
                    {loading ? (
                        <p className="empty">Wird geladen…</p>
                    ) : rows.length > 0 && (
                        <>
                            <ol onMouseLeave={() => onHover(null)}>
                                {rows.map((c, i) => (
                                    <li key={c.id}>
                                        <button
                                            className={[c.id === selectedId && 'selected', c.id === hoveredId && 'hovered'].filter(Boolean).join(' ')}
                                            onClick={() => onSelect(c.id)}
                                            onMouseEnter={() => onHover(c.id)}
                                            onFocus={() => onHover(c.id)}
                                        >
                                            <span className="rank">{i + 1}</span>
                                            <span className="city-name">
                                                {c.name}
                                                <span className="city-sub">{c.kreis ? `${c.label} · ${c.kreis}` : c.label}</span>
                                            </span>
                                            <span className="city-pop">{formatInt(c.population)}</span>
                                        </button>
                                    </li>
                                ))}
                            </ol>
                            <button className="csv" onClick={() => downloadCsv(rows, scopeName, threshold)}>
                                Als CSV herunterladen
                            </button>
                        </>
                    )}
                </>
            )}
        </section>
    );
};

export default CityList;
