# devtech-second-brain

Build your own second brain. You choose where it lives and what you open it on.

It is one folder of plain text notes that you own, shown as a map of how they connect. You read and write them on a web page, and your AI tools can search them and add to them.

![A map of 135 notes as coloured points in ten topics, joined by curved lines, with a list of the notes beside it. Pointing at one note, Liability cap, lights the 14 it is linked with](docs/map.jpg)

**Early.** The versions for your own computer and your own cloud work. The cloud one has been set up in a real Azure account, signed in to, and used there by an AI tool. Saving a note from its web page has been tested on a computer, and not yet in Azure itself. The Azure setup has had small changes since then, which have been tested only against a stand-in for Azure.

| Where it lives, and what you open it on | State |
|---|---|
| On your computer, with a web page and an AI connection | Works |
| In your own Azure account, with a web page you can also open on your phone | Works, and has been tried in one Azure account |
| Mac and iPhone app | Planned |
| Android app | Planned |
| Windows app | Planned |

Every version uses the same folder of notes, so you can change your mind later.

See it before you set anything up, with a made-up law firm's notes. You need the copy of this project from the next section:

```
npm ci --omit=dev
node src/cli.ts demo
```

A note opens beside the map, with everything it is linked with. On a phone, the list slides up over the map.

![The note NDA review open beside the map, with lines to the 13 notes it is linked with](docs/note.jpg)

<p align="center">
  <img src="docs/phone-map.jpg" width="300" alt="The map on a phone, above a search box and a list of notes">
  &nbsp;&nbsp;
  <img src="docs/phone-note.jpg" width="300" alt="The note NDA review open on a phone, with the notes it is linked with">
</p>

These pictures show the made-up law firm you can open yourself.

## The map

- Each point is a note. It gets bigger the more notes it is linked with.
- Its colour is its topic: the folder it is in, or else its first tag.
- Lines are links. Put `[[another note]]` in a note to make one.
- The outer ring holds the other tags you use most. The clocks inside it are notes that changed this week.
- The grey points around the centre are the skills your AI tools have. This reads their names and descriptions from the folders where Claude Code and Codex keep them, and nothing leaves your computer. The dashed points are notes you have linked to and not written yet.
- Point at a note to see what it links to, by name, and press it to open it. Pull it to see its links follow. On a touch screen, zoom in first.
- Scroll or pinch to zoom, and drag to move around. Names appear as you get closer. Press a topic to go to it, and 0 to see the whole map again.
- A note your AI tool adds appears by itself.

## Set it up

You need [Node](https://nodejs.org) 22.18 or later. The easy way also needs an AI coding tool, such as [Claude Code](https://claude.com/claude-code) or Codex.

```
git clone https://github.com/devtechcloud/devtech-second-brain
cd devtech-second-brain
```

**The easy way:** open your AI tool in that folder and say "Set up my second brain". It asks what you want, sets it up, and tests it with you.

**By hand:**

```
npm ci --omit=dev
node src/cli.ts init "$HOME/Second Brain"
node src/cli.ts check
node src/cli.ts serve
```

`init` keeps any notes already in the folder, so you can point it at an Obsidian folder. `check` saves a note through the AI connection, finds it again and removes it. `serve` gives you the address of the web page.

To connect Claude Code, from the same folder:

```
claude mcp add --scope user second-brain -- "$(node -p process.execPath)" "$PWD/src/cli.ts" mcp
```

## In your own Azure account

The same page, open on any phone or computer, with a Microsoft sign-in that lets in one person: whoever made it. You need an [Azure account](https://azure.microsoft.com/free/) and the [Azure command line](https://aka.ms/installazurecli), signed in with `az login`.

```
node src/cli.ts cloud plan --name my-brain --region eastus2
```

That shows the account, what would be made and today's price for a month, and makes nothing. It was about $12.40 a month before tax in the eastern US in December 2026, whether or not you use it. It then gives you the command that makes it. Any name works that nobody else in Azure has.

When it is made, it tries to get in without permission, and says NOT SAFE if it can.

- **Bring your notes:** open the page and press "Bring notes in". Pictures are left out.
- **Take them away again:** "Take a copy" gives you every note in one zip file.
- **An AI tool on this computer:** `claude mcp add --scope user second-brain-cloud -- "$(node -p process.execPath)" "$PWD/src/cli.ts" cloud mcp`
- **Claude on your phone or the web:** add a custom connector there. `node src/cli.ts cloud key` gives you its address and puts the key on your clipboard. Choose "API key", sent as "Authorization: Bearer".
- **A newer version of this project:** `node src/cli.ts cloud update --go`
- **To stop paying:** run `node src/cli.ts cloud plan`, which names the group to delete in the [Azure portal](https://portal.azure.com), and the app registration to delete after it. That deletes the notes too, so take a copy first. Microsoft keeps a deleted app, [notes and all, for 30 days](https://learn.microsoft.com/azure/app-service/app-service-undelete), so that it can be brought back.

Azure [backs the notes up by itself](https://learn.microsoft.com/azure/app-service/manage-backup). The backups go back 30 days: one an hour for the last three days, and fewer before that.

## What your AI tool can do

It can search, read, add and change notes. It cannot delete them. A note can hold text written by somebody else, such as a page you saved, and that text could try to give your AI tool orders. Let the tool ask you before it changes a note. When a note is changed or deleted, the earlier version is kept in a hidden `.history` folder, and you can put it back from the web page.

## Who can see your notes

- The notes stay in your folder. This project has no server of ours, no account and no tracking.
- When an AI tool searches or reads your notes, that text goes to the company behind the tool.
- On your own computer, the web page answers only that computer. It has no sign-in, so while it is running, another person or program on the same computer could read and change your notes through it. On a computer you share, stop it when you are done.
- In Azure, the notes are on Microsoft's computers, in your account. The page opens for the person who made it and nobody else. AI tools get in with a key, which opens every note but cannot delete one. Anybody who can manage your Azure subscription could reach the notes too.
- Deleting a note keeps a copy in `.history`. To remove it from the folder for good, delete it there too. Other copies can last longer: Azure's backups, a service that syncs your folder, a zip file you took, and whatever your AI tool keeps.

## Help

Something wrong or unclear? [Open an issue](https://github.com/devtechcloud/devtech-second-brain/issues). Leave out what your notes say.

## Working on it

```
npm ci
npm test
npm run e2e
npm run types
```

The [design](docs/design/2026-12-28-second-brain-design.md) says where this is going, and [AGENTS.md](AGENTS.md) has the rules for changing it.

## Licence

[MIT](LICENSE). Made by [Devtech Cloud](https://github.com/devtechcloud).
