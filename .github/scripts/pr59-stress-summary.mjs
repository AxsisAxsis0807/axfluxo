import { readFileSync, appendFileSync } from "node:fs";

const [file, project, variant, repeatArg] = process.argv.slice(2);
const expected = Number(repeatArg);
const report = JSON.parse(readFileSync(file, "utf8"));

const rows = [];
const walk = (suite, path) => {
  const title = [...path, suite.title].filter(Boolean).join(" > ");
  for (const spec of suite.specs ?? []) {
    for (const [index, result] of spec.tests[0].results.entries()) {
      rows.push({
        index: index + 1,
        title: `${spec.title} #${index + 1}`,
        status: result.status,
        duration: result.duration,
      });
    }
  }
  for (const child of suite.suites ?? []) walk(child, [...path, suite.title]);
};
for (const suite of report.suites ?? []) walk(suite, []);

const lines = [
  `### ${project} ${variant}: ${rows.length}/${expected} runs`,
  "",
  "| # | status | ms |",
  "| --- | --- | --- |",
  ...rows.map((r) => `| ${r.index} | ${r.status} | ${r.duration} |`),
  "",
  `Playwright exit code: ${process.env.PLAYWRIGHT_EXIT ?? "unknown"}`,
];
const text = lines.join("\n");
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);

const failed = rows.filter((r) => r.status !== "passed");
if (rows.length !== expected) {
  console.error(`::error::Expected ${expected} runs, found ${rows.length}`);
}
for (const row of failed) console.error(`::error::${row.title} -> ${row.status}`);
if (failed.length > 0 || rows.length !== expected || process.env.PLAYWRIGHT_EXIT !== "0") {
  process.exit(1);
}
