# For AI agents

If the person wants their own second brain, follow [.claude/skills/second-brain-setup/SKILL.md](.claude/skills/second-brain-setup/SKILL.md).

If you are changing this project:

- `src/notes.ts` is the only code that touches the notes folder. `src/skills.ts` only reads the skill folders of AI tools. The web page, the AI connection and the commands go through `Brain`.
- Write the failing test first. `npm test` runs everything but the browser tests, which are `npm run e2e` and need Chrome. `npm run types` checks the types.
- `src/door.ts` decides who gets in from the internet. `src/cloud.ts` is the only code that runs Azure commands, and changes nothing there without `--go`. `infra/main.bicep` is what it makes.
- There is no build step. Node runs the TypeScript, so use only syntax that can be stripped away.
- `src/app.js` is the only script a page may run, and every link and form has to work without it. Text from a note is always escaped.
- Never put real notes, names or keys in the code, the tests, an issue or a commit. Examples use made-up people.
