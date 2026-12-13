import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { REPORT_FILENAME } from "./export.ts";

const packageJson = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

test("BUG-001：发行版包名、版本与导出文件名一致", () => {
  assert.equal(packageJson.name, "antichuanchuan");
  assert.equal(packageJson.version, "1.0.1");
  assert.equal(REPORT_FILENAME, "antichuanchuan-report.json");
});
