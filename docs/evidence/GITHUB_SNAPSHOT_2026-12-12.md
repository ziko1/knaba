# KNABA GitHub snapshot — 2026-12-12

## Snapshot identity

- Repository: https://github.com/ziko1/knaba
- Snapshot branch: `snapshot/knaba-complete-20261212`
- Source integration branch: `integration/knaba-candidate-20261212`
- Source commit: `a193f4e8557677c147c0cd61633e96e6746fd902`
- Source Git tree: `deac6fb05a38c5d1b871ead35d4495cd6809fd60`
- Inventory at source tree: 2,209 files, 229 directories, 45,422,431 bytes.
- The recursive Git tree response was complete (not truncated).
- Server source branch `feat/knaba-server-production-20261210`: 2,175 files, 227 directories.
- Integration candidate is 3 commits ahead of that server source branch; 38 paths differ/add evidence, with no commits behind.

## Included project areas

The source Git tree contains the KNABA corporate site, ERP/server application, Android source, project documentation, workflows, tests, configuration examples, and QA/evidence archives. All listed files are Git objects reachable from the source commit above.

## Verification evidence

- GitHub Actions run: https://github.com/ziko1/knaba/actions/runs/48901222822
- Run conclusion: `success` for source commit `a193f4e8557677c147c0cd61633e96e6746fd902`.
- CI job groups completed successfully for root/site/server, isolated Docker first-start, browser-rendered site, ERP build and PostgreSQL tests.
- Browser artifact: `knaba-browser-a193f4e8557677c147c0cd61633e96e6746fd902-1`, SHA-256 `d00f67f4bd7b718797431f0cfa4dd24bcb8c5d6aa58e376b8580423ab310f981`.
- Server artifact: `knaba-server-a193f4e8557677c147c0cd61633e96e6746fd902-1`, SHA-256 `e4084fdaab1405695e3ba43f06b9b8b376c0c32c379427b2b289a566a8aeca66`.
- PR #157 remains an open Draft; this snapshot does not merge it.

## Secret and binary inventory limits

- Only `corporate-site/.env.example` and `erp/.env.example` are present as environment files; no populated `.env` file was found by repository path inventory.
- No files with common private-key/keystore extensions (`.pem`, `.key`, `.p12`, `.pfx`, `.keystore`, `.jks`) or common credential filenames were found by path inventory.
- This path inventory is not a full content-based secret scan. GitHub Secret Scanning status was not independently verified; review history and rotate any credential ever committed if exposure is suspected.
- No installable APK, AAB, or IPA file is present in this Git tree. The two CI artifacts above are temporary build/test archives, not proof of a signed installable mobile release.
- This snapshot records the GitHub repository state only. It cannot certify untracked files on a local workstation, NAS, or server that were not committed to GitHub.

## Safety boundary

- Original branches and source history are preserved.
- No force push, deletion, merge to `main`, production deployment, live-data migration, or provider activation was performed.
- Treat this as a source snapshot, not production/device-release acceptance.
