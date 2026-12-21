"use strict";

function createFamilyTreeView(container, { onSelect, onFocusChange, onViewChange }) {
  const find = id => container.querySelector("#" + id);
  const display = find("tree-display");
  const branchPicker = find("tree-branch-picker");
  const branchList = find("tree-branch-list");
  const lineagePanel = find("tree-lineage");
  const lineageName = find("tree-lineage-name");
  const lineageRelatives = find("tree-lineage-relatives");
  const viewport = find("tree-viewport");
  const scene = find("tree-scene");
  const zoomLabel = find("tree-zoom-level");
  const fitButton = find("tree-fit");
  const focusButton = find("tree-focus");
  const navigation = find("tree-navigation");
  const choices = find("tree-relative-choices");
  const svgNamespace = "http://www.w3.org/2000/svg";
  const pointers = new Map();
  const cards = new Map();
  const routesByPerson = new Map();
  const expanded = new Set();
  const camera = { x: 0, y: 0, zoom: 1 };
  let data;
  let layout;
  let lineage;
  let activeId;
  let choiceButton;
  let focused = false;
  let circular = false;
  let atOverview = false;
  let dragged = false;
  let dragOrigin;
  let previousSize;
  let viewChangeTimer;

  function svgElement(tag, attributes) {
    const element = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function linearRoute(family) {
    const { parents, children } = family;
    const deepestParent = parents.length ? Math.max(...parents.map(p => p.y + TREE_CARD.height)) : 0;
    const nearestChild = children.length ? Math.min(...children.map(p => p.y)) : Infinity;
    const rail = children.length ? Math.max(deepestParent + 12, nearestChild - 26) : deepestParent + 21;
    return routeAlongRow(family, rail);
  }

  function routeAlongRow({ parents, children }, rail) {
    const members = [...new Set([...parents, ...children])];
    const xs = members.map(person => person.x);
    const stems = parents.map(p => `M ${p.x} ${p.y + TREE_CARD.height} V ${rail}`)
      .concat(children.map(p => `M ${p.x} ${p.y} V ${rail}`));
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    return {
      path: [...stems, `M ${left} ${rail} H ${right}`].join(" "), x: (left + right) / 2, y: rail
    };
  }

  function polarPoint(radius, angle) {
    return [layout.center.x + radius * Math.cos(angle), layout.center.y + radius * Math.sin(angle)];
  }

  function arc(radius, start, end, move = "M") {
    const large = Number(Math.abs(end - start) > Math.PI);
    const clockwise = Number(end > start);
    return `${move} ${polarPoint(radius, start)} A ${radius} ${radius} 0 ${large} ${clockwise} ${polarPoint(radius, end)}`;
  }

  function circularRoute({ parents, children }, members) {
    const angles = members.filter(person => person.radius).map(person => person.angle).sort((a, b) => a - b);
    let start = angles[0];
    let end = angles.at(-1);
    let largestGap = start + FULL_TURN - end;
    // Cut the arc at the largest gap so neighbors on either side of the seam stay connected.
    for (const [index, angle] of angles.entries()) {
      const gap = angles[index + 1] - angle;
      if (gap > largestGap) {
        largestGap = gap;
        start = angles[index + 1];
        end = angle + FULL_TURN;
      }
    }
    const outerParent = Math.max(0, ...parents.map(person => person.radius));
    const innerChild = Math.min(...children.map(person => person.radius));
    let rail = outerParent + 34;
    if (!parents.length) rail = Math.max(12, innerChild - 34);
    else if (innerChild > outerParent && children.length) rail = Math.min(outerParent + 50, (outerParent + innerChild) / 2);
    const middle = (start + end) / 2;
    const stems = members.map(person => {
      const angle = person.radius ? person.angle : middle;
      return `M ${person.x} ${person.y + TREE_CARD.height / 2} L ${polarPoint(rail, angle)}`;
    });
    const [x, y] = polarPoint(rail, middle);
    return { path: [...stems, arc(rail, start, end)].join(" "), x, y };
  }

  function drawCircularGuides(svg) {
    const { radii, center, sectors, cardRadius } = layout;
    const sectorPaths = sectors.map(sector => {
      const radii = sector.people.map(person => person.radius);
      const inner = Math.max(0, Math.min(...radii) - cardRadius - 12);
      const outer = Math.max(...radii) + cardRadius + 28;
      const { start, end, index } = sector;
      const edge = inner ? arc(inner, end, start, "L") : `L ${center.x} ${center.y}`;
      return svgElement("path", {
        class: `tree-sector tree-tone-${index}`, d: `${arc(outer, start, end)} ${edge} Z`
      });
    });
    svg.append(...sectorPaths);
    const interval = Math.ceil(radii.length / 12);
    radii.forEach((radius, index) => {
      if ((focused && index < 2) || index % interval === 0 || index === radii.length - 1) {
        svg.append(svgElement("circle", { class: "tree-ring", cx: center.x, cy: center.y, r: radius }));
      }
    });
    return sectorPaths;
  }

  function branchButton(id, className) {
    const { displayName, displayNameHi } = data.people.get(id);
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.dataset.ancestor = id;
    button.append(showBilingual(document.createElement("span"), displayName, displayNameHi, "\n"));
    button.title = bilingualText(`Focus on the branch of ${displayName}`,
      `${displayNameHi || displayName} की शाखा देखें`);
    button.setAttribute("aria-label", button.title);
    return button;
  }

  function buildBranchControls(elements, sectorPaths) {
    const rows = [];
    for (const [index, sector] of layout.sectors.entries()) {
      const angle = (sector.start + sector.end) / 2;
      const radius = Math.max(...sector.people.map(person => person.radius)) + layout.cardRadius + 110;
      const [x, y] = polarPoint(radius, angle);
      const tangent = angle * 180 / Math.PI + 90;
      const rotation = Math.cos(tangent * Math.PI / 180) < 0 ? tangent + 180 : tangent;
      const width = 2 * radius * Math.sin((sector.end - sector.start) / 2);
      const label = branchButton(sector.ancestorId, "tree-branch-label");
      label.style.left = `${x}px`;
      label.style.top = `${y}px`;
      label.style.transform = `translate(-50%, -50%) rotate(${rotation}deg)`;
      label.style.setProperty("--branch-label-width", `${width}px`);
      const longestLine = Math.max(...label.textContent.split("\n").map(line => line.length));
      label.style.setProperty("--branch-label-max", `${Math.min(480, width / (longestLine * 0.65))}px`);
      elements.append(label);

      const row = document.createElement("li");
      const option = branchButton(sector.ancestorId, `tree-branch-option tree-tone-${sector.index}`);
      const highlight = () => sectorPaths[index].classList.toggle("tree-sector-highlight", option.matches(":hover, :focus-visible"));
      for (const event of ["pointerenter", "pointerleave", "focus", "blur"]) option.addEventListener(event, highlight);
      row.append(option);
      rows.push(row);
    }
    rows.sort((a, b) => a.textContent.localeCompare(b.textContent));
    branchList.replaceChildren(...rows);
    branchList.scrollTop = 0;
  }

  function lineageList(ids) {
    const list = document.createElement("ul");
    for (const id of ids) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "person-button";
      const { displayName, displayNameHi } = data.people.get(id);
      showBilingual(button, displayName, displayNameHi);
      button.addEventListener("click", () => {
        onSelect(id, { revealInTree: true });
        lineageName.focus({ preventScroll: true });
      });
      row.append(button);
      list.append(row);
    }
    return list;
  }

  function lineageGroup(key, relatives, immediateLabel, laterLabel, grandLabel) {
    const group = document.createElement("section");
    const heading = showBilingual(document.createElement("h3"), ...immediateLabel);
    group.append(heading);
    const generations = new Map();
    for (const [id, distance] of relatives) {
      if (!generations.has(distance)) generations.set(distance, []);
      generations.get(distance).push(id);
    }
    if (generations.has(1)) group.append(lineageList(generations.get(1)));
    else {
      const empty = document.createElement("p");
      empty.className = "muted";
      showBilingual(empty, "None recorded", "कोई विवरण दर्ज नहीं है");
      group.append(empty);
    }
    if (generations.size > 1) {
      const details = document.createElement("details");
      details.dataset.lineage = key;
      details.open = expanded.has(key);
      details.addEventListener("toggle", () => {
        if (!details.isConnected || details.open === expanded.has(key)) return;
        if (details.open) expanded.add(key);
        else expanded.delete(key);
        saveViewChange();
      });
      const summary = document.createElement("summary");
      showBilingual(summary, ...laterLabel);
      details.append(summary);
      for (const [distance, ids] of generations) {
        if (distance === 1) continue;
        const title = document.createElement("h4");
        const ancestors = key === "ancestors";
        const generation = [
          `${distance} generations ${ancestors ? "back" : "down"}`,
          `${hindiNumber.format(distance)} पीढ़ियाँ ${ancestors ? "पहले" : "बाद"}`
        ];
        showBilingual(title, ...(distance === 2 ? grandLabel : generation));
        details.append(title, lineageList(ids));
      }
      group.append(details);
    }
    return group;
  }

  function focusedCircleRoute(family, members) {
    const { parents, children } = family;
    if (parents.length && children.length) {
      const parentBottom = Math.max(...parents.map(person => person.y + TREE_CARD.height));
      const childTop = Math.min(...children.map(person => person.y));
      if (childTop - parentBottom >= 20) return routeAlongRow(family, (parentBottom + childTop) / 2);
    }
    const x = members.reduce((sum, person) => sum + person.x, 0) / members.length;
    const y = members.reduce((sum, person) => sum + person.y + TREE_CARD.height / 2, 0) / members.length;
    const path = members.map(person => `M ${person.x} ${person.y + TREE_CARD.height / 2} L ${x} ${y}`).join(" ");
    return { path, x, y };
  }

  function routeFamily(family, svg) {
    const members = [...new Set([...family.parents, ...family.children])];
    if (members.length < 2) return;
    const { path, x, y } = !circular ? linearRoute(family)
      : focused ? focusedCircleRoute(family, members) : circularRoute(family, members);
    const group = svgElement("g", { class: "tree-route" });
    group.append(
      svgElement("path", { d: path }),
      svgElement("circle", { cx: x, cy: y, r: 3.3 })
    );
    svg.append(group);
    for (const person of members) {
      if (!routesByPerson.has(person.id)) routesByPerson.set(person.id, []);
      routesByPerson.get(person.id).push(group);
    }
  }

  function build() {
    lineage = focused ? focusFamilyBranch(data.people, activeId) : null;
    const { people, families } = lineage || data;
    if (!circular) layout = layoutFamilyTree(people, families);
    else if (focused) layout = layoutFocusedCircle(lineage, activeId);
    else layout = layoutCircularTree(people, families);
    cards.clear();
    routesByPerson.clear();
    scene.classList.toggle("tree-circular", circular);
    viewport.classList.toggle("tree-circular-viewport", circular);
    const hasBranches = circular && layout.sectors.length > 0;
    branchPicker.hidden = !hasBranches;
    lineagePanel.hidden = !focused;
    display.classList.toggle("tree-display-sidebar", hasBranches || focused);
    find("tree-branch-instructions").hidden = !hasBranches;
    if (lineage) {
      const { displayName, displayNameHi } = people.get(activeId);
      showBilingual(lineageName, displayName, displayNameHi);
      lineageRelatives.replaceChildren(
        lineageGroup("ancestors", lineage.ancestors, ["Parents", "माता-पिता"],
          ["More ancestors", "अन्य पूर्वज"], ["Grandparents", "दादा-दादी और नाना-नानी"]),
        lineageGroup("descendants", lineage.descendants, ["Children", "संतान"],
          ["More descendants", "अन्य वंशज"], ["Grandchildren", "पोते-पोतियाँ और नाती-नातिनें"])
      );
      lineageRelatives.scrollTop = 0;
    } else lineageRelatives.replaceChildren();
    scene.style.width = layout.width + "px";
    scene.style.height = layout.height + "px";
    const links = svgElement("svg", {
      class: "tree-links", width: layout.width, height: layout.height, "aria-hidden": "true"
    });
    const sectorPaths = circular ? drawCircularGuides(links) : [];
    for (const family of layout.families) routeFamily(family, links);
    const elements = document.createDocumentFragment();
    elements.append(links);
    if (hasBranches) buildBranchControls(elements, sectorPaths);
    else branchList.replaceChildren();
    for (const person of layout.people) {
      const button = document.createElement("button");
      const { displayName, displayNameHi } = data.people.get(person.id);
      const label = document.createElement("span");
      label.textContent = displayName;
      button.className = "tree-person";
      button.append(label);
      if (displayNameHi) {
        const translation = document.createElement("span");
        translation.lang = "hi";
        translation.textContent = displayNameHi;
        button.append(translation);
        button.classList.add("tree-person-bilingual");
      }
      button.type = "button";
      if (person.sector !== undefined) button.classList.add(`tree-tone-${person.sector}`);
      button.dataset.person = person.id;
      button.title = bilingualText(displayName, displayNameHi);
      button.setAttribute("aria-label", button.title);
      button.style.left = person.x - TREE_CARD.width / 2 + "px";
      button.style.top = person.y + "px";
      button.style.width = TREE_CARD.width + "px";
      button.style.height = TREE_CARD.height + "px";
      cards.set(person.id, { button, x: person.x, y: person.y + TREE_CARD.height / 2 });
      elements.append(button);
    }
    scene.replaceChildren(elements);
  }

  const size = () => ({ width: viewport.clientWidth, height: viewport.clientHeight });
  const fitZoom = ({ width, height }) => Math.min(1,
    Math.max(1, width - 32) / layout.width, Math.max(1, height - 32) / layout.height);
  const clampZoom = (zoom, now) => Math.min(2, Math.max(fitZoom(now), zoom));
  const bounded = (offset, view, sceneSize) => sceneSize <= view
    ? (view - sceneSize) / 2
    : Math.min(30, Math.max(view - sceneSize - 30, offset));

  function paint() {
    const { width, height } = size();
    camera.x = bounded(camera.x, width, layout.width * camera.zoom);
    camera.y = bounded(camera.y, height, layout.height * camera.zoom);
    scene.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
    viewport.classList.toggle("tree-overview", camera.zoom < 0.46);
    if (circular) {
      scene.style.setProperty("--tree-overview-stroke", 0.65 / camera.zoom);
      scene.style.setProperty("--tree-branch-label-size", `${14 / camera.zoom}px`);
      scene.style.setProperty("--tree-branch-label-target", `${20 / camera.zoom}px`);
    }
    zoomLabel.value = Math.round(camera.zoom * 100) + "%";
  }

  function saveViewChange() {
    clearTimeout(viewChangeTimer);
    onViewChange();
  }

  function scheduleViewChange() {
    clearTimeout(viewChangeTimer);
    viewChangeTimer = setTimeout(saveViewChange, 120);
  }

  function readViewState() {
    const { width, height } = size();
    return {
      camera: [camera.zoom, (width / 2 - camera.x) / camera.zoom, (height / 2 - camera.y) / camera.zoom],
      expanded: focused ? [...lineageRelatives.querySelectorAll("details[open]")].map(details => details.dataset.lineage) : []
    };
  }

  function restoreViewState({ camera: savedCamera, expanded: openLists }) {
    clearTimeout(viewChangeTimer);
    expanded.clear();
    if (focused) {
      for (const details of lineageRelatives.querySelectorAll("details")) {
        const key = details.dataset.lineage;
        if (openLists.has(key)) expanded.add(key);
        details.open = expanded.has(key);
      }
    }
    if (!savedCamera) return;
    const [zoom, x, y] = savedCamera;
    const now = size();
    camera.zoom = clampZoom(zoom, now);
    camera.x = now.width / 2 - x * camera.zoom;
    camera.y = now.height / 2 - y * camera.zoom;
    atOverview = false;
    paint();
  }

  function fit() {
    const now = size();
    camera.zoom = fitZoom(now);
    camera.x = (now.width - layout.width * camera.zoom) / 2;
    camera.y = (now.height - layout.height * camera.zoom) / 2;
    atOverview = true;
    paint();
  }

  function center(id) {
    const card = cards.get(id);
    if (!card) return;
    const now = size();
    camera.zoom = Math.max(0.9, camera.zoom);
    camera.x = now.width / 2 - card.x * camera.zoom;
    camera.y = now.height / 2 - card.y * camera.zoom;
    atOverview = false;
    paint();
  }

  function frameImmediateFamily() {
    const relatives = direction => [...direction].filter(([, distance]) => distance === 1).map(([id]) => id);
    const visible = [activeId, ...relatives(lineage.ancestors), ...relatives(lineage.descendants)].map(id => cards.get(id));
    const xs = visible.map(card => card.x);
    const ys = visible.map(card => card.y);
    const left = Math.min(...xs) - TREE_CARD.width / 2;
    const right = Math.max(...xs) + TREE_CARD.width / 2;
    const top = Math.min(...ys) - TREE_CARD.height / 2;
    const bottom = Math.max(...ys) + TREE_CARD.height / 2;
    const { width, height } = size();
    const zoom = Math.min(1, (width - 32) / (right - left), (height - 32) / (bottom - top));
    if (zoom < 0.58) {
      center(activeId);
      return;
    }
    camera.zoom = zoom;
    camera.x = (width - (left + right) * zoom) / 2;
    camera.y = (height - (top + bottom) * zoom) / 2;
    atOverview = false;
    paint();
  }

  function select(id, reveal = false) {
    const changed = activeId !== id;
    clearTimeout(viewChangeTimer);
    if (changed) expanded.clear();
    const rebuild = changed && focused && layout;
    const restoreFocus = rebuild && scene.contains(document.activeElement);
    cards.get(activeId)?.button.removeAttribute("aria-current");
    for (const route of routesByPerson.get(activeId) || []) route.classList.remove("tree-route-active");
    activeId = id;
    if (rebuild) build();
    cards.get(id)?.button.setAttribute("aria-current", "true");
    for (const route of routesByPerson.get(id) || []) route.classList.add("tree-route-active");
    if (changed) {
      closeChoices();
      const person = data.people.get(id);
      updateParents(person);
      updateChildren(person);
      focusButton.disabled = !person;
    }
    if ((reveal || rebuild) && layout && viewport.clientWidth) {
      if (focused) frameImmediateFamily();
      else center(id);
    }
    if (restoreFocus) cards.get(id)?.button.focus({ preventScroll: true });
  }

  function closeChoices() {
    if (!choiceButton) return;
    choiceButton.setAttribute("aria-expanded", "false");
    choices.hidden = true;
    choiceButton = null;
  }

  function goToRelative(id) {
    onSelect(id, { revealInTree: true });
    cards.get(id)?.button.focus({ preventScroll: true });
  }

  function relativeNavigation(buttonId, from, role) {
    const button = find(buttonId);
    let ids = [];

    button.addEventListener("click", () => {
      const wasOpen = choiceButton === button;
      closeChoices();
      if (ids.length === 1) {
        goToRelative(ids[0]);
        return;
      }
      if (wasOpen || !ids.length) return;

      choices.replaceChildren(...ids.map(id => {
        const item = document.createElement("li");
        const choice = document.createElement("button");
        choice.type = "button";
        choice.className = "person-button";
        const { displayName, displayNameHi } = data.people.get(id);
        showBilingual(choice, displayName, displayNameHi);
        choice.addEventListener("click", () => goToRelative(id));
        item.append(choice);
        return item;
      }));
      choiceButton = button;
      button.setAttribute("aria-expanded", "true");
      choices.setAttribute("aria-labelledby", button.id);
      choices.hidden = false;
      choices.querySelector("button").focus({ preventScroll: true });
    });

    return person => {
      ids = person ? getRelativeIds(data.people, person, from, role) : [];
      button.disabled = !ids.length;
      if (ids.length > 1) {
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", choices.id);
      } else {
        button.removeAttribute("aria-expanded");
        button.removeAttribute("aria-controls");
      }
    };
  }

  const updateParents = relativeNavigation("tree-parents", "childOf", "parents");
  const updateChildren = relativeNavigation("tree-children", "parentIn", "children");

  navigation.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !choiceButton) return;
    choiceButton.focus({ preventScroll: true });
    closeChoices();
    event.preventDefault();
  });
  navigation.addEventListener("focusout", event => {
    if (!navigation.contains(event.relatedTarget)) closeChoices();
  });
  document.addEventListener("click", event => {
    if (!navigation.contains(event.target)) closeChoices();
  });

  function zoomAt(factor, from, to = from) {
    const zoom = clampZoom(camera.zoom * factor, size());
    camera.x = to.x - (from.x - camera.x) * zoom / camera.zoom;
    camera.y = to.y - (from.y - camera.y) * zoom / camera.zoom;
    camera.zoom = zoom;
    atOverview = false;
    paint();
  }

  function zoomFromCenter(factor) {
    const { width, height } = size();
    zoomAt(factor, { x: width / 2, y: height / 2 });
  }

  function point(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function gesture() {
    const [one, two] = pointers.values();
    return two ? {
      x: (one.x + two.x) / 2,
      y: (one.y + two.y) / 2,
      span: Math.hypot(one.x - two.x, one.y - two.y)
    } : one;
  }

  function pan(x, y) {
    camera.x += x;
    camera.y += y;
    atOverview = false;
    paint();
  }

  viewport.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    if (!pointers.size) {
      dragged = false;
      dragOrigin = point(event);
    }
    pointers.set(event.pointerId, point(event));
    event.target.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove", event => {
    if (!pointers.has(event.pointerId)) return;
    const before = gesture();
    pointers.set(event.pointerId, point(event));
    const after = gesture();
    if (pointers.size > 1) {
      dragged = true;
      zoomAt(after.span / (before.span || 1), before, after);
    } else {
      const start = dragged ? before : dragOrigin;
      if (!dragged && Math.hypot(after.x - start.x, after.y - start.y) < 5) return;
      dragged = true;
      pan(after.x - start.x, after.y - start.y);
    }
    viewport.classList.add("tree-dragging");
  });
  function releasePointer(event) {
    const released = pointers.delete(event.pointerId);
    if (!pointers.size) {
      viewport.classList.remove("tree-dragging");
      if (released && dragged) saveViewChange();
    }
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    viewport.addEventListener(type, releasePointer);
  }

  display.addEventListener("click", event => {
    const branch = event.target.closest("button[data-ancestor]");
    if (!branch || (dragged && event.detail && viewport.contains(branch))) return;
    onSelect(branch.dataset.ancestor);
    onFocusChange(true);
    focusButton.focus({ preventScroll: true });
  });
  display.addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("button[data-ancestor]")) {
      event.preventDefault();
      if (!event.repeat) event.target.click();
    }
  });
  viewport.addEventListener("click", event => {
    if (dragged && event.detail) return;
    const card = event.target.closest(".tree-person");
    if (!card) return;
    const id = card.dataset.person;
    onSelect(id, { revealInTree: focused });
    if (!focused && camera.zoom < 0.55) {
      center(id);
      saveViewChange();
    }
  });
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    zoomAt(Math.exp(-event.deltaY * units * 0.0018), point(event));
    scheduleViewChange();
  }, { passive: false });
  viewport.addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const moves = { ArrowUp: [0, 65], ArrowDown: [0, -65], ArrowLeft: [65, 0], ArrowRight: [-65, 0] };
    if (Object.hasOwn(moves, event.key)) pan(...moves[event.key]);
    else if (event.key === "+" || event.key === "=") zoomFromCenter(1.3);
    else if (event.key === "-") zoomFromCenter(1 / 1.3);
    else if (event.key === "0") fit();
    else return;
    event.preventDefault();
    if (event.repeat) scheduleViewChange();
    else saveViewChange();
  });
  viewport.addEventListener("focusin", event => {
    if (!event.target.matches(":focus-visible")) return;
    if (event.target.matches(".tree-branch-label")) {
      const label = event.target.getBoundingClientRect();
      const view = viewport.getBoundingClientRect();
      if (label.left < view.left || label.right > view.right || label.top < view.top || label.bottom > view.bottom) {
        pan((view.left + view.right - label.left - label.right) / 2,
          (view.top + view.bottom - label.top - label.bottom) / 2);
        scheduleViewChange();
      }
      return;
    }
    const card = cards.get(event.target.dataset.person);
    if (!card) return;
    const { width, height } = size();
    const x = camera.x + card.x * camera.zoom;
    const y = camera.y + card.y * camera.zoom;
    if (camera.zoom < 0.55 || x < 35 || x > width - 35 || y < 28 || y > height - 28) {
      center(event.target.dataset.person);
      scheduleViewChange();
    }
  });

  for (const [id, adjustCamera] of [
    ["tree-zoom-in", () => zoomFromCenter(1.3)], ["tree-zoom-out", () => zoomFromCenter(1 / 1.3)],
    ["tree-fit", fit], ["tree-center", () => center(activeId)]
  ]) {
    find(id).addEventListener("click", () => {
      adjustCamera();
      saveViewChange();
    });
  }
  focusButton.addEventListener("click", () => onFocusChange(!focused));
  new ResizeObserver(() => {
    const now = size();
    if (!layout || !now.width || !now.height) return;
    if (atOverview || camera.zoom < fitZoom(now)) fit();
    else if (previousSize) pan((now.width - previousSize.width) / 2, (now.height - previousSize.height) / 2);
    previousSize = now;
  }).observe(viewport);

  return {
    load(people, families) {
      clearTimeout(viewChangeTimer);
      expanded.clear();
      data = { people, families };
      if (layout) scene.replaceChildren();
      layout = null;
      activeId = null;
      cards.clear();
      routesByPerson.clear();
      previousSize = null;
      atOverview = false;
      camera.zoom = 1;
    },
    show(id, view, focusEnabled) {
      const nextCircular = view === "circular";
      const changed = circular !== nextCircular || focused !== focusEnabled;
      circular = nextCircular;
      focused = focusEnabled;
      if (!focused) expanded.clear();
      focusButton.setAttribute("aria-pressed", String(focused));
      fitButton.textContent = focused ? "Fit branch" : "Fit whole tree";
      closeChoices();
      if (!layout || changed) build();
      select(id, focused || !circular);
      if (!focused && circular) fit();
      previousSize = size();
    },
    select,
    readViewState,
    restoreViewState
  };
}
