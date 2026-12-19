"use strict";

const FULL_TURN = 2 * Math.PI;

function circularBranches({ people, families }) {
  const branches = new Map(people.map(person => [person, { person, members: [person], children: [] }]));
  const roots = [];
  for (const branch of branches.values()) {
    // Use one parent to allocate space. The renderer still draws every family relationship.
    const parent = [...branch.person.incoming].map(person => branches.get(person))
      .filter(other => other.origin && other.person.rank < branch.person.rank)
      .sort((a, b) => a.origin.person.rank - b.origin.person.rank || b.person.rank - a.person.rank)[0];
    branch.origin = parent?.origin || branch;
    (parent?.children || roots).push(branch);
  }

  // Seat partners without a lineage of their own beside their co-parent or partner.
  const partners = new Map();
  for (const { parents } of families) {
    for (const person of parents) {
      if (!partners.has(person)) partners.set(person, new Set());
      for (const partner of parents) {
        if (partner !== person && person.rank === partner.rank) partners.get(person).add(partner);
      }
    }
  }
  const singletons = new Set(roots.filter(branch => !branch.children.length));
  return roots.filter(branch => {
    if (!singletons.delete(branch)) return true;
    const partner = [...(partners.get(branch.person) || [])].map(person => branches.get(person))
      .filter(other => !singletons.has(other))
      .sort((a, b) => a.origin.person.rank - b.origin.person.rank)[0];
    if (!partner) return true;
    partner.members.push(branch.person);
    branches.set(branch.person, partner);
    return false;
  });
}

function layoutCircularTree(people, families) {
  const layout = layoutFamilyTree(people, families);
  const roots = circularBranches(layout);
  const sectors = [];
  const rings = new Map();
  const cardRadius = Math.hypot(TREE_CARD.width, TREE_CARD.height) / 2;
  const clearWidth = TREE_CARD.width + 16;
  const clearHeight = TREE_CARD.height + 16;
  const clearance = Math.hypot(clearWidth, clearHeight);
  const deepestRank = Math.max(1, layout.people.at(-1)?.rank || 0);

  function measure(branch) {
    branch.children.forEach(measure);
    branch.gap = branch.children.filter(child => child.weight >= 5).length >= 2 ? 1.6 : 0.65;
    branch.childWeight = weightOf(branch.children, branch.gap);
    // Give early side branches more angle, where a small arc would push the ring far from the center.
    branch.slot = 1 + 8 * (1 - branch.person.rank / deepestRank) ** 3;
    branch.weight = Math.max(branch.members.length * branch.slot, branch.childWeight);
  }

  function weightOf(branches, gap) {
    return branches.reduce((total, branch) => total + branch.weight, 0) + Math.max(0, branches.length - 1) * gap;
  }

  roots.forEach(measure);
  const totalWeight = weightOf(roots, 2) + 2;
  const unit = FULL_TURN / totalWeight;

  function place(branches, start, gap, sector) {
    for (const branch of branches) {
      const span = branch.weight * unit;
      const middle = start + span / 2;
      let area = sector;
      if (!area && branch.weight <= totalWeight / 6) {
        const inset = 0.15 * unit;
        area = {
          start: start + inset, end: start + span - inset, index: sectors.length % 8,
          ancestorId: branch.person.id, people: []
        };
        sectors.push(area);
      }
      branch.members.forEach((person, index) => {
        person.angle = middle + (index - (branch.members.length - 1) / 2) * branch.slot * unit;
        person.direction = { x: Math.cos(person.angle), y: Math.sin(person.angle) };
        if (area) {
          person.sector = area.index;
          area.people.push(person);
        }
        if (!rings.has(person.rank)) rings.set(person.rank, []);
        rings.get(person.rank).push(person);
      });
      place(branch.children, middle - branch.childWeight * unit / 2, branch.gap, area);
      start += span + gap * unit;
    }
  }

  place(roots, -3 * Math.PI / 2 + unit, 2);
  const placedRings = [];
  for (const [, members] of [...rings].sort(([a], [b]) => a - b)) {
    let radius = placedRings.length ? placedRings.at(-1).radius + 96 : 0;
    for (const [index, person] of members.entries()) {
      for (const other of members.slice(0, index)) {
        const dx = Math.abs(person.direction.x - other.direction.x);
        const dy = Math.abs(person.direction.y - other.direction.y);
        radius = Math.max(radius, Math.min(clearWidth / dx, clearHeight / dy));
      }
    }
    const nearby = placedRings.filter(ring => radius - ring.radius < clearance).flatMap(ring => ring.members);
    while (members.some(({ direction }) => nearby.some(other =>
      Math.abs(direction.x * radius - other.x) < clearWidth &&
      Math.abs(direction.y * radius - other.y) < clearHeight
    ))) radius += 12;
    for (const person of members) {
      person.radius = radius;
      person.x = radius * person.direction.x;
      person.y = radius * person.direction.y;
    }
    placedRings.push({ radius, members });
  }

  const center = (placedRings.at(-1)?.radius || 0) + cardRadius + 420;
  for (const person of layout.people) {
    person.x += center;
    person.y += center - TREE_CARD.height / 2;
  }
  const radii = placedRings.map(ring => ring.radius).filter(Boolean);
  return { ...layout, sectors, radii, center, cardRadius, width: 2 * center, height: 2 * center };
}
