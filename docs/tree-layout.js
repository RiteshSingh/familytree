"use strict";

const TREE_CARD = { width: 176, height: 56 };

function getRelativeIds(people, person, from, role) {
  const ids = new Set(person[from].flatMap(family => family[role]));
  return [...ids].filter(id => id !== person.id && people.has(id));
}

function focusFamilyBranch(people, id) {
  const branch = new Map();
  const families = new Set();
  const partners = new Map();

  // Follow each direction independently so an ancestor's other descendants stay hidden.
  function trace(from, role) {
    const lineage = new Map([[id, 0]]);
    for (const [memberId, distance] of lineage) {
      const person = people.get(memberId);
      branch.set(memberId, person);
      for (const family of person[from]) families.add(family);
      for (const relativeId of getRelativeIds(people, person, from, role)) {
        if (!lineage.has(relativeId)) lineage.set(relativeId, distance + 1);
      }
      if (role === "children") {
        for (const partnerId of getRelativeIds(people, person, from, "parents")) {
          branch.set(partnerId, people.get(partnerId));
          if (!partners.has(partnerId)) partners.set(partnerId, distance);
        }
      }
    }
    lineage.delete(id);
    return lineage;
  }

  const ancestors = trace("childOf", "parents");
  const descendants = trace("parentIn", "children");
  return { people: branch, families: [...families], ancestors, descendants, partners };
}

function layoutFamilyTree(people, families) {
  const nodes = new Map([...people.keys()].map(id => [id, {
    id, rank: 0, order: 0, incoming: new Set(), outgoing: new Set(), neighbors: new Set()
  }]));
  const rows = families.map(family => ({
    parents: [...new Set(family.parents)].map(id => nodes.get(id)).filter(Boolean),
    children: [...new Set(family.children)].map(id => nodes.get(id)).filter(Boolean)
  })).filter(family => family.parents.length + family.children.length > 1);

  for (const { parents, children } of rows) {
    for (const parent of parents) {
      for (const child of children) {
        if (parent === child) continue;
        parent.outgoing.add(child);
        child.incoming.add(parent);
      }
    }
    const members = [...parents, ...children];
    for (const member of members) {
      for (const other of members) {
        if (member !== other) member.neighbors.add(other);
      }
    }
  }

  const remaining = new Map([...nodes.values()].map(person => [person, person.incoming.size]));
  const ordered = [...nodes.values()].filter(person => !person.incoming.size);
  for (const person of ordered) {
    for (const child of person.outgoing) {
      child.rank = Math.max(child.rank, person.rank + 1);
      const count = remaining.get(child) - 1;
      remaining.set(child, count);
      if (!count) ordered.push(child);
    }
  }

  // Bring co-parents up to the generation immediately above their earliest child.
  // This also aligns a parent whose own ancestors are absent from the export.
  for (const person of ordered.reverse()) {
    const children = [...person.outgoing];
    if (children.length && children.every(child => remaining.get(child) === 0)) {
      person.rank = Math.min(...children.map(child => child.rank)) - 1;
    }
  }
  for (const { parents, children } of rows) {
    if (children.length) continue;
    const rank = Math.max(0, ...parents.map(person => person.rank));
    for (const parent of parents) {
      if (!parent.incoming.size && !parent.outgoing.size) parent.rank = rank;
    }
  }

  const layers = [];
  for (const person of nodes.values()) {
    (layers[person.rank] ??= []).push(person);
  }
  const generations = layers.filter(Boolean);
  const columnStep = TREE_CARD.width + 30;
  const rowStep = TREE_CARD.height + 56;
  const totalColumns = Math.max(1, ...generations.map(layer => layer.length));

  function placeLayer(layer) {
    const offset = (totalColumns - layer.length) / 2;
    layer.forEach((person, index) => {
      person.order = offset + index;
    });
  }

  generations.forEach(placeLayer);
  // Reorder each generation against the neighboring generations to keep related cards close.
  for (let sweep = 0; sweep < 6; sweep += 1) {
    const direction = sweep % 2 === 0 ? 1 : -1;
    const sequence = direction === 1 ? generations : [...generations].reverse();
    for (const layer of sequence) {
      const scores = new Map(layer.map(person => {
        let total = person.order * 0.6;
        let weight = 0.6;
        for (const other of person.neighbors) {
          const distance = (person.rank - other.rank) * direction;
          if (distance < 0) continue;
          const strength = distance === 0 ? 0.16 : 1 / distance;
          total += other.order * strength;
          weight += strength;
        }
        return [person, total / weight];
      }));
      layer.sort((a, b) => scores.get(a) - scores.get(b));
      placeLayer(layer);
    }
  }

  const width = totalColumns * columnStep;
  const height = (layers.length || 1) * rowStep;
  const positioned = generations.flat();
  for (const person of positioned) {
    person.x = person.order * columnStep + columnStep / 2;
    person.y = person.rank * rowStep + 16;
  }
  return { people: positioned, families: rows, width, height };
}
