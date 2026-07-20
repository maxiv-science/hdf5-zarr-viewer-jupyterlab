import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IFrame, MainAreaWidget, Notification } from '@jupyterlab/apputils';
import { IFileBrowserFactory } from '@jupyterlab/filebrowser';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { ServerConnection } from '@jupyterlab/services';
import { LabIcon } from '@jupyterlab/ui-components';

import volumeIconSvgstr from '../style/icons/volume-explorer.svg';
import neuroglancerIconSvgstr from '../style/icons/neuroglancer.svg';

const COMMAND_ID = 'hdf5-zarr-viewer:open-in-volume-explorer';
const NEUROGLANCER_COMMAND_ID = 'hdf5-zarr-viewer:open-in-neuroglancer';
const ITK_VTK_COMMAND_ID = 'hdf5-zarr-viewer:open-in-itk-vtk-viewer';

/** Menu icon (style/icons/volume-explorer.svg). */
const volumeIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:volume',
  svgstr: volumeIconSvgstr
});

/** Menu icon (style/icons/neuroglancer.svg). */
const neuroglancerIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:neuroglancer',
  svgstr: neuroglancerIconSvgstr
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
 * data source by path (an .h5 recon file — chunk offsets are resolved on
 * demand server-side). Returns the scan_url it assigns (token-prefixed).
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

/**
 * Open a scan_url in ITK/VTK Viewer (served at <base>/itk-vtk-viewer/) in new browser tab
 */
function openInItkVtkViewer(scanUrl: string): void {
  const baseUrl = PageConfig.getBaseUrl();
  const zarrFull = URLExt.join(baseUrl, 'zarr', scanUrl);
  const itkUrl =
    URLExt.join(baseUrl, 'itk-vtk-viewer') +
    `/?image=${encodeURIComponent(zarrFull)}`;
  window.open(itkUrl, '_blank', 'noopener');
}

/**
 * Open a scan_url in neuroglancer (served at <base>/neuroglancer/) as a
 * JupyterLab tab. Neuroglancer is a pure static client: its state lives
 * in the #! URL fragment, so we pre-build one image layer whose source is the
 * session's zarr URL (same-origin — auth cookies flow with the chunk fetches).
 * OME-NGFF multiscales metadata gives it axes, units and per-level scales.
 */
function openInNeuroglancer(
  app: JupyterFrontEnd,
  scanUrl: string,
  title: string
): void {
  const baseUrl = PageConfig.getBaseUrl();
  const zarrFull = URLExt.join(baseUrl, 'zarr', scanUrl);
  const state = {
    layers: [
      {
        type: 'image',
        source: `zarr2://${zarrFull}`,
        name: title
      }
    ],
    layout: '4panel'
  };
  const ngUrl =
    URLExt.join(baseUrl, 'neuroglancer') +
    `/#!${encodeURIComponent(JSON.stringify(state))}`;

  const iframe = new IFrame({ sandbox: ['allow-scripts', 'allow-same-origin'] });
  iframe.url = ngUrl;
  const widget = new MainAreaWidget({ content: iframe });
  widget.title.label = `Neuroglancer — ${title}`;
  widget.title.closable = true;
  app.shell.add(widget, 'main');
  app.shell.activateById(widget.id);
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: 'hdf5-zarr-viewer-jupyterlab:plugin',
  description:
    'Right-click a *_recon.h5 reconstruction to open it in a zarr viewer (served by hdf5-zarr-serve).',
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

    app.commands.addCommand(NEUROGLANCER_COMMAND_ID, {
      label: 'Neuroglancer',
      icon: neuroglancerIcon,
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
          openInNeuroglancer(app, scanUrl, file.name);
        } catch (err) {
          console.error('[hdf5-zarr-viewer] Open in Neuroglancer failed:', err);
          window.alert(`Open in Neuroglancer failed:\n${err}`);
        }
      }
    });

    app.commands.addCommand(ITK_VTK_COMMAND_ID, {
      label: 'ITK/VTK Viewer',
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
          openInItkVtkViewer(scanUrl);
        } catch (err) {
          console.error('[hdf5-zarr-viewer] Open in ITK/VTK Viewer failed:', err);
          window.alert(`Open in ITK/VTK Viewer failed:\n${err}`);
        }
      }
    });

    // Add to the file-browser right-click menu as an own section at the top:
    const selector = '.jp-DirListing-item[data-isdir="false"]';
    app.contextMenu.addItem({ command: COMMAND_ID, selector, rank: 0.1 });
    app.contextMenu.addItem({ command: NEUROGLANCER_COMMAND_ID, selector, rank: 0.15 });
    app.contextMenu.addItem({ command: ITK_VTK_COMMAND_ID, selector, rank: 0.17 });
    app.contextMenu.addItem({ type: 'separator', selector, rank: 0.3 });
  }
};

export default plugin;
