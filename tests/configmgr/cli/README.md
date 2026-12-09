# configmgr CLI / JS-API regression tests

Portable POSIX-shell tests for the `configmgr` binary built by
`build/build_cmgr_clang.sh` (any of its modes that produces an executable
-- presently `zos` on z/OS USS and `linux` on Linux/WSL). The tests
exercise the binary's **public surfaces** (CLI commands and the embedded
JS Configuration native module) and capture explicit assertions about
return codes, output content, and contract details that have not been
asserted elsewhere in the tree.

## How to run

From this directory, after building configmgr:

```sh
sh run_all.sh
```

Override the binary path:

```sh
CONFIGMGR=/path/to/some/configmgr sh run_all.sh
```

Individual suites can be run on their own; they share no state.

```sh
sh test_smoke.sh
sh test_template_eval.sh
sh test_template_order.sh
sh test_schema_validation.sh
sh test_overlay.sh
sh test_configmgr_api.sh
sh test_long_key_warning.sh
sh test_config_path_reset.sh
sh test_enum_type_message.sh
sh test_script_exit_status.sh
sh test_oom_no_crash.sh
sh test_write_yaml_width.sh
sh test_write_yaml_width_fuzz.sh
sh test_write_yaml_normal.sh
```

Exit code is 0 if every assertion in every suite passed, non-zero otherwise.

## What each suite pins

| Suite | Surface | Notable assertions |
|---|---|---|
| `test_smoke.sh` | CLI: `validate`, `extract`, `env` against minimal fixtures | binary is buildable; each command emits expected output (12 assertions; jq lives in `known_issues/` due to a z/OS-only bug) |
| `test_template_eval.sh` | `${{ ... }}` template evaluation for every JSON return type (int, neg int, bool, string, null, array, object) + stdlib calls (`Math.*`, `String.prototype.replace`, `JSON.stringify`) + nested templates | the `extract` round-trip preserves types end-to-end |
| `test_template_order.sh` | dependency ordering between templates | (a) chain in document order resolves cleanly through 4 levels; (b) **forward references silently coerce the unevaluated marker to `"[object Object]"`** -- this is currently-broken behavior pinned as such; (c) cycles leave both keys as marker objects, `extract` exits 16 |
| `test_schema_validation.sh` | `validate` command outcomes for each violation class | clean exit 0 + "No validity Exceptions" on good config; exit 99 + diagnostic mentioning the violation on missing-required / wrong-type / out-of-range |
| `test_overlay.sh` | multi-source merge semantics | scalars: leftmost source wins; objects: deep key-union; **arrays: rightmost source's elements appear FIRST in the concatenated result -- asymmetric with scalar precedence**, pinned explicitly |
| `test_configmgr_api.sh` | embedded-JS Configuration native module via `-script` | every public method exercised; lifecycle isolation between ConfigManager instances; `validate()` response shape (including the **`ok` field that's always `true` regardless of exceptions** and the **legacy `shoeSize: 11` debugging field**); template eval observable through `getConfigData` |
| `test_long_key_warning.sh` | `validate` against a YAML key longer than `MAX_JSON_KEY` | the `key too long` warning names the key text (not garbled bytes -- zowe-common-c#671) and the rest of the config still validates |
| `test_config_path_reset.sh` | JS API: `cfgSetConfigPath()` called twice | second call replaces the first path instead of appending to it (zowe/zowe-common-c#571); driven by `fixtures/config_path_reset.js`, which self-reports `PASS:`/`FAIL:` lines -- asserted for zero `FAIL:` lines and exit 0 |
| `test_enum_type_message.sh` | `validate` diagnostics for enum/const mismatches, typed and untyped `oneOf` alternatives | the message names the schema's own type (`'string'`/`'integer'`) instead of always saying `'integer'` (zowe/zowe-common-c#563), including the untyped-`oneOf` case (no `type` keyword) that used to be misreported; both cases exit 99 |
| `test_script_exit_status.sh` | `-script` mode error handling: top-level throw, top-level `ReferenceError`, missing script file, and a healthy run | throw and `ReferenceError` each exit 2 (`ZCFG_EVAL_FAILURE`) with the error text printed -- regression coverage for QuickJS 2024-01-13 turning a top-level throw into a silently-dropped rejected promise (zowe/zowe-install-packaging#3639, same symptom as zowe/zowe-common-c#585); a missing file also exits 2; a healthy script still exits 0 |
| `test_oom_no_crash.sh` | `configmgr` startup path under memory pressure, via a descending `ulimit -v` sweep (Linux only) | no run dies by signal across the sweep -- pins the fix for the short-lived-heap and logging-context constructors returning NULL cleanly instead of writing through it (zowe/zowe-common-c#685, zowe/zowe-common-c#686) |
| `test_write_yaml_width.sh` | JS API: `writeYAMLWithWidth(name, maxLineLength)` against long values, long keys, and the YAML shapes raised in review | no output line exceeds the width and the folded text reads back to an identical config; a key wider than the width moves to an explicit `? key` line and folds there; nesting too deep to leave room for a continuation is an **error, not a truncation**; a `${{ ... }}` template is evaluated before the writer sees it, so **an over-long output line cannot be predicted from the input file** (24 bytes of source, 180 bytes of value); comments are **not** emitted by this writer and non-empty flow arrays come back in block style, so neither shape can produce a long line here (zowe/zowe-common-c#550) |
| `test_write_yaml_width_fuzz.sh` | same API, randomized: nested mappings and sequences, numbers, booleans, nulls, keys up to 250 characters with YAML punctuation, random values, random widths | every generated config folds within the width and round-trips to an identical config; a refusal passes only when a line is nested too deep to fold -- never truncated |
| `test_write_yaml_normal.sh` | same API, ordinary configurations: zowe-install-packaging's `example-zowe.yaml` and a file of everyday shapes | when every line already fits, `writeYAMLWithWidth` output is **byte-identical** to `writeYAML` and reads back identical |

## Known-broken behaviors pinned (intentionally)

These are tests that **assert the current incorrect behavior** so that a
future fix to the underlying code surfaces as a test diff. When you fix
the code, update the test in the same change.

1. **`validate().ok` is always `true`** in the JS API even when
   `exceptionTree` is populated (`configmgr.c` line ~1603). Asserted in
   `test_configmgr_api.sh` 4.2 and 6.1.
2. **`shoeSize: 11`** appears in every JS `validate()` response
   (`configmgr.c` line ~1612, leftover debug field). Asserted in
   `test_configmgr_api.sh` 4.4.
3. **Forward-reference templates** silently produce
   `"[object Object]"` instead of resolving topologically. Asserted in
   `test_template_order.sh` (forward_ref / result case).
4. **`jq -c`** (compact output mode) produces empty output on Linux.
   Worked around in `test_smoke.sh` by using the default pretty mode;
   no dedicated assertion yet.
5. **`jq` subcommand on z/OS** fails to parse any expression because
   `configmgr.c:1895` hardcodes `jqt.ccsid = 1208` (UTF-8) but z/OS
   argv is IBM-1047. Pinned in `known_issues/test_jq_ccsid.sh`
   (platform-conditional: passes on both z/OS and Linux today).

## Known issues -- separate runner

Tests that pin **platform-conditional or known-broken behavior** live
under `known_issues/`. They are NOT picked up by `run_all.sh` so that
the main suite stays a clean 100% benchmark on every platform.

Run them explicitly:

```sh
sh known_issues/test_jq_ccsid.sh
```

When the underlying bug is fixed, the pin will start failing -- that
is the signal to update or delete the file.

## Fixtures

All in `fixtures/`. Each yaml is small enough to read at a glance:

- `permissive_schema.json` -- type:object, additionalProperties:true. Used
  whenever the test isn't about validation.
- `types.yaml` -- one example of every JSON type a template can produce,
  plus a few stdlib invocations.
- `chain_ok.yaml` -- 4-deep cross-reference chain in document order.
- `chain_forward_ref.yaml` -- consumer above producer; demonstrates the
  forward-ref silent failure.
- `cycle.yaml` -- mutual reference.
- `port_range_schema.json` -- integer 1..65535, required:port.
- `port_good.yaml` -- valid against port_range_schema.
- `port_too_large.yaml`, `port_wrong_type.yaml`, `port_missing.yaml` --
  three classes of violation.
- `overlay_base.yaml`, `overlay_middle.yaml`, `overlay_top.yaml` --
  three-source merge scenarios.
- `configmgr_api.js` -- driver script for `test_configmgr_api.sh`.
- `any_object_schema.json` -- type:object, no other constraints. Used by
  `test_long_key_warning.sh` so the assertion is only about the warning,
  not schema validation.
- `long_key.yaml` -- a 300-char key (over `MAX_JSON_KEY`) alongside a
  normal key.
- `config_path_reset.js` -- driver for `test_config_path_reset.sh`; calls `cfgSetConfigPath()` twice and asserts the second call replaces the first.
- `path_reset_a.yaml`, `path_reset_b.yaml` -- the two config paths swapped by `config_path_reset.js`.
- `oneof_untyped_schema.json`, `oneof_untyped_bad.yaml` -- a `oneOf` alternative with no explicit `type` keyword, plus a value that violates its enum/const, for `test_enum_type_message.sh`.
- `typed_int_enum_schema.json`, `typed_int_enum_bad.yaml` -- same shape but with an explicit `integer` type, confirming the message still says `'integer'` when that's actually correct.
- `throws.js` -- top-level `throw`, for `test_script_exit_status.sh`.
- `reference_error_module.js` -- top-level reference to an undefined function, for `test_script_exit_status.sh`. (`does_not_exist.js`, also referenced by that suite, is intentionally absent -- the test point is a missing file.)
- `oom_probe.js` -- the smallest script that exercises configmgr startup and the `-script` evaluation path, for `test_oom_no_crash.sh`'s `ulimit -v` sweep.
- `write_yaml_width.js` -- driver for `test_write_yaml_width.sh`; folds, stores, re-reads and compares.
- `long_values.yaml` -- values that pass a parmlib record length: a long path with no spaces, a long sentence with spaces, escapes (`\t`, `\"`, `\\`) that must not be split mid-sequence, a run of spaces at a fold point, and a long list member.
- `long_keys.yaml` -- keys wider than the test's width: plain, quoted, containing a quote, with a long value, a nested mapping or a sequence as the value, inside a sequence item, and over 128 characters (where libyaml writes `? key` itself, including a compact `: key: value` under it).
- `write_yaml_shapes.yaml` -- the shapes raised in review of #550: a template whose evaluated value is far longer than its source text, leading/indented/trailing comments, and a flow-style array.
- `write_yaml_width_fuzz.js` -- driver for `test_write_yaml_width_fuzz.sh`; generates random documents and widths.
- `write_yaml_normal.js` -- driver for `test_write_yaml_normal.sh`; compares `writeYAMLWithWidth` with `writeYAML` and re-reads.
- `example_zowe.yaml` -- a copy of zowe-install-packaging's `example-zowe.yaml`, the configuration users start from.
- `write_yaml_normal.yaml` -- everyday shapes: nested mappings, lists of scalars and of mappings, nested lists, empty values, numbers, booleans, null, strings that need quotes, keys with dots, spaces, `:` and `#`, a template.

## Coverage gaps (not pinned by this suite)

- PARMLIB / PARMLIBS path elements (z/OS-only; outside Linux smoke).
- Schema breadth: `allOf` / `anyOf` / `oneOf` / `const` / `patternProperties`
  / `$ref` across multiple files. `tests/schemadata/zowebundle.json`
  exercises some of this via `test_configmgr` makefile target but the
  result isn't asserted.
- Large-input scaling (`bigschema.json` is 78KB; not in the suite yet).
- Native-call exceptions across the FFI boundary (a native callback that
  throws -- does QuickJS catch it cleanly?).
- The `linux` mode of `build_cmgr_clang.sh` itself producing the binary
  is not asserted by these tests; they assume the binary exists. A
  separate build-driver test is appropriate.
- z/OS out-of-memory behavior: `test_oom_no_crash.sh` drives its sweep with `ulimit -v`, which is a no-op lever on z/OS USS. The z/OS
  equivalent (`MEMLIMIT`) isn't driven by this harness, so the #685/#686 fix is exercised there only by code review, not by this suite.
- Line width in the *other* YAML writer. `json2Yaml2BufferWithComments()`
  (zowe-common-c#582) keeps comments but takes no width and does no folding,
  and it emits string values as plain rather than double-quoted scalars. The
  width control here therefore does not apply to it, and the folding approach
  used here would not transfer unchanged. Only `tests/commenttest` drives that
  writer today; nothing in this suite reaches it.

## Build dependency for Linux mode

`deps/configmgr/quickjs/quickjs.c` line 67 has an unconditional
`typedef int ssize_t` that collides with glibc's `__ssize_t` (long).
Linux build currently requires a patch to the dep tree to gate the
typedef on Linux/Darwin/FreeBSD. The fix is local-only until pushed
upstream to the quickjs-portable fork. See the build script for context.
