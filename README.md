# Rampur Kalan Family Tree

Browse the people directory, grandparents and immediate family at the [GitHub Pages site](https://riteshsingh.github.io/familytree/). Open [Linear tree](https://riteshsingh.github.io/familytree/?view=tree) to pan, zoom, find someone by name, or select a person to read their details. You can also open `docs/index.html` directly in a browser.

The public site includes names, relationships, life events, notes and source citations. **Download GEDCOM** provides the complete published file, including English values and their Hindi translations.

The site displays English and Hindi together. Search by name in either language.

## Propose and review changes

On the site, use **Edit** beside a fact to propose a correction to that entry, including marriage dates, places, and notes. Use **Edit details** or **+ Note** on a person's profile for general changes. In **Immediate family**, use the add buttons beside the relationship groups. Use **+ Child** on a family record to start with that family selected, or **+** beside **People** to choose a family for a new child or explicitly add someone without a family link.

Use the English and Hindi fields to add or correct both versions in the same proposal. Existing translations are filled in when you edit. You can submit a Hindi correction on its own. New details need an English value, and Hindi is optional. Sex and email use shared fields.

Select **Auto-fill Hindi** after entering English. It fills missing Hindi and refreshes existing Hindi for any English values you add or edit. It uses matching entries from the GEDCOM and the browser’s on-device translator when available. To request a new suggestion for unchanged English, clear its Hindi field first. Review the suggestions before adding the change to your proposal. The browser may need to download a Hindi language pack on first use.

Choose **Add to proposal** after each edit or addition. Use **Review proposal** in the site header to check the draft, remove any unwanted changes, and open one GitHub issue. You can include up to 50 changes across people and families in one draft. The draft stays on the current page until you reload or clear it. For larger drafts, copy the issue text from the review window and paste it into GitHub. GitHub sign-in is required, and issues are public.

Use **+ Both parents** to propose a mother and father together. For each parent, select someone from the tree or enter a new name. One approval links both parents as partners in the same family and links the selected person as their child. When proposing one parent at a time, wait for the first parent to appear on the site, then select their family when adding the second parent.

When creating a relative, add any known birth and death details, sex, email, or notes in the same proposal. **+ Partner**, **+ Mother**, and **+ Father** also accept the new person’s parents and date and place of marriage in the family being linked. **+ Both parents** accepts details and grandparents for each new parent, plus the parents’ marriage. With **+ Child** and **+ Sibling**, choose the family the child or siblings share, add a parent if the role is open, and include the new person’s own partner and marriage if known. Each proposal goes through a single approval.

Maintainers review submissions in [GitHub Issues](https://github.com/RiteshSingh/familytree/issues). To accept all changes in an issue, apply the **approve-record** label once. The [approval workflow](https://github.com/RiteshSingh/familytree/actions/workflows/approve-record.yml) updates the GEDCOM and site data together, queues GitHub Pages publication, and closes the issue. If an issue changed after approval or any change in the proposal is invalid or stale, the workflow stops before publishing the batch. Review the current issue before removing and reapplying the label. Close declined issues without the approval label.

For proposals that need a pull request before publishing, run [Prepare a record proposal for review](https://github.com/RiteshSingh/familytree/actions/workflows/review-record.yml) with the issue number. Review the generated changes and merge the pull request to approve them. Keep the `Closes #…` reference to close the issue through GitHub.

Both workflows check generation placement in the Linear and Circular trees before committing the update. Children must be one generation after their parents, and partners and siblings must share a generation. If the check fails, the workflow log identifies the affected families and people.

If several proposals are ready, merge each pull request before preparing the next. If a branch falls behind and conflicts with a merged proposal, run the workflow again from `main`. If the same record changed since submission, ask for an updated proposal.

## Update the public tree

The published source of truth is `docs/rampur-kalan-family-tree.ged`. After an approved change, regenerate the site data from that file and commit both files together.

The GEDCOM is the source for English record values and Hindi translations, including translated dates. Hindi is stored with the corresponding field using the `_HINDI` extension. Approving a bilingual proposal updates those fields and rebuilds the site data from the GEDCOM.

```sh
node scripts/build-public.cjs docs/rampur-kalan-family-tree.ged
```

GitHub Pages uses **Deploy from a branch** with `main` and `/docs` under **Settings → Pages**.
