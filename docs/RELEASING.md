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

   For the first release, skip this step: everything already says `0.1.0`.

2. Commit: `git commit -am "Release 0.2.0"`.
3. Write what's new, in plain words, in a file outside the repository (say `notes.md`). Markdown works. These notes go on the release page **and** into Faber's update dialog, and they can't be changed for the update dialog after the build, so write them first.
4. Tag with the notes as the tag's message, then push:

   ```sh
   git tag -a v0.2.0 --cleanup=verbatim -F notes.md
   git push && git push origin v0.2.0
   ```

   `--cleanup=verbatim` keeps lines that start with `#` (Markdown headings), which git would otherwise drop. The workflow refuses a tag without a message (`-a` and `-F` or `-m`) and a tag that doesn't match the version in `tauri.conf.json`.

5. Wait for the **Release** workflow to finish (about 15 minutes; **Actions** tab), then open the draft under **Releases** and check that every installer is there.
6. Click **Publish release**. From then on, installed copies find the update when they open, and twice a day while running.

If the workflow fails, fix the problem, then move the tag to the new commit and push it again: `git tag -d v0.2.0 && git push origin :v0.2.0`, delete the draft release, and repeat step 4.

## The landing page

The website in `docs/site/` (https://fabianharizi.github.io/faber-mc/) needs no change for a release: when someone opens it, it asks GitHub for the newest published release and points each download button at the right file. Two things keep that working:

- The installers' names keep their endings: `x64-setup.exe`, `.msi`, `aarch64.dmg`, `x64.dmg`, `.AppImage`, `.deb`, `.rpm`. If Tauri ever names them differently, update the `pick` list in `docs/site/main.js`.
- Releases are published as normal releases. The page (like the updater) doesn't see drafts or pre-releases.

If GitHub can't be reached, the buttons fall back to the v0.1.0 files. Changes pushed to `docs/site/` go live by themselves through `.github/workflows/pages.yml`.

## Before the first public release

- [x] Choose a license and add a `LICENSE` file (GPL-3.0).
- [x] Make the repository public.
- [x] Add the signing key secret above.
- [x] Add screenshots to the README.
- [ ] Test the installers on a real Windows, macOS and Linux machine (see PLAN.md, Step 7).
