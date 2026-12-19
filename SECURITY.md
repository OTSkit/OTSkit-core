# Security Policy

This policy covers `@otskit/core`. The other OTSkit packages follow the
[organization policy](https://github.com/OTSkit/.github/blob/main/SECURITY.md).

## Reporting a vulnerability

Report it privately through GitHub:

https://github.com/OTSkit/OTSkit-core/security/advisories/new

If you cannot use GitHub, write to the contact address in the
[organization policy](https://github.com/OTSkit/.github/blob/main/SECURITY.md).

Do not open a public issue, pull request or discussion for a suspected vulnerability.

Please include the version or commit of `@otskit/core`, the runtime, the API you called,
what you expected and what happened, and a minimal example if you have one. Do not send
confidential documents or `.ots` proofs that belong to real customers: a reduced or
synthetic proof is enough.

A reasonable suspicion is enough to report. You do not need to rate the severity first.

## Supported versions

Security fixes ship in the latest published version only. Once 1.0.0 is published, that
means the latest 1.x release; 0.x versions receive no further fixes.

Reports about older versions are still welcome, so that affected users can be told.

## What counts as a vulnerability

`@otskit/core` treats every `.ots` proof and every byte it parses as untrusted. A report
is in scope when untrusted input alone:

- makes a verification succeed that should fail, given a correct block header
- makes an operation or a timestamp tree produce a wrong digest
- is accepted when the documented limits or format rules should reject it
- costs time or memory far out of proportion to its size
- runs arbitrary code or pollutes `Object.prototype`

A well-founded suspicion about the integrity of the official npm package or of its
release process is also in scope.

## Where the guarantee ends

These are the responsibility of the application that uses the library. Report bugs in
them as public issues:

- **Block headers.** The library does no network access. It checks a proof against the
  block header the application supplies; fetching that header from a source the
  application trusts, and deciding that the block belongs to the best chain, is up to
  the application.
- **Calendars.** Availability and honesty of calendar servers, and which calendar URLs
  are safe to contact.
- **Presence is not verification.** Finding a Bitcoin attestation in a proof does not
  verify it.
- **Input size.** Cap the size of a file before parsing it.
- **Process access.** Existing code execution, patched prototypes or globals, and
  third-party operations that subclass the library's classes.

If you are unsure which component is at fault, report it privately and we will route it.

## What happens next

- We acknowledge your report within 7 days. If you hear nothing, use the other channel.
- We confirm the impact with you and coordinate privately with dependent packages when
  they are affected.
- There is no fixed deadline for a fix; it depends on the impact. We disclose the
  vulnerability when a fixed version is published, and no later than 90 days after
  your report unless we agree otherwise with you.
- Fixes are announced as a
  [GitHub Security Advisory](https://github.com/OTSkit/OTSkit-core/security/advisories)
  with the affected and fixed versions, and credit to you if you want it.
