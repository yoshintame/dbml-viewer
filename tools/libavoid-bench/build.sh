#!/usr/bin/env bash
set -euo pipefail

commit=840ebcff20dbba36ad03a2160edf7cbaf9859984
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$root/.cache/libavoid"
source_dir="$work/adaptagrams-$commit/cola"

mkdir -p "$work/obj"
if [ ! -d "$source_dir" ]; then
  curl -fsSL "https://codeload.github.com/mjwybrow/adaptagrams/tar.gz/$commit" | tar -xz -C "$work"
fi

if [ ! -f "$work/libavoid.a" ]; then
  compile() {
    local file=$1
    clang++ -std=c++14 -O2 -DNDEBUG -w -I"$source_dir" -c "$file" -o "$work/obj/$(basename "$file" .cpp).o"
  }
  export -f compile
  export work source_dir

  ls "$source_dir"/libavoid/*.cpp | xargs -P 10 -n 1 bash -c 'compile "$0"'
  ar rcs "$work/libavoid.a" "$work"/obj/*.o
fi

clang++ -std=c++14 -O2 -DNDEBUG -w -I"$source_dir" "$root/tools/libavoid-bench/route-scene.cpp" "$work/libavoid.a" -o "$work/route-scene"
echo "$work/route-scene"
