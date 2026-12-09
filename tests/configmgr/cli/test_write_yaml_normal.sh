#!/bin/sh
# For ordinary configurations, whose lines already fit, writeYAMLWithWidth()
# changes nothing: its output is writeYAML()'s output, byte for byte
# (zowe/zowe-common-c#550). example_zowe.yaml is zowe-install-packaging's
# example-zowe.yaml.

cd "$(dirname "$0")"
. ./lib.sh

start_suite "writeYAMLWithWidth leaves ordinary YAML unchanged (#550)"

FX=$(pwd)/fixtures
OUT=${TMPDIR:-/tmp}/cmgr-normal-$$.yaml
run_case "width 80" \
  "$CONFIGMGR" -script "$FX/write_yaml_normal.js" "$FX/any_object_schema.json" 80 "$OUT" \
  "$FX/example_zowe.yaml" "$FX/write_yaml_normal.yaml"
assert_exit "script exits 0" 0
assert_contains "all checks passed" "write_yaml_normal: all checks passed" "$LAST_STDOUT"
rm -f "$OUT"

end_suite
