#!/bin/bash
# Paints the three guide posters in motion/art: a character rendered from its runtime model, standing in the clouds of a third of harbor.jpg. Needs the kiln and magick commands. Afterwards run embed_guides.py, which copies the posters into the runtime.
# usage: render_guides.sh [output directory]
set -eu
cd "$(dirname "$0")/.."
O="${1:-motion/art}"; mkdir -p "$O"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
poster() { # name, left edge in harbor.jpg, width of the character, its left edge, its top edge, glow color, grading of the background...
  local n=$1 left=$2 width=$3 x=$4 y=$5 glow=$6; shift 6
  kiln render -shading unlit -transparent -cam-pos 0.45,1.0,6.6 -look-at 0,0.88,0 -focal-length 70 -size 1536x2048 -ss 2 -o "$T/$n-cut.png" "runtime/studio/models/$n.glb" > /dev/null
  magick motion/art/harbor.jpg -crop "512x1024+$left+0" +repage "$@" "$T/$n-back.png"
  magick "$T/$n-cut.png" -trim +repage -resize "${width}x" "$T/$n-figure.png"
  magick -size 512x1024 xc:none "$T/$n-figure.png" -geometry "+$x+$y" -composite "$T/$n-placed.png"
  # A soft light behind the character lifts it off the scenery.
  magick "$T/$n-placed.png" -channel RGB -fill "$glow" -colorize 100 +channel -blur 0x16 "$T/$n-glow.png"
  # The clouds at the bottom close over the feet.
  magick "$T/$n-back.png" \( -size 512x1024 xc:black -fill white -draw 'rectangle 0,960 512,1024' -blur 0x34 \) -alpha off -compose CopyOpacity -composite "$T/$n-front.png"
  magick "$T/$n-back.png" "$T/$n-glow.png" -composite "$T/$n-placed.png" -composite "$T/$n-front.png" -composite -quality 92 "$O/guide-$n.jpg"
}
poster ken  1000 496 6 36 '#fff6dc' -modulate 100,108 &
poster mira 0    500 6 142 '#fff0d8' -modulate 97,118 -fill '#ff8f5a' -colorize 9 &
poster luna 512  500 6 138 '#cfd4ff' -modulate 56,42 -fill '#2c3192' -colorize 40 \( -size 512x1024 xc:none -fill '#dfe4ff77' -draw 'circle 92,96 92,28' -blur 0x22 \) -compose screen -composite -compose over -fill '#f3f1ff' -draw 'circle 92,96 92,50' &
wait
