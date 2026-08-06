import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IFrame, MainAreaWidget, Notification } from '@jupyterlab/apputils';
import { IFileBrowserFactory } from '@jupyterlab/filebrowser';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';
import { LabIcon } from '@jupyterlab/ui-components';

import hdf5ZarrIconSvgstr from '../style/icons/hdf5-zarr.svg';

const COMMAND_ID = 'hdf5-zarr-viewer:open-manager';

/** Right-click menu icon (style/icons/hdf5-zarr.svg). */
const hdf5ZarrIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:hdf5-zarr',
  svgstr: hdf5ZarrIconSvgstr
});

/** Matches recon master files served lazily by hdf5-zarr-serve (chunk
 *  offsets are resolved on demand from the HDF5 chunk index). */
function isViewable(name: string): boolean {
  return name.endsWith('_recon.h5');
}

/**
 * Resolve a file-browser path (relative to the Jupyter server root) to an
 * absolute filesystem path, which is what the zarr server's /open expects.
 */
function absolutePath(relPath: string): string {
  const serverRoot = PageConfig.getOption('serverRoot') || '';
  const root = serverRoot.replace(/\/$/, '');
  return root ? `${root}/${relPath}` : relPath;
}

/** Extract a readable message from an error response. */
async function errorDetail(resp: Response): Promise<string> {
  const text = await resp.text();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.detail === 'string') {
      return parsed.detail;
    }
  } catch {
    // not JSON — fall through
  }
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/**
 * Register an HDF5 file with hdf5-zarr-serve (proxied at <base>/zarr/) by
 * absolute path. Returns the handle, which the status page uses to focus the
 * corresponding card. All the viewer / settings / stop UI lives on that page
 * (served by hdf5-zarr-serve itself), so this extension is a thin launcher.
 */
async function openOnServer(absPath: string): Promise<string> {
  const baseUrl = PageConfig.getBaseUrl(); // e.g. /user/<name>/  (or / locally)
  const openUrl = URLExt.join(baseUrl, 'zarr', 'open');
  const settings = ServerConnection.makeSettings();
  const resp = await ServerConnection.makeRequest(
    openUrl,
    { method: 'POST', body: JSON.stringify({ path: absPath }) },
    settings
  );
  if (!resp.ok) {
    throw new Error(`zarr /open failed (${resp.status}): ${await errorDetail(resp)}`);
  }
  const data = await resp.json();
  // Non-fatal issues (skipped pyramid levels, placeholder pixel size, ...)
  for (const w of (data.warnings as string[]) ?? []) {
    Notification.warning(w, { autoClose: 10000 });
  }
  return data.handle as string;
}

// The single reused HDF5-Zarr manager tab. Reused across right-clicks so a
// second "Open" re-points and re-focuses the existing tab instead of spawning
// duplicates; cleared when the user closes it.
let managerWidget: MainAreaWidget<IFrame> | null = null;

/**
 * Open (or re-focus) the hdf5-zarr-serve management page (served at
 * <base>/zarr/) as a single JupyterLab tab, focused on `handle`'s card via the
 * URL fragment. From there the user picks a viewer, adjusts settings, or stops
 * serving — all handled by the server page, not here.
 */
function openManager(app: JupyterFrontEnd, handle: string, title: string): void {
  const baseUrl = PageConfig.getBaseUrl();
  const managerUrl = URLExt.join(baseUrl, 'zarr') + `/status#${handle}`;

  if (managerWidget && !managerWidget.isDisposed) {
    // Re-point the existing tab at the new handle and bring it to front.
    const iframe = managerWidget.content;
    iframe.url = managerUrl;
    try {
      iframe.node.querySelector('iframe')?.contentWindow?.location.replace(managerUrl);
    } catch {
      // cross-origin guard
    }
    managerWidget.title.label = `HDF5-Zarr — ${title}`;
    app.shell.activateById(managerWidget.id);
    return;
  }

  const iframe = new IFrame({
    sandbox: ['allow-scripts', 'allow-same-origin', 'allow-popups']
  });
  iframe.url = managerUrl;
  const widget = new MainAreaWidget({ content: iframe });
  widget.title.label = `HDF5-Zarr — ${title}`;
  widget.title.closable = true;
  widget.title.icon = hdf5ZarrIcon;
  widget.disposed.connect(() => {
    if (managerWidget === widget) {
      managerWidget = null;
    }
  });
  managerWidget = widget;
  app.shell.add(widget, 'main');
  app.shell.activateById(widget.id);
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: 'hdf5-zarr-viewer-jupyterlab:plugin',
  description:
    'Right-click a *_recon.h5 reconstruction to open the HDF5-Zarr server page ' +
    '(pick a viewer, adjust settings, or stop serving) — backed by hdf5-zarr-serve.',
  autoStart: true,
  requires: [IFileBrowserFactory],
  activate: (app: JupyterFrontEnd, factory: IFileBrowserFactory) => {
    app.commands.addCommand(COMMAND_ID, {
      label: 'HDF5-Zarr',
      icon: hdf5ZarrIcon,
      isVisible: () => {
        const item = factory.tracker.currentWidget?.selectedItems().next();
        const file = item && !item.done ? item.value : undefined;
        return !!file && file.type === 'file' && isViewable(file.name);
      },
      execute: async () => {
        const widget = factory.tracker.currentWidget;
        if (!widget) {
          return;
        }
        const item = widget.selectedItems().next();
        const file = item && !item.done ? item.value : undefined;
        if (!file || !isViewable(file.name)) {
          return;
        }
        try {
          const handle = await openOnServer(absolutePath(file.path));
          openManager(app, handle, file.name);
        } catch (err) {
          console.error('[hdf5-zarr-viewer] Open HDF5-Zarr failed:', err);
          window.alert(`Open HDF5-Zarr failed:\n${err}`);
        }
      }
    });

    // A single item in the file-browser right-click menu, its own section.
    const selector = '.jp-DirListing-item[data-isdir="false"]';
    app.contextMenu.addItem({ command: COMMAND_ID, selector, rank: 0.1 });
    app.contextMenu.addItem({ type: 'separator', selector, rank: 0.3 });
  }
};

export default plugin;
