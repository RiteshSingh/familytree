"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { parseGedcom } = require("../docs/gedcom.js");
const { applyProposal, editorData, familyFields, personFields } = require("./record-proposals.cjs");
const { validateTreeGenerations } = require("./check-tree-generations.cjs");

const layoutScript = readFileSync(join(__dirname, "../docs/tree-layout.js"), "utf8");
const layout = runInNewContext(layoutScript + "\nlayoutFamilyTree");
const gedcom = [
  "0 HEAD",
  "0 @ROOT@ INDI", "1 NAME Root",
  "0 @PARENT@ INDI", "1 NAME Parent",
  "0 @SUBJECT@ INDI", "1 NAME Subject",
  "0 @F1@ FAM", "1 HUSB @ROOT@", "1 CHIL @PARENT@",
  "0 @F2@ FAM", "1 HUSB @PARENT@", "1 CHIL @SUBJECT@",
  "0 TRLR", ""
].join("\n");

function ranksFor(source) {
  const { people, families } = parseGedcom(source);
  const positioned = layout(new Map(people.map(person => [person.id, person])), families);
  return new Map(positioned.people.map(person => [person.id, person.rank]));
}

test("an approved partner and their parents join the known branch", () => {
  const { revision } = editorData(gedcom, "INDI", personFields)[2];
  const updated = applyProposal(gedcom, {
    kind: "relationship", id: "3", expected: revision, relationship: "partner",
    values: { name: "New partner" }, note: "",
    relativeParents: { mother: { name: "New mother" }, father: { name: "New father" } }
  }, 1);

  const ranks = ranksFor(updated);
  assert.equal(ranks.get("@ROOT@"), 0);
  assert.equal(ranks.get("@PROPOSAL1@"), ranks.get("@SUBJECT@"));
  assert.equal(ranks.get("@PROPOSAL1MOTHER@"), ranks.get("@SUBJECT@") - 1);
  assert.equal(ranks.get("@PROPOSAL1FATHER@"), ranks.get("@SUBJECT@") - 1);
});

test("a standalone addition appears below the connected tree", () => {
  const updated = applyProposal(gedcom, { kind: "add", values: { name: "Standalone" }, note: "" }, 2);
  const ranks = ranksFor(updated);
  assert.equal(ranks.get("@ROOT@"), 0);
  assert(ranks.get("@PROPOSAL2@") > ranks.get("@SUBJECT@"));
});

test("a child added to a selected family appears beside its siblings", () => {
  const { revision } = editorData(gedcom, "FAM", familyFields)[1];
  const updated = applyProposal(gedcom, {
    kind: "add", values: { name: "New child" }, note: "",
    family: { id: "2", expected: revision }, role: "child"
  }, 3);

  const ranks = ranksFor(updated);
  assert.equal(ranks.get("@PROPOSAL3@"), ranks.get("@SUBJECT@"));
  assert.equal(ranks.get("@PROPOSAL3@"), ranks.get("@PARENT@") + 1);
});

test("a new sibling inherits the generation of a relative linked through marriage", () => {
  const { revision } = editorData(gedcom, "INDI", personFields)[2];
  const withPartner = applyProposal(gedcom, {
    kind: "relationship", id: "3", expected: revision, relationship: "partner",
    values: { name: "Partner" }, note: "", relativeParents: { father: { name: "Partner's father" } }
  }, 4);
  const { revision: partnerRevision } = editorData(withPartner, "INDI", personFields)[3];
  const { revision: familyRevision } = editorData(withPartner, "FAM", familyFields)[3];
  const withSibling = applyProposal(withPartner, {
    kind: "relationship", id: "4", expected: partnerRevision, relationship: "sibling",
    values: { name: "Partner's sibling" }, note: "", family: { id: "4", expected: familyRevision }
  }, 5);

  const ranks = ranksFor(withSibling);
  assert.equal(ranks.get("@PROPOSAL5@"), ranks.get("@PROPOSAL4@"));
  assert.equal(ranks.get("@PROPOSAL4FATHER@"), ranks.get("@PROPOSAL4@") - 1);
  const { people, families } = parseGedcom(withSibling);
  validateTreeGenerations({ people, families });
});

test("publication rejects a partnership between generations in both layouts", () => {
  const { people, families } = parseGedcom(gedcom);
  families.push({ id: "3", parents: ["@ROOT@", "@SUBJECT@"], children: [] });
  assert.throws(() => validateTreeGenerations({ people, families }), error => {
    assert.match(error.message, /Linear tree: Family #3: Partners must share a generation/);
    assert.match(error.message, /Circular tree: Family #3: Partners must share a generation/);
    return true;
  });
});

test("aligning partners preserves the order of every parent and child", () => {
  const families = [
    { parents: ["a"], children: ["b"] },
    { parents: ["c"], children: ["d"] },
    { parents: ["a", "d"], children: [] },
    { parents: ["b", "c"], children: [] }
  ];
  const people = new Map(["a", "b", "c", "d"].map(id => [id, { id }]));
  const ranks = new Map(layout(people, families).people.map(person => [person.id, person.rank]));
  assert(ranks.get("a") < ranks.get("b"));
  assert(ranks.get("c") < ranks.get("d"));
});
