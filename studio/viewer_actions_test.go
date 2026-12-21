package studio

import (
	"encoding/json"
	"math"
	"os"
	"slices"
	"testing"

	"github.com/nsgo-dev/game/pkg/math3d"
)

// Run via export_actions.py against Kaji. Sample in place and leave horizontal travel to the game.
func TestViewerActions(t *testing.T) {
	type clip struct {
		Duration float32              `json:"duration"`
		Tracks   map[string][]float64 `json:"tracks"`
	}
	clips := map[string]clip{}
	sample := func(name string, duration float32, pose func(float32) stance) {
		steps := int(math.Ceil(float64(duration) * 30))
		tracks := map[string][]float64{}
		push := func(key string, values ...float32) {
			for _, v := range values {
				tracks[key] = append(tracks[key], math.Round(float64(v)*1e5)/1e5)
			}
		}
		for i := 0; i <= steps; i++ {
			s := pose(duration * float32(i) / float32(steps))
			push("height", s.pos.Y)
			for j, a := range s.joints {
				q := math3d.QuatFromEuler(a[0], a[1], a[2])
				push(jointNames[j], q.X, q.Y, q.Z, q.W)
			}
		}
		for key, v := range tracks {
			width := len(v) / (steps + 1)
			if slices.Equal(v[width:], v[:len(v)-width]) {
				tracks[key] = v[:width]
			}
		}
		clips[name] = clip{duration, tracks}
	}
	idle := func(t float32) stance { return upright(t, 0, 0, 1) }
	sample("idle", 2*math.Pi, idle)
	for name, speed := range map[string]float32{"walk": 2, "run": 6.6} {
		sample(name, 2/stepRate(speed), func(t float32) stance { return walkingPose(t*math.Pi*stepRate(speed), speed) })
	}
	sample("jump", jumpEnd, func(t float32) stance {
		w := world{elapsed: t}
		w.advanceJump(t, true)
		return w.jumpPose(idle(t))
	})
	var skirts []string
	for name, enabled := range slender {
		if enabled {
			skirts = append(skirts, name)
		}
	}
	slices.Sort(skirts)
	for suffix, model := range map[string]string{"": "ceo", "_skirt": skirts[0]} {
		sample("sit"+suffix, 2*math.Pi/.4, func(t float32) stance { return seated(model, t, 0) })
		sample("type"+suffix, 2/typingSweep, func(t float32) stance {
			s := seated(model, t, 0)
			typing(&s, model, t)
			return s
		})
		for _, name := range []string{"sitDown", "standUp"} {
			sample(name+suffix, riseTime, func(t float32) stance {
				k := t / riseTime
				if name == "sitDown" {
					k = 1 - k
				}
				return seated(model, t, 0).mix(upright(t, 0, leadLean, 1), smooth(k))
			})
		}
	}
	var room roomLayout
	room.Call, room.Present = new([3]float32), new([3]float32)
	for name, goal := range map[string]int{"present": errandPresent, "wave": errandCall, "drink": errandBreak} {
		e := errand{goal: goal, route: []vec{{}, {Z: 1}}, length: 1}
		e.p = e.total()
		sample(name, 6, func(t float32) stance { return e.stance(&room, "ceo", t, vec{Z: 10}) })
	}
	data, err := json.Marshal(map[string]any{"skirts": skirts, "clips": clips})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(os.Getenv("KAJI_ACTIONS_OUTPUT"), append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
