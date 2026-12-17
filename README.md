# Rampur Kalan Family Tree

Browse the people directory, grandparents and immediate family at the [GitHub Pages site](https://riteshsingh.github.io/familytree/). Open [Full family tree](https://riteshsingh.github.io/familytree/?view=tree) to pan, zoom, find someone by name, or select a person to read their details. You can also open `docs/index.html` directly in a browser.

The public site includes names, relationships, life events, notes and source citations. **Download original GEDCOM** provides the complete Ancestry export. **Open GEDCOM** lets you view another file locally in your browser.

## Update the public tree

Run the command below with Node.js from the repository root. It generates `docs/family-data.js` and copies the complete GEDCOM into the public site. Review both files before committing them.

```sh
node scripts/build-public.cjs "Rampur Kalan Family Tree.ged"
```

GitHub Pages uses **Deploy from a branch** with `main` and `/docs` under **Settings → Pages**.
