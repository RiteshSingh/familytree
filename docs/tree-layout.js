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

function groupGenerations(nodes, families) {
  const groups = new Map([...nodes.values()].map(person => [person, {
    members: [person], rank: 0, incoming: new Set(), outgoing: new Set()
  }]));
  for (const person of nodes.values()) {
    const group = groups.get(person);
    for (const child of person.outgoing) {
      const childGroup = groups.get(child);
      group.outgoing.add(childGroup);
      childGroup.incoming.add(group);
    }
  }

  function reaches(start, target) {
    const visited = new Set([start]);
    for (const group of visited) {
      if (group === target) return true;
      for (const child of group.outgoing) visited.add(child);
    }
    return false;
  }

  // Partners can anchor a branch through marriage. Siblings share that generation.
  const peers = [...families.map(family => family.parents), ...families.map(family => family.children)];
  for (const [first, ...others] of peers) {
    const group = groups.get(first);
    for (const other of others) {
      const partner = groups.get(other);
      // Keep ancestor and descendant groups on different rows.
      if (reaches(group, partner) || reaches(partner, group)) continue;
      for (const parent of partner.incoming) {
        parent.outgoing.delete(partner);
        parent.outgoing.add(group);
        group.incoming.add(parent);
      }
      for (const child of partner.outgoing) {
        child.incoming.delete(partner);
        child.incoming.add(group);
        group.outgoing.add(child);
      }
      for (const member of partner.members) {
        group.members.push(member);
        groups.set(member, group);
      }
    }
  }
  return new Set(groups.values());
}

function assignGenerations(groups) {
  const remaining = new Map([...groups].map(group => [group, group.incoming.size]));
  const ordered = [...groups].filter(group => !group.incoming.size);
  for (const group of ordered) {
    for (const child of group.outgoing) {
      child.rank = Math.max(child.rank, group.rank + 1);
      const count = remaining.get(child) - 1;
      remaining.set(child, count);
      if (!count) ordered.push(child);
    }
  }

  // Move branches with missing ancestors down to just above their earliest child.
  for (const group of ordered.reverse()) {
    const children = [...group.outgoing];
    if (children.length && children.every(child => remaining.get(child) === 0)) {
      group.rank = Math.min(...children.map(child => child.rank)) - 1;
    }
  }

  const branches = [];
  for (const first of groups) {
    const branch = new Set([first]);
    let depth = 0;
    let size = 0;
    for (const group of branch) {
      groups.delete(group);
      depth = Math.max(depth, group.rank);
      size += group.members.length;
      for (const parent of group.incoming) branch.add(parent);
      for (const child of group.outgoing) branch.add(child);
    }
    branches.push({ branch, depth, size });
  }
  branches.sort((a, b) => b.depth - a.depth || b.size - a.size);
  for (const [index, { branch }] of branches.entries()) {
    // Records without a connection to the main tree go below it.
    const offset = index ? branches[0].depth + 2 : 0;
    for (const group of branch) {
      for (const person of group.members) person.rank = group.rank + offset;
    }
  }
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

  assignGenerations(groupGenerations(nodes, rows));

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
