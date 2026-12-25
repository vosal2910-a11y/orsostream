# Changelog

Only the current version is kept here: each `vX.Y.Z` tag publishes the TV and Android APKs, and this section becomes the release notes.

## 2.33.0

### ✨ New
- **Choose where sites see you from**: Settings, Connection, Route. WARP (the default) shows sites your own country; Opera Europe, Americas or Asia shows them that region instead. Europe is the fastest.
- **AnantPlayer: Auto, Manual or Off**: Manual still presses Play and accepts a page's cookie and age boxes for you, but the video stays in the site's player until you press the AnantPlayer button. Pick it in Settings or in a page's menu; your earlier on or off choice carries over.
- **A social site's short-video viewer on the remote**: Up and Down go to the next and previous video, Left and Right seek, OK plays or pauses, and the cursor hides while you watch. More videos keep coming as you go, the video fills a TV screen, and AnantPlayer stays on Manual there.
- **Swipe the big picture on Home** (phone) for the next or the previous title.

### 🔧 Changed
- **App language**: when your device's first language is not one the app has, the app is in English. It used to take the next language on the device's list (#56).
- **Pages see a Chrome browser**: what the app tells pages about itself now names Chrome, as its user agent does, not "Android WebView".

### 🐛 Fixed
- **A swipe on Home's big picture** opened the title on it (#55).
- **A fake video played instead of the film** on sites that hand players a decoy playlist: the decoy is skipped.
- **On a social site, taps did nothing and videos paused and muted** after a second.
- **Videos marked sensitive on a social site** play without its age check (AgebypassX, MIT licence).
