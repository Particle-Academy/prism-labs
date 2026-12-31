#!/bin/bash
# Temporary, for the checks branch only: the claim check with no other session, with one that closes late, and with one that stays.
set -u
MESSAGE='Native PostgreSQL claim workers left a connection open.'
bad=0
# name, script, holder, expected result, expected last count, least and most seconds from the PHPUnit report to the evidence
one() {
  local name=$1 script=$2 holder=$3 want=$4 sessions=$5 least=$6 most=$7 pid= code=0 got s
  echo "=== $name"
  if [ "$holder" != none ]; then php tests/Checks/holder.php "$holder" > "$RUNNER_TEMP/holder.txt" 2>&1 & pid=$!; fi
  php "tests/fixtures/authority/$script" > "$RUNNER_TEMP/out.txt" 2>&1 || code=$?
  if [ -n "$pid" ]; then
    wait "$pid" || { echo "::error::$name: the holder ended with an error"; bad=1; }
    cat "$RUNNER_TEMP/holder.txt"
  fi
  grep -m1 -F "$MESSAGE" "$RUNNER_TEMP/out.txt"
  got=$(php -r '
    $r = json_decode(file_get_contents("native-postgres-claim-evidence.json"), true);
    $s = filemtime("native-postgres-claim-evidence.json") - filemtime("native-postgres-claim-junit.xml");
    printf("%s sessions=%s dropped=%s seconds=%d", $r["status"], json_encode($r["remainingSessions"]), json_encode($r["dropped"]), $s);')
  echo "exit code $code, $got"
  s=${got##*seconds=}
  if [ "$want" = pass ]; then
    if [ $code != 0 ] || [[ $got != "PASS sessions=$sessions dropped=true "* ]]; then echo "::error::$name: not as expected"; bad=1; tail -20 "$RUNNER_TEMP/out.txt"; fi
  else
    if [ $code = 0 ] || [[ $got != "BLOCK sessions=$sessions dropped=true "* ]] || ! grep -qF "$MESSAGE" "$RUNNER_TEMP/out.txt"; then echo "::error::$name: not as expected"; bad=1; tail -20 "$RUNNER_TEMP/out.txt"; fi
  fi
  if [ "$s" -lt "$least" ] || [ "$s" -gt "$most" ]; then echo "::error::$name: $s seconds"; bad=1; fi
  mkdir -p "$RUNNER_TEMP/kept/$name"
  mv native-postgres-* "$RUNNER_TEMP/kept/$name/"
}
one new-none        postgres-claim.php        none  pass 0 0 2
one new-closes-late postgres-claim.php        close pass 0 1 4
one new-stays       postgres-claim.php        stay  fail 1 5 8
one old-closes-late postgres-claim-before.php close fail 1 0 1
one new-none-again  postgres-claim.php        none  pass 0 0 2
exit $bad
