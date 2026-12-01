"""Build the review-only BIT-19-04 package from the exact 4a39a29 base."""
from __future__ import annotations

import hashlib
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[3]
BASE = "4a39a29"
OUT = ROOT / "rodeo/tests/bit-19/entrega-04"
SOURCE_MANIFEST = ROOT / "rodeo/tests/bit-19/BIT-19-manifest.sha256.txt"


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args], cwd=ROOT)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


OUT.mkdir(parents=True, exist_ok=True)
new_files = [p for p in git("ls-files", "--others", "--exclude-standard", "-z").decode().split("\0") if p]
new_files = [p for p in new_files if not p.startswith("rodeo/tests/bit-19/entrega-04/")]
if new_files:
    subprocess.run(["git", "add", "-N", "--", *new_files], cwd=ROOT, check=True)

changed = [p for p in git("diff", "--name-only", "-z", BASE).decode().split("\0") if p]
changed = sorted(p for p in changed if not p.startswith("rodeo/tests/bit-19/entrega-04/"))
source_paths = [p for p in changed if p != SOURCE_MANIFEST.relative_to(ROOT).as_posix()]
SOURCE_MANIFEST.write_text("".join(f"{sha(ROOT / p)} *{p}\n" for p in source_paths), encoding="utf-8", newline="\n")

patch = git("diff", "--binary", "--full-index", BASE, "--")
patch_path = OUT / "BIT-19-04-diff-vs-main.patch"
patch_path.write_bytes(patch)

package_paths = sorted(set(changed))
package_manifest = OUT / "BIT-19-04-package.sha256.txt"
package_manifest.write_text(
    "".join(f"{sha(ROOT / p)} *{p}\n" for p in package_paths)
    + f"{sha(patch_path)} *BIT-19-04-diff-vs-main.patch\n",
    encoding="utf-8", newline="\n",
)
zip_path = OUT / "BIT-19-04-entrega.zip"
with ZipFile(zip_path, "w", ZIP_DEFLATED) as z:
    for p in package_paths:
        z.write(ROOT / p, p)
    z.write(patch_path, patch_path.name)
    z.write(package_manifest, package_manifest.name)

print(f"base={BASE}")
print(f"files={len(package_paths)}")
print(f"patch_sha256={sha(patch_path)}")
print(f"manifest_sha256={sha(package_manifest)}")
print(f"zip_sha256={sha(zip_path)}")
print(f"zip_bytes={zip_path.stat().st_size}")
