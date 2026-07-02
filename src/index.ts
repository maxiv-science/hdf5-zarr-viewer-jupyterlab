import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IFrame, MainAreaWidget } from '@jupyterlab/apputils';
import { IFileBrowserFactory } from '@jupyterlab/filebrowser';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';
import { ISettingRegistry } from '@jupyterlab/settingregistry';

const COMMAND_ID = 'hdf5-zarr-viewer:open-in-volume-explorer';

/** Matches the sidecar files we offer to open. */
function isSidecar(name: string): boolean {
  return name.endsWith('.zr.parquet');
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
 * Ask the zarr server (hdf5-zarr-serve, proxied at <base>/zarr/) to register a
 * sidecar by path. Returns the scan_url it assigns (already token-prefixed).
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
    const text = await resp.text();
    throw new Error(`zarr /open failed (${resp.status}): ${text}`);
  }
  const data = await resp.json();
  return data.scan_url as string; // e.g. /<token>/<handle>/data.ome.zarr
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
    'Right-click a .zr.parquet sidecar to open it in a zarr viewer (served by hdf5-zarr-serve).',
  autoStart: true,
  requires: [IFileBrowserFactory, ISettingRegistry],
  activate: (
    app: JupyterFrontEnd,
    factory: IFileBrowserFactory,
    _settings: ISettingRegistry
  ) => {
    app.commands.addCommand(COMMAND_ID, {
      label: 'Volume Explorer',
      isVisible: () => {
        const item = factory.tracker.currentWidget?.selectedItems().next();
        const file = item && !item.done ? item.value : undefined;
        return !!file && file.type === 'file' && isSidecar(file.name);
      },
      execute: async () => {
        const widget = factory.tracker.currentWidget;
        if (!widget) {
          return;
        }
        const item = widget.selectedItems().next();
        const file = item && !item.done ? item.value : undefined;
        if (!file || !isSidecar(file.name)) {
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

    // The context-menu placement (into the existing "Open With" submenu) is declared in 
    // schema/plugin.json (jupyter.lab.menus.context), which JupyterLab merges into the shared menus
  }
};

export default plugin;
