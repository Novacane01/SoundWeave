import fs from "node:fs";
import path from "node:path";

const SRC_DIR = path.resolve(process.cwd(), "src");
const EXTENSIONS = new Set([".ts", ".tsx", ".css"]);

const RULES = [
  {
    id: "no-backdrop-blur",
    pattern: /backdrop-filter|backdropFilter/g,
    message: "Do not use backdrop-filter / backdropFilter (matte charcoal Listening Booth surfaces only; see DESIGN.md).",
  },
  {
    id: "no-transition-all",
    pattern: /transition\s*:\s*(?:["']\s*)?all\b/gi,
    message: "Do not use `transition: all`; animate explicit composite/color properties (see DESIGN.md).",
  },
  {
    id: "no-legacy-cold-slate",
    pattern: /#080b0f|#0f1520/gi,
    message: "Do not use legacy cold slate hexes (#080b0f / #0f1520); use warm charcoal CSS tokens from index.css.",
  },
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const files = walk(SRC_DIR);
const violations = [];

for (const file of files) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(line)) {
        violations.push({
          file: path.relative(process.cwd(), file),
          line: i + 1,
          rule: rule.id,
          message: rule.message,
        });
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`Design rule check failed with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
  }
  process.exit(1);
}

console.log(`Design rule check passed (${files.length} source files scanned, 0 violations).`);
