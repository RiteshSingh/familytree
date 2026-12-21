"use strict";

const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { factEditors, editFacts, hindiLines, hindiField, baseField } = require("./gedcom-facts.cjs");
const { parseGedcom, parseGedcomRecords, hindiOf } = require("../docs/gedcom.js");
const { personFields: personLabels, familyFields: familyLabels, editableFields, pairedFields,
  compareFields, summaryLines } = require("../docs/proposal-comparisons.js");

const personTags = { name: "NAME", sex: "SEX", email: "EMAIL" };
const eventTags = {
  birthDate: ["BIRT", "DATE"], birthPlace: ["BIRT", "PLAC"],
  deathDate: ["DEAT", "DATE"], deathPlace: ["DEAT", "PLAC"],
  marriageDate: ["MARR", "DATE"], marriagePlace: ["MARR", "PLAC"]
};
const personFields = [...Object.keys(personTags), "birthDate", "birthPlace", "deathDate", "deathPlace"];
const personDetailFields = personFields.filter(key => key !== "name");
const familyFields = ["marriageDate", "marriagePlace"];
const marker = "<!-- rampur-kalan-record-proposal-v1 -->";
const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const recordIndex = id => /^[1-9]\d*$/.test(id) ? Number(id) - 1 : -1;
const validField = value => typeof value === "string" && value.length <= 160 && !/[\r\n]/.test(value) && !controls.test(value);
const validNote = note => typeof note === "string" && note.length <= 1500 && !controls.test(note);
const oppositeSlot = slot => slot === "WIFE" ? "HUSB" : "WIFE";

function validFields(values, allowed) {
  return values && typeof values === "object" && !Array.isArray(values) && Object.entries(values).every(([key, value]) =>
    allowed.includes(baseField(key)) && validField(value) &&
    (key !== "sex" || ["", "F", "M", "U", "X"].includes(value)) && key !== "sexHi" && key !== "emailHi");
}

function noteLines(note, eol, noteHi = "") {
  if (noteHi.trim() && !note.trim()) throw new Error("Enter the English note alongside its Hindi translation.");
  if (!note.trim()) return "";
  const english = note.trim().split(/\r\n|\n|\r/).flatMap((line, index) => {
    const chunks = line.match(/[\s\S]{1,55}/gu) || [""];
    return chunks.map((chunk, part) => `${part ? "2 CONC" : index ? "2 CONT" : "1 NOTE"} ${chunk.replace(/@/g, "@@")}${eol}`);
  }).join("");
  return english + (noteHi.trim() ? hindiLines(noteHi.trim(), 2, eol) : "");
}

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
  const root = fields.some(hindiField) ? parseGedcomRecords(block)[0] : undefined;
  const child = (parent, tag) => parent?.children.find(node => node.tag === tag);
  return Object.fromEntries(fields.map(key => {
    if (hindiField(key)) {
      const base = baseField(key);
      const event = eventTags[base];
      const node = event ? child(child(root, event[0]), event[1]) : child(root, personTags[base]);
      return [key, hindiOf(node)];
    }
    const event = eventTags[key];
    if (!event) return [key, findField(lines, 1, personTags[key])?.value || ""];
    const group = findField(lines, 1, event[0]);
    return [key, group ? findField(lines, 2, event[1], group.index + 1, group.end)?.value || "" : ""];
  }));
}

function editFields(block, values, eol) {
  const ordered = Object.entries(values).sort(([a], [b]) => Number(hindiField(a)) - Number(hindiField(b)));
  for (const [key, value] of ordered) {
    const lines = parts(block);
    const base = baseField(key);
    const event = eventTags[base];
    const parent = event && findField(lines, 1, event[0]);
    const tag = event ? event[1] : personTags[base];
    const level = event ? 2 : 1;
    const existing = event
      ? parent && findField(lines, level, tag, parent.index + 1, parent.end)
      : findField(lines, level, tag);
    const translation = existing && findField(lines, level + 1, "_HINDI", existing.index + 1, existing.end);
    const text = value ? `${level} ${tag} ${value}${eol}` : "";
    if (hindiField(key)) {
      if (!existing?.value.trim()) {
        if (value) throw new Error("Enter the English value alongside its Hindi translation.");
        continue;
      }
      const start = translation?.index ?? existing.end;
      lines.splice(start, translation ? translation.end - start : 0, { line: hindiLines(value, level + 1, eol) });
    } else if (existing) {
      const extraLines = existing.end - existing.index - 1 - (translation ? translation.end - translation.index : 0);
      if (!value && extraLines > 0) {
        throw new Error(`Cannot clear ${key} while it has attached data. Review the GEDCOM record directly.`);
      }
      lines[existing.index].line = text;
      if (!value && translation) lines.splice(translation.index, translation.end - translation.index);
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

function recordBlock(text, type, id) {
  const target = records(text, type)[recordIndex(id)];
  return target ? text.slice(target.start, target.end) : "";
}

function hasRevision(source, type, id, expected) {
  const block = recordBlock(source, type, id);
  return block && revision(block) === expected;
}

function editorData(text, type, fields, includeFacts = false) {
  const editable = includeFacts ? [...fields, ...fields.filter(key => key !== "email" && key !== "sex").map(key => key + "Hi")] : fields;
  return records(text, type).map(({ start, end }) => {
    const block = text.slice(start, end);
    const editor = { fields: getFields(block, editable), revision: revision(block) };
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

function appendFamily(text, ref, eol) {
  if (records(text, "FAM").some(record => record.id === ref)) throw new Error("This proposal was already merged.");
  return appendRecord(text, `0 ${ref} FAM${eol}`);
}

function linkMember(text, familyRef, slot, personRef, eol) {
  const linked = addLine(text, "FAM", familyRef, `1 ${slot} ${personRef}`, eol);
  return addLine(linked, "INDI", personRef, `1 ${slot === "CHIL" ? "FAMC" : "FAMS"} ${familyRef}`, eol);
}

function personChoice(people, choice, newRef, role, sex) {
  if (typeof choice?.id === "string" && choice.name === undefined) {
    if (choice.details !== undefined || choice.note !== undefined || choice.nameHi !== undefined || choice.noteHi !== undefined) {
      throw new Error("Existing people must be edited separately.");
    }
    const record = people[recordIndex(choice.id)];
    if (!record) throw new Error(`The selected ${role} could not be found.`);
    return { ref: record.id };
  }
  if (choice?.id !== undefined || !validField(choice?.name) || !choice.name.trim()) {
    throw new Error(`Enter a name for the new ${role}.`);
  }
  const { details, note, nameHi, noteHi } = choice;
  if ((details !== undefined && !validFields(details, personDetailFields)) ||
      (nameHi !== undefined && !validField(nameHi)) ||
      (note !== undefined && !validNote(note)) || (noteHi !== undefined && !validNote(noteHi))) {
    throw new Error(`Invalid details for the ${role}.`);
  }
  if (people.some(record => record.id === newRef)) throw new Error("This proposal was already merged.");
  const values = { name: choice.name.trim() };
  if (nameHi !== undefined) values.nameHi = nameHi;
  if (sex) values.sex = sex;
  return { ref: newRef, values: Object.assign(values, details), note, noteHi };
}

function linkPersonChoice(text, familyRef, slot, { ref, values, note = "", noteHi = "" }, eol) {
  if (values) text = appendRecord(text, editFields(`0 ${ref} INDI${eol}`, values, eol) + noteLines(note, eol, noteHi));
  return linkMember(text, familyRef, slot, ref, eol);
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

function addParents(text, { id, expected, mother, father, family, marriage }, proposalKey, eol, source) {
  const people = records(text, "INDI");
  const subject = people[recordIndex(id)];
  if (!subject || !hasRevision(source, "INDI", id, expected)) {
    throw new Error("This person changed. Ask for a fresh proposal.");
  }
  const parents = [
    { choice: mother, role: "mother", slot: "WIFE", sex: "F" },
    { choice: father, role: "father", slot: "HUSB", sex: "M" }
  ].map(({ choice, role, slot, sex }) => {
    const parent = personChoice(people, choice, `@PROPOSAL${proposalKey}${role.toUpperCase()}@`, role, sex);
    if (parent.ref === subject.id) throw new Error(`Select a different person for the ${role}.`);
    if (!parent.values && choice.parents !== undefined) {
      throw new Error("Existing people must be edited separately.");
    }
    return { ...parent, slot, role, parents: choice.parents };
  });
  const [motherRef, fatherRef] = parents.map(parent => parent.ref);
  if (motherRef === fatherRef) throw new Error("Select a different person for each parent.");

  const households = records(text, "FAM").map(record => ({
    ...record, slots: household(text.slice(record.start, record.end))
  }));
  const target = family && households[recordIndex(family.id)];
  if (family && (!target || !hasRevision(source, "FAM", family.id, family.expected))) {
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

  const familyRef = target?.id || `@PROPOSALF${proposalKey}@`;
  let result = target ? text : appendFamily(text, familyRef, eol);
  for (const parent of parents) {
    result = linkPersonChoice(result, familyRef, parent.slot, parent, eol);
    if (parent.parents !== undefined) {
      result = linkPersonParents(result, parent.parents, { source, people, proposalKey, prefix: parent.role.toUpperCase(), personRef: parent.ref, eol });
    }
  }
  result = linkMember(result, familyRef, "CHIL", subject.id, eol);
  if (marriage !== undefined) result = addMarriage(result, familyRef, marriage, eol);
  verifyAcyclic(result);
  return result;
}

function linkPersonParents(text, choices, { source, people, proposalKey, prefix = "", personRef, eol }) {
  if (!choices || (!choices.mother && !choices.father)) throw new Error("Choose at least one parent.");
  const { mother, father, family } = choices;
  const wife = mother && personChoice(people, mother, `@PROPOSAL${proposalKey}${prefix}MOTHER@`, "mother", "F");
  const husband = father && personChoice(people, father, `@PROPOSAL${proposalKey}${prefix}FATHER@`, "father", "M");
  if (wife && husband && wife.ref === husband.ref) throw new Error("Select a different person for each parent.");
  const families = records(text, "FAM");
  const sameParents = record => {
    if (!wife || !husband) return false;
    const slots = household(text.slice(record.start, record.end));
    return slots.WIFE === wife.ref && slots.HUSB === husband.ref;
  };
  const original = family && records(source, "FAM")[recordIndex(family.id)];
  const target = original && families.find(record => record.id === original.id);
  if (family && (!target || !sameParents(target) || revision(source.slice(original.start, original.end)) !== family.expected)) {
    throw new Error("The parents’ family changed. Ask for a fresh proposal.");
  }
  if (!target && wife && husband && families.some(record => {
    const slots = household(text.slice(record.start, record.end));
    return [slots.WIFE, slots.HUSB].includes(wife.ref) && [slots.WIFE, slots.HUSB].includes(husband.ref);
  })) throw new Error("Use these parents’ existing family. Ask for a fresh proposal.");
  const ref = target?.id || `@PROPOSALF${proposalKey}${prefix}PARENTS@`;
  let result = target ? text : appendFamily(text, ref, eol);
  if (wife) result = linkPersonChoice(result, ref, "WIFE", wife, eol);
  if (husband) result = linkPersonChoice(result, ref, "HUSB", husband, eol);
  return linkMember(result, ref, "CHIL", personRef, eol);
}

function addMarriage(text, familyRef, marriage, eol) {
  if (!validFields(marriage, familyFields) || !Object.keys(marriage).length ||
      Object.values(marriage).some(value => !value.trim())) {
    throw new Error("Invalid marriage details.");
  }
  const family = records(text, "FAM").find(record => record.id === familyRef);
  const block = text.slice(family.start, family.end);
  const recorded = getFields(block, Object.keys(marriage));
  if (Object.entries(marriage).some(([key, value]) => recorded[key] && recorded[key] !== value)) {
    throw new Error("Use Edit on the family to change recorded marriage details.");
  }
  return text.slice(0, family.start) + editFields(block, marriage, eol) + text.slice(family.end);
}

function linkOtherParent(text, choice, people, proposalKey, familyRef, eol) {
  const families = records(text, "FAM");
  const target = families.find(record => record.id === familyRef);
  const slots = household(text.slice(target.start, target.end));
  if (slots.WIFE && slots.HUSB) throw new Error("The selected family already has two parents.");
  const slot = slots.WIFE ? "HUSB" : slots.HUSB ? "WIFE" : { mother: "WIFE", father: "HUSB" }[choice?.role];
  if (slot !== "WIFE" && slot !== "HUSB") throw new Error("Choose whether to add a mother or a father to the family.");
  const parent = personChoice(people, choice, `@PROPOSAL${proposalKey}COPARENT@`, "other parent", slot === "WIFE" ? "F" : "M");
  const recordedParent = slots[oppositeSlot(slot)];
  if (recordedParent === parent.ref || slots.CHIL.includes(parent.ref)) throw new Error("Select a different person as the other parent.");
  if (recordedParent && families.some(({ start, end }) => {
    const existing = household(text.slice(start, end));
    const parents = [existing.WIFE, existing.HUSB];
    return parents.includes(recordedParent) && parents.includes(parent.ref);
  })) throw new Error("Choose the existing family for these parents.");
  return linkPersonChoice(text, familyRef, slot, parent, eol);
}

function addRelationship(text, proposal, proposalKey, eol, source) {
  const { id, expected, relationship, relativeId, family, values, note, noteHi, otherParent, marriage } = proposal;
  if (!["mother", "father", "partner", "child", "sibling"].includes(relationship)) throw new Error("Unknown relationship.");
  if (relationship === "sibling" && !family) throw new Error("Choose the family that the siblings share.");
  const people = records(text, "INDI");
  const subject = people[recordIndex(id)];
  if (!subject || !hasRevision(source, "INDI", id, expected)) {
    throw new Error("This person changed. Ask for a fresh proposal.");
  }
  const relative = relativeId && people[recordIndex(relativeId)];
  if ((relativeId && !relative) || relative?.id === subject.id) throw new Error("Select a different person.");
  if (relative && (Object.keys(values).length || note || noteHi)) throw new Error("Existing people must be edited separately.");
  const addingParent = relationship === "mother" || relationship === "father";
  const addingChildOrSibling = relationship === "child" || relationship === "sibling";
  const relativeParents = proposal.relativeParents === undefined ? proposal.partnerParents : proposal.relativeParents;
  const relativePartner = proposal.relativePartner === undefined ? proposal.childPartner : proposal.relativePartner;
  if ((relativeParents !== undefined && (!(addingParent || relationship === "partner") || relative)) ||
      (otherParent !== undefined && relationship === "partner") ||
      (relativePartner !== undefined && (!addingChildOrSibling || relative)) ||
      (marriage !== undefined && addingChildOrSibling && relative)) {
    throw new Error("These details do not match the proposed relationship.");
  }
  const byParent = relationship === "child" || relationship === "partner";
  const target = family && records(text, "FAM")[recordIndex(family.id)];
  if (family && (!target || !hasRevision(source, "FAM", family.id, family.expected))) {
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
    mother: "WIFE", father: "HUSB", partner: oppositeSlot(subjectSlot), child: "CHIL", sibling: "CHIL"
  }[relationship];
  if (otherSlot !== "CHIL" && slots[otherSlot]) throw new Error("That family role is already filled.");
  const relativeRef = relative?.id || `@PROPOSAL${proposalKey}@`;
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
  const familyRef = target?.id || `@PROPOSALF${proposalKey}@`;
  let result = relative ? text : applyChange(text, { kind: "add", values, note, noteHi }, proposalKey);
  if (!target) {
    result = appendFamily(result, familyRef, eol);
    result = linkMember(result, familyRef, subjectSlot, subject.id, eol);
  }
  result = linkMember(result, familyRef, otherSlot, relativeRef, eol);
  if (otherParent !== undefined) result = linkOtherParent(result, otherParent, people, proposalKey, familyRef, eol);
  if (relativeParents !== undefined) {
    result = linkPersonParents(result, relativeParents, { source, people, proposalKey, personRef: relativeRef, eol });
  }
  if (addingChildOrSibling && (relativePartner !== undefined || marriage !== undefined)) {
    const ref = `@PROPOSALF${proposalKey}MARRIAGE@`;
    const childSlot = values.sex === "F" ? "WIFE" : "HUSB";
    result = appendFamily(result, ref, eol);
    result = linkMember(result, ref, childSlot, relativeRef, eol);
    if (relativePartner !== undefined) {
      const partner = personChoice(people, relativePartner, `@PROPOSAL${proposalKey}${relationship.toUpperCase()}PARTNER@`, relationship + "’s partner");
      if (partner.ref === subject.id || (otherParent?.id && partner.ref === people[recordIndex(otherParent.id)]?.id)) {
        throw new Error(`Select a different person as the ${relationship}’s partner.`);
      }
      result = linkPersonChoice(result, ref, oppositeSlot(childSlot), partner, eol);
    }
    if (marriage !== undefined) result = addMarriage(result, ref, marriage, eol);
  }
  if (!addingChildOrSibling && marriage !== undefined) result = addMarriage(result, familyRef, marriage, eol);
  verifyAcyclic(result);
  return result;
}

function applyFactChanges(text, changes) {
  const { recordType, id } = changes[0];
  if (!["person", "family"].includes(recordType) || recordIndex(id) < 0 || changes.some(change =>
    change.recordType !== recordType || change.id !== id || typeof change.ref !== "string" ||
    !change.values || typeof change.values !== "object" || Array.isArray(change.values))) {
    throw new Error("Invalid detail proposal.");
  }
  const target = records(text, recordType === "family" ? "FAM" : "INDI")[recordIndex(id)];
  if (!target) throw new Error("The proposed record no longer exists.");
  const block = text.slice(target.start, target.end);
  const expected = revision(block);
  if (changes.some(change => change.expected !== expected)) {
    throw new Error("This record changed. Ask for a fresh proposal from the current tree.");
  }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return text.slice(0, target.start) + editFacts(block, changes, eol) + text.slice(target.end);
}

function applyChange(text, proposal, proposalKey, source = text) {
  const { kind, id, expected, values, note, noteHi = "", family, role } = proposal;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  if (kind === "parents") return addParents(text, proposal, proposalKey, eol, source);
  if (!["add", "edit", "family", "relationship"].includes(kind)) throw new Error("Unknown proposal type.");
  const allowed = kind === "family" ? familyFields : personFields;
  if (!validFields(values, allowed) || !validNote(note) || !validNote(noteHi)) {
    throw new Error("Proposal contains invalid fields.");
  }
  if (kind === "relationship") return addRelationship(text, proposal, proposalKey, eol, source);
  if (!Object.keys(values).length && !note.trim() && !family) throw new Error("Proposal is empty.");
  const get = (type, key) => records(text, type)[recordIndex(key)];
  let nextText = text;
  let personRef;
  const appendNote = noteLines(note, eol, noteHi);

  if (kind === "add") {
    if (!values.name?.trim()) throw new Error("A new person needs a name.");
    personRef = `@PROPOSAL${proposalKey}@`;
    if (records(text, "INDI").some(record => record.id === personRef)) throw new Error("This proposal was already merged.");
    const block = editFields(`0 ${personRef} INDI${eol}`, values, eol) + appendNote;
    nextText = appendRecord(text, block);
  } else {
    const type = kind === "family" ? "FAM" : "INDI";
    const target = get(type, id);
    if (!target) throw new Error("The proposed record no longer exists.");
    const block = text.slice(target.start, target.end);
    const original = source === text ? block : recordBlock(source, type, id);
    if (!original || revision(original) !== expected) throw new Error("This record changed. Ask for a fresh proposal from the current tree.");
    if (original !== block) {
      const keys = Object.keys(values);
      const before = getFields(original, keys);
      const staged = getFields(block, keys);
      if (keys.some(key => before[key] !== staged[key] && staged[key] !== values[key])) {
        throw new Error("Two changes propose different values for the same field.");
      }
    }
    const updated = editFields(block, values, eol) + appendNote;
    nextText = text.slice(0, target.start) + updated + text.slice(target.end);
    if (kind === "edit") personRef = target.id;
  }

  if (family) {
    if (kind !== "add" || role !== "child") throw new Error("A new person can be linked as a child of an existing family.");
    const target = get("FAM", family.id);
    if (!target || !hasRevision(source, "FAM", family.id, family.expected)) {
      throw new Error("The selected family changed. Ask for a fresh proposal.");
    }
    const record = records(nextText, "INDI").at(-1);
    nextText = nextText.slice(0, record.end) + `1 FAMC ${target.id}${eol}` + nextText.slice(record.end);
    const updatedFamily = records(nextText, "FAM")[Number(family.id) - 1];
    nextText = nextText.slice(0, updatedFamily.end) + `1 CHIL ${personRef}${eol}` + nextText.slice(updatedFamily.end);
  }
  return nextText;
}

function applyProposal(text, proposal, issueNumber) {
  const { kind } = proposal;
  if (["batch", "add", "parents", "relationship"].includes(kind) && (!Number.isSafeInteger(issueNumber) || issueNumber < 1)) {
    throw new Error("The proposal needs a GitHub issue number.");
  }
  if (kind === "fact") return applyFactChanges(text, [proposal]);
  if (kind !== "batch") return applyChange(text, proposal, issueNumber);

  const { changes } = proposal;
  if (!Array.isArray(changes) || changes.length < 2 || changes.length > 50) {
    throw new Error("A batch must contain between 2 and 50 changes.");
  }
  const factChanges = new Map();
  changes.forEach((change, index) => {
    if (!change || typeof change !== "object" || Array.isArray(change) || change.kind === "batch") {
      throw new Error(`Invalid change ${index + 1} in the proposal.`);
    }
    if (change.kind === "fact") {
      const key = `${change.recordType}/${change.id}`;
      if (!factChanges.has(key)) factChanges.set(key, { entries: [], numbers: [] });
      const group = factChanges.get(key);
      group.entries.push(change);
      group.numbers.push(index + 1);
    }
  });

  // Fact references use line positions in the published record, so edit them before other changes shift those lines.
  let updated = text;
  for (const { entries, numbers } of factChanges.values()) {
    try {
      updated = applyFactChanges(updated, entries);
    } catch (error) {
      throw new Error(`${numbers.length === 1 ? "Change" : "Changes"} ${numbers.join(", ")}: ${error.message}`);
    }
  }
  changes.forEach((change, index) => {
    if (change.kind === "fact") return;
    try {
      updated = applyChange(updated, change, `${issueNumber}_${index + 1}`, text);
    } catch (error) {
      throw new Error(`Change ${index + 1}: ${error.message}`);
    }
  });
  return updated;
}

function proposalSummary(original, proposal) {
  const { people, families } = parseGedcom(original);
  const names = new Map(people.map(({ id, name, nameHi }) => [id, [name, nameHi].filter(Boolean).join(" | ")]));
  const changes = proposal.kind === "batch" ? proposal.changes : [proposal];
  const entries = changes.map(change => {
    const { kind, id, recordType, ref, values, note, noteHi } = change;
    const index = recordIndex(id || "");
    const isFamily = kind === "family" || recordType === "family";
    const record = isFamily ? families[index] : people[index];
    const familyNames = isFamily && record?.parents.map(parent => names.get(parent)).filter(Boolean).join(" and ");
    const subject = isFamily ? (familyNames ? `Family of ${familyNames}` : `Family ${id}`) :
      names.get(record?.id) || `Person ${id}`;

    if (kind === "add") return { title: "Add " + values.name.replaceAll("/", "").trim(), comparisons: [] };
    if (kind === "parents" || kind === "relationship") {
      const role = kind === "parents" ? "both parents" : change.relationship;
      return { title: `Add ${role} for ${subject}`, comparisons: [] };
    }

    const block = recordBlock(original, isFamily ? "FAM" : "INDI", id);
    if (kind === "fact") {
      const definitions = factEditors(block)[ref].map(field => ({
        ...field, valueHi: field.input === "sex" || field.label === "Email" ? undefined : field.valueHi ?? ""
      }));
      const fact = record?.facts.find(entry => entry.ref === ref);
      return { title: `Edit ${fact?.label || "fact"} · ${subject}`, comparisons: compareFields(pairedFields(definitions), values) };
    }

    const labels = isFamily ? familyLabels : personLabels;
    const keys = Object.keys(values);
    const definitions = editableFields(labels, getFields(block, keys));
    const title = keys.length ? `Edit ${subject}` : `Add a note for ${subject}`;
    return { title, comparisons: compareFields(definitions, values, note.trim(), noteHi?.trim()) };
  });

  return [...summaryLines(entries, true), ""].join("\n");
}

if (require.main === module) {
  const [gedcomPath, issuePath, summaryPath] = process.argv.slice(2);
  const issue = JSON.parse(readFileSync(issuePath, "utf8"));
  const body = issue.body?.replace(/\r\n/g, "\n");
  const payload = body?.includes(marker) && body.match(/^\x60{3}json\n([^]*?)\n\x60{3}[ \t]*$/m);
  if (issue.state !== "open" || issue.pull_request || !payload || payload[1].length > 40_000) {
    throw new Error("Choose an open issue submitted from the family tree proposal form.");
  }
  const original = readFileSync(gedcomPath, "utf8");
  const proposal = JSON.parse(payload[1]);
  const updated = applyProposal(original, proposal, issue.number);
  if (updated === original) throw new Error("This proposal has no changes.");
  parseGedcom(updated);
  if (summaryPath) writeFileSync(summaryPath, proposalSummary(original, proposal));
  writeFileSync(gedcomPath, updated);
}

module.exports = { applyProposal, editorData, personFields, familyFields };
