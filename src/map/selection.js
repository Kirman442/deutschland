// Selection state of the map: only the id (AGS prefix) of the selected node lives here; its
// ancestors follow from the id, the objects are looked up from the data.

export const initialSelection = { id: null };

export function selectionReducer(state, action) {
    switch (action.type) {
        case 'select':
            return { id: action.id };
        case 'back':
            // One level up: Gemeinde → Kreis → Bezirk → Land → Germany.
            return { id: action.parent ?? null };
        case 'reset':
            return initialSelection;
        default:
            throw new Error(`Unknown selection action: ${action.type}`);
    }
}

// The selection is mirrored in the URL hash (#ags=09162), so a view can be shared or bookmarked.
export function selectionFromHash(hash) {
    const id = new URLSearchParams(hash.replace(/^#/, '')).get('ags');
    return /^\d{2}(\d|\d{3}|\d{6})?$/.test(id ?? '') ? { id } : initialSelection;
}

export const selectionToHash = ({ id }) => (id ? `#ags=${id}` : '');
