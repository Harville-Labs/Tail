# Releasing

Merging to `main` builds and publishes nothing. Pull requests run the checks, the image build, the Helm cluster tests, and the docs build; once those pass and the change merges, it waits on `main` for the next release.

## Cut a release

Run the **Release** workflow from `main`, in the Actions tab or with:

```sh
gh workflow run release.yml -f version=1.2.3
```

Use SemVer. A version with a suffix, like `1.3.0-rc.1`, is a prerelease. The workflow:

1. Sets the version in every `package.json` and in the Helm chart's `version` and `appVersion` with `scripts/set-version.sh`.
2. Commits that to `main` as `chore(release): v1.2.3`, tags it `v1.2.3`, and pushes both. It stops if the tag already exists.
3. Builds the image for amd64 and arm64 from the tag and pushes `ghcr.io/harville-labs/tail:1.2.3`. A stable release also moves `latest`.
4. Packages the chart, checks it points at that image, and pushes it to `oci://ghcr.io/harville-labs/charts/tail`.
5. Publishes this docs site to GitHub Pages.
6. Creates the GitHub release with notes generated from the merged pull requests.

The release commit is pushed with the workflow's own token, so it doesn't start another run.

## If a step fails

The tag is pushed before anything is published. When a later step fails because of a flaky runner, re-run the failed jobs from the workflow run. When it fails because of the code, fix it in a pull request and release the next patch version; don't move or reuse a tag.
