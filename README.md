# hdf5-zarr-viewer-jupyterlab

This is the **frontend** half of the CT-volume viewing tooling; the server and sidecar generator live in `hdf5-zarr-serve`.

A JupyterLab extension adding actions to the file-browser right-click menu. Each opens a tab:

| Right-click | Item | Opens | Needs these jupyter-server-proxy entries |
| --- | --- | --- | --- |
| `*_recon.h5`, `*_multiscale.h5` | **HDF5-Zarr** | hdf5-zarr-serve's status page for the file (settings, stop serving) | `zarr` |
| `*_recon.h5`, `*_multiscale.h5` | **Volume Explorer** / **Neuroglancer** | the file, served by hdf5-zarr-serve | `zarr`, the viewer |
| `*_recon.h5`, `*_multiscale.h5` | **InSegt3D** | the file in InSegt3D, through hdf5-zarr-serve | `zarr`, `insegt3d` |
| `*.zarr` folder | **Volume Explorer** / **Neuroglancer** | the OME-Zarr store, as `…/zarr-files/<absolute path>` | `zarr-files`, the viewer |
| `*.zarr` folder | **InSegt3D** | the store in InSegt3D, by its path on disk | `insegt3d` |

An item only shows when the session has the entries it needs (read from jupyter-server-proxy's
`servers-info`), so the extension can be installed in any image. HDF5 files are registered with
[hdf5-zarr-serve](https://gitlab.maxiv.lu.se/danwhi/hdf5-zarr-server) via its `/open` first. The HDF5-Zarr
and InSegt3D tabs are reused, as InSegt3D has a single workspace.

- `zarr`, `volume-explorer`, `neuroglancer`: registered by hdf5-zarr-serve.
- `insegt3d`: [InSegt3D](https://github.com/qim-center/insegt3d) behind the proxy (`--server_base_path {base_url}insegt3d`,
  `absolute_url: True`); it opens the volume given as `?src=`.
- `zarr-files`: the filesystem from `/` as static files with byte-range support (for sharded stores), e.g.

  ```python
  c.ServerProxy.servers = {"zarr-files": {
      "command": ["serve", "/", "--listen", "tcp://127.0.0.1:{port}", "--no-port-switching"],
      "launcher_entry": {"enabled": False},
  }}
  ```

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
