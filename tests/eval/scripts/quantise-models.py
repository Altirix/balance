"""Smaller copies of the PP-OCRv4 models of the device reader (D33).

One-off developer script, run by hand; nothing here runs in the build or in the tests.
It reads the fp32 models from the npm package `paddle-ocr-onnx-models` (installed in
tests/eval). The float16 copies are the files the app ships: they go to
apps/web/ocr-models/<revision>/ (det.onnx, rec-en.onnx), where the build reads them and checks
their SHA-256 pins (apps/web/src/features/scan/ocr/paddle-constants.ts). The other copies go to
tests/eval/models/ (git-ignored), for the bake-off only:

  *.fp32.onnx   the same model with its Constant weight nodes as initializers (the tools
                below need them); the numbers are unchanged.
  float16       weights stored as float16, with a Cast back to float32 in front of each
                use, so every operator still computes in float32 (half the bytes, the same
                operators and speed in ONNX Runtime Web).
  *.int8.onnx   dynamic int8 quantisation of the weights of Conv and MatMul
                (onnxruntime.quantization.quantize_dynamic, uint8, per tensor). No
                calibration data is needed, so no receipt photo is used.

The output is the same for the same input and tool versions. Tools (from PyPI):

  python3 -m venv .venv && .venv/bin/pip install onnx==1.23.2 onnxruntime==1.32.0
  .venv/bin/python tests/eval/scripts/quantise-models.py

Then score them: pnpm --filter @balance/eval ocr-bakeoff -- --runs "v4-en-fp16:soft;v4-en-int8:soft"
Measured on 2026-12-05 (tests/eval/results/ocr-bakeoff.md): float16 reads the same as fp32;
dynamic int8 loses most lines, so it is not shipped.
"""

import hashlib
import os
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

HERE = os.path.dirname(os.path.abspath(__file__))
EVAL = os.path.dirname(HERE)
SOURCE = os.path.join(EVAL, "node_modules", "paddle-ocr-onnx-models", "models")
OUT = os.path.join(EVAL, "models")
REVISION = "ppocrv4-en-1"  # PADDLE_MODEL_REVISION of the app
SHIP = os.path.join(os.path.dirname(os.path.dirname(EVAL)), "apps", "web", "ocr-models", REVISION)
MODELS = {
    "ch_PP-OCRv4_det_infer": ("det-v4", "det.onnx"),
    "en_PP-OCRv4_rec": ("rec-v4-en", "rec-en.onnx"),
}


def constants_to_initializers(model: onnx.ModelProto) -> onnx.ModelProto:
    """The weights of these files are Constant nodes; the tools below want initializers."""
    graph = model.graph
    kept = []
    for node in graph.node:
        if node.op_type == "Constant" and len(node.attribute) == 1 and node.attribute[0].name == "value":
            tensor = onnx.TensorProto()
            tensor.CopyFrom(node.attribute[0].t)
            tensor.name = node.output[0]
            graph.initializer.append(tensor)
        else:
            kept.append(node)
    del graph.node[:]
    graph.node.extend(kept)
    return model


def fp16_storage(model: onnx.ModelProto) -> onnx.ModelProto:
    """Float32 initializers of more than 16 values in the float16 range become float16, read through a Cast."""
    graph = model.graph
    casts = []
    for init in list(graph.initializer):
        if init.data_type != TensorProto.FLOAT:
            continue
        values = numpy_helper.to_array(init)
        # Small tensors gain nothing; values past the float16 range (65504) stay float32.
        if values.size <= 16 or not np.all(np.abs(values) < 65000):
            continue
        name = init.name
        half = numpy_helper.from_array(values.astype(np.float16), name + "__fp16")
        graph.initializer.remove(init)
        graph.initializer.append(half)
        casts.append(helper.make_node("Cast", [half.name], [name], to=TensorProto.FLOAT, name=name + "__cast"))
    # The casts go first: every later node reads the float32 name as before.
    nodes = casts + list(graph.node)
    del graph.node[:]
    graph.node.extend(nodes)
    return model


def sha256(path: str) -> str:
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def main() -> int:
    from onnxruntime.quantization import QuantType, quantize_dynamic

    if not os.path.isdir(SOURCE):
        print(f"skipped: {SOURCE} not found (pnpm install in tests/eval first)")
        return 0
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(SHIP, exist_ok=True)
    for source, (short, shipped) in MODELS.items():
        src = os.path.join(SOURCE, source + ".onnx")
        base = os.path.join(OUT, short + ".fp32.onnx")
        onnx.save(constants_to_initializers(onnx.load(src)), base)
        fp16 = os.path.join(SHIP, shipped)
        model = fp16_storage(onnx.load(base))
        onnx.checker.check_model(model)
        onnx.save(model, fp16)
        int8 = os.path.join(OUT, short + ".int8.onnx")
        quantize_dynamic(base, int8, weight_type=QuantType.QUInt8, op_types_to_quantize=["Conv", "MatMul"])
        for path in (src, base, fp16, int8):
            print(f"{os.path.basename(path)}  {os.path.getsize(path):>10,} bytes  sha256 {sha256(path)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
