import type { NewNote } from "./notes.ts"
import type { Skill } from "./skills.ts"

/** What an empty brain starts with, so that the map has something to show and each note teaches one thing. */
export const STARTERS: NewNote[] = [
  { title: "Welcome", tags: ["start here"], text: "This is your second brain. Every note is a plain text file in a folder you own, and a point of light on the map.\n\n- [[Link two notes]] to join them with a line\n- [[Give a note a topic]] and it gets a colour\n- [[Ask your AI tool]] to find things and write things down\n- [[What is worth keeping]], if you are not sure where to begin\n\nDelete these notes whenever you like." },
  { title: "Link two notes", tags: ["how it works"], text: "Put the title of another note in double square brackets, like this: [[Welcome]].\n\nThe link can come before the note. [[My first idea]] is not written yet, so it waits near the centre of the map. Press it to write it." },
  { title: "Give a note a topic", tags: ["how it works"], text: "The first tag of a note is its topic. Notes on one topic share a colour and sit together on the map.\n\nIf you keep notes in folders, the folder is the topic instead.\n\nSee also [[Link two notes]]." },
  { title: "Ask your AI tool", tags: ["how it works"], text: "Once your AI tool is connected, say things like:\n\n- \"Save a note that the dentist moved to Thursday.\"\n- \"What do my notes say about the kitchen?\"\n\nIt can search, read, add and change notes. It cannot delete them, and the earlier version of a changed note is kept. New notes appear on the map by themselves.\n\nIt works best when you know [[What is worth keeping]]." },
  { title: "What is worth keeping", tags: ["ideas"], text: "Write down what you would be sorry to look for twice:\n\n- People, and what matters to them\n- Decisions, and why you made them\n- How you did something that worked\n\nOne subject to a note, and a link to whatever it touches. Start with [[People I work with]]." },
]

// Topic, title, text and any more tags. The law firm and everybody in it are made up.
const LAW_FIRM = `
clauses|Liability cap|Limits what either side can owe. [[Mara Finch]] looks after it. See [[Cap amounts]] and [[Insurance change]].|deadlines
clauses|Cap amounts|Three levels, by size of contract. They all sit in the [[Liability cap]].|prices
clauses|Insurance change|Insurers lowered their limits in November. We changed the [[Liability cap]] and the [[Lease review]] to match: [[Review terms once a year]].|prices,deadlines
clauses|Confidentiality clause|What stays private, and for how long. [[Tomas Reed]] keeps it up to date. For a quicker one, see [[Short confidentiality]].|privacy
clauses|Short confidentiality|If a client finds the [[Confidentiality clause]] too long, send this half page.|privacy,email
clauses|Payment clause|When we get paid, and what happens if we don't. [[Plain-English clauses]] take longer to write.|prices
clauses|Data protection clause|Who holds the data, where and why. For [[Privacy terms]] and the [[Privacy update]].|privacy
people|Mara Finch|Looks after the [[Liability cap]]. Prefers a call to an email.|calls
people|Tomas Reed|Keeps the [[Confidentiality clause]] up to date. Best before ten.|privacy
people|Priya Lund|Partner. Signs off anything that needs a careful eye: [[NDA review]], [[Employment contract]]. Teaching [[Joel Marsh]].|training
people|Joel Marsh|Trainee since August. Now on the [[Service agreement]] alone. Next: [[Learn to negotiate]].|training
people|Ines Calder|Runs the front desk. Knows every client by name. Wrote [[Client questions]].|calls
people|Harbor Group|Our biggest fixed-fee client. Wants answers before 5. See [[Fixed-fee work]].|key clients,deadlines
people|Dov Aster|Arranges visits for the law school. No client files: [[Client questions]].|training,privacy
playbooks|Service agreement|Scope first, then payment, then how it ends. Uses the [[Master template]] and a [[Second read]].|drafts,reading
playbooks|Master template|The clean copy every contract starts from. Never draft over it. Rescue: [[Restore a version]].|drafts
playbooks|Restore a version|Open the version history and pick the last approved copy.|software,drafts
playbooks|Lease review|Renewal dates first, then rent increases. Gets a [[Second read]].|reading,deadlines
playbooks|NDA review|Three checks: who, what and how long. [[Priya Lund]] signs off every one. Wording from the [[Confidentiality clause]].|reading,privacy
playbooks|Employment contract|Pay, notice and what happens on the last day. The same wording starts the [[Contractor agreement]].|drafts
playbooks|Privacy terms|Say what's collected and who sees it. From the [[Data protection clause]].|privacy
playbooks|Contractor agreement|Busiest in January. Last year we ran out of time: [[Book reviewers early]].|drafts,deadlines
playbooks|AI first drafts|AI writes the first draft from wording we approved. Feeds [[Contracts under four days]].|software,drafts
playbooks|Second read|Somebody who didn't write it reads it start to finish. Scans need extra care: [[Document system check]].|reading
office|Document system check|Every March. Search has missed old scans since the last one.|software
office|Slow search|Stalls after lunch. A restart fixed it for a month. Ask about the [[New document system]].|software
office|New matter list|Conflict check, engagement letter, folder, deadline. Questions to [[Tomas Reed]].|weekly,training
office|Sign-off list|Start from the [[Master template]], check the names, get a lawyer's yes. Keeps [[Contracts under four days]].|weekly,reading
office|Client questions|One answer for each question clients ask about AI. Checked by [[Ines Calder]] each month.|email,privacy
office|Monday queue|Longest from 9 to 10:30. A second reviewer cut it by half: [[Second reviewer on Mondays]].|weekly
office|Privacy update|New [[Privacy terms]], a cookie notice and a note to staff. Starts in September.|privacy,email
results|Review terms once a year|One planned change in January is easier on clients than surprises. Began after the [[Insurance change]].|prices
results|What a contract costs|Three hours to draft, two to review, one on calls. See [[Service agreement]].|prices
results|Contracts under four days|We were at nine. AI first drafts, an earlier partner check and the [[Sign-off list]] did it.|weekly,deadlines
results|Fixed-fee work|Pays well above 40 contracts a month, and not much below. [[Harbor Group]] sends 25.|prices,key clients
results|New document system|Two quotes in. Decide after the [[Document system check]].|software,prices
decisions|Why we stopped weekend work|Little came in and nobody wanted the shift. The [[Monday queue]] got better for it. Look again in spring: [[Weekend trial]].|weekly
decisions|Second reviewer on Mondays|Costs one morning, clears the queue by noon. Keep it. From the [[Monday queue]].|reading,weekly
decisions|Book reviewers early|Last January we were full on nine days of twelve. Agree the [[Liability cap]] in December.|reading,deadlines
decisions|Say no to same-day contracts|It would have broken [[Priya Lund]]'s mornings and the [[Fixed-fee work]].|deadlines
decisions|Keep the template in two places|Somebody typed over it in May. [[Ines Calder]] has the spare. See [[Master template]].|drafts
ideas|Contract health check|Ten old contracts, one page of answers. Test it with the [[Monday queue]].|key clients
ideas|Client workshop|How to read an NDA, eight people, twice a year. [[Priya Lund]] is keen.|training,key clients
ideas|Plain-English clauses|Longer to write than the [[Payment clause]] now. Ask clients first.|drafts
ideas|Clause of the month|One clause explained each month. The [[Lease review]] one did best.|email
ideas|Law student visits|[[Dov Aster]] asked. Twelve students, one hour, no client files.|training`

const pick = <T>(from: readonly T[], i: number) => from[i % from.length]
const WORK = ["Service agreement", "Lease review", "NDA review", "Employment contract", "Privacy terms", "Contractor agreement", "AI first drafts"]
const DECIDED = ["Second reviewer on Mondays", "Book reviewers early", "Say no to same-day contracts", "Keep the template in two places", "Review terms once a year", "Contracts under four days"]

/** The notes that pile up by themselves: clients, contracts, weekly reviews and changes to clauses. */
const PILES: string[] = [
  ...["Ada Pell", "Bram Oake", "Cleo Marsden", "Dario Finn", "Edda Rowe", "Felix Tarn", "Greta Holm", "Hugo Lark", "Ida Bream", "Jonas Wick", "Kit Farrow", "Lena Moss", "Milo Reeve", "Nell Carrow", "Otis Vane", "Petra Dunn", "Quin Asher", "Rosa Thorne", "Silas Birch", "Tilda Crane", "Ugo Penn", "Vera Stoke", "Wilf Garner", "Xena Holt", "Yara Lind", "Zeno Clay"]
    .map((name, i) => `clients|${name}|Runs a ${pick(["design studio", "building firm", "software company", "training company", "delivery firm"], i)}. Last asked about [[${pick(WORK, i)}]]${i % 4 === 0 ? `, and about the [[${pick(["Contract health check", "Client workshop", "Clause of the month"], i / 4)}]]` : ""}.|${pick(["key clients", "", "calls", "", "email"], i)}`),
  ...Array.from({ length: 34 }, (_, i) => `contracts|Contract ${201 + i}|[[${pick(WORK, i * 3)}]], ${pick(["done in three days. Signed off by [[Priya Lund]].", "one name missed. See [[Second read]].", "wrong version opened. See [[Restore a version]].", "slow on the first pass. Drafted by [[Joel Marsh]].", "agreed first time. Cap from the [[Liability cap]]."], i)}|${pick(["deadlines", "", "drafts", "", "reading"], i)}`),
  ...Array.from({ length: 16 }, (_, i) => `reviews|Week ${34 + i}|Busiest work: [[${pick(WORK, i * 2 + 1)}]]. Kept to [[${pick(DECIDED, i)}]].${i ? ` Before this: [[Week ${33 + i}]].` : ""}|weekly`),
  ...Array.from({ length: 13 }, (_, i) => `clauses|Update ${41 + i}|To the ${pick(["[[Liability cap]]. No change needed.", "[[Confidentiality clause]]. Two words cut.", "[[Data protection clause]]. New rule added.", "[[Payment clause]]. One date fixed."], i)}|${pick(["reading", "email", "calls"], i)}`),
]

export const EXAMPLE: NewNote[] = [...LAW_FIRM.trim().split("\n"), ...PILES].map(line => {
  const [topic, title, text, more] = line.split("|")
  return { title, text, tags: [topic, ...more.split(",").filter(Boolean)] }
})

export const EXAMPLE_SKILLS: Skill[] = ["answer a client", "plan the week", "price a contract", "compare two drafts", "write a clause", "check a name", "chase an invoice", "plan the rota", "sum up a call", "draft a newsletter", "compare suppliers", "find a precedent", "log a contract", "reply to a request", "explain a clause", "find a signed copy", "write a job advert", "train a new starter", "count the hours", "plan a workshop", "check the dates", "spot late replies", "tidy the notes", "link the notes"]
  .flatMap(name => ["", "quick ", "monthly "].map(kind => ({ name: (kind + name).replaceAll(" ", "-"), about: `Made up for this example: helps the law firm ${name}${kind ? `, the ${kind.trim()} way` : ""}.` })))
