#!/bin/bash
# count.sh — кількість, сумарний і середній розмір файлів каталогу
# Коди: 0 — успіх, 2 — каталогу не існує
set -euo pipefail

dir="${1:-$HOME/lab10/src}"    # каталог за замовчуванням
if [[ ! -d "$dir" ]]; then
    echo "Каталогу '$dir' не існує" >&2
    exit 2
fi

count=0
bytes=0
for file in "$dir"/*; do
    [[ -f "$file" ]] || continue          # лише звичайні файли
    size=$(stat -c%s "$file")             # підстановка команди
    count=$((count + 1))                  # арифметика
    bytes=$((bytes + size))
    printf '%2d) %10d байт  %s\n' "$count" "$size" "${file##*/}"
done

echo "Разом файлів: $count, обсяг: $bytes байт"
if (( count > 0 )); then
    echo "Середній розмір: $((bytes / count)) байт"
fi
