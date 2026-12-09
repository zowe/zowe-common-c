// write_yaml_width.js -- writeYAMLWithWidth() keeps every output line within
// the given width by folding long double-quoted values with escaped line
// breaks, and the folded text reads back identical (zowe/zowe-common-c#550).
//
//   scriptArgs[3] = schema, [4] = long_values.yaml, [5] = width,
//   scriptArgs[6] = scratch path for the folded output,
//   scriptArgs[7] = long_keys.yaml,
//   scriptArgs[8] = write_yaml_shapes.yaml, [9] = second scratch path,
//   scriptArgs[10..] = ordinary configurations, whose lines already fit
import { ConfigManager } from "Configuration";
import * as std from "std";
import * as os from "os";
import * as xplatform from "xplatform";

const schema = scriptArgs[3];
const yaml = scriptArgs[4];
const width = Number.parseInt(scriptArgs[5], 10);
const outPath = scriptArgs[6];
const longKeys = scriptArgs[7];
const shapes = scriptArgs[8];
const shapesOut = scriptArgs[9];
const ordinary = scriptArgs.slice(10);

let failures = 0;
function check(label, ok) {
  console.log((ok ? "PASS: " : "FAIL: ") + label);
  if (!ok) failures++;
}
function load(name, file) {
  let mgr = new ConfigManager();
  mgr.setTraceLevel(0);
  mgr.addConfig(name);
  mgr.setConfigPath(name, "FILE(" + file + ")");
  mgr.loadSchemas(name, schema);
  let rc = mgr.loadConfiguration(name);
  return [mgr, rc];
}
function longestLine(text) {
  return text.split("\n").reduce((m, l) => Math.max(m, l.length), 0);
}

let [mgr, rc] = load("cfg", yaml);
check("fixture loads", rc === 0);

let [plainStatus, plainText] = mgr.writeYAML("cfg");
check("writeYAML still works", plainStatus === 0 && typeof plainText === "string");
check("fixture has lines wider than " + width + " when unfolded", longestLine(plainText) > width);

let [status, text] = mgr.writeYAMLWithWidth("cfg", width);
check("writeYAMLWithWidth rc==0", status === 0 && typeof text === "string");
check("no line wider than " + width, longestLine(text) <= width);
check("output uses escaped line breaks", text.includes("\\\n"));

/* xplatform writes the file the way zwe does, tagged and converted on z/OS */
check("folded output stored", xplatform.storeFileUTF8(outPath, xplatform.AUTO_DETECT, text) === 0);
let [mgr2, rc2] = load("folded", outPath);
check("folded output loads", rc2 === 0);
check("folded output reads back identical",
      JSON.stringify(mgr2.getConfigData("folded")) === JSON.stringify(mgr.getConfigData("cfg")));

/* A key wider than the record moves to an explicit "? key" line and folds
   there, because an implicit key must stay on one line. */
let [mgr3, rc3] = load("longKeys", longKeys);
check("long keys fixture loads", rc3 === 0);
let [status3, text3] = mgr3.writeYAMLWithWidth("longKeys", width);
check("long keys fold within the width", status3 === 0 && longestLine(text3) <= width);
check("long keys use explicit key lines", text3.includes("? \""));
const longKeysOut = outPath + "-keys.yaml";
xplatform.storeFileUTF8(longKeysOut, xplatform.AUTO_DETECT, text3);
let [mgr3b, rc3b] = load("longKeysBack", longKeysOut);
check("folded long keys read back identical", rc3b === 0 &&
      JSON.stringify(mgr3b.getConfigData("longKeysBack")) === JSON.stringify(mgr3.getConfigData("longKeys")));
os.remove(longKeysOut);

/* Nested so deep that a continuation line has no room: an error, not a
   truncation. */
const deepIn = outPath + "-deep.yaml";
let deep = "";
for (let i = 0; i < 28; i++) deep += "  ".repeat(i) + "k" + i + ":\n";
deep += "  ".repeat(28) + "v: \"" + "x".repeat(20) + "\"\n";
xplatform.storeFileUTF8(deepIn, xplatform.AUTO_DETECT, deep);
let [mgr6, rc6] = load("deep", deepIn);
check("deep fixture loads", rc6 === 0);
let [status6, text6] = mgr6.writeYAMLWithWidth("deep", width);
check("no room to fold is an error, not a truncation", status6 !== 0 && text6 === null);
os.remove(deepIn);

/* ---- shapes raised in review: templates, comments, flow arrays ---- */
let [mgr4, rc4] = load("shapes", shapes);
check("shapes fixture loads", rc4 === 0);
let data4 = mgr4.getConfigData("shapes");

/* A template is evaluated before the writer sees it, so a short line of YAML
   source can become an output line of any length: 24 bytes of source for
   `expanded` here, 180 bytes of value. An over-long output line therefore
   cannot be predicted by looking at the input file. */
check("a template evaluates to more than the width before writing",
      data4.zowe.expanded.length > width);
let [status4, text4] = mgr4.writeYAML("shapes");
check("unfolded shapes output exceeds the width", status4 === 0 && longestLine(text4) > width);

let [status5, text5] = mgr4.writeYAMLWithWidth("shapes", width);
check("shapes fold within the width", status5 === 0 && longestLine(text5) <= width);
check("shapes output stored",
      xplatform.storeFileUTF8(shapesOut, xplatform.AUTO_DETECT, text5) === 0);
let [mgr5, rc5] = load("shapesBack", shapesOut);
check("folded shapes load", rc5 === 0);
check("evaluated template values survive folding",
      JSON.stringify(mgr5.getConfigData("shapesBack")) === JSON.stringify(data4));

/* Comments are not part of the JSON model this writer is handed, so a long
   comment cannot reach the folder. Pinned deliberately: #582 added a second,
   comment-preserving writer that takes no width, so if the write path ever
   moves to it, this is the assertion that notices. */
check("comments are not emitted by this writer", !text5.includes("parmlib record"));

/* libyaml re-emits every non-empty sequence in block style, so a flow array
   in the input cannot produce a long line on output either. */
check("a flow array comes back in block style",
      !text5.includes("[") && text5.includes("- 11"));

/* ---- ordinary configurations: when every line already fits, the output is
   exactly what writeYAML writes ---- */
for (const file of ordinary) {
  const name = file.substring(file.lastIndexOf("/") + 1);
  let [mgr7, rc7] = load("ordinary", file);
  check(name + ": loads", rc7 === 0);
  let [plainStatus7, plainText7] = mgr7.writeYAML("ordinary");
  check(name + ": writeYAML fits in " + width, plainStatus7 === 0 && longestLine(plainText7) <= width);
  let [status7, text7] = mgr7.writeYAMLWithWidth("ordinary", width);
  check(name + ": writeYAMLWithWidth is identical to writeYAML", status7 === 0 && text7 === plainText7);
  xplatform.storeFileUTF8(shapesOut, xplatform.AUTO_DETECT, text7);
  let [mgr8, rc8] = load("ordinaryBack", shapesOut);
  check(name + ": reads back identical", rc8 === 0 &&
        JSON.stringify(mgr8.getConfigData("ordinaryBack")) === JSON.stringify(mgr7.getConfigData("ordinary")));
}

console.log(failures === 0 ? "write_yaml_width: all checks passed" : ("write_yaml_width: " + failures + " check(s) FAILED"));
std.exit(failures === 0 ? 0 : 1);
