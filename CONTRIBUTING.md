# Contributing to ar-nodes

Thank you for considering a contribution! This document covers how to
make changes to this repository (pull requests and issues). For
development setup and usage, see the [README](README.md).

## Issues

- Bug reports and feature requests: the issue templates will guide you.
- Security issues: do **not** open a public issue — see
  [SECURITY.md](SECURITY.md).

## Contributor License Agreement (CLA)

Your first pull request triggers a bot comment. Reply with:

> I have read the CLA Document and I hereby sign the CLA

— that's it. The signature covers all your future contributions and is
shared across the nonoha repositories.

Why a CLA? Parts of nonoha are dual-licensed to fund development. You
keep your copyright; you grant VIE a license that includes relicensing.
See [CLA.md](CLA.md) for the full text.

*Corporate contributors: if your employer requires a corporate
agreement, contact VIE before submitting.*

## Pull request flow

1. Fork the repository and create a branch.
2. Make your change and add tests.
3. Ensure both test suites pass: `npm install && npm test` (the browser
   parts, on Node.js 22 or later; three.js is a dev dependency only) and
   `uv run pytest` (the Python package).
4. Open a pull request (the template will guide you).

## Coding guidelines for changes

- Comments and docstrings are written in English.
- The parts import only each other (relative `./` paths). three.js is handed
  in by the page; do not import it, and do not import the engine or any
  other plugin.
- No device or browser names in the parts: decide by what the browser
  offers (feature checks), not by who it is.
- Keep the exported names, the `space` form and the recording form stable;
  pages reference them by name.
