---
name: badge
description: Add the Revenant dependency graveyard badge to the project README. Use when asked for a dependency health badge or to show the graveyard status in the README.
---

# Badge: show the graveyard in your README

The badge shows the count of dead dependencies for a public GitHub repo, for example "graveyard: 0 dead".

## Steps

1. Find the GitHub `<owner>/<repo>` from `git remote get-url origin`. If there is no GitHub remote, ask the user for it.
2. **Ask the user for the deployed Revenant app URL** (for example `https://example.com`, no trailing slash). Do not guess it and do not reuse a URL from memory. If they do not have one, stop and say so.
3. Build this markdown, with `<app-url>`, `<owner>` and `<repo>` filled in:

```markdown
[![graveyard](https://<app-url>/badge/<owner>/<repo>)](https://<app-url>/r/<owner>/<repo>)
```

   `<app-url>` is the host without a scheme in this template. If the user gave a full URL with `https://`, do not repeat the scheme.
4. Open `README.md`. If the same badge is already there, say so and change nothing. Otherwise add the line directly under the top-level title, next to any existing badges.
5. Show the diff. Do not commit unless the user asks.

## Notes

- The badge covers public GitHub repos only.
- The badge image is cached for about 6 hours, so a change may take that long to show.
