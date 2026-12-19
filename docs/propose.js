"use strict";

function openRecordProposal(options) {
  recordProposalDialog.open(options);
}

const recordProposalDialog = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId("proposal-dialog");
  if (!dialog) {
    const id = new URLSearchParams(location.search).get("person");
    location.replace(id ? "./?change=edit#" + encodeURIComponent(id) : "./?change=add");
    return null;
  }
  const data = window.publicFamily;
  const people = new Map(data.people.map(person => [person.id, person]));
  const families = new Map(data.families.map(family => [family.id, family]));
  const form = byId("record-proposal");
  const fields = byId("proposal-fields");
  const parents = byId("proposal-parent");
  const relatives = byId("relative-person");
  const personInputs = role => ({ person: byId(role + "-person"), name: byId(role + "-name"), nameChoice: byId(role + "-name-choice") });
  const parentInputs = ["mother", "father"].map(personInputs);
  const otherParent = personInputs("other-parent");
  const childPartner = personInputs("child-partner");
  const parentsFamily = byId("partner-parent-family");
  const marriageInputs = { marriageDate: byId("marriage-date"), marriagePlace: byId("marriage-place") };
  const familyHint = byId("family-choice-hint");
  const ready = byId("proposal-ready");
  const status = byId("proposal-status");
  let selection;
  const personFields = {
    name: "Name", sex: "Sex", email: "Email", birthDate: "Birth date", birthPlace: "Birth place",
    deathDate: "Death date", deathPlace: "Death place"
  };
  const familyFields = { marriageDate: "Marriage date", marriagePlace: "Marriage place" };
  const nameOf = id => people.get(id)?.name || "Unnamed person " + id;
  const familyName = family => {
    const names = family.parents.map(nameOf).join(" and ");
    return names ? "Family of " + names : "Family " + family.id;
  };

  function option(select, value, text) {
    const item = document.createElement("option");
    item.value = value;
    item.textContent = text;
    select.append(item);
  }

  function populatePeople(select, subjectId, optional = false) {
    select.replaceChildren();
    if (optional) option(select, "", "Not specified");
    option(select, optional ? "new" : "", "Create a new person");
    const sorted = [...people.keys()].filter(id => id !== subjectId)
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    for (const id of sorted) option(select, id, nameOf(id) + " · " + id);
  }

  function showName({ person, name, nameChoice }, visible) {
    nameChoice.hidden = !visible;
    name.disabled = !visible;
    name.required = visible;
  }

  function readPerson({ person, name }) {
    if (name.required) return { name: name.value.trim() };
    if (person.value) return { id: person.value };
    return undefined;
  }

  function renderParentFamilies() {
    const paired = selection.kind === "parents";
    const visible = !byId("both-parents").hidden;
    for (const input of parentInputs) showName(input, visible && input.person.value === (paired ? "" : "new"));
    byId("parents-name-hint").hidden = parentInputs.every(({ nameChoice }) => nameChoice.hidden);
    if (!visible) return;
    const [mother, father] = parentInputs.map(({ person }) => person.value);
    const subject = selection.record.id;
    const select = paired ? parents : parentsFamily;
    const previous = select.value;
    select.replaceChildren();
    for (const family of families.values()) {
      const { WIFE, HUSB } = family.editor.slots;
      const samePartners = WIFE && HUSB && WIFE === mother && HUSB === father;
      const canComplete = paired && family.children.includes(subject) && (WIFE || HUSB) && (!WIFE || WIFE === mother) && (!HUSB || HUSB === father);
      if (samePartners || canComplete) {
        option(select, family.id, familyName(family) + " · " + family.id);
      }
    }
    if (paired && !select.options.length) option(select, "", "Create a family for both parents");
    if ([...select.options].some(item => item.value === previous)) select.value = previous;
    byId("partner-parent-family-choice").hidden = paired || !select.options.length;
  }

  function renderRelationshipDetails() {
    const { relationship } = selection;
    const addingChild = relationship === "child";
    const addingPartner = relationship === "partner";
    const newPerson = !relatives.value;
    const family = families.get(parents.value);
    byId("both-parents").hidden = !(addingPartner && newPerson);
    byId("partner-parents-heading").hidden = !addingPartner;
    renderParentFamilies();
    byId("other-parent-choice").hidden = !addingChild || family?.parents.length > 1;
    byId("other-parent-hint").hidden = !family?.children.length;
    showName(otherParent, !byId("other-parent-choice").hidden && otherParent.person.value === "new");
    byId("child-partner-choice").hidden = !(addingChild && newPerson);
    showName(childPartner, !byId("child-partner-choice").hidden && childPartner.person.value === "new");
    byId("relationship-marriage").hidden = !(addingPartner || (addingChild && newPerson));
    byId("marriage-heading").textContent = addingChild ? "Child’s marriage and partner" : "Marriage to this partner";
    for (const [key, input] of Object.entries(marriageInputs)) {
      const recorded = addingPartner ? family?.editor.fields[key] : "";
      input.disabled = Boolean(recorded);
      input.placeholder = recorded || (key === "marriageDate" ? "7 JUN 1991" : "");
    }
    byId("note-choice").hidden = !(newPerson && (addingChild || addingPartner));
    if (addingChild) {
      const names = (family?.parents || [selection.record.id]).map(nameOf);
      familyHint.textContent = "This family links the child to " + names.join(" and ") + ".";
      familyHint.hidden = false;
    }
  }

  function selectedFields() {
    const { kind, record, fact, relationship } = selection;
    if (kind === "fact") return fact.editor.fields;
    const labels = kind === "family" ? familyFields : kind === "note" || kind === "parents" || (kind === "relationship" && relatives.value)
      ? {} : kind === "relationship" && !["partner", "child"].includes(relationship) ? { name: "Name" } : personFields;
    return Object.entries(labels).map(([key, label]) => ({
      key, label,
      input: key === "name" || key === "sex" ? key : "text",
      value: kind === "relationship" ? "" : record?.editor.fields[key] || ""
    }));
  }

  function renderFields() {
    const { kind } = selection;
    fields.replaceChildren();
    for (const { key, label, input: type, value } of selectedFields()) {
      const wrapper = document.createElement("label");
      wrapper.textContent = label;
      const input = document.createElement(type === "sex" ? "select" : type === "note" ? "textarea" : "input");
      input.name = key;
      if (type === "sex") {
        const choices = [["", "Not recorded"], ["F", "Female"], ["M", "Male"], ["U", "Unknown"], ["X", "Intersex"]];
        if (value && !choices.some(choice => choice[0] === value)) choices.push([value, value]);
        for (const [code, description] of choices) option(input, code, description);
      } else if (type === "note") {
        input.maxLength = 1500;
        input.rows = 4;
        wrapper.className = "proposal-wide";
      } else {
        input.maxLength = 160;
      }
      input.value = selection.draft[key] ?? value;
      if (type === "name") {
        input.required = kind === "add" || kind === "relationship";
        input.placeholder = "Asha /Singh/";
        const hint = document.createElement("small");
        hint.id = "proposal-name-hint";
        hint.textContent = "Put slashes around the surname, as in Asha /Singh/.";
        input.setAttribute("aria-describedby", hint.id);
        wrapper.append(input, hint);
      } else wrapper.append(input);
      fields.append(wrapper);
    }
  }

  function open({ kind, id, relationship, familyId, recordType, ref }) {
    const forFamily = kind === "family" || recordType === "family";
    const record = forFamily ? families.get(id) : people.get(id);
    if (kind !== "add" && !record) return;
    const fact = kind === "fact" ? record.facts.find(item => item.editor?.ref === ref) : null;
    if (kind === "fact" && !fact) return;
    selection = { kind, record, relationship, recordType, fact, draft: {} };
    form.reset();
    ready.hidden = true;
    status.hidden = true;
    parents.replaceChildren();
    relatives.replaceChildren();
    parentsFamily.replaceChildren();
    familyHint.hidden = true;
    byId("parent-choice").hidden = !["add", "relationship", "parents"].includes(kind);
    byId("relative-choice").hidden = kind !== "relationship";
    byId("both-parents").hidden = kind !== "parents";
    for (const input of [...parentInputs, otherParent, childPartner]) showName(input, false);
    for (const id of ["other-parent-choice", "child-partner-choice", "relationship-marriage", "partner-parents-heading", "partner-parent-family-choice"]) byId(id).hidden = true;
    byId("note-choice").hidden = ["relationship", "parents", "fact"].includes(kind);
    byId("proposal-note").required = kind === "note";
    if (kind === "parents") {
      for (const { person } of parentInputs) populatePeople(person, id);
      renderParentFamilies();
      familyHint.textContent = "The two parents will be listed as partners in this family.";
      familyHint.hidden = false;
      byId("proposal-title").textContent = "Add both parents for " + nameOf(id);
    } else if (kind === "relationship") {
      populatePeople(relatives, id);
      if (relationship === "partner") for (const { person } of parentInputs) populatePeople(person, id, true);
      if (relationship === "child") for (const { person } of [otherParent, childPartner]) populatePeople(person, id, true);
      const addingParent = relationship === "mother" || relationship === "father";
      const matching = [...families.values()].filter(family => {
        const slots = family.editor.slots;
        if (relationship === "mother") return family.children.includes(id) && !slots.WIFE;
        if (relationship === "father") return family.children.includes(id) && !slots.HUSB;
        if (relationship === "sibling") return family.children.includes(id);
        if (relationship === "partner") return family.parents.includes(id) && (!slots.HUSB || !slots.WIFE);
        return family.parents.includes(id);
      });
      for (const family of matching) option(parents, family.id, familyName(family) + " · " + family.id);
      if (relationship !== "sibling") {
        const separate = !addingParent || [...families.values()].some(family => family.children.includes(id));
        option(parents, "", separate ? "Create a separate family" : "Create a family");
      }
      if (matching.some(family => family.parents.length) && addingParent) {
        familyHint.textContent = "Choose the other parent's family to link the parents as partners.";
        familyHint.hidden = false;
      }
      if (matching.some(family => family.id === familyId)) parents.value = familyId;
      byId("proposal-title").textContent = "Add " + relationship + " for " + nameOf(id);
      renderRelationshipDetails();
    } else if (kind === "add") {
      option(parents, "", "No family selected");
      const sorted = [...families.values()].sort((a, b) => familyName(a).localeCompare(familyName(b)));
      for (const family of sorted) option(parents, family.id, familyName(family) + " · " + family.id);
      byId("proposal-title").textContent = "Add a person";
    } else if (kind === "fact") {
      byId("proposal-title").textContent = "Edit " + fact.label + " · " + (forFamily ? familyName(record) : nameOf(id));
    } else {
      byId("proposal-title").textContent = kind === "note" ? "Add a note for " + nameOf(id) :
        kind === "family" ? "Edit " + familyName(record) : "Edit details for " + nameOf(id);
    }
    renderFields();
    dialog.showModal();
  }

  relatives.addEventListener("change", () => {
    for (const input of fields.querySelectorAll("[name]")) selection.draft[input.name] = input.value;
    renderFields();
    renderRelationshipDetails();
  });
  for (const { person } of parentInputs) person.addEventListener("change", renderParentFamilies);
  for (const { person } of [otherParent, childPartner]) person.addEventListener("change", renderRelationshipDetails);
  parents.addEventListener("change", () => {
    if (selection.kind === "relationship") renderRelationshipDetails();
  });
  byId("close-proposal").addEventListener("click", () => dialog.close());
  form.addEventListener("input", () => { ready.hidden = true; status.hidden = true; });

  form.addEventListener("submit", event => {
    event.preventDefault();
    const { kind, record, relationship, recordType, fact } = selection;
    const originals = new Map(selectedFields().map(({ key, value }) => [key, value.trim()]));
    const values = Object.fromEntries([...new FormData(form)]
      .map(([key, value]) => [key, value.trim()])
      .filter(([key, value]) => value !== originals.get(key)));
    const note = byId("note-choice").hidden ? "" : byId("proposal-note").value.trim();
    const family = families.get(parents.value);
    const missingName = (kind === "add" || (kind === "relationship" && !relatives.value)) && !values.name;
    const emptyEdit = ["edit", "family", "note", "fact"].includes(kind) && !Object.keys(values).length && !note;
    if (missingName || emptyEdit) {
      status.textContent = missingName ? "Enter the new person’s name." : "Change a field or add a note first.";
      status.hidden = false;
      return;
    }
    const proposal = { kind: kind === "note" ? "edit" : kind };
    if (kind !== "parents") Object.assign(proposal, { values, note });
    if (record) Object.assign(proposal, { id: record.id, expected: record.editor.revision });
    if (kind === "fact") Object.assign(proposal, { recordType, ref: fact.editor.ref });
    if (family) proposal.family = { id: family.id, expected: family.editor.revision };
    if (kind === "add" && family) proposal.role = "child";
    if (kind === "parents") {
      const [mother, father] = parentInputs.map(({ person, name }) => person.value ? { id: person.value } : { name: name.value.trim() });
      if (mother.name === "" || father.name === "" || (mother.id && mother.id === father.id)) {
        status.textContent = "Enter or select a different person for each parent.";
        status.hidden = false;
        return;
      }
      if (family?.children.includes(record.id) && family.editor.slots.WIFE && family.editor.slots.HUSB) {
        status.textContent = "These parents are already linked to this person in the selected family.";
        status.hidden = false;
        return;
      }
      Object.assign(proposal, { mother, father });
    }
    if (kind === "relationship") {
      Object.assign(proposal, { relationship, relativeId: relatives.value });
      if (!relatives.value && ["mother", "father"].includes(relationship)) {
        values.sex = relationship === "mother" ? "F" : "M";
      }
      const [mother, father] = byId("both-parents").hidden ? [] : parentInputs.map(readPerson);
      const coParent = byId("other-parent-choice").hidden ? undefined : readPerson(otherParent);
      const partner = byId("child-partner-choice").hidden ? undefined : readPerson(childPartner);
      const selectedParentsFamily = families.get(parentsFamily.value);
      const invalidChoice = [mother, father, coParent, partner].some(choice => choice?.name === "") || (mother?.id && mother.id === father?.id);
      if (invalidChoice || (coParent?.id && [relatives.value, partner?.id].includes(coParent.id))) {
        status.textContent = "Enter a name for each new person and choose a different person for each role.";
        status.hidden = false;
        return;
      }
      if (coParent?.id && [...families.values()].some(entry => entry.parents.includes(record.id) && entry.parents.includes(coParent.id))) {
        status.textContent = "Choose the existing family for these parents in the Family field.";
        status.hidden = false;
        return;
      }
      if (mother || father) proposal.partnerParents = {
        mother, father, family: selectedParentsFamily && { id: selectedParentsFamily.id, expected: selectedParentsFamily.editor.revision }
      };
      if (coParent) proposal.otherParent = coParent;
      if (partner) proposal.childPartner = partner;
      if (!byId("relationship-marriage").hidden) {
        const marriage = Object.fromEntries(Object.entries(marriageInputs)
          .map(([key, input]) => [key, input.disabled ? "" : input.value.trim()]).filter(([, value]) => value));
        if (Object.keys(marriage).length) proposal.marriage = marriage;
      }
    }
    const context = byId("proposal-context").value.trim();
    const body = [
      "<!-- rampur-kalan-record-proposal-v1 -->",
      "\x60\x60\x60json", JSON.stringify(proposal, null, 2), "\x60\x60\x60",
      ...(context ? ["", "### Context or sources", "", context] : [])
    ].join("\n");
    const issue = new URL("https://github.com/RiteshSingh/familytree/issues/new");
    const title = kind === "add" ? "Add " + values.name.replaceAll("/", "") : byId("proposal-title").textContent;
    issue.searchParams.set("title", "Record proposal · " + title.slice(0, 135));
    issue.searchParams.set("body", body);
    const prefilled = issue.href.length < 7000;
    if (!prefilled) issue.searchParams.delete("body");
    byId("proposal-issue").href = issue.href;
    byId("proposal-body").value = body;
    byId("proposal-copy").open = !prefilled;
    byId("proposal-instructions").textContent = prefilled
      ? "Sign in to GitHub if prompted, then review the issue and select Submit new issue."
      : "Copy the issue text below and paste it into the GitHub issue before submitting.";
    ready.hidden = false;
    byId("proposal-issue").focus();
  });
  return { open };
})();
