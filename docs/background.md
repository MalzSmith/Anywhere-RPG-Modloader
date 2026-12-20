# Background

This page explains the terms the rest of the documentation uses. No prior knowledge of the
game's internals or of Electron is assumed.

## The game

Anywhere RPG is a desktop role-playing game whose game master is an AI: the game sends
requests to an AI service (the game's own "Official" service, or a "Custom" one the player
configures) and turns the answers into the story. Requests can cost the player money or
use up an allowance, which is one reason this project tests without starting the game.

The game is built with **Electron**, which runs a web page inside a desktop application.
An Electron app has two halves:

- the **main process**: Node.js code that creates the window and can read and write files.
  The game's is in `resources\app\dist-electron\main.js`.
- the **page** (also called the renderer): the game's user interface, a web page in
  `resources\app\dist\index.html`. It cannot touch files directly; it asks the main process.

The two talk through **IPC** (inter-process communication): the page sends a message on a
named channel, such as `readConfigAsset` ("read this file of a config pack"), and the main
process answers.

## The bundle

The page's code was written as many source files, then combined into one large JavaScript
file, the **bundle**: `resources\app\dist\assets\index-<hash>.js`. It is **minified**:
whitespace is removed and most names are shortened (a function written as `addLogEntry`
might be called `q`). The `<hash>` part of the file name changes whenever the game is
updated, and so do the short names inside. Strings, property names and CSS class names
stay the same, which is what makes it possible to find a spot in the code again after an
update.

## Mods

The game has its own mod list (Options → Mods). A mod is a folder in
`%APPDATA%\Anywhere RPG\mods\` with a `mod-info.json` file; the game itself uses mods for
data such as prompts and content. Which mods are enabled, and in what order, is stored in
`%APPDATA%\Anywhere RPG\kv.json`. That folder, `%APPDATA%\Anywhere RPG`, is called the
**userData** folder.

The game does not run code from mods. The **mod loader** adds that: it starts with the game,
reads the enabled mods, and runs their `main.js` (in the main process) and `renderer.js` (in
the page).

## How the loader starts

The game's main process loads a package called `steamworks.js` before anything else. The
loader ships a file with the same name that Node finds first; it starts the loader and then
hands the game the real package. The game's own files are never changed.

## What a mod can do

- **Patch** the bundle: change its text in memory as the page loads it, for example to call
  the mod's code at a certain point.
- **Hook** into other mods: one mod offers a named extension point, others add to it.
- **Wrap IPC**: see and change the messages between the page and the main process, for
  example the AI requests.
- Add **settings** to the loader's Mod options window.

[Writing mods](writing-mods.md) shows how.
