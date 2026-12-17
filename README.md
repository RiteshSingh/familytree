# Rampur Kalan Family Tree

Browse the people directory, grandparents and immediate family at the [GitHub Pages site](https://riteshsingh.github.io/familytree/). Open [Full family tree](https://riteshsingh.github.io/familytree/?view=tree) to pan, zoom, find someone by name, or select a person to read their details. You can also open `docs/index.html` directly in a browser.

The public site includes names, relationships, life events, notes and source citations. **Download GEDCOM** provides the complete published file, including reviewed changes.

## Propose and review changes

On the site, use **Edit details** or **+ Note** on a person's profile. Under **Immediate family**, use **+ Mother**, **+ Father**, **+ Partner**, or **+ Child** to link someone already in the tree or add someone new. Use **Edit** on a family record to change marriage details, or **+** beside **People** to add a standalone person. Prepare the proposal and submit the prefilled GitHub issue. GitHub sign-in is required, and issues are public.

Maintainers review submissions in [GitHub Issues](https://github.com/RiteshSingh/familytree/issues). For a proposal ready to prepare, run [Prepare a record proposal for review](https://github.com/RiteshSingh/familytree/actions/workflows/review-record.yml) on `main` with the issue number. The run summary links to a pull request with the GEDCOM and regenerated site data. Review the changes, keep the `Closes #…` reference, and merge the pull request to approve publication. Close declined issues without merging.

If several proposals are ready, merge each pull request before preparing the next. If a branch falls behind and conflicts with a merged proposal, run the workflow again from `main`. If the same record changed since submission, ask for an updated proposal.

## Update the public tree

The published source of truth is `docs/rampur-kalan-family-tree.ged`. After an approved change, regenerate the site data from that file and commit both files together.

```sh
node scripts/build-public.cjs docs/rampur-kalan-family-tree.ged
```

GitHub Pages uses **Deploy from a branch** with `main` and `/docs` under **Settings → Pages**.
