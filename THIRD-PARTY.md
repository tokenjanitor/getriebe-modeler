# Third-party licenses

The project's own code is offered under MIT OR Apache-2.0. That choice does
not change the license of bundled dependencies. The runtime dependency tree in
`package-lock.json` reports MIT, ISC, Apache-2.0 and the bpmn.io license. The DMN font bundled by dmn-js uses OFL-1.1.
The development tree also includes BSD-3-Clause, 0BSD and MPL-2.0.
`THIRD-PARTY-NOTICES.txt` collects the installed runtime packages' license
texts and NOTICE files. Regenerate and review it after dependency changes and
include it when distributing a build.

bpmn-js and dmn-js use an MIT-style license with an additional condition: the code
that displays the linked bpmn.io watermark must not be changed or removed,
and the watermark must remain fully visible and unobstructed in the running
application. Its copyright and permission notice must accompany copies or
substantial portions. This condition applies alongside the license chosen for
this project's own code. Check the watermark in each distributed layout.

The published `@bpmn-io/semver-compat` 0.1.0 package declares MIT but omits a
license file. Its published git revision is `35f0ee992818e1170c551df87cb57c074e77d807`;
the immediately following upstream commit
`1ef96b0cf6a4981aad91881e4c64cbdd473b8348` adds its MIT license. That text is
included in `licenses/semver-compat.txt` and the notices.

The published component-props, component-xor, and dom-iterator packages
specify MIT in their READMEs. Those License sections appear in the notices.

This assessment identifies conditions and the recorded package metadata; it
does not certify every future distribution or dependency update. In
particular, re-check notices, bundled assets and the visible watermark before a
release.
