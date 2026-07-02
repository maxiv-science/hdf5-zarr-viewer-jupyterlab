# hdf5-zarr-viewer-jupyterlab

This is the **frontend** half of the CT-volume viewing tooling; the server and sidecar generator live in `hdf5-zarr-serve`.

A JupyterLab extension: **right-click a `.zr.parquet` sidecar and select a viewer**. 

It registers the sidecar with [hdf5-zarr-serve](https://gitlab.maxiv.lu.se/danwhi/hdf5-zarr-server)
(running in the same session, proxied at `…/zarr/`) and opens the served OME-Zarr in a viewer.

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

The **hdf5-zarr-serve** zarr server proxied at `…/zarr/` (its `zarr` server-proxy entry) and a viewer (such as [**volume-explorer**](https://github.com/qim-center/volume-explorer) app (proxied at `…/volume-explorer/`).
