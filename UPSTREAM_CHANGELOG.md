# Changelog

Only the current version is kept here: each `vX.Y.Z` tag publishes the TV and Android APKs, and this section becomes the release notes.

## 2.39.1

### 🐛 Fixed
- **New anime is full right after an update** too: it could show a single title for the first hours.

Everything that came with 2.39.0:

### ✨ New
- **Your own order**: Settings, Home and menu moves or hides Home's rows and the menu's tabs, and picks the tab the app opens on.
- **Ratings on posters**: with your own free MDBList key, every poster shows its IMDb and Rotten Tomatoes rating. On a title's page, pressing a rating opens it in the browser.
- **Sites that play come first**: the sites are checked every day, and one where nothing played goes further down the list.
- **M3U links work in Sources**: a playlist's address pasted there is added to your IPTV.
- **Donate**: a small popup every two weeks, with a QR code on TVs. Links open in the browser, or inside the app when the TV has none.

### ⚡ Faster
- **Nothing moves while a page loads**: every row keeps its place from the start, and the next ones are ready before you get there.
- **The channel list opens at once** instead of being read again at every start.

### 🔧 Changed
- **Ambient light is off** until you turn it on under More in the player.

### 🐛 Also fixed
- **Next site keeps the episode**, tries each site once, and is a real button now: a single wrong key press no longer leaves the site.
- **Favorite sites are not listed twice** after they moved to another address.
- **The remote's highlight no longer gets lost** on a row that is still loading.
- **New anime is full again** in the first weeks of a season.
- **Long names run past** while the remote is on them, instead of being cut off.
- **The on-screen keyboard no longer squeezes the menu**, and a mouse on a TV shows one pointer, not two.
