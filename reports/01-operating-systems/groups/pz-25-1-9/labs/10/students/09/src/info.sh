#!/bin/bash
# info.sh — відомості про файл або каталог (чи є в ньому великі файли)
# Коди: 1 — немає параметра, 2 — об'єкт не існує,
#       3 — не файл і не каталог, 4 — немає права читання
set -euo pipefail

readonly LIMIT=$((10 * 1048576))    # поріг великого файлу: 10 МБ

if [[ $# -eq 0 ]]; then
    echo "Використання: $0 <шлях>" >&2
    exit 1
fi

target="$1"

if [[ ! -e "$target" ]]; then
    echo "Об'єкт '$target' не існує" >&2
    exit 2
fi
if [[ ! -f "$target" && ! -d "$target" ]]; then
    echo "'$target' — не звичайний файл і не каталог" >&2
    exit 3
fi
if [[ ! -r "$target" ]]; then
    echo "Немає права читання '$target'" >&2
    exit 4
fi

if [[ -d "$target" ]]; then
    echo "Тип:          каталог"
    echo "Файлів:       $(find "$target" -type f | wc -l)"
    echo "Великих:      $(find "$target" -type f -size +"$LIMIT"c | wc -l)"
    echo "Обсяг:        $(du -sh "$target" | cut -f1)"
else
    size=$(stat -c%s "$target")
    echo "Тип:          файл"
    echo "Розмір:       $size байт ($(numfmt --to=iec-i --suffix=B "$size"))"
    if (( size > LIMIT )); then
        echo "Великий файл: так"
    else
        echo "Великий файл: ні"
    fi
fi
echo "Власник:      $(stat -c%U "$target")"
echo "Права:        $(stat -c%A "$target")"
