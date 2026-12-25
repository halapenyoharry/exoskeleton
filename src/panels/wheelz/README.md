# wheelz

Exoskeleton-native audio and audiobook player panel (`component: "wheelz"`, companion: `rmix-bae`) that drives `rmix-BAE`'s 2D wave-equation membrane over the shared host Web Audio bus (`ensureHostAudioContext` + `getHostBraneInput`) and OSCQuery (`/exo/panel/<id>/*`).

## Views

- **Full wheel (`view: "full"`)**: 1st-gen wireframe scroll wheel + color screen (Now Playing, Library, Chapters, rotary scrub/volume/brane-send wheel).
- **Compact view (`view: "compact"`)**: compact strip exposing playback, track/chapter selection, seek, volume, brane send, and monitor toggle side-by-side with `rmix-bae` or on phone.

## Audio Sources

- **Local `wheelz` server (`:2002`)**: proxied same-origin via Vite `/__wheelz` (`/__wheelz/__status`, `/__wheelz/api/...`) so desktop LAN and iPhone browsers load library metadata, covers, audio streams, and save positions with zero off-host requests or CORS tainting.
- **Built-in Web Audio & local files**: plays built-in harmonic chimes/tones or dropped/picked `.mp3`/`.wav`/`.m4a`/`.ogg` files through the same `braneSendGain -> getHostBraneInput(audioChannel)` and `monitorGain -> destination` bus even when `:2002` is offline.
