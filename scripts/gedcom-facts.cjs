"use strict";

const { parseGedcomRecords, valueOf, eventLabels } = require("../docs/gedcom.js");

const pointer = /^@[^@]+@$/;
const continuations = new Set(["CONC", "CONT"]);

function fieldsFor(entry) {
  const fields = new Map();

  function add(key, label, node, parent, tag, input = "text") {
    const raw = valueOf(node);
    const value = input === "note" ? raw.replace(/@@/g, "@") : raw;
    fields.set(key, { label, value, input, node, parent, tag });
  }

  function details(node, key, label) {
    const notes = node.children.filter(child => child.tag === "NOTE" && !pointer.test(child.value.trim()));
    if (!notes.length) add(key, label, null, node, "NOTE", "note");
    notes.forEach((note, index) => add(key + index, notes.length > 1 ? label + " " + (index + 1) : label, note, node, "NOTE", "note"));
  }

  function citation(source, prefix) {
    if (source.value && !pointer.test(source.value.trim())) {
      add(prefix + "text", "Source citation", source, null, "SOUR");
    }
    details(source, prefix + "note", "Source note");
  }

  if (eventLabels.has(entry.tag)) {
    const child = tag => entry.children.find(item => item.tag === tag);
    if (entry.tag === "EVEN") add("type", "Event type", child("TYPE"), entry, "TYPE");
    add("date", "Date", child("DATE"), entry, "DATE");
    add("place", "Place", child("PLAC"), entry, "PLAC");
    if (entry.value && entry.value !== "Y" && entry.value !== "N") add("detail", "Description", entry, null, entry.tag);
    details(entry, "note", "Note");
    entry.children.filter(item => item.tag === "SOUR").forEach((source, index) => citation(source, "source" + index));
  } else if (entry.tag === "SOUR") {
    citation(entry, "source");
  } else if (entry.tag === "NOTE" && !pointer.test(entry.value.trim())) {
    add("value", "Note", entry, null, entry.tag, "note");
  } else if (entry.tag === "NAME") {
    add("value", "Name", entry, null, entry.tag, "name");
  } else if (entry.tag === "NSFX") {
    add("value", "Name suffix", entry, null, entry.tag);
  } else if (entry.tag === "SEX") {
    add("value", "Sex", entry, null, entry.tag, "sex");
  } else if (entry.tag === "EMAIL") {
    add("value", "Email", entry, null, entry.tag);
  }
  return fields;
}

function entriesIn(block) {
  const [root] = parseGedcomRecords(block);
  return root.children.flatMap(entry => entry.tag === "NAME"
    ? [entry, ...entry.children.filter(child => child.tag === "NSFX")]
    : [entry]);
}

function factEditors(block) {
  return Object.fromEntries(entriesIn(block).flatMap(entry => {
    const fields = [...fieldsFor(entry)].map(([key, { label, value, input }]) => ({ key, label, value, input }));
    return fields.length ? [[String(entry.line), fields]] : [];
  }));
}

function editFacts(block, changes, eol) {
  const entries = new Map(entriesIn(block).map(entry => [String(entry.line), entry]));
  const lines = block.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g).filter(Boolean);
  const insertions = new Map();
  const proposed = new Map();

  function removeContinuation(node) {
    lines[node.line] = "";
    node.children.forEach(removeContinuation);
  }

  function write(field, value, entry) {
    const { node, tag, parent, input } = field;
    const level = node?.level ?? parent.level + 1;
    const remaining = node?.children.filter(child => !continuations.has(child.tag));
    let replacement = "";
    if (value || remaining?.length || (node === entry && eventLabels.has(entry.tag))) {
      const blocks = input === "note" ? value.replace(/@/g, "@@").split(/\r\n|\r|\n/) : [value];
      replacement = blocks.flatMap((line, index) => {
        const chunks = input === "note" ? line.match(/[\s\S]{1,55}/gu) || [""] : [line];
        return chunks.map((chunk, part) => {
          const prefix = part ? `${level + 1} CONC` : index ? `${level + 1} CONT` : `${level} ${tag}`;
          return prefix + (chunk ? " " + chunk : "") + eol;
        });
      }).join("");
    }
    if (node) {
      lines[node.line] = replacement;
      node.children.filter(child => continuations.has(child.tag)).forEach(removeContinuation);
    } else if (replacement) {
      insertions.set(parent.line, (insertions.get(parent.line) || "") + replacement);
    }
  }

  for (const { ref, values } of changes) {
    const entry = entries.get(ref);
    const fields = entry && fieldsFor(entry);
    if (!fields?.size || !Object.keys(values).length) throw new Error("Choose an editable detail with at least one change.");
    for (const [key, value] of Object.entries(values)) {
      const field = fields.get(key);
      if (!field || typeof value !== "string" || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ||
          (field.input === "note" ? value.length > 1500 : /[\r\n]/.test(value) || Buffer.byteLength(value) > 240) ||
          (field.input === "sex" && !["", "F", "M", "U", "X"].includes(value))) {
        throw new Error("This detail contains an unsupported field or value.");
      }
      const fieldRef = `${ref}/${key}`;
      if (proposed.has(fieldRef)) {
        if (proposed.get(fieldRef) !== value) throw new Error("Two changes propose different values for the same detail.");
        continue;
      }
      proposed.set(fieldRef, value);
      if (value === field.value) continue;
      write(field, value, entry);
      if (field.input === "name") {
        const [given, surname] = value.split("/");
        for (const [tag, part] of [["GIVN", given.trim()], ["SURN", (surname || "").trim()]]) {
          const node = field.node.children.find(child => child.tag === tag);
          if (node) write({ node, tag, input: "text" }, part, entry);
        }
      }
    }
  }
  return lines.map((line, index) => line + (insertions.get(index) || "")).join("");
}

module.exports = { factEditors, editFacts };
