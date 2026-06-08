# IRODORI A1 Static Study Site

This repository contains a deployable static study site for `IRODORI 生活的日語 入門 A1` using the Traditional Chinese PDF/audio package.

## Build Data

Run the generator after placing the source教材 directory at `source-materials/`, or pass its path with `IRODORI_SOURCE_DIR`:

```sh
IRODORI_SOURCE_DIR=/path/to/irodori-a1-materials python3 scripts/generate_manifest.py
```

The script copies PDFs and MP3 files into `public/materials/` and writes `public/data/manifest.json`. It expects `pdftoppm` and `pdftotext` to be available on `PATH`; set `PDFTOPPM` or `PDFTOTEXT` if they live elsewhere.

## Preview

Serve the `public` directory with any static server:

```sh
python3 -m http.server 4173 -d public
```

Then open `http://localhost:4173`.

## Deploy

Deploy the contents of `public/` to a static host. The site uses relative paths and does not require a backend.
