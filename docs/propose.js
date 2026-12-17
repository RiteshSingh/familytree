"use strict";

const byId = id => document.getElementById(id);
const data = window.publicFamily;
const people = new Map(data.people.map(person => [person.id, person]));
const families = new Map(data.families.map(family => [family.id, family]));
const personId = new URLSearchParams(location.search).get("person");
const person = people.get(personId);
const form = byId("record-proposal");
const fields = byId("proposal-fields");
const records = byId("proposal-record");
const parents = byId("proposal-parent");
const ready = byId("proposal-ready");
const status = byId("proposal-status");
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

function current() {
  const family = families.get(records.value);
  return family ? { kind: "family", record: family } :
    { kind: person ? "edit" : "add", record: person };
}

function renderFields() {
  const { kind, record } = current();
  fields.replaceChildren();
  const labels = kind === "family" ? familyFields : personFields;
  for (const [key, label] of Object.entries(labels)) {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    const input = document.createElement(key === "sex" ? "select" : "input");
    input.name = key;
    if (key === "sex") {
      const choices = [["", "Not recorded"], ["F", "Female"], ["M", "Male"], ["U", "Unknown"], ["X", "Intersex"]];
      const value = record?.editor.fields.sex;
      if (value && !choices.some(choice => choice[0] === value)) choices.push([value, value]);
      for (const [code, description] of choices) option(input, code, description);
    } else {
      input.maxLength = 160;
    }
    input.value = record?.editor.fields[key] || "";
    if (key === "name") {
      input.required = kind === "add";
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

if (person) {
  byId("proposal-title").textContent = "Suggest an edit for " + nameOf(person.id);
  byId("return-to-tree").href = "./#" + encodeURIComponent(person.id);
  byId("record-choice").hidden = false;
  option(records, "", "Person details");
  for (const family of data.families) {
    if (family.parents.includes(person.id) || family.children.includes(person.id)) {
      option(records, family.id, familyName(family) + " · " + family.id);
    }
  }
} else if (!personId) {
  byId("parent-choice").hidden = false;
  option(parents, "", "No family selected");
  const sorted = [...families.values()].sort((a, b) => familyName(a).localeCompare(familyName(b)));
  for (const family of sorted) option(parents, family.id, familyName(family) + " · " + family.id);
} else {
  byId("proposal-title").textContent = "This person was not found";
  form.hidden = true;
}
records.addEventListener("change", renderFields);
form.addEventListener("input", () => { ready.hidden = true; status.hidden = true; });
renderFields();

form.addEventListener("submit", event => {
  event.preventDefault();
  const { kind, record } = current();
  const values = Object.fromEntries([...new FormData(form)]
    .map(([key, value]) => [key, value.trim()])
    .filter(([key, value]) => value !== (record?.editor.fields[key] || "")));
  const note = byId("proposal-note").value.trim();
  const family = kind === "add" ? families.get(parents.value) : null;
  if ((kind === "add" && !values.name) || (!Object.keys(values).length && !note && !family)) {
    status.textContent = kind === "add" && !values.name ? "Enter the new person’s name." : "Change a field or add a note first.";
    status.hidden = false;
    return;
  }
  const proposal = { kind, values, note };
  if (record) Object.assign(proposal, { id: record.id, expected: record.editor.revision });
  if (family) Object.assign(proposal, { family: { id: family.id, expected: family.editor.revision }, role: "child" });
  const subject = kind === "add" ? values.name.replaceAll("/", "") :
    kind === "family" ? familyName(record) : nameOf(record.id);
  const context = byId("proposal-context").value.trim();
  const body = [
    "<!-- rampur-kalan-record-proposal-v1 -->",
    "\x60\x60\x60json", JSON.stringify(proposal, null, 2), "\x60\x60\x60",
    ...(context ? ["", "### Context or sources", "", context] : [])
  ].join("\n");
  const issue = new URL("https://github.com/RiteshSingh/familytree/issues/new");
  issue.searchParams.set("title", "Record proposal · " + (kind === "add" ? "Add " : "Edit ") + subject.slice(0, 135));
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
