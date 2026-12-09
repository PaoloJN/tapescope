#!/bin/bash
# Builds engine/explorer.wasm from the unmodified Tiny Tapeout Explorer sources
# in vendor/tiny_explorer. The upstream build.zig targets an older Zig build API
# (fails on 0.17), so this calls the compiler directly with the same flags.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/vendor/tiny_explorer"
OUT="$ROOT/engine"
OBJ="$ROOT/.wasm-build"
mkdir -p "$OUT" "$OBJ"

TARGET="-target wasm32-wasi"
INC="-I$SRC/src -I$SRC/vendor/gdstk/include -I$SRC/vendor/gdstk/external -I$SRC/vendor/miniz -I$SRC/src/qhull_stub"
COMMON="-O3 -DNDEBUG -DWASM -fno-sanitize=alignment -fno-sanitize=undefined"

objs=()
for f in main wasm_allocator; do
  zig c++ $TARGET $COMMON $INC -std=c++20 -fno-exceptions -fno-rtti -c "$SRC/src/$f.cpp" -o "$OBJ/$f.o" &
  objs+=("$OBJ/$f.o")
done
for f in cell clipper_tools curve flexpath gdsii label library oasis polygon property rawcell reference repetition robustpath style utils; do
  zig c++ $TARGET $COMMON $INC -std=c++17 -fno-rtti -DGDSTK_NO_PYTHON -DGDSTK_CUSTOM_ALLOCATOR -c "$SRC/vendor/gdstk/src/$f.cpp" -o "$OBJ/gdstk_$f.o" &
  objs+=("$OBJ/gdstk_$f.o")
done
zig c++ $TARGET $COMMON $INC -std=c++17 -fno-rtti -DGDSTK_NO_PYTHON -DGDSTK_CUSTOM_ALLOCATOR -c "$SRC/vendor/gdstk/external/clipper/clipper.cpp" -o "$OBJ/clipper.o" &
objs+=("$OBJ/clipper.o")
zig cc $TARGET $COMMON $INC -c "$SRC/vendor/miniz/miniz.c" -o "$OBJ/miniz.o" &
objs+=("$OBJ/miniz.o")
wait

zig c++ $TARGET -O3 -s -mexec-model=reactor -Wl,-z,stack-size=4194304 "${objs[@]}" -o "$OUT/explorer.wasm"
mkdir -p "$ROOT/app/public/engine"
cp "$OUT/explorer.wasm" "$ROOT/app/public/engine/explorer.wasm"
ls -lh "$OUT/explorer.wasm"
