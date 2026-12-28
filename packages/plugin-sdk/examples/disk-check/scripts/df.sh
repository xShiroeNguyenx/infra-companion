#!/bin/sh
# Disk check: read-only, writes nothing.
# Prints "@@SPACE@@" + df in KB, "@@INODES@@" + df in inodes, then "@@DONE@@".
# df returns 1 when one mount cannot be read (e.g. a stale network share); the other rows are still good.
LC_ALL=C
export LC_ALL
echo "@@SPACE@@"
df -P -k 2>/dev/null
echo "@@INODES@@"
df -P -i 2>/dev/null
echo "@@DONE@@"
