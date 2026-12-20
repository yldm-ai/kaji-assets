#!/bin/sh
# Bake only the parametric pieces used in office rooms. Shared furniture is built by props_ai.py.
set -eu
dest=$(cd "${1:-$(dirname "$0")}" && pwd)
cd "$(dirname "$0")"

cad() {
	src=$1
	out=$2
	shift 2
	kiln cad "$src" -o "$dest/$out" "$@" >/dev/null
}

cad desk.cad.yaml desk.glb
cad monitor.cad.yaml monitor_tablet.glb
cad board.cad.yaml board.glb
cad board.cad.yaml board_countdown.glb -param w=2.2 -param h=1.0
cad board.cad.yaml board_mobile.glb -param w=1.32 -param h=0.8
cad shelf.cad.yaml shelf_tall.glb

# The props a company type other than a game studio gets in place of the lobby statues and the lounge arcade cabinet (companyProps in kinds.go). The office loads them at run time, so they are written straight to models/exhibit_<name>.glb, apart from the prop_*.glb furniture the layout places, rather than baked into a room; the props without a glowing face are packed into one palette-atlas primitive.
kiln cad award.cad.yaml -o ../exhibit_award.glb -palette-atlas >/dev/null
kiln cad easel.cad.yaml -o ../exhibit_easel.glb -palette-atlas >/dev/null
kiln cad kiosk.cad.yaml -o ../exhibit_kiosk.glb >/dev/null
kiln cad camera.cad.yaml -o ../exhibit_camera.glb >/dev/null
