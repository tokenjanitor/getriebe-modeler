# Getriebe Modeler

An experimental BPMN modeler for Getriebe. This project is an investigation and does not offer a compatibility guarantee.

Requires Node.js 24 and npm. Run `npm ci`, then `npm run dev`. Run `npm run build` to type-check and build the application. Open the local address printed by Vite.

The editor uses bpmn-js and its properties panel. The bpmn.io attribution must remain fully visible; see the installed bpmn-js license. The current application is a development foundation and does not yet implement the Getriebe modeling profile or server integration.

Run `npx playwright install chromium` once, then `npm test` for the browser smoke test. It checks that the editor, properties panel and bpmn.io attribution are visible. See [third-party licenses](THIRD-PARTY.md) before distributing a build.

The project's own code is licensed under MIT OR Apache-2.0. Third-party
components retain their own licenses and conditions; see
[third-party notices](THIRD-PARTY-NOTICES.txt) and [license assessment](THIRD-PARTY.md).
