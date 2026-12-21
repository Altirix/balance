# On-device OCR bake-off (D33)

Date: 2026-12-05. One receipt: 7 photos of one long UK warehouse receipt, scored against
`packages/core/test/receipt/fixtures/uk-warehouse.truth.json` (56 lines: 45 items and 11
coupons). Script: `pnpm --filter @balance/eval ocr-bakeoff`. The pipeline is now in core
(`packages/receipt-reader/src/ocr/`, tests in `packages/receipt-reader/test/ocr-reader.test.ts`),
shared by the app and this harness. Date of the sections "Shipped" and later: 2026-12-06.

How to run, from 2026-12-07: `pnpm --filter @balance/eval ocr-bakeoff -- --runs "v4-en:soft;v4-en:raw"`. Tesseract was removed from the harness on 2026-12-07 (D35), the thresholded inputs (`straight1..3`) and the fused runs on 2026-12-21; their rows below are history and cannot be run again.

## Method

- The photos are decoded in headless Chromium and prepared by core exactly as in
  `receipt-photos.ts`. Every engine output goes through the same `readReceiptLayout`,
  `fuseReadings`, `mergeReceiptPages`, `layoutScanDraft` and scoring code.
- Inputs: `straight1..3` are the app's preparations (`RECEIPT_READINGS`, straightened and
  thresholded, 932 px wide). `raw` is the upright colour photo (1512 x 2016). `grey` is the
  photo in grey.
- Candidates are PaddleOCR mobile models in ONNX form from npm, run with a small pipeline in
  `tests/eval/src` (DB text detection, the smallest rotated rectangle per region, the DB
  unclip rule, a 48 px strip per region, greedy CTC decoding). The same code runs on
  `onnxruntime-node` (native) and `onnxruntime-web` (the WebAssembly build a browser runs).
- Adapter: the detector gives segments (often one word or one column). The adapter joins the
  segments of a printed row along the row's slope into one OCR line, with the axis aligned box
  of the row, and confidence 0..1 scaled to 0..100. Spaces the recogniser drops are put back
  from the CTC character positions (monospaced print: a gap over 1.6 character pitches is a
  space). Rows marked `/seg` hand the raw segments to the layout reader instead.
- Money fixes: missing lines + matched lines with a wrong amount + extra lines + matched
  coupons not linked to their item. These are the edits a member makes for the money to be
  right. Wrong tax codes are counted apart (they move tax, not the total).
- Times are wall clock on a shared 4 core x86 cloud VM (Xeon, 2.1 GHz), one photo at a time,
  preparation included. The machine load varied between runs (the same run took 3.1 to 6.6 s
  per photo), so compare times inside one table only. Tesseract is in every timed run as the
  yardstick.

## Candidates found on npm

| package                                                                                                                                     | content                                                                                | licence                                 | used                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------- |
| `paddle-ocr-onnx-models` 0.2.0                                                                                                              | PP-OCRv3 en det and rec, PP-OCRv4 en rec, PP-OCRv3/v4 ch det and rec, cls (ONNX, fp32) | Apache-2.0 (LICENSE file; no npm field) | yes                                                                                     |
| `pdfmarkdown-ppocrv5-models` 1.0.0                                                                                                          | PP-OCRv5 mobile det (ORT format) and rec (ONNX), dictionary                            | Apache-2.0                              | yes                                                                                     |
| `@gutenye/ocr-models` 1.4.2                                                                                                                 | PP-OCRv4 ch det and rec (same files as above)                                          | MIT                                     | no (duplicate)                                                                          |
| `@rustors/model-ppocrv4/v5/v6-*` 0.3.2                                                                                                      | PP-OCR v4, v5 and v6 tiny/small/medium                                                 | MIT                                     | no: `.rten` format for the RTen runtime, which has no npm package                       |
| `@ducng99/indra-ocr-js`, `@paddleocr/paddleocr-js`, `paddleocr`, `ppu-paddle-ocr`, `esearch-ocr`, `@paddlejs-models/ocr`, `client-side-ocr` | wrappers                                                                               | various                                 | no: no model files, they fetch models from blocked hosts or expect them from the caller |

Tiny vision language models (SmolVLM, Florence-2, Moondream) could not be fetched: their
weights are on Hugging Face, which is blocked here. No npm package found bundles their weights
(the npm packages that name them are API clients or loaders that download from Hugging Face).
No TrOCR or docTR recogniser with bundled ONNX weights was found on npm (`@qvac/ocr-ggml` has
docTR weights but is a native Node addon, not a browser engine).

## Results, native runtime (onnxruntime-node)

Columns as in `receipt-photos.ts`. Found is of 56 lines; names, prices, numbers and codes are
exact among the found lines; coupons linked of 11; overlaps found of 6; totals are totals block
fields right of 7.

| run                                | found     | names | prices | numbers | codes | coupons | extra | overlaps | checks | totals  | money fixes | s/photo | s/7  |
| ---------------------------------- | --------- | ----- | ------ | ------- | ----- | ------- | ----- | -------- | ------ | ------- | ----------- | ------- | ---- |
| tesseract:straight1                | 45/56     | 25    | 42     | 39      | 41    | 7/11    | 7     | 4/6      | 2/8    | 6/7     | 23          | 1.8     | 12.4 |
| tesseract x3 (straight1+2+3)       | 46/56     | 29    | 45     | 42      | 42    | 6/11    | 8     | 5/6      | 3/8    | 7/7     | 22          | 5.3     | 37.0 |
| v3-en:straight1                    | 53/56     | 27    | 53     | 50      | 49    | 10/11   | 1     | 5/6      | 2/6    | 4/7     | 4           | 3.4     | 23.5 |
| **v4-en:straight1**                | **54/56** | 40    | **54** | 53      | 51    | 10/11   | **0** | 5/6      | 2/8    | **7/7** | **2**       | 3.1     | 21.6 |
| v4-en:straight1/seg                | 52/56     | 39    | 52     | 51      | 48    | 9/11    | 4     | 5/6      | 4/8    | 7/7     | 9           | 3.1     | 21.6 |
| v4-en:raw                          | 54/56     | 33    | 53     | 48      | 52    | 10/11   | 1     | 6/6      | 3/7    | 6/7     | 4           | 3.9     | 27.6 |
| v4-en:grey                         | 54/56     | 35    | 53     | 50      | 52    | 10/11   | 0     | 5/6      | 2/7    | 6/7     | 3           | 2.9     | 20.3 |
| v5-mobile:straight1                | 52/56     | 27    | 51     | 51      | 49    | 10/11   | 2     | 5/6      | 2/8    | 7/7     | 7           | 2.3     | 16.4 |
| v5-mobile:straight1/seg            | 50/56     | 25    | 50     | 48      | 46    | 10/11   | 6     | 5/6      | 4/8    | 7/7     | 12          | 2.3     | 16.4 |
| v5-mobile:raw                      | 53/56     | 24    | 52     | 49      | 51    | 9/11    | 1     | 5/6      | 3/5    | 4/7     | 5           | 3.2     | 22.1 |
| v5-mobile:raw, detector at 2048 px | 56/56     | 25    | 52     | 52      | 54    | 11/11   | 0     | 6/6      | 3/6    | 5/7     | 4           | 7.0     | 49.3 |
| v4-en:raw, detector at 2048 px     | 52/56     | 35    | 52     | 50      | 49    | 9/11    | 1     | 5/6      | 2/7    | 6/7     | 6           | 7.3     | 51.4 |

The last two rows are from a separate run (heavier machine load, so slower times).

`v4-en` is the PP-OCRv4 mobile detector (ch) with the PP-OCRv4 English recogniser. `v3-en` is
the PP-OCRv3 English pair. `v5-mobile` is the PP-OCRv5 mobile pair (multilingual recogniser,
18 383 characters).

### Fused with Tesseract and with each other (`fuseReadings`)

| run                                               | found | names | prices | numbers | codes | coupons | extra | overlaps | checks | totals | money fixes | s/photo |
| ------------------------------------------------- | ----- | ----- | ------ | ------- | ----- | ------- | ----- | -------- | ------ | ------ | ----------- | ------- |
| tesseract:straight1 + v4-en:straight1             | 54/56 | 35    | 54     | 52      | 51    | 10/11   | 4     | 5/6      | 3/9    | 6/7    | 6           | 4.9     |
| tesseract:straight1 + v4-en:raw                   | 52/56 | 31    | 50     | 47      | 51    | 10/11   | 4     | 5/6      | 4/8    | 7/7    | 10          | 5.7     |
| tesseract:straight1+2 + v4-en:straight1           | 53/56 | 38    | 52     | 51      | 50    | 10/11   | 8     | 5/6      | 2/9    | 7/7    | 12          | 6.6     |
| v4-en:straight1 + v4-en:raw                       | 53/56 | 34    | 52     | 51      | 51    | 10/11   | 1     | 5/6      | 2/8    | 7/7    | 5           | 7.0     |
| v4-en:straight1 + v5-mobile:straight1             | 54/56 | 33    | 54     | 53      | 51    | 10/11   | 1     | 5/6      | 3/9    | 7/7    | 3           | 5.4     |
| v4-en:straight1 + v5-mobile:raw                   | 54/56 | 29    | 54     | 53      | 52    | 10/11   | 0     | 5/6      | 2/8    | 7/7    | 2           | 6.2     |
| v4-en:straight1 + v5-mobile:straight1 + v4-en:raw | 54/56 | 44    | 54     | 52      | 52    | 10/11   | 3     | 5/6      | 2/9    | 7/7    | 5           | 9.4     |

Fusing with Tesseract makes things worse: Tesseract's noise rows survive the vote as extra
lines, and the two missed lines are missed by both engines. No fusion beats `v4-en:straight1`
alone on money fixes.

## Engine text before the parser

Truth lines whose amount, item number or name appears anywhere in the engine's text of the
7 photos (whole token match). This separates engine quality from parser fit.

| reading             | amounts | item numbers | names | OCR lines |
| ------------------- | ------- | ------------ | ----- | --------- |
| tesseract:straight1 | 53/56   | 49/56        | 37/56 | 283       |
| v3-en:straight1     | 56/56   | 56/56        | 38/56 | 298       |
| v4-en:straight1     | 56/56   | 56/56        | 51/56 | 296       |
| v4-en:raw           | 55/56   | 54/56        | 49/56 | 316       |
| v4-en:grey          | 55/56   | 54/56        | 50/56 | 311       |
| v5-mobile:straight1 | 56/56   | 56/56        | 48/56 | 314       |
| v5-mobile:raw       | 56/56   | 53/56        | 43/56 | 307       |

The PaddleOCR recognisers read every amount and item number somewhere. The parser loses only
the two lines at the very end of the item list (truth lines 55 and 56). On photo 7 they sit
on a curled part of the paper, and on photo 6 their item numbers at the left edge are broken
by the threshold of the preparation. Tesseract misses those two as well. The colour photo with
a larger detector input (`v5-mobile:raw` at 2048 px) found all 56, but read 4 amounts wrong.

## Parser fit

- Row joining in the adapter matters: handing raw segments to the layout reader (`/seg`) costs
  2 lines and adds 4 extra lines with v4 (9 money fixes instead of 2). The core row builder
  joins boxes side by side, but grown segment boxes on a sloped row do not always share half
  their height.
- Dropped spaces: the English recognisers have two space classes (the dictionary's space line
  and the added space). Both must map to a space; with the second one lost, keywords such as
  `VAT Amount` and `TOTAL NUMBER OF ITEMS SOLD` came out joined and the totals block scored
  0/7. With both kept, the gap rule changes little (v4: 3 money fixes and 1 extra line without
  it, 2 and 0 with it).
- No change in core was needed.

## Speed in WebAssembly (onnxruntime-web 1.31.1 in Node)

Same pipeline, `onnxruntime-web` with the WASM backend. Scores are identical to native.

| run                 | threads | s/photo               | Tesseract in the same run, s/photo | ratio        |
| ------------------- | ------- | --------------------- | ---------------------------------- | ------------ |
| v3-en:straight1     | 1       | 17.0                  | 1.7                                | 10x          |
| v4-en:straight1     | 1       | 12.0                  | 1.7                                | 7x           |
| v4-en:raw           | 1       | 13.8                  | 1.7                                | 8x           |
| v5-mobile:straight1 | 1       | 9.3                   | 1.7                                | 5.5x         |
| v4-en:straight1     | 4       | 4.3 to 8.2 (two runs) | 1.8                                | 2.4x to 4.6x |

Most of the time is the recogniser (about 100 to 140 strips per photo). The detector takes
about 1.2 to 1.6 s per prepared photo in single thread WASM (3.2 s for the colour photo).
Strips are padded to at least 128 px wide; PaddleOCR's 320 px gave the same scores here and
was about 1.5x slower.

Peak memory (max RSS of the Node process, with all 7 decoded photos held): about 0.9 GB for
one ONNX engine, 2.4 to 2.9 GB with several engines loaded. Not a clean per engine figure.

## Cost to ship (estimates before shipping)

| item           | Tesseract today                                  | PP-OCRv4 (v4-en)                                                                                            | PP-OCRv5 mobile                         |
| -------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| runtime        | tesseract core 3.9 MB JS with WASM (1.5 MB gzip) | `ort-wasm-simd-threaded.wasm` 14.8 MB (3.8 MB gzip) plus about 50 KB JS; WebGPU build 29.5 MB (6.9 MB gzip) | same                                    |
| model          | `eng.traineddata.gz` 3.0 MB                      | det 4.7 MB + rec 7.7 MB fp32 (11.5 MB gzip; floats barely compress)                                         | det 4.9 MB + rec 16.6 MB (18.6 MB gzip) |
| first download | about 4.5 MB                                     | about 15 MB                                                                                                 | about 22 MB                             |
| licence        | Apache-2.0                                       | models Apache-2.0, ONNX Runtime MIT                                                                         | same                                    |

- CSP: ONNX Runtime Web compiles WebAssembly, which the current `'wasm-unsafe-eval'` allows.
  The WASM file and models must be served same origin (`env.wasm.wasmPaths`), and the
  library's default CDN path would be a dead default in the bundle, like the tesseract.js
  ones the built output scan already names.
- Threads: WASM threads need `SharedArrayBuffer`, so cross-origin isolation (COEP
  `require-corp` or `credentialless` next to the existing COOP `same-origin`). Without it, the
  phone runs one thread: the 7x row above.
- WebGPU: not measured (no GPU here). It needs the larger JSEP build and is not on every phone.
- Phone speed estimate: from the single thread WASM ratio to Tesseract measured here (about 7x
  for v4) applied to the app's Tesseract time on a phone. A phone core is commonly 1.5x to 3x
  slower than this VM core in WASM, so about 18 to 36 s per photo single thread for v4, or 6
  to 15 s with 4 threads. These are estimates, not phone measurements.

## Limits

- One receipt, one shop, one print style. The large gap over Tesseract on this receipt may be
  smaller or larger elsewhere.
- Times are from a noisy shared VM and from WASM in Node, not from a phone browser.
- The DB post-processing is a simple reimplementation (no polygon offset library); a fuller
  PaddleOCR pipeline may read slightly differently.
- PP-OCRv6 (only in `.rten` form on npm) and the vision language models were not tried.
- The Tesseract numbers here (45/56 found, 42 prices, 23 money fixes for one reading) are from
  this run of the current code; they differ a little from earlier notes.

## Shipped: v4-en with fp16 weights

The app ships `v4-en` (D33, 02 Architecture 13.1). These runs use the core pipeline, so they
check that the move to core kept the scores: `v4-en:straight1` is still 54/56 with 2 money
fixes.

### Preparation for PaddleOCR (native)

`soft` is `PADDLE_READING`: the app's straightened grey picture with the rows levelled, no blur
and no threshold. `soft-flat` skips the contrast stretch, `soft-w1200` is 1200 px wide,
`soft-native` keeps the photo's width, `soft-t200` adds a threshold at 200. `@N` is the detector side in px.

| run                    | found | money fixes | note                    |
| ---------------------- | ----- | ----------- | ----------------------- |
| v4-en:straight1        | 54/56 | 2           | 3 wrong codes           |
| **v4-en:soft**         | 54/56 | **2**       | 1 wrong code; shipped   |
| v4-en:soft-flat        | 54/56 | 3           |                         |
| v4-en:soft-w1200       | 54/56 | 2           | larger picture, no gain |
| v4-en:soft-native      | 53/56 | 4           |                         |
| v4-en:soft-t200        | 54/56 | 2           |                         |
| v4-en:raw              | 54/56 | 4           |                         |
| v4-en:grey             | 54/56 | 3           |                         |
| v4-en:soft@960         | 53/56 | 8           |                         |
| v4-en:soft@1280        | 54/56 | 3           | low memory plan         |
| v4-en:soft@2048        | 54/56 | 3           |                         |
| v4-en:straight1 + soft | 54/56 | 4           | fused: worse            |
| tesseract:straight1    | 45/56 | 23          | unchanged by this work  |

Tesseract's preparations are unchanged (`RECEIPT_READINGS`); a core test checks it.

### Smaller models (native)

Made by `tests/eval/scripts/quantise-models.py` (Python, `onnx` 1.23.2, `onnxruntime` 1.32.0)
from the `paddle-ocr-onnx-models` 0.2.0 files. The output is the same bytes on each run.

| model                            | bytes   | found | money fixes    |
| -------------------------------- | ------- | ----- | -------------- |
| v4-en fp32                       | 12.4 MB | 54/56 | 2              |
| **v4-en fp16 weights** (shipped) | 6.3 MB  | 54/56 | 2 (same draft) |
| v4-en int8, dynamic              | 3.4 MB  | 20/56 | 68             |
| fp16 detector, int8 recogniser   | 4.5 MB  | 21/56 | 72             |

fp16 here means float16 storage with a cast to float32 in front of each use; the compute stays
float32. Dynamic int8 breaks the recogniser. Static int8 needs calibration photos and was not
tried.

### Speed in WebAssembly, shipped files (onnxruntime-web 1.31.1 in Node, one thread)

| run                 | s/photo |
| ------------------- | ------- |
| tesseract:straight1 | 1.8     |
| v4-en:straight1     | 13.5    |
| v4-en:soft (fp32)   | 13.3    |
| v4-en-fp16:soft     | 9.8     |

Same noisy VM, one run. The fp16 file loads and runs at least as fast as fp32 here. The
detector is about 1.4 to 1.8 s of each photo.

### Threads

Not shipped. A trial run of the e2e specs with `Cross-Origin-Embedder-Policy: require-corp`
did not finish spec 29 in over 3 minutes (about 9 s with one thread), so the app runs one
thread and the header stays off.

## Server candidate: Unlimited OCR 2 (document vision language model)

Date: 2026-12-06. `baidu/Unlimited-OCR-2` from Hugging Face (MIT licence, 3.3B parameters, bf16
weights 6.7 GB). A model for a server reader, not for the device. Run locally with
`transformers` 4.52.1 and the model's own code (`trust_remote_code`), torch 2.14.1, bf16 on the
CPU of the same 4 core VM, 4 threads, no GPU. Greedy decoding, the model's default prompt
(`Multi page parsing.`), no-repeat n-gram 35 as in its README. Scored by
`pnpm --filter @balance/eval uocr-score -- <answer folder>` (`src/uocr-score.ts`), which reads
saved answers and needs no model.

### Running it on a CPU

- Two hard `.cuda()` calls in `modeling_unlimitedocr.py` (the image token mask) were changed to
  the device of the embeddings. Nothing else: the sparse attention has a dense PyTorch path when
  the tensors are not on CUDA, so no triton kernel runs.
- The model's `infer` opens the photo without the EXIF orientation. The phone photos are stored
  on their side, so they were turned upright before the call. Read on its side, photo 1 gave
  about a third of its amounts and almost no names.
- Peak memory about 7.8 GB (one photo) and 8.8 GB (7 photos in one request).

### Results (same truth, page merge and columns as above)

The model writes one block per printed row, `<BLOCK>text[x0, y0, x1, y1]<FORK>...`, with the box
in 0 to 999 of the picture. Some photos come out instead as one HTML table with one box; the
scorer splits a table into one line per row, each with an equal slice of the table's box. The
lines go to `readReceiptLayout` with their boxes, then `mergeReceiptPages`. Reading the text
alone (no boxes) gave the same scores.

| run                                                | found | names | prices | numbers | codes | coupons | extra | overlaps | checks | totals | money fixes | s/photo |
| -------------------------------------------------- | ----- | ----- | ------ | ------- | ----- | ------- | ----- | -------- | ------ | ------ | ----------- | ------- |
| single page (tiles), 7 requests, core merge        | 46/56 | 33    | 45     | 41      | 45    | 2/11    | 14    | 4/6      | 2/8    | 7/7    | 26          | 234     |
| multi page (7 photos, one request), core merge     | 54/56 | 42    | 53     | 47      | 53    | 10/11   | 3     | 5/6      | 3/8    | 7/7    | 6           | 294     |
| multi page answer read as one page (no core merge) | 54/56 | 41    | 53     | 49      | 53    | 9/11    | 50    | 0/0      | 2/8    | 7/7    | 54          | 294     |
| v4-en:straight1 (shipped reader, from above)       | 54/56 | 40    | 54     | 53      | 51    | 10/11   | 0     | 5/6      | 2/8    | 7/7    | 2           | 3.1     |
| tesseract:straight1 (from above)                   | 45/56 | 25    | 42     | 39      | 41    | 7/11    | 7     | 4/6      | 2/8    | 6/7    | 23          | 1.8     |

Engine text before the parser (as in "Engine text before the parser" above):

| reading     | amounts | item numbers | names | OCR lines |
| ----------- | ------- | ------------ | ----- | --------- |
| single page | 56/56   | 55/56        | 46/56 | 274       |
| multi page  | 56/56   | 50/56        | 50/56 | 302       |

- Single page mode reads every amount, but on the photos it writes as a table it drops the minus
  sign of the coupons and most tax codes. The coupons then parse as items: 7 of the 11 coupons
  are missed and come back as extra item lines.
- Multi page mode keeps the signs and is near the shipped reader: 6 money fixes against 2. It
  misses the same last two lines (55 and 56) as every reader here.
- The multi page answer has one section per photo, each a full transcription. The model does not
  remove the rows that two photos share: read as one page, the overlaps give 50 extra lines. The
  core page merge is still needed.
- Boxes: each printed row gets its own box when the model writes blocks, so line positions are
  there for those photos. A table has only one box for all its rows.
- The three synthetic fixtures (`tests/fixtures/receipts/images`) were read exactly (items,
  discount, tip, tax and total) in about 11 s each.

### Speed

Times are on the shared VM, with other jobs running for part of the time (load 5 to 8 on 4
cores). Decoding ran at 7.3 tokens per second with the machine free and 3 to 4 with it loaded.
A photo is about 400 to 1,400 output tokens (5,848 for the 7 single page requests, 6,542 for
the multi page request). Reading the image takes 9 to 26 s of each request. The multi page
request took 34 minutes, slowing as the answer grew.

GPU times are estimates, not measured. About 0.58B parameters are used per output token (12
layers, 6 of 64 experts plus 2 shared), about 1.2 GB of bf16 weights to read per token. Plain
`transformers` with the model's token by token loop is mostly Python overhead on a GPU, so
perhaps 20 to 40 tokens per second on a T4 and 40 to 80 on an RTX 3080 or 4060: about 20 to 45
s and 10 to 25 s per photo. A batching server (the vendor's SGLang build) should be several times
faster. The weights (6.7 GB) fit in a T4's 16 GB and a 3080's 10 GB with room for the cache. An
8 GB 4060 is tight. The T4 has no bf16, so it would run in fp16, which was not tried.

### Cost to serve

- The recommended server is a custom SGLang build shipped as a wheel in the model repository
  (not upstream SGLang). It serves an OpenAI style chat endpoint, but a request needs the
  model's prompt layout, `skip_special_tokens: false` and the vendor's no-repeat logit processor.
  The vLLM support named in the README is for version 1.
- It needs a CUDA GPU with at least 10 GB for comfort. The CPU times above are too slow for a
  scan (27 to 34 minutes for this receipt).

### Limits

- One run per mode. One receipt. No other prompt was tried (the model card documents only one).
- The model's answer format (blocks or tables) changed from photo to photo, and the table form
  is what lost the coupon signs. A different prompt or crop mode might change that.
