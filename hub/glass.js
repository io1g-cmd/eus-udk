// hub/glass.js — OEM cold slot, empty on its own.
// tools/eus-pack.sh replaces this file with a symlink to EUSGlass/eus/hub/glass.js when it
// builds the OEM bundle. Committed as a no-op guard so a plain deploy (a website host, a
// Windows checkout, CI) loads it as valid, empty JavaScript instead of a dead symlink path.
// The EUS core never reads LT.Glass; only the OEM bundle does.
