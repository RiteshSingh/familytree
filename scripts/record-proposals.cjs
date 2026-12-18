"use strict";

const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { factEditors, editFact } = require("./gedcom-facts.cjs");

const personTags = { name: "NAME", sex: "SEX", email: "EMAIL" };
const eventTags = {
  birthDate: ["BIRT", "DATE"], birthPlace: ["BIRT", "PLAC"],
  deathDate: ["DEAT", "DATE"], deathPlace: ["DEAT", "PLAC"],
  marriageDate: ["MARR", "DATE"], marriagePlace: ["MARR", "PLAC"]
};
const personFields = [...Object.keys(personTags), "birthDate", "birthPlace", "deathDate", "deathPlace"];
const familyFields = ["marriageDate", "marriagePlace"];
const marker = "<!-- rampur-kalan-record-proposal-v1 -->";
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const recordIndex = id => /^[1-9]\d*$/.test(id) ? Number(id) - 1 : -1;
const validField = value => typeof value === "string" && value.length <= 160 && !/[\r\n]/.test(value) && !controls.test(value);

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

function editorData(text, type, fields, includeFacts = false) {
  return records(text, type).map(({ start, end }) => {
    const block = text.slice(start, end);
    const editor = { fields: getFields(block, fields), revision: revision(block) };
    if (type === "FAM") editor.slots = household(block);
    if (includeFacts) editor.facts = factEditors(block);
    return editor;
  });
}

function household(block) {
  const links = { HUSB: "", WIFE: "", CHIL: [] };
  for (const { level, tag, value } of parts(block)) {
    if (level !== 1) continue;
    if (tag === "CHIL") links.CHIL.push(value);
    if (tag === "HUSB" || tag === "WIFE") links[tag] = value;
  }
  return links;
}

function addLine(text, type, ref, line, eol) {
  const target = records(text, type).find(record => record.id === ref);
  if (!target) throw new Error("A linked record was not found.");
  const existing = text.slice(target.start, target.end).split(/\r?\n/);
  return existing.includes(line) ? text : text.slice(0, target.end) + line + eol + text.slice(target.end);
}

function appendRecord(text, block) {
  const trailer = text.search(/^0 TRLR\b/m);
  if (trailer < 0) throw new Error("GEDCOM trailer is missing.");
  return text.slice(0, trailer) + block + text.slice(trailer);
}

function verifyAcyclic(text) {
  const { people, families } = require("../docs/gedcom.js").parseGedcom(text);
  const pending = new Map(people.map(person => [person.id, 0]));
  const children = new Map(people.map(person => [person.id, []]));
  for (const household of families) for (const parent of household.parents) {
    for (const child of household.children) {
      if (!children.has(parent) || !pending.has(child)) continue;
      children.get(parent).push(child);
      pending.set(child, pending.get(child) + 1);
    }
  }
  const ready = [...pending.keys()].filter(id => pending.get(id) === 0);
  for (const id of ready) for (const child of children.get(id)) {
    const count = pending.get(child) - 1;
    pending.set(child, count);
    if (!count) ready.push(child);
  }
  if (ready.length !== people.length) throw new Error("This relationship would create a loop in the family tree.");
}

function addParents(text, { id, expected, mother, father, family }, issueNumber, eol) {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw new Error("The proposal needs a GitHub issue number.");
  const people = records(text, "INDI");
  const subject = people[recordIndex(id)];
  if (!subject || revision(text.slice(subject.start, subject.end)) !== expected) {
    throw new Error("This person changed. Ask for a fresh proposal.");
  }
  const parents = [
    { choice: mother, role: "mother", slot: "WIFE", sex: "F" },
    { choice: father, role: "father", slot: "HUSB", sex: "M" }
  ].map(({ choice, role, slot, sex }) => {
    if (typeof choice?.id === "string" && choice.name === undefined) {
      const record = people[recordIndex(choice.id)];
      if (!record || record.id === subject.id) throw new Error(`Select a different person for the ${role}.`);
      return { ref: record.id, slot };
    }
    if (choice?.id !== undefined || !validField(choice?.name) || !choice.name.trim()) {
      throw new Error(`Enter a name for the new ${role}.`);
    }
    const ref = `@PROPOSAL${issueNumber}${role.toUpperCase()}@`;
    if (people.some(record => record.id === ref)) throw new Error("This proposal was already merged.");
    return { ref, slot, values: { name: choice.name.trim(), sex } };
  });
  const [motherRef, fatherRef] = parents.map(parent => parent.ref);
  if (motherRef === fatherRef) throw new Error("Select a different person for each parent.");

  const households = records(text, "FAM").map(record => ({
    ...record, slots: household(text.slice(record.start, record.end))
  }));
  const target = family && households[recordIndex(family.id)];
  if (family && (!target || revision(text.slice(target.start, target.end)) !== family.expected)) {
    throw new Error("This household changed. Ask for a fresh proposal.");
  }
  const hasPair = ({ slots }) => slots.WIFE === motherRef && slots.HUSB === fatherRef;
  const hasChild = ({ slots }) => slots.CHIL.includes(subject.id);
  const acceptsParents = record => {
    const { WIFE, HUSB } = record.slots;
    return hasPair(record) || (hasChild(record) && (WIFE || HUSB) && (!WIFE || WIFE === motherRef) && (!HUSB || HUSB === fatherRef));
  };
  if (target && !acceptsParents(target)) throw new Error("The selected family does not match these parents.");
  if (target && hasPair(target) && hasChild(target)) throw new Error("These parents are already linked to this person in that family.");
  if (!target && households.some(acceptsParents)) throw new Error("Use the existing family. Ask for a fresh proposal.");
  const alreadyPartners = target && hasPair(target);
  const addedParents = parents.filter(({ ref, slot }) => !target || !hasChild(target) || target.slots[slot] !== ref);
  for (const record of households) {
    if (record === target) continue;
    const existingParents = [record.slots.WIFE, record.slots.HUSB];
    if (!alreadyPartners && existingParents.includes(motherRef) && existingParents.includes(fatherRef)) {
      throw new Error("These parents are already partners in another family.");
    }
    if (hasChild(record) && addedParents.some(({ ref }) => existingParents.includes(ref))) {
      throw new Error("A selected parent is already linked to this person in another family.");
    }
  }

  const familyRef = target?.id || `@PROPOSALF${issueNumber}@`;
  if (!target && households.some(record => record.id === familyRef)) throw new Error("This proposal was already merged.");
  let result = text;
  if (!target) {
    const block = `0 ${familyRef} FAM${eol}`;
    result = appendRecord(result, block);
  }
  for (const { ref, slot, values } of parents) {
    if (values) result = appendRecord(result, editFields(`0 ${ref} INDI${eol}`, values, eol));
    result = addLine(result, "FAM", familyRef, `1 ${slot} ${ref}`, eol);
    result = addLine(result, "INDI", ref, `1 FAMS ${familyRef}`, eol);
  }
  result = addLine(result, "FAM", familyRef, `1 CHIL ${subject.id}`, eol);
  result = addLine(result, "INDI", subject.id, `1 FAMC ${familyRef}`, eol);
  verifyAcyclic(result);
  return result;
}

function addRelationship(text, proposal, issueNumber, eol) {
  const { id, expected, relationship, relativeId, family, values, note } = proposal;
  if (!["mother", "father", "partner", "child", "sibling"].includes(relationship)) throw new Error("Unknown relationship.");
  if (relationship === "sibling" && !family) throw new Error("Choose the family that the siblings share.");
  const people = records(text, "INDI");
  const subject = people[recordIndex(id)];
  if (!subject || revision(text.slice(subject.start, subject.end)) !== expected) {
    throw new Error("This person changed. Ask for a fresh proposal.");
  }
  const relative = relativeId && people[recordIndex(relativeId)];
  if ((relativeId && !relative) || relative?.id === subject.id) throw new Error("Select a different person.");
  if (relative && (Object.keys(values).length || note)) throw new Error("Existing people must be edited separately.");
  const byParent = relationship === "child" || relationship === "partner";
  const target = family && records(text, "FAM")[recordIndex(family.id)];
  if (family && (!target || revision(text.slice(target.start, target.end)) !== family.expected)) {
    throw new Error("This household changed. Ask for a fresh proposal.");
  }
  const slots = target ? household(text.slice(target.start, target.end)) : { HUSB: "", WIFE: "", CHIL: [] };
  const member = slots.HUSB === subject.id ? "HUSB" : slots.WIFE === subject.id ? "WIFE" : "";
  if (target && (byParent ? !member : !slots.CHIL.includes(subject.id))) {
    throw new Error("The selected household does not match this person's role.");
  }
  const sex = getFields(text.slice(subject.start, subject.end), ["sex"]).sex;
  const subjectSlot = member || (byParent ? (sex === "F" ? "WIFE" : "HUSB") : "CHIL");
  const otherSlot = {
    mother: "WIFE", father: "HUSB", partner: subjectSlot === "WIFE" ? "HUSB" : "WIFE", child: "CHIL", sibling: "CHIL"
  }[relationship];
  if (otherSlot !== "CHIL" && slots[otherSlot]) throw new Error("That family role is already filled.");
  const relativeRef = relative?.id || "@PROPOSAL" + issueNumber + "@";
  if ([slots.HUSB, slots.WIFE, ...slots.CHIL].includes(relativeRef)) throw new Error("That person is already in this household.");
  if (relative) {
    const alreadyLinked = records(text, "FAM").some(({ start, end }) => {
      const existing = household(text.slice(start, end));
      const parents = [existing.HUSB, existing.WIFE];
      if (relationship === "partner") return parents.includes(subject.id) && parents.includes(relativeRef);
      if (relationship === "child") return parents.includes(subject.id) && existing.CHIL.includes(relativeRef);
      if (relationship === "sibling") return existing.CHIL.includes(subject.id) && existing.CHIL.includes(relativeRef);
      return existing.CHIL.includes(subject.id) && existing[otherSlot] === relativeRef;
    });
    if (alreadyLinked) throw new Error("This relationship is already recorded.");
  }
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw new Error("The proposal needs a GitHub issue number.");
  const familyRef = target?.id || "@PROPOSALF" + issueNumber + "@";
  if (!target && records(text, "FAM").some(record => record.id === familyRef)) throw new Error("This proposal was already merged.");
  let result = relative ? text : applyProposal(text, { kind: "add", values, note }, issueNumber);
  if (target) {
    result = addLine(result, "FAM", familyRef, `1 ${otherSlot} ${relativeRef}`, eol);
  } else {
    const block = [`0 ${familyRef} FAM`, `1 ${subjectSlot} ${subject.id}`, `1 ${otherSlot} ${relativeRef}`, ""].join(eol);
    result = appendRecord(result, block);
    result = addLine(result, "INDI", subject.id, `1 ${byParent ? "FAMS" : "FAMC"} ${familyRef}`, eol);
  }
  result = addLine(result, "INDI", relativeRef, `1 ${otherSlot === "CHIL" ? "FAMC" : "FAMS"} ${familyRef}`, eol);
  verifyAcyclic(result);
  return result;
}

function applyProposal(text, proposal, issueNumber) {
  const { kind, id, expected, values, note, family, role } = proposal;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  if (kind === "parents") return addParents(text, proposal, issueNumber, eol);
  if (kind === "fact") {
    const { recordType, ref } = proposal;
    if (!["person", "family"].includes(recordType) || !/^[1-9]\d*$/.test(id) || typeof ref !== "string" ||
        !values || typeof values !== "object" || Array.isArray(values)) throw new Error("Invalid detail proposal.");
    const target = records(text, recordType === "family" ? "FAM" : "INDI")[Number(id) - 1];
    if (!target) throw new Error("The proposed record no longer exists.");
    const block = text.slice(target.start, target.end);
    if (revision(block) !== expected) throw new Error("This record changed. Ask for a fresh proposal from the current tree.");
    return text.slice(0, target.start) + editFact(block, ref, values, eol) + text.slice(target.end);
  }
  if (!["add", "edit", "family", "relationship"].includes(kind)) throw new Error("Unknown proposal type.");
  const allowed = kind === "family" ? familyFields : personFields;
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      Object.entries(values).some(([key, value]) => !allowed.includes(key) || !validField(value) ||
        (key === "sex" && !["", "F", "M", "U", "X"].includes(value))) ||
      typeof note !== "string" || note.length > 1500 || controls.test(note)) {
    throw new Error("Proposal contains invalid fields.");
  }
  if (kind === "relationship") return addRelationship(text, proposal, issueNumber, eol);
  if (!Object.keys(values).length && !note.trim() && !family) throw new Error("Proposal is empty.");
  const get = (type, key) => records(text, type)[recordIndex(key)];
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
    const block = editFields(`0 ${personRef} INDI${eol}`, values, eol) + appendNote;
    nextText = appendRecord(text, block);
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
