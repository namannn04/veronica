export const MIN_SELECTION = 8;
export const MAX_RESULTS = 3;

export function selectionRect(start, end, bounds) {
    const clampX = value => Math.min(Math.max(value, 0), bounds.width);
    const clampY = value => Math.min(Math.max(value, 0), bounds.height);
    const left = Math.floor(clampX(Math.min(start.x, end.x)));
    const top = Math.floor(clampY(Math.min(start.y, end.y)));
    const right = Math.ceil(clampX(Math.max(start.x, end.x)));
    const bottom = Math.ceil(clampY(Math.max(start.y, end.y)));
    return { x: left, y: top, width: right - left, height: bottom - top };
}

export function isSelection(rect) {
    return Boolean(rect) && rect.width >= MIN_SELECTION && rect.height >= MIN_SELECTION;
}

export function shadeRects(rect, bounds) {
    if (!rect) {
        return [{ x: 0, y: 0, width: bounds.width, height: bounds.height }];
    }
    const below = rect.y + rect.height;
    const right = rect.x + rect.width;
    return [
        { x: 0, y: 0, width: bounds.width, height: rect.y },
        { x: 0, y: below, width: bounds.width, height: bounds.height - below },
        { x: 0, y: rect.y, width: rect.x, height: rect.height },
        { x: right, y: rect.y, width: bounds.width - right, height: rect.height },
    ].map(shade => ({ ...shade, width: Math.max(shade.width, 0), height: Math.max(shade.height, 0) }));
}

export function linkTarget(text) {
    const value = String(text ?? '').trim();
    return /^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i.test(value) ? value : null;
}

export function scanSummary(codes) {
    const found = Array.isArray(codes) ? codes.filter(code => typeof code === 'string') : [];
    if (found.length === 0) {
        return { codes: [], status: 'No QR code in that area. Select it a little larger and try again.' };
    }
    const shown = found.slice(0, MAX_RESULTS);
    const hidden = found.length - shown.length;
    const status =
        found.length === 1
            ? 'Scanned 1 QR code.'
            : `Scanned ${found.length} QR codes${hidden > 0 ? `, showing the first ${shown.length}` : ''}.`;
    return { codes: shown, status };
}

export function previewText(text, limit = 140) {
    const flat = String(text ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat || '(empty)';
}

export const MAX_CAPTURE_PIXELS = 16_000_000;

export function textureArea(rect, scale, texture) {
    const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const left = Math.min(Math.max(Math.floor(rect.x * factor), 0), texture.width);
    const top = Math.min(Math.max(Math.floor(rect.y * factor), 0), texture.height);
    const right = Math.min(Math.ceil((rect.x + rect.width) * factor), texture.width);
    const bottom = Math.min(Math.ceil((rect.y + rect.height) * factor), texture.height);
    return { x: left, y: top, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) };
}
