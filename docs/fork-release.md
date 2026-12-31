# Fork Release Maintenance

This fork publishes its own GitHub Releases and its own Tauri updater feed.

## Current fork settings

- GitHub repository: `88lin/lessAI`
- Updater endpoint: `https://github.com/88lin/lessAI/releases/latest/download/latest.json`
- Stable base version in repo config: `0.4.0`

## Signing key

- Public key is stored in `src-tauri/tauri.conf.json`.
- Private key should stay outside the repository.
- Local private key path used on this machine:
  `C:\Users\Computer\.lessai-release\88lin\tauri-signing.key`

## GitHub Actions secrets

Set the updater signing key on the repository:

```powershell
$secret = Get-Content C:\Users\Computer\.lessai-release\88lin\tauri-signing.key -Raw
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo 88lin/lessAI --body $secret
```

If the key is password-protected, also set:

```powershell
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --repo 88lin/lessAI
```

## Automatic package publishing

When you push to `master`, GitHub Actions:

1. Reads the base version from `src-tauri/tauri.conf.json`.
2. Publishes the first fork release as `v0.4.0` if that tag does not exist.
3. Publishes later fork releases as `v0.4.0.1`, `v0.4.0.2`, and so on.
4. Uses Tauri-compatible internal versions such as `0.4.0` and `0.4.0-1`.
5. Builds Windows, Linux, and macOS installers.
6. Publishes a GitHub Release with installers, signatures, `latest.json`, `system-packages.json`, and checksums.

There is also a scheduled fallback every 15 minutes. If a `master` push does not start Actions immediately, GitHub will still detect the new HEAD and publish one automatic package release for that commit.

## Manual stable release

If you want a manually controlled version number, create and push a `v*` tag.

```powershell
git tag v0.4.0
git push origin v0.4.0
```

## macOS runner strategy

GitHub 托管的 macOS ARM64（Apple Silicon）标准机池容量紧张时，`macos-latest` / `macos-15` 原生 ARM64 任务可能长时间排队失败。本仓库打包流水线改用标准免费 Intel 构建标签 `macos-15-intel` 领取机器，并在机上交叉编译 `aarch64-apple-darwin` 目标：产物为原生 ARM64 Mach-O（经 `lipo` 校验），`ci-meta.json` 与更新器 `latest.json` 均写入 `darwin-aarch64`，同时跳过非本机架构的进程直接启动测试。workflow_dispatch 不填写 `release_tag` 时只做打包冒烟验证，不发布 Release。

## Suggested sync flow

```powershell
git fetch upstream --tags
git checkout master
git merge --ff-only upstream/master
git push origin master
```
