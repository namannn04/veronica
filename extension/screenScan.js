import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { isSelection, MAX_CAPTURE_PIXELS, selectionRect, shadeRects, textureArea } from './qrScanMath.js';

let active = null;

export function cancelScreenSelection() {
    active?.finish(null);
}

export async function selectScreenArea() {
    cancelScreenSelection();
    const frozen = await freezeStage();
    if (!frozen) {
        throw new Error('Could not capture the screen.');
    }
    return new Promise(resolve => {
        active = new AreaSelector(frozen, resolve);
        active.open();
    });
}

export async function cropToPng(selection) {
    const { content, scale, rect } = selection;
    const texture = content.get_texture();
    const area = textureArea(rect, scale, { width: texture.get_width(), height: texture.get_height() });
    if (area.width * area.height > MAX_CAPTURE_PIXELS) {
        throw new Error('Select a smaller area.');
    }
    const stream = Gio.MemoryOutputStream.new_resizable();
    await new Promise((resolve, reject) =>
        Shell.Screenshot.composite_to_stream(
            texture,
            area.x,
            area.y,
            area.width,
            area.height,
            scale,
            null,
            0,
            0,
            1,
            stream,
            (_source, result) => {
                try {
                    Shell.Screenshot.composite_to_stream_finish(result);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            }
        )
    );
    stream.close(null);
    return stream.steal_as_bytes();
}

function freezeStage() {
    const shooter = new Shell.Screenshot();
    return new Promise(resolve =>
        shooter.screenshot_stage_to_content((source, result) => {
            try {
                const [content, scale] = source.screenshot_stage_to_content_finish(result);
                resolve(content ? { content, scale } : null);
            } catch (error) {
                console.debug(`veronica: cannot capture the stage: ${error}`);
                resolve(null);
            }
        })
    );
}

function setCursor(cursor) {
    try {
        global.display.set_cursor(cursor);
    } catch (error) {
        console.debug(`veronica: cannot set the cursor: ${error}`);
    }
}

class AreaSelector {
    constructor(frozen, done) {
        this._frozen = frozen;
        this._done = done;
        this._grab = null;
        this._start = null;
        this._rect = null;
        this._bounds = { width: global.stage.width, height: global.stage.height };
        this._actor = new St.Widget({
            reactive: true,
            can_focus: true,
            x: 0,
            y: 0,
            width: this._bounds.width,
            height: this._bounds.height,
        });
        const still = new St.Widget({ x: 0, y: 0, width: this._bounds.width, height: this._bounds.height });
        still.set_content(frozen.content);
        this._actor.add_child(still);
        this._shades = [0, 1, 2, 3].map(() => {
            const shade = new St.Widget({ style_class: 'veronica-scan-shade', visible: false });
            this._actor.add_child(shade);
            return shade;
        });
        this._frame = new St.Widget({ style_class: 'veronica-scan-frame', visible: false });
        this._actor.add_child(this._frame);
        this._hint = new St.Label({
            text: 'Drag over a QR code. Esc cancels.',
            style_class: 'veronica-scan-hint',
        });
        this._actor.add_child(this._hint);
        this._actor.connect('button-press-event', (_actor, event) => this._press(event));
        this._actor.connect('motion-event', (_actor, event) => this._motion(event));
        this._actor.connect('button-release-event', (_actor, event) => this._release(event));
        this._actor.connect('key-press-event', (_actor, event) => this._key(event));
    }

    open() {
        Main.uiGroup.add_child(this._actor);
        const monitor = Main.layoutManager.primaryMonitor ?? { x: 0, y: 0, width: this._bounds.width };
        const [, hintWidth] = this._hint.get_preferred_width(-1);
        this._hint.set_position(Math.round(monitor.x + (monitor.width - hintWidth) / 2), monitor.y + 48);
        this._draw();
        this._grab = Main.pushModal(this._actor, { actionMode: Shell.ActionMode.POPUP });
        if (this._grab.get_seat_state() !== Clutter.GrabState.ALL) {
            this.finish(null);
            return;
        }
        this._actor.grab_key_focus();
        setCursor(Meta.Cursor.CROSSHAIR);
    }

    finish(rect) {
        if (!this._actor) {
            return;
        }
        if (active === this) {
            active = null;
        }
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        setCursor(Meta.Cursor.DEFAULT);
        this._actor.destroy();
        this._actor = null;
        const done = this._done;
        this._done = null;
        done?.(rect ? { ...this._frozen, rect } : null);
        this._frozen = null;
    }

    _press(event) {
        const button = event.get_button();
        if (button === Clutter.BUTTON_SECONDARY) {
            this.finish(null);
        } else if (button === Clutter.BUTTON_PRIMARY) {
            const [x, y] = event.get_coords();
            this._start = { x, y };
            this._rect = null;
            this._hint.hide();
            this._draw();
        }
        return Clutter.EVENT_STOP;
    }

    _motion(event) {
        if (this._start) {
            const [x, y] = event.get_coords();
            this._rect = selectionRect(this._start, { x, y }, this._bounds);
            this._draw();
        }
        return Clutter.EVENT_STOP;
    }

    _release(event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY || !this._start) {
            return Clutter.EVENT_STOP;
        }
        const [x, y] = event.get_coords();
        const rect = selectionRect(this._start, { x, y }, this._bounds);
        this._start = null;
        if (isSelection(rect)) {
            this.finish(rect);
        } else {
            this._rect = null;
            this._hint.show();
            this._draw();
        }
        return Clutter.EVENT_STOP;
    }

    _key(event) {
        if (event.get_key_symbol() === Clutter.KEY_Escape) {
            this.finish(null);
        }
        return Clutter.EVENT_STOP;
    }

    _draw() {
        const shades = shadeRects(this._rect, this._bounds);
        this._shades.forEach((shade, index) => {
            const area = shades[index];
            shade.visible = Boolean(area) && area.width > 0 && area.height > 0;
            if (shade.visible) {
                shade.set_position(area.x, area.y);
                shade.set_size(area.width, area.height);
            }
        });
        this._frame.visible = Boolean(this._rect);
        if (this._rect) {
            this._frame.set_position(this._rect.x, this._rect.y);
            this._frame.set_size(this._rect.width, this._rect.height);
        }
    }
}
