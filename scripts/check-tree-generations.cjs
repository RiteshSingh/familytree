"use strict";

const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");

const scripts = ["tree-layout.js", "tree-circle.js"].map(file =>
  readFileSync(join(__dirname, "../docs", file), "utf8"));
const { layoutFamilyTree, layoutCircularTree, TREE_CARD } = runInNewContext(
  scripts.join("\n") + "\n({ layoutFamilyTree, layoutCircularTree, TREE_CARD })");

function validateTreeGenerations({ people, families }) {
  const byId = new Map(people.map(person => [person.id, person]));
  const label = id => `${byId.get(id)?.name || "Unnamed person"} (#${id})`;
  const errors = [];
  const layouts = [
    ["Linear", layoutFamilyTree(byId, families)],
    ["Circular", layoutCircularTree(byId, families)]
  ];

  for (const [view, layout] of layouts) {
    const cards = new Map(layout.people.map(person => [person.id, person]));
    const positions = new Map();
    const report = message => errors.push(`${view} tree: ${message}`);
    if (cards.size !== layout.people.length) report("The layout contains duplicate cards.");

    for (const { id } of people) {
      const card = cards.get(id);
      if (!card) {
        report(`${label(id)} is missing from the layout.`);
        continue;
      }

      const { rank, radius, x, y } = card;
      const position = view === "Linear" ? y : Math.hypot(x - layout.center.x, y + TREE_CARD.height / 2 - layout.center.y);
      if (!Number.isInteger(rank) || rank < 0 || !Number.isFinite(x) || !Number.isFinite(y) ||
          (view === "Circular" && (!Number.isFinite(radius) || Math.abs(radius - position) > 0.001))) {
        report(`${label(id)} has an invalid generation position.`);
        continue;
      }
      const generationPosition = view === "Linear" ? position : radius;
      if (positions.has(rank) && positions.get(rank) !== generationPosition) {
        report(`${label(id)} is outside the row or ring for generation ${rank + 1}.`);
      }
      positions.set(rank, generationPosition);
    }

    let previous = -Infinity;
    for (const [rank, position] of [...positions].sort(([a], [b]) => a - b)) {
      if (position <= previous) report(`Generation ${rank + 1} is out of order.`);
      previous = position;
    }

    const firstRelated = layout.people.find(person => person.neighbors.size);
    if (firstRelated) {
      const connected = new Set([firstRelated]);
      let lastGeneration = firstRelated.rank;
      for (const person of connected) {
        lastGeneration = Math.max(lastGeneration, person.rank);
        for (const neighbor of person.neighbors) connected.add(neighbor);
      }
      for (const person of layout.people) {
        if (!connected.has(person) && person.rank <= lastGeneration) {
          report(`${label(person.id)} is disconnected from the main tree and must appear after it.`);
        }
      }
    }

    const rankOf = id => cards.get(id)?.rank;
    for (const { id, parents, children } of families) {
      for (const [role, members] of [["Partners", parents], ["Siblings", children]]) {
        if (new Set(members.map(rankOf)).size > 1) {
          report(`Family #${id}: ${role} must share a generation (${members.map(label).join(", ")}).`);
        }
      }
      for (const parent of parents) {
        for (const child of children) {
          if (rankOf(child) !== rankOf(parent) + 1) {
            report(`Family #${id}: ${label(child)} must be one generation after parent ${label(parent)}.`);
          }
        }
      }
    }
  }

  if (errors.length) {
    const details = errors.slice(0, 20);
    if (errors.length > details.length) details.push(`…and ${errors.length - details.length} more.`);
    throw new Error(`Generation validation failed. Review the family links before publishing.\n${details.join("\n")}`);
  }
}

module.exports = { validateTreeGenerations };
