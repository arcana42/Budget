#!/bin/sh
set -eu
cd "$(dirname "$0")"
"${ZIG:-zig}" cc -std=c17 -O2 -s -Wall -Wextra -Werror -target wasm32-wasi -mexec-model=reactor \
 -Wl,--export=allocate -Wl,--export=release -Wl,--export=parse_csv -Wl,--export=pdf_period -Wl,--export=parse_pdf -Wl,--export=summarize -Wl,--export=next_month -Wl,--export=in_month \
 -Wl,-z,stack-size=1048576 src/budget.c -o site/budget.wasm
