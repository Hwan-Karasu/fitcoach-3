# Nutrition label OCR: third-party notices

The local Expo module integrates Tesseract4Android 4.9.0 (Tesseract 5.5.1).
The application performs OCR locally and includes both model files; it never
downloads models at runtime.

| Component | Version / source | License |
|---|---|---|
| Tesseract4Android | [4.9.0](https://github.com/adaptech-cz/Tesseract4Android/tree/4.9.0) | Apache-2.0 |
| Tesseract | [5.5.1](https://github.com/tesseract-ocr/tesseract/tree/5.5.1) | Apache-2.0 |
| tessdata_fast rus/eng | [4.1.0](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0) | Apache-2.0 |
| Leptonica | [1.85.0](https://github.com/DanBloomberg/leptonica/tree/1.85.0) | BSD-style; see included text |
| libpng | [1.6.48](https://github.com/pnggroup/libpng/tree/v1.6.48) | libpng license; see included text |
| libjpeg | [IJG v9f](https://www.ijg.org/) | IJG license; see included text |

This software is based in part on the work of the Independent JPEG Group.
Native dependency versions are documented by the Tesseract4Android release.
The corresponding upstream license texts are packaged in
`android/src/main/assets/ocr-licenses/`.
Model checksums and provenance are in `models-manifest.json`.

The AAR used for the local build check was obtained from the release's documented
JitPack Maven coordinate; SHA-256:
`bce5d6413a1a5ae3d7240033fbbc851ba3217d0a08d9769400e17a077f42cb2a`.
It is not vendored. Normal builds resolve the pinned Maven dependency.
