# hdf5-zarr-viewer-jupyterlab

This is the **frontend** half of the CT-volume viewing tooling; the server and sidecar generator live in `hdf5-zarr-serve`.

A JupyterLab extension adding actions to the file-browser right-click menu, for HDF5 volumes
(`*_recon.h5`, `*_multiscale.h5`) and Zarr stores (`*.zarr` folders). Each opens a tab:

| Item | Opens | Needs these jupyter-server-proxy entries |
| --- | --- | --- |
| **HDF5-Zarr** | hdf5-zarr-serve's status page for it: its URL, viewer links, settings (HDF5 only), stop serving | `zarr` |
| **Volume Explorer** / **Neuroglancer** | it in the viewer, served by hdf5-zarr-serve | `zarr`, the viewer |
| **InSegt3D** | it in InSegt3D: an HDF5 volume through hdf5-zarr-serve, a Zarr store by its path on disk | `insegt3d`, and `zarr` for HDF5 |

Every item first registers the HDF5 file or Zarr store with
[hdf5-zarr-serve](https://gitlab.maxiv.lu.se/danwhi/hdf5-zarr-server) via its `/open`, except InSegt3D on a
Zarr store, which InSegt3D reads directly. The server resolves `~` and symlinks, so the URL is the file's real
path and the same for every user. An item only shows when the session has the entries it needs (read from
jupyter-server-proxy's `servers-info`), so the extension can be installed in any image. The HDF5-Zarr and
InSegt3D tabs are reused, as InSegt3D has a single workspace.

- `zarr`, `volume-explorer`, `neuroglancer`: registered by hdf5-zarr-serve.
- `insegt3d`: [InSegt3D](https://github.com/qim-center/insegt3d) behind the proxy (`--server_base_path {base_url}insegt3d`,
  `absolute_url: True`); it opens the volume given as `?src=`.

## Install

Needs **Node.js at install time** (the extension is built from source). Install it into the env first:

```bash
conda install -c conda-forge nodejs
pip install .
```

Verify extension is active:

```bash
jupyter labextension list
```

## Requirements

JupyterLab 4 with jupyter-server-proxy, and the entries in the table above for the items you want.
