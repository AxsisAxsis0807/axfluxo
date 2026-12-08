import { readFileSync } from "node:fs";

const [file, project, variant, repeatArg] = process.argv.slice(2);
const expected = Number(repeatArg);
const exitCode = process.env.PLAYWRIGHT_EXIT ?? "unknown";
let report;
try {
  report = JSON.parse(readFileSync(file, "utf8"));
} catch (error) {
  console.log(`Could not read ${file}: ${error.message}`);
  console.log(`Playwright exit code: ${exitCode}`);
  process.exit(1);
}

const rows = [];
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) {
    const results = spec.tests?.[0]?.results ?? [];
    for (const [index, result] of results.entries()) {
      const errors = (result.errors ?? []).map(
        (e) => (e.message ?? "").split("\n")[0],
      );
      rows.push({
        index: index + 1,
        status: result.status,
        duration: result.duration,
        error: errors.join(" | "),
      });
    }
  }
  for (const child of suite.suites ?? []) walk(child, [...path, suite.title]);
};
for (const suite of report.suites ?? []) walk(suite, []);

const failed = rows.filter((r) => r.status !== "passed");
console.log(
  `project=${project} variant=${variant} runs=${rows.length}/${expected}`,
);
console.log(`playwright_exit=${exitCode} failed=${failed.length}`);
for (const row of rows) {
  console.log(
    `run ${row.index}: ${row.status} ${row.duration}ms${row.error ? ` :: ${row.error}` : ""}`,
  );
}
if (rows.length !== expected)
  console.log(`ERROR: expected ${expected} runs, saw ${rows.length}`);
process.exit(
  failed.length > 0 || rows.length !== expected || exitCode !== "0" ? 1 : 0,
);
