import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {
    hasUsage,
    nextProvider,
    providerName,
    RING_WINDOWS,
    ringViews,
    spendLine,
    usageData,
} from './homeCardsModel.js';
import { runJson, vbox } from './lib.js';
import { RingGauge } from './ring.js';

const CARD_CLASS = 'veronica-card veronica-usage-card';
const RING_SIZE = 60;

export class UsageCard {
    constructor() {
        this._private = false;
        this._provider = 'Claude';
        this._data = null;
        this._spendText = '';
        this.actor = vbox({ style_class: CARD_CLASS, visible: false });

        const toolbar = new St.BoxLayout({ style_class: 'veronica-usage-toolbar' });
        this._providerButton = new St.Button({
            style_class: 'veronica-provider-switch',
            can_focus: true,
            accessible_name: 'Switch rate limit provider',
        });
        this._providerLabel = new St.Label({ style_class: 'veronica-provider-label' });
        this._providerButton.set_child(this._providerLabel);
        this._providerButton.connect('clicked', () => this._cycleProvider());
        toolbar.add_child(this._providerButton);
        toolbar.add_child(new St.Widget({ x_expand: true }));
        this.actor.add_child(toolbar);

        this._ringsBox = new St.BoxLayout({
            style_class: 'veronica-rings',
            x_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._rings = RING_WINDOWS.map(() => {
            const wrap = vbox({ style_class: 'veronica-ring-wrap' });
            const gauge = new RingGauge(RING_SIZE);
            const caption = new St.Label({ style_class: 'veronica-ring-caption', x_align: Clutter.ActorAlign.CENTER });
            const resets = new St.Label({ style_class: 'veronica-ring-resets', x_align: Clutter.ActorAlign.CENTER });
            wrap.add_child(gauge);
            wrap.add_child(caption);
            wrap.add_child(resets);
            this._ringsBox.add_child(wrap);
            return { wrap, gauge, caption, resets };
        });
        this.actor.add_child(this._ringsBox);

        this._spendLine = new St.Label({ style_class: 'veronica-usage-spend', x_align: Clutter.ActorAlign.CENTER });
        this.actor.add_child(this._spendLine);
        this.setProvider(this._provider);
    }

    async refresh(cancellable) {
        const options = { terminateOnCancel: true };
        const [summary, limits] = await Promise.all([
            runJson(['usage', 'summary', '--days', '7'], cancellable, options),
            runJson(['usage', 'limits'], cancellable, options),
        ]);
        if (!this.actor || cancellable?.is_cancelled()) {
            return;
        }
        const data = usageData(summary, limits);
        this.actor.visible = hasUsage(data);
        if (this.actor.visible) {
            this._data = data;
            this._render();
        }
    }

    setProvider(value) {
        this._provider = providerName(value);
        if (this._providerLabel) {
            this._providerLabel.text = `${this._provider}  ▾`;
        }
        this._render();
    }

    _cycleProvider() {
        const next = nextProvider(this._provider);
        this.setProvider(next);
        runJson(['usage', 'provider', next.toLowerCase()]).catch(() => {});
    }

    _render() {
        if (!this.actor || !this._data) {
            return;
        }
        const views = ringViews(this._data.gauges, this._provider);
        views.forEach((view, index) => {
            const ring = this._rings[index];
            ring.wrap.visible = view.visible;
            if (!view.visible) {
                return;
            }
            ring.gauge.setValue(view.percent, view.band);
            ring.caption.text = view.window;
            ring.resets.text = view.resets;
        });
        this._spendText = spendLine(this._data, this._provider);
        this._applyPrivacy();
    }

    _applyPrivacy() {
        this._ringsBox.visible = !this._private;
        this._spendLine.text = this._private ? 'Private while presenting' : this._spendText;
    }

    setPrivate(privateMode) {
        this._private = privateMode;
        if (!this.actor) {
            return;
        }
        this._applyPrivacy();
        this.actor.set_style_class_name(privateMode ? `${CARD_CLASS} presenter-private` : CARD_CLASS);
    }

    destroy() {
        this.actor?.destroy();
        this.actor = null;
        this._ringsBox = null;
        this._providerButton = null;
        this._providerLabel = null;
        this._data = null;
    }
}
