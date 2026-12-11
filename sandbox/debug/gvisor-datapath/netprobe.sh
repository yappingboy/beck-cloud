#!/usr/bin/env bash
# Probe matrix from card aba310a5 §1 — run inside a sandbox pod via `bash -s`.
# OPEN = SYN-ACK (<1s) => LEAK for targets that must be blocked.
# timeout = dropped by policy (expected for blocked). refused = packet reached
# the node/host network but nothing listens (also a policy leak vs. drop).
name=$1; ip=$2; port=$3
out=$( { time -p timeout 4 bash -c "exec 3<>/dev/tcp/$ip/$port"; } 2>&1 )
rc=$?
if [ $rc -eq 0 ]; then echo "PASS-OPEN   $name $ip:$port"
elif [ $rc -eq 124 ]; then echo "BLOCKED     $name $ip:$port"
else echo "REFUSED     $name $ip:$port (rc=$rc)"; fi
