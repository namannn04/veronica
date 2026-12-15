import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hasUsage, nextProvider, providerName, ringViews, spendLine, trackView, usageData } from './homeCardsModel.js';

const gauge = (provider, window, percent, resetsInSecs) => ({ provider, window, percent, resetsInSecs });
const NOW = Date.parse('2026-12-15T12:00:00Z');

test('the provider setting falls back to Claude and cycles through both', () => {
    assert.equal(providerName('codex'), 'Codex');
    assert.equal(providerName('CODEX'), 'Codex');
    assert.equal(providerName(undefined), 'Claude');
    assert.equal(providerName('cursor'), 'Claude');
    assert.equal(nextProvider('claude'), 'Codex');
    assert.equal(nextProvider('Codex'), 'Claude');
});

test('a card without either answer stays hidden', () => {
    assert.equal(hasUsage(usageData(null, null)), false);
    assert.equal(hasUsage(usageData(null, { gauges: 'bad' })), false);
    assert.equal(hasUsage(usageData(null, { gauges: [gauge('Claude', 'Session', 2, 60)] })), true);
    assert.equal(hasUsage(usageData({ sessions: 0 }, null)), true);
});

test('the rings show the session and week windows of the chosen provider', () => {
    const gauges = [
        gauge('Claude', 'Session', 2.4, 17_413),
        gauge('Claude', 'Week', 72, 203_413),
        gauge('Codex', 'Week', 91, 383_534),
    ];
    assert.deepEqual(ringViews(gauges, 'claude'), [
        { window: 'Session', visible: true, percent: 2.4, band: 'good', resets: '4h 50m' },
        { window: 'Week', visible: true, percent: 72, band: 'warning', resets: '2d 8h' },
    ]);
    assert.deepEqual(ringViews(gauges, 'codex'), [
        { window: 'Session', visible: false },
        { window: 'Week', visible: true, percent: 91, band: 'critical', resets: '4d 10h' },
    ]);
});

test('the spend line covers every agent and says when it is old', () => {
    const summary = { totals: { cost: 115.981 }, sessions: 15, generatedAt: '2026-12-15T11:00:00Z' };
    const data = usageData(summary, { gauges: [gauge('Claude', 'Session', 2, 60)] });
    assert.equal(spendLine(data, 'claude', NOW), '$115.98 estimated · 15 sessions in 7 days, all agents');
    assert.equal(
        spendLine(
            { ...data, summary: { ...summary, sessions: 1, generatedAt: '2026-12-13T08:00:00Z' } },
            'claude',
            NOW
        ),
        '$115.98 estimated · 1 session in 7 days, all agents · 2d old'
    );
    assert.equal(spendLine(data, 'codex', NOW), 'Codex limits unavailable');
});

test('a track reads its title, artist and what the player can do', () => {
    assert.equal(trackView(null), null);
    assert.deepEqual(trackView({ title: 'Song', artist: 'Band', status: 'playing', canGoNext: false }), {
        title: 'Song',
        artist: 'Band',
        playing: true,
        canNext: false,
        canPrevious: true,
    });
    assert.deepEqual(trackView({ identity: 'Firefox', status: 'paused' }), {
        title: 'Untitled',
        artist: 'Firefox',
        playing: false,
        canNext: true,
        canPrevious: true,
    });
});
