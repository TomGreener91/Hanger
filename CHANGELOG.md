# [1.6.0](https://github.com/TomGreener91/Hanger/compare/v1.5.1...v1.6.0) (2026-12-24)


### Features

* optional encryption of secrets on the share ([49e09b2](https://github.com/TomGreener91/Hanger/commit/49e09b2708ccec10c985e355f9a86a810e943fe3))

## [1.5.1](https://github.com/TomGreener91/Hanger/compare/v1.5.0...v1.5.1) (2026-12-23)


### Bug Fixes

* remove the default application menu from installed builds ([98b46ae](https://github.com/TomGreener91/Hanger/commit/98b46aef6779bc9dd9ed4588eb17c9fb66750781))
* use the single-deck icon in the tray and three decks on the site ([#5](https://github.com/TomGreener91/Hanger/issues/5)) ([7af99ed](https://github.com/TomGreener91/Hanger/commit/7af99ed733a15a6e19f5d0079bfe26d9b326f7f4))

# [1.5.0](https://github.com/TomGreener91/Hanger/compare/v1.4.0...v1.5.0) (2026-12-23)


### Features

* project floorplans and a new brand mark ([#3](https://github.com/TomGreener91/Hanger/issues/3)) ([930e6b8](https://github.com/TomGreener91/Hanger/commit/930e6b8d821749061fff580436b45039dd510398))

# [1.4.0](https://github.com/TomGreener91/Hanger/compare/v1.3.0...v1.4.0) (2026-12-21)


### Features

* **site:** add a github pages landing page with a release-stamped download link ([89dd5a8](https://github.com/TomGreener91/Hanger/commit/89dd5a8c12d78d30c95c85385a371e39d952ef1b))

# [1.3.0](https://github.com/TomGreener91/Hanger/compare/v1.2.2...v1.3.0) (2026-12-14)


### Features

* minimize to the system tray when closing the window ([0034225](https://github.com/TomGreener91/Hanger/commit/0034225f7c47278d641c286f9908618a54bdd5f1))

## [1.2.2](https://github.com/TomGreener91/Hanger/compare/v1.2.1...v1.2.2) (2026-12-11)


### Bug Fixes

* refine updater error messaging and clean up project card/sidebar UI ([6876930](https://github.com/TomGreener91/Hanger/commit/6876930d2aa54dfe82ec993a2d1dc88f580892de))
* retry transient EPERM/EBUSY renames on Windows network shares ([5aa7580](https://github.com/TomGreener91/Hanger/commit/5aa75800df10f0e70287bf6a79eab9f6a7a8f150))

## [1.2.1](https://github.com/TomGreener91/Hanger/compare/v1.2.0...v1.2.1) (2026-12-11)


### Bug Fixes

* disable HTTP/2 in Electron to prevent Zscaler protocol errors ([9337d91](https://github.com/TomGreener91/Hanger/commit/9337d9184ec71459e96d388292fcff5c2dcedd49))

# [1.2.0](https://github.com/TomGreener91/Hanger/compare/v1.1.0...v1.2.0) (2026-12-11)


### Features

* **installer:** replace the Squirrel installer with an NSIS wizard ([55f5347](https://github.com/TomGreener91/Hanger/commit/55f5347ce1406d305388849313fc9cbe6f822b5f))
* **ui:** show a loading screen while the app starts ([d1b7bd6](https://github.com/TomGreener91/Hanger/commit/d1b7bd62aa782e8e8878baba006a852f479a8abc))

# [1.1.0](https://github.com/TomGreener91/Hanger/compare/v1.0.1...v1.1.0) (2026-12-08)


### Bug Fixes

* **secrets:** enable Merge once every conflicting variable has a choice ([fad105a](https://github.com/TomGreener91/Hanger/commit/fad105ab031c21f19bb4d8d0a1e20551d96e331f))
* **ui:** tidy the Projects header and toolbar into two responsive rows ([4d43067](https://github.com/TomGreener91/Hanger/commit/4d4306781f53552bead1c86a702f19e0af9ef875))


### Features

* browser preview merges secrets like the app; rename Sync Hub ([c7473e9](https://github.com/TomGreener91/Hanger/commit/c7473e97ecacf8d52d33c32eee8159f085fa87bf))
* **git:** add a git tab, per-project git status and sidebar indicators ([5217bb4](https://github.com/TomGreener91/Hanger/commit/5217bb4281da0697232307582373f1663e87e7e3))
* **secrets:** pick one side for every conflicting variable at once ([45b15a9](https://github.com/TomGreener91/Hanger/commit/45b15a9491201635f3ed61c18de64350fce11ea7))
* **ui:** show project status as secrets and git icons instead of dots ([b6a2d7a](https://github.com/TomGreener91/Hanger/commit/b6a2d7a86fb8576f71bdf2cb7420d6b6cb17b90c))
* **ui:** sidebar lists recently opened clones instead of pins ([2642055](https://github.com/TomGreener91/Hanger/commit/264205587d3f10864fdd778ce46257612d762b02))
* **ui:** sidebar project list, sync status across projects and a calmer shell ([cea4ba7](https://github.com/TomGreener91/Hanger/commit/cea4ba7d4567cffde834f58655e96111bb21a646))
* **ui:** sidebar shows your working set, plus a themed grouping menu ([286044c](https://github.com/TomGreener91/Hanger/commit/286044c25294d9fa623ac02f2d8cabb5508dae88))

## [1.0.1](https://github.com/TomGreener91/Hanger/compare/v1.0.0...v1.0.1) (2026-12-08)


### Bug Fixes

* **build:** set package author so the Squirrel installer builds ([9e8b7ee](https://github.com/TomGreener91/Hanger/commit/9e8b7eed132664d740c1478e6a4e7e9afdbd6dcd))

# 1.0.0 (2026-12-07)


### Bug Fixes

* add missing closing brace in ProjectOverviewTab.vue ([bddc75b](https://github.com/TomGreener91/Hanger/commit/bddc75b9a093a1e07799ab2fbfeb72e3508c136d))
* harden IPC security, add 3-way secrets sync and surface errors ([d6821ba](https://github.com/TomGreener91/Hanger/commit/d6821ba9c28c5a1ae6397dbddac76a853d0f8b54))
* harden sync, IPC and share writes for production ([d9936c4](https://github.com/TomGreener91/Hanger/commit/d9936c4df9d847fe6f3a740e358495045c613315))
* reconcile bookmarks with portal.json, return serverSynced state, and render dynamic sync badge ([0506120](https://github.com/TomGreener91/Hanger/commit/050612043d77baaa106a12c576ab5c9ae273dd37))
* unwrap Vue reactive proxy objects before IPC clone and implement three-way smart merge on push ([764f8e7](https://github.com/TomGreener91/Hanger/commit/764f8e7f5ebda664d3caee714f1b0adb2cb3b954))
* use file mtime tie-breaking in link reconciliation and prevent read-only handlers from overwriting server portal.json ([0c55aca](https://github.com/TomGreener91/Hanger/commit/0c55aca3d56a5d07fc4e799dc24692926467d9d3))


### Features

* add 3-way merge conflict detection and resolution modal for project hub ([f3505f3](https://github.com/TomGreener91/Hanger/commit/f3505f3337ae7ea2fb818b46c70ec6bfc652bad2))
* add explicit Pull Project and Push Project controls for manual portal sync ([71b6ec2](https://github.com/TomGreener91/Hanger/commit/71b6ec2b252ee92b6460ad789855742c1d5de927))
* enhance project lifecycle, remote repo workflows and hub layout ([3c3d749](https://github.com/TomGreener91/Hanger/commit/3c3d749098df2c0a461838a4d4e74b7a3c73c81c))
* initial CD Dev Project Management setup with secrets sync ([520bf48](https://github.com/TomGreener91/Hanger/commit/520bf4893e092f74589e632e806f11468f0fae78))
* isolate secrets into remote secrets subfolder and sync portal metadata to portal.json ([d1a1180](https://github.com/TomGreener91/Hanger/commit/d1a1180571e5e2cf547d605856ad81f0f9bb81a4))
* move project hub sync into sidebar with unified bi-directional sync button ([eed33ba](https://github.com/TomGreener91/Hanger/commit/eed33bad44f0b036c2dd2247a2d6267caf144840))
* per-variable conflicts, repo-less projects, tags and sandbox testing ([e86edb3](https://github.com/TomGreener91/Hanger/commit/e86edb343c268d2ddbaa64e398d03fc60b5b0f67))
* rebrand to Hangar with a new icon, audit fixes and Electron 44 ([76c41b4](https://github.com/TomGreener91/Hanger/commit/76c41b4d2f7ea81a115d504a49a84d7adf09af6d))
* streamline sidebar Sync Hub button and unify secrets sync with auto-merge ([2321384](https://github.com/TomGreener91/Hanger/commit/2321384964f3ec3f1f2cfdcc1b8e25da60f1a642))
* user-triggered app updates from a new Settings page ([51dae6b](https://github.com/TomGreener91/Hanger/commit/51dae6bdd37bf4db135811b21fb44ebbe3341a8e))
