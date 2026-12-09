// write_yaml_width_fuzz.js -- randomized round trip for writeYAMLWithWidth()
// (zowe/zowe-common-c#550). Random documents -- nested mappings and
// sequences, numbers, booleans, nulls, keys up to 250 characters, values full
// of quotes, backslashes, spaces, tabs and YAML punctuation -- are loaded,
// folded at a random width, loaded again, and compared. Deterministic seed,
// so a failure reproduces with the same iteration number.
//
//   scriptArgs[3] = schema, [4] = iterations, [5] = scratch directory
import { ConfigManager } from "Configuration";
import * as std from "std";
import * as os from "os";
import * as xplatform from "xplatform";

const schema = scriptArgs[3];
const iterations = Number.parseInt(scriptArgs[4], 10);
const scratch = scriptArgs[5];

let seed = 20260905;
function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }

const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" +
                 "    \"\"\\\\''::##--//.,[]{}&*!|>%@`?~^$()=+;<>\t";
function randomValue() {
  const shape = rnd(4);
  let len = rnd(shape === 0 ? 8 : 260);
  let s = "";
  for (let i = 0; i < len; i++) {
    s += shape === 1 ? "/abcdefghij"[rnd(11)] : alphabet[rnd(alphabet.length)];
  }
  return s;
}
const keyAlphabet = "abcdefghijklmnopqrstuvwxyz_ABC0123456789  ::##--''\"\"\\\\??!!&*[]{}%@`,.|>\t";
/* configmgr drops keys over 256 characters on read, so stay under that */
function randomKeyLength() {
  const r = rnd(4);
  if (r === 0) return 60 + rnd(190);
  if (r === 1) return rnd(60);
  return rnd(10);
}
function randomKey(i) {
  let k = "k" + i + "_";
  const len = randomKeyLength();
  const chars = rnd(2) === 0 ? keyAlphabet : "abcdefghijklmnopqrstuvwxyz_";
  for (let j = 0; j < len; j++) k += chars[rnd(chars.length)];
  return k;
}
function randomMap(depth, min) {
  const o = {};
  const n = min + rnd(4);
  for (let i = 0; i < n; i++) o[randomKey(i)] = randomNode(depth + 1);
  return o;
}
function randomList(count, make) {
  const a = [];
  for (let n = count; n > 0; n--) {
    a.push(make());
  }
  return a;
}
function randomNode(depth) {
  switch (rnd(depth >= 3 ? 6 : 9)) {
  case 0: case 1: case 2: return randomValue();
  case 3: return rnd(100000);
  case 4: return rnd(2) === 0;
  case 5: return null;
  case 6: return randomMap(depth, 0);
  case 7: return randomList(rnd(4), () => randomNode(depth + 1));
  default: return randomList(1 + rnd(3), () => randomMap(depth, 1));
  }
}
/* Column of the node on an output line, past indentation and "- ", "? ", ": " */
function nodeColumn(line) {
  let i = 0;
  while (i < line.length && line[i] === " ") i++;
  while (i + 1 < line.length && line[i + 1] === " " && "-?:".includes(line[i])) i += 2;
  return i;
}
function load(name, file) {
  let mgr = new ConfigManager();
  mgr.setTraceLevel(0);
  mgr.addConfig(name);
  mgr.setConfigPath(name, "FILE(" + file + ")");
  mgr.loadSchemas(name, schema);
  return [mgr, mgr.loadConfiguration(name)];
}
function longestLine(text) {
  return text.split("\n").reduce((m, l) => Math.max(m, l.length), 0);
}

let failures = 0;
let folded = 0;
let refused = 0;
let explicitKeys = 0;
for (let it = 0; it < iterations; it++) {
  /* JSON is YAML, and libyaml reads it as such */
  const yaml = JSON.stringify({ zowe: randomMap(0, 1) }, null, 2) + "\n";
  const src = scratch + "/fuzz-src-" + it + ".yaml";
  const out = scratch + "/fuzz-out-" + it + ".yaml";
  xplatform.storeFileUTF8(src, xplatform.AUTO_DETECT, yaml);
  let [mgr, rc] = load("src", src);
  if (rc !== 0) { console.log("FAIL: iteration " + it + ": source did not load"); failures++; continue; }

  const width = 24 + rnd(80);
  let [status, text] = mgr.writeYAMLWithWidth("src", width);
  if (status !== 0) {
    /* legal only when a line is nested too deep for a "? key" line plus a
       continuation to fit */
    const [, wide] = mgr.writeYAMLWithWidth("src", 100000);
    const noRoom = wide.split("\n").some(l => l.length > width && nodeColumn(l) + 8 > width);
    if (!noRoom) { console.log("FAIL: iteration " + it + ": refused width " + width + " although every line has room to fold"); failures++; }
    else refused++;
    os.remove(src);
    continue;
  }
  if (longestLine(text) > width) { console.log("FAIL: iteration " + it + ": line wider than " + width); failures++; }
  xplatform.storeFileUTF8(out, xplatform.AUTO_DETECT, text);
  let [mgr2, rc2] = load("out", out);
  if (rc2 !== 0) { console.log("FAIL: iteration " + it + ": folded text did not load (width " + width + ")"); failures++; }
  else if (JSON.stringify(mgr2.getConfigData("out")) !== JSON.stringify(mgr.getConfigData("src"))) {
    console.log("FAIL: iteration " + it + ": data changed after folding at width " + width); failures++;
  } else {
    folded++;
    if (text.includes("? \"")) explicitKeys++;
  }
  os.remove(src); os.remove(out);
}

console.log("iterations=" + iterations + " folded=" + folded + " (with explicit keys " + explicitKeys + ")" +
            " refused=" + refused + " failures=" + failures);
console.log(failures === 0 ? "write_yaml_width_fuzz: all iterations passed" : "write_yaml_width_fuzz: FAILED");
std.exit(failures === 0 ? 0 : 1);
