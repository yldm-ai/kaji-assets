package studio_test

import (
	"bytes"
	"io/fs"
	"testing"

	"github.com/yldm-ai/kaji-assets/runtime/motion"
	"github.com/yldm-ai/kaji-assets/runtime/studio"
)

func TestRuntimeFiles(t *testing.T) {
	for _, file := range []struct {
		fsys fs.FS
		name string
	}{
		{motion.Art, "art/ceo.png"},
		{motion.Art, "art/harbor.jpg"},
		{motion.Art, "art/party-mira.png"},
		{studio.Files, "office.scene.yaml"},
		{studio.Files, "models/office_floor.glb"},
		{studio.Files, "models/mira.glb"},
	} {
		info, err := fs.Stat(file.fsys, file.name)
		if err != nil || info.Size() == 0 {
			t.Errorf("missing or empty %s: %v", file.name, err)
		}
	}
	if !bytes.Contains(studio.Wordmark, []byte("<svg")) {
		t.Error("invalid opening wordmark")
	}
	for _, name := range []string{"office", "research", "engineering", "creative", "publishing"} {
		if _, err := studio.Files.ReadFile("models/" + name + ".layout.json"); err != nil {
			t.Error(err)
		}
	}
}
