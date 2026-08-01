/**
 * Electron compatibility layer.
 *
 * This plugin historically reached for `require('electron').remote`, which is
 * the *legacy* remote module. It was removed from Electron core in v14 and has
 * only kept working inside Obsidian because Obsidian shimmed it. Obsidian's
 * 1.13 installer ships Electron 43, and anything that assumes the old shape is
 * one runtime change away from throwing.
 *
 * Nothing here is allowed to throw. A missing window handle should never be
 * able to abort a citation import — that failure mode is what made the plugin
 * appear to "silently do nothing" for users.
 */

interface RemoteLike {
  BrowserWindow?: { getFocusedWindow?: () => any };
  getCurrentWindow?: () => any;
  dialog?: { showOpenDialogSync?: (opts: any) => string[] | undefined };
}

function req(id: string): any {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require(id);
  } catch {
    return null;
  }
}

/**
 * Resolve the remote module across the variants Obsidian has shipped:
 * the modern `@electron/remote`, then the legacy `electron.remote`.
 */
export function getRemote(): RemoteLike | null {
  const modern = req('@electron/remote');
  if (modern) return modern as RemoteLike;

  const electron = req('electron');
  if (electron?.remote) return electron.remote as RemoteLike;

  return null;
}

/**
 * A window handle whose `show()` is always safe to call.
 *
 * Callers use this purely to raise Obsidian back to the front after Zotero's
 * picker steals focus. That is a cosmetic nicety, so when the handle cannot be
 * resolved we hand back a no-op rather than letting the import blow up.
 */
export function getCurrentWindow(): { show: () => void } {
  const noop = { show: () => undefined as void };

  try {
    const remote = getRemote();
    if (!remote) return noop;

    const win =
      remote.BrowserWindow?.getFocusedWindow?.() ?? remote.getCurrentWindow?.();

    if (win && typeof win.show === 'function') {
      return {
        show: () => {
          try {
            win.show();
          } catch {
            // Raising the window is best-effort; never fatal.
          }
        },
      };
    }
  } catch {
    // fall through
  }

  return noop;
}

/**
 * Native "pick a file/folder" dialog.
 *
 * Returns null when no dialog is available so callers can tell "unavailable"
 * apart from "user cancelled" (which is an empty selection).
 */
export function showOpenDialogSync(options: any): string[] | null {
  try {
    const dialog = getRemote()?.dialog;
    if (!dialog?.showOpenDialogSync) return null;
    return dialog.showOpenDialogSync(options) ?? [];
  } catch (e) {
    console.error('Zotero Integration: file dialog unavailable', e);
    return null;
  }
}
