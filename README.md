# Getriebe Modeler

This is the BPMN editor for Getriebe, my open-source research testbed for
formal verification of workflow software and business processes.

Interfaces and Getriebe-specific BPMN extensions may change between releases.
Getriebe makes no compatibility guarantees.

The Modeler displays structural and behavioral findings from the connected
Getriebe server, including the assumptions and limits of the checks and
which results remain undecided.

Requires Node.js 24 and npm. Run `npm ci`, then use the scripts below.
For local modeling, run `npm run dev` and open the address printed by Vite.

| Command | Runs |
| --- | --- |
| `npm run dev` | Start the Vite development server on loopback. |
| `npm run build` | Type-check and bundle the application. |
| `npm run check` | Run lint, type-check, and run the default browser suite. |
| `npm test` | Run the local and simulated-response Playwright tests once. |
| `npm run test:ui` | Open Playwright's interactive runner. |
| `npm run test:install` | Install Playwright's Chromium browser. |
| `npm run test:integration` | Run the real-server browser cases against the explicit proxy target. |
| `npm run typecheck` | Type-check the application, tests, and tool configuration. |
| `npm run lint` | Run the configured Biome correctness and suspicious-code rules. |
| `npm run format` | Apply Biome formatting to project source, tests, and configuration. |

The editor uses bpmn-js and its properties panel, and the native dmn-js decision table. The bpmn.io attribution must remain fully visible in both views. See the installed bpmn-js and dmn-js licenses.

Run `npm run test:install` once before testing in a fresh environment, then
use `npm test` for the browser tests. It checks that the editor, properties panel and bpmn.io attribution are visible. See [third-party licenses](THIRD-PARTY.md) before distributing a build.

Select a Business Rule Task and choose **Edit decision table**. **Apply**
updates that task's embedded DMN. BPMN undo and redo include the table change,
and **Export BPMN** saves the table with its data bindings. For a new task,
add a decimal input and string-list output through the task mappings, then
open the Unique table template. **Validate** checks the table and its port
bindings on the connected Effect server.

Select a Script Task to choose its language, edit the source and bind typed
process fields. A Script Task has one output. A connected server supplies
the list of available languages. An imported task keeps its language, source
and bindings when the connected server cannot execute that language.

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
section can add and edit typed process fields, define role keys, set a user
task's potential owner and person field, configure a service handler, and add
or change direct task mappings. Remapping keeps the port name and type and
requires a matching field type. Each task output maps to a distinct field.
Select an outgoing path of an XOR split to edit its condition or mark it as
the default. Changing the default removes the condition from that path.

For a parallel review, add string-list and boolean-list fields, declare the
role keys, and choose the fields and local items in **Parallel review**.
Map each review kind to a role and choose **Save parallel review**. Export
retains the standard Multi-Instance marker, collection associations and
resource binding. The connected server must advertise
`parallel-multi-instance`.

Add a native **Call Activity** from the palette or replacement menu. With a
connected server, choose a startable **Target model** and map its input and
output ports to local fields of the same type. Offline, enter the target
namespace, process ID and import location, then declare and map the ports.
Choose **Save call activity** and export BPMN. The server validates the target
and selects its version at deployment. An online selection proposes
`<process-id>.bpmn` as the import location, which you can edit.

Select a User Task, embedded Sub-Process or Call Activity and choose **Add deadline** to
attach an interrupting Boundary Timer. Edit its duration in Getriebe
properties, then connect its outgoing timeout path. The connected profile
must support the host, `boundary-timer` and `expressions`. A Sub-Process
and Call Activity also require `subprocess-boundary-timer`.

Use **Create intermediate timer** to add a wait with one incoming and one
outgoing Sequence Flow. Set the duration in Getriebe properties. Inside an
embedded Sub-Process, the End Event replacement menu offers **Terminate End
Event**. These choices require `intermediate-timer` and `terminate-end`
respectively. The duration editor writes the Getriebe expression language
through standard BPMN XML.
Unsupported association forms and multiple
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

## Server connection

The Call Activity browser test authors both online and offline models, reopens
their exported BPMN, and runs both against the connected Effect server. Filter
to it with `npm run test:integration -- test/call-activity.spec.ts`.

The shared review acceptance case runs at the integration example's
deployed Modeler URL. Start an isolated Compose stack with compatible
images, set `GETRIEBE_COMPOSE_MODELER_URL` to its `/modeler/` URL and
`GETRIEBE_CALL_EXAMPLES` to the Effect server's `apps/server/examples`
directory, then run:

```sh
npm run test:integration -- test/call-activity.spec.ts --grep 'runs order and investment'
```

The case exports and reopens all three diagrams, deploys the shared review
before its callers, and runs both caller models with separate reviewer
sessions. It observes the order's 30-second reminder and one-minute
escalation on the real clock.

The deadline browser case in `npm run test:integration` also requires
`GETRIEBE_DEADLINE_EXAMPLES` (the directory with the two server BPMN
examples), `GETRIEBE_WORKLIST_ORIGIN` (the URL of the Worklist embedding lab from `getriebe-ts`, proxying
the same server), and `GETRIEBE_TEST_CLOCK_FILE` (the disposable clock file
used by the deadline test server). Use a fresh test-server database.
For the combined parallel-review and deadline case, set
`GETRIEBE_PARALLEL_EXAMPLE` to the server distribution's
`apps/server/examples/order-approval-with-reviews-and-deadline.bpmn`.
Use the same Worklist origin and clock settings. The run exports and reopens the DMN-backed model before 9,500 and 10,000 review rounds. Filter to this case with
`npm run test:integration -- --grep 'runs an exported order with parallel reviews'`.

The modeler and API must be served from the same origin. Enter the API path
(default `/api/v1`) and sign in. The browser owns the HttpOnly session cookie;
the password is held only for the sign-in attempt. Each write obtains a fresh
CSRF token. Disconnect signs out that browser session, which can also affect
other same-origin applications using it. The current session is checked
periodically; an operation can detect a failure earlier.

A successful connection uses the server's capability report and stores its
last known report, capture time, and endpoint in browser local storage. No
credentials are stored there. The cache is keyed by browser origin and API
path; it cannot distinguish a replacement server behind the same endpoint.
The interface labels a cached report as last known and provides **Forget cached
profile** for that case. With no cached report, the bundled profile is used.
Unknown capabilities are not enabled by default.

Validate sends the current XML to the server. Structural findings and behavior
checks, including unknown results, assumptions, and limits, are displayed.
A finding links to a diagram shape only when one exists. A model edit clears
an earlier report. Validate and deploy validates the exact XML again and then
submits it once; an uncertain response warns the user to inspect versions
before retrying. Loading a server version asks before discarding local edits
and marks the loaded version as needing local export. The server remains the
authority for access, capabilities, validation, and deployment.

For development only, `GETRIEBE_DEV_PROXY=http://127.0.0.1:3000 npm run dev`
proxies `/api/v1` through Vite so browser and API use the same origin. The
production deployment must supply its own same-origin routing. Do not expose a
demo server or its accounts to a network. To run the real-server tests, start
an isolated demo Getriebe server with its own disposable database, then run
`GETRIEBE_DEV_PROXY=http://127.0.0.1:3000 npm run test:integration`.
These tests sign in with demo accounts and create model versions in that test
database; never target a server containing valuable data. `npm test` alone
skips those tests and runs the local and simulated-response checks.

The real-server browser checks cover login, rejected credentials, missing CSRF,
permission denial, invalid and valid models, diagnostic targets, deployment,
version loading, BPMN roundtrip, and simulated loss after a real login. Other
checks simulate reduced capabilities, expiry, conflict and a lost deployment
response. They do not prove behavior across all network failures, server
configurations, browsers or deployment proxies.

Capability changes refresh the palette via diagram-js's internal `_update`
method because the pinned version has no public refresh method. This is a
version-sensitive dependency, exercised by the capability-change browser test;
review it when updating diagram-js. The properties panel's multi-command
handler groups related BPMN edits into one undo operation.

## Container image

Build and run the modeler locally:

```sh
docker build -t getriebe-modeler .
docker run --rm -p 127.0.0.1:8080:8080 getriebe-modeler
```

The image serves the modeler on port 8080. To connect to an Effect server,
route `/api/v1` to the server through the same browser origin. If the proxy
mounts the modeler under a path such as `/modeler/`, strip that prefix when
forwarding to the container and retain the trailing slash in the browser URL.

The **Container image** workflow builds `linux/amd64` and `linux/arm64`
and publishes a `sha-<commit>` tag to GHCR on every push to `main`.
It updates `latest` only if that commit is still at the tip of `main`.
Manual runs export an OCI archive by default. Enable `publish` on `main`
to push an image, and optionally supply a release version or update
`latest`. The run summary records the published digest.

## Getriebe development packages

The workspace resolves `@getriebe` development packages through the configured
Google Artifact Registry. Authenticate with `npm run registry:auth` after setting
up Google Application Default Credentials. The helper writes short-lived
credentials to the user's npm configuration. Run it again when they expire.

## BPMN messages

Open one BPMN diagram and its referenced XSD files together. You can also
open an XSD file separately to attach it to the current diagram. Select a
Message Start Event, Send Task or Message Catch Event to choose its
versioned message and map scalar payload fields to compatible process
fields. Use **Add message** to create a Message, its ItemDefinition and an
import from an attached XSD type.

Connect the Send Task and its reply event to the same external participant
using native Message Flows. On the Send Task, open **Correlation** to select
the reply event and one required string field from each message. Saving
creates the CorrelationKey and the Conversation grouping the exchanges.
An Event-Based Gateway can select either the message or a timer.

Connected validation and deployment send BPMN and XSD together. Loading a
deployed version restores its XSD files. Use **Export BPMN** for the diagram
and **XSD files** for the schemas. Reopen them together to continue offline.

The browser fixture in `test/fixtures/message-order.bpmn` demonstrates the
three message elements, correlation and a timeout. Use it with
`purchase-request.xsd` and `purchase-order-messages.xsd` in the same folder.
