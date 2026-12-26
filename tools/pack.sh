#!/bin/bash
# 打包源码（不含 node_modules 与构建产物）；用法: tools/pack.sh 输出.zip
set -e
cd "$(dirname "$0")/../.."
rm -f "$1"; zip -qr "$1" CosmosLab -x 'CosmosLab/.git/*' 'CosmosLab/node_modules/*' 'CosmosLab/dist/*' 'CosmosLab/preview-dist/*' 'CosmosLab/release/*'
ls -la "$1"
