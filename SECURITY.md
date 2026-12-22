# Security policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use **Security → Report a vulnerability** on the [repository page](https://github.com/nimafadaei/nifa-capture/security) if it is available. Otherwise, contact the author privately through [nimaafadaei.ir](https://nimaafadaei.ir/).

Include:

- the extension version and Chrome version
- the steps to reproduce the problem
- what an attacker could do with it

Please allow time for a fix before you publish the details.

## Areas of particular interest

- A web page that can trigger or read a capture without the user's action
- Script or HTML injection into the extension's own pages through a page title, address or imported settings file
- Misuse of the `debugger` permission
