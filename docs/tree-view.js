"use strict";

function createFamilyTreeView(container, onSelect) {
  const find = id => container.querySelector("#" + id);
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
  const camera = { x: 0, y: 0, zoom: 1 };
  let data;
  let layout;
  let activeId;
  let choiceButton;
  let focused = false;
  let atOverview = false;
  let dragged = false;
  let dragOrigin;
  let previousSize;

  function svgElement(tag, attributes) {
    const element = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function routeFamily({ parents, children }, svg) {
    const members = [...new Set([...parents, ...children])];
    const deepestParent = parents.length ? Math.max(...parents.map(p => p.y + TREE_CARD.height)) : 0;
    const nearestChild = children.length ? Math.min(...children.map(p => p.y)) : Infinity;
    const rail = children.length ? Math.max(deepestParent + 12, nearestChild - 26) : deepestParent + 21;
    const xs = members.map(person => person.x);
    const stems = parents.map(p => `M ${p.x} ${p.y + TREE_CARD.height} V ${rail}`)
      .concat(children.map(p => `M ${p.x} ${p.y} V ${rail}`));
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const group = svgElement("g", { class: "tree-route" });
    group.append(
      svgElement("path", { d: [...stems, `M ${left} ${rail} H ${right}`].join(" ") }),
      svgElement("circle", { cx: (left + right) / 2, cy: rail, r: 3.3 })
    );
    svg.append(group);
    for (const person of members) {
      if (!routesByPerson.has(person.id)) routesByPerson.set(person.id, []);
      routesByPerson.get(person.id).push(group);
    }
  }

  function build() {
    const { people, families } = focused ? focusFamilyBranch(data.people, activeId) : data;
    layout = layoutFamilyTree(people, families);
    cards.clear();
    routesByPerson.clear();
    scene.style.width = layout.width + "px";
    scene.style.height = layout.height + "px";
    const links = svgElement("svg", {
      class: "tree-links", width: layout.width, height: layout.height, "aria-hidden": "true"
    });
    for (const family of layout.families) routeFamily(family, links);
    const elements = document.createDocumentFragment();
    elements.append(links);
    for (const person of layout.people) {
      const button = document.createElement("button");
      const label = document.createElement("span");
      label.textContent = data.people.get(person.id).displayName;
      button.append(label);
      button.type = "button";
      button.className = "tree-person";
      button.dataset.person = person.id;
      button.title = label.textContent;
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
  const fitZoom = ({ width, height }) => Math.min(1, (width - 32) / layout.width, (height - 32) / layout.height);
  const bounded = (offset, view, sceneSize) => sceneSize <= view
    ? (view - sceneSize) / 2
    : Math.min(30, Math.max(view - sceneSize - 30, offset));

  function paint() {
    const { width, height } = size();
    camera.x = bounded(camera.x, width, layout.width * camera.zoom);
    camera.y = bounded(camera.y, height, layout.height * camera.zoom);
    scene.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
    viewport.classList.toggle("tree-overview", camera.zoom < 0.46);
    zoomLabel.value = Math.round(camera.zoom * 100) + "%";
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

  function select(id, reveal = false) {
    const changed = activeId !== id;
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
    if ((reveal || rebuild) && layout && viewport.clientWidth) center(id);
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
        choice.textContent = data.people.get(id).displayName;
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
    const zoom = Math.min(2, Math.max(fitZoom(size()), camera.zoom * factor));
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
    pointers.delete(event.pointerId);
    if (!pointers.size) viewport.classList.remove("tree-dragging");
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    viewport.addEventListener(type, releasePointer);
  }

  viewport.addEventListener("click", event => {
    if (dragged && event.detail) return;
    const card = event.target.closest(".tree-person");
    if (!card) return;
    const id = card.dataset.person;
    onSelect(id);
    if (camera.zoom < 0.55) center(id);
  });
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    zoomAt(Math.exp(-event.deltaY * units * 0.0018), point(event));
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
  });
  viewport.addEventListener("focusin", event => {
    const card = cards.get(event.target.dataset.person);
    if (!card || !event.target.matches(":focus-visible")) return;
    const { width, height } = size();
    const x = camera.x + card.x * camera.zoom;
    const y = camera.y + card.y * camera.zoom;
    if (camera.zoom < 0.55 || x < 35 || x > width - 35 || y < 28 || y > height - 28) {
      center(event.target.dataset.person);
    }
  });

  find("tree-zoom-in").addEventListener("click", () => zoomFromCenter(1.3));
  find("tree-zoom-out").addEventListener("click", () => zoomFromCenter(1 / 1.3));
  fitButton.addEventListener("click", fit);
  find("tree-center").addEventListener("click", () => center(activeId));
  focusButton.addEventListener("click", () => {
    closeChoices();
    focused = !focused;
    focusButton.setAttribute("aria-pressed", String(focused));
    fitButton.textContent = focused ? "Fit branch" : "Fit whole tree";
    build();
    select(activeId, true);
  });
  new ResizeObserver(() => {
    const now = size();
    if (!layout || !now.width || !now.height) return;
    if (atOverview || camera.zoom < fitZoom(now)) fit();
    else if (previousSize) pan((now.width - previousSize.width) / 2, (now.height - previousSize.height) / 2);
    previousSize = now;
  }).observe(viewport);

  return {
    load(people, families) {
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
    show(id) {
      if (!layout) build();
      select(id, true);
      previousSize = size();
    },
    select
  };
}
