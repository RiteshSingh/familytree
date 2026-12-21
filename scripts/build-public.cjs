"use strict";

const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseGedcom, displayName } = require("../docs/gedcom.js");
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
  const date = line.match(/^(?:(\d{1,2} +)?([a-z]{3,9}) +)?(\d{3,4})$/i);
  if (!date) return line;
  const [, day = "", month = "", year] = date;
  const monthHi = hindiMonths.get(month.toLowerCase());
  if (month && !monthHi) return line;
  return (day + (monthHi ? monthHi + " " : "") + year).replace(/\d/g, digit => "०१२३४५६७८९"[digit]);
}

function translate(value) {
  return Object.hasOwn(hindiNames, value) ? hindiNames[value] : value.split("\n").map(hindiLine).join("\n");
}

function translationFor(value) {
  const hindi = translate(value);
  return hindi === value ? "" : hindi;
}

const source = process.argv[2];
if (!source) {
  console.error("Usage: node scripts/build-public.cjs path/to/export.ged");
  process.exit(1);
}

const original = readFileSync(source);
const text = original.toString("utf8");
const { people, families } = parseGedcom(text, translate);
const personEdits = editorData(text, "INDI", personFields, true);
const familyEdits = editorData(text, "FAM", familyFields, true);
const ids = new Map(people.map(({ id }, index) => [id, String(index + 1)]));

function publicFacts(facts, editors) {
  return facts.map(({ ref, ...fact }) => {
    const { label, value } = fact;
    const labelHi = fact.labelHi ?? translationFor(label);
    const valueHi = fact.valueHi ?? translationFor(value);
    const fields = editors[ref]?.map(field => {
      if (field.input === "sex" || label === "Email") return field;
      const english = field.input === "name" ? displayName(field.value) : field.value;
      return { ...field, valueHi: field.valueHi ?? translationFor(english) };
    });
    return {
      ...fact, labelHi: labelHi && labelHi !== label ? labelHi : undefined,
      valueHi: valueHi && valueHi !== value ? valueHi : undefined,
      ...(fields && { editor: { ref, fields } })
    };
  });
}

function localizeEditor(fields, keys, nameHi) {
  const localized = { ...fields };
  for (const key of keys) {
    if (key === "sex" || key === "email") continue;
    localized[key + "Hi"] = fields[key + "Hi"] ?? (key === "name" ? nameHi : translationFor(fields[key]));
  }
  return localized;
}

const publicTree = {
  people: people.map(({ id, name, nameHi, facts }, index) => {
    const { facts: editors, ...editor } = personEdits[index];
    const hindi = nameHi ?? translationFor(name);
    return {
      id: ids.get(id), name, nameHi: hindi || undefined, facts: publicFacts(facts, editors),
      editor: { ...editor, fields: localizeEditor(editor.fields, personFields, hindi) }
    };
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
        fields: localizeEditor(editor.fields, familyFields),
        slots: { HUSB: ids.get(slots.HUSB) || "", WIFE: ids.get(slots.WIFE) || "" }
      }
    };
  })
};
const json = JSON.stringify(publicTree).replace(/</g, "\\u003c");
writeFileSync(join(__dirname, "../docs/family-data.js"), "window.publicFamily = " + json + ";\n");
writeFileSync(join(__dirname, "../docs/rampur-kalan-family-tree.ged"), original);
console.log(`Generated ${people.length} people and ${families.length} families.`);
