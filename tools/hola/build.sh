#!/usr/bin/env bash
set -euo pipefail

commit=840ebcff20dbba36ad03a2160edf7cbaf9859984
root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$root/.cache/hola"
source_dir="$work/adaptagrams-$commit/cola"

mkdir -p "$work/obj" "$work/inc/libcola"
if [ ! -d "$source_dir" ]; then
  curl -fsSL "https://codeload.github.com/mjwybrow/adaptagrams/tar.gz/$commit" | tar -xz -C "$work"
fi
: > "$work/inc/libcola/config.h"

compile() {
  local file=$1
  local library
  library=$(basename "$(dirname "$file")")
  clang++ -std=c++14 -O2 -DNDEBUG -w -I"$work/inc" -I"$source_dir" -c "$file" -o "$work/obj/${library}_$(basename "$file" .cpp).o"
}
export -f compile
export work source_dir

ls "$source_dir"/libvpsc/*.cpp "$source_dir"/libcola/*.cpp "$source_dir"/libavoid/*.cpp \
  "$source_dir"/libtopology/*.cpp "$source_dir"/libdialect/*.cpp |
  xargs -P 10 -n 1 bash -c 'compile "$0"'

rm -f "$work/libadaptagrams.a"
ar rcs "$work/libadaptagrams.a" "$work"/obj/*.o
clang++ -std=c++14 -O2 -DNDEBUG -w -I"$work/inc" -I"$source_dir" "$root/tools/hola/hola-cli.cpp" "$work/libadaptagrams.a" -o "$work/hola-cli"
echo "$work/hola-cli"
