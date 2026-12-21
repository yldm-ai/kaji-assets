"""Regression tests for viewer overrides in the Studio build."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import rebuild


class ViewerEdits(unittest.TestCase):
    def test_office_graph_and_placements(self):
        with tempfile.TemporaryDirectory() as temp:
            ui = Path(temp)
            models = ui / "studio/models"
            models.mkdir(parents=True)
            shutil.copyfile(rebuild.LIBRARY / "models/build.py", models / "build.py")
            edits = {
                "version": 1,
                "rooms": [{"id": "design", "level": "office", "x": .5, "z": -10.2}],
                "campus": [{"id": "product", "x": 1, "y": 0, "z": -4, "yaw": .5, "scale": 1}],
                "walls": [{"id": "wall_7", "room": "design", "axis": "x", "x": 0, "z": 1.5, "length": 2, "height": 2.2}],
            }
            (models / "layout-edits.json").write_text(json.dumps(edits))
            subprocess.run([sys.executable, str(models / "build.py"), "--layout"], check=True)
            layout = json.loads((models / "office.layout.json").read_text())
            room = next(r for r in layout["rooms"] if r["id"] == "design")
            self.assertEqual(room["center"], [.5, -10.2])
            self.assertEqual(room["obstacles"][-1]["min"], [-1, 1.45])
            graph = layout["graph"]
            self.assertAlmostEqual(graph["nodes"][graph["doors"]["design"]][0], .5 + room["doorway"][0])
            path = ui / "studio/office.scene.yaml"
            shutil.copyfile(rebuild.ROOT / "runtime/studio/office.scene.yaml", path)
            (models / "placements.json").write_text(json.dumps([{"room": "design", "id": "prop_design_80", "model": "prop_plant", "x": 1, "y": 0, "z": 0, "scale": 1.5, "yaw": 0.2}]))
            rebuild.apply_viewer_edits(ui, ui / "studio")
            scene = json.loads(path.read_text())
            objects = {obj["id"]: obj for layer in scene["layers"] for obj in layer["objects"]}
            self.assertEqual(objects["product"]["posZ"], -4)
            self.assertEqual(objects["room_design"]["x"], .5)
            self.assertEqual(objects["room_design"]["children"][0]["scaleX"], 1.5)
            self.assertEqual([o["id"] for o in objects["room_design"]["children"]], ["prop_design_80", "lamp_design", "wall_7"])

    def test_door_opening_and_diagonal(self):
        with tempfile.TemporaryDirectory() as temp:
            models = Path(temp)
            shutil.copyfile(rebuild.LIBRARY / "models/build.py", models / "build.py")
            door = {"room": "design", "length": 2, "height": 2.2, "x": 0, "z": 1, "axis": "x", "kind": "door"}
            for angle in (0, 45):
                (models / "layout-edits.json").write_text(json.dumps({"rooms": [], "walls": [dict(door, angle=angle)]}))
                subprocess.run([sys.executable, str(models / "build.py"), "--layout"], check=True)
                layout = json.loads((models / "office.layout.json").read_text())
                room = next(r for r in layout["rooms"] if r["id"] == "design")
                boxes = room["obstacles"][-(10 if angle else 2):]
                self.assertTrue(all(b["max"][0] < 0 or b["min"][0] > 0 for b in boxes))
                if angle == 0:
                    self.assertEqual(boxes[0]["max"][0], -.5)
                    self.assertEqual(boxes[1]["min"][0], .5)
