#!/bin/bash
# vars.sh — дослід зі змінною для порівняння ./ , bash і source
# (без set -e і exit: скрипт запускають також через source)
LAB_VAR="задано у vars.sh"
echo "Всередині: LAB_VAR=$LAB_VAR, PID=$$"
