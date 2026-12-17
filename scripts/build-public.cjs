"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseGedcom } = require("../docs/gedcom.js");
const { editorData, personFields, familyFields } = require("./record-proposals.cjs");

const source = process.argv[2];
if (!source) {
  console.error("Usage: node scripts/build-public.cjs path/to/export.ged");
  process.exit(1);
}

const original = readFileSync(source);
const text = original.toString("utf8");
const { people, families } = parseGedcom(text);
const personEdits = editorData(text, "INDI", personFields);
const familyEdits = editorData(text, "FAM", familyFields);
const ids = new Map(people.map(({ id }, index) => [id, String(index + 1)]));
const publicTree = {
  people: people.map(({ id, name, facts }, index) => ({ id: ids.get(id), name, facts, editor: personEdits[index] })),
  families: families.map(({ parents, children, facts }, index) => ({
    id: String(index + 1),
    parents: parents.map(id => ids.get(id)).filter(Boolean),
    children: children.map(id => ids.get(id)).filter(Boolean),
    facts,
    editor: {
      ...familyEdits[index],
      slots: {
        HUSB: ids.get(familyEdits[index].slots.HUSB) || "",
        WIFE: ids.get(familyEdits[index].slots.WIFE) || ""
      }
    }
  }))
};
const json = JSON.stringify(publicTree).replace(/</g, "\\u003c");
writeFileSync(join(__dirname, "../docs/family-data.js"), "window.publicFamily = " + json + ";\n");
writeFileSync(join(__dirname, "../docs/rampur-kalan-family-tree.ged"), original);
console.log(`Generated ${people.length} people and ${families.length} families.`);
