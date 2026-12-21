#!/usr/bin/env bash
set -euo pipefail

usage="Usage: tools/profile-seeds/run.sh <fixture> <first-seed> <last-seed> <variant...>
Variants: base, fn, pf<N>, fn-pf<N>. Output: out/seeds/<fixture>/<variant>/seed<N>/"

if [[ $# -lt 4 ]]; then
  echo "$usage" >&2
  exit 2
fi

fixture=$1
first=$2
last=$3
shift 3
variants=("$@")

variant_flags() {
  local variant=$1
  case $variant in
    base) echo --no-final-nudge --refine-prefilter 0 ;;
    fn) echo --final-nudge --refine-prefilter 0 ;;
    pf[0-9]*) echo --no-final-nudge --refine-prefilter "${variant#pf}" ;;
    fn-pf[0-9]*) echo --final-nudge --refine-prefilter "${variant#fn-pf}" ;;
    *)
      echo "Unknown variant $variant" >&2
      exit 2
      ;;
  esac
}

for ((seed = first; seed <= last; seed++)); do
  for variant in "${variants[@]}"; do
    dir="out/seeds/$fixture/$variant/seed$seed"
    if compgen -G "$dir/$fixture.*.json" | grep -qv layout; then
      echo "skip $fixture $variant seed $seed"
      continue
    fi
    mkdir -p "$dir"
    read -ra flags <<<"$(variant_flags "$variant")"
    echo "run $fixture $variant seed $seed"
    bun run src/profile-cli/main.ts "$fixture" --seed "$seed" --out "$dir" "${flags[@]}" >"$dir/run.log" 2>&1 ||
      echo "failed $fixture $variant seed $seed, see $dir/run.log"
  done
done
