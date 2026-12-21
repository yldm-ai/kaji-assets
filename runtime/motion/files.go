// Package motion provides the artwork shared by Kaji's 2D and 3D views.
package motion

import "embed"

// Art contains the portraits, gallery images and rendered miniatures under art/.
//
//go:embed art/*.png art/*.jpg
var Art embed.FS
