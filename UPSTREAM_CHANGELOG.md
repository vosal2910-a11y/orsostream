# Changelog

Only the current version is kept here: each `vX.Y.Z` tag publishes the TV and Android APKs, and this section becomes the release notes.

## 2.37.0

### ✨ New
- **Works on older TVs**: Android 5.1 and Fire OS 5 can now install AnantPlay, with the same two APKs (#57).
- **Next site by itself**: when a site has no stream, only a preview, or a video that never starts, the next one is tried. A button in the player does it too (#61).
- **MUBI** among the platforms on Movies (#62).
- **The player shows more**: when the film ends, in 12-hour time, and which site and server it plays from.

### 🔧 Changed
- **Films start sooner**: the site loads while you read the title page, and the start of the film is fetched ahead.
- **Subtitles stay on in a series**: the track you pick, or Off, is kept for the next episodes.
- **Subtitle sync is steadier**: it moves the lines only when a new place clearly fits the last minutes better.

### 🐛 Fixed
- **An advert no longer takes the film's place**: on some sites the player got the advert, failed and closed.
- **18+ stays in its tab**: what you play from there no longer shows in Continue watching on Home, and the tab appears at once when you turn it on.
- **Anime with one long run** opens on its episode page again instead of the site's search.
