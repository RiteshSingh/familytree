"use strict";

const byId = id => document.getElementById(id);
const search = byId("search");
const directory = byId("people");
const fileInput = byId("gedcom-file");
const fileStatus = byId("import-status");
const treeSearch = byId("tree-search");
const treeMatches = byId("tree-matches");
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
let tree;
let selected;
let treeOpen = new URLSearchParams(location.search).get("view") === "tree";
let privateView = false;
let importVersion = 0;
const familyTreeView = createFamilyTreeView(byId("tree-panel"), id => {
  selectPerson(id, { revealInTree: false });
  if (matchMedia("(max-width: 61rem)").matches) byId("profile-name").focus();
});

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function indexTree(data) {
  const people = new Map(data.people.map((person, index) => [
    person.id, {
      ...person,
      displayName: person.name || `Unnamed person ${index + 1}`,
      childOf: [],
      parentIn: []
    }
  ]));
  for (const family of data.families) {
    for (const id of family.parents) people.get(id)?.parentIn.push(family);
    for (const id of family.children) people.get(id)?.childOf.push(family);
  }
  const ordered = [...people.values()].sort((a, b) =>
    Number(!a.name) - Number(!b.name) || collator.compare(a.displayName, b.displayName)
  );
  return { people, ordered };
}

function relatives(person, from, role) {
  const ids = new Set(person[from].flatMap(family => family[role]));
  return [...ids].filter(id => id !== person.id && tree.people.has(id));
}

function personButton(person) {
  const button = node("button", person.displayName, "person-button");
  button.type = "button";
  button.dataset.person = person.id;
  button.addEventListener("click", () => selectPerson(person.id, { moveFocus: true }));
  return button;
}

function updateCurrentPerson() {
  for (const button of directory.querySelectorAll("button")) {
    if (button.dataset.person === selected) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function factList(entries) {
  const facts = node("dl", "", "facts");
  for (const fact of entries) {
    const entry = node("div");
    entry.className = "fact";
    entry.append(node("dt", fact.label), node("dd", fact.value));
    facts.append(entry);
  }
  return facts;
}

const searchKey = value => value.normalize("NFKC").toLocaleLowerCase().trim();

function findTreeMatches() {
  const query = searchKey(treeSearch.value);
  return query ? tree.ordered.filter(person => searchKey(person.displayName).includes(query)) : [];
}

function renderTreeMatches() {
  const items = findTreeMatches().map(person => {
    const item = node("li");
    const button = node("button", person.displayName, "person-button");
    button.type = "button";
    button.addEventListener("click", () => goToTreeMatch(person.id));
    item.append(button);
    return item;
  });
  if (!items.length) items.push(node("li", "No matching names.", "muted empty"));
  treeMatches.replaceChildren(...items);
  treeMatches.hidden = !searchKey(treeSearch.value);
}

function goToTreeMatch(id) {
  treeSearch.value = "";
  treeMatches.hidden = true;
  selectPerson(id);
  byId("tree-viewport").focus({ preventScroll: true });
}

function setTreeView(open, updateUrl = false) {
  treeOpen = open;
  byId("directory").hidden = open;
  byId("tree-panel").hidden = !open;
  byId("show-directory").setAttribute("aria-pressed", String(!open));
  byId("show-tree").setAttribute("aria-pressed", String(open));
  byId("back-to-tree").hidden = !open;
  document.querySelector(".workspace").classList.toggle("workspace-tree", open);
  if (open) familyTreeView.show(selected);
  treeMatches.hidden = true;
  if (updateUrl && location.protocol !== "file:") {
    const url = new URL(location.href);
    if (open) url.searchParams.set("view", "tree");
    else url.searchParams.delete("view");
    history.replaceState(history.state, "", url);
  }
}

function renderDirectory() {
  const query = searchKey(search.value);
  const matches = tree.ordered.filter(person => searchKey(person.displayName).includes(query));
  byId("result-count").textContent = query
    ? `${matches.length} of ${tree.ordered.length} people`
    : `${tree.ordered.length} people`;
  directory.replaceChildren(...matches.map(person => {
    const item = node("li");
    item.append(personButton(person));
    return item;
  }));
  if (!matches.length) directory.append(node("li", "No matching names.", "muted empty"));
  updateCurrentPerson();
}

function renderProfile(person) {
  const profile = node("div", "", "profile");
  const name = node("h2", person.displayName, "person-name");
  name.id = "profile-name";
  name.tabIndex = -1;
  profile.append(name);
  if (person.facts.length) profile.append(factList(person.facts));
  byId("person").replaceChildren(profile);
}

function group(container, label, ids, className = "") {
  const section = node("div", "", className);
  section.append(node("h3", label));
  if (ids.length) {
    const list = node("ul");
    for (const id of ids) {
      const item = node("li");
      item.append(personButton(tree.people.get(id)));
      list.append(item);
    }
    section.append(list);
  } else {
    section.append(node("p", "None recorded", "muted"));
  }
  container.append(section);
}

function renderPedigree(person, parents) {
  const pedigree = byId("pedigree");
  pedigree.replaceChildren();
  byId("ancestry").hidden = parents.length === 0;
  if (!parents.length) return;

  group(pedigree, "Selected person", [person.id], "generation");
  group(pedigree, "Parents", parents, "generation");
  const grandparents = node("div", "", "generation");
  grandparents.append(node("h3", "Grandparents"));
  for (const id of parents) {
    const parent = tree.people.get(id);
    const ancestors = relatives(parent, "childOf", "parents").filter(id => id !== person.id);
    group(grandparents, `Parents of ${parent.displayName}`, ancestors, "ancestor-branch");
  }
  pedigree.append(grandparents);
}

function renderRelationships(person, parents) {
  const family = byId("family");
  const groups = [
    ["Parents", parents],
    ["Siblings", relatives(person, "childOf", "children")],
    ["Partners", relatives(person, "parentIn", "parents")],
    ["Children", relatives(person, "parentIn", "children")]
  ];
  family.replaceChildren();
  for (const [label, ids] of groups) {
    if (ids.length) group(family, label, ids);
  }
  if (!family.children.length) family.append(node("p", "No immediate family recorded.", "muted"));
  byId("relationships").hidden = false;

  const events = byId("family-events");
  events.replaceChildren();
  for (const household of new Set([...person.childOf, ...person.parentIn])) {
    if (!household.facts.length) continue;
    const title = household.parents.map(id => tree.people.get(id)?.displayName).filter(Boolean).join(" and ");
    const section = node("section", "", "family-event");
    section.append(node("h3", title ? "Family of " + title : "Family record"), factList(household.facts));
    events.append(section);
  }
}

function selectPerson(id, { moveFocus = false, updateUrl = true, revealInTree = true } = {}) {
  const person = tree.people.get(id);
  if (!person) return;
  selected = id;
  const parents = relatives(person, "childOf", "parents");
  renderProfile(person);
  renderPedigree(person, parents);
  renderRelationships(person, parents);
  updateCurrentPerson();
  familyTreeView.select(id, treeOpen && revealInTree);
  if (!privateView && updateUrl && location.hash !== "#" + id) location.hash = id;
  if (moveFocus) byId("profile-name").focus();
}

function loadTree(data, imported = false) {
  tree = indexTree(data);
  familyTreeView.load(tree.people, data.families);
  privateView = imported;
  search.value = "";
  treeSearch.value = "";
  fileStatus.hidden = true;
  byId("reset").hidden = !imported;
  byId("mode").textContent = imported
    ? "Local GEDCOM view · File read in this browser"
    : "Public family tree";
  renderDirectory();
  const linked = !imported && tree.people.get(location.hash.slice(1));
  const first = linked || tree.ordered.find(person => person.name && person.childOf.length && person.parentIn.length) ||
    tree.ordered[0];
  selectPerson(first.id, { updateUrl: false });
  setTreeView(treeOpen);
}

search.addEventListener("input", renderDirectory);
treeSearch.addEventListener("input", renderTreeMatches);
treeSearch.addEventListener("focus", renderTreeMatches);
byId("tree-search-form").addEventListener("submit", event => {
  event.preventDefault();
  const first = findTreeMatches()[0];
  if (first) goToTreeMatch(first.id);
});
byId("tree-search-form").addEventListener("focusout", event => {
  if (!event.currentTarget.contains(event.relatedTarget)) treeMatches.hidden = true;
});
byId("tree-search-form").addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  treeSearch.value = "";
  treeMatches.hidden = true;
  treeSearch.focus();
});
byId("show-directory").addEventListener("click", () => setTreeView(false, true));
byId("show-tree").addEventListener("click", () => {
  setTreeView(true, true);
  familyTreeView.select(selected, true);
});
byId("back-to-tree").addEventListener("click", () => byId("tree-viewport").focus());
byId("open-file").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  if (!file) return;
  const request = ++importVersion;
  fileInput.value = "";
  try {
    const data = parseGedcom(await file.text());
    if (request === importVersion) loadTree(data, true);
  } catch (error) {
    if (request !== importVersion) return;
    fileStatus.textContent = `Could not open the file. ${error.message}`;
    fileStatus.hidden = false;
  }
});
byId("reset").addEventListener("click", () => {
  importVersion += 1;
  loadTree(window.publicFamily);
  byId("open-file").focus();
});
window.addEventListener("popstate", () => {
  if (location.protocol === "file:") return;
  const open = new URLSearchParams(location.search).get("view") === "tree";
  if (open !== treeOpen) setTreeView(open);
});
window.addEventListener("hashchange", () => {
  if (privateView) return;
  const id = location.hash.slice(1);
  if (id && id !== selected) selectPerson(id, { updateUrl: false });
  if (!id) loadTree(window.publicFamily);
});

loadTree(window.publicFamily);
