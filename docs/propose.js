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

  function renderFields() {
    const { kind, record } = selection;
    fields.replaceChildren();
    const labels = kind === "family" ? familyFields : kind === "note" || (kind === "relationship" && relatives.value)
      ? {} : kind === "relationship" ? { name: "Name" } : personFields;
    for (const [key, label] of Object.entries(labels)) {
      const wrapper = document.createElement("label");
      wrapper.textContent = label;
      const input = document.createElement(key === "sex" ? "select" : "input");
      input.name = key;
      if (key === "sex") {
        const choices = [["", "Not recorded"], ["F", "Female"], ["M", "Male"], ["U", "Unknown"], ["X", "Intersex"]];
        const value = kind === "edit" ? record?.editor.fields.sex : "";
        if (value && !choices.some(choice => choice[0] === value)) choices.push([value, value]);
        for (const [code, description] of choices) option(input, code, description);
      } else {
        input.maxLength = 160;
      }
      input.value = kind === "relationship" ? "" : record?.editor.fields[key] || "";
      if (key === "name") {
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

  function open({ kind, id, relationship, familyId }) {
    const record = kind === "family" ? families.get(id) : people.get(id);
    if (kind !== "add" && !record) return;
    selection = { kind, record, relationship };
    form.reset();
    ready.hidden = true;
    status.hidden = true;
    parents.replaceChildren();
    relatives.replaceChildren();
    byId("parent-choice").hidden = kind !== "add" && kind !== "relationship";
    byId("relative-choice").hidden = kind !== "relationship";
    byId("note-choice").hidden = kind === "relationship";
    byId("proposal-note").required = kind === "note";
    if (kind === "relationship") {
      option(relatives, "", "Create a new person");
      const sorted = [...people.keys()].filter(other => other !== id)
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      for (const other of sorted) option(relatives, other, nameOf(other) + " · " + other);
      const matching = [...families.values()].filter(family => {
        const slots = family.editor.slots;
        if (relationship === "mother") return family.children.includes(id) && !slots.WIFE;
        if (relationship === "father") return family.children.includes(id) && !slots.HUSB;
        if (relationship === "sibling") return family.children.includes(id);
        if (relationship === "partner") return family.parents.includes(id) && (!slots.HUSB || !slots.WIFE);
        return family.parents.includes(id);
      });
      for (const family of matching) option(parents, family.id, familyName(family) + " · " + family.id);
      if (relationship !== "sibling") option(parents, "", "Create a separate family");
      if (matching.some(family => family.id === familyId)) parents.value = familyId;
      byId("proposal-title").textContent = "Add " + relationship + " for " + nameOf(id);
    } else if (kind === "add") {
      option(parents, "", "No family selected");
      const sorted = [...families.values()].sort((a, b) => familyName(a).localeCompare(familyName(b)));
      for (const family of sorted) option(parents, family.id, familyName(family) + " · " + family.id);
      byId("proposal-title").textContent = "Add a person";
    } else {
      byId("proposal-title").textContent = kind === "note" ? "Add a note for " + nameOf(id) :
        kind === "family" ? "Edit " + familyName(record) : "Edit details for " + nameOf(id);
    }
    renderFields();
    dialog.showModal();
  }

  relatives.addEventListener("change", renderFields);
  byId("close-proposal").addEventListener("click", () => dialog.close());
  form.addEventListener("input", () => { ready.hidden = true; status.hidden = true; });

  form.addEventListener("submit", event => {
    event.preventDefault();
    const { kind, record, relationship } = selection;
    const values = Object.fromEntries([...new FormData(form)]
      .map(([key, value]) => [key, value.trim()])
      .filter(([key, value]) => value !== (kind === "relationship" ? "" : record?.editor.fields[key] || "")));
    const note = byId("proposal-note").value.trim();
    const family = (kind === "add" || kind === "relationship") ? families.get(parents.value) : null;
    const missingName = (kind === "add" || (kind === "relationship" && !relatives.value)) && !values.name;
    const emptyEdit = ["edit", "family", "note"].includes(kind) && !Object.keys(values).length && !note;
    if (missingName || emptyEdit) {
      status.textContent = missingName ? "Enter the new person’s name." : "Change a field or add a note first.";
      status.hidden = false;
      return;
    }
    const proposal = { kind: kind === "note" ? "edit" : kind, values, note };
    if (record) Object.assign(proposal, { id: record.id, expected: record.editor.revision });
    if (family) proposal.family = { id: family.id, expected: family.editor.revision };
    if (kind === "add" && family) proposal.role = "child";
    if (kind === "relationship") {
      Object.assign(proposal, { relationship, relativeId: relatives.value });
      if (!relatives.value && ["mother", "father"].includes(relationship)) {
        values.sex = relationship === "mother" ? "F" : "M";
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
