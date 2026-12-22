# Contributing

Thanks for helping improve Nifa Capture. Issues and pull requests are welcome in English or Persian.

## Report a bug

Search the [existing issues](https://github.com/nimafadaei/nifa-capture/issues) first, then open a bug report. The most useful details are the page address, the capture mode, the capture engine and your Chrome version. Remove private information from any screenshot you attach.

## Set up

1. Fork and clone the repository.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the repository folder.
3. After a change, click the reload icon on the extension card. Refresh the page you are testing too, because content scripts stay in it until it reloads.

There is nothing to install or build. Node.js 22 or later is only needed for `npm run check` and `npm run icons`.

## Code guidelines

- Use plain JavaScript and web APIs. Please discuss any new dependency in an issue first.
- Never load remote code or send captures over the network.
- Ask for a new permission only when a feature cannot work without it, and explain it in the README and PRIVACY.md.
- Show page-controlled text, such as titles and addresses, with `textContent`, or escape it.
- Undo every change made to a page, including when a capture fails.
- Follow the existing style: two spaces, single quotes, semicolons.

## Before you open a pull request

Run `npm run check`, then test the parts you touched. For capture changes, try:

- a short page and a very long page
- a page with a sticky header
- an app that scrolls inside a panel
- both capture engines
- display scaling at 100% and at a higher value

Keep each pull request to one topic, and add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) when users will notice the change.

## Release a version

For maintainers:

1. Update `version` in `manifest.json` and `package.json`.
2. Move the **Unreleased** notes in `CHANGELOG.md` under the new version.
3. Commit, then push a matching tag, for example `git tag v1.0.1 && git push origin v1.0.1`. You can also create the release and its tag on GitHub.

The release workflow checks the tag against the manifest, builds the ZIP and publishes it with the changelog notes.
