import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export const ACTION_BUS = 'io.github.namannn04.Veronica.Shell';
export const ACTION_PATH = '/io/github/namannn04/Veronica/Shell';
export const ACTION_INTERFACE = 'io.github.namannn04.Veronica.ShellActions';

const XML = `
<node>
  <interface name="${ACTION_INTERFACE}">
    <method name="CleanKeys"/>
    <method name="PickColor"/>
    <method name="ShowClipboard"/>
    <method name="WriteClipboard">
      <arg type="s" direction="in" name="text"/>
    </method>
    <method name="PasteInPlace"/>
    <method name="PasteEmoji"/>
    <method name="PreparePicker">
      <arg type="s" direction="in" name="title"/>
      <arg type="u" direction="in" name="pid"/>
    </method>
    <method name="PresentPicker">
      <arg type="s" direction="in" name="title"/>
      <arg type="u" direction="in" name="pid"/>
    </method>
    <method name="SetPickerShortcuts">
      <arg type="a{ss}" direction="in" name="bindings"/>
      <arg type="as" direction="out" name="registered"/>
    </method>
    <method name="SetSurfaces">
      <arg type="s" direction="in" name="surfaces"/>
    </method>
  </interface>
</node>`;

const EMOJI_PICKER = 'Veronica Emoji Picker';
const CLIPBOARD_PICKER = 'Veronica Clipboard Picker';
const INSTANCE = 'io.github.namannn04.Veronica';

const FIELD_BOUNDS = `
const Atspi = imports.gi.Atspi;
const pid = Number(ARGV[0]);
Atspi.init();
Atspi.set_timeout(80, 80);
const desktop = Atspi.get_desktop(0);
for (let i = 0; i < desktop.get_child_count(); i++) {
    const app = desktop.get_child_at_index(i);
    if (app?.get_process_id() !== pid) continue;
    const pending = [app];
    for (let visited = 0; pending.length && visited < 350; visited++) {
        const node = pending.pop();
        try {
            const state = node.get_state_set();
            if (state.contains(Atspi.StateType.FOCUSED) &&
                state.contains(Atspi.StateType.EDITABLE)) {
                const component = node.get_component_iface();
                const bounds = coord => {
                    const rect = component?.get_extents(coord);
                    return rect ? [rect.x, rect.y, rect.width, rect.height] : null;
                };
                print(JSON.stringify([bounds(Atspi.CoordType.SCREEN), bounds(Atspi.CoordType.WINDOW)]));
                break;
            }
            for (let index = Math.min(node.get_child_count(), 350) - 1; index >= 0; index--) {
                const child = node.get_child_at_index(index);
                if (child) pending.push(child);
            }
        } catch {
            continue;
        }
    }
    break;
}
`;

function fieldBounds(target) {
    return new Promise(resolve => {
        let process;
        try {
            process = Gio.Subprocess.new(
                ['gjs', '-c', FIELD_BOUNDS, String(target.get_pid())],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
            );
        } catch {
            resolve(null);
            return;
        }
        const deadline = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            process.force_exit();
            return GLib.SOURCE_REMOVE;
        });
        process.communicate_utf8_async(null, null, (source, result) => {
            if (GLib.MainContext.default().find_source_by_id(deadline)) {
                GLib.Source.remove(deadline);
            }
            try {
                const [, output] = source.communicate_utf8_finish(result);
                const bounds = JSON.parse(output);
                if (Array.isArray(bounds) && bounds.length === 2) {
                    resolve(bounds);
                    return;
                }
            } catch {}
            resolve(null);
        });
    });
}

function pickerPosition(area, frame, bounds) {
    const right = area.x + area.width;
    const bottom = area.y + area.height;
    if (!bounds) {
        return [
            area.x + Math.max(0, Math.round((area.width - frame.width) / 2)),
            area.y + Math.max(0, Math.round((area.height - frame.height) / 2)),
        ];
    }
    const [x, y, , height] = bounds;
    const above = y - frame.height - 8;
    const below = y + height + 8;
    const roomAbove = y - area.y - 8;
    const roomBelow = bottom - below;
    const top = above >= area.y || (roomBelow < frame.height && roomAbove >= roomBelow) ? above : below;
    return [
        Math.round(Math.max(area.x, Math.min(x, right - frame.width))),
        Math.round(Math.max(area.y, Math.min(top, bottom - frame.height))),
    ];
}

function accelerator(binding) {
    const parts = binding.split('+');
    const key = parts.pop();
    const names = {
        Enter: 'Return',
        Backspace: 'BackSpace',
        PageUp: 'Page_Up',
        PageDown: 'Page_Down',
        Space: 'space',
        Comma: 'comma',
        Period: 'period',
    };
    return (
        parts.map(part => `<${part === 'Ctrl' ? 'Control' : part}>`).join('') +
        (names[key] ?? (key.startsWith('Arrow') ? key.slice(5) : key.length === 1 ? key.toLowerCase() : key))
    );
}

export class ActionBridge {
    constructor(actions) {
        this._actions = actions;
        this._ownerId = 0;
        this._acceleratorId = 0;
        this._instanceWatch = 0;
        this._pickerBindings = new Map();
        this._placements = new Map();
        this._pasteTimer = 0;
        this._pasteInvocation = null;
        this._emojiWindow = null;
        this._typingWindow = null;
        this._object = Gio.DBusExportedObject.wrapJSObject(XML, {
            CleanKeys: () => this._actions?.cleanKeys?.(),
            PickColor: () => this._actions?.pickColor?.(),
            ShowClipboard: () => this._actions?.showClipboard?.(),
            WriteClipboard: text => this._actions?.writeClipboard?.(text),
            PasteInPlace: () => this._pasteInPlace(),
            PreparePickerAsync: ([title, pid], invocation) => this._preparePicker(title, pid, invocation),
            PresentPicker: (title, pid) => this._presentPicker(title, pid),
            SetPickerShortcuts: bindings => new GLib.Variant('(as)', [this._setPickerShortcuts(bindings)]),
            PasteEmojiAsync: (_args, invocation) => this._pasteEmoji(invocation),
            SetSurfaces: surfaces => this._actions?.setSurfaces?.(surfaces),
        });
    }

    enable() {
        if (this._ownerId) {
            return;
        }
        this._acceleratorId = global.display.connect('accelerator-activated', (_display, action) => {
            const entry = [...this._pickerBindings].find(([, binding]) => binding.action === action);
            if (entry) {
                Gio.DBus.session.call(
                    INSTANCE,
                    '/io/github/namannn04/Veronica',
                    `${INSTANCE}.Instance`,
                    'OpenShortcutPicker',
                    new GLib.Variant('(ss)', [entry[0], entry[1].binding]),
                    null,
                    Gio.DBusCallFlags.NONE,
                    1000,
                    null,
                    (connection, result) => {
                        try {
                            connection.call_finish(result);
                        } catch (error) {
                            console.debug(`veronica: picker shortcut failed: ${error}`);
                        }
                    }
                );
            }
        });
        this._instanceWatch = Gio.bus_watch_name(
            Gio.BusType.SESSION,
            INSTANCE,
            Gio.BusNameWatcherFlags.NONE,
            null,
            () => this._setPickerShortcuts({})
        );
        this._ownerId = Gio.bus_own_name(
            Gio.BusType.SESSION,
            ACTION_BUS,
            Gio.BusNameOwnerFlags.NONE,
            connection => this._object?.export(connection, ACTION_PATH),
            null,
            () => console.debug('veronica: Shell action D-Bus name was lost')
        );
    }

    _setPickerShortcuts(bindings) {
        for (const [key, old] of this._pickerBindings) {
            if (bindings[key] !== old.binding) {
                Main.wm.allowKeybinding(Meta.external_binding_name_for_action(old.action), Shell.ActionMode.NONE);
                global.display.ungrab_accelerator(old.action);
                this._pickerBindings.delete(key);
            }
        }
        for (const [key, binding] of Object.entries(bindings)) {
            if (!['clipboard/open', 'emoji/open'].includes(key) || this._pickerBindings.has(key)) {
                continue;
            }
            const action = global.display.grab_accelerator(accelerator(binding), Meta.KeyBindingFlags.NONE);
            if (action) {
                const name = Meta.external_binding_name_for_action(action);
                Main.wm.allowKeybinding(name, Shell.ActionMode.NORMAL);
                this._pickerBindings.set(key, { action, binding });
            }
        }
        return [...this._pickerBindings.keys()];
    }

    async _preparePicker(title, pid, invocation) {
        if (![EMOJI_PICKER, CLIPBOARD_PICKER].includes(title)) {
            invocation.return_dbus_error(`${ACTION_INTERFACE}.InvalidPicker`, 'Unknown picker');
            return;
        }
        const focused = global.display.focus_window;
        const ownPicker = focused?.get_pid() === pid && [EMOJI_PICKER, CLIPBOARD_PICKER].includes(focused.get_title());
        const monitor = ownPicker ? focused.get_monitor() : global.display.get_current_monitor();
        const placement = { pid, monitor, bounds: null, keepPosition: ownPicker && focused.get_title() === title };
        this._placements.set(title, placement);
        if (title === EMOJI_PICKER && focused !== this._emojiWindow) {
            this._typingWindow = null;
        }
        if (focused && !ownPicker) {
            const bounds = await fieldBounds(focused);
            if (bounds && this._placements.get(title) === placement && global.display.focus_window === focused) {
                const frame = focused.get_frame_rect();
                const [screen, local] = bounds;
                const candidates = [screen, local && [local[0] + frame.x, local[1] + frame.y, local[2], local[3]]];
                placement.bounds = candidates.find(
                    rect =>
                        rect?.[2] > 0 &&
                        rect[3] > 0 &&
                        rect[0] < frame.x + frame.width &&
                        rect[0] + rect[2] > frame.x &&
                        rect[1] < frame.y + frame.height &&
                        rect[1] + rect[3] > frame.y
                );
                placement.monitor = focused.get_monitor();
                if (title === EMOJI_PICKER) {
                    this._typingWindow = focused;
                }
            }
        }
        invocation.return_value(null);
    }

    _presentPicker(title, pid) {
        const placement = this._placements.get(title);
        if (!placement || placement.pid !== pid) {
            return;
        }
        let attempts = 0;
        const present = () => {
            if (this._placements.get(title) !== placement) {
                return GLib.SOURCE_REMOVE;
            }
            const window = global
                .get_window_actors()
                .map(actor => actor.meta_window)
                .find(candidate => candidate.get_title() === title && candidate.get_pid() === pid);
            if (!window && ++attempts < 15) {
                return GLib.SOURCE_CONTINUE;
            }
            this._placements.delete(title);
            if (window) {
                const workspace = global.workspace_manager.get_active_workspace();
                if (!window.located_on_workspace(workspace)) {
                    window.change_workspace(workspace);
                }
                const area = workspace.get_work_area_for_monitor(placement.monitor);
                const [x, y] = pickerPosition(area, window.get_frame_rect(), placement.bounds);
                if (placement.bounds || !placement.keepPosition) {
                    window.move_frame(false, x, y);
                }
                window.activate(global.display.get_current_time_roundtrip());
                if (title === EMOJI_PICKER) {
                    this._emojiWindow = window;
                }
            }
            return GLib.SOURCE_REMOVE;
        };
        if (present() === GLib.SOURCE_CONTINUE) {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, present);
        }
    }

    _pasteEmoji(invocation) {
        const target = this._typingWindow;
        const picker = this._emojiWindow;
        if (
            this._pasteInvocation ||
            global.display.focus_window !== picker ||
            !target?.get_compositor_private() ||
            !picker?.get_compositor_private()
        ) {
            invocation.return_dbus_error(
                `${ACTION_INTERFACE}.NoTarget`,
                'Focus the text field before opening the emoji picker'
            );
            return;
        }
        this._pasteInvocation = invocation;
        target.focus(global.get_current_time());
        this._pasteTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
            this._pasteTimer = 0;
            if (global.display.focus_window !== target) {
                this._finishPaste('The typing window could not receive focus');
                return GLib.SOURCE_REMOVE;
            }
            try {
                this._pasteInPlace();
            } catch (error) {
                this._finishPaste(`${error}`);
                return GLib.SOURCE_REMOVE;
            }
            this._pasteTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                this._pasteTimer = 0;
                if (picker.get_compositor_private() && global.display.focus_window === target) {
                    picker.focus(global.get_current_time());
                }
                this._finishPaste();
                return GLib.SOURCE_REMOVE;
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    _finishPaste(error = null) {
        const invocation = this._pasteInvocation;
        this._pasteInvocation = null;
        if (error) {
            invocation?.return_dbus_error(`${ACTION_INTERFACE}.PasteFailed`, error);
        } else {
            invocation?.return_value(null);
        }
    }

    _pasteInPlace() {
        const seat = Clutter.get_default_backend().get_default_seat();
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const now = global.get_current_time() * 1000;
        try {
            keyboard.notify_keyval(now, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
            keyboard.notify_keyval(now, Clutter.KEY_v, Clutter.KeyState.PRESSED);
            keyboard.notify_keyval(now, Clutter.KEY_v, Clutter.KeyState.RELEASED);
        } finally {
            keyboard.notify_keyval(now, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
        }
    }

    disable() {
        if (this._acceleratorId) {
            global.display.disconnect(this._acceleratorId);
        }
        this._acceleratorId = 0;
        if (this._instanceWatch) {
            Gio.bus_unwatch_name(this._instanceWatch);
        }
        this._instanceWatch = 0;
        this._setPickerShortcuts({});
        this._placements.clear();
        if (this._pasteTimer) {
            GLib.Source.remove(this._pasteTimer);
        }
        this._pasteTimer = 0;
        this._finishPaste('The Veronica extension was disabled');
        this._emojiWindow = null;
        this._typingWindow = null;
        this._object?.unexport();
        if (this._ownerId) {
            Gio.bus_unown_name(this._ownerId);
        }
        this._ownerId = 0;
        this._actions = null;
    }
}
