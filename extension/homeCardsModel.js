import { band, countdown, money } from './formatting.js';

export const RING_WINDOWS = ['Session', 'Week'];
export const PROVIDERS = ['Claude', 'Codex'];
const STALE_SECONDS = 86400;

export function providerName(value) {
    return `${value ?? ''}`.toLowerCase() === 'codex' ? 'Codex' : 'Claude';
}

export function nextProvider(current) {
    const index = PROVIDERS.indexOf(providerName(current));
    return PROVIDERS[(index + 1) % PROVIDERS.length];
}

export function usageData(summary, limits) {
    return {
        summary: summary && typeof summary === 'object' ? summary : null,
        gauges: Array.isArray(limits?.gauges) ? limits.gauges : [],
    };
}

export function hasUsage(data) {
    return Boolean(data?.summary) || (data?.gauges?.length ?? 0) > 0;
}

export function ringViews(gauges, provider) {
    const name = providerName(provider);
    return RING_WINDOWS.map(window => {
        const gauge = gauges.find(item => item?.provider === name && item?.window === window);
        if (!gauge) {
            return { window, visible: false };
        }
        const percent = Number.isFinite(gauge.percent) ? gauge.percent : 0;
        return {
            window,
            visible: true,
            percent,
            band: band(percent),
            resets: Number.isFinite(gauge.resetsInSecs) ? countdown(gauge.resetsInSecs) : '',
        };
    });
}

export function spendLine(data, provider, now = Date.now()) {
    const name = providerName(provider);
    if (!data.gauges.some(gauge => gauge?.provider === name)) {
        return `${name} limits unavailable`;
    }
    const totals = data.summary?.totals ?? {};
    const sessions = Number.isFinite(data.summary?.sessions) ? data.summary.sessions : 0;
    const generated = Date.parse(data.summary?.generatedAt ?? '');
    const age = Number.isFinite(generated) ? (now - generated) / 1000 : 0;
    const stale = age >= STALE_SECONDS ? ` · ${countdown(age).split(' ')[0]} old` : '';
    const noun = sessions === 1 ? 'session' : 'sessions';
    return `${money(totals.cost ?? 0)} estimated · ${sessions} ${noun} in 7 days, all agents${stale}`;
}

export function trackView(playing) {
    if (!playing || typeof playing !== 'object') {
        return null;
    }
    return {
        title: playing.title || 'Untitled',
        artist: playing.artist || playing.identity || '',
        playing: playing.status === 'playing',
        canNext: playing.canGoNext !== false,
        canPrevious: playing.canGoPrevious !== false,
    };
}
