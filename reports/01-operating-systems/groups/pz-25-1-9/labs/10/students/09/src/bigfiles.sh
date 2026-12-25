#!/bin/bash
# bigfiles.sh — пошук великих файлів (варіант 9)
# Використання: bigfiles.sh [каталог] [мінімальний_розмір_МБ]
# За замовчуванням: домашній каталог, файли понад 10 МБ
# Коди: 0 — успіх, 1 — забагато параметрів, 2 — каталогу не існує,
#       3 — хибний розмір, 4 — немає доступу до каталогу
set -euo pipefail

readonly LOG="$HOME/lab10/logs/bigfiles.log"    # абсолютний шлях (для cron)
mkdir -p "$(dirname "$LOG")"

# log <повідомлення> — вивід на екран і дописування в журнал
log() {
    echo "[$(date '+%F %T')] $*" | tee -a "$LOG"
}

# die <код> <повідомлення> — записати помилку й завершити скрипт
die() {
    local code="$1"
    shift
    log "ПОМИЛКА: $*" >&2
    exit "$code"
}

# human <байти> — розмір у зручних одиницях (KiB, MiB, GiB)
human() {
    numfmt --to=iec-i --suffix=B "$1"
}

# --- перевірка вхідних даних ---
[[ $# -le 2 ]] || die 1 "забагато параметрів. Використання: $0 [каталог] [МБ]"

readonly DIR="${1:-$HOME}"
readonly MIN_MB="${2:-10}"

[[ -d "$DIR" ]] || die 2 "каталогу '$DIR' не існує"
[[ "$MIN_MB" =~ ^[1-9][0-9]*$ ]] || die 3 "розмір '$MIN_MB' не є додатним цілим числом"
[[ -r "$DIR" && -x "$DIR" ]] || die 4 "немає доступу до каталогу '$DIR'"

# --- пошук ---
log "Пошук файлів понад $MIN_MB МБ у каталозі $DIR"

count=0
total=0
# find друкує «розмір TAB шлях» і завершує запис нульовим байтом (\0),
# тому пробіли в іменах файлів не розривають шлях; sort -z -rn — за спаданням
while IFS=$'\t' read -r -d '' size file; do
    count=$((count + 1))
    total=$((total + size))
    log "$count) $(human "$size") — $file"
done < <(find "$DIR" -type f -size +"$((MIN_MB * 1048576))"c \
             -printf '%s\t%p\0' 2>/dev/null | sort -z -rn)

log "Знайдено файлів: $count, сумарний обсяг: $(human "$total")"
