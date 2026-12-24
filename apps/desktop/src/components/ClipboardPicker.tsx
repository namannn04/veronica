import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IconButton, List, ListRow, Notice, SearchField } from "@veronica/ui";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ipc } from "../lib/ipc";
import { applyAppearance } from "../lib/preferences";
import "./EmojiPicker.css";

type Row = { id: number; preview: string };

export function ClipboardPicker() {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copying = useRef(false);

  const close = useCallback(() => {
    void getCurrentWindow()
      .close()
      .catch((reason) => setError(String(reason)));
  }, []);

  useEffect(() => {
    void ipc
      .settingsAll()
      .then((settings) => applyAppearance(settings.appearance))
      .catch(() => {});
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [close]);

  useEffect(() => {
    let live = true;
    void invoke<Row[]>("clipboard_picker_list", { query })
      .then((result) => {
        if (live) {
          setRows(result);
        }
      })
      .catch((reason) => {
        if (live) {
          setError(String(reason));
        }
      });
    return () => {
      live = false;
    };
  }, [query]);

  const copy = async (id: number) => {
    if (copying.current) {
      return;
    }
    copying.current = true;
    setBusy(true);
    setError(null);
    try {
      await invoke("clipboard_picker_copy", { id });
      await getCurrentWindow().close();
    } catch (reason) {
      setError(String(reason));
    } finally {
      copying.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="emoji-picker" aria-label="Clipboard picker">
      <header className="emoji-picker-head" data-tauri-drag-region>
        <SearchField
          className="emoji-picker-search"
          value={query}
          onChange={(value) => {
            setRows(null);
            setError(null);
            setQuery(value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && rows?.[0]) {
              void copy(rows[0].id);
            }
          }}
          placeholder="Search clipboard history"
          aria-label="Search clipboard history"
          autoFocus
        />
        <IconButton label="Close" tooltip="Close the picker" icon={<X />} onClick={close} />
      </header>
      {error && (
        <div className="emoji-picker-message">
          <Notice tone="critical" compact>
            {error}
          </Notice>
        </div>
      )}
      <section className="emoji-picker-scroll" aria-label="Clipboard history" aria-busy={busy}>
        {rows?.length ? (
          <List label="Clipboard entries">
            {rows.map((row) => (
              <ListRow key={row.id} title={row.preview} onClick={() => void copy(row.id)} />
            ))}
          </List>
        ) : (
          !error && (
            <p className="emoji-picker-empty" role="status">
              {rows === null
                ? "Reading clipboard history"
                : query.trim()
                  ? "No matching entries"
                  : "Clipboard history is empty"}
            </p>
          )
        )}
      </section>
    </main>
  );
}
