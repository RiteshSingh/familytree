"use strict";

const byId = id => document.getElementById(id);
const search = byId("search");
const directory = byId("people");
const treeSearch = byId("tree-search");
const treeMatches = byId("tree-matches");
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const viewButtons = new Map([
  ["directory", byId("show-directory")],
  ["tree", byId("show-tree")],
  ["circular", byId("show-circular")]
]);
let tree;
let selected;
let view = viewFromUrl();
let focusMode = view !== "directory" && focusFromUrl();
let renderedUrl = location.href;
const familyTreeView = createFamilyTreeView(byId("tree-panel"), {
  onSelect(id, { revealInTree = false } = {}) {
    selectPerson(id, { revealInTree });
    if (!revealInTree && matchMedia("(max-width: 61rem)").matches) byId("profile-name").focus();
  },
  onFocusChange(enabled) {
    focusMode = enabled;
    familyTreeView.show(selected, view, focusMode);
    updateTreeUrl();
  },
  onViewChange() {
    if (view !== "directory") updateTreeUrl();
  }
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
      displayNameHi: person.nameHi || (person.name ? "" : `अनाम व्यक्ति ${hindiNumber.format(index + 1)}`),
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
  return getRelativeIds(tree.people, person, from, role);
}

function personButton(person) {
  const button = showBilingual(node("button", "", "person-button"), person.displayName, person.displayNameHi);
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

function factList(record, recordType) {
  const facts = node("dl", "", "facts");
  for (const fact of record.facts) {
    const entry = node("div");
    entry.className = "fact";
    const label = node("dt", "", "fact-heading");
    label.append(showBilingual(node("span"), fact.label, fact.labelHi));
    if (fact.editor) {
      label.append(recordAction("Edit", { kind: "fact", recordType, id: record.id, ref: fact.editor.ref }, "Edit " + fact.label));
    }
    const value = showBilingual(node("dd"), fact.value, fact.valueHi, "\n");
    if (fact.valueHi) value.classList.add("bilingual-fact-value");
    entry.append(label, value);
    facts.append(entry);
  }
  return facts;
}

const searchKey = value => value.normalize("NFKC").toLocaleLowerCase().trim();
const matchesName = (person, query) => [person.displayName, person.displayNameHi]
  .some(name => searchKey(name).includes(query));

function noMatchingNames() {
  return showBilingual(node("li", "", "muted empty"), "No matching names.", "कोई मिलता-जुलता नाम नहीं मिला।");
}

function findTreeMatches() {
  const query = searchKey(treeSearch.value);
  return query ? tree.ordered.filter(person => matchesName(person, query)) : [];
}

function renderTreeMatches() {
  const items = findTreeMatches().map(person => {
    const item = node("li");
    const button = showBilingual(node("button", "", "person-button"), person.displayName, person.displayNameHi);
    button.type = "button";
    button.addEventListener("click", () => goToTreeMatch(person.id));
    item.append(button);
    return item;
  });
  if (!items.length) items.push(noMatchingNames());
  treeMatches.replaceChildren(...items);
  treeMatches.hidden = !searchKey(treeSearch.value);
}

function goToTreeMatch(id) {
  treeSearch.value = "";
  treeMatches.hidden = true;
  selectPerson(id);
  const target = byId("tree-lineage").hidden ? "tree-viewport" : "tree-lineage-name";
  byId(target).focus({ preventScroll: true });
}

function viewFromUrl() {
  const requested = new URLSearchParams(location.search).get("view");
  return viewButtons.has(requested) ? requested : "directory";
}

function focusFromUrl() {
  return new URLSearchParams(location.search).get("focus") === "1";
}

function restoreTreePresentation() {
  if (view === "directory") return;
  const params = new URLSearchParams(location.search);
  const camera = (params.get("camera")?.split(",") || []).map(part => part.trim() ? Number(part) : NaN);
  const validCamera = camera.length === 3 && camera.every(Number.isFinite) && camera[0] > 0;
  const expanded = new Set(params.get("expanded")?.split(","));
  familyTreeView.restoreViewState({ camera: validCamera ? camera : null, expanded });
}

function updateTreeUrl(push = false) {
  if (location.protocol === "file:") {
    if (push) location.hash = selected;
    return;
  }
  const url = new URL(location.href);
  const chart = view !== "directory";
  const presentation = chart ? familyTreeView.readViewState() : null;
  const state = {
    view: chart ? view : null,
    focus: chart && focusMode ? "1" : null,
    camera: presentation?.camera.map((value, index) => Number(value.toFixed(index === 0 ? 7 : 3))).join(","),
    expanded: presentation?.expanded.join(",")
  };
  for (const [key, value] of Object.entries(state)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.hash = selected;
  if (url.href === location.href) return;
  if (push) history.pushState(history.state, "", url);
  else history.replaceState(history.state, "", url);
  renderedUrl = url.href;
}

function setView(nextView, updateUrl = false) {
  view = nextView;
  const open = view !== "directory";
  byId("directory").hidden = open;
  byId("tree-panel").hidden = !open;
  for (const [name, button] of viewButtons) button.setAttribute("aria-pressed", String(name === view));
  byId("back-to-tree").hidden = !open;
  document.querySelector(".workspace").classList.toggle("workspace-tree", open);
  if (open) {
    byId("tree-panel").setAttribute("aria-label", viewButtons.get(view).textContent);
    familyTreeView.show(selected, view, focusMode);
  }
  treeMatches.hidden = true;
  if (updateUrl) updateTreeUrl();
}

function renderDirectory() {
  const query = searchKey(search.value);
  const matches = tree.ordered.filter(person => matchesName(person, query));
  const total = tree.ordered.length;
  showBilingual(byId("result-count"),
    query ? `${matches.length} of ${total} people` : `${total} people`,
    query ? `${hindiNumber.format(total)} में से ${hindiNumber.format(matches.length)} सदस्य` : `${hindiNumber.format(total)} सदस्य`
  );
  directory.replaceChildren(...matches.map(person => {
    const item = node("li");
    item.append(personButton(person));
    return item;
  }));
  if (!matches.length) directory.append(noMatchingNames());
  updateCurrentPerson();
}

function renderProfile(person) {
  const profile = node("div", "", "profile");
  const name = showBilingual(node("h2", "", "person-name"), person.displayName, person.displayNameHi, "\n");
  name.id = "profile-name";
  name.tabIndex = -1;
  profile.append(name);
  const actions = node("div", "", "record-actions");
  actions.append(recordAction("Edit details", { kind: "edit", id: person.id }));
  actions.append(recordAction("+ Note", { kind: "note", id: person.id }, "Add a note"));
  profile.append(actions);
  if (person.facts.length) profile.append(factList(person, "person"));
  byId("person").replaceChildren(profile);
}

function recordAction(label, options, accessibleLabel) {
  const button = node("button", label, "record-action");
  button.type = "button";
  if (accessibleLabel) {
    button.setAttribute("aria-label", accessibleLabel);
    button.title = accessibleLabel;
  }
  button.addEventListener("click", () => openRecordProposal(options));
  return button;
}

function group(container, label, labelHi, ids, { className = "", actions = [] } = {}) {
  const section = node("div", "", className);
  const heading = showBilingual(node("h3"), label, labelHi);
  if (actions.length) {
    const header = node("div", "", "relationship-heading");
    header.append(heading, ...actions);
    section.append(header);
  } else {
    section.append(heading);
  }
  if (ids.length) {
    const list = node("ul");
    for (const id of ids) {
      const item = node("li");
      item.append(personButton(tree.people.get(id)));
      list.append(item);
    }
    section.append(list);
  } else {
    section.append(showBilingual(node("p", "", "muted"), "None recorded", "कोई विवरण दर्ज नहीं है"));
  }
  container.append(section);
}

function renderPedigree(person, parents) {
  const pedigree = byId("pedigree");
  pedigree.replaceChildren();
  byId("ancestry").hidden = parents.length === 0;
  if (!parents.length) return;

  group(pedigree, "Selected person", "चयनित व्यक्ति", [person.id], { className: "generation" });
  group(pedigree, "Parents", "माता-पिता", parents, { className: "generation" });
  const grandparents = node("div", "", "generation");
  grandparents.append(showBilingual(node("h3"), "Grandparents", "दादा-दादी और नाना-नानी"));
  for (const id of parents) {
    const parent = tree.people.get(id);
    const ancestors = relatives(parent, "childOf", "parents").filter(id => id !== person.id);
    group(grandparents, `Parents of ${parent.displayName}`, `${parent.displayNameHi || parent.displayName} के माता-पिता`,
      ancestors, { className: "ancestor-branch" });
  }
  pedigree.append(grandparents);
}

function renderRelationships(person, parents) {
  const family = byId("family");
  const add = (label, relationship, familyId) =>
    recordAction(label, { kind: "relationship", id: person.id, relationship, familyId }, "Add " + relationship);
  const addBothParents = recordAction("+ Both parents", { kind: "parents", id: person.id }, "Add both parents");
  const groups = [
    ["Parents", "माता-पिता", parents, [add("+ Mother", "mother"), add("+ Father", "father"), addBothParents]],
    ["Siblings", "भाई-बहन", relatives(person, "childOf", "children"), person.childOf.length ? [add("+", "sibling")] : []],
    ["Partners", "जीवनसाथी", relatives(person, "parentIn", "parents"), [add("+", "partner")]],
    ["Children", "संतान", relatives(person, "parentIn", "children"), [add("+", "child")]]
  ];
  family.replaceChildren();
  for (const [label, labelHi, ids, actions] of groups) {
    if (ids.length || actions.length) group(family, label, labelHi, ids, { actions });
  }
  byId("relationships").hidden = false;

  const events = byId("family-events");
  events.replaceChildren();
  for (const household of new Set([...person.childOf, ...person.parentIn])) {
    const partners = household.parents.map(id => tree.people.get(id)).filter(Boolean);
    const title = partners.map(partner => partner.displayName).join(" and ");
    const titleHi = partners.map(partner => partner.displayNameHi || partner.displayName).join(" और ");
    const section = node("section", "", "family-event");
    const heading = node("div", "", "record-heading");
    const actions = node("div", "", "household-actions");
    if (household.parents.includes(person.id)) {
      actions.append(add("+ Child", "child", household.id));
    }
    actions.append(recordAction("Edit", { kind: "family", id: household.id }, "Edit " + (title || "family record")));
    heading.append(showBilingual(node("h3"), title ? "Family of " + title : "Family record",
      titleHi ? titleHi + " का परिवार" : "परिवार का विवरण"), actions);
    section.append(heading);
    if (household.facts.length) section.append(factList(household, "family"));
    events.append(section);
  }
}

function selectPerson(id, { moveFocus = false, updateUrl = true, revealInTree = true } = {}) {
  const person = tree.people.get(id);
  if (!person) return;
  const push = updateUrl && location.hash !== "#" + id;
  if (push && view !== "directory" && selected) updateTreeUrl();
  selected = id;
  const parents = relatives(person, "childOf", "parents");
  renderProfile(person);
  renderPedigree(person, parents);
  renderRelationships(person, parents);
  updateCurrentPerson();
  familyTreeView.select(id, view !== "directory" && revealInTree);
  if (updateUrl) updateTreeUrl(push);
  if (moveFocus) byId("profile-name").focus();
}

function loadTree(data) {
  tree = indexTree(data);
  familyTreeView.load(tree.people, data.families);
  search.value = "";
  treeSearch.value = "";
  showBilingual(byId("mode"), "Public family tree", "सार्वजनिक वंशवृक्ष");
  renderDirectory();
  const linked = tree.people.get(location.hash.slice(1));
  const first = linked || tree.ordered.find(person => person.name && person.childOf.length && person.parentIn.length) ||
    tree.ordered[0];
  selectPerson(first.id, { updateUrl: false });
  setView(view);
}

function restoreSelectedPerson() {
  const id = location.hash.slice(1);
  if (id && id !== selected) selectPerson(id, { updateUrl: false });
  if (!id) loadTree(window.publicFamily);
}

search.addEventListener("input", renderDirectory);
byId("add-person").addEventListener("click", () => openRecordProposal({ kind: "add" }));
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
for (const [name, button] of viewButtons) button.addEventListener("click", () => setView(name, true));
byId("back-to-tree").addEventListener("click", () => byId("tree-viewport").focus());

function restoreTreeUrl() {
  if (renderedUrl === location.href) return;
  renderedUrl = location.href;
  if (location.protocol !== "file:") {
    const nextView = viewFromUrl();
    const nextFocus = nextView === "directory" ? focusMode : focusFromUrl();
    if (nextView !== view || nextFocus !== focusMode) {
      focusMode = nextFocus;
      setView(nextView);
    }
  }
  restoreSelectedPerson();
  if (location.protocol !== "file:") restoreTreePresentation();
}

window.addEventListener("popstate", restoreTreeUrl);
window.addEventListener("hashchange", restoreTreeUrl);

loadTree(window.publicFamily);
restoreTreePresentation();
const requestedChange = new URLSearchParams(location.search).get("change");
if (requestedChange === "add" || requestedChange === "edit") {
  openRecordProposal({ kind: requestedChange, id: selected });
}
