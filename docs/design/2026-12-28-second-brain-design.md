# Second brain: proposed design

28 December 2026. Status: approved. The README says which parts are built.

## What was asked for

A repository anyone can use to create their own second brain, with a choice of where and how to build it: local web, cloud web, a native Apple or Windows app, and native Android and iOS integration.

Everything below was proposed in answer, and approved as a whole.

## Goal

Someone with an AI coding agent answers a few questions and ends up with a working brain on the platforms they picked, holding notes they own.

Not goals for now: teams and shared brains, a hosted service run by Devtech Cloud, a note editor to rival Obsidian, app store listings.

It has failed if a person has to rebuild their notes to change platform, or if the setup says "done" without having saved a note and found it again.

## Approaches

1. **Working starters with a setup helper (recommended).** The repository holds a tested version of each part. The helper asks, copies the parts chosen, sets them up and checks them. More for us to maintain, but people get something that is known to work.
2. **Instructions only.** The helper writes a plan and the person's AI builds everything from it. Quick for us to publish, but every result differs and nobody can support it.
3. **One cross-platform app.** One codebase for every device. Less code, but it takes away the choice that makes this different, and gives weaker links to each system's own features.

## How it fits together

- **The notes** are Markdown files in one folder. They are the master copy. Anything else, such as the search index, can be deleted and rebuilt from them.
- **The brain** is one small server, in TypeScript. It gives a web page, search, and a connection for AI tools (MCP). The same server runs on a computer or in a cloud account.
- **The apps** talk to that server and hold no master copy.
- **The setup helper** is a skill in this repository, which Claude Code finds when it is opened here, with an `AGENTS.md` so that Codex and others can follow it. People need a copy of the repository anyway, so a separate plugin would add a step.

Changing platform means moving a folder or adding an app. The notes do not change.

## Which choices work together

| Opened on | Brain on your computer | Brain in your own cloud |
|---|---|---|
| Web page, same computer | Yes | Yes |
| Phone, web or app | Only over a private link, with the computer awake | Yes |
| Mac or Windows app | Yes, on that computer | Yes |

The helper says this before anyone chooses.

## What each native app adds

- **Mac and iPhone (SwiftUI):** save from the share menu, Siri and Shortcuts, a widget, a menu bar shortcut on the Mac.
- **Android (Kotlin, Compose):** save from the share menu, a home screen widget, a quick settings tile.
- **Windows (WinUI 3):** a tray icon and a keyboard shortcut to save or search.

What people need to put their own app on a phone:

- **iPhone:** a Mac with Xcode. With a free Apple account the app stops after 7 days and has to be installed again. The paid programme is $99 a year.
- **Android:** a developer can still install their own app directly. Google's rules on installing apps from unverified developers began in four countries in September 2026 and spread from 2027, so check them when this part is built.

## Cloud

Azure first, in an account the person owns, with sign-in required from the start. The helper shows the expected monthly cost at that day's prices before it makes anything. Other hosts can follow, because the server is plain Node behind a sign-in.

Settled on 29 December 2026:

- **App Service on Linux, size B1.** About $12.40 a month. The free size stops after 60 minutes of processor time a day and has no backups. Container Apps would cost close to nothing for one person, but needs a container image kept somewhere, a separate storage account and backups of its own.
- **The notes stay files**, on the app's own shared disk. That disk has no locks, so in the cloud one copy of the brain runs and is the only thing that changes them. It remembers what it has read and looks at the whole folder every ten minutes, because asking a shared disk about every file on each page is slow.
- **Sign-in is Azure's own**, in front of the app, for one tenant and one person. The app checks the person again, and does not start if the sign-in is off. No password is stored: the app proves itself with a managed identity.
- **AI tools use a key**, because Microsoft's sign-in does not let a new tool register itself. It opens `/mcp` only. Azure holds its SHA-256 and never the key. The tools on a computer ask the brain to prove that it knows the key before they send it, because an address in Azure can pass to somebody else.
- **The sign-in's registration is made with `az`**, not in the Bicep file, because Microsoft's way of doing that there does not work for personal accounts.

## Safety

- Notes, keys and search indexes never go into this repository. Examples use made-up people.
- On a computer, the server answers only that computer unless the owner turns on a private link.
- An AI tool can read and add notes. Changing or deleting one keeps the earlier version.
- The helper states which AI company sees the notes when an AI tool reads them.

## Order

Each part is finished and tested before the next starts.

1. Notes, search, AI connection, web page on your computer, setup helper.
2. Your own cloud. The same web page then works on any phone.
3. Mac and iPhone app.
4. Android app.
5. Windows app.
