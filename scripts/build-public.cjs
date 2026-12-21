"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseGedcom } = require("../docs/gedcom.js");
const { editorData, personFields, familyFields } = require("./record-proposals.cjs");
const { names: hindiNames, text: hindiText } = require("./hindi-translations.json");

const hindiMonths = new Map(Object.entries({
  january: "जनवरी", february: "फ़रवरी", march: "मार्च", april: "अप्रैल",
  may: "मई", june: "जून", july: "जुलाई", august: "अगस्त",
  september: "सितंबर", october: "अक्टूबर", november: "नवंबर", december: "दिसंबर"
}).flatMap(([month, hindi]) => [[month, hindi], [month.slice(0, 3), hindi]]));
hindiMonths.set("sept", "सितंबर");

function hindiLine(line) {
  if (Object.hasOwn(hindiText, line)) return hindiText[line];
  if (line.startsWith("Source · ")) return "स्रोत · " + hindiLine(line.slice("Source · ".length));
  const date = line.match(/^(?:(\d{1,2} +)?([a-z]{3,9}) +)?(\d{3,4})$/i);
  if (!date) return line;
  const [, day = "", month = "", year] = date;
  const monthHi = hindiMonths.get(month.toLowerCase());
  if (month && !monthHi) return line;
  return (day + (monthHi ? monthHi + " " : "") + year).replace(/\d/g, digit => "०१२३४५६७८९"[digit]);
}

const source = process.argv[2];
if (!source) {
  console.error("Usage: node scripts/build-public.cjs path/to/export.ged");
  process.exit(1);
}

const original = readFileSync(source);
const text = original.toString("utf8");
const { people, families } = parseGedcom(text);
const personEdits = editorData(text, "INDI", personFields, true);
const familyEdits = editorData(text, "FAM", familyFields, true);
const ids = new Map(people.map(({ id }, index) => [id, String(index + 1)]));

function publicFacts(facts, editors) {
  return facts.map(({ ref, ...fact }) => {
    const { label, value } = fact;
    const labelHi = Object.hasOwn(hindiText, label) ? hindiText[label] : undefined;
    const valueHi = Object.hasOwn(hindiNames, value) ? hindiNames[value] : value.split("\n").map(hindiLine).join("\n");
    return {
      ...fact, labelHi, valueHi: valueHi !== value ? valueHi : undefined,
      ...(editors[ref] && { editor: { ref, fields: editors[ref] } })
    };
  });
}

const publicTree = {
  people: people.map(({ id, name, facts }, index) => {
    const { facts: editors, ...editor } = personEdits[index];
    const nameHi = Object.hasOwn(hindiNames, name) ? hindiNames[name] : undefined;
    return { id: ids.get(id), name, nameHi, facts: publicFacts(facts, editors), editor };
  }),
  families: families.map(({ parents, children, facts }, index) => {
    const { facts: editors, slots, ...editor } = familyEdits[index];
    return {
      id: String(index + 1),
      parents: parents.map(id => ids.get(id)).filter(Boolean),
      children: children.map(id => ids.get(id)).filter(Boolean),
      facts: publicFacts(facts, editors),
      editor: {
        ...editor,
        slots: { HUSB: ids.get(slots.HUSB) || "", WIFE: ids.get(slots.WIFE) || "" }
      }
    };
  })
};
const json = JSON.stringify(publicTree).replace(/</g, "\\u003c");
writeFileSync(join(__dirname, "../docs/family-data.js"), "window.publicFamily = " + json + ";\n");
writeFileSync(join(__dirname, "../docs/rampur-kalan-family-tree.ged"), original);
console.log(`Generated ${people.length} people and ${families.length} families.`);
