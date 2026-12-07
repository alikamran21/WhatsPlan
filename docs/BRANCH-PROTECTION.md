# Branch protection for `main` (NFR-21, NFR-12)

NFR-21 says the CI pipeline shall block merging when any test fails. The workflow
(`.github/workflows/ci.yml`) already refuses to **deploy** unless the secret scan, server tests and
web build pass. Blocking the **merge** is a GitHub repository setting, so a repository admin must
turn it on once.

## Set-up (GitHub → repository → Settings → Branches → Add branch protection rule, or Rulesets)

- **Branch name pattern:** `main`
- **Require a pull request before merging:** on
  - **Required approvals:** 1. A change to a security requirement needs a second reviewer
    (SRS 8.3), so at least one approval from the other team member.
  - **Dismiss stale approvals when new commits are pushed:** on
- **Require status checks to pass before merging:** on
  - **Require branches to be up to date before merging:** on
  - **Required checks:** `Secret scan (gitleaks, full history)`, `Server tests + coverage gate`,
    `Website build`
- **Do not allow bypassing the above settings:** on, admins included
- **Allow force pushes / deletions:** off

## Check it (NFR-21 metric: "branch protection on main checked")

Open a pull request whose only change breaks one server test (for example, flip an expected status
code), and confirm two things:

1. The **Merge** button stays disabled.
2. The `deploy` job never runs.

Then close the pull request without merging. Record the date of the check in
[CHANGE-LOG.md](CHANGE-LOG.md) or the sprint notes.

> Note: until this rule is on, pushing directly to `main` still runs the full pipeline, and the
> deploy only happens if every check passes.
