---
name: badge
description: Add the Revenant dependency graveyard badge to the project README. Use when asked for a dependency health badge or to show the graveyard status in the README.
---

# Badge: show the graveyard in your README

The badge shows the count of dead dependencies for a public GitHub repo, for example "graveyard: 0 dead". It links to the repo's public graveyard page.

## Steps

1. Find the GitHub `<owner>/<repo>` from `git remote get-url origin`. If there is no GitHub remote, ask the user for it.
2. Use the public Revenant app at `https://revenant-jet.vercel.app`. Use a different URL only if the user says they host their own Revenant deployment; then use exactly what they give you, with no trailing slash.
3. Build this markdown, with `<owner>` and `<repo>` filled in:

```markdown
[![Revenant graveyard](https://revenant-jet.vercel.app/badge/<owner>/<repo>)](https://revenant-jet.vercel.app/r/<owner>/<repo>)
```

4. Open `README.md`. If a Revenant badge for the same repo is already there, say so and change nothing. Otherwise add the line directly under the top-level title, next to any existing badges.
5. Show the diff. Do not commit unless the user asks.

## Notes

- The badge covers public GitHub repos only. For a private or missing repo it reads "graveyard: unknown". Tell the user that and stop unless they still want it.
- The badge image is cached for about 6 hours, so a change may take that long to show.
