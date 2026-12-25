#!/bin/bash
# strict.sh — поведінка скрипта без set -euo pipefail та з ним
#   ./strict.sh          — без захисту
#   ./strict.sh strict   — із захистом
if [[ "${1:-}" == "strict" ]]; then
    set -euo pipefail
fi

cp "$HOME/lab10/src/nofile" "$HOME/lab10/bak/"     # такого файлу немає
echo "Скрипт продовжив роботу після помилки cp"
echo "Змінна з помилкою в імені: [$dri]"
cat /nofile | wc -l
echo "Кінець скрипта"
