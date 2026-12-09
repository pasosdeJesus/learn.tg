#!/bin/sh

ulimit -a
d1=`dirname $0`
d2=`dirname $d1`
echo "======****===== Starting" >> prod.log
date >> prod.log
echo "Starting in directory $d2" >> prod.log
if (test "$d2" = "") then {
  d2="."
} fi;
. $d2/../.env
su vtamara -c "cd $d2 && NODE_OPTIONS='--max-old-space-size=2048' WEBPACK_PARALLELISM=8 make all >> prod.log 2>&1 && ./bin/prod-restart >> prod.log 2>&1"
