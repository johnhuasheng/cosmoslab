#!/bin/bash
# 生成手机预览版：贴图缩小，不含摄像头手势模型
set -e
cd "$(dirname "$0")/.."
rm -rf preview-dist && VITE_PREVIEW=1 npx vite build --outDir preview-dist > /dev/null
rm -rf preview-dist/mediapipe preview-dist/assets/vision_bundle-*.js
python3 - <<'P'
from PIL import Image; import glob, os
Image.MAX_IMAGE_PIXELS = None
for f in glob.glob('preview-dist/tex/*.jpg'):
    i = Image.open(f); w = 2048 if 'earth' in f or 'moon' in f or 'mars' in f else 1024
    if i.width > w: i = i.resize((w, w // 2), Image.LANCZOS)
    i.save(f, quality=84)
P
du -sh preview-dist
