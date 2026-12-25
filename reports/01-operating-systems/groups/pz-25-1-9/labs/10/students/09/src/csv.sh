#!/bin/bash
# csv.sh — читання файлу з роздільником ';' і підсумок за числовим полем
# Формат рядка: файл;власник;розмір_МБ
set -euo pipefail

input="${1:?Вкажіть файл}"
if [[ ! -f "$input" ]]; then
    echo "Файлу '$input' не існує" >&2
    exit 2
fi

count=0
total=0
while IFS=';' read -r name owner size || [[ -n "$name" ]]; do
    [[ -z "$name" || "$name" == \#* ]] && continue    # порожні й коментарі
    if [[ ! "$size" =~ ^(0|[1-9][0-9]*)$ ]]; then
        echo "Пропущено рядок з хибним розміром: $name" >&2
        continue
    fi
    printf '%6d МБ  %-10s %s\n' "$size" "$owner" "$name"
    count=$((count + 1))
    total=$((total + size))
done < "$input"

echo "Записів: $count, загальний обсяг: $total МБ"
