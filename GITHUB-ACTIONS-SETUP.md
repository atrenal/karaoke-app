# Publishing the Docker image to GHCR

`.github/workflows/docker-publish.yml` builds the image and pushes it to the GitHub
Container Registry as `ghcr.io/<owner>/karaoke-party` (for this repository,
`ghcr.io/atrenal/karaoke-party`). It needs no secrets: it signs in with the
workflow's own `GITHUB_TOKEN`, which has `packages: write`.

## When it runs

- Every push to `main` (or `master`): tags `main` and `latest`.
- Every tag like `v1.2.3`: tags `1.2.3`, `1.2` and `1`.
- Manually, from the Actions tab (**Run workflow**).
- Pull requests only build the image; they don't push.

Images are built for `linux/amd64` and `linux/arm64`.

## First publish

1. Merge to `main`, or run the workflow manually. The first run creates the package.
2. The package starts private. To let a server pull it without signing in, open the
   package on GitHub (profile, **Packages**, `karaoke-party`), then **Package
   settings** and **Change visibility** to public.
3. Link the package to the repository from the same settings page, if GitHub didn't.

## Using the published image

```bash
docker pull ghcr.io/atrenal/karaoke-party:latest
```

For a private package, sign in first with a personal access token that has the
`read:packages` scope:

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u <your-github-username> --password-stdin
```

To run it with Compose instead of building locally, replace `build: .` and `image:`
in `docker-compose.yml` with `image: ghcr.io/atrenal/karaoke-party:latest`.

## Troubleshooting

- **"denied: permission_denied" on push:** in the repository's **Settings**,
  **Actions**, **General**, set **Workflow permissions** to allow read and write.
- **The pull fails with "unauthorized":** the package is private; make it public or
  sign in as above.
