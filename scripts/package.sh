#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# 只打包扩展需要的文件。每次从空归档开始，避免残留上次发布的文件。
files=(
  manifest.json index.html background.js css/style.css
  js/{app,attachments,genai,history,search,theme,token,turn-nav}.js
  vendor/markdown-it/{markdown-it.min.js,markdown-it.LICENSE}
  vendor/katex/{katex.min.js,katex.min.css,LICENSE}
  vendor/katex/fonts/KaTeX_*.woff2
)
for file in "${files[@]}"; do
  [[ -f "$file" && ! -L "$file" ]] || { echo "缺少文件或路径为符号链接 $file" >&2; exit 1; }
done

mkdir -p dist
work=$(mktemp -d dist/package.XXXXXXXX)
trap 'rm -f "$work/yanban.zip"; rmdir "$work"' EXIT
zip -qX "$work/yanban.zip" "${files[@]}"
mv "$work/yanban.zip" dist/yanban.zip
echo "已生成 dist/yanban.zip"
