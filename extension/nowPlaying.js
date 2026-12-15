import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import { trackView } from './homeCardsModel.js';
import { runJson, vbox } from './lib.js';

const SETTLE_MS = 600;
const CARD_CLASS = 'veronica-card veronica-now-playing';

export class NowPlayingCard {
    constructor(onVisibilityChanged = null) {
        this._onVisibilityChanged = onVisibilityChanged;
        this._cancellable = null;
        this._settleId = 0;
        this._private = false;
        this._track = null;
        this.actor = vbox({ style_class: CARD_CLASS, visible: false, x_expand: true });
        const track = new St.BoxLayout({ style_class: 'veronica-now-track', y_expand: true });
        track.add_child(
            new St.Icon({
                icon_name: 'emblem-music-symbolic',
                style_class: 'veronica-now-art',
                y_align: Clutter.ActorAlign.CENTER,
            })
        );

        const text = vbox({ x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'veronica-now-text' });
        this._title = new St.Label({ style_class: 'veronica-now-title' });
        this._artist = new St.Label({ style_class: 'veronica-now-artist' });
        text.add_child(this._title);
        text.add_child(this._artist);
        track.add_child(text);
        this.actor.add_child(track);

        const controls = new St.BoxLayout({ style_class: 'veronica-now-controls', x_align: Clutter.ActorAlign.CENTER });
        this._previous = this._transportButton('Previous track', 'media-skip-backward-symbolic', () =>
            this._send('previous')
        );
        this._toggle = this._transportButton('Play or pause', 'media-playback-start-symbolic', () =>
            this._send('toggle')
        );
        this._next = this._transportButton('Next track', 'media-skip-forward-symbolic', () => this._send('next'));
        this._playPauseIcon = this._toggle.child;
        controls.add_child(this._previous);
        controls.add_child(this._toggle);
        controls.add_child(this._next);
        this.actor.add_child(controls);
    }

    _transportButton(accessibleName, iconName, onClicked) {
        const button = new St.Button({
            style_class: 'veronica-now-btn',
            child: new St.Icon({ icon_name: iconName, style_class: 'veronica-now-icon' }),
            can_focus: true,
            accessible_name: accessibleName,
        });
        button.connect('clicked', onClicked);
        return button;
    }

    async _send(action) {
        const playing = await runJson(['media', action], this._cancellable);
        if (!this.actor) {
            return;
        }
        this._render(playing);
        if (this._settleId) {
            GLib.Source.remove(this._settleId);
        }
        this._settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
            this._settleId = 0;
            this.refresh(this._cancellable).catch(() => {});
            return GLib.SOURCE_REMOVE;
        });
    }

    async refresh(cancellable) {
        this._cancellable = cancellable;
        const playing = await runJson(['media', 'status'], cancellable, { terminateOnCancel: true });
        if (!this.actor || cancellable?.is_cancelled()) {
            return;
        }
        this._render(playing);
    }

    _render(playing) {
        this._track = trackView(playing);
        if (!this._track) {
            this._setVisible(false);
            return;
        }
        this._showText();
        this._playPauseIcon.icon_name = this._track.playing
            ? 'media-playback-pause-symbolic'
            : 'media-playback-start-symbolic';
        this._setEnabled(this._next, this._track.canNext);
        this._setEnabled(this._previous, this._track.canPrevious);
        this._setVisible(true);
    }

    _showText() {
        this._title.text = this._private ? 'Private' : (this._track?.title ?? '');
        this._artist.text = this._private ? 'Presenter mode' : (this._track?.artist ?? '');
    }

    _setEnabled(button, enabled) {
        button.reactive = enabled;
        button.can_focus = enabled;
        button.opacity = enabled ? 255 : 90;
    }

    _setVisible(visible) {
        this.actor.visible = visible;
        this._onVisibilityChanged?.(visible);
    }

    setPrivate(privateMode) {
        this._private = privateMode;
        if (!this.actor) {
            return;
        }
        this._showText();
        this.actor.set_style_class_name(privateMode ? `${CARD_CLASS} presenter-private` : CARD_CLASS);
    }

    destroy() {
        if (this._settleId) {
            GLib.Source.remove(this._settleId);
            this._settleId = 0;
        }
        this._onVisibilityChanged = null;
        this.actor?.destroy();
        this.actor = null;
    }
}
