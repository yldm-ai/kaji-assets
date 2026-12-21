"""Sample the installed Kaji checkout's pose library without modifying game sources."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kaji", type=Path, help="Kaji checkout root")
    app = parser.parse_args().kaji.resolve() / "apps/kaji"
    studio = Path(__file__).resolve().parent
    target = app / "internal/ui/studio/viewer_actions_test.go"
    with tempfile.TemporaryDirectory() as work:
        overlay = Path(work) / "overlay.json"
        overlay.write_text(json.dumps({"Replace": {str(target): str(studio / target.name)}}))
        output = Path(work) / "actions.json"
        subprocess.run(
            ["go", "test", "-overlay", str(overlay), "-count=1", "-run", "^TestViewerActions$", "./internal/ui/studio"],
            check=True,
            cwd=app,
            env={**os.environ, "KAJI_ACTIONS_OUTPUT": str(output)},
        )
        (studio / "actions.json").write_bytes(output.read_bytes())
