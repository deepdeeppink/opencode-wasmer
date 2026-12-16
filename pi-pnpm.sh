# Pi detects pnpm from the last npmCommand argument and supplies its peer flags.
set -eu
shift
root=/pi/npm
args=("$@")
for ((i=1; i<$#; i++)); do
  if [[ ${args[i-1]} == --prefix && ${args[i]} == "$root" ]]; then
    # WASIX copyfile cannot import pnpm store entries into a browser mount.
    stage=/tmp/pi-npm-$$-$RANDOM
    mkdir "$stage"
    args[i]=$stage
    cat "$root/package.json" > "$stage/package.json"
    if [[ -f $root/pnpm-lock.yaml ]]; then
      cat "$root/pnpm-lock.yaml" > "$stage/pnpm-lock.yaml"
    fi
    pnpm --config.node-linker=hoisted --config.package-import-method=copy \
      --config.store-dir=/tmp/pnpm-store "${args[@]}"
    # Stream regular files without WASIX copyfile, links or metadata changes.
    python - "$stage" <<'PY'
import shutil, sys
from pathlib import Path

stage = Path(sys.argv[1])
root = Path('/pi/npm')
def stream(src, dst):
    with open(src, 'rb') as reader, open(dst, 'wb') as writer:
        shutil.copyfileobj(reader, writer)
    return dst

paths = list((stage / 'node_modules').rglob('*'))
for path in paths:
    if path.is_symlink():
        raise RuntimeError(f'Unsupported package link: {path}')
for path in paths:
    target = root / path.relative_to(stage)
    if path.is_file():
        target.parent.mkdir(parents=True, exist_ok=True)
        stream(path, target)
for path in sorted((root / 'node_modules').rglob('*'), reverse=True):
    if not (stage / path.relative_to(root)).exists():
        if path.is_dir():
            path.rmdir()
        else:
            path.unlink()
for name in ('pnpm-lock.yaml', 'package.json'):
    if (stage / name).exists():
        stream(stage / name, root / name)
shutil.rmtree(stage, ignore_errors=True)
PY
    exit 0
  fi
done
exec pnpm "$@"
