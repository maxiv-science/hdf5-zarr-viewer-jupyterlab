import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IFrame, MainAreaWidget, Notification } from '@jupyterlab/apputils';
import { IFileBrowserFactory } from '@jupyterlab/filebrowser';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';
import { LabIcon } from '@jupyterlab/ui-components';

const COMMAND_ID = 'hdf5-zarr-viewer:open-in-volume-explorer';
const GENERATE_COMMAND_ID = 'hdf5-zarr-viewer:generate-sidecar';

/** Menu Icon */
const volumeIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:volume',
  svgstr: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
    <g class="jp-icon3" fill="none" stroke="#616161" stroke-width="1.2"
       stroke-linejoin="round">
      <path d="M8 1.5 14 5v6l-6 3.5L2 11V5z"/>
      <path d="M8 1.5V8m0 0L2 5m6 3 6-3"/>
      <path d="M8 8v6.5"/>
    </g>
  </svg>`
});

/** Matches the sidecar files we offer to open. */
function isSidecar(name: string): boolean {
  return name.endsWith('.zr.parquet');
}

/** Matches recon master files we offer to generate a sidecar for,
 *  e.g. scan-0035_dxchange_recon.h5. */
function isReconMaster(name: string): boolean {
  return name.endsWith('_recon.h5');
}

/** Files the viewer can open directly: sidecars, or recon masters served
 *  lazily by hdf5-zarr-serve (no sidecar needed — chunk offsets are resolved
 *  on demand from the HDF5 chunk index). */
function isViewable(name: string): boolean {
  return isSidecar(name) || isReconMaster(name);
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

/**
 * Extract a readable message from an error response
 */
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
 * Ask the zarr server (hdf5-zarr-serve, proxied at <base>/zarr/) to register a
 * data source by path — a .zr.parquet sidecar, or an .h5 file served directly
 * (lazy mode, no sidecar). Returns the scan_url it assigns (token-prefixed).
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
  return data.scan_url as string; // e.g. /<token>/<handle>/data.ome.zarr
}

/**
 * Ask the zarr server to generate a .zr.parquet sidecar next to a recon
 * master .h5 file. Returns the sidecar's absolute path and whether it was
 * newly created (false = already existed).
 */
async function generateOnServer(
  absPath: string
): Promise<{ sidecar: string; created: boolean }> {
  const baseUrl = PageConfig.getBaseUrl();
  const url = URLExt.join(baseUrl, 'zarr', 'sidecar');
  const settings = ServerConnection.makeSettings();
  const resp = await ServerConnection.makeRequest(
    url,
    { method: 'POST', body: JSON.stringify({ path: absPath }) },
    settings
  );
  if (!resp.ok) {
    throw new Error(`zarr /sidecar failed (${resp.status}): ${await errorDetail(resp)}`);
  }
  return (await resp.json()) as { sidecar: string; created: boolean };
}

/**
 * Build the full viewer URL for a scan_url and open it as a JupyterLab tab
 * (an IFrame in the main area — stays inside Lab, like the launcher does,
 * rather than a separate browser window).
 */
function openInViewer(
  app: JupyterFrontEnd,
  scanUrl: string,
  title: string
): void {
  const baseUrl = PageConfig.getBaseUrl();
  // PageConfig.getBaseUrl() already returns an absolute URL (origin + prefix),
  // so URLExt.join yields a full URL — do NOT prepend window.location.origin
  // (that double-prefixes, e.g. http://host http://host/zarr/...).
  const zarrFull = URLExt.join(baseUrl, 'zarr', scanUrl);
  // volume-explorer is served at <base>/volume-explorer/ ; pass the zarr URL as ?src.
  const veUrl =
    URLExt.join(baseUrl, 'volume-explorer') +
    `/?src=${encodeURIComponent(zarrFull)}`;

  const iframe = new IFrame({ sandbox: ['allow-scripts', 'allow-same-origin'] });
  iframe.url = veUrl;
  const widget = new MainAreaWidget({ content: iframe });
  widget.title.label = `Volume Explorer — ${title}`;
  widget.title.closable = true;
  app.shell.add(widget, 'main');
  app.shell.activateById(widget.id);
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: 'hdf5-zarr-viewer-jupyterlab:plugin',
  description:
    'Right-click a .zr.parquet sidecar or a *_recon.h5 master to open it in a zarr viewer (served by hdf5-zarr-serve).',
  autoStart: true,
  requires: [IFileBrowserFactory],
  activate: (app: JupyterFrontEnd, factory: IFileBrowserFactory) => {
    app.commands.addCommand(COMMAND_ID, {
      label: 'Volume Explorer',
      icon: volumeIcon,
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
          const scanUrl = await openOnServer(absolutePath(file.path));
          openInViewer(app, scanUrl, file.name);
        } catch (err) {
          console.error('[hdf5-zarr-viewer] Open in Volume Explorer failed:', err);
          window.alert(`Open in Volume Explorer failed:\n${err}`);
        }
      }
    });

    app.commands.addCommand(GENERATE_COMMAND_ID, {
      label: 'Generate OME-Zarr Sidecar',
      icon: volumeIcon,
      isVisible: () => {
        const item = factory.tracker.currentWidget?.selectedItems().next();
        const file = item && !item.done ? item.value : undefined;
        return !!file && file.type === 'file' && isReconMaster(file.name);
      },
      execute: async () => {
        const widget = factory.tracker.currentWidget;
        if (!widget) {
          return;
        }
        const item = widget.selectedItems().next();
        const file = item && !item.done ? item.value : undefined;
        if (!file || !isReconMaster(file.name)) {
          return;
        }
        const work = generateOnServer(absolutePath(file.path)).then(
          async result => {
            await widget.model.refresh(); // reveal the new .zr.parquet
            return result;
          }
        );
        Notification.promise(work, {
          pending: {
            message: `Generating OME-Zarr sidecar for ${file.name}…`,
            options: { autoClose: false }
          },
          success: {
            message: result => {
              const r = result as { sidecar: string; created: boolean };
              const name = r.sidecar.split('/').pop();
              return r.created
                ? `Sidecar written: ${name}`
                : `Sidecar already exists: ${name}`;
            }
          },
          error: {
            message: reason => `Sidecar generation failed: ${reason}`
          }
        });
      }
    });

    // Add to the file-browser right-click menu as an own section at the top: 
    const selector = '.jp-DirListing-item[data-isdir="false"]';
    app.contextMenu.addItem({ command: COMMAND_ID, selector, rank: 0.1 });
    app.contextMenu.addItem({ command: GENERATE_COMMAND_ID, selector, rank: 0.2 });
    app.contextMenu.addItem({ type: 'separator', selector, rank: 0.3 });
  }
};

export default plugin;
