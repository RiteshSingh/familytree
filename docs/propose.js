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
  const hindiAutofill = createHindiAutofill(form, data);
  const fields = byId("proposal-fields");
  const parents = byId("proposal-parent");
  const relatives = byId("relative-person");
  const personInputs = role => ({ person: byId(role + "-person"), name: byId(role + "-name"), nameChoice: byId(role + "-name-choice") });
  const parentInputs = ["mother", "father"].map(role => ({ role, ...personInputs(role) }));
  const otherParent = personInputs("other-parent");
  const childPartner = personInputs("child-partner");
  const marriageInputs = {
    marriageDate: byId("marriage-date"), marriageDateHi: byId("marriage-date-hi"),
    marriagePlace: byId("marriage-place"), marriagePlaceHi: byId("marriage-place-hi")
  };
  for (const key of ["marriageDate", "marriagePlace"]) {
    hindiAutofill.pair(marriageInputs[key], marriageInputs[key + "Hi"], key);
  }
  hindiAutofill.pair(byId("proposal-note"), byId("proposal-note-hi"), "note");
  const familyHint = byId("family-choice-hint");
  const status = byId("proposal-status");
  const review = byId("proposal-review");
  const reviewButton = byId("review-proposal");
  const changeList = byId("proposal-changes");
  const draft = [];
  let selection;
  const { personFields, familyFields, sexChoices, hindiKey, sharedField, pairedFields, editableFields,
    compareFields, comparisonText, summaryLines } = recordProposalComparisons;
  const editKinds = ["edit", "family", "fact"];
  const parentSex = { mother: "F", father: "M" };
  const englishName = id => people.get(id)?.name || "Unnamed person " + id;
  const hindiName = id => people.get(id)?.nameHi ||
    (people.get(id)?.name ? "" : "अनाम व्यक्ति " + hindiNumber.format(id));
  const nameOf = id => bilingualText(englishName(id), hindiName(id));
  const familyName = family => {
    const names = family.parents.map(englishName).join(" and ");
    const namesHi = family.parents.map(id => hindiName(id) || englishName(id)).join(" और ");
    return bilingualText(names ? "Family of " + names : "Family " + family.id,
      namesHi ? namesHi + " का परिवार" : "परिवार " + hindiNumber.format(family.id));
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
      .sort((a, b) => englishName(a).localeCompare(englishName(b)));
    for (const id of sorted) option(select, id, nameOf(id) + " · " + id);
  }

  function showNewPerson(choice, visible, required = true) {
    const { name, nameChoice, profile } = choice;
    if (!choice.nameHi) {
      const label = document.createElement("label");
      label.textContent = "Name (Hindi)";
      choice.nameHi = document.createElement("input");
      choice.nameHi.lang = "hi";
      choice.nameHi.maxLength = 160;
      hindiAutofill.pair(name, choice.nameHi, "name");
      label.append(choice.nameHi);
      nameChoice.after(label);
    }
    nameChoice.hidden = !visible;
    name.disabled = !visible;
    name.required = visible && required;
    choice.nameHi.parentElement.hidden = choice.nameHi.disabled = !visible;
    if (profile) profile.section.hidden = profile.section.disabled = !visible;
  }

  function createProfile(section, title, defaultSex = "") {
    const details = byId("person-profile-template").content.firstElementChild.cloneNode(true);
    details.querySelector("summary").textContent = title;
    const fields = details.querySelector(".proposal-fields");
    const definitions = Object.entries(personFields).filter(([key]) => key !== "name").map(([key, label]) => ({
      key, label, input: key === "sex" ? "sex" : "text", value: key === "sex" && defaultSex !== "role" ? defaultSex : "",
      valueHi: sharedField(key) ? undefined : ""
    }));
    renderInputs(fields, pairedFields(definitions), false, false);
    if (defaultSex === "role") {
      const sex = fields.querySelector('[data-key="sex"]');
      sex.prepend(new Option("Use parent role", "role"));
      sex.value = defaultSex;
    }
    section.replaceChildren(details);
    const note = details.querySelector("[data-note]");
    const noteHi = details.querySelector("[data-note-hi]");
    hindiAutofill.pair(note, noteHi, "note");
    return { section, details, fields, note, noteHi, defaultSex };
  }

  function readPerson({ person, name, nameHi, nameChoice, profile, ancestry }) {
    if (nameChoice.hidden) return person.value ? { id: person.value } : undefined;
    const trimmedName = name.value.trim();
    if (!trimmedName) throw new Error("Enter a name for each new person.");
    const choice = { name: trimmedName };
    if (nameHi.value.trim()) choice.nameHi = nameHi.value.trim();
    const details = Object.fromEntries([...profile.fields.querySelectorAll("[data-key]")]
      .map(field => [field.dataset.key, field.value.trim()])
      .filter(([key, value]) => key === "sex" ? value !== profile.defaultSex : value));
    const note = profile.note.value.trim();
    const noteHi = profile.noteHi.value.trim();
    requireEnglish({ ...details, note, noteHi });
    if (Object.keys(details).length) choice.details = details;
    if (note) choice.note = note;
    if (noteHi) choice.noteHi = noteHi;
    if (ancestry) choice.parents = ancestry.read();
    return choice;
  }

  function populateParentFamilies(select, [mother, father], subject) {
    const previous = select.value;
    select.replaceChildren();
    for (const family of families.values()) {
      const { WIFE, HUSB } = family.editor.slots;
      const samePartners = WIFE && HUSB && WIFE === mother && HUSB === father;
      const canComplete = subject && family.children.includes(subject) && (WIFE || HUSB) && (!WIFE || WIFE === mother) && (!HUSB || HUSB === father);
      if (samePartners || canComplete) {
        option(select, family.id, familyName(family) + " · " + family.id);
      }
    }
    if (subject && !select.options.length) option(select, "", "Create a family for both parents");
    if ([...select.options].some(item => item.value === previous)) select.value = previous;
  }

  function createAncestry(container, title, subjectId) {
    const section = byId("ancestry-template").content.firstElementChild.cloneNode(true);
    section.querySelector("summary").textContent = title;
    const inputs = ["mother", "father"].map(role => ({
      person: section.querySelector(`[data-person="${role}"]`),
      name: section.querySelector(`[data-name="${role}"]`),
      nameChoice: section.querySelector(`[data-name-choice="${role}"]`),
      profile: createProfile(section.querySelector(`[data-profile="${role}"]`),
        role === "mother" ? "Mother’s details" : "Father’s details", parentSex[role])
    }));
    const familySelect = section.querySelector("[data-family]");
    const familyChoice = section.querySelector("[data-family-choice]");
    for (const input of inputs) {
      populatePeople(input.person, subjectId, true);
      input.person.addEventListener("change", () => {
        showNewPerson(input, input.person.value === "new", false);
        populateParentFamilies(familySelect, inputs.map(({ person }) => person.value));
        familyChoice.hidden = !familySelect.options.length;
      });
    }
    container.append(section);
    return {
      show(visible) { section.hidden = section.disabled = !visible; },
      read() {
        if (section.hidden) return undefined;
        const [mother, father] = inputs.map(readPerson);
        if (mother?.id && mother.id === father?.id) throw new Error("Select a different person for each parent.");
        if (mother || father) return { mother, father, family: familySelection(families.get(familySelect.value)) };
        return undefined;
      }
    };
  }

  function familySelection(family) {
    return family && { id: family.id, expected: family.editor.revision };
  }

  function renderMarriage(visible, title, family) {
    byId("relationship-marriage").hidden = !visible;
    byId("marriage-heading").textContent = title;
    for (const [key, input] of Object.entries(marriageInputs)) {
      const recorded = family?.editor.fields[key];
      input.disabled = Boolean(recorded);
      input.placeholder = recorded || (key === "marriageDate" ? "7 JUN 1991" : key === "marriageDateHi" ? "७ जून १९९१" : "");
    }
  }

  function renderParentFamilies() {
    for (const input of parentInputs) {
      showNewPerson(input, !input.person.value);
    }
    byId("parents-name-hint").hidden = parentInputs.every(({ nameChoice }) => nameChoice.hidden);
    populateParentFamilies(parents, parentInputs.map(({ person }) => person.value), selection.record.id);
    renderMarriage(true, "Parents’ marriage", families.get(parents.value));
  }

  function renderRelationshipDetails() {
    const { relationship } = selection;
    const addingChildOrSibling = relationship === "child" || relationship === "sibling";
    const addingParent = relationship === "mother" || relationship === "father";
    const addingPartner = relationship === "partner";
    const newPerson = !relatives.value;
    const family = families.get(parents.value);
    selection.ancestry?.show(newPerson);
    const parentAlreadyRecorded = addingParent && family?.editor.slots[relationship === "mother" ? "HUSB" : "WIFE"];
    const canAddOtherParent = addingParent ? !parentAlreadyRecorded : addingChildOrSibling && !(family?.parents.length > 1);
    byId("other-parent-choice").hidden = !canAddOtherParent;
    byId("other-parent-label").textContent = addingParent ? (relationship === "mother" ? "Father" : "Mother") : "Other parent";
    byId("other-parent-role-choice").hidden = !(relationship === "sibling" && family && !family.parents.length && otherParent.person.value);
    byId("other-parent-hint").hidden = !family?.children.length;
    showNewPerson(otherParent, canAddOtherParent && otherParent.person.value === "new");
    byId("child-partner-choice").hidden = !(addingChildOrSibling && newPerson);
    byId("relative-partner-label").textContent = relationship === "sibling" ? "Sibling’s partner" : "Child’s partner";
    showNewPerson(childPartner, addingChildOrSibling && newPerson && childPartner.person.value === "new");
    const marriageTitle = { child: "Child’s marriage and partner", sibling: "Sibling’s marriage and partner", partner: "Marriage to this partner" };
    renderMarriage(addingParent || addingPartner || (addingChildOrSibling && newPerson), marriageTitle[relationship] || "Parents’ marriage",
      addingChildOrSibling ? undefined : family);
    byId("note-choice").hidden = !newPerson;
    if (addingChildOrSibling) {
      const names = (family?.parents || [selection.record.id]).map(nameOf);
      familyHint.textContent = names.length ? `This family lists ${names.join(" and ")} as ${names.length === 1 ? "a parent" : "parents"}.`
        : "You can add a parent to this family below.";
      familyHint.hidden = false;
    }
  }

  function selectedFields() {
    const { kind, record, fact } = selection;
    if (kind === "fact") return pairedFields(fact.editor.fields);
    const labels = kind === "family" ? familyFields : kind === "note" || kind === "parents" || (kind === "relationship" && relatives.value)
      ? {} : personFields;
    const stored = kind === "add" || kind === "relationship" ? {} : record?.editor.fields || {};
    return editableFields(labels, stored);
  }

  function requireEnglish(values) {
    if (Object.entries(values).some(([key, value]) => hindiKey(key) && value && !values[key.slice(0, -2)])) {
      throw new Error("Enter the English value alongside its Hindi translation.");
    }
  }

  function renderFields() {
    const { kind, relationship, draft } = selection;
    const definitions = selectedFields();
    const compare = editKinds.includes(kind);
    renderInputs(fields, definitions.map(field => ({
      ...field, original: field.value, compare,
      value: draft[field.key] ?? (kind === "relationship" && field.key === "sex" && parentSex[relationship] || field.value)
    })), kind === "add" || kind === "relationship");
  }

  function showComparisonValue(element, value, type, lang) {
    element.textContent = comparisonText(value, type);
    element.lang = value ? lang : "";
  }

  function valueComparison(oldValue, newValue, type, lang = "") {
    const comparison = document.createElement("dl");
    comparison.className = "proposal-comparison";
    for (const [label, text] of [["Old value", oldValue], ["New value", newValue]]) {
      const column = document.createElement("div");
      const term = document.createElement("dt");
      const value = document.createElement("dd");
      term.textContent = label;
      showComparisonValue(value, text, type, lang);
      column.append(term, value);
      comparison.append(column);
    }
    return comparison;
  }

  function liveComparison(input, type) {
    const original = input.value.trim();
    const comparison = valueComparison(original, original, type, input.lang);
    const newValue = comparison.querySelectorAll("dd")[1];
    comparison.hidden = true;
    input.addEventListener("input", () => {
      const value = input.value.trim();
      comparison.hidden = value === original;
      showComparisonValue(newValue, value, type, input.lang);
    });
    return comparison;
  }

  function renderInputs(container, definitions, requiredName = false, mainFields = true) {
    container.replaceChildren();
    const englishInputs = new Map();
    for (const { key, label, input: type, value, original, compare } of definitions) {
      const field = document.createElement("div");
      const wrapper = document.createElement("label");
      wrapper.textContent = label;
      const input = document.createElement(type === "sex" ? "select" : type === "note" ? "textarea" : "input");
      input.dataset.key = key;
      if (hindiKey(key)) {
        input.lang = "hi";
        const baseKey = key.slice(0, -2);
        const english = englishInputs.get(baseKey);
        hindiAutofill.pair(english.input, input, baseKey, english.type, english.original);
      } else englishInputs.set(key, { input, type, original });
      if (mainFields) input.name = key;
      if (type === "sex") {
        for (const [code, description] of sexChoices) option(input, code, description);
        if (!sexChoices.has(value)) option(input, value, value);
      } else if (type === "note") {
        input.maxLength = 1500;
        input.rows = 4;
        field.className = "proposal-wide";
      } else {
        input.maxLength = 160;
      }
      input.value = value;
      if (type === "name") {
        input.required = requiredName;
        input.placeholder = "Asha /Singh/";
        const hint = document.createElement("small");
        hint.id = "proposal-name-hint";
        hint.textContent = "Put slashes around the surname, as in Asha /Singh/.";
        input.setAttribute("aria-describedby", hint.id);
        wrapper.append(input, hint);
      } else wrapper.append(input);
      field.append(wrapper);
      if (compare) field.append(liveComparison(input, type));
      container.append(field);
    }
  }

  function open({ kind, id, relationship, familyId, recordType, ref }) {
    const forFamily = kind === "family" || recordType === "family";
    const record = kind === "add" ? undefined : forFamily ? families.get(id) : people.get(id);
    if (kind !== "add" && !record) return;
    const fact = kind === "fact" ? record.facts.find(item => item.editor?.ref === ref) : null;
    if (kind === "fact" && !fact) return;
    selection = { kind, record, relationship, recordType, fact, draft: {} };
    hindiAutofill.reset();
    form.reset();
    status.hidden = true;
    parents.replaceChildren();
    parents.required = kind === "add";
    relatives.replaceChildren();
    byId("relative-ancestry").replaceChildren();
    familyHint.hidden = true;
    byId("parent-choice").hidden = !["add", "relationship", "parents"].includes(kind);
    byId("relative-choice").hidden = kind !== "relationship";
    byId("both-parents").hidden = kind !== "parents";
    for (const input of [...parentInputs, otherParent, childPartner]) showNewPerson(input, false);
    for (const id of ["other-parent-choice", "child-partner-choice", "relationship-marriage"]) byId(id).hidden = true;
    byId("note-choice").hidden = ["relationship", "parents", "fact"].includes(kind);
    byId("proposal-note").required = kind === "note";
    if (kind === "parents") {
      for (const input of parentInputs) {
        const { person, role } = input;
        const title = role === "mother" ? "Mother" : "Father";
        populatePeople(person, id);
        input.profile = createProfile(byId(role + "-profile"), title + "’s details", parentSex[role]);
        input.ancestry = createAncestry(input.profile.details, title + "’s parents", id);
      }
      renderParentFamilies();
      familyHint.textContent = "The two parents will be listed as partners in this family.";
      familyHint.hidden = false;
      byId("proposal-title").textContent = "Add both parents for " + nameOf(id);
    } else if (kind === "relationship") {
      populatePeople(relatives, id);
      const addingParent = relationship === "mother" || relationship === "father";
      if (addingParent || relationship === "partner") {
        const title = relationship[0].toUpperCase() + relationship.slice(1) + "’s parents";
        selection.ancestry = createAncestry(byId("relative-ancestry"), title, id);
      }
      if (relationship !== "partner") {
        populatePeople(otherParent.person, id, true);
        otherParent.profile = createProfile(byId("other-parent-profile"), "Other parent’s details", "role");
      }
      if (relationship === "child" || relationship === "sibling") {
        populatePeople(childPartner.person, id, true);
        childPartner.profile = createProfile(byId("child-partner-profile"), "Partner’s details");
      }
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
      option(parents, "", "Choose a family or add without one");
      option(parents, "standalone", "Add without a family link");
      const sorted = [...families.values()].sort((a, b) => familyName(a).localeCompare(familyName(b)));
      for (const family of sorted) option(parents, family.id, familyName(family) + " · " + family.id);
      familyHint.textContent = "Selecting a family adds this person as its child. To add a partner, parent, or sibling, start from their relative’s profile.";
      familyHint.hidden = false;
      byId("proposal-title").textContent = "Add a person";
    } else if (kind === "fact") {
      byId("proposal-title").textContent = "Edit " + bilingualText(fact.label, fact.labelHi) + " · " +
        (forFamily ? familyName(record) : nameOf(id));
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
    if (selection.kind === "parents") renderMarriage(true, "Parents’ marriage", families.get(parents.value));
  });
  byId("close-proposal").addEventListener("click", () => dialog.close());
  form.addEventListener("input", () => { status.hidden = true; });

  form.addEventListener("submit", event => {
    event.preventDefault();
    const { kind, record, relationship, recordType, fact } = selection;
    const definitions = selectedFields();
    const originals = new Map(definitions.map(({ key, value }) => [key, value.trim()]));
    const current = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    const values = Object.fromEntries(Object.entries(current).filter(([key, value]) =>
      value !== originals.get(key) || (hindiKey(key) && value && current[key.slice(0, -2)] !== originals.get(key.slice(0, -2)))));
    const note = byId("note-choice").hidden ? "" : byId("proposal-note").value.trim();
    const noteHi = byId("note-choice").hidden ? "" : byId("proposal-note-hi").value.trim();
    const family = families.get(parents.value);
    const missingName = (kind === "add" || (kind === "relationship" && !relatives.value)) && !values.name;
    const emptyEdit = ["edit", "family", "note", "fact"].includes(kind) && !Object.keys(values).length && !note && !noteHi;
    if (missingName || emptyEdit) {
      status.textContent = missingName ? "Enter the new person’s name." : "Change a field or add a note first.";
      status.hidden = false;
      return;
    }
    const proposal = { kind: kind === "note" ? "edit" : kind };
    if (kind !== "parents") Object.assign(proposal, { values, note, ...(noteHi && { noteHi }) });
    if (record) Object.assign(proposal, { id: record.id, expected: record.editor.revision });
    if (kind === "fact") Object.assign(proposal, { recordType, ref: fact.editor.ref });
    if (family) proposal.family = familySelection(family);
    if (kind === "add" && family) proposal.role = "child";
    try {
      requireEnglish({ ...current, note, noteHi });
      if (kind === "parents") {
        const [mother, father] = parentInputs.map(readPerson);
        if (mother.id && mother.id === father.id) throw new Error("Select a different person for each parent.");
        if (family?.children.includes(record.id) && family.editor.slots.WIFE && family.editor.slots.HUSB) {
          throw new Error("These parents are already linked to this person in the selected family.");
        }
        Object.assign(proposal, { mother, father });
      }
      if (kind === "relationship") collectRelationship(proposal, family);
      if (!byId("relationship-marriage").hidden) {
        requireEnglish(Object.fromEntries(Object.entries(marriageInputs)
          .map(([key, input]) => [key, input.disabled ? input.placeholder : input.value.trim()])));
        const marriage = Object.fromEntries(Object.entries(marriageInputs)
          .map(([key, input]) => [key, input.disabled ? "" : input.value.trim()]).filter(([, value]) => value));
        if (Object.keys(marriage).length) proposal.marriage = marriage;
      }
    } catch (error) {
      status.textContent = error.message;
      status.hidden = false;
      return;
    }
    const context = byId("proposal-context").value.trim();
    let title = byId("proposal-title").textContent;
    if (kind === "add") {
      const name = bilingualText(values.name.replaceAll("/", ""), values.nameHi);
      title = family ? `Add ${name} as a child in ${familyName(family)}` : `Add ${name} without a family link`;
    }
    if (kind === "relationship") title += " · " + (proposal.relativeId ? nameOf(proposal.relativeId) :
      bilingualText(values.name.replaceAll("/", ""), values.nameHi));
    const comparisons = editKinds.includes(kind) || kind === "note" ? compareFields(definitions, values, note, noteHi) : [];
    const entry = { proposal, title, context, comparisons };
    const next = [...draft, entry];
    if (next.length > 50 || issuePayload(next).length > 40_000) {
      status.textContent = "This draft is full. Submit it or remove an edit before adding another change.";
      status.hidden = false;
      return;
    }
    draft.push(entry);
    updateReviewButton();
    dialog.close();
  });

  function issuePayload(entries) {
    const changes = entries.map(({ proposal }) => proposal);
    return JSON.stringify(changes.length === 1 ? changes[0] : { kind: "batch", changes }, null, 2);
  }

  function updateReviewButton() {
    reviewButton.hidden = !draft.length;
    reviewButton.textContent = `Review proposal (${draft.length})`;
  }

  function renderReview() {
    const multiple = draft.length > 1;
    const summary = summaryLines(draft);
    const body = [
      "<!-- rampur-kalan-record-proposal-v1 -->",
      ...(summary.length ? ["", ...summary, "", "### Proposal data", ""] : []),
      "\x60\x60\x60json", issuePayload(draft), "\x60\x60\x60",
      ...draft.flatMap(({ context }, index) => context
        ? ["", "### Context or sources" + (multiple ? ` for change ${index + 1}` : ""), "", context] : [])
    ].join("\n");
    const issue = new URL("https://github.com/RiteshSingh/familytree/issues/new");
    const title = multiple ? `${draft.length} changes` : draft[0].title;
    issue.searchParams.set("title", "Record proposal · " + title.slice(0, 135));
    issue.searchParams.set("body", body);
    const tooLong = body.length > 60_000;
    const prefilled = !tooLong && issue.href.length < 7000;
    if (!prefilled) issue.searchParams.delete("body");
    const issueLink = byId("proposal-issue");
    issueLink.href = issue.href;
    issueLink.hidden = tooLong;
    byId("proposal-body").value = body;
    byId("proposal-copy").open = !prefilled && !tooLong;
    byId("proposal-instructions").textContent = tooLong ? "Remove some changes to fit this draft into one issue." : prefilled
      ? "Sign in to GitHub if prompted, then review the issue and select Submit new issue."
      : "Copy the issue text below and paste it into the GitHub issue before submitting.";

    changeList.replaceChildren();
    draft.forEach(({ title, comparisons }, index) => {
      const item = document.createElement("li");
      const heading = document.createElement("div");
      heading.className = "record-heading";
      const description = document.createElement("strong");
      description.textContent = title;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "record-action";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove change ${index + 1} · ${title}`);
      remove.addEventListener("click", () => {
        draft.splice(index, 1);
        updateReviewButton();
        if (!draft.length) return review.close();
        renderReview();
        changeList.querySelectorAll("button")[Math.min(index, draft.length - 1)].focus();
      });
      heading.append(description, remove);
      item.append(heading);
      for (const { label, oldValue, newValue, type, lang } of comparisons) {
        const field = document.createElement("h3");
        field.textContent = label;
        item.append(field, valueComparison(oldValue, newValue, type, lang));
      }
      changeList.append(item);
    });
  }

  reviewButton.addEventListener("click", () => {
    renderReview();
    review.showModal();
  });
  byId("close-proposal-review").addEventListener("click", () => review.close());
  byId("clear-proposal").addEventListener("click", () => {
    draft.length = 0;
    updateReviewButton();
    review.close();
  });
  review.addEventListener("close", () => {
    if (!draft.length) byId("show-directory").focus();
  });

  function collectRelationship(proposal, family) {
    const { relationship, record, ancestry } = selection;
    Object.assign(proposal, { relationship, relativeId: relatives.value });
    if (!relatives.value && parentSex[relationship]) proposal.values.sex = fields.querySelector('[name="sex"]').value;
    const coParent = byId("other-parent-choice").hidden ? undefined : readPerson(otherParent);
    const partner = byId("child-partner-choice").hidden ? undefined : readPerson(childPartner);
    if (coParent?.id && [relatives.value, partner?.id].includes(coParent.id)) {
      throw new Error("Select a different person for each family role.");
    }
    const recordedParent = relationship === "child" ? record.id : relationship === "sibling" ? family?.parents[0] : relatives.value;
    if (coParent?.id && [...families.values()].some(entry => entry.parents.includes(recordedParent) && entry.parents.includes(coParent.id))) {
      throw new Error("Choose the existing family for these parents in the Family field.");
    }
    if (coParent && !byId("other-parent-role-choice").hidden) coParent.role = byId("other-parent-role").value;
    proposal.otherParent = coParent;
    proposal.relativePartner = partner;
    proposal.relativeParents = ancestry?.read();
  }
  return { open };
})();
