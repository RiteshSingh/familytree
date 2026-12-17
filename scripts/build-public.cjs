"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseGedcom } = require("../docs/gedcom.js");

const source = process.argv[2];
if (!source) {
  console.error("Usage: node scripts/build-public.cjs path/to/export.ged");
  process.exit(1);
}

const original = readFileSync(source);
const { people, families } = parseGedcom(original.toString("utf8"));
const ids = new Map(people.map(({ id }, index) => [id, String(index + 1)]));
const publicTree = {
  people: people.map(({ id, name, facts }) => ({ id: ids.get(id), name, facts })),
  families: families.map(({ parents, children, facts }) => ({
    parents: parents.map(id => ids.get(id)).filter(Boolean),
    children: children.map(id => ids.get(id)).filter(Boolean),
    facts
  }))
};
const json = JSON.stringify(publicTree).replace(/</g, "\\u003c");
writeFileSync(join(__dirname, "../docs/family-data.js"), "window.publicFamily = " + json + ";\n");
writeFileSync(join(__dirname, "../docs/rampur-kalan-family-tree.ged"), original);
console.log(`Generated ${people.length} people and ${families.length} families.`);
