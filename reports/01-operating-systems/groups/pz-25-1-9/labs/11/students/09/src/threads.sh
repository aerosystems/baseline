#!/bin/bash
# Кількість потоків заданого процесу: ./threads.sh PID
pid=$1
if [[ ! $pid =~ ^[0-9]+$ ]]; then
    echo "Використання: $0 PID" >&2
    exit 1
fi
if [[ ! -d /proc/$pid ]]; then
    echo "Процесу з PID $pid не існує" >&2
    exit 2
fi
echo "Процес: $(cat /proc/$pid/comm), PID $pid"
echo "Потоків (/proc/$pid/status): $(awk '/^Threads:/ {print $2}' /proc/$pid/status)"
echo "Потоків (ps -o nlwp):        $(ps -o nlwp= -p "$pid" | tr -d ' ')"
echo "Потоків (/proc/$pid/task):   $(ls /proc/$pid/task | wc -l)"
