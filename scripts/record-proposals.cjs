"use strict";

const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");

const personTags = { name: "NAME", sex: "SEX", email: "EMAIL" };
const eventTags = {
  birthDate: ["BIRT", "DATE"], birthPlace: ["BIRT", "PLAC"],
  deathDate: ["DEAT", "DATE"], deathPlace: ["DEAT", "PLAC"],
  marriageDate: ["MARR", "DATE"], marriagePlace: ["MARR", "PLAC"]
};
const personFields = [...Object.keys(personTags), "birthDate", "birthPlace", "deathDate", "deathPlace"];
const familyFields = ["marriageDate", "marriagePlace"];
const marker = "<!-- rampur-kalan-record-proposal-v1 -->";

function records(text, type) {
  const starts = [...text.matchAll(/^\uFEFF?0 (?:(@[^@\r\n]+@) )?([A-Z0-9_]+)(?=\s|$)/gm)];
  return starts.flatMap((match, index) => {
    if (match[2] !== type) return [];
    return [{ id: match[1], start: match.index, end: starts[index + 1]?.index ?? text.length }];
  });
}

function parts(text) {
  return text.split(/(?<=\n)/).map(line => {
    const match = line.match(/^(\d+) ([A-Z0-9_]+)(?: (.*?))?\r?\n?$/);
    return { line, level: match ? Number(match[1]) : 0, tag: match?.[2], value: match?.[3] || "" };
  });
}

function findField(lines, level, tag, start = 1, end = lines.length) {
  for (let index = start; index < end; index += 1) {
    if (lines[index].level !== level || lines[index].tag !== tag) continue;
    let next = index + 1;
    while (next < end && lines[next].level > level) next += 1;
    return { index, end: next, value: lines[index].value };
  }
  return null;
}

function getFields(block, fields) {
  const lines = parts(block);
  return Object.fromEntries(fields.map(key => {
    const event = eventTags[key];
    if (!event) return [key, findField(lines, 1, personTags[key])?.value || ""];
    const group = findField(lines, 1, event[0]);
    return [key, group ? findField(lines, 2, event[1], group.index + 1, group.end)?.value || "" : ""];
  }));
}

function editFields(block, values, eol) {
  for (const [key, value] of Object.entries(values)) {
    const lines = parts(block);
    const event = eventTags[key];
    const parent = event && findField(lines, 1, event[0]);
    const tag = event ? event[1] : personTags[key];
    const level = event ? 2 : 1;
    const existing = event
      ? parent && findField(lines, level, tag, parent.index + 1, parent.end)
      : findField(lines, level, tag);
    const text = value ? `${level} ${tag} ${value}${eol}` : "";
    if (existing) {
      if (!value && existing.end > existing.index + 1) {
        throw new Error(`Cannot clear ${key} while it has attached data. Review the GEDCOM record directly.`);
      }
      lines[existing.index].line = text;
      if (key === "name" && value) {
        const [given, surname] = value.split("/");
        for (const [subtag, name] of [["GIVN", given.trim()], ["SURN", (surname || "").trim()]]) {
          const subfield = findField(lines, 2, subtag, existing.index + 1, existing.end);
          if (subfield) lines[subfield.index].line = name ? `2 ${subtag} ${name}${eol}` : "";
        }
      }
    } else if (text) {
      if (event && !parent) lines.push({ line: `1 ${event[0]}${eol}` + text });
      else lines.splice(parent?.end ?? lines.length, 0, { line: text });
    }
    block = lines.map(line => line.line).join("");
  }
  return block;
}

function revision(block) {
  return createHash("sha256").update(block.replace(/\r\n/g, "\n")).digest("hex");
}

function editorData(text, type, fields) {
  return records(text, type).map(({ start, end }) => {
    const block = text.slice(start, end);
    return { fields: getFields(block, fields), revision: revision(block) };
  });
}

function applyProposal(text, proposal, issueNumber) {
  const { kind, id, expected, values, note, family, role } = proposal;
  if (!["add", "edit", "family"].includes(kind)) throw new Error("Unknown proposal type.");
  const allowed = kind === "family" ? familyFields : personFields;
  const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      Object.entries(values).some(([key, value]) => !allowed.includes(key) ||
        typeof value !== "string" || value.length > 160 || /[\r\n]/.test(value) || controls.test(value) ||
        (key === "sex" && !["", "F", "M", "U", "X"].includes(value))) ||
      typeof note !== "string" || note.length > 1500 || controls.test(note)) {
    throw new Error("Proposal contains invalid fields.");
  }
  if (!Object.keys(values).length && !note.trim() && !family) throw new Error("Proposal is empty.");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const get = (type, key) => /^[1-9]\d*$/.test(key) ? records(text, type)[Number(key) - 1] : null;
  let nextText = text;
  let personRef;
  const fieldText = note.trim().split(/\r\n|\n|\r/).flatMap((line, index) => {
    const chunks = line.match(/[\s\S]{1,55}/gu) || [""];
    return chunks.map((chunk, part) => `${part ? "2 CONC" : index ? "2 CONT" : "1 NOTE"} ${chunk.replace(/@/g, "@@")}${eol}`);
  }).join("");
  const appendNote = note.trim() ? fieldText : "";

  if (kind === "add") {
    if (!values.name?.trim()) throw new Error("A new person needs a name.");
    if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw new Error("The proposal needs a GitHub issue number.");
    personRef = "@PROPOSAL" + issueNumber + "@";
    if (records(text, "INDI").some(record => record.id === personRef)) throw new Error("This proposal was already merged.");
    const trailer = text.search(/^0 TRLR\b/m);
    if (trailer < 0) throw new Error("GEDCOM trailer is missing.");
    const block = editFields(`0 ${personRef} INDI${eol}`, values, eol) + appendNote;
    nextText = text.slice(0, trailer) + block + text.slice(trailer);
  } else {
    const target = get(kind === "family" ? "FAM" : "INDI", id);
    if (!target) throw new Error("The proposed record no longer exists.");
    const block = text.slice(target.start, target.end);
    if (revision(block) !== expected) throw new Error("This record changed. Ask for a fresh proposal from the current tree.");
    const updated = editFields(block, values, eol) + appendNote;
    nextText = text.slice(0, target.start) + updated + text.slice(target.end);
    if (kind === "edit") personRef = target.id;
  }

  if (family) {
    if (kind !== "add" || role !== "child") throw new Error("A new person can be linked as a child of an existing family.");
    const target = get("FAM", family.id);
    if (!target || revision(text.slice(target.start, target.end)) !== family.expected) {
      throw new Error("The selected family changed. Ask for a fresh proposal.");
    }
    const record = records(nextText, "INDI").at(-1);
    nextText = nextText.slice(0, record.end) + `1 FAMC ${target.id}${eol}` + nextText.slice(record.end);
    const updatedFamily = records(nextText, "FAM")[Number(family.id) - 1];
    nextText = nextText.slice(0, updatedFamily.end) + `1 CHIL ${personRef}${eol}` + nextText.slice(updatedFamily.end);
  }
  return nextText;
}

if (require.main === module) {
  const [gedcomPath, issuePath] = process.argv.slice(2);
  const issue = JSON.parse(readFileSync(issuePath, "utf8"));
  const body = issue.body?.replace(/\r\n/g, "\n");
  const payload = body?.includes(marker) && body.match(/^\x60{3}json\n([^]*?)\n\x60{3}[ \t]*$/m);
  if (issue.state !== "open" || issue.pull_request || !payload || payload[1].length > 12000) {
    throw new Error("Choose an open issue submitted from the family tree proposal form.");
  }
  const original = readFileSync(gedcomPath, "utf8");
  const updated = applyProposal(original, JSON.parse(payload[1]), issue.number);
  if (updated === original) throw new Error("This proposal has no changes.");
  require("../docs/gedcom.js").parseGedcom(updated);
  writeFileSync(gedcomPath, updated);
}

module.exports = { applyProposal, editorData, personFields, familyFields };
