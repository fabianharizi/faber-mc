# Releasing

Releases are built by [`.github/workflows/release.yml`](../.github/workflows/release.yml) when a version tag is pushed. It makes a **draft** release with the installers for Windows, macOS (Apple Silicon and Intel) and Linux, plus `latest.json`, which installed copies of Faber read to find updates.

## Once: the updater key

Updates are only installed when they're signed with Faber's updater key. The public half is in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`); the private half must stay secret.

1. The key is in `~/.tauri/faber-updater.key` on the computer that made it. **Back it up** (a password manager is a good place). If it's lost, installed copies can't be updated anymore, and everyone has to download Faber again by hand.
2. In the GitHub repository: **Settings → Secrets and variables → Actions → New repository secret**:
   - `TAURI_SIGNING_PRIVATE_KEY`: the contents of `faber-updater.key`.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the key's password. Skip it if the key has none: GitHub won't save an empty secret, and a missing one reads as empty, which is right.

Installed copies download updates from the repository's GitHub Releases, so the repository has to be **public** for updates and downloads to work.

## Each release

1. Pick the version (`0.2.0`) and set it in all three places:
   - `src-tauri/tauri.conf.json` → `version`
   - `src-tauri/Cargo.toml` → `version` (then run `cargo check` to update `Cargo.lock`)
   - `package.json` → `version`
2. Commit: `git commit -am "Release 0.2.0"`.
3. Tag and push: `git tag v0.2.0 && git push && git push origin v0.2.0`.
   The workflow refuses a tag that doesn't match the version in `tauri.conf.json`.
4. Wait for the **Release** workflow to finish (about 15 minutes), then open the draft under **Releases**.
5. Write what's new, in plain words, in the release notes. Faber shows them in its update dialog.
6. Click **Publish release**. From then on, installed copies find the update when they open, and twice a day while running.

## Before the first public release

- [x] Choose a license and add a `LICENSE` file (GPL-3.0).
- [ ] Make the repository public.
- [ ] Add the two secrets above.
- [ ] Add screenshots to the README.
- [ ] Test the installers on a real Windows, macOS and Linux machine (see PLAN.md, Step 7).
