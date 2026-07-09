# Vibe Check

A GitHub Action that runs [`smith-check`](https://github.com/aismiths/smith-check) on every push or pull request — scanning AI-built projects for the same issues that consistently break AI-generated apps before launch (exposed secrets, RLS disabled, unverified Stripe webhooks, missing auth guards, and more).

Flags issues as inline annotations, a status check, and a PR comment that updates itself on every push instead of piling up.

## Usage

```yaml
# .github/workflows/vibe-check.yml
name: Vibe Check
on: [push, pull_request]

jobs:
  vibe-check:
    runs-on: ubuntu-latest
    permissions:
      pull-requests: write # only needed if comment_on_pr is true
    steps:
      - uses: actions/checkout@v4
      - uses: aismiths/vibe-check@v1
        with:
          fail_on: critical   # fail the workflow on critical-severity issues
          comment_on_pr: true # post/update a PR comment with the findings
```

## Inputs

| Input | Default | Description |
|---|---|---|
| `fail_on` | `critical` | Minimum severity that fails the workflow: `critical`, `high`, `medium`, `low`, or `none` (report only, never fail) |
| `comment_on_pr` | `true` | Post a summary comment on the PR, and keep it updated on later pushes instead of adding a new one each time |
| `working_directory` | `.` | Directory to scan |
| `smith_check_version` | `latest` | Pin a specific `smith-check` version if you want reproducible scans |
| `github_token` | `${{ github.token }}` | Token used to post the PR comment |

## Outputs

| Output | Description |
|---|---|
| `score` | Rescue score out of 100 |
| `failing` | Number of failing checks |
| `warnings` | Number of warning checks |

```yaml
      - uses: aismiths/vibe-check@v1
        id: vibe
      - run: echo "Score was ${{ steps.vibe.outputs.score }}"
```

## Why this exists

`smith-check` catches this stuff once, when you remember to run it. Vibe Check catches it every push, forever, without anyone having to remember — the same category of bug doesn't get to sneak back in through a later commit.

Findings below your `fail_on` threshold still show up as warnings — they don't block the build, they just stay visible.

## No extra dependencies

This action has zero npm dependencies of its own — it shells out to `npx smith-check` and uses Node's built-in `fetch` to talk to the GitHub API. Nothing to `npm install`, nothing extra in your supply chain.

## Related

- [`smith-check`](https://github.com/aismiths/smith-check) — the CLI this action wraps
- [`aismiths/rescue-guides`](https://github.com/aismiths/rescue-guides) — fixes for what it finds
- [aismiths.cloud](https://aismiths.cloud) — hire a vetted human builder for anything it can't fix by itself

## License

MIT
