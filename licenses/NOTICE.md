# Third-party components

| Component | Files | License | Changes |
|---|---|---|---|
| SFace face recognition (OpenCV Zoo, `face_recognition_sface_2021dec.onnx`) | `models/sface_fast.onnx`, `models/sface_small.onnx` | Apache-2.0 | `sface_fast`: unused graph inputs removed (weights unchanged). `sface_small`: 8-bit copy made with ONNX Runtime `quantize_dynamic`. |
| face-api (@vladmandic/face-api 1.7.15, includes TensorFlow.js) | `vendor/face-api.js`, `models/ssd_*`, `models/face_landmark_68_*`, `models/face_recognition_*` | MIT | none |
| ONNX Runtime Web 1.31.1 | `vendor/ort/` | MIT | none |
| JSZip 3.10.1 | `vendor/jszip.min.js` | MIT (dual MIT / GPLv3; used under MIT) | none |
