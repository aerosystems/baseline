#!/bin/bash
trap 'echo "SIGTERM проігноровано"' TERM
echo "stubborn: PID $$"
while :; do sleep 1; done
