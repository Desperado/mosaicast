# Frame source provenance

`apps/frame` was imported on 2026-10-17 from the owner-supplied
`Mosaicast-Frame-Integration-Handoff-2026-10-17.zip`, source repository
[Desperado/home-entertainment](https://github.com/Desperado/home-entertainment).
The archive snapshot is based on `b0cb105b2a8eed527813f7f749809dffccb43a01`
plus its included pending TV patch. Before import, the original workspace was
compared read-only at `d699796947a56c56ccccd36a67690e1b8eccf8d7`.
Newer README, `app/app.js`, `app/index.html` and `app/themes.css` were carried
forward before integration. The original workspace was not edited.

No top-level license was present in that source snapshot. In this implementation
session the owner explicitly authorized importing the source into this MIT
repository, stating they own or have rights to reuse it, with provenance and
font/asset notices preserved. This authorization covers imported project code;
third-party rights remain governed by their own terms.

The bundled fonts retain all seven SIL OFL notices and the original source table
in [fonts/README.md](../apps/frame/app/fonts/README.md). The current app replaces
the original import’s Yamaha logo with a [generic receiver](../apps/frame/app/assets/README.md).
`artist-orbits.svg` and the artist-scene
presentation are carried from the source project. Album artwork and LRCLIB lyrics
are fetched content, not repository-licensed assets. Existing source README hardware
reports are historical evidence, not validation of the new companion integration.

Generated bundles, personal device presets, dependencies, signing assets and
credentials were excluded from import. TV source remains in its own workspace
package; its remote navigation, local themes and metadata behavior are preserved.

## Frame Music update

The update includes [Frame Music master at c66d0a4](https://github.com/Desperado/frame-music/tree/c66d0a43744a06c87a3e55abc9167da68c4d62ca)
and [PR 4 at adad6f0](https://github.com/Desperado/frame-music/tree/adad6f0da12dd1898f1d7b24d662883213994004).
The latter adds Deezer artist and album navigation and playlist reads. Mosaicast
uses its shared adapter for TV and phone, adds older-phone compatibility and
handles receivers that return the entire queue. The [upstream MIT notice](../licenses/frame-music-MIT.txt)
and [QR library notice](../licenses/qrcode-generator.txt) travel with the TV build.
