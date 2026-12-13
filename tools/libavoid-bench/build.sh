#!/usr/bin/env bash
set -euo pipefail

commit=840ebcff20dbba36ad03a2160edf7cbaf9859984
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$root/.cache/hola"
source_dir="$work/adaptagrams-$commit/cola"

if [ ! -f "$work/libadaptagrams.a" ]; then
  "$root/tools/hola/build.sh"
fi
clang++ -std=c++14 -O2 -DNDEBUG -w -I"$work/inc" -I"$source_dir" "$root/tools/libavoid-bench/route-scene.cpp" "$work/libadaptagrams.a" -o "$work/route-scene"
echo "$work/route-scene"
