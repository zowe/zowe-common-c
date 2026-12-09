// write_yaml_normal.js -- for an ordinary configuration, where every line
// already fits, writeYAMLWithWidth() writes exactly what writeYAML() writes,
// and the result reads back identical (zowe/zowe-common-c#550).
//
//   scriptArgs[3] = schema, [4] = width, [5] = scratch path,
//   scriptArgs[6..] = configuration files
import { ConfigManager } from "Configuration";
import * as std from "std";
import * as os from "os";
import * as xplatform from "xplatform";

const schema = scriptArgs[3];
const width = Number.parseInt(scriptArgs[4], 10);
const outPath = scriptArgs[5];
const files = scriptArgs.slice(6);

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
  return [mgr, mgr.loadConfiguration(name)];
}
function longestLine(text) {
  return text.split("\n").reduce((m, l) => Math.max(m, l.length), 0);
}

for (const file of files) {
  const name = file.substring(file.lastIndexOf("/") + 1);
  let [mgr, rc] = load("cfg", file);
  check(name + ": loads", rc === 0);
  let [plainStatus, plainText] = mgr.writeYAML("cfg");
  check(name + ": writeYAML fits in " + width, plainStatus === 0 && longestLine(plainText) <= width);
  let [status, text] = mgr.writeYAMLWithWidth("cfg", width);
  check(name + ": writeYAMLWithWidth is identical to writeYAML", status === 0 && text === plainText);
  xplatform.storeFileUTF8(outPath, xplatform.AUTO_DETECT, text);
  let [mgr2, rc2] = load("back", outPath);
  check(name + ": reads back identical", rc2 === 0 &&
        JSON.stringify(mgr2.getConfigData("back")) === JSON.stringify(mgr.getConfigData("cfg")));
  os.remove(outPath);
}

console.log(failures === 0 ? "write_yaml_normal: all checks passed" : ("write_yaml_normal: " + failures + " check(s) FAILED"));
std.exit(failures === 0 ? 0 : 1);
