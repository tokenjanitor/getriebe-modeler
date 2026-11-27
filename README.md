# Getriebe Modeler

An experimental BPMN modeler for Getriebe. This project is an investigation and does not offer a compatibility guarantee.

Requires Node.js 24 and npm. Run `npm ci`, then `npm run dev`. Run `npm run build` to type-check and build the application. Open the local address printed by Vite.

The editor uses bpmn-js and its properties panel. The bpmn.io attribution must remain fully visible; see the installed bpmn-js license. The current application is a development foundation and does not yet implement the Getriebe modeling profile or server integration.

Run `npx playwright install chromium` once, then `npm test` for the browser smoke test. It checks that the editor, properties panel and bpmn.io attribution are visible. See [third-party licenses](THIRD-PARTY.md) before distributing a build.

The project's own code is licensed under MIT OR Apache-2.0. Third-party
components retain their own licenses and conditions; see
[third-party notices](THIRD-PARTY-NOTICES.txt) and [license assessment](THIRD-PARTY.md).

## Local modeling

New, Open and Export BPMN work without a server. The header marks local
changes, and New and Open ask before replacing them. Export starts a browser
file download; deployment does not replace that local export. If an import
fails, the editor attempts to restore the prior diagram.

The bundled profile offers none start and end events, exclusive and parallel
gateways, user and service tasks, and sequence flows. The Getriebe properties
section can add and edit scalar process fields, define role keys, set a user
task's potential owner and person field, configure a service handler, and add
or change direct task mappings. Unsupported association forms and multiple
I/O sets are not rewritten. Changing a field ID or type may require updating
expressions; the editor does not rewrite arbitrary expression text.

Palette, context-pad and replacement menus are restricted to the initial
profile, and a limited local check points to some unsupported imported shapes.
These controls do not validate the entire model, all XML attributes, copied
content, expressions, graph structure, capabilities, role or handler
resolution, or models without a usable diagram. Use server validation for the
authoritative result. Full compatibility with arbitrary BPMN models is not
promised.

The browser smoke and roundtrip tests cover the named order example and a
1024 × 768 viewport. They do not establish real-tablet, screen-reader or full
keyboard accessibility. In the previously examined keyboard flow, tabbing into
the diagram followed by arrow keys, Enter or Space did not select a task; the
cause and other keyboard configurations were not established. The MVP accepts
that observed limitation.
