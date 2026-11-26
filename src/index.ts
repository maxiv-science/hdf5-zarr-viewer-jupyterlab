import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IFrame, MainAreaWidget, Notification } from '@jupyterlab/apputils';
import { IFileBrowserFactory } from '@jupyterlab/filebrowser';
import { PageConfig, URLExt } from '@jupyterlab/coreutils';
import { Contents, ServerConnection } from '@jupyterlab/services';
import { LabIcon } from '@jupyterlab/ui-components';

import hdf5ZarrIconSvgstr from '../style/icons/hdf5-zarr.svg';
import neuroglancerIconSvgstr from '../style/icons/neuroglancer.svg';
import qimIconSvgstr from '../style/icons/qim.svg';

/** jupyter-server-proxy entries the right-click items open. An item only shows
 *  when the entries it needs are deployed in this session. */
const ZARR_SERVER = 'zarr'; // hdf5-zarr-serve
const FILES_SERVER = 'zarr-files'; // the filesystem from / as static files, with byte ranges
const VOLUME_EXPLORER = 'volume-explorer';
const NEUROGLANCER = 'neuroglancer';
const INSEGT3D = 'insegt3d';

const hdf5ZarrIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:hdf5-zarr',
  svgstr: hdf5ZarrIconSvgstr
});
/** The QIM logo, for QIM's tools: Volume Explorer and InSegt3D. */
const qimIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:qim',
  svgstr: qimIconSvgstr
});
const neuroglancerIcon = new LabIcon({
  name: 'hdf5-zarr-viewer:neuroglancer',
  svgstr: neuroglancerIconSvgstr
});

/** HDF5 volumes served lazily by hdf5-zarr-serve (chunk offsets are resolved
 *  on demand from the HDF5 chunk index): recon master files, and the pyramids
 *  multiscale-snake writes. */
const HDF5_VOLUME_SUFFIXES = ['_recon.h5', '_multiscale.h5', '_multiscales.h5'];

function isHdf5Volume(item: Contents.IModel): boolean {
  return item.type === 'file' && HDF5_VOLUME_SUFFIXES.some(suffix => item.name.endsWith(suffix));
}

/** Zarr stores (directories) on disk, e.g. scan.ome.zarr. */
function isZarrStore(item: Contents.IModel): boolean {
  return item.type === 'directory' && item.name.endsWith('.zarr');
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

/** Full URL of a path under one of this session's proxy entries. */
function proxyUrl(server: string, path: string): string {
  return new URL(URLExt.join(PageConfig.getBaseUrl(), server) + path, window.location.href).href;
}

/** Names of this session's jupyter-server-proxy entries. */
async function deployedServers(): Promise<Set<string>> {
  const settings = ServerConnection.makeSettings();
  const url = URLExt.join(settings.baseUrl, 'server-proxy', 'servers-info');
  try {
    const resp = await ServerConnection.makeRequest(url, {}, settings);
    if (!resp.ok) {
      return new Set();
    }
    const data = await resp.json();
    return new Set(((data.server_processes as { name: string }[]) ?? []).map(sp => sp.name));
  } catch {
    return new Set();
  }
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
 * absolute path. Returns its handle, which the status page uses to focus the
 * corresponding card, and the full URL of its OME-Zarr store.
 */
async function openOnServer(absPath: string): Promise<{ handle: string; storeUrl: string }> {
  const openUrl = URLExt.join(PageConfig.getBaseUrl(), ZARR_SERVER, 'open');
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
  return { handle: data.handle as string, storeUrl: proxyUrl(ZARR_SERVER, data.scan_url as string) };
}

/** Full URL of a Zarr store on disk, as served by FILES_SERVER. */
function filesUrl(absPath: string): string {
  return proxyUrl(FILES_SERVER, absPath.split('/').map(encodeURIComponent).join('/'));
}

/** Whether the session can serve `item` to a viewer: a .zarr folder through
 *  FILES_SERVER, an HDF5 volume through hdf5-zarr-serve. */
function servable(item: Contents.IModel, servers: Set<string>): boolean {
  return (
    (isZarrStore(item) && servers.has(FILES_SERVER)) ||
    (isHdf5Volume(item) && servers.has(ZARR_SERVER))
  );
}

/** Full URL of `item`'s OME-Zarr store (see servable); an HDF5 file is opened
 *  on hdf5-zarr-serve first. */
async function storeUrlOf(item: Contents.IModel): Promise<string> {
  const path = absolutePath(item.path);
  return isZarrStore(item) ? filesUrl(path) : (await openOnServer(path)).storeUrl;
}

/** Viewer URLs for a full Zarr store URL, in the formats the hdf5-zarr-serve
 *  status page uses for the files it serves. */
function volumeExplorerUrl(storeUrl: string): string {
  return proxyUrl(VOLUME_EXPLORER, '/?src=' + encodeURIComponent(storeUrl) + '&scale=last');
}

function neuroglancerUrl(storeUrl: string, name: string): string {
  const state = JSON.stringify({
    layers: [{ type: 'image', source: 'zarr3://' + storeUrl, name }],
    layout: '4panel'
  });
  return proxyUrl(NEUROGLANCER, '/#!' + encodeURIComponent(state));
}

/** InSegt3D opening `src`, a path on disk or a Zarr store URL. */
function insegt3dUrl(src: string): string {
  return proxyUrl(INSEGT3D, '/?src=' + encodeURIComponent(src));
}

// Tabs that are reused rather than duplicated, by key: the HDF5-Zarr status
// page, and InSegt3D, which serves a single workspace. Another right-click
// re-points and re-focuses the tab; closing it drops it from here.
const reusedTabs = new Map<string, MainAreaWidget<IFrame>>();

/** Open `url` in a JupyterLab tab, reusing the tab for `reuseKey` if given. */
function openTab(
  app: JupyterFrontEnd,
  url: string,
  title: string,
  icon: LabIcon,
  reuseKey?: string
): void {
  const existing = reuseKey ? reusedTabs.get(reuseKey) : undefined;
  if (existing && !existing.isDisposed) {
    const iframe = existing.content;
    iframe.url = url;
    try {
      iframe.node.querySelector('iframe')?.contentWindow?.location.replace(url);
    } catch {
      // cross-origin guard
    }
    existing.title.label = title;
    app.shell.activateById(existing.id);
    return;
  }

  const iframe = new IFrame({
    sandbox: ['allow-scripts', 'allow-same-origin', 'allow-popups', 'allow-downloads']
  });
  iframe.url = url;
  const widget = new MainAreaWidget({ content: iframe });
  widget.title.label = title;
  widget.title.closable = true;
  widget.title.icon = icon;
  if (reuseKey) {
    reusedTabs.set(reuseKey, widget);
    widget.disposed.connect(() => {
      if (reusedTabs.get(reuseKey) === widget) {
        reusedTabs.delete(reuseKey);
      }
    });
  }
  app.shell.add(widget, 'main');
  app.shell.activateById(widget.id);
}

interface IAction {
  id: string;
  label: string;
  icon: LabIcon;
  /** Whether the action applies to `item`, given the deployed proxy entries. */
  applies: (item: Contents.IModel, servers: Set<string>) => boolean;
  run: (app: JupyterFrontEnd, item: Contents.IModel) => Promise<void>;
}

const ACTIONS: IAction[] = [
  {
    id: 'hdf5-zarr-viewer:open-manager',
    label: 'HDF5-Zarr',
    icon: hdf5ZarrIcon,
    applies: (item, servers) => isHdf5Volume(item) && servers.has(ZARR_SERVER),
    run: async (app, item) => {
      // The status page holds the viewer / settings / stop UI for served files.
      const { handle } = await openOnServer(absolutePath(item.path));
      const url = URLExt.join(PageConfig.getBaseUrl(), ZARR_SERVER) + `/status#${handle}`;
      openTab(app, url, `HDF5-Zarr — ${item.name}`, hdf5ZarrIcon, 'hdf5-zarr');
    }
  },
  {
    id: 'hdf5-zarr-viewer:open-volume-explorer',
    label: 'Volume Explorer',
    icon: qimIcon,
    applies: (item, servers) => servable(item, servers) && servers.has(VOLUME_EXPLORER),
    run: async (app, item) => {
      const url = volumeExplorerUrl(await storeUrlOf(item));
      openTab(app, url, `Volume Explorer — ${item.name}`, qimIcon);
    }
  },
  {
    id: 'hdf5-zarr-viewer:open-neuroglancer',
    label: 'Neuroglancer',
    icon: neuroglancerIcon,
    applies: (item, servers) => servable(item, servers) && servers.has(NEUROGLANCER),
    run: async (app, item) => {
      const url = neuroglancerUrl(await storeUrlOf(item), item.name);
      openTab(app, url, `Neuroglancer — ${item.name}`, neuroglancerIcon);
    }
  },
  {
    id: 'hdf5-zarr-viewer:open-insegt3d',
    label: 'InSegt3D',
    icon: qimIcon,
    applies: (item, servers) =>
      servers.has(INSEGT3D) && (isZarrStore(item) || (isHdf5Volume(item) && servers.has(ZARR_SERVER))),
    run: async (app, item) => {
      // InSegt3D reads stores on disk directly; HDF5 files through hdf5-zarr-serve.
      const src = isZarrStore(item)
        ? absolutePath(item.path)
        : (await openOnServer(absolutePath(item.path))).storeUrl;
      openTab(app, insegt3dUrl(src), `InSegt3D — ${item.name}`, qimIcon, 'insegt3d');
    }
  }
];

const plugin: JupyterFrontEndPlugin<void> = {
  id: 'hdf5-zarr-viewer-jupyterlab:plugin',
  description:
    'Right-click a *_recon.h5 / *_multiscale.h5 volume or a .zarr store to open it in the ' +
    'HDF5-Zarr server page, Volume Explorer, Neuroglancer or InSegt3D, whichever are deployed.',
  autoStart: true,
  requires: [IFileBrowserFactory],
  activate: (app: JupyterFrontEnd, factory: IFileBrowserFactory) => {
    let servers = new Set<string>();
    void deployedServers().then(found => {
      servers = found;
    });

    const selected = (): Contents.IModel | undefined => {
      const item = factory.tracker.currentWidget?.selectedItems().next();
      return item && !item.done ? item.value : undefined;
    };

    // The actions, in their own section at the top of the file-browser right-click menu.
    const selector = '.jp-DirListing-item';
    ACTIONS.forEach((action, i) => {
      app.commands.addCommand(action.id, {
        label: action.label,
        icon: action.icon,
        isVisible: () => {
          const item = selected();
          return !!item && action.applies(item, servers);
        },
        execute: async () => {
          const item = selected();
          if (!item || !action.applies(item, servers)) {
            return;
          }
          try {
            await action.run(app, item);
          } catch (err) {
            console.error(`[hdf5-zarr-viewer] ${action.label} failed:`, err);
            window.alert(`${action.label} failed:\n${err}`);
          }
        }
      });
      app.contextMenu.addItem({ command: action.id, selector, rank: 0.1 + 0.01 * i });
    });
    app.contextMenu.addItem({ type: 'separator', selector, rank: 0.3 });
  }
};

export default plugin;
