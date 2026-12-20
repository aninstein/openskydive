# Building a release

Use a clean Apple Silicon build host with macOS 14+, Swift command line tools, Node.js 22.19+ and npm. These are maintainer requirements. The binaries run without a compiler. Keep the version in package.json and package-lock.json aligned, and update the pinned download links in the guides and site before building.

```sh
npm ci
npm test
npm run release:pack
npm run release:test
npm run release:test -- --hosts
```

The last command also requires Codex CLI, Claude Code, TRAE CLI and DSH. It installs the bundles into temporary profiles. The smoke test calls the local status operation, checks package versions and verifies the signed native files. It does not grant permissions or send a task to a model.

The packer verifies both native architectures, the application version, signatures and the pinned Node archive. `dist/release` contains two npm tarballs, a self-contained plugin archive, a Homebrew bottle, its formula and checksums. Use the staged tarballs for distribution. They contain neither lifecycle scripts nor development dependencies. The CLI and DSH use the host's Node runtime. The plugin archive and bottle include the Apple Silicon Node runtime.

For a versioned release, publish the matching source tag and the files listed in SHA256SUMS alongside SHA256SUMS. Never rebuild a bottle between uploading it and publishing its formula. Verify the public assets, then copy `homebrew-tap/Formula/openskydive.rb` into the tap. Test the actual download URL with npm in an empty prefix and the tap on a clean Mac. Check `openskydive doctor` using the installed binary. A local source link may shadow it on PATH.

Registry publication is separate. Check the authenticated npm account and package ownership before publishing the staged CLI tarball. Do not advertise a bare npm package name until it is published and verified. The current build scripts use ad hoc signatures. For Developer ID distribution, sign and notarize before packaging and refresh all hashes.
