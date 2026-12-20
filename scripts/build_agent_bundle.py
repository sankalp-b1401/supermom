"""Builds the zip of a Lambda that needs packages: services/ + Linux wheels of services/agent/requirements.txt + run.sh.

Called at synth time by amplify/functions/agent/resource.ts:  python scripts/build_agent_bundle.py <out.zip> --seed
and by amplify/functions/importer/resource.ts the same way. --seed adds the data files both read: the food table for
nutrition, and the season's produce and festivals.
amplify/functions/recipe-images/resource.ts uses --images instead: the packages of services/recipe_images (Pillow).

- Dependencies are Linux (manylinux x86_64, CPython 3.12) wheels downloaded by pip, cached under
  .amplify/agent-deps/<hash of requirements.txt>, so they're fetched once, not on every deploy.
- The zip is written here (not by CDK) so run.sh keeps its executable bit (the Lambda Web Adapter runs it as the
  handler; a zip made on Windows would lose it) and every entry has a fixed timestamp, so an unchanged bundle has
  an unchanged hash and CloudFormation doesn't update the function for nothing.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REQS = ROOT / "services" / "agent" / "requirements.txt"
IMAGE_REQS = ROOT / "services" / "recipe_images" / "requirements.txt"
SKIP_DIRS = {"tests", "evals", "seed", "__pycache__"}
SEED = ("foods.json", "food_vectors.json", "seasonal_produce.json", "festivals_2026_27.json")
EPOCH = (1980, 1, 1, 0, 0, 0)


def deps_dir(reqs: Path = REQS) -> Path:
    digest = hashlib.sha256(reqs.read_bytes() + b"py3.12-x86_64").hexdigest()[:16]
    out = ROOT / ".amplify" / "agent-deps" / digest
    if (out / ".complete").exists():
        return out
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    uv = shutil.which("uv")
    if uv:
        # uv evaluates environment markers for the target (Linux), so Windows-only deps like pywin32 are skipped.
        cmd = [uv, "pip", "install", "--quiet", "-r", str(reqs), "--target", str(out),
               "--python-platform", "x86_64-manylinux2014", "--python-version", "3.12", "--only-binary", ":all:"]
    else:
        # pip evaluates markers for the host; fine on Linux/macOS hosts, fails on Windows for deps like mcp.
        cmd = [sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
               "-r", str(reqs), "--target", str(out),
               "--platform", "manylinux2014_x86_64", "--implementation", "cp", "--python-version", "3.12",
               "--only-binary=:all:", "--no-compile"]
    subprocess.run(cmd, check=True)
    (out / ".complete").write_text("ok")
    return out


def add(z: zipfile.ZipFile, path: Path, arc: str, mode: int = 0o644) -> None:
    info = zipfile.ZipInfo(arc, date_time=EPOCH)
    info.external_attr = (0o100000 | mode) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    z.writestr(info, path.read_bytes())


def walk(base: Path):
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for f in sorted(filenames):
            if f.endswith(".pyc") or f == ".complete":
                continue
            yield Path(dirpath) / f


def main(out_zip: str, seed: bool = False, images: bool = False) -> None:
    deps = deps_dir(IMAGE_REQS if images else REQS)
    out = Path(out_zip)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tmp")
    with zipfile.ZipFile(tmp, "w") as z:
        add(z, ROOT / "services" / "agent" / "run.sh", "run.sh", 0o755)
        for p in walk(ROOT / "services"):
            add(z, p, p.relative_to(ROOT).as_posix())
        for f in SEED if seed else ():
            add(z, ROOT / "data" / "seed" / f, f"data/seed/{f}")
        for p in walk(deps):
            add(z, p, "deps/" + p.relative_to(deps).as_posix())
    tmp.replace(out)


if __name__ == "__main__":
    main(sys.argv[1], "--seed" in sys.argv[2:], "--images" in sys.argv[2:])
