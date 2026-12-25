#!/bin/bash
# spaces.sh — обробка імен файлів із пробілами (додаткове завдання)
set -euo pipefail

dir="${1:-$HOME/lab10/src}"
[[ -d "$dir" ]] || { echo "Каталогу '$dir' не існує" >&2; exit 2; }

echo "1) ПОМИЛКОВО: for по виводу find — ім'я розпадається на слова"
for f in $(find "$dir" -type f -name '* *'); do
    echo "   [$f]"
done

echo "2) find -print0 + while read -d ''"
while IFS= read -r -d '' f; do
    echo "   [$f]"
done < <(find "$dir" -type f -name '* *' -print0)

echo "3) шаблон оболонки, змінна в лапках"
for f in "$dir"/*" "*; do
    [[ -f "$f" ]] || continue
    echo "   [$f]"
done

echo "4) find -print0 | xargs -0"
find "$dir" -type f -name '* *' -print0 | xargs -0 -r ls -lh
