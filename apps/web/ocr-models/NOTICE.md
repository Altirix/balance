# Third-party files of the device reader

The web app ships these files under `/ocr/` (02 Architecture section 13.1) and the PDF reader
under `/assets/` and `/pdfjs/` (section 13.6). They are not our code. Their licences allow us
to ship them.

## PaddleOCR models (Apache-2.0)

`ppocrv4-en-1/det.onnx` and `ppocrv4-en-1/rec-en.onnx` are in this folder.

- Source: the npm package `paddle-ocr-onnx-models` 0.2.0, files
  `models/ch_PP-OCRv4_det_infer.onnx` (text detector) and `models/en_PP-OCRv4_rec.onnx`
  (English line recogniser). That package redistributes the PP-OCRv4 mobile models of
  PaddleOCR (PaddlePaddle authors), converted to ONNX by the RapidOCR project.
- Licence: Apache License 2.0. The full text is in `LICENSE-Apache-2.0.txt` next to this file.
- Change: we store the weights as float16 and add a cast back to float32 in front of each use.
  The models compute in float32 as before. Nothing else is changed.
- Made by `tests/eval/scripts/quantise-models.py` with onnx 1.23.2 and onnxruntime 1.32.0
  from PyPI. Run it again and you get the same bytes. The SHA-256 of each file is pinned in
  `apps/web/src/features/scan/ocr/paddle-constants.ts`. The build stops when a file differs.
  Python is not needed to build the app: the build only reads these files.

## ONNX Runtime Web (MIT)

`ort.wasm.bundle.min.mjs` and `ort-wasm-simd-threaded.wasm` are copied from the npm package
`onnxruntime-web` 1.31.1 at build time. They are not stored in this folder.

MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Tesseract (Apache-2.0)

The Tesseract reader files (`tesseract.js`, `tesseract.js-core`, `@tesseract.js-data/eng`) are
copied from npm at build time under their Apache-2.0 licence.

## pdf.js (Apache-2.0)

The PDF reader is the npm package `pdfjs-dist` 6.5.438 by Mozilla, pinned exactly. Nothing in
it is changed and nothing is stored in this folder.

- Code: the library and its worker are bundled from npm at build time into
  `/assets/pdfjs-<hash>.js` and `/assets/pdf.worker-<hash>.js`. Licence: Apache License 2.0,
  the same text as `LICENSE-Apache-2.0.txt` next to this file.
- Data: `apps/web/pdf-assets.ts` copies these folders of the package to
  `/pdfjs/6.5.438/`, each with the licence files the package puts next to them:
  - `LICENSE`: the Apache License 2.0 of pdf.js.
  - `standard_fonts/`: the Foxit fonts (BSD-style, `LICENSE_FOXIT`) and the Liberation fonts
    (SIL Open Font License, `LICENSE_LIBERATION`).
  - `cmaps/`: the Adobe character maps (BSD-style, `LICENSE`).
  - `iccs/`: a colour profile (CC0 1.0, `LICENSE`).
  - `wasm/`: the decoders OpenJPEG (BSD 2-clause, `LICENSE_OPENJPEG`), JBIG2 from PDFium
    (BSD-style, `LICENSE_JBIG2`) and qcms (MIT, `LICENSE_QCMS`), each built by pdf.js
    (`LICENSE_PDFJS_*`).
- Left out: the scripting engine (`quickjs*`, the app never runs a PDF's scripts) and the
  `*_nowasm_fallback.js` decoders for browsers with no WebAssembly.
