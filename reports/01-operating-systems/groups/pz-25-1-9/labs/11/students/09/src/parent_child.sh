#!/bin/bash
echo "Батько: PID $$"
for i in 1 2 3; do
    (
        me=$BASHPID    # власний PID підоболонки ($$ дав би PID батька)
        echo "Дитина $i: PID $me, батько $(ps -o ppid= -p $me)"
        sleep 300
    ) &
done
wait
