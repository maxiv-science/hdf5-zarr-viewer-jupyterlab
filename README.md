# hdf5-zarr-viewer-jupyterlab

This is the **frontend** half of the CT-volume viewing tooling; the server and
sidecar generator live in `hdf5-zarr-serve`.

A JupyterLab extension: **right-click a `.zr.parquet` sidecar -> "Open in Volume
Explorer"**. It registers the sidecar with [hdf5-zarr-serve](https://gitlab.maxiv.lu.se/danwhi/hdf5-zarr-server)
(running in the same session, proxied at `…/zarr/`) and opens the served OME-Zarr
in a viewer (currently volume-explorer, proxied at `…/volume-explorer/`).

## Install

```bash
pip install hdf5-zarr-viewer-jupyterlab      # (or: pip install -e . from a checkout)
```

Because this is a **prebuilt JupyterLab extension** (hatchling + hatch-jupyter-builder),
`pip install` builds the labextension from source and drops it into
`share/jupyter/labextensions/` — no manual `jlpm build` step. **Node/`jlpm` must be
available at install time** (JupyterLab provides `jlpm`).

Verify:

```bash
jupyter labextension list | grep hdf5-zarr-viewer-jupyterlab
```

## Requirements

- The **hdf5-zarr-serve** zarr server proxied at `…/zarr/` (its `zarr` server-proxy
  entry) and the **volume-explorer** app proxied at `…/volume-explorer/`.

## Develop

```bash
jlpm install
jlpm build
jupyter labextension develop . --overwrite
jupyter lab
```
