"use strict";

const eventLabels = new Map([
  ["BIRT", "Birth"], ["DEAT", "Death"], ["BURI", "Burial"],
  ["CHR", "Christening"], ["BAPM", "Baptism"], ["RESI", "Residence"],
  ["OCCU", "Occupation"], ["IMMI", "Immigration"], ["EMIG", "Emigration"],
  ["MARR", "Marriage"], ["DIV", "Divorce"], ["EVEN", "Event"]
]);
const detailLabels = new Map([
  ...eventLabels, ["NOTE", "Note"], ["SEX", "Sex"], ["EMAIL", "Email"], ["SOUR", "Source"]
]);

function parseGedcomRecords(text) {
  const roots = [];
  const path = [];
  for (const [line, textLine] of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).entries()) {
    const match = textLine.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?([\w]+)(?:\s(.*))?$/);
    if (!match) continue;
    const [, levelText, id, tag, value = ""] = match;
    const level = Number(levelText);
    if (level > path.length) continue;
    const node = { id, tag, value, line, level, children: [] };
    if (level === 0) roots.push(node);
    else path[level - 1].children.push(node);
    path.length = level;
    path.push(node);
  }
  return roots;
}

function valueOf(node) {
  if (!node) return "";
  let value = node.value;
  for (const entry of node.children) {
    if (entry.tag === "CONC") value += valueOf(entry);
    if (entry.tag === "CONT") value += "\n" + valueOf(entry);
  }
  return value;
}

function parseGedcom(text) {
  const roots = parseGedcomRecords(text);
  const child = (node, tag) => node.children.find(entry => entry.tag === tag);
  const field = (node, tag) => valueOf(child(node, tag)).trim();
  const notes = new Map(roots.filter(node => node.tag === "NOTE").map(node => [node.id, valueOf(node)]));
  const sources = new Map(roots.filter(node => node.tag === "SOUR").map(node => [
    node.id, ["AUTH", "TITL", "PUBL", "TEXT"].map(tag => field(node, tag)).filter(Boolean).join("\n")
  ]));
  const sexLabels = { F: "Female", M: "Male", U: "Unknown", X: "Intersex" };

  function fact(entry) {
    const rawValue = valueOf(entry).trim();
    const description = notes.get(rawValue) || sources.get(rawValue) ||
      (entry.tag === "SEX" ? sexLabels[rawValue] || rawValue : rawValue === "Y" ? "" : rawValue);
    const displayDescription = entry.tag === "NOTE" ? description.replace(/@@/g, "@") : description;
    const attached = entry.children.filter(item => item.tag === "NOTE" || item.tag === "SOUR")
      .map(item => {
        const detail = fact(item).value;
        return item.tag === "SOUR" ? "Source · " + detail : detail;
      });
    return {
      label: field(entry, "TYPE") || detailLabels.get(entry.tag),
      value: [field(entry, "DATE"), field(entry, "PLAC"), displayDescription, ...attached]
        .filter(Boolean).join("\n") || "Recorded"
    };
  }

  const factsFor = node => node.children.filter(entry => detailLabels.has(entry.tag)).map(entry => ({
    ...fact(entry), ref: String(entry.line - node.line)
  }));
  const people = [];
  const families = [];
  for (const root of roots) {
    if (!root.id) continue;
    if (root.tag === "INDI") {
      const nameRecord = child(root, "NAME");
      const name = valueOf(nameRecord).replace(/\//g, " ").replace(/\s+/g, " ").trim() ||
        (nameRecord && ["GIVN", "SURN", "NSFX"].map(tag => field(nameRecord, tag)).filter(Boolean).join(" ")) ||
        "";
      const facts = factsFor(root);
      for (const entry of root.children.filter(entry => entry.tag === "NAME")) {
        if (entry !== nameRecord) facts.push({
          label: "Alternate name",
          value: valueOf(entry).replace(/\//g, " ").replace(/\s+/g, " ").trim(),
          ref: String(entry.line - root.line)
        });
        const suffix = child(entry, "NSFX");
        const suffixText = valueOf(suffix).trim();
        if (suffixText && !name.endsWith(suffixText)) {
          facts.push({ label: "Name suffix", value: suffixText, ref: String(suffix.line - root.line) });
        }
      }
      people.push({ id: root.id, name, facts });
    }
    if (root.tag === "FAM") {
      const links = tags => [...new Set(root.children.filter(entry => tags.includes(entry.tag))
        .map(entry => valueOf(entry).trim()).filter(Boolean))];
      families.push({ parents: links(["HUSB", "WIFE"]), children: links(["CHIL"]), facts: factsFor(root) });
    }
  }
  if (people.length === 0) throw new Error("This file has no GEDCOM person records.");
  return { people, families };
}

if (typeof module !== "undefined") module.exports = { parseGedcom, parseGedcomRecords, valueOf, eventLabels };
