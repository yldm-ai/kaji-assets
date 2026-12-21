// Package studio embeds the scene and its models using the paths referenced by the scene document.
package studio

import "embed"

// Files contains the scene, models and floor layouts.
//
//go:embed office.scene.yaml models/*.glb models/*.layout.json
var Files embed.FS

// Wordmark is the SVG used during the opening sequence.
//
//go:embed models/props/yldm-horizontal-reverse.svg
var Wordmark []byte
