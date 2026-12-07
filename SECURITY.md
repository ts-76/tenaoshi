# Security Policy

## Supported versions

Security fixes go into the latest released version of `tenaoshi`.

## Report a vulnerability

Do not open a public issue for a security problem.

Use the [private vulnerability report form for ts-76/tenaoshi](https://github.com/ts-76/tenaoshi/security/advisories/new).

Include:

- the Tenaoshi version and how you run it (the `tenaoshi` command, or the Vite plugin at `/__tenaoshi/`);
- the steps to reproduce the problem;
- what an attacker can read or change.

## Scope

Tenaoshi is a development tool. It runs on your machine and writes to your source files, so these are in scope:

- a web page or a script that can send edits to the Tenaoshi server without your action;
- a request that reads or writes a file outside the project folder;
- a way to get the editor session token from another origin.

A problem that needs a person to run a command on your machine is out of scope.
