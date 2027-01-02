# Vault data

The shape of every kind of note the plugin owns: which `type` marks it, which properties it
carries, and where new ones are put. Dates are `YYYY-MM-DD` and times are `HH:mm` unless said
otherwise; a note that breaks that is a note the plugin will read wrongly.

Note frontmatter reads use `js-yaml` 4's default schema. An unquoted time such as
`time: 12:30` stays a string through property updates; leading-zero integers such as
`0755` are decimal (`755`), not legacy octal. Quote a numeric-looking value when its
exact text, including leading zeros, matters.

PDF exports omit Abele's note header and footer by default. The `pdfIncludeHeaderFooter`
boolean in plugin settings includes them when enabled and travels in the Other settings
section. Note-body blocks are exported regardless of this setting.
Mermaid and Pele diagrams, including circuits, export as SVG with selectable text.

## Tasks

`type: task`. One note per task, in the tasks folder (`Tasks` by default).

| Property     | Meaning                                                                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `created`    | Date the task was made                                                                                                                                                                                                                      |
| `date`       | The day it is scheduled for                                                                                                                                                                                                                 |
| `dateTime`   | Time on that day, `HH:mm`                                                                                                                                                                                                                   |
| `due`        | Deadline date                                                                                                                                                                                                                               |
| `dueTime`    | Time of the deadline                                                                                                                                                                                                                        |
| `completed`  | Date it was finished. Its presence is what "done" means                                                                                                                                                                                     |
| `recurrence` | Repeat rule, when it repeats                                                                                                                                                                                                                |
| `groups`     | What the task belongs to — the project, the person, the note it came out of                                                                                                                                                                 |
| `priority`   | `low`, `medium` or `high`. Anything else, or nothing, is no priority. The property's name is selected by `taskPriorityProperty` (default `priority`); read that setting before writing. `priorityProperties` only controls property widgets |
| `labels`     | Labels, one value or a list — `labels: [work, errands]`. The property's name is a setting (`taskLabelProperty`); read it before writing labels, it may not be `labels`                                                                      |

Priority orders the task list of tasks without a date, highest first; dated tasks stay in date
order. Labels are free text: write them plainly, without a `#`. Colours for labels live in the
settings, never on the task. The task's own body is its description.

A subtask is a task with another task named among its `groups` — `groups: ["[[Tasks/Mount the
station]]"]` — and nothing else: there is no `parent` property, and one task may be a subtask
of several. Lists show it under its parent, the parent's row counting done of all; a parent the
list does not show is named under the subtask instead. Closing the last open subtask automatically
closes its parent and eligible ancestors. Unticking a subtask reopens only ancestors whose
current completion was automatic; manually completed parents stay closed. Tasks
written into each other's groups (a circle) show flat and never participate in automatic completion
or reopening, including propagation to their external parents. To make a subtask,
add the link to the task's `groups`; to undo it, remove that link.

Expanded subtask rows are remembered locally under `abele-subtasks-open`, as a list of task
paths in Obsidian's local storage. This affects every task list on that device and does not
change task notes or travel with settings.

An automatically completed parent stores `abeleAutoCompleted` alongside `completed`, with the
same date value. This provenance travels with the task note. Reopening removes both properties;
an explicit completion toggle clears the marker. A changed completion date or a missing marker
prevents automatic reopening. Parent writes change only completion fields and preserve the
current body and other properties, including unsaved content in an open editor.

Completion is `completed` being set. Do not add a `done` or `status` property.

Completing a repeating task through its header or card creates the same next occurrence:
advance each existing `date` and `due` by `recurrence`, or calculate them from the instant of
completion when the rule says `from completion`. Missing endpoints remain absent. The copy
has no `completed` property; existing subtasks keep their completion state and group links.
Undoing completion creates no copy, and completing the task again keeps the copy it already made
while that one is open, on the day it had, even when it is completed again on another day. Two
repeating tasks that share a title each get their own next occurrence.
Counted rules skip inactive periods: `every 2 weeks on Monday` advances two weeks, and
`every 2 months on 15` advances two months after the current month's 15th.

## Dates, priorities, labels and groups

Properties named in `dateProperties` (by default `date`, `due`) are drawn with a day back, a day
on, how far away the day is and a button to its daily note. A step keeps the shape: `2026-05-01`
stays a date, `2026-05-01T09:30` keeps its time. An empty one counts as today.

Those in `priorityProperties` (`priority`) take `low`, `medium` or `high`, raised and lowered a
step at a time; lowering `low` empties it. Those in `labelProperties` (`labels`) are a list,
`labels: [work, errands]`, added to from the labels the vault already uses. Those in
`groupProperties` (`groups`) are a list of links, `groups: ["[[Garden]]"]`, edited as any list
of links, with a button adding one of the notes already used as groups; any note, or one not
written yet, can be a group, a new one is written as a plain `[[link]]` and the others are kept
as they were. Write these values in those shapes; a value the
drawing cannot read is shown as it is and left alone.

## Inline checklists

An inline checklist is Markdown in a note's body, not a `type: task` note. Do not create a
separate task note merely to track a list item. Preserve the list's text, indentation and
links when editing a marker with the normal note read/edit tools.

| Marker         | Meaning     | Open | Done |
| -------------- | ----------- | ---- | ---- |
| `[ ]`          | Open        | yes  | no   |
| `[/]`          | In progress | yes  | no   |
| `[x]` or `[X]` | Done        | no   | yes  |
| `[-]`          | Cancelled   | no   | no   |
| `[>]`          | Forwarded   | yes  | no   |
| `[<]`          | Scheduled   | yes  | no   |
| `[?]`          | Question    | yes  | no   |
| `[!]`          | Important   | yes  | no   |

Write `- [/] Sample item` while it is in progress and `- [x] Sample item` once it is done.
Cancellation is not completion. When reporting progress, keep cancelled items separate from
both done and open items. Do not treat every non-space marker as done, even though Obsidian's
rendered HTML can mark it `checked`. Leave unknown theme-specific markers unchanged.

The note tools and scripts read/write these markers as ordinary Markdown; there is no
checklist-item API or automatic inline progress counter. `read_tasks` and the task-note
lists still deal with task notes and their `completed` property, not these list items.
Repeating task notes reset completed `[x]` items in their body as before; alternate markers
are retained. The special `- [ ] [[task-note]]` embed remains a task-note widget, not a new
inline state control.

Reading view and Live Preview draw each state distinctly. A checkbox's context menu (hold
on mobile) chooses a state, and **Cycle checkbox state** cycles the editor's current list
line. Normal clicks keep Obsidian's toggle. Neither action edits fenced code examples.

## Any note: description and cover

Two optional properties on any note. The backlinks at the foot of a note are cards, and a
note that has these shows them on its card; a script's `noteInfo` returns the cover too.

| Property      | Meaning                                                                             |
| ------------- | ----------------------------------------------------------------------------------- |
| `description` | One or two sentences on what the note is; a card shows the first two lines          |
| `cover`       | A picture: `"[[poster.jpg]]"`, a vault path, or an HTTP(S) image address. Shown as a thumbnail |

Worth filling on notes that are linked from many places — a person, a place, a film — so the
list of backlinks says what each one is without opening it.

## Naming notes

A note's name cannot carry `* " \ / < > : | ?` — Obsidian refuses those itself — nor `#`, `^`,
`[` or `]`, which it will write to disk and then never link to: `[[Note#x]]` addresses a
heading, `[[Note^x]]` a block, and a bracket ends the link.

`create`, `mv` and `cp` take those characters out rather than refusing, and their reply says
what the note is really called: `Created: Notes/Weekly report.md (renamed from "# Weekly
report.md": "#" cannot be used in a name)`. **Read the path back from the reply** — linking to
the name you asked for will point at nothing. A name that cleans to one already taken is still
refused, because that is a collision rather than a typo.

The usual way this happens is deriving a name from a markdown heading and keeping the `# `.
Apostrophes, commas, ampersands and percent signs are all fine and are left alone.

## Links to lines

To point the person at particular lines of a note — in a reply or written into a note — link
the lines, not just the note. The range goes where a heading would:

```
[[Projects/Budget#L12-L18|the totals for March]]
[[Projects/Budget#L40]]
[the totals for March](Projects/Budget.md#L12-L18)
```

A click opens the note with those lines selected in the editor, or flashed in reading view;
Mod-click opens it in a new tab. Lines count from 1 over the whole file, **frontmatter
included**, exactly as `read` numbers them — take them from there rather than counting by
eye. Give the link a label saying what is there. A range
past the end of the note stops at its last line. Without the plugin the link still opens the
note, only at the top.

The person gets the same links from **Copy link to lines** on the editor's menu.
With text selected, **Copy link with text** uses the visible selection as the link label.
The command of the same name is also available for a hotkey or the mobile toolbar.

## Files in properties

A property can hold a file of the vault. Obsidian's **File** type is one file, and the plugin
adds **Files**, a list of them; the type is chosen per property name, the way Obsidian keeps any
user choice (`.obsidian/types.json`). When the host supports plugin defaults, these apply only while the plugin is loaded. Older hosts save them with the vault’s property types. While the plugin draws properties, `file` is a File and `files` a
Files property unless another type was chosen for them, so those two names need no type picked. Write the value as a wikilink with the extension, so Obsidian keeps
it up to date when the file moves: `file: "[[Books/Dune.epub]]"`, `files: ["[[a.pdf]]",
"[[b.png]]"]`. A bare vault path is read too. The plugin draws these, and `cover`, as cards with
the file's picture; the value stays plain frontmatter, and without the plugin a Files property
shows as a raw list.

## Attachment folder rules

`attachmentRules` in the plugin's `data.json` is an ordered list of
`{ notesFolder, location, attachmentsFolder, subfolder }`. An attachment saved for a note —
pasted, dropped, recorded, imported, or written by the plugin itself — goes where the rule on
the deepest `notesFolder` holding the note at any depth says (folders compared without regard
to case; `/` is the vault root). `location` is Obsidian's own choice: `note` beside the note,
`folder` into `attachmentsFolder` (`/` is the root), `subfolder` into the folder named
`subfolder` under the note's folder. The field the current `location` does not use is kept, so
switching back finds it. A rule missing its notes folder, or the field its `location` needs,
applies to nothing. Notes under no rule use the vault's Files and links setting, which the
plugin never changes. Rules from the first shape, `{ notesFolder, attachmentsFolder }` with
`./` or `./name` meaning beside or under the note, are moved to the matching `location` when the
settings load or arrive in a transfer. The rules travel in the Other block of a settings
transfer.

The plugin stores the image import preference in `compressPastedImages` and the
longest side in `pastedImageLargestSide` (zero keeps the imported dimensions).

## Logs

A log is a piece of writing that shows up in the notes it mentions. Two kinds:

- **A paragraph** inside a note whose `type` is in the log types list (`journal`, `log`,
  `daily` by default). Every wikilink in that paragraph makes it appear in that note's timeline.
- **A whole note**, when it points at something through `groups` rather than in its body. This
  is how a meeting report is written.

So a line in a daily note mentioning `[[John]]` and `[[Coffee House]]` appears, dated, on both
of those notes. That is the plugin's central idea: write once, in the place you are writing,
and read it from every relevant context.

## Journals

Journals are configured sets of dated notes — a daily note, a monthly one, a health diary —
each with its own path template such as `Journals/{{date:YYYY}}/{{date}}`. A journal note is
found by its date and path, not by a property, so creating one by hand in the wrong place
makes a second note for that day that nothing will find. Use the journal commands.

## Calendar views in bases

A `.base` file can show the notes it finds on a calendar: a view with `type: abele-calendar`.
Its options sit in the view's own entry and all of them may be left out:

```yaml
views:
  - type: abele-calendar
    name: Calendar
    mode: month # month, week, year or life — where it opens
    dateProperty: note.date # the day a note is on
    timeProperty: note.dateTime
    endProperty: note.due # the last day, for something that spans days
    endTimeProperty: note.dueTime
    showCalendarEvents: false # true adds the external calendars' events
    doneLast: true # false lists done tasks where the sort puts them
    lifeExpectancy: 90 # years the life layout draws; left out, the plugin setting
```

Left out, the four properties are the task's own, so a base over the tasks folder needs none of
them. A note goes on its date, or on its end date when that is all it has; with both it spans
the days between. A time comes from the time property or from a date written with one
(`2026-09-26T10:00`). A note with `completed` set is struck out. The base's `groupBy` colours
the notes, one colour per group, and its `sort` orders the notes within each day, done tasks after the rest unless `doneLast`
is false. Nothing about a
calendar view is stored anywhere but the `.base` file — except what the `life` layout counts
from: a life in weeks, a row per year of age and 52 weeks to a row, starts at the person's
`birthDate` in the plugin settings and runs to `lifeExpectancy` years, both shared by every base.
A row starts on a birthday, so its weeks are counted from there, not from Monday; the last week
of each row takes the day or two a year has over 52 weeks. Each week is tinted by how many of the
base's notes fall in it.

A base can also draw its notes on a timeline of history, `type: abele-timeline`, read from dates
written as text (`490 до н.э.`, `XVI век`, `ок. 1450`) — see the `history` section.

Dragging a note on the calendar writes into that note's frontmatter: every date property it
has (start and end) moves by the same number of days, and dropped on an hour its time is set,
an end time on the same day moving with it. A time goes where the note already keeps it, in
the date value or in the time property. Formula dates are never written.

## Transactions

`type: transaction`. One note per transaction.

| Property                           | Meaning                                                           |
| ---------------------------------- | ----------------------------------------------------------------- |
| `date`                             | When it happened                                                  |
| `from`                             | Wikilink to the account it left                                   |
| `to`                               | Wikilink to the account it went to                                |
| `amount`                           | Number                                                            |
| `currency`                         | Currency code                                                     |
| `foreignAmount`, `foreignCurrency` | The same sum in a second currency, for multi-currency             |
| `category`                         | Wikilink to a category note                                       |
| `groups`                           | Anything the transaction relates to — a trip, a project, a person |

Whether a transaction counts as income, spending or a neutral transfer is decided by the
_types of the accounts on each side_, never by the sign of the amount. Amounts are positive.

## Accounts

Account notes have `type: account` and are what `from` and `to` point at. Their `accountType`
is one of `asset`, `revenue`, `expense`, `liability`, `computed`, `mixed`. Money moving from a
`revenue` account is income; money moving to an `expense` account is spending. A `mixed`
account is a category that can act on either side: `mixed` to `asset` or `liability` is income;
`asset` or `liability` to `mixed` is spending. `mixed` to `mixed` is a neutral transfer, as is
`asset` to `asset` (which changes the individual balances, not net worth).

Like expense and revenue categories, mixed accounts have no fixed currency or wallet balance.
Their activity is tracked per transaction currency. They are excluded from net worth. The
account chart shows separate income and expense activity; the accounts list shows signed net
category flow (money into the category minus money out). Edit `accountType` in the note's
ordinary Properties editor.

## Time entries

`type: time-entry`. One note per tracked stretch.

| Property  | Meaning                                                             |
| --------- | ------------------------------------------------------------------- |
| `start`   | Start, date and time                                                |
| `end`     | End, date and time. Absent or null means the timer is still running |
| `groups`  | What the time was spent on                                          |
| `togglId` | The Toggl entry it was imported from; importing again skips it      |

Totals roll up through `groups`: time tracked against a task also counts towards the project
that task belongs to, and so on up.

## Counters

A property named in the `counterProperties` setting is a counter: the plugin draws it with − and

- beside the number. Its value is a plain number, `reps: 12`; empty or missing counts as 0, so the
  first + writes 1. Write a number, never text, into one; a value that is not a number is shown as
  it is and the buttons leave it alone.

## Chats

Assistant display records can carry `incompleteReply` when a response ended early. A save that
restores missing display records uses this flag to avoid rebuilding partial text as a finished reply.

Chats are `.abchat` files under the chat folder, one JSON record per line. While one is being
rewritten whole, a copy of the new content sits in the plugin's folder under `chat-backups/`, on
this device only, and goes once the file is written; a file found cut short by a crash is put
back from it, in the longer of the two versions the copy holds. A copy that no longer matches its
chat is set aside there as `<name>.abchat.<id>.retained` and never deleted. When a save is refused,
the file is read again and joined with the open conversation by message ID; if one message was
changed on both sides, or the file goes on refusing, the whole conversation is written to a chat
beside it, titled `… (saved separately)`, which the tab then uses, and the first file is left as it
is. A discussion keeps its own file, and only its messages are copied to such a chat. Besides the
conversation, a chat's metadata record remembers what it _did_: `touched` lists the notes it
is linked to — the ones it wrote to (created, edited, replaced, moved or copied into place,
never merely read), each with the time it was last written, and the ones the person attached it
to by hand, each with the time it was attached. The two are the same entry and look the same;
detaching a chat from a note removes its entry either way, and a later write links it again.
Scripts — `.js` files under the scripts folder — are linked the same way, `create_script`
included, and list their chats under the code when opened; no other file is linked.
The desktop open-chats pane stores fold preferences, its first-use time, and the newest seen
result time per conversation in vault-local interface storage. The existing tab layout owns the saved list of open conversations.
The activity preview is derived in memory from the conversation and its live state.

`recap` is a one-sentence summary of the work, written by the background model after a turn
that wrote something. Both are copied into the chat index, which is
what draws the **Chats** list under a note: one card per linked chat, with its title, its recap
(or, for a chat that never wrote, its summary) and the date of the link. `summary` is a sentence or two on
what the chat is about, shown under its title in the chat history; the background model writes
it from the text the person and the agent exchanged — never from what a tool returned — after
the first turn and again as the chat grows, and for an older chat when its card first comes on
screen in the history. It is copied into the index the same way. The history's first/last
message dates are cached from sent user and assistant turns only: system dividers, tool records
and drafts do not move a chat. Cached dates are versioned and rebuilt once when their derivation
changes. When no turn has a date, the last-message order uses the chat's stored creation date,
or leaves its date unknown, never a file time or the current time. The creation-date order can
use the file's creation time when neither a first turn nor a stored creation date is known. A comment chat carries the
same fields but is not in the index, so it appears in no footer until it is opened as a full chat.
Renaming a note or a script rewrites the path in both places. Do not edit these fields by hand.

A person's message that replies to places of the agent's answers keeps them in `replyTo`, in the
order they stand: each has `messageId` (the answer replied to), `quote` (the selected words, or
the answer's opening of up to 280 characters when it was replied to whole), `start` (where the
selected words begin in that answer's rendered text; absent for a whole answer) and `at` (where
the place stands in this message's `content`, as an offset; `content` holds only the person's own
words). A place whose answer is not on the shown branch stays in the record and is drawn faint.
The model-facing record of the same message carries the links block instead (see the agent's
Chats reference); a copy made with **New chat from here** points `messageId` at the copied
answers. The composer's draft holds each place as a private-use token inside its text, so a draft
restored from the queue, Stop or Edit carries them without a separate field.

A saved composer draft keeps the text, attachment paths and links inserted for pictures in the
device's local tab store. A sent message stores the links in its text and the picture paths in
its attachment list.

Unsent messages waiting behind an active turn are stored in the chat metadata as
`queuedMessages`: each has an `id`, `content`, optional `replyTo` as above, and optional
`attachments` containing vault paths, exactly as in a normal user bubble. Imported media stays in the ordinary attachment
folder, never as binary data in settings. Enqueuing saves immediately; consumption, editing
and cancellation update the chat's queue. Reopening restores the queue. Automatic sending requires a matching installation-local
record of the chat's path, entry ID, and payload digest. A vault rename or move carries
that record to the new path. Replacing the chat file at the same path preserves matching records.
Copies require an explicit send. This bounded record is saved before the queue entry is written
and removed on delivery or withdrawal. Entries without matching evidence,
including legacy entries without an owner and entries restored without local storage, can
be cancelled or sent explicitly with **Send from here**. Cancelling a queued
message removes only its reference, not the referenced vault file.

Device-owned entries in `queuedMessages` carry an optional `ownerDeviceId`. An entry created by
**Send from here** records the previous entry in `replacesQueueId` and the first in `originalQueueId`.
An explicit **Send from here** waits for no acknowledgment, so both sends can appear in the chat within one sync delay.
Chat metadata also
keeps `withdrawnQueue`, a list of `{ id, at }` records (Unix milliseconds), merged by ID. Evidence stays in
the chat because an older peer revision can still refer to it. Cancellation removes the active
queue entry even when the owner is offline. The optional `settled: true` flag
confirms removal from the queue. The optional `delivered: true` flag records an observed sent
bubble so an older revision cannot put that entry back in the queue.

When a failed append needs to join a replacement chat file, the retry is checked against the
contents it joined. If the file changes again, the session rereads and rejoins it before
retrying, subject to the recovery attempt limit.

The replacement supplies the title, message comments, branch, overrides, and history-card summary.
The session applies its pending edits to these values. It adds or removes comments by ID and sets
or clears overrides by key. A local send or explicit branch switch chooses the branch. Recovering
the session's active message after a rollback republishes that turn on its branch. A manual
rename supplies the title. An automatic title needs an untitled chat or the title in effect when
generation began, and respects a manual title. This comparison includes a previously saved
fallback title. The file moves to a generated name after the save confirms the title. A newly
generated summary supplies the summary.
The save clears only edits that it confirmed, and the session adopts the saved values when safe
for its current turn. Queue entries and attention settlement evidence still merge from both sides.

Automatic node-result
notifications also carry `delegationWake: {sessionId, generation, stopEpoch}`. These are
runtime cancellation markers, not authority: Stop invalidates them, and queued notifications
from a different session/reopen are discarded on consumption. Both queue-draining and
iteration injection preserve the fence through asynchronous preparation. Discarding a wake
does not remove the durable result from the device-local node mailbox.

Stopping an agent keeps completed tool-call/result pairs and already streamed text in the
chat log. Unfinished tool-call message records carry `toolExecution: "interrupted"`; requested
calls that never executed carry `toolExecution: "not-run"`. Neither outcome invents a
`toolResult`. Their model-facing tool-result records carry the same phase as `interruption` and
explicitly tell the next model request that the call was interrupted by the user. Completed
messages are checkpointed individually, even while a later call is still settling. In that
case request projection derives missing pairings from the persisted stop outcomes, without
waiting for the abandoned runtime. A real late result replaces the stop outcome. These are
history pairings, not tool-produced output or permission to retry. A tool that finishes despite
cancellation retains its real completed result. Stop does not restore files or replay calls.
Node chats retain completed work in the daemon journal; replay marks unfinished calls when a
run is interrupted without executing tools locally.

The chat tree uses logical folders, independent of directories on disk. The configured
chat-folder template alone determines where new transcripts live. Tree folder creation,
renaming, deletion, filing and dragging never move or rename transcripts. Unfiled chats appear
at the tree root, even when their files live in template directories.

`_folders.abelechats` in the configured chat root is a synced JSON catalog (version 1): folder
records contain a stable `id`, `name`, parent id, `order`, and additive `access` modes. The
catalog also retains node-session membership by stable node reference. A local transcript
stores its folder id as `treeFolderId` in `.abchat` metadata;
`null` means unfiled. An unknown folder id appears at the tree root and is retained in the
transcript. This survives transcript renames and moves. Folder names and paths are
presentation only. Folder access raises agent/default modes for every descendant, is resolved
at use time, and is never copied into chat overrides. Leaving a folder removes its contribution.
The catalog travels in settings transfer's **Chat folder access** file section.
Dragging a folder changes only its catalog parent id, retaining descendant identities and
chat membership. Self/descendant targets and unchanged parents are ignored; a sibling name
clash is rejected, as with renaming. Folder access is resolved from the new ancestry.

Existing disk directories and their `_folder.abeleaccess` files are ignored and left unchanged.
They are never converted to logical folders, and no chat membership is inferred from disk
placement. The tree starts with no logical folders until the person creates them. Deleting a
logical folder keeps its chats and child folders in its parent (or root). Nonempty folder
deletion asks for confirmation.

Closing a parent closes its nested presentations without restoring files. Helper transcripts
remain in their sidecars. The device-local chat layout retains closed node references, local
parent-chat paths and closed helper-run IDs; these do not restart execution. Message discussions
inherit their parent's logical folder access. The tree discovers closed discussions, including
files outside the chat directory, without adding margin-only discussions to the ordinary
chat-history index. Untitled discussions use their first question as a display name.

Message `usage` optionally retains `cacheRead` and `cacheWrite` token counts alongside
`input`, `output`, `total` and `speed`. Older records without cache counts remain readable.
Input counts exclude cache reads/writes; the total includes them.

Internal system messages may carry `contextSnapshot: true`: immutable snapshots of agent
memory and current comment anchor text appended after stable history. Each belongs to the
visible message identified by `chatMessageId`, follows branch selection and survives reload.
Only changed snapshots are appended; a later one explicitly supersedes earlier snapshots,
including when memory is forgotten. The system prompt retains agent instructions and date.

Tree folds are device-local, stored under `abele-chat-tree-folds` in Obsidian's local
storage. Saved parent chats use their transcript path rather than a temporary tab id.
Selecting a hidden chat reveals its ancestors once; message and activity updates and
reopening the tree preserve subsequent manual folds. Fold state is not synced or transferred.

Each logical folder may also carry `nodeScope`, an array of the same node/project/target
read or edit entries as a chat. Chats receive the union of their own entries and every
ancestor folder's entries. The chat displays these as inherited; moving it out removes that
access. Commands and handing tasks to a node's agents need the Edit and run level. Access needs no
confirmation on each device, but the node has to be registered here and its identity is checked.
Inherited entries are never copied into the chat's own overrides and give nothing to chats
outside the folder.

An explicitly cut local branch carries `pendingBranchCut` in metadata until its first new
record is appended. That record carries `branchCutAfter`, referencing its parent assistant
or completed tool-call message ID. These optional fields survive log writes and compaction;
copies remap references to their fresh message IDs. The selected model context trims the
original assistant bundle at that boundary, retaining genuine prefix results and their
linked injections, never synthetic results for omitted calls. Image injections and stored
result access follow the same cut. The original transcript remains unchanged for its other
branches. Creating or selecting a branch never restores files or executes a tool; the
filesystem remains its current state. Older clients do not implement this optional context
boundary, so use compatible versions when continuing a cut branch on another device.

Agent definitions keep `toolDiscovery`: `sections` (the default) or `all-at-once`. Older
values `all` and `by-group`, and an absent value, mean sections. This setting travels with the
whole agent definition in settings transfer. Open sections are not stored: they are derived from
the `open_<section>` calls on the active branch. Chat metadata keeps `openToolSections` only for
sections open before the chat's own history — those a delegated run inherited from its parent,
or those carried over from `revealedToolGroups`, the legacy list of tool groups revealed before
sections existed. These are discovery state, not permissions; every request still filters tools
by the current agent's and chat's settings. Starting a new chat clears them.
With sections an agent may also keep `toolSectionOpening` (section id, such as `nodes`, →
`always` or `on-request`; absent means the section's default, on request) and
`toolSectionDescriptions` (section id → the owner's own words for what the section is for, used
in place of the default and of a global description override). Both travel with the agent.
Do not edit these records by hand.

Chat metadata `overrides.scope` names files, folders and groups by path. A rename never reads or
rewrites saved chats for it. Each device writes the renames it sees, in order, into device-local
`abele-access-renames-v1`: the latest 300 to 400 in full, the older ones only as a fixed-size set of
old names. `scopeMarks` in the chat's metadata says, by device, the last rename its access has
followed (`at`) and which access that was (`of`, a hash of the entries). Older records may
also contain `told`, which current clients no longer write. Opening a chat applies the renames
after this device's mark. A chat without marks, saved by an older version, follows unless the old
name exists again. The Access list shows an uncertain entry muted and excludes it from effective
access when another device last set the access and a local rename moved that name, or when a
forgotten rename may have moved it. These entries are stored in the optional
`scopeMarks.unsure` list, outside `overrides.scope`. Dismissing an entry, granting its path
again, or switching the chat to full vault access clears the corresponding saved warning.
A rename made on another device that arrives as one file gone
and another made leaves the old entry in scope. Access shows the old path muted while it is
missing and restores its normal appearance if it returns. The new name is followed when the chat
opens on the device that made the rename. None of these records travel in settings. Do not edit them by hand.

Chat metadata `overrides.nodeScope` stores remote scope separately from vault paths:
entries identify a whole node, registered project, or exact plain workspace/Git worktree,
with read/edit/run access. Optional `display: { folder, branch? }` records resolved words when
access is saved, so a missing folder still has a recognizable name after reopening the chat.
It is presentation only, excluded from resource keys and authorization decisions; names learned
from later catalogue refreshes are retained in memory. `overrides.nodeTarget` is selection,
not permission. Both travel
with the chat. Agent `nodeScope` holds defaults for new chats; an explicit chat scope wins,
including an empty scope. `nodeAccessVersion: 1` records migration to folder execution levels.
Legacy enabled command/delegation permissions promote only existing edit folders to run;
read folders stay read. Inherited edit folders are promoted only in the migrating chat,
leaving the shared folder configuration unchanged. Duplicate entries for a folder resolve to
one effective level, the strongest granted level. Access is shared across devices without a local approval ledger.
Connection identity and authorization generations still fence in-flight operations.
Saving chat access as the agent default copies vault scope, full-vault access, node folders,
permission mode and tool modes. Message discussions inherit the nearest parent's scope
unless they already have an explicit scope. Removing/changing
scope fences pending tool reads and new mutations. Node writes and their durable receipts stay
on the daemon; successful edits retain before/after Diff text in the ordinary chat tool result.
`node_propose_edit` remains a separate device-local draft, not an immediate disk writer.
The existing device-local node client database also retains `chatMutations`: immutable requests,
operation IDs, executing-chat identity, pairing authority, before/after text and known receipts.
These records do not travel with a chat. Mutation intents, drafts, letters, execution receipts and
other growing maps use individual keyed rows with revision manifests rather than the shared metadata
blob. Existing blobs migrate in one atomic, batched transaction: an interrupted migration leaves the
original data intact and retries on the next access. Settled, receipted mutation images use a lossless
prefix/suffix delta; exact before/after images and requests remain available for retry and inspection.
This storage compaction never restores files. The rewind dialog uses its own change journal and still
requires an explicit confirmation to restore files. Rollback-compatible delegation snapshots reuse equivalent keyed rows, so other handles do not
repeatedly import them as legacy data. A legacy writer’s actual edits still migrate.
Pending/unknown mutations survive a disconnect or restart;
explicit exact-request retry uses the same ID and cannot rebind it to changed arguments.

Completed node command and integration tool-call records may carry `nodeCommandRun`
(`session_id`, `run_id`), retained from the full result so a paged output preview cannot
detach the command card from its original work line after completion or reload.
Older chats recover this identity from the full stored tool result using its call ID;
an intact identity at the start of a paged preview also anchors the card without rewriting history.
Command calls also retain `nodeCommandOperation` before submission, so pending and running
cards belong to their call while the tool waits. Command cards render only at calls on the
selected branch, never in the chat-wide footer; switching branches does not change their state.
Older waiting calls can recover their operation from the node's retained exact request and
the chat-scoped operation hash, including a target folder inferred when the call ran.

Completed tool-call message records may carry `toolImagePath`, copied from the tool’s own
`details.imagePath` only after successful execution. Generation and editing set that detail
after saving the image; text-only responses set no saved path. The field survives normal log
appends, compaction and reload without a format migration. The artifact view requires this
save evidence for generated/edited images: an approved status and model-authored saved-path
text alone are ambiguous, including in older chats. No evidence is backfilled from transcripts.
Uploaded images and other image-tool references retain their existing sources. Absolute,
schemed and parent-traversing artifact paths stay visible as unavailable references rather
than being normalized into a different vault resource.

Successful foreground fetch calls may carry `toolWebPage` with an HTTP(S) destination
and an optional page title. The built-in fetch executor records this metadata for folded
links when the destination passes the credential checks. Older records and other tool
results provide no folded page link unless they carry that metadata.

A `current_location` tool answer contains personal coordinates, accuracy, acquisition time and
the answering platform. Like other tool answers it is sent to the model and retained in the
chat file; it is not saved as a note property or a global location setting. A background recap
redacts this tool-result content before sending its transcript to the background model.
Compaction runs on the chat's own model, which gets the active history as it is. The original
chat record is retained. The map's **Show my
location** action keeps its position only in the live map and discards it when the map is closed.

A chat that chose its own interceptors rather than following its agent's keeps the choice in its
metadata as `interceptors`, the list in running order, each entry with `id`, `agentId`, `script`,
`checks`, `pattern`, `replyOnly`, `contextDepth` and `enabled` (an empty list is Off). Beside it,
and alone in chats saved before lists, are the single fields of its first switched-on entry:
`interceptorAgentId` and `interceptorContextDepth` for a reviewing agent,
`interceptorScript` for a script, `interceptorPattern` for the messages it is shown,
`interceptorChecks` (`answer` or `both`; absent means the person's messages only), and
`interceptorReplyOnly` for either kind. `interceptorReplyOnly: true` sends the message at once
while the agent reviewer or script may answer beside it; absent or false keeps draft review
or the script's blocking decision. The reply is stored on the reviewed message in
`interceptorChat`, with `interceptorName` and `interceptorCollapsed`, not as an assistant turn
in the main conversation. A script's side reply also has `interceptorScript: true`; ignored
rewrites, holds and tool policies, or failures and timeouts, leave notes in `interceptorChat`.
Following the agent stores no interceptor override. Agent definitions in the plugin's settings also
hold their `interceptors` list (absent on agents saved before lists) and the single
`interceptorReplyOnly` (false by default) and `interceptorChecks` (`message` by default) fields
that mirror its first entry, and all of it travels with the agent in settings transfer. A line in
`interceptorChat` may carry `by`, the name of the interceptor that said it, when several read the
message. A message held among several interceptors carries `interceptorWait`: the `entry` id it
waits at, its place `at` among the `of` that read messages, and `error`, the reason, when that one
failed or was stopped. An answer the interceptor replaced is an assistant
`msg` with a `revisions` entry whose `by` is `"interceptor"`, `proposal` empty and `author` the
interceptor's name (see Reply highlights and revisions); a note, failure or stop of an answer check
is stored in that answer's `interceptorChat`, with `interceptorName`, `interceptorCollapsed: false`
and, for a script, `interceptorScript: true`. Nothing marks an answer that was checked and kept. A message a
script held back, or one it was stopped on, stays in the chat as a draft (`draft: true`,
`interceptorScript: true`), with the script's lines beside it in `interceptorChat`; so do the
lines a script left on a message it rewrote or failed on.

The chat index is `chat-index.json` in the plugin's folder under the config directory, beside its
settings file — not inside the settings, which sync between devices. No sync carries it: each
device keeps its own and rebuilds it from the chat files it holds, so a chat that arrives from
another device joins the list on its own. It is a cache: do not read it to find chats (list the
chat folder instead) and never write it. One that would not parse is kept beside it as
`chat-index.broken.json` for the person to look at, and a fresh one is built.
For large chats on phones, the index keeps the preview size and modification time, model ID,
partial attention state and pending tool IDs and names. These hints never authorize a write.
The index also caches logical chat placement (`treeFolderId`), with a migration marker and
the observed file size and modification time. Navigation reads unchanged placements from
this local cache; changed transcripts, including changes from another device, refresh it.

A tool result or message that showed the agent a file carries `reads`: the file's path, a hash
of its text at that moment, the time, whether it was read, attached or written by the agent, and
the lines when only a window was seen (with the file's length, so windows read one after another
add up to the whole). Bounded deck source reads instead carry `chars` (1-based inclusive UTF-16
source character range) and `totalChars`; character and line ranges are never combined. Once
contiguous reads cover the full current file the range is absent. That is what lets
`edit`, `replace`, `write` and `deck_edit` tell whether the agent has
seen a file as it is now (see the tools section). It travels with the message, so it is gone once
that message is compacted away or left on another branch.

Automatic compaction can run between model requests within a tool loop. The summary marker is
followed by copies of the latest complete tool-call exchange and its injected messages, or the
new user messages waiting for a reply. These retained `int` records keep their content, `reads`
and `stored` data, but their `chatMessageId` names the compaction divider. Older records remain
in the log for earlier branches: selecting a branch before the divider does not include the
retained copies. Only the summary and its following records are sent on the compacted branch.
Reviewed corrections are projected separately from their source replies: they do not define
which model turn has finished and are not copied into the retained exchange under the divider's
id. Their empty `model` identifies a correction rather than a new provider reply, including
corrections materialized in the log for older clients.

What a chat's tools changed in the vault is not in the chat file. It is kept in the plugin's
folder, under `rewind/`, one folder per chat named by the id of its first message: `log.json`
lists every change with the user message whose turn made it, the text a file had before (or
that it did not exist, or where it was moved to) and a fingerprint of what it held after; a text
over 1,024 characters sits beside the log as `text-<id>.json`, named by its change as `file`; a
picture or other binary it replaced sits beside the log as `<encoded-fingerprint>.bin`, unless it was
larger than 20MB. Explicitly prepared Word edits keep their original archive even above that
opportunistic cap, under the same configured history budget. This is on the device where the
chat ran, nothing more. It is kept under the
size the **Rewind space** setting allows (100MB by default; 0 keeps nothing): the chats written
to least recently lose theirs first, then the oldest changes of the chat being written. A change
that has been put back leaves the log. Deleting this folder only takes away the way back.

Binary filenames percent-encode characters that Windows and shared mobile storage cannot
store (the fingerprint's colon becomes `%3a`), while the fingerprint and blob reference in
the log stay unchanged. Reads prefer the portable filename and fall back to the original
filename. Existing history is not renamed or migrated.

Abele Sync offers only `data.json`, `manifest.json`, `main.js` and `styles.css` from this
plugin's directory. Rewind history, chat indexes and recovery backups, reader backups and
legacy positions, calendar and exchange-rate caches, cached user profiles, downloaded
translations, and sync work/recovery files remain local. They are excluded before scanning
and from the engine's scope, including when an older ledger still tracks them. Exclusion
does not publish a deletion or remove a local copy in response to a remote change. Copies
already on a server remain there; updated clients leave them alone rather than clean them up.

Version 1 log entries additionally carry `chat` (the first-message key) and `run` (the invoking
session/turn identity); delegated branches retain their run identity in their root chat's log.
Ownership is passed through a call-local file facade, never inferred from which chats happen
to be running. A suspended script keeps that owner, including its journal directory and binary
copies: late writes are saved under the captured chat key even after its host selects another
chat or no chat. Each key has independent loading and persistence state. Built-in script agents,
cover/thumbnail creation and interactive template creation carry that owned IO context too;
a nested agent still uses its own permissions and scope, not the parent's approval. Unattributed writes through a global app
or third-party command are not claimed by a chat. Restoring does not mute other recordings.
`uncertain: true` on a change means another mutation overlapped its snapshot interval.
Undo refuses those files, discontinuous histories (another writer edited between two changes),
and files whose current fingerprint differs from the recorded result. Rename sources and
destinations (including chains of moves) are one restore unit: refusing any member also blocks
mutating the others, and every member is rechecked before each native mutation. Conflicting files remain
untouched and in the journal; there is no force-overwrite option. Preconditions are checked again
when applying, including at the native adapter queue boundary. Adapters without that boundary
refuse undo rather than risk a read/write race. Old entries without a `chat` owner remain
readable in their existing chat folder but are refused with an ownership explanation, even
when current bytes match: the old broadcast recorder could have captured somebody else's edit. Legacy folder moves cannot prove
ownership of their descendants and are left untouched.

A tool result too long to send whole carries `stored`: its key and the whole text. The model was
sent only the start of it; `read_result` reads the rest by that key, for as long as the chat file
holds the message — compaction and closing the chat included.

### Copies from a conversation point

**New chat from here** writes another ordinary `.abchat` log, containing only the selected
message's ancestry on the displayed branch and linked internal records. Message IDs are
fresh, including the first-message rewind key. The metadata carries the source agent and
sparse overrides, provider/model, custom prompts, tool discovery and interceptor choices;
creation date is new and the title adds `(copy)` in the interface language of that moment. No format field is added for provenance:
`anchor` is a discussion anchor, not a clone-source link, and is not reused.
Queue, pending approvals, recap/summary, discussion anchors/comments, durable selection
identity/bindings and revision proposals are not copied. Message parts, attachments,
highlights and accepted revision history are retained; source selection version IDs are
removed. Unmatched provider tool calls beyond the cut are removed from the copied internal
reply, without executing or resuming them. Wholly unlinked legacy history uses the existing
positional migration first; remaining unlinked records are excluded, never copied wholesale.
There is no provider-side session identifier in the local chat format.

`touched` copies only source-linked notes with explicit `reads` evidence of `via: write` on
the retained internal records, using the last retained write time. Chat-wide manual links and
older links without path-local evidence are omitted, not inferred from tool arguments.
Attachment paths still reference ordinary vault files. Delegated run sidecars receive new
run IDs and paths, recursively, and point back to the new chat/run; they are independently
owned for deletion. Deleting the chat walks run references recursively across every branch,
with repeated/cyclic references visited once. Unreadable transcripts can be removed, but
unknown child references are not inferred. A nested run's `parentChat` may point to its parent run file; returning
there opens the read-only run view, not an editable chat. Chat storage refuses run transcripts
(including recognized torn run headers) on both load and save. The source file, comments and
device-local rewind data are not changed. The reserved clone tab stays read-only during
copying; adoption does not reset its draft. A change to the tab's conversation lifetime cancels
the copy and removes only its independent files, never the replacement conversation.

## Messages between chats

A no-wait cross-chat handoff keeps its queue receipt in the ordinary tool result. Its later answer (or delivery failure) is stored as an incoming automatic notice with the target chat as sender, and the outgoing letter retains the reply or refusal. These notices do not start an agent turn. Reload never resends a handoff; delivery queues are in memory and an unfinished reply is not guaranteed to survive a reload.

Chat records retain the target reference, reply or refusal on a cross-chat tool call (`chatLetter`), the source reference on an incoming message (`fromSession`), and the destination reference on the answering message (`sentTo`). References include the saved chat path so links can reopen chats after a reload. An unresolved target carries `unknown: true`; its identifier is diagnostic metadata, not its display title. An interrupted request is not automatically replayed.

On nodes advertising `session_letters_v1`, cross-chat sends journal a display-only sender
snapshot (`id`, `title`) with the accepted input. Every client can replay that provenance
without installation-local letter metadata. Replies resolve through the admitted input's
`input.reply` final-message references; failed and interrupted outcomes do not return partial
answers. Older nodes retain installation-local provenance and turn-based reply matching.

## Comments

A comment chat is a conversation anchored to one place in a note. The anchor is a marker
written into the note's own text:

    The passage somebody asked about%%c:k7d2ph%%
    The same passage with two chats on it%%c:k7d2ph,3mq0xa%%
    A comment on a position rather than on any text:%%c:v9s1bn%%

`%%c:`, then one or more ids separated by commas, then `%%`. An id is six characters of
`[a-z0-9]`. The marker sits immediately after the passage it is about. Whether it quotes
anything depends on how the comment was made, not on what precedes the marker: one made with a
selection quotes that passage, one made without quotes nothing and marks a position instead.
Markers inside fenced code, inline code and frontmatter are not markers.

A marker is never written into the middle of a construct that a dozen characters would break: a
`[[link]]` or `![[embed]]`, a `[text](url)` link, inline code, a `==highlight==`, a `[^1]`
footnote reference, a callout's `[!type]` or a task's `[ ]` box. A comment made on a selection
that ended halfway through one of those is anchored after the end of it instead, and its quote
reaches that far as well. A fence, frontmatter, any line of a table and a callout's title line
have no such end, and a comment there is refused rather than written — the last two are drawn
by widgets of Obsidian's own, which swallow a marker whole and leave a comment nothing can
reach. The body lines of a callout take one normally.

**Never write, move or edit a marker.** It is an index into a file the plugin owns: an id with
no file behind it draws an icon that opens nothing, and a marker carried away from its passage
silently reattaches somebody's conversation to different text. Editing the note _around_ a
marker is fine — surviving that is what it is for. For an AI discussion, change the commented
passage with `edit_selection` rather than `edit`: it moves the AI discussion's stored quote
with the text. Human comments use exact quote resolution; changing their passage can leave an
unresolved point marker, as described below.

Discussion anchors may also store `code: true` when their selected words originated in a code block. This preserves code typography when the discussion reopens; it does not change the selected text or the context sent to the model.

### Free-form text comments

Human comments use the same `%%c:<ids>%%` anchor tokens, but are **not chats**. Each thread
is versioned JSON at `<commentFolder>/<id>.abcomment` (default `AI/Comments`), next to AI
comments, never in chat history. Only the token enters the Markdown note. One thread owns
`anchor: { note, quote }`, `appearance` (one of the nine note highlight colours or `underline`)
and an ordered `entries` array. Every entry has a stable six-character `id`, Markdown `body`,
immutable full UTC ISO `createdAt` and optional full UTC ISO `editedAt`. The file also stores
`version: 1` and its six-character thread `id`, which must match its basename. Unsupported
versions, invalid timestamps, duplicate entry ids and malformed JSON are refused, not rewritten.

The thread file is created before the marker is published. A failure between the writes leaves
an orphan file which can be reopened and its marker explicitly republished; this does not
duplicate entries or change creation timestamps. Recovery uses a unique exact quote in the
current note, or an explicitly captured current selection when the quote is repeated. Selecting
the same passage with Add comment reopens the retained orphan instead of creating another thread. Cancelling an unsaved comment creates neither file nor marker. Writes compare the
current file revision to the revision read, refusing stale external changes rather than
silently overwriting them. Note and folder renames update anchors, including unloaded threads.
Removing one entry preserves its siblings. Final-entry deletion compares the revision inside
the native adapter's shared trash queue item, after any approval/recording delay. Writes and sync
updates through that adapter cannot enter between the check and trash; unsupported storage is
refused, not deleted with a separate precheck. Out-of-band filesystem writers do not participate
in this adapter queue. Only after the thread deletion succeeds is its marker id removed from
the note. A deletion refusal leaves the marker intact. Chained rename events are serialized. Manually removing a marker never collects the thread file.

Anchoring is exact, not fuzzy: text immediately before the marker, then the nearest exact
quote, otherwise an unresolved point marker. Changes before a passage survive; replacing the
passage may leave it unresolved. AI and human ids at one marker keep separate icons and counts.
These files are JSON system files, not ordinary Markdown notes or AI conversations. Media
cleanup scans their bodies relative to `anchor.note`, exactly like the dialog renderer, so
an image used only in a comment (including a relative `./assets/` link) is not considered unused. With
Obsidian Sync, enable syncing other file types to carry `.abcomment` files to another device.

### AI discussions

Each AI comment is a chat file of its own at `AI/Comments/<id>.abchat` — the folder is
`commentFolder` in the settings — in the same format as any other `.abchat`. The quoted
passage lives there, as `anchor.quote` in the file's metadata, together with `anchor.note`,
the note the marker sits in. The note carries the marker and nothing else. A discussion in a
book is a comment too, anchored to the book and a place in it (`anchor.cfi`), with no marker:
the book's highlights note lists it (see Book highlights). Comment files stay
out of the chat history until somebody opens one as a full chat. Not every user turn in one was
a question: a comment may hold notes the person kept without asking anything, which no agent
has answered and which are simply part of the conversation from then on.

A comment can also be on a message inside a chat — an agent's answer or the person's own. A
message has no text of ours to put a marker in, so the chat keeps the list itself, as `comments` in its own metadata:

    "comments": [{ "id": "k7d2ph", "message": "V1StGXR8_Z5jdHi6B-myT",
                   "quote": "night train", "start": 9 }]

`message` is the message's id, `quote` the words selected as they read on screen, `start` where
they begin in its rendered text; a comment on the whole message has neither. The comment
file's `anchor` is `{ note: <the chat's path>, message, quote }`. Deleting the chat deletes these
comments with it. Leave both lists to the plugin — an entry with no file behind it draws nothing,
and a file no chat lists is reachable from nowhere.

A comment is a chat, so its own messages can carry comments too, to any depth: the list is then
in the comment file's metadata, and the new comment's `anchor.note` is that comment file's path.
Following `anchor.note` upwards from any comment ends at the note or the ordinary chat where it all
started. A comment is tied to a message by the message's id, which neither compacting the
conversation nor editing a user message changes — a user edit starts a new branch and leaves
the old message where it was. An accepted reply revision changes that reply in place and keeps
its original in `revisions`; if its words no longer read the same, its icon sits
dimmed at the end of the message. Deleting a comment deletes every comment under it, at every
depth, and deleting a chat deletes the whole tree hung on it.

## Skills and prompts

Notes with `type: abele-skill` or `type: abele-prompt`. A skill teaches an agent how to do
something and is loaded on demand with the `skill` tool; a prompt is a reusable piece of text
for the person to insert into a chat. Both are ordinary notes and can be edited as such.
Only selected offers enabled skills by name across the vault. All skills offers enabled skills
in the configured skills folder and chat scope, or throughout the vault if the folder is unset.
Notes with `enabled: false` are ignored. The folder choice is saved with AI general settings
and travels on transfer.

## Message cards

A message from a chat can be kept in a note: "Insert into note" in a message's actions writes a
fenced block at the cursor, which the plugin draws as a card with the message's text. Pressing
the card opens the chat — a comment as a comment — and scrolls to that message.

    ```abele-message
    chat: AI/Chats/Planning the trip.abchat
    message: V1StGXR8_Z5jdHi6B-myT
    title: Planning the trip
    date: 2026-09-23 14:05
    ---
    The message's text, as it was when the card was made.
    ```

`chat` is the chat file's path and `message` the message's id in it, always the first two lines
and in that order; everything after `---` is the text shown. `title` (the chat's title when the
card was made) and `date` (when the message was written, local time) are optional: the card
shows the chat's current title when the chat history has one, then `title`, then the file name,
with the date under it. The card's delete icon removes the whole block from the note. The fence is longer than three backticks when the text holds a fence of its
own. The text is a copy: editing it changes what the card shows, not the chat. A chat renamed
since is found again by the message id and the `chat` line is corrected when the card is next
pressed. Do not invent these blocks — a `message` id that is in no chat opens nothing.

## Reply highlights and revisions

Assistant `msg` records may carry `highlights`: entries with `id`, `quote` (rendered text),
`start` (UTF-16 offset in that rendered text), and `color` (yellow, green, blue, pink, purple,
or orange). They are owner annotations, not markdown inserted in `content`. They travel in the
chat file and survive reopen and file sync. Provider history does not include their colours or
turn them into instructions or emphasis. A highlight whose exact anchor no longer matches is
not relocated to another occurrence; its removal remains available in the message actions.

A node tool-call `msg` refused for want of access may carry `nodeAccessRefusal`: `kind`
(`no-access`, `no-worktree`, `offline`, or in older chats `not-approved`, shown as `no-access`),
`node_id` (empty when the chat had no node access at all), and where known `project_id`, `target`
(`kind` with `worktree_id` or `workspace_id`), `access` (`edit` when the call would have changed
files where the chat may only read), `wanted` and `known` (the worktree asked for and the branches
there are). It is what the chat shows under the call with its way through; it grants nothing, and
the agent reads the call's text result only. Giving access afterwards never repeats the call.

A comment tool-call `msg` may carry `replyProposal`: `id`, `parent` (chat path), `message` (parent
reply id), `before` (expected full source), `from` and `old` (verified source passage), `text`
(replacement markdown), `request` (owner message), `author`, `at` (epoch milliseconds), and
`status` (`pending`, `accepted`, or `rejected`). A pending proposal changes nothing in the parent.
Only the owner's diff acceptance applies it, with a stale-source check. Tool permission modes
never bypass that decision. Acceptance is written to the comment file first with `application:
"pending"`; only then is the parent changed. A completed application records `application:
"done"`. If either later write fails, the accepted proposal can be resumed idempotently via
**Finish accepted revision**, not rejected; undo belongs to the parent reply. A stale externally
rejected comment or failed initial decision write never changes the parent.

An accepted parent reply keeps its id and timestamp, replaces `content`, and appends a
`revisions` entry: `proposal`, `before`, `after`, `author`, `at`, and the previous `highlights`.
A replacement written by the chat's interceptor is the same entry with `by: "interceptor"` and an
empty `proposal`; it is projected into the agent's history and undone the same way.
Rendered annotations are retained with the previous version, not guessed onto changed text.
Undo restores that version and its highlights, marking the revision with `undoneAt`. The oldest
`before` remains the original. These fields survive log compaction and file sync. Accepted revisions and undo also update linked assistant `int` text in the same parent-file
write, retaining tool and reasoning blocks. If compaction omitted that reply, an assistant
correction is stored after the summary, linked to the reply id. Corrections never elevate reply
text into a system message. This keeps provider history consistent on older v2 clients too;
the original remains in `revisions`, not the active provider transcript. Normal turns still
append internal records. Do not edit these records by hand.

## Selection return links

**Copy link to selection** creates a durable anchor before exposing an ordinary wikilink:
`[[chat-path.abchat#abele-selection=<encoded-chat-id>/<encoded-anchor-id>|Return to selection]]`.
Each ID is percent-encoded independently; the path is a navigation hint only. Returning rebuilds
an identity-to-path index across all `.abchat` files, including unopened/nested discussions,
validates identity even at an existing path, and asks for an explicit choice between copies.
The index is transient, not another persisted store. Discovery and path validation are read-only:
a whole main file wins; a torn file may use a whole safety copy matching its path and recovery
record-count rules. Neither the file nor the safety copy is repaired or removed by discovery,
so an active writer cannot lose its crash protection. Recovery belongs to normal serialized opening.
A recoverable torn file retains its identity and still counts as a duplicate.
Already-open sessions reconcile changed files before resolving the anchor, preserving their draft
and containing branch without flushing stale records. A conflict with pending local work is
reported instead of replacing it or exposing a cached current placement. Reconciliation captures
a local revision counter before reading; any local publication, setting change or write during
that read invalidates the return instead of applying the older snapshot. Return generations are
checked before tab activation as well as before publication. Repeated quotes are never matched
by proximity.

The chat text projector is `chat-text-v1`: concatenated rendered text nodes, excluding comment
badges and code-copy controls; positions use half-open UTF-16 offsets. The current message
source, retained projection and live renderer must agree before its recorded range is marked.
The active branch is retained if it contains the message; otherwise return chooses the oldest
valid descendant leaf, breaking equal timestamps by message ID. Historical placements open the
retained source read-only. Unresolved/conflicting placements keep the captured quote without
highlighting a guessed occurrence. This changes no message Markdown or provider history and
implements no card binding or script launch.

## File triggers

File watches are stored in device-local Obsidian storage for the vault. Each entry
contains the owning chat path, watched vault-relative paths or globs, and its
creation and most recent wake timestamps. Device-local storage also holds the recent
wake timestamps used for pausing, the pause state, and pending file changes with their
watch IDs and causal chat IDs.
The chat log records the delivered paths and any additional event counts with the wake divider.

Background node command checkpoints, output and queued wakes live in a local
IndexedDB inbox for the vault. The chat stores wake references. Other installations
do not inherit the local inbox or its command ownership.

The local output limit is 8 MiB per command and 32 MiB per vault inbox. If collection
reaches a limit, consumed output can free space. If no space is available, the inbox
records an output gap and continues collecting the command’s exit.

### Background HTTP tasks

The device-local background inbox holds redacted HTTP records, pending wakes, and the last
committed replay ID. A replayable GET also keeps its approved request template with key
references, never expanded credentials. A one-shot request keeps its task metadata and
committed output and is marked interrupted if the app restarts while the request is open.
Chat history carries compact wake markers and read references. The device-local inbox
holds the output itself.

Background scripts use the same local inbox. It keeps records and terminal status without
saving a runnable continuation. When the plugin starts again, a previously running
script becomes interrupted and keeps its previously committed records.

### Standing listeners

The device-local background inbox also stores each chat's listener ID, chat and branch
binding, script path and revision, non-secret parameters, device label, startup choice,
last poll time and state. A single transaction commits a page's items, pending sequences,
page boundary and received cursor. The confirmed cursor advances in order after the
saved turns and any service acknowledgement. Duplicate filtering covers queued IDs
and the last 1024 confirmed IDs. A full inbox leaves the incoming page uncommitted.

The chat transcript includes the external data delivered to the model, with the
wake ID, sequences and external, started and completed markers. A saved completion
can settle a pending batch after interruption. Copies of the transcript carry no
authority to run a listener. Stop keeps the local backlog and clears the startup flag.
Starting again with the same script path and parameters on the original branch keeps
that position and backlog. On a branch without the original setup, the new listener
drops the old local pending copy and requests replay from the last confirmed cursor.
Once registration commits, cancelling setup or returning to the original branch
cannot restore that copy. The service must redeliver all unconfirmed items.
A different script or parameters replace the stopped subscription and discard its local
backlog without acknowledging it. Deleting the chat removes the local subscription.
The device-local inbox does not move with the chat to another device.

## Note columns

An ordinary `abele-columns` callout contains two or more direct `abele-column` callouts.
Metadata `ratio=2:1 mobile=stack` gives one positive weight per child; omitting the ratio makes
them equal. A parent-quoted blank line separates children. `mobile=stack` preserves written
order on narrow panes; `mobile=keep` keeps a horizontally scrolling row. The text-and-aside
insertion template uses `ratio=2:1` and marks its second child `abele-column|role=aside`.
An aside shows its native callout heading (or “Aside” when no heading was supplied); main
column titles remain hidden. `mobile=aside-first` stacks asides before the main columns,
retaining source order within each role. `mobile=aside-collapse` stacks in written order
and initially folds each aside under its heading on panes up to 500 px wide. Click/tap the
heading, or use Enter/Space while it is focused, to expand it. Folding is ephemeral view
state, not a source mutation. Wide panes always show the complete aside.
The column menu can change a column's role and select any of these narrow-screen policies.

Print/PDF export restores the written order and configured proportions, expands all asides,
and omits layout/folding controls. Code and table cells wrap for paper instead of leaving
content outside a horizontal scroller. Screen stacking and collapsing do not hide exported
content. The ordinary Obsidian PDF export command works with this record.

Each column supports native lists, tables, code, inline/display math, images, attachments,
note embeds and clickable tasks, plus Abele galleries, Mermaid diagrams, maps and charts.
Wide tables and code scroll within their own block, not the surrounding prose. Galleries
inside rendered columns are read-only (their images and viewer still work); edit the source
to change them. Diagrams, maps and charts size to their column and respond to its resize.
Their resources belong to the render, including asynchronous results arriving after a
Live Preview widget has been replaced. Without Abele the same source remains nested quotes
and ordinary callouts, with all content retained.

Insertion, add/move, proportions and removal commands modify only the Markdown frame.
Removal retains body content, deeper quotes and explicit titles. There are no new properties,
sidecars, settings or transfer keys. The renderer never rewrites source. Unknown parent
metadata, mismatched weights, folding or extra parent content retain native callout rendering.
Source-mutating commands require a strictly accounted-for frame and revalidate its source
range before serializing; unassigned parent content, foreign/collapsible sibling callouts and
code examples are not admitted. Rendered callouts receive source line ranges from the native
quote-tree grammar before strict admission. Rejected ranges are not removed from identity
binding, and any DOM/source or range disagreement refuses the operation.
Code fences close only with a matching delimiter and whitespace-only suffix. Cursor commands, rendered controls and mutation revalidation share one target resolver:
the innermost quote-tree frame is resolved before strict admission, including rejected nodes.
Rejection never falls outward. Both source-range endpoints must equal the strict frame's,
so unsupported lazy continuation is refused. Established DOM bindings cannot be reassigned
after node reordering, including reordering before the first lookup. Identity is captured in
the early post-processor from its original section, never established by a menu or prose click.
Live Preview supplies the full source snapshot and original range before invoking Obsidian's
Markdown renderer; plain task markers retain their render-time source positions. Missing
render-time provenance refuses controls. Frame discovery walks the quote-tree nodes with
normalised callout names read from each node's own first paragraph, not its full container
line. Frames with any non-quote syntax ancestor are not admitted, including frames separated
from a list item by wrapper quotes. Between the cursor and the chosen frame, only
that frame's own direct column quotes are transparent; plain or foreign callouts, extra
quotes and quotes inside lists refuse the command rather than selecting an outer frame.
Every mutation independently verifies the original line prefix profile before serialization.
Leading indentation and retained quote-prefix spacing are copied exactly, not rebuilt from
quote depth; prefixes that cannot be reproduced consistently refuse the write. The surrounding
quote is retained on supported nested-frame removal.
See the writing guide for commands and editing limitations; there are no column agent tools.

## Imported images

Images imported through Abele's chat, gallery, file importer and media downloads are stored
as vault attachments. HEIC/HEIF inputs become PNG only where native decoding is available
(iPhone/iPad), before allocating a collision-free filename. Converted external imports keep
only PNG; an existing vault HEIC is kept beside its new PNG copy. Without native decoding,
HEIC is kept with its original bytes: an external file is imported unchanged,
except that a HEIC/HEIF recognized only by MIME gets `.heic`/`.heif` appended to its filename
(e.g. `sample.jpg.heic`). That suffix preserves the binary type through storage and chat reloads.
An existing vault file is reused without making a duplicate. A notice explains that
conversion is available on iPhone/iPad. Chat attachments store the resulting file's vault
path, not base64 bytes or a temporary system path.

## Screenshots

Every picture the `screenshot` tool takes — of the visible area of a note or script view, or of a full presentation slide —
is written to the attachments folder as `Screenshot <what> <YYYY-MM-DD HH-mm-ss>.png`, the
same folder generated images go to. That is what lets the chat show the picture under the tool
call, so the person sees what the agent saw. They are ordinary image files: nothing reads them
back except the chat that made them, and nothing deletes them — one more each time the tool is
called. A person who does not want them keeping is the one who removes them, like any other
attachment.

## Drawings

The picture editor saves crop, quarter turns, mirror and ink together as flattened pixels at
the source resolution, clipped to the crop frame. Copies use a free `drawn` name beside the
source. PNG, JPEG and WebP retain their format; HEIC/HEIF copies are JPEG and cannot overwrite
their source. Where the device cannot write WebP, a WebP is not overwritten and its copy is a PNG. Edits remain in the open editor until explicitly saved or discarded.

A drawing is an `.svg` file anywhere in the vault whose root element carries
`data-abele-drawing="1"`. Standalone editing and creation have been removed; SVGs open in
Obsidian's picture view and saved legacy drawing tabs are read-only. It is an ordinary picture — white paper sized to what is drawn plus a
margin, one element per item — so `![[Sketch.svg]]` shows it in a note without the plugin. What
the plugin reads back is only the JSON in `<metadata id="abele-drawing">`: `{ "v": 1, "items": [...] }`,
the items oldest (lowest) first, each with an `id` and a `type`:

- `stroke` — `tool` (`pen` or `marker`), `color`, `size`, and `d`, its points packed: the first
  `x, y, pressure` as they are (pressure in hundredths), every one after it as the step from the
  one before;
  hand-drawn stylus strokes keep bounded full-precision triples in `points`, `linear:true`
  and `freedraw:{simulatePressure,streamline}`; mouse/finger strokes retain rounded triples
  and omit `linear`. The profile preserves real pen pressure or
  uses neutral .5 pressure for sensorless mouse/finger nibs and supplies the same outline for
  painting, picking and export. The SVG outline uses compact relative commands. Legacy packed
  and linear strokes retain their renderer; no old stroke data is rewritten. Metadata remains version 1 with the
  original point/tool/size fields, so older plugin versions still open new drawings;
- `shape` — `kind` (`rect`, `ellipse`, `line`, `arrow`), the two corners or ends `x1 y1 x2 y2`,
  `color`, `size`;
- `text` — `x`, `y` (the top left), `text` (lines split by `\n`), `size`, `color`.
- `note` — a note shown on the drawing: `path` (the note's vault path), its box `x`, `y`, `w`, `h`,
  and `scale`, the drawing's units per pixel of the note's text. The file's picture shows it as a
  card with the note's name. Legacy SVG metadata is no longer rewritten on note renames.

Colours are names: `black`, `red`, `blue`, `green`, `yellow`, `pink`. Units are CSS pixels at
100%.

A note shows a drawing by embedding it, `![[Drawings/Sketch.svg]]`, at the drawing's own size
within the note's width and a modest height. A size is Obsidian's own for any picture, written in
the embed: `![[Drawings/Sketch.svg|400]]` for a width, the height following the drawing, or
`|400x300` for a box; the handle at the embed's corner writes it there. To show a part of it,
name the part in the link after `#part=`, `x,y,width,height` in the drawing's units; without it
the whole drawing shows. Nothing goes round the embed:

```markdown
![[Drawings/Sketch.svg#part=120,40,800,500|600]]
```

Older notes name the part in a callout of type `drawing` round the embed,
`> [!drawing|120 40 800 500]` with `> ![[Drawings/Sketch.svg]]` under it; those still show the
part, and a part changed there is kept in the callout.

One drawing may be embedded several times in a note, each with its own part and size. The
legacy embed renderer remains available, without an editing action for the drawing itself.

The explicit **Convert legacy drawings to canvases** command scans all SVGs in the vault.
Each new `.canvas` stores `abele.drawingSource` with the original vault-relative SVG path.
It also stores `abele.drawingSourceHash`, the SHA-256 of the original SVG bytes. If that path
no longer exists, matching bytes identify a renamed or moved source, including folder moves.
Identical SVGs that still coexist at their recorded paths remain separate drawings. Older
conversions without a hash retain path-based matching.
Repeating conversion finds that provenance anywhere in the vault and skips that source,
including when the source or destination was edited. A deleted destination can be converted
again. Existing filenames without matching provenance get a numbered alternative, never an
overwrite. Failed or unsupported metadata is reported and the original remains untouched.
Raw metadata is validated before the tolerant display reader: invalid sizes, colours, pressure
or freedraw profiles are unsupported, never silently repaired during conversion.

Pen and marker strokes become root `abele.ink`, retaining coordinates, pressure, width,
linear mode and freedraw profiles; named drawing colours become their literal RGB values.
For mixed drawings, a file node to the original SVG sits beside the editable ink, preserving
an exact read-only picture of shapes, text, note cards and their original layering. Those
legacy objects are not converted to editable canvas objects. No original or note embed is
rewritten, moved or deleted. The picture editor and reader ink retain their existing formats.

## Books

Book files anywhere in the vault — `.epub`, `.mobi`, `.azw`, `.azw3`, `.fb2`, `.fbz`, `.cbz` — open
in Abele's book reader, a tab of its own; `.pdf` files
open there too when the person has chosen so, and otherwise in Obsidian's own viewer. The plugin
never changes a book or PDF file. Where each book was left is kept outside the notes, in
a JSON file in the vault — `abele-book-places.json` at its root unless the reader setting
`placesPath` says otherwise — so every device reads the same places. It maps a key to a place:
the book's `dc:identifier` as `id:<identifier>`, so renaming or moving the file keeps its place,
or `path:<path>` for a book without one; each place is `{ cfi, fraction, path, at }`, `at` being
when its position last changed, in epoch milliseconds. A normal reader open adds optional
`openedAt` (the last successful open, without changing `at`), `title` and `author` from the
book's own metadata, and `measure: { kind, count }` with `measureAt` (epoch milliseconds when
the measurement changed). Optional `pathAt` is when `path` last changed: a book renamed on one
device is known by its new name on all of them. Position (`at`), name (`pathAt`), last opening
(`openedAt`, with cached metadata), and measurement (`measureAt`) merge independently. An incoming legacy position that omits
these optional fields does not erase them. Measurements saved before `measureAt` existed use
their recorded opening/position time as a fallback when merging; a measurement-only update
neither advances `at` nor makes the reader follow another device. `kind: 'locations'` is the engine's
whole-book text locations (roughly 1,500 bytes each) for reflowing books; `kind: 'pages'` is
its fixed-layout/PDF page count. These are **not printed-edition pages**. Older records omit
these fields; nothing reads unopened binaries to fill them. A new open before any saved CFI
may have an empty `cfi` and `at: 0`, which is not a saved position. Every device writes that file and keeps the latest `at` for each
book. A copy, `book-places.backup.json`, is written just before it in the plugin's own folder, on
this device only. Obsidian's file list does not show a `.json` file; Obsidian Sync carries it with
"Sync all other types" on. The only note written beside a book is its highlights note; a PDF with ink also has its ink folder.

Bookmarks — pages the person marked to come back to — are kept the same way, in
`abele-book-bookmarks.json` in the same folder as the places file, under the same book keys: each
key maps bookmark ids to `{ id, cfi, fraction, label, text, created, at }` — the page's CFI (a
PDF's page as `/6/<2×page>`), the chapter or page it is in, the page's first words, and when it
was made and last changed, in milliseconds. A removed one stays as `deleted: true` for 180 days, so
another device's copy does not bring it back. Every device keeps the latest `at` for each bookmark;
`book-bookmarks.backup.json` in the plugin's folder is this device's copy. The agent sees them
through `book_views` and `book_highlights` and adds or removes one with `book_bookmark`, never by
writing the file. Writers on this device share a per-file queue for the whole read–merge–backup–write
transaction, including separate agent invocations; each retains its own rewind attribution.

`.epub` and `.pdf` files can be linked at a place, like notes at lines. The place goes where a
heading would: `[[Books/Dune.epub#cfi=/6/8!/4/2,/1:0,/1:22|Chapter 3]]` (an EPUB CFI without its
`epubcfi(…)` wrapper, with `[`, `]`, `(`, `)`, `|`, `#`, `%`, `^` and spaces percent-encoded) or
`[[Papers/Paper.pdf#page=4]]` (a PDF page, from 1). A click opens the file there. Give the link a
label saying what is there, usually the chapter.

### Navigation panel width

Obsidian's vault-scoped local storage holds `abele-book-panel-width`: the reader's desktop
navigation split width in CSS pixels, or null for the default 21em. The split uses the same
12em minimum and smaller-of-40%-or-36em maximum as the GitHub file tree. A narrower tab clamps
the displayed width without rewriting the saved preference. This is a device-local UI choice,
not a plugin setting, synced file or settings-transfer entry. On narrow screens the navigation
panel remains a drawer, independent of the remembered desktop width.

### Book highlights

A book's highlights are kept, by default, in `<book name> highlights.md` beside it, with
`type: book-highlights` and `file: "[[<the book file>]]"` (a wikilink, extension included, in a
File property). Notes made before this link it as `book:` instead, which is read the same way;
leave either as it is. It is found by that property, not its name. Each highlight is one callout, in the order of the book:

```markdown
> [!quote|green] [[Books/Dune.epub#cfi=/6/8!/4/2,/1:0,/1:22|Chapter 3]]
> Fear is the mind-killer.
>
> The person's comment, after a blank quoted line.
```

- The type is always `quote`; the colour after `|` is one of `yellow`, `green`, `blue`, `pink`,
  `purple`, `orange` (none means yellow).
- The title is a link to the place (`#cfi=…`), labelled with the chapter or `Page N`.
- The first paragraph is the highlighted words as they were; after a blank `>` line, the comment.
- A highlight is told apart by its place: two callouts linking to the same CFI are one highlight.
- In reflowing EPUBs, if the saved CFI points away from the quote in an opened chapter, the reader may draw the words at a found occurrence instead. The highlight's action row offers **Repair highlight link…** only for verified mismatches. A confirmation lists one or all mismatches found in chapters opened during this reading session; it does not audit the whole book. No link is changed on detection or dismissal. On confirmation only the encoded CFI value of each selected callout title link changes; all other note bytes, including quote and comment, remain as written. Changed, duplicated or colliding locations are skipped. Repeated quotes use the nearest occurrence when the saved anchor is available, so inspect the proposed context before confirming. Other copied links and a discussion's separate saved anchor are not repaired.
- A **discussion** — a chat about the words, started with "Ask here" in the reader — is kept in the
  same note: its chat's file linked after the place in the title. Words only asked about are a
  `chat` callout with no colour; a highlight that was asked about keeps its `quote|colour`:

  ```markdown
  > [!chat] [[Books/Dune.epub#cfi=/6/8!/4/2,/1:0,/1:22|Chapter 3]] · [[AI/Comments/k7d2ph.abchat|Discussion]]
  > Fear is the mind-killer.
  ```

  The chat is a comment (see Comments): its file is `<id>.abchat` in the comments folder, with
  `anchor: { note: <the book>, quote, cfi }` — the book and the place, and no marker anywhere; the
  book is never written to. The link is how the reader finds the chat again, so leave it as it is;
  removing the callout takes the mark off the words and leaves the chat where it is.

- Other callouts, headings and paragraphs in the note are the person's and are left as they are.

**Where highlights go is a setting** (`reader.notesTo`, `notesPath`, `notesTemplate` in the
plugin's settings, and per book `reader.bookNotes[<key>]`, the key as for places): a note of the
book's own as above, or one named note several books share. In a shared note a book's highlights
are the callouts whose place link resolves to that book; a new one is added at the end, its link
labelled `<title> · <chapter>` unless a template says whose it is. A place no chapter of the
contents comes before is labelled with the book's title. Highlights written before the
choice changed stay where they are and still count while their note is the book's own or named in
the settings.

A **template** is an ordinary note in the plugin's template language. The first highlight makes
the note from all of it; after that only the part between `{{#body}}` and `{{/body}}` is added,
at the end, for each highlight. In it `{{ highlight }}` is the callout above (on a line of its
own); `{{ title }}`, `{{ author }}`, `{{ book }}` (a link to the book), `{{ chapter }}`,
`{{ color }}`, `{{ link }}` (to the place) and `{{ date }}` / `{{ date.format('…') }}` are filled in,
anything else is left as written. A template without a body gets each highlight at the end.
Removing a highlight removes the lines its body wrote around it while they still read as written.

The quote and the comment can be fields of their own: `{{ quote }}` is the callout (on a line of its
own) and `{{ comment }}` is the comment, on a line of its own with whatever the body puts around it
(`**Comment:** {{ comment }}`, `> {{ comment }}`), before the quote or after it. With that field the
callout holds the words alone and the comment is kept in the field — read from there and written
there when it changes — for as long as the lines around the callout still read as the body wrote
them; otherwise, and in notes written before, the comment is inside the callout as above. A comment
of several lines goes on the lines after the field's, each with its `>` marks if it has them;
without them its blank lines are left out, since a blank line ends it.

A highlight can also name **forms of its word to underline everywhere in the book**. With a
`{{ forms }}` field in the template's body (on a line of its own, like `{{ comment }}`), they are
kept there, comma-separated; otherwise as the callout's last line, `> forms:: māja, mājas, mājā`,
after a blank `>` line. Keep either shape when editing; an empty field or no line means none.
Set them with `book_highlight` or `book_highlight_edit` (`forms`) rather than by hand. In the note the
forms are a link: it opens the book with its search on them, every place listed. Any link to a
book can do the same: `[[Books/Novel.epub#words=māja,mājas]]`.

The open book redraws whatever the note holds as soon as it changes, so adding, recolouring or
removing a highlight by editing the note is fine; keep the shape above or the reader will not see
it. To highlight words, prefer `book_highlight`: it finds the exact place (a CFI a hand-written
link rarely gets right) and writes the callout where the settings send it, template included.

### Words underlined everywhere

A note whose properties name forms of a word is a **vocabulary rule**: the book reader underlines
each form wherever it stands as a whole word in the books the rule applies to, and a tap on one
opens the note. A translation card is the usual one:

```yaml
word-forms: [māja, mājas, mājā]
word-language: lv
word-books: ['[[Books/Novel.epub]]']
```

- `word-forms` — a list; the note is a rule while it has one. Matched whole and case-insensitively;
  letters with a diacritic are other letters, and nothing is stemmed, so list each form.
- `word-books` — wikilinks to the books it applies to, extension included.
- `word-scope` — `book` (the default: the books listed) or `language` (every book whose language
  is `word-language`, by primary tag: `lv` matches `lv-LV`). With neither books nor the language
  scope it applies nowhere.
- `word-underline: false` — off, the forms kept.

Several rules (notes, highlights with forms) for the same word make the tap a menu. Reflowing
books and PDFs with selectable text use the same forms and properties; scanned/image-only PDF
pages need a text layer to show underlines. Other fixed-layout books are not supported. Only
single words are underlined. Language-wide rules require the book's language metadata (a PDF
without it can still use book-scoped rules). Scripts write these properties with
`vocabulary.mark`; write them by hand the same way.

### Ink on PDF pages

What is drawn on a PDF's pages (the pen under the page) is kept in the vault, never in the PDF:
one SVG per page in a folder beside the book, `<book name> ink/<book name> page <N>.svg` (N from 1).
Each file is the page's size on white paper, one `<path>` per stroke; the reader reads back only
each path's `data-tool` (`pen` or `marker`), `data-color`, `data-size` and `data-points` (`x y
pressure`, repeated, in the page's units at 100%). The page's first stroke also puts a callout into
the book's highlights note, the picture embedded, so it shows without the plugin:

```markdown
> [!ink] [[Papers/Paper.pdf#page=4|Page 4]]
> ![[Papers/Paper ink/Paper page 4.svg]]
```

A page whose last stroke is erased has its file and its callout removed. Renaming or moving the
PDF renames its ink folder and files. A change to a file from another device is drawn when it
arrives.

New reader strokes additionally store `data-linear="1"`, `data-simulate-pressure="true|false"`
and `data-streamline="0.5"`. These preserve the same freehand outline after reload; the original
tool, size, colour and point attributes remain, so older readers still open the files. New
marker paths use a filled outline with `fill-opacity="0.4"`; older marker paths remain stroked.

## Places

The separate Abele Bases map view uses `type: abele-map`; the `map` type remains owned by
Obsidian Maps. It reads the upstream 0.2.2 option keys `coordinates`, `markerIcon`,
`markerColor`, `center`, `defaultZoom`, `minZoom`, `maxZoom`, `mapHeight`, `mapTiles` and
`mapTilesDark`. Selectors are native Bases property IDs (`note.*`, `formula.*`); Bases owns
formula evaluation, filters, search and row order. `groupNearby` defaults to true and can be
set to false for separate markers. Map viewing, panning, theme changes and filtering do not
write notes or Base configuration. History camera state is ephemeral. Only explicit menu
actions save `center` or `defaultZoom`. Native Bases note creation writes a compatible
`lat, lon` string into an ordinary note property chosen by the user, never a formula output.

Plugin settings store `mapBackgrounds`, an ordered list of `{ id, name, light, dark }` objects;
`light` and `dark` are URL arrays. Multiple raster templates draw layers. Missing dark URLs
fall back to the light URLs. The list travels in the Maps settings-transfer section.
Explicitly copying upstream backgrounds reads its `tileSets` list without writing it.
Background selection in an open map and device-location watches are not persisted. Location
watches are released when that map closes. This view does not migrate existing maps.
Place-card contents are read on demand from current notes; Abele gallery pictures use the
same local-link resolution and viewer as galleries. Cards do not save note content.
List visibility, selected place, sorting origin and refreshed centre are temporary per-view
state, not stored options. Moving the camera does not reorder the list until refresh.
Distances measure a straight line; they do not request routes. A selected coincident marker
can move visually apart from its remaining group without changing the stored coordinates.

A place is a note with its coordinates in one property, written `lat, lon` — `coordinates:
"56.9496, 24.1052"` by default, or whatever `mapCoordinatesProperty` names in this vault. The
map block accepts both `coordinates` and `location`. Five decimals is about a metre, which is
as precise as anything here needs. Obsidian's map view reads the property; an `abele-map` block
written into the note carries its own points and routes. Both are read when shown rather than
cached anywhere. A block point may also carry `icon`, an Obsidian Lucide icon name (with an
optional `lucide-` prefix), or `mark`, one or two characters for a numbered or lettered stop.
These are stored with the point; `color` sets its pin colour. Unknown icons use the plain pin.

## Excel files

Workbooks remain ordinary binary `.xlsx` or read-only `.xlsm` attachments at their original
vault paths. Opening/reading creates no Markdown conversion, cache note, sidecar or persistent
setting. The grid indexes one sheet at a time and displays saved formula caches; it never
executes macros, external links or embedded active content. Phone views offer no hand editing.
ZIP limits and strict lexical XML parsing are shared with Word. `.xls` is not supported.
Value/formula edits patch only affected cell spans (adding rows/cells in coordinate order).
Shared groups touched by an edit become ordinary formulas with translated relative references.
Unknown cell metadata survives; unrelated XML and package parts retain their uncompressed bytes.
A no-op retains the exact ZIP. `calcPr` marks recalculation required, and calc-chain parts,
relationships and content-type overrides are removed together. Saves refuse conflicting external
changes and never create a Markdown intermediary. Array/data-table formulas and protected
workbooks are not edited. Local recalculation patches `v` caches and cell type attributes on
formula cells, including other sheets' dependents. Formula XML and unknown metadata survive.
Excel ST_Xstring escapes are decoded once and escaped when writing literal escape-looking
text or carriage returns. Shared whole-row/whole-column references are translated too;
unsupported shared references remain viewable but cannot be unshared. Row span hints and used
range dimensions expand when needed. Trailing row changes never shift existing addresses;
row deletion refuses formulas/structural references rather than attempting a lossy rewrite.
The size cap is checked before reading a vault attachment and again before saving, so an edit
cannot create a file too large to reopen. No calculation engine state is persisted; `calcPr` still requests the spreadsheet app's native
recalculation. Engine-only cycle errors are stored as Excel-compatible `#REF!`, not nonstandard
error tokens. Cell formatting appends styles to the existing stylesheet (fonts, fills, custom
number formats and `cellXfs`); original records are retained verbatim. Cells are patched only
at `s` attributes. If a workbook has no stylesheet, a new part, workbook relationship and
content-type override are created together. Formatting does not touch formula caches.

## Word files

Word documents remain ordinary binary `.docx` attachments at their original vault paths.
Opening and reading creates no Markdown conversion, cache note or persistent document setting.
The Word view displays a disposable rendering of the package; it does not rewrite the file.
All parts are inflated through small input chunks with actual per-part/aggregate byte limits.
The preview receives a rebuilt archive of those validated bytes, never an unchecked original ZIP.
Large packages use a paged text view. External relationships and active HTML chunks are omitted
from the rendering only, not removed from the original document. Text edits patch only affected
`w:t` lexical spans in `word/document.xml`; untouched XML/ZIP parts are retained as their original
uncompressed bytes. A no-op retains the exact original ZIP. Edited packages are re-compressed,
so ZIP container bytes may differ; no Markdown intermediary is written. Immediately before the
binary write, the current bytes are compared with the edit's original bytes; a difference refuses
the write. A read-back immediately after publication checks the prepared result. A different
version reports a conflict and asks the person to reopen rather than claiming success.
The tiny race between the final check and publication remains, as for other vault writes;
in-place editing remains enabled. With agent rewind enabled, the prepared original is retained
in that chat's existing rewind history, including Word archives above the generic 20MB blob cap.
Formatting and structure edits patch only their selected XML nodes. New lists may add
`word/numbering.xml` plus its relationship and content-type entry; new links append relationships.
Inline images imported from the vault are embedded under `word/media/abele-image-N.ext`, with
relationships and content types. The source vault attachment is not moved or removed. Replacing
or deleting an inline image removes/changes its drawing reference; original media and unused
relationships remain in the package, since unsupported parts may still reference them.
There is no new persistent editor setting or sidecar. Phone views do not offer hand editing.

## Presentations

`type: presentation` marks an ordinary Markdown note that opens as a deck. Deck frontmatter
stores `aspect` (`16:9`, `4:3`, `9:16`), optional `theme` (a vault CSS wikilink or `default`) and
optional `transition` (`none`, `fade`, `slide`). Slide markers can enable `steps` for list reveals
or override `transition`. Navigation steps and the presenter timer are ephemeral, not stored.
Standalone `---` lines split slides outside properties and code; `***` is a horizontal rule
within a slide. A slide may start with `::slide{layout=split bg="[[sample-image.png]]" dim=0.4}::`.
Region markers are `::left::`, `::right::`, and `::cell::`. Speaker reminders are ordinary
`> [!notes]` callouts retained in the note but excluded from audience rendering. Links in these
notes derive source counts and a final Sources slide in memory only; no appendix or source-count
metadata is written into the note. Fenced `css`
blocks store deck styling. `slide-script` fences store named-script parameters and refresh policy;
`slide-html` fences store HTML. Optional `htmlNetwork: true` requests interactive HTML network
permission, not an approval itself. Vault-scoped device-local IndexedDB keeps a boolean under
`abele-slide-network:<deck path>`; allow, deny and dismissal are remembered, do not sync or travel
in settings transfer, and a renamed deck needs a new decision. Pending decisions and activation
lifetimes are ephemeral. Nothing is written to a side file. Agent deck edits keep this same
Markdown format; fit reports are transient. A slide `screenshot` stores a PNG in the ordinary
attachments folder and includes its path in the tool result, as other agent images do. It does
not change slide source or device-local network consent. See `slides` for the full codec.

## Canvas diagrams

Diagrams stay ordinary JSON Canvas `.canvas` files, with `nodes` and `edges`. There is no sidecar.
Only standard node `type` values are written: `text`, `file`, `link`, `group`. A semantic shape is
still a text node. Shapes use Advanced Canvas `styleAttributes.shape`: `rectangle`, `pill`,
`diamond`, `parallelogram`, `circle`, `predefined-process`, `document`, `database`. Borders use
`styleAttributes.border`; edge path/arrow styles use `styleAttributes.path` / `styleAttributes.arrow`,
with `pathfindingMethod` and floating-end fields retained. Groups retain `collapsed`; file nodes
retain `portal` and `subpath`. Standard `file` paths and text-card links follow Obsidian renames.
Precise routing stores world-space bend points as edge `abele.waypoints: [{x,y}]` and an optional
caption centre as `abele.labelPosition: {x,y}` (`null` means automatic). Native side anchors and
pathfinding fields remain present; native Canvas can ignore these extensions without losing the
standard connection. Obstacle routing computes and stores bends at edit time; rerun it after moving
cards. Fit-to-content writes ordinary node dimensions, with no measurement cache or sidecar persisted.

Free-line `labelPosition: {x,y}` stores an optional world-space horizontal caption centre at the text baseline; omitted or null uses the segment midpoint. Moving/scaling the line transforms an explicit label position with it.

Free lines/arrows are root `abele.lines` entries: `{version:1,id,from:{x,y},to:{x,y},fromEnd?,toEnd?,label?,labelPosition?,color?}`.
Ends are `none` or `arrow` (omitted ends mean none), coordinates are finite world coordinates, and endpoints are distinct.
Their ids share the node/edge namespace. They use the same edit batches and history, appear in reads, pictures and embeds,
and contribute to Fit bounds even without nodes. Bound connections remain standard edges. There is no drawing sidecar.
Unknown entry versions and fields remain opaque and preserved; an incompatible non-array `lines` container is never overwritten.
Native Canvas may not display the primitives, but retains the extension for returning to Abele.

Freehand ink is stored in root `abele.ink` (free strokes) or node `abele.ink` (attached strokes),
never in a sidecar: `{version:1,id,tool:pen|marker,color,size,points:[x,y,pressure,...],frame?:{width,height},transform?:{x,y,sx,sy}}`.
Colour is a native Canvas preset (`1`–`6`), a six-digit hex colour, or empty for the theme default.
Size is the authoring width; pressure is finite and within 0–1. Attached samples are node-local,
with the node's authoring dimensions in `frame`; painting transforms the entire pressure outline
by the current node's translation and independent width/height scale. It never rewrites points
when the node moves/resizes. The optional positive axis scales and translation in `transform`
are applied before the node/frame transform (identity when omitted). They preserve the entire
outline, not just the centreline, when detaching nonuniformly resized annotations or scaling
ink selections. Free strokes have no frame; their transformed coordinates are world coordinates. IDs share
one namespace with nodes, edges and lines, including opaque ink entries. Unknown versions and
malformed legacy ink are preserved unchanged, not migrated or drawn; incompatible non-array
containers cannot be overwritten by drawing. Attached ink follows its owner's visibility,
even when its bounds reach outside that owner. It appears with the owner in walkthroughs;
free ink is revealed by its ID. Fit, node crops, embeds, agent pictures and exports include ink.
Human pen/marker gestures use the shared `add_ink {stroke,node?}` edit operation, one history
item on completion. Cancellation discards the whole preview; no predictions are saved.
New hand-drawn ink and migrated Excalidraw pencil ink also store
`freedraw:{simulatePressure,streamline}`. Canvas and drawing gestures retain their established
stored sampling: bounded full-precision stylus points with `linear:true`, and rounded
mouse/finger points without that flag. Lift-off retains the last contact pressure at the
endpoint. Reader gestures keep full-precision samples and `linear:true`.
Pen pointers preserve contact pressure; mouse/finger input records neutral .5
pressure. Live profiles use `simulatePressure:false` so velocity cannot shrink sensorless nibs
below the selected diameter. Imported profiles retain their source pressure response.
Perfect-freehand supplies the pressure easing, round caps and quadratic outline for live paint,
saved ink and exports. Pen `size` remains the half-pressure diameter; markers retain uniform
width and opacity and store a filled outline. Older strokes without this profile retain their
rendering. Picking and selection bounds follow the displayed quadratic outline, including
short-stroke caps. Partial erasing bakes the streamlined
centreline and equivalent native nib widths into the resulting fragments, removing the profile
so they are not streamlined twice.
An explicit single-drawing migration creates a new canvas beside prior results; bulk migration
skips drawings already converted. Neither rewrites a prior canvas.
Whole/partial eraser sweeps and lasso edits use that same history. Partial cuts keep the first
fragment's ID and give further fragments fresh IDs, interpolating pressure at cut boundaries.
`update_ink` changes a compatible stroke; `attach_ink` changes its owner while composing the
outline transform. Mixed `move`/`scale` skip a separately selected stroke whose owner is already
moving, preventing double transforms. Grouping may attach selected ink to the group; ink owned
by a selected card remains with it. Ungrouping detaches group-owned ink before removing the
frame. Ungroup refuses opaque/malformed group ink or an incompatible root container instead
of guessing attachment geometry or losing unknown data. Deleting a node deletes its owned
ink, restored with that node by Undo.

Each node/edge has a stable id; agents choose meaningful ids. Native Canvas reorders elements
and keys on save, so all edits and references are by id. Unknown extension data survives Abele
parse/edit/serialize; unknown node types are refused because native Canvas drops them on save.
Abele hierarchy hints are stored as node `abele.parent` (group id, or null at the root), with
`abele.parentGeometry` anchoring the intent to the node/frame geometry that Abele wrote. Native
moves/resizes or deleted frames invalidate the hint: current containment is inferred instead,
without refusing the file. Legacy unanchored hints are trusted only while their frame still
contains the card. No read rewrites stale metadata; a later successful layout refreshes it.
Group metadata is not stored in a second membership file. Creation stores its title in `metadata.frontmatter.title`.

Other Abele-only data lives under `abele` at file/node/edge level. `abele.steps` is an ordered
list of `{id,reveal:ids[],say:string,highlight?:ids[],focus?:id|{x,y,width,height}}`. Step ids are
stable author-chosen names; referenced ids name diagram nodes/groups/edges. Reveals accumulate,
a group reveals descendants, and connections appear once both endpoints are visible. Older
steps without ids receive temporary `step-N` names, persisted on the next step-authoring write.
Unknown step extension fields are retained. Lint reports invalid steps, missing ids and overly
dense reveals (including group descendants). Opaque legacy ink and layout hints are retained. Do not invent new `type` values for these features. Agent changes use an atomic vault
transaction with an expected revision of the file bytes and pending native state. `canvas_read`
and successful writes return that revision; edit/layout refuse versions changed since the read,
checking again at publication. The token is not a stored canvas field or sidecar. An open native
editor receives one undo item per batch. `canvasViewer` is a transferable plugin setting,
on by default, choosing Abele for newly opened canvas leaves; the per-leaf native action keeps
that tab native until reopened in Abele. A view switch never writes the diagram. If the native
editor and stored version differ, adoption waits for native saving/reloading rather than deciding
which version to overwrite; pending edits remain in their native tab. Camera and selected step live only in the workspace
leaf state, not the `.canvas` file. `![[sample.canvas#step=N]]`, `#node=id` and `#part=x,y,width,height` embeds store only
that link in the note; their pictures are transient. Opening an embed as an image keeps the source
path and crop/step in workspace navigation state and regenerates the picture; it creates no
image attachment. Edit opens that source canvas in the same leaf. User whole-canvas PNG/SVG/PDF exports go
into the ordinary attachments folder as new files; current-view and step PNG/SVG exports remain
available. `canvas_export` creates the exact new output path supplied by the agent. Neither
changes the canvas source. SVG embeds PNG pixels, not editable vector paths; PDF stores one
JPEG-backed page, without scripts or selectable text. Output is encoded completely and staged
in a temporary attachment before final delivery; cancellation/failure cleans up that temporary
file where possible, never publishes an incomplete final picture. This is not canvas recovery
or an editable sidecar. Inserting an export appends an ordinary attachment embed to a picked
note, preserving its existing bytes. `look_at_canvas` creates no export file, cache note or
diagram attachment: its PNG is an agent-message image. Source notes and local images are read only within scope.

A canvas migrated from an Excalidraw drawing is an ordinary new `.canvas` beside the drawing,
with `abele.excalidraw.source` naming the drawing's path — the only record that it was migrated,
read to skip drawings that already have a canvas. Pictures kept inside a plain `.excalidraw` are
written once beside it as `<drawing> <id>.<ext>`. If migration fails, it removes only pictures
successfully created by that attempt, leaving pre-existing files and replacements untouched.
Cleanup failures are included in the failure reason. The drawing itself is never written.
After the new canvas is saved, resolved backlinks in Markdown notes and file nodes in other
canvases are redirected to it through atomic file processing. Only link destination tokens are
changed; Markdown image syntax becomes a native canvas picture embed. Each migration reports
reference counts per referring file and update failures. Such a failure leaves the published
canvas and its extracted images intact; it does not roll files back.

Uncertain publication and confirmed-writing/local-acknowledgment-pending work is retained only
in the running session: proposed draft, original baseline, operation kind, and revoked-attempt
evidence. The local recovery action reviews freshly read persisted bytes separately from this
work and native unsaved data. Keep/cancel leaves it intact. Confirmed local discard removes only
that memory and its unresolved evidence, leaving source bytes and history unchanged. It does
not undo a write, acknowledge matching bytes, reconstruct missing history, or save a sidecar.
Any desired change afterward is a new ordinary edit from a fresh read. No reload/crash durability
or automatic uncertain replay is provided.

Human selection and drag/resize previews are transient and never stored as canvas fields.
Note panels are off by default. The canvas menu's “Notes show header and footer” choice is
stored as the boolean `abele.notePanels` in the `.canvas` document. A markdown card's
“Show header and footer” choice is stored as `nodes[].abele.panels`; an explicit `false`
overrides a canvas-wide `true`. Both use ordinary document undo and batched publication.
At an on-screen size of at least 280×320 CSS pixels a card shows the normal header and footer,
with all lists after the first folded locally. At least 120×96 pixels shows task, linked-note,
log and time-entry counts instead; below that, panels are hidden. Camera changes do not
rewrite the canvas. These panels are live card controls, not part of exported canvas pictures.
A completed gesture, text edit, undo or redo applies at once in memory as its own undo step.
Writing the file is batched: after a short pause (about 1.5 s) and at most about 5 s after the
first unwritten change, and at once when the canvas tab closes or switches file, the window
loses focus or the app goes to the background or quits, before native Canvas takes over, and
before any agent tool or export reads or writes that canvas. Each batch is one file write; its
steps keep their own undo entries. Until then the changes exist only in this running session.
Group movement translates descendants once and refreshes the existing parent geometry anchors
only after the entire translation. Group/ungroup use the same ordinary group nodes and hierarchy
hints as agent edits. Resizing changes the standard node geometry, not linked file contents.

## Diagrams

A fenced `mermaid` block (or the `pele` alias) stores Mermaid source, rendered by pele.
This works in reading view, Live Preview, chat, canvas note cards, slides, columns and script
views. Zoom, drag, full screen and source/SVG/PNG copies use the same viewer everywhere.
The **Draw diagrams** setting (`mermaidViewer`) controls drawing; off shows ordinary code.
No vault trust prompt is needed. Colours and fonts follow Obsidian's theme through CSS
variables, including dark/light switches. Mermaid theme directives do not select colours.
HTML labels and JavaScript callbacks are unsupported; external plugins such as ZenUML are
not available. A node with class `internal-link` links to the note named by its label.
Call `check_diagram({source})` before writing: errors include message, 1-based line and
column when available (0 otherwise), and a caret snippet. Do not add sizing directives
or split a large diagram merely to fit the note.

Supported types: flowchart, sequence, class, state, ER, Gantt, git graph, pie, mindmap,
kanban, timeline, journey, quadrant, XY, requirement, Sankey, architecture, C4, block,
radar, treemap, packet, info, agentflow, railroad (including EBNF, ABNF and PEG), tree view,
Cynefin, Wardley map, event modeling, use case, Venn, Ishikawa and swimlane.

The following examples are complete fence contents:

```mermaid
graph LR
  Idea --> Draft --> Done
```


### Circuit schematics

Use a `pele` or `mermaid` fence with `circuit` as its first meaningful line.
Circuit blocks allow up to 24 KiB of source excluding comments. Names and values
use normalized spacing. Use distinct visible names for separate nets or pins.
Long pin captions show their full text on hover.
Declare each component as `Reference: kind value` or use a model name for a block.
List endpoints as `Reference.pin` on a single `net Name: ...` line. Use quotes
around pin names containing spaces or periods. `pin U1.IN left order 1 number A4`
adds display metadata. `nc U1.INT` marks a terminal intentionally unconnected.
Use `#` or `%%` for line comments. Built-in kinds include `block`, `connector`,
`R`, `C`, `CP`, `L`, `D`, `LED`, `Zener`, `NPN`, `PNP`, `NMOS`, `PMOS`,
`SW`, `X`, `BAT`, `OP` and `F`. Fixed symbols have canonical terminals, such
as `R1.1`, `R1.2`, `D1.A` and `D1.K`.

```pele
circuit
U1: Controller
U2: Sensor
net 3V3: U1.VDD U2.VDD
net GND: U1.GND U2.GND
net SDA: U1.DATA U2.SDA
nc U2.INT
```

#### Textbook circuits

Use the same component and net declarations for textbook circuits. `style iec`
selects rectangular resistors and `style ansi` selects zigzags. Earlier blocks
without a style keep their existing appearance. Sources `emf`, `current-source`
and `ac-source`, the `network` cloud, `ammeter`, `voltmeter` and `lamp` use
terminals `a` and `b`. The source arrow points from `a` to `b`. The current source
has two rings. An open `terminal` has only `a`. The `transformer` and
`coupled-inductors` have `p1`, `p2`, `s1` and `s2`. A `potentiometer` adds
wiper `w` to the two end terminals `a` and `b`.

Let the renderer place components and route nets by default. A small simple
series loop with one source gets a rectangular layout, including a voltmeter
across the last load. Narrow views stack panels when the labels would otherwise become too small. For a specific drawing,
append `at x,y right|down|left|up` to a component, quoting its value if it has
one. The grid is shared across panels. `net name: A.a B.b via x,y x,y` overrides
a two-terminal wire with horizontal and vertical segments through the listed
points in endpoint order. Use positions and waypoints only where the automatic
drawing does not give the geometry you need.

`panel name` starts a named subcircuit. Add `between "≡"` after the left panel and
before the next one to print a separator. Reference and net names are unique
throughout the block. Name a component after `along` for an arrow beside the
part, or name a visible net to follow its wire. `current "I_R" along lower curved`
follows an available right-angle corner on the inside of the loop.
`voltage "U_R" across RL right reverse` draws a voltage arrow beside a two-terminal
component. Side, `curved` and `reverse` are optional. These arrows do not connect
pins. Labels accept Greek and Cyrillic directly, `_н` and `^2` for one-character
indices, and `_{вх}` or `^{-3}` for grouped indices. In a quoted label use
`R\\_load` to show a literal underscore.

A voltmeter reads the open-circuit voltage across A and B. The Norton model
predicts the same reading: its current source drives the parallel resistance.

```pele
circuit
style iec
panel network
N: network "K" at 3,6 right
V: voltmeter at 8,6 down
A: terminal "A" at 11,4 right
B: terminal "B" at 11,8 right
net high: N.a V.a A.a
net low: N.b V.b B.a
between "≡"
panel norton
J: current-source "I_N" at 19,6 up
R: R "R_N" at 23,6 down
net upper: J.b R.1 via 19,3 23,3
net lower: R.2 J.a via 23,9 19,9
current "I_R" along lower curved
```

A switched RL loop can leave placement and routing to the renderer.

```pele
circuit
style iec
E: emf "E"
S: SW "S"
L: L "L"
R: R "R"
net supply: E.b S.1
net switched: S.2 L.1
net load: L.2 R.1
net return: R.2 E.a
current "I" along R left
```

```mermaid
circuit
title Status LED
B1: BAT 3V
R1: R 330Ω
D1: LED green
net 3V: B1.+ R1.1
net drive: R1.2 D1.A
net GND: D1.K B1.-
```

Use `direction TB` for top-to-bottom placement. A net can specify its role with
`as signal`, `as power` or `as ground`, and its drawing style with `draw auto`,
`draw wire` or `draw label`. Identical labels denote the same net. A filled
junction dot denotes a branch. A gap at a crossing keeps the nets separate.
`link U1 "Components/Controller"` opens an internal note from a component.
Run `check_diagram` before writing generated diagrams. It reports syntax and
connectivity diagnostics. Circuit diagrams do not check electrical ratings or
manufacturer pinouts.


### Sankey

```mermaid
sankey-beta
Source,Process,10
Process,Output,8
Process,Waste,2
```

### XY chart

```mermaid
xychart-beta
  x-axis [Jan, Feb, Mar]
  y-axis "Count" 0 --> 10
  bar [3, 6, 8]
  line [2, 5, 9]
```

### Quadrant

```mermaid
quadrantChart
  x-axis Low effort --> High effort
  y-axis Low impact --> High impact
  quadrant-1 Plan
  quadrant-2 Do
  quadrant-3 Ignore
  quadrant-4 Review
  Sample: [0.3, 0.7]
```

### Timeline

```mermaid
timeline
  title Project
  Draft : Outline
  Review : Feedback
  Done : Publish
```

### Kanban

```mermaid
kanban
  todo[To do]
    task1[Write draft]
  done[Done]
    task2[Read brief]
```

### Architecture

```mermaid
architecture-beta
  service api(server)[API]
  service db(database)[Database]
  api:R --> L:db
```

### Radar

```mermaid
radar-beta
  axis speed["Speed"], quality["Quality"], cost["Cost"]
  curve sample["Sample"]{7, 8, 5}
  max 10
```

### Treemap

```mermaid
treemap-beta
  "Work"
    "Draft": 6
    "Review": 4
```

### Packet

```mermaid
packet-beta
  0-7: "Header"
  8-15: "Payload"
```

## Transfer files

Files named `Abele transfer <date> <time>.txt` are settings on their way to another device: one
line beginning `ABL1:`, holding the settings the person ticked on the Transfer tab, compressed
and — if a key went with them — encrypted. The Transfer tab saves them outside the vault where
the device lets it (a save dialog, the share sheet), and otherwise into the hidden
`.abele-transfers/` folder, which Abele Sync never carries; older versions put them in the
vault root. They are not notes, they are not content, and nothing reads them except the
Transfer tab on the receiving device. Leave them alone; the person deletes them when the
transfer has landed.

## ZIP archives

Agent `zip` stores an ordinary binary `.zip` file at the explicitly requested new path, creating
missing parents through normal vault APIs. There is no archive sidecar, new note type, settings
schema or source mutation. Entry names describe virtual archive hierarchy, not vault scope.
Ordinary file bytes are preserved. A chat log entry contains only its readable conversation
transcript, even when the source or entry has another extension; private fields stay in the
source chat. Agent `cp` uses the same projection. The owner can copy the complete saved log to
the clipboard with **Copy full chat log** in the chat header menu; no agent tool enables that
export, and the `.abchat` storage format is unchanged.
The successful tool result and rewind record refer to the saved output. ZIP outputs are
not added to the chat touched-file list, which still includes only Markdown and scripts;
packing does not fabricate text diffs or mark source contents as read by the model. Rewind
records only the invocation's own writes, including prepared ZIP creation. Failed/stopped construction saves
no partial ZIP; parents already created before a later failure may remain. See `tools` topic
**ZIP archives** for selection, permission, byte preservation and resource contracts.

## Select properties

Plugin settings retain `selectProperties` (default `[]`) in the Other settings transfer
section. Each entry has `key` (the frontmatter property name), `multiple` (single choice
when false), and an ordered `options` array. An option has `value` and optional `icon`
(Lucide icon name), `color` (kit palette name) and `description`. Property and option
matching ignores case and surrounding whitespace; no icons, colours, descriptions or
internal option IDs are written into notes.

Frontmatter stores only the option name as text, or a list of names for multiple choice.
Unknown names remain as written and are displayed with an empty ring; adding one to the
list changes the settings, not its stored spelling. Removing a configured option does not
remove note values. Renaming an option in settings does not rewrite notes automatically:
the separate Rename in notes action replaces matching scalar/list values under that
property, rechecking current frontmatter before each awaited write. Unrelated values and
list entries are preserved. A write failure stops the action; already changed notes can
remain changed and retrying is safe. With property drawing disabled, Obsidian displays the
ordinary stored values. Tables and group views do not use select presentation.

## GitHub links

A GitHub tab writes plain markdown links into a note when the person asks it to — "Insert into
note" on a comment, on the item itself or on selected lines of code — at the cursor of the note
last worked in, on a line of its own:

    [acme/widgets#42 · src/app.ts:10–20](https://github.com/acme/widgets/pull/42/files#diff-<sha256 of the path>R10-R20)
    [acme/widgets#42 · comment by alice](https://github.com/acme/widgets/pull/42#issuecomment-123)
    [acme/widgets@1a2b3c4 · src/app.ts:10–20](https://github.com/acme/widgets/blob/<full commit sha>/src/app.ts#L10-L20)

The address is GitHub's own and opens the same place on GitHub; with the integration on, a click
on it opens a GitHub tab scrolled to that line or comment. The label is only text. A link to a
file is pinned to a commit, not a branch, so it keeps pointing at the lines it was made from.
Lines of a markdown file — selected in its rendered view or in its code — are linked to the
source with `?plain=1` before the anchor (`…/README.md?plain=1#L3-L7`), which is how GitHub
itself shows a markdown file's lines; a snippet of them carries `lang: md`. In a GitHub tab such
a link opens the file rendered, with the pieces holding those lines marked, unless the GitHub
setting "Markdown files open as" is Code (`github.markdownView` in the plugin's settings).

## GitHub snippets

"Insert with code" on lines selected in a GitHub tab, and "Insert as quote" on a comment, write a
fenced block the plugin draws as a card: the label as a link to the place, then the code — or
the comment — itself.

    ```abele-github
    url: https://github.com/acme/widgets/blob/<full commit sha>/src/app.ts#L10-L12
    label: acme/widgets@1a2b3c4 · src/app.ts:10–12
    lang: ts
    start: 10
    ---
    the lines, as they were
    ```

`url` and `label` are what a copied link has. `lang` is the file's extension and picks the
highlighting. Lines of a file carry `start:`, the number of the first line. Lines of a diff
carry `diff: true` instead, and the text is unified-diff lines (` `, `-`, `+`) under an
`@@ -old +new @@` line holding the numbers of both sides. A comment carries `comment: true`, and
its text is a `**author** · date` line, a blank line, then the comment's markdown. The fence is
longer than three backticks when the text holds a fence of its own.

The text is a copy taken when the block was made: it reads without GitHub and does not follow
the repository. Editing it changes what the card shows. A block without `url`, `label` or the
`---` line is shown as plain text, as written. Do not invent these blocks: `url` must be an
address the GitHub tab can open.

## Notes about recorded runs

A run the debugger recorded stays on the node, in a folder on its disk (by default `.abele/runs`
in the project, which ignores itself in git). Nothing of it is synced. A note about a run is
written only when asked, by the person from the run's tab or by an agent with `trace_note`, into
the folder `traceNotesFolder` (Settings → Nodes, default `Trace`; it travels with the other
settings). It is a vault folder, or on a computer any folder given by its full path, outside the
vault too; vault file tools cannot reach a note written there. A device where that full path does
not exist, or a phone, refuses to write the note and says so, rather than writing it anywhere
else. A note already there is never overwritten: the next one gets a number.

The note holds the record points, the timeline, for the first 50 steps each value's shape and
first lines in a folded callout, the marks and the questions, and an empty last heading for an
account of the flow. Recorded text is written as text, never as markup. Each step and value
links to the whole of it on the node as `obsidian://abele-trace?node=…&project=…&run=…&step=…&name=…&path=…`;
the link opens a tab while the node is reachable and says the node is away when it is not.
Marks written by hand into the note do not go back into the run.

## Scripts from other devices

With `ai.confirmForeignScripts` on, each device keeps, outside the vault, the SHA-256 of every
version of a script it wrote or had confirmed, and runs from a button, an automation, startup or
an agent only a version it has. Nothing about it is stored in the vault: a script file is just
its text. A script the agent writes or edits with its file tools counts as written on this
device; on another device the same change waits to be confirmed there.

Choosing Not now in script review keeps the script unconfirmed and suppresses its arrival
notice for that exact path and content hash across reloads on this device. Up to 256 such
revisions are kept in the device-local `abele-script-notice-dismissed` preference. A changed
revision notifies again; an aborted review does not record a dismissal. The review command
still lists the waiting script, and its execution approval is unchanged.

While `ai.reviewScripts` is off nothing is checked against these records and the setting above
arms no device: a device it reaches is armed when the review is switched on, with the scripts as
they are then. A device armed earlier keeps its records.

## Agent-authored script approvals

Vault-scoped device-local storage `abele-agent-script-writes` holds `{paths, hashes, approved, chats?}`:
arrays of executable paths touched by agent file tools, SHA-256 hashes of their full contents,
and exact hashes approved by the owner or an explicitly authorized script-tool run. It is
independent of `abele-script-trust` and its optional foreign-script switch. Holds are saved
before filesystem writes; hashes retain holds through renames and copies. Path holds also cover
mutations whose final bytes are not known beforehand. Records survive plugin reloads and are
never bootstrapped from an agent-written file, synced, or exported as settings. Owner editor
saves and explicit review approve exact contents. Pending versions are excluded from the
pre-sync local-script upgrade snapshot. Missing storage writes and damaged records stop the
operation; disabling foreign-script checking does not clear these holds.

`ai.reviewScripts: false` in the settings switches the review off on every device the settings
reach. These records are then not consulted, and a script or template that runs adds no approval
to them, nor does copying one. Agent writes are still held, and so is what a running script writes
into the scripts folder, so switching the review on makes every unapproved version wait again.
Owner saves and a listener approved on its card are recorded as always.

Explicit reviews retain the last approved source in the existing `abele-script-trust` path
record even when foreign-script checking is off, so later reviews can show the full change
since that decision. `explicitHashes` in this device-local state records only full-content
hashes accepted in review or authored through an explicit local editor/script API. It survives
optional checking being switched off. Automatic arming and source acceptance policies never
add these receipts, and automatic baselines are not shown as previously reviewed source.
Unmarked older records remain optional policy baselines; they cannot bootstrap managed
approval. Existing managed approvals remain valid. Otherwise the exact bytes require one
explicit review. The pre-sync `abele-script-local-upgrade` entries likewise require
`explicit: true`; running untracked code under optional local policy does not create one.
Provenance stores these hints under `script-pre-sync-explicit:`; older unmarked
`script-pre-sync:` hints cannot approve a newly received file identity.
An explicit receipt or accepted review supplies consent only for the same full content hash;
the managed gate still checks disk bytes, identity and connection before persisting approval.

## Selection-script menu settings

Plugin `data.json` stores independent ordered lists at `reader.selectionScripts` (books) and
`ai.chatSelectionScripts` (chats). Both use `{script, name, icon}` entries: `script` is the
library header name; empty presentation overrides use the script name/header icon, then
`scroll-text`. List membership pins the script to that surface. Missing or invalid lists
normalize to empty; empty names and duplicate script entries are dropped, keeping the first.
Missing library scripts remain stored but are not offered until available again. Settings
entries override presentation and order on their own surface; unlisted `@book` or
`@chat-selection` opt-ins follow alphabetically on that surface only. Removing a settings
entry does not disable a header opt-in. Book choices travel with the Book reader transfer
section, chat choices with Script settings. Neither list contains credentials or grants trust.
Configuring these lists or pinning in the searchable script picker writes no message annotations
and never executes a script. Launch on saved user/assistant messages and nested discussions
captures the owning session and source evidence before menus/forms. After admission and form
completion, validation initializes legacy identities/versions and ensures a durable selection
anchor before execution receives its backlink. Cancelling the initial form or declining review
writes no selection metadata. Once execution begins, its anchor may remain even if the script
later stops or fails. Ordinary execution leaves message Markdown and provider history unchanged;
note creation is ordinary output, not automatic binding. Explicit `selection.bind(actualCardPath)`
is the separate opt-in decoration operation described below.

## Saved HTTP request script assignments

Saved requests live on the node under `.abele/requests/`, in `.http` files. Above the method
line, `# @before Sign sample` and `# @after Read sample token` name plugin scripts by their
declared `// @name`; removing a comment clears that assignment. The script must opt in with
`// @request`. The request tab's Scripts picker writes the same fields. Creating a script there
writes a JavaScript file with `// @name`, `// @description` and `// @request` in the configured
scripts folder, opens it and assigns its name; it does not execute it. Removing an assignment
keeps the script file.

Script-returned variables are written as ordinary environment values unless the environment
explicitly marks the variable secret; declared secrets stay in memory and are redacted from
answers and history. Request tabs remember their answer timeout per node, project and request
in device-local storage (`abele-requests:…:timeout:…`), defaulting to 300 seconds. These timeout
preferences do not change the project's request files.

Project request collections are also read live from node `.http`/`.rest` files and Bruno folders
with `bruno.json`. They are not copied into `.abele/requests/`. Source coordinates and parsed
requests are held in memory. Project-file request tabs retain only their last shown send ID in device-local preferences; after reload the answer is read from the node, without sending the request again or storing its body in the layout. The selected file worktree/folder is retained in the device-local
request context and tab state, so another copy of the same project cannot replace its source. Edits use the node document source's existing conditional writes
and durable conflict drafts; review happens in the ordinary node file editor. Named response
captures and their values live only in the collection's current client session. Embedded source
scripts are displayed, not executed. Adjacent public/private HTTP environment files stay in the
project; explicitly moving a secret first saves it in the plugin key store/settings and then
conditionally replaces its source value with `${abele_key:name}`. Secret-bearing request files and environment writes use a separate authenticated connection
with memory-only drafts, outbox and receipts; their original and replacement text never enter
IndexedDB. A failed or uncertain secret move keeps the stored key, and retains its operation
identity only for the current session. An explicit retry checks the retained operation
before another write; nothing is replayed automatically after a restart. An explicit retry discards
a settled memory-only conflict and uses the refreshed source baseline. Secret moves reuse the key
already stored for the same source field and literal value during the current session, including
after a failed conditional write. Ordinary request conflicts
release their retained edit baseline after an explicit source-editor save or discard.

Image requests store `ai.imageGenerationTimeLimitMinutes` (0 by default for no fixed limit;
2, 5, 10 or 30 minutes). AI general settings transfer carries it between devices.

Manager command and integration operations also stay in the installation-local node
client store. They retain the parent chat identity, exact request and operation ID,
and bounded current status for reconnect recovery. The session journal carries output
and owner prompts; delegation cards project the child's pending prompts from that same
journal. Answers from parent and child cards share one durable prompt identity.
These records are never vault notes and do not travel with transferred settings.

Delegation follow-ups retain their accepted child sequence locally. Receipt recovery
re-arms the existing child after a lost response, without sending the input again or
reviving a later cancellation or an already delivered result.

An unconfirmed cancellation and the parent's Stop remain durable fences during
follow-up receipt recovery. A fresh input never silently discards an outstanding Stop.

Whole-computer grants travel in the chat's existing node scope and in agent defaults. The
plugin derives the operation ID from the chat and tool call IDs and saves the ID and destination
on the tool call before submitting a host write, edit, or command. A repeat of the same chat tool
call checks that operation's receipt on the node.
The tool message carries the run ID and its terminal outcome. A reopened chat checks the node
for current status and output. Live output and the status cursor stay in memory while it runs.
Successful host file operations also retain the node's change ID and canonical path on
the tool call in the chat transcript. The node keeps the file versions used by rewind.

Node action tool overrides for a chat are device-local browser storage, keyed by chat identity
and agent identity. They are not authority in a chat file or a folder permission floor.
The agent’s ordinary tool modes remain in plugin settings; unset node action modes are Off.

## MCP servers

The MCP servers connected in the settings are kept in the same settings file, `ai.mcpServers`:
each server's address, the headers sent to it, the name of the keychain slot holding its token
(never the token), and a copy of its tool list from the last time it was fetched — names,
descriptions and parameter schemas, as the server gave them. Nothing is written into the vault.

Credential headers (Authorization, Cookie, API keys and token/secret/password headers,
including vendor prefixes and any letter case) are moved into the keychain on save and once
at startup or reload for old settings. Their complete values are replaced with
`${abele_mcp_key:abele-mcp-header-…}` references. The server's transfer section declares these
slots in `secretsOf`, alongside its bearer-token slot, so they participate in the synced key
store, key catalog and encrypted transfers. Ordinary headers and named-key placeholders keep
their existing form. A keychain failure keeps the old value available for retry; agent reads
and transfers protect it independently of migration. A transfer without keys contains only
references, including when exporting an unmigrated server; a transfer with keys includes the
values in its encrypted secrets block. Incoming references require the usual local recipient
confirmation; migrating a literal header preserves its already configured recipient locally.

MCP entries in `ai.toolModes`, each agent's `toolModes`, and saved chat overrides use
`mcp:` followed by the JSON pair `[server.id, originalToolName]`. Provider-facing names are
only aliases, not permission keys. Renaming a server keeps these entries unchanged; settings
transfer carries the identities and mode maps. At upgrade, `ai.mcpLegacyToolMap` freezes each
legacy `mcp_<server>_<tool>` alias's owners as `{ serverId, toolName, serverName }` records.
Closed legacy chats use that snapshot when later opened, never the server labels at that time.
The snapshot travels with AI general settings but never replaces one already established in
the receiving vault. A legacy mode migrates only for a unique recorded owner still present;
ambiguous or removed owners become `ask`. Unmatched aliases are retained as dormant `ask`
entries under `mcp:unresolved:` followed by their JSON-encoded alias. One notice lists the
choices to set again, and the migrated chat is saved so the notice does not repeat.

Saved pending MCP calls also carry `permissionKey` and `destinationKey`, pinned from the tool
list offered in the model request. The destination is the JSON pair `["http", fullEndpointUrl]`
(HTTP is the only supported MCP transport); saved agent modes still use the server/tool identity.
Approval and execution require the current alias to select the same tool and exact endpoint. Missing tool or destination identities in older pending calls, removed tools, reassigned
aliases and changed endpoint URLs are refused with a request for a fresh call; they never select a replacement server.

## Sync

Sync access is being rebuilt around one token connection kind. Each token carries an address,
a bearer key and a stable folder/group selector. Root `/` is an ordinary folder selector.
Connection state and secrets remain device-only; settings transfer does not connect another
device. The native token UI and production v2 engine are active for root and folder connections. A self-hosted **abele-sync** server is required; there is no hosted service. Groups fail closed while their access is being prepared.
See **Token connection registry** below for the local record and discard semantics.

The retained file engine keeps its independent journals, immutable pending bytes, file/version
identities, history and conflict handling. Its path coordinator protects placement together
with state updates across independent connections; network downloads do not hold path leases.
Incoming executable operations require immutable source-aware review in the later review stage.
Attachment consent is connection-specific and cannot be granted by background processing.

The connection ledger also stores device-only prepared-upload receipts under
`plugin:prepared-upload:<sha>`, successful scoped availability probes under
`plugin:observed-upload:<sha>`, and at most two unfinished source hints under
`plugin:prepared-upload-sources`. A receipt records a successful payload upload, its
request start time, server address, principal and generation; it expires after 23 hours
and is retired before sending a namespace commit. Confirmed rejection restores its
original timestamp only when no operation spent that hash; applied or uncertain outcomes
keep it retired. It suppresses redundant blob probes
after a restart, but never authorizes installing or overwriting local bytes. Availability
probes retain their own request start time and authority context, use the same expiry,
and are retired alongside payload receipts before a namespace commit. They do not record
that a payload was sent. Unfinished
hints contain only relative paths, hashes and sizes: recovery checks scope, upload ownership and the current
immutable source before resuming them ahead of inventory. These records do not transfer
to another device.

## Synced keys

### Device settings sections

The connection window selects which Abele settings sections this device shares. The sections
use the same field ownership and key references as settings transfer. Connections and their
tokens are excluded from this selection. The device-local host record
`abele-sync-settings-sections-v1` holds the selection, local section values, the last shared
values, incoming snapshots, pending explicit choices and retained replaced versions.
It is not part of `data.json` or settings transfer. Pending choices survive an interrupted
settings write; any differing incoming version retains the chosen local value for Restore,
including a version matching an older incoming ancestor. An unchanged shared section keeps
the durable local edit, even after restart; the incoming ancestor is not a shared-file revision.
Unticked settings load from this record; saves retain the last successfully written shared value in
`data.json` while writing private edits to the local record first. Incoming replacements
always retain the displaced local section for explicit Restore, whether it matches an
incoming ancestor, a completed choice, or an unedited prior version. The shared
file may carry `_abeleSectionDevice`, a display label identifying its latest settings writer.

Section credentials remain keychain references in settings. With synced keys enabled, keys
used exclusively by unticked sections read and change only the local keychain. Previously
shared encrypted values remain intact; unticking does not revoke another device's key.
Credentials entered before their settings entry is saved stay in the local keychain. They
can enter the encrypted catalog only once a selected section references them; cancelled
drafts never enter it. Restarting after saving a reference recovers a missing catalog entry
from the keychain without replacing an existing shared value. Removing the synced store
from this device preserves keys belonging to unticked sections, including private replacements.
First tokens entered for an already saved private entry also wait for its section to be
selected, and are admitted in that session without requiring a restart.

The connection's content check retains only an in-memory result. It reads file contents and
the server manifest, validates local inventory revisions and the server snapshot/generation,
and classifies the union of paths. It does not reconcile, acknowledge, upload or delete.
Closing the connection window does not stop it; stopping or disconnecting cancels it.
Only an explicit Send action retries an unsent path under its current scope rules.

The plugin's settings file (`data.json` in its folder under the config directory) holds, when
the person has turned synced keys on, a `secretStore`: every API key and token the plugin
holds, encrypted with AES-GCM under a key derived from a passphrase (PBKDF2-SHA-256, the salt
and iteration count stored beside it), with a check value that tells a wrong passphrase from a
damaged file. It lives in the settings file rather than a file of its own because Obsidian
Sync carries only `data.json`, `main.js`, `manifest.json` and `styles.css` out of a plugin's
folder. Without the passphrase it is unreadable. Each device keeps only the derived key, in its
own keychain. The device sync token is never in it: that one belongs to the device that
enrolled, and stays in its keychain alone.

Two devices changing keys at once are merged key by key, the later change winning, and the
store out of a Syncthing conflict copy of the settings file (`data.sync-conflict-….json`) is
merged the same way; the copy itself is left for the person to delete. Never edit the store
by hand: a single changed character makes it undecryptable on every device. Once the store is
turned off, `secretStore` holds only `{"off": true, "id": …}`, the marker that tells the other
devices so; a settings file with no `secretStore` at all turns nothing off.

## Device-local key destinations

Obsidian's vault-scoped local storage holds `abele-key-destinations-v1`: key identifiers and
approved HTTP(S) origins, never key values. It is not exported or synced. It decides about named
saved keys and about requests an agent or a script makes with any key. Deleting or changing
ordinary notes does not approve a destination. `abele-key-refused-v1` is a list of
`{ keyId, origin }` pairs a person took the permission away from on this device.

The plugin's own services do not need an entry there: their key goes to the address in the
settings. A pair that waits for the person is stored with the service, in the plugin's settings:
`unconfirmedAddresses`, a list of `{ keyId, origin }`, on an entry of `ai.providers`,
`ai.imageProviders` or `ai.mcpServers`, on `ai.voice` and on a calendar feed, and
`fireflyUnconfirmedAddresses` at the top level. It is there only while something waits, holds no
secrets, and travels by sync and in a transfer. An older plugin version ignores it, sends the key,
and may drop the note when it saves the settings.
Named keys in `ai.secrets` store `allowedOrigins`, a list of recipient HTTP(S) origins beside
the keychain identifier, not the secret value. This list travels in the stored-keys transfer
section; local destination and HTTP approvals do not.
`abele-key-http-origins-v1` holds explicitly allowed home-network HTTP origins on this device;
it contains no secrets and does not travel either. Review key destinations can manually bind a
selected saved key to a canonical scheme/host/port, even with no pending destinations. Explicitly
saving a new named key there writes its exact value through SecretStore, never ordinary settings
or local trust storage. Only its name, stable ID, keychain ID and `allowedOrigins` enter
`ai.secrets`; the existing stored-keys transfer carries that metadata and protected key.
Home-network HTTP transport exceptions are separate from per-key recipient approval: an exception
does not approve other credentials. Removing the exception blocks credential-bearing HTTP again.
Manual approval never queues or replays a script. The dialog lists named key-recipient
permissions after save/reopen. Removing one persists its removal from `allowedOrigins` and
revokes its local pair trust, without deleting the protected key or other HTTP allowances.
Basic authentication compares the decoded password exactly against protected saved values;
its username and derived Authorization/Base64 material are request-local, never new settings,
trust-cache identities or duplicate stored keys.

## Saved key identity

Named saved keys in `ai.secrets` carry a stable `id` independent of their editable `name` and
keychain reference `keyId`. Older records acquire identities at settings load, persisted by
migration without changing keychain references. A legacy keychain reference is sufficient
when unique; labels distinguish older aliases of the same key, with a suffix for duplicate
records. Unsaved new records acquire an identity before editing. Settings transfer carries
each saved-key record separately by this identity, and `ai.autoRetry` travels in AI general
settings. Incoming settings cannot move an open key editor onto another record.

## Voice input

On-device voice input stores `local` in `ai.voice.kind` and the optional
language in `ai.voice.localLanguage`. The Voice input transfer section carries
both choices. Downloaded weights are kept in the device's IndexedDB, outside
the vault, sync, settings transfer, and vault backups. A device can keep several
model packs with one copy of their common weights. Writing or deleting a model
pack removes stale entries from older model manifests. The voice card holds live
and final text with the current recording. For on-device recognition it also
holds temporary PCM blobs while the recording is available to retry. These
pieces are not saved to the vault or model storage.

Voice input stores its connection kind in `ai.voice.kind`. Older settings default to Chat
Completions. The speech server connection stores its address, model, optional language and
key ID in `speechEndpoint`, `speechModelId`, `speechLanguage` and `speechApiKeyId` within
`ai.voice`. A key typed for the server is stored under `abele-speech-server`; settings from an
earlier version may name another saved key, which goes on working. The Voice input transfer
section carries both connections and can include their referenced secrets. Key values live in the secret store.

## Configured model references

Configured AI models store a stable `entryId` separately from their API `id`. Agent model
references and chat model overrides store the entry key, so two configurations of the same
API model retain independent names, reasoning effort and other options. Provider transfers
include these keys. Older settings receive keys automatically; legacy API-id references
continue resolving to the first matching entry within the selected provider.

## Background model settings

The shared `ai.auxiliaryModelId` setting stores `providerId::modelId` for new background-model
selections, so providers offering the same model name remain distinct. Older bare model IDs
are still read by searching providers in their configured order. An agent's own background
provider/model pair takes precedence, and an empty global selection follows the chat's model.

## Model reasoning settings

Providers optionally retain `promptCacheKey`, a boolean capability alongside `apiMode`.
Absent enables `prompt_cache_key` only for `https://api.openai.com/v1`; custom gateways
must opt in with `true`, and `false` disables it for any provider. Settings transfer carries
this field with the provider. Requests use a SHA-256 routing key derived from metadata
`chatId`, allocated before the first request and retained on reload or rename.

Provider model configs in plugin settings retain an optional `reasoningDisabled` boolean.
The reasoning toggle sets it to true on an explicit off choice and removes it when enabled.
Absent means no explicit off choice was recorded; older configs are not migrated to off.
The prior `reasoningEffort` is retained, and provider settings transfers carry both fields.

A chat may hold its own level in metadata `overrides.reasoningEffort` (`low`, `medium` or
`high`); absent, the chat follows its model's `reasoningEffort`. It is sent only while the
model in force supports reasoning, survives a switch to a model that does not, and is dropped
with the other overrides when the chat changes agent.
Each turn captures its level before preparing the prompt; a choice made while it is running
applies to the next message.

An explicit reasoning-effort choice is stored as `ai.agents[].node.effort` for that node/provider.
It travels with the whole agent definition in settings transfer. New chats snapshot this choice
into their creation settings; existing chats keep their own settings. Without a stored choice,
effort is omitted so the node/provider chooses its default. The pill displays the node's reported
session effort, not a plugin fallback; older nodes may report `low` without exposing a distinct
provider-default value.

## Model client identity

Model connections may store `ai.providers[].clientName`, image connections
`ai.imageProviders[].clientName`, and dictation `ai.voice.clientName`. These optional text
values select the request's `User-Agent`, not an agent's display name or prompt. Absent,
empty or whitespace-only leaves the existing transport identity unchanged. Whole providers,
image providers and the voice block carry these fields in settings transfer. Sharing a
keychain reference does not inherit another connection's client name. See `settings` for
transport limitations.

AI provider settings optionally retain `apiMode` (`chat-completions` or `responses`).
An absent value keeps Chat Completions. Settings transfer carries this with the whole provider;
chat history retains the same text, reasoning, function-call and tool-result records for both APIs.
No provider response IDs are needed to resume a chat.

## Model request timeout

`ai.requestTimeoutSeconds` stores the shared chat-model timeout in seconds, defaulting to 60.
Values from 1 to 3600 are accepted; absent or invalid values use 60. Each model in
`ai.providers[].models[]` may store its own optional `requestTimeoutSeconds` in the same
range. An absent or invalid model override follows the global value, then 60 if that is
invalid too. Clearing the model field removes the override rather than copying the current
global value. The override travels with its whole provider in AI providers; the global value
travels in AI general settings.

The resolved timeout limits connection wait, error-body reading and each idle wait for a
streamed chunk, not the whole response. It applies to all OpenAI-compatible chat models,
including background, review, fallback and delegated requests. Other request types keep
their own limits.

Chat turns automatically retry timeouts and transport failures (including `Failed to fetch`)
before any model output, with two retries and waits of 2 and 4 seconds by default. The existing
retry countdown shows progress; exhaustion keeps the error and manual Retry action. Explicit
`ai.autoRetry` stores the retry count (`attempts`, with `-1` for no limit), first wait in
milliseconds (`firstDelayMs`, including zero), whether waits double up to 60 seconds
(`increaseWait`), and newline-separated, case-insensitive regular expressions (`patterns`).
Valid patterns add error text matches to the built-in transient rules; invalid lines are
ignored. A zero wait still yields between attempts. Other transient provider failures require
explicit retries. Receiving text, reasoning or tool-call output, or starting a tool, prevents
automatic replay of that loop attempt. Stopping, closing the chat, or sending another message
cancels a pending retry.

## Mobile background audio

`ai.backgroundWhileAgents` and `ai.backgroundAlways` are booleans, both false by default.
They travel in AI general settings. Their settings rows and audio playback exist only on
mobile. The first keeps silent looping audio active during agent turns and releases it two
seconds after the last turn ends; the second keeps it active even when idle. The plugin uses
the mixing-friendly ambient audio session where supported, never an exclusive playback
session. Operating-system suspension, autoplay and battery policies can still prevent
background execution. No audio file is stored in the vault.

## Returning from mobile suspension

While a local agent turn is in memory, native app-state and mobile visibility/page lifecycle
events identify an unfinished model request that failed across backgrounding. Hosts that keep
the document visible also use suspended JavaScript timer gaps to detect return. On return, that request is retried
without requiring a button press, independently of `ai.autoRetry`. A quiet reconnecting status
appears in the chat. Completed response messages and tool results remain in history; only the
failed response is requested again, and its uncommitted partial text/tool arguments are
replaced rather than appended. No completed tool is replayed. A frozen, idle transport is
cancelled after a short return grace period; a healthy stream or a running tool is not.
Stopping, replacing or destroying the conversation cancels its reconnect. Authentication and
other non-transient provider refusals are not automatically retried. Recovery does not survive
an app process being killed or a plugin reload; it is not a durable background job.

## GitHub connection settings

Connection records may also carry a `provider` string. Missing means GitHub; existing IDs and
keychain slots are retained. Other provider records retain their full normalized deployment
base (scheme, host, port and path) in `server`. Unknown provider names survive normalization
and transfer but are unavailable to the GitHub adapter. Only GitHub records participate in the
old single-server credential projection or legacy agent-grant migration. Transfer credential
bindings include provider and deployment path; replacing a connection cannot retarget an
existing slot. Forgejo and Gitea adapters share the existing inbox pane; its account selection retains a connection ID, never a credential.
Codeberg presets persist as `provider: forgejo` with the Codeberg deployment base. Defaults
are independent per provider and exact deployment; account connections keep separate IDs and
key references even on one server. Transfer without keys preserves those references, so a
missing key remains unavailable rather than becoming anonymous access or another account.
New connections do not inherit legacy GitHub agent grants. Removing or rebinding a connection
retires its cached/pending authority without changing remote repositories or node files.

New remote adapters have a version-1 workspace target with provider, connection, normalized
deployment, full repository path and original URL. Restoration validates the API binding and
repository URL boundary and discards unrecognized fields. Unknown target versions/providers
remain unavailable. Existing GitHub URL-only leaves, snippets and comparison-pin keys retain
their format; this adds no persistent source-content cache.

The plugin's `github.connections` list in settings holds stable connection IDs, names, server
addresses, repository-owner patterns, per-server default marks, the last explicit access-check verdict (ok, partial, refused or error), and optional account metadata
(discovered login, avatar URL and access-check time). Each `keyId` names a keychain slot, never
contains the token. A migrated connection keeps the old `github.keyId` slot; the old `keyId` and
`server` fields are retained as a single-server compatibility projection. An explicitly empty
list does not reimport an old token. Connection entries can be selected individually in settings
transfer; keys travel only when the transfer includes keys. The separate notifications credential
is still part of the GitHub general settings block. Its `boundKeyId` and `boundServer` retain
its original server when the projected default moves to another host; the old-version
`notifications.keyId` is blanked if the old plugin would send it to the wrong host. Deleting a
connection forgets its local keychain slot, not the encrypted shared copy another device may
still use; unused shared keys can be revoked deliberately in the synced-key catalog.

Repository trees, downloaded search indexes and pending builds use an opaque credential
generation, not a host/repository-only key. These are session memory, never settings or note
files. Token replacement, server edits, connection removal and key-store lock changes retire
the previous generation; a retired request cannot publish a late result. GitHub workspace tab
state also holds `connectionId` and `connectionIntent` (automatic or manual) beside its URL.
Account-only navigation adds a history entry. Successful repository routing lives in session
memory; item refusals expire after roughly ten minutes. Manual owner preferences live only in
connections' `owners` lists. An agent opening a tab may attach a runtime-only allowed-connection
restriction; it is not persisted as permission granted by the person. Each stored agent may
hold `githubConnections`, a map from stable connection IDs to `off`, `ask` or `auto` (shown as
Off, Ask, On). A missing ID means Off. New agents store an empty map. Saved agents lacking
the entire map migrate once: only the original `github-legacy` credential receives Auto if any
GitHub tool is Auto, otherwise Ask if any is Ask; agents with all GitHub tools Off get an empty
map. An existing map is never broadened. It travels with the agent; unresolved IDs remain visible
in its Access settings until the connection arrives. One-operation approvals and executing-agent
restrictions on a tab are runtime-only, never written as persistent grants. Each Ask grant
also identifies the exact credential generation approved, not only the connection ID; token,
server, or key-store state changes invalidate it for primary and secondary tab loads.

## GitHub file tree layout

Obsidian's vault-scoped local storage holds `abele-github-tree-panel` (whether a new desktop
GitHub tab starts with the tree open) and `abele-github-tree-width` (the desktop split width in
CSS pixels, or null for the default 18em). The width is clamped to fit the current tab without
rewriting the saved preference. These are device-local UI choices, not plugin settings, synced
files or settings-transfer entries. A narrow tab keeps its drawer layout regardless of the
remembered desktop width.

## GitHub people

The names and pictures of the people shown in GitHub tabs are kept in `github-users.json` in the
plugin's own folder, on this device only: under the server and the login, the name from the
profile (or none), the picture as a `data:` URL, and when each was read. An entry is asked for
again after a week. Nothing in a note depends on it — links and snippets name people by login —
so the file can be deleted at any time; **Settings → GitHub → Kept names and pictures → Clear**
does the same.

## Native repository records

Native pinned and recent repository entries retain version 1, provider and complete deployment
base alongside the repository URL. Legacy GitHub URL-only entries remain readable. Native
snippets use the `abele-forge` fence with `version: 1`, `provider`, `server` and `repository`
fields in addition to the fields in **GitHub snippets**. They contain copied text and safe
source identity, never connection IDs, tokens or keychain references. Unsupported versions are
not interpreted as another provider. They render offline after a connection is removed.
Native PR submission outcomes and uncertain write fingerprints are bounded session memory,
not durable recovery records; restarting the plugin does not establish whether a lost write
succeeded. Fingerprints remain tied to the connection, deployment and operation across credential
refreshes and conversation remounts. There is no automatic write replay.

## Device-local GitHub comparison bases

`abele-github-comparison-bases` in Obsidian's vault-scoped local storage is an array of
`{origin, owner, repo, enteredRef, baseSha}`. Origins retain scheme and port; repository owner
and name are canonicalized case-insensitively. `baseSha` is the immutable commit resolved and
confirmed when pinning, not a branch/tag that is followed later. Pins are independent of the
account used to read their repository. This is device-local reading context, not synced plugin
settings, settings-transfer data, a vault sidecar, or the separate synced pinned-repository list.

Forgejo bases in this same array additionally retain a `source` identity with provider,
connection, normalized deployment and repository. Their keys use that identity, including the
deployment subpath and account, rather than the legacy GitHub origin key. Their `origin` retains
the full deployment base. Restart validates and whitelists the identity; these rows cannot be
read as GitHub bases. GitHub bases keep their existing account-independent keys.

Workspace GitHub-tab state may store `originalFile: true`, a per-tab escape that leaves the
repository base pinned. Resolved targets and displayed comparison/selection provenance are
runtime-only. Immutable trees, blob text and endpoint indexes/counts are bounded session-memory
caches scoped to credential generation and repository identity, with separate caller capability
guards. Credential retirement clears them. No persistent private-source cache is added.

## External event completion

An external calendar's checkbox marks **one occurrence**, not the recurring series. It is an
owner annotation only: Abele never writes it back to ICS or CalDAV. Calendar chips, the event
menu and timeline rows can mark it done or undone; completed events follow the same completed
visibility control as tasks. The calendar view's control hides completed notes and events together.

Marks are stored in `calendarCompletion` in the plugin's `data.json`, alongside the calendar
definitions, like other shared plugin settings. Sync the plugin settings to carry them to other
devices; **Calendars** in settings transfer also carries them. They are not in the device-local
calendar cache, so deleting that cache does not clear them. Settings received from another
device replace these marks like other settings; this is not a concurrent per-occurrence merge.
Local mark edits made while an older settings read is still in flight are retained, without
reverting unrelated incoming settings or marks.

Each key is a JSON tuple `[feedId, uid, recurrenceId]`; a one-off has `null` as its last part.
Recurring occurrences use their original start (or `RECURRENCE-ID` for a detached override),
never their rescheduled start: `date:YYYY-MM-DD` for all-day events, `floating:` followed by the
source wall time for floating events, or `instant:` followed by epoch milliseconds for zoned
times. An unresolved source zone keeps `wall:` with a JSON tuple of its zone name and source
wall time instead of using a device offset. Moving an occurrence or changing the device timezone does not change the mark. A value
holds `feedId` and `seenAt`, the last successful observation or tick time in epoch milliseconds.
No event title, description, link or calendar credential is stored in a mark.

On successful calendar reads, marked occurrences still present renew that observation at most
once a day. Marks absent from the expanded window for **180 days** are removed, including old
occurrences that have fallen out of the window and marks of removed calendars. A failing feed
does not prune its marks, and a disabled feed retains them until read again. Unticking removes
the mark immediately. Legacy event-only caches are refreshed before ticking, so missing
occurrence identity can never accidentally mark a whole series. If a detached override's old
ID changes during that refresh, its feed, UID and displayed start must identify exactly one
refreshed occurrence. Ambiguous matches or an occurrence moved again since caching require a
fresh tick on the updated row instead of guessing which occurrence to mark.

## Calendar cache

The events last read from each external calendar (**Settings → Calendars**) are kept in
`calendars-cache.json` in the plugin's own folder, on this device only: per calendar, when it was
read, the version tag its server gave, and every occurrence from a month back to half a year
ahead — title, start and end, place, description, link and the people invited. It is what the
lists show before the network answers and when it does not. Nothing in a note depends on it, so
it can be deleted at any time; the next read writes it again. The links and passwords are not in
it — they are keys, in the keychain. Cache version 2 identifies credentials only by a
per-key generation number, not a password or secret-link checksum. The generation and its
change detector stay in the device keychain. Version 1 caches are discarded once and refreshed;
changing a credential invalidates its cached source, including a response already in flight.

## Exchange-rate cache

Today's exchange rates (**Settings → Finance → Exchange rates**) are kept in
`exchange-rates.json` in the plugin's own folder, on this device only: one table of how many units
of each currency a US dollar buys, with the day each rate is for and its source, the moment it was
fetched, the moment of the last attempt and, when that failed, why. It is fetched at most once a
day, and after a failure at most once an hour. The request is the whole public table against the
dollar, from Frankfurter (`api.frankfurter.dev`) and, for currencies it lacks or when it fails,
currency-api (jsDelivr, then its `currency-api.pages.dev` mirror); it never names the currencies
the vault holds, and needs no key. Offline, the last table is used; older than four days it is
marked stale. Nothing in a note depends on it: it can be deleted at any time, and the next fetch
writes it again. It is not synced and not carried by settings transfer. The two settings that
govern it, `fetchExchangeRates` (on by default) and `displayCurrency` (`USD` by default), are in
`data.json` and do travel. Converted figures are only shown and sorted by; no balance or note is
ever written in another currency.

## Where notes were left

With `rememberNotePlaces` on, each device keeps, outside the vault, where every note it opened
was left: the scroll and the cursor, by path. A note opened plainly comes back there; one opened
at a heading, a block, a search result, a line or a book's highlight goes to that instead.
Nothing about it is written into notes or synced, a rename carries the place along and a delete
drops it. The local footer-view memory also keeps expanded list pages, opened task descriptions,
whether the timeline's overdue fold is open (`calendarOverdue`), whether the note’s logs
use the month view (`logsCalendar`), and whether its calendar tasks do (`tasksCalendar`, only
under a note; the timeline sidebar is always a list). The same record keeps each calendar's month/year choice
(`logsYear` and `tasksYear`, true for year, absent for month), even while its list is shown.
The sidebar stores its own choice in local storage as `abele-sidebar-calendar-view`
(`month` or `year`); these preferences are device-local, not transferable settings.
Both view choices follow a renamed note and
are kept locally rather than in note content, independently of `rememberNotePlaces`. An open overdue fold
is drawn again before restoring a saved overdue-task anchor. Past days with done tasks show only
while the completed switch shows done tasks, which is not remembered; an older `calendarPast` or
saved day boundary is still read but no longer opens anything.
With place restoration off, the timeline starts at today. Search windows are not remembered.

## Device-local note positions

Vault-scoped local storage `abele-note-places` keeps each note's scroll, cursor and optional
footer-row anchor by note path. An anchor records its row key and top offset in pixels. A
partly scrolled-past row also records its positive `height`, so restoration holds its visible
trailing edge while lazy content replaces a shorter placeholder. Older anchors without height
continue to align their top. These positions are device-local, not note contents or synced files.

## Zen preferences

Plugin settings and the Other transfer section share only `zen.width` (default 700 pixels).
The main window remembers its Zen tab and original sidebar in vault-local device storage.
Pop-out sessions end when their windows close. Phones check the layout once and record completion
locally. A legacy Zen flag or at least two distinct sidebar panel types in the main area
trigger repair. Zen leaves note and canvas files unchanged.

## Plugin version on this device

The changelog is bundled with the plugin, not written into the vault or fetched from a
server. Obsidian local storage keeps `abele-changelog-version` with schema 1 and the last
plugin version run in this vault on this device. It is not `data.json`, a note or part of a
settings transfer. The first run with this feature sets a quiet baseline; no previous version
can be inferred from older installations. On an upgrade the new baseline is saved before
showing a dismissible notice. A downgrade records the older version silently; re-upgrading
can offer its changes again. The changelog's recovered historical boundaries use commit
dates, not claimed publication dates.

## Device-local template approvals

`abele-template-trust` in Obsidian's vault-scoped local storage holds template confirmations.
It extends the script trust-state schema with `templateHashes`, the SHA-256 hashes of every
explicitly confirmed template version. Identical content may reuse approval at another path;
confirming a different version never removes an earlier version's approval. The `scripts`
mapping still keeps the last reviewed hash and text per path for review diffs (text is omitted
above 100,000 characters). Existing single-version records seed the history when loaded.
For user note templates, the reviewed text includes the full file, the prepared body and the
actual output type, callbacks, path fields and target properties used at application time,
so lagging metadata cannot run unreviewed settings. Prompt templates keep the full file text.
These are explicit approvals only: existing templates, local writes and agent writes are not
implicitly trusted. No vault sidecar or setting is added. Records are not synced or included
in settings transfer, and the optional script-trust switch does not control template approvals.
`ai.reviewScripts: false` does: templates then run without one, and none is recorded.
Notice deduplication is session memory only and lasts only while a review notice is connected;
a dismissed notice can be shown again on the next blocked application.

## Chat compaction

A compaction divider stores the continuation summary as a visible system message and an internal
`[Conversation compacted]` marker. The active model history starts at the latest marker, followed
by unchanged recent messages. Manual and automatic compaction retain at least the last two
messages and the tail from the latest incoming turn, including a letter or wake. Tool calls
and their results remain together, including an unread tool batch
before queued owner input. Retained copies are linked to the divider for rewind/branch handling;
original records remain available on earlier branches. Compaction never rolls back files.
The entire unread input batch is retained. Manual compaction waits for pending tool
exchanges to settle and discards a summary if the active history changes while it streams.
Only older history is replaced in the active context. Automatic compaction skips a context
with no older ordinary exchange to replace, rather than repeatedly summarizing the same tail.
The summary records earlier conversation; recent owner instructions take precedence over it.

An agent-requested summary can fold older completed exchanges from the same owner turn.
It retains the latest owner instruction, the inputs that started the current turn, later
unread inputs and the newest complete exchange with its injections. Proactive notices and
request outcomes are internal system records on the
active branch. The outcome carries the request call id so a settled request can be
recognized on reopen. A local divider may store estimated before and after counts.
Retained tool injections and chat wakes keep their provenance when linked to the divider.
Selection-to-note annotations are projected from the original associations, so compaction
does not store another copy of them.

## Pending chat turns

Chat metadata records whether a turn with pending tool calls was unattended. Pending turns
saved before this field existed are treated as unattended when reopened.

## Incremental chat metadata

Version-2 `.abchat` logs start with a complete `{"v":2,"k":"meta",...}` snapshot.
Later metadata changes may use `{"v":2,"k":"meta-delta","delta":{"set":{},"remove":[]}}`.
Apply these records in file order to the preceding snapshot: `set` replaces named fields,
while `remove` explicitly clears optional fields. An attention update uses the same
`set`/`remove` structure within `delta.set.attention`; its `resolved` array contains only
additional identities and is unioned with the previous ledger. Existing monotonic attention
merging still retains terminal decisions across stale full snapshots. Malformed deltas are
skipped as damaged records without changing the preceding metadata.

New files and normal compaction still write complete metadata snapshots. Opening an existing
log does not compact or migrate it. Metadata-only edits append deltas rather than repeating
unchanged summaries, overrides and attention ledgers. Readers also support old logs containing
only full snapshots, sharing identical field values within each read rather than parsing every
repeated value again. Message records and history are unchanged.

**Downgrade limitation:** older builds do not understand `meta-delta` and see stale metadata
until a later full snapshot. Do not edit delta-bearing chats with an older build: its writes
could replace newer metadata or attention decisions. Use a compatible build on every synced
device; retain a backup before downgrading.

## Durable chat selections (storage adapter)

Optional `chatId` in the chat's metadata is a durable identity for selections, independent of
file path, tab/session id, and the first-message rewind key. It is initialized lazily by a
checked serialized write, not when an old chat is loaded. Each selected user/assistant `msg`
may carry `selection`: `revisionId` (current version), `versions` (retained source and rendered
projection, once per referenced version), and `anchors` (immutable captures and proven
placements). Each version has a `{chatId, messageId, revisionId}` reference, source `content`,
and `projection: {version, text}`. Anchors carry `id`, `original`, captured `snapshot`, and
`placements`; title/path/context are hints, never identity or quote-matching proof. Offsets are
half-open UTF-16 rendered-text positions, not Markdown positions. The adapter requires an
injected deterministic projector and validates the exact captured current version before saving.

Revision preparation and anchor creation share the chat writer with normal saves and highlights.
They leave message Markdown and internal/provider history unchanged, publish only after durable
success, and retain concurrent turn events. Drafts and unfinished streaming targets are refused;
previously saved messages remain annotatable during a turn. Failures return no successful anchor
address. Referenced source versions and anchors survive append, reopen, crash recovery and log
compaction. Before a checked rewrite of a recognised but torn/damaged chat, the safety copy
stores a clean v2 snapshot of every still-readable prior record, not the damaged bytes or the
proposed annotation. A crash immediately after truncation can therefore recover that prior state. Accepted semantic edits allocate fresh version IDs, even for equal text; reply
`revisions` store optional `beforeRevisionId`/`afterRevisionId`, and undo restores the recorded
before ID. Without a rendered-edit proof, old anchors remain historical, never guessed onto a
new occurrence. Undo without version proof allocates a fresh ID instead. New user branches and
regenerated replies have new message IDs and inherit no selection metadata; shared ancestor
messages keep their anchors. Navigation and selection-script UI are separate adapters, not
provided by this storage layer.

Explicit card binding stores a real `[[Cards/sample|selected words]]` in only the renderer-verified
captured occurrence. `decorationOperations` records operation/binding/anchor IDs, actual target
path, captured/resulting revision references and the verified source patch. `ownership` stores
its proven inverse placement (`revision`, source `start`, current link `after`) on a retained
version; source is kept once in `selection.versions`, not per operation. Decoration creates a
fresh version and copies only proven current anchor placements because rendered text is unchanged.
Highlights/comments keep their exact rendered offsets. Semantic reply revisions stay separate.

Metadata `bindingRecovery` journals `id`, `anchorId`, captured `snapshot`, actual `targetPath`,
optional published `operation`, optional `evidence`, and status (`pending`, `applied`,
`known-not-written`, `uncertain`, `undone`). The actual created/existing card path is durable
before message publication. If intent journaling fails the API reports the path but does not
claim recoverability. The writer durably marks intent uncertain _before_ attempting publication;
message text, operation evidence and applied status publish atomically. Lost acknowledgement is
settled only from operation identity in a valid log. An unresolved write blocks further local
writes until reopen/inspection, so a later ordinary save cannot overwrite its evidence.
Checked semantic/anchor writes keep their existing rollback policy; journaled binding writes
retain published evidence after a returned I/O failure. A torn publication still recovers the
prior committed source through the safety copy, with its uncertain journal intact.

Recovery never executes a script, creates another card or blindly retries an uncertain operation.
Pending/known-not-written retries revalidate the original capture. Equal source bytes alone are
not acknowledgement. Remove link/Undo applies a proven owned inverse only, preserves unrelated
edits/other bindings and never deletes the card. Unprovable inverses refuse instead of restoring
an entire message. Correction Undo likewise proves that each active card link remains owned
in both the current source and the restored source; otherwise it refuses without changing text,
operation evidence or recovery status. Remove the owned link first when that proof is unavailable.
Card rename maintenance follows open and unopened chats through their existing writer/external-change
guards. A closed-chat rename transforms one recovery-aware read and checks those exact same bytes
at publication, so a concurrent sync append cannot be replaced by an older parsed snapshot.
Retained historical source remains immutable. Unresolved
recovery and referenced versions survive compaction. Original provider records are unchanged;
semantic corrections project undecorated text and active associations are separate untrusted
user words-to-note annotations. No card-content read is issued for model projection.

Format version remains 2. Legacy chats without these optional fields load unchanged and migrate
on their first write. The v2 codec preserves additional fields when records pass through intact;
an older client rebuilding only fields it knows can drop `chatId`, selections, version proofs or
recovery evidence during a round trip. Preservation by such older writers is **not guaranteed**.
Keep compatible clients on all devices; never reconstruct lost identity from matching text.
Retaining many anchors on one source costs the source/projection once plus per-anchor captures,
not a full source copy for each anchor. Do not edit these records by hand.

## Local agent attention

Chat metadata may contain `attention`: an explicit run identity, timestamp, target message and
`running`/`interrupted`/`done` status; approval request timestamps keyed by request ID; an explicit
question identity, text/options, current index, saved answers and waiting/interrupted/answered/cancelled
state; and failed-run records with unique identities, text, target message and optional `seen` flag.
These records live in the existing `.abchat` metadata log and survive compaction. A stopped run
failure is separate from a tool error handled by the agent. Older files without this evidence
are not inferred to have failed. Loading does not execute tools or model requests; saved local
work and questions without a process are interrupted, not working. Pending tool calls continue
to use the existing approval mechanism. Seen flags acknowledge only their specific failure;
presenting a chat acknowledges its saved failures, while background loads and closing do not.
The chat uses the ordinary error block with Retry, not an additional failure attention card.
`resolved` is a monotonic array of retired request/run identities. `tools` records accepted calls as executing/interrupted/done; acceptance
is saved before a tool starts, and an accepted call found without its process is not re-offered
as a new approval. The approval path captures the call ID and a deep JSON snapshot of its
arguments before awaiting persistence; execution never re-reads a different queue head.
A vanished or changed request cannot transfer that permission to the next call.
Complete metadata records retain positive resolutions across later stale
snapshots; ordinary fields remain last-wins. Compaction keeps those resolution identities.
A Seen action stages its acknowledgement in the write snapshot, leaving reactive state and
index evidence unchanged until the file confirms the decision. Stale approvals/questions/run
references may also be explicitly dismissed: the same resolution-ID write commits before the
ledger entry is removed. No conversation file is deleted and no tool is executed by dismissal.
A later successfully completed local run retires the accepted-but-interrupted tool identities
captured at its start; a failed, paused or aborted run does not.

Obsidian vault-scoped local storage `abele-agents-index` holds a small array of conversation
references and reason/request/run IDs, timestamps, expiry and target message references. It
contains no conversation text, question text, titles or error text. It is an evidence ledger:
live arrivals are unioned into it, and only a disk-confirmed resolution or proven file deletion
may remove an identity. It loads before publication, including node-registry publication.
The device-local `abele-agents-started-at` timestamp is written once before the first inventory,
including upgrades from an index without this cutoff. Errors and interrupted work older than
that baseline count as seen in this list, without changing chat files or deleting ledger evidence.
Waiting questions, pending approvals and incomplete coverage are not hidden by the cutoff.
Mark all as seen commits acknowledgements for all listed local failures/interrupted work, not
only search matches; questions, approvals, working sessions and node coverage remain untouched.
Startup inventories all `.abchat` files, including unopened discussions, without making sessions.
The separate device-local `abele-agents-revisions-v1` cache records verified mtime/size pairs,
terminal IDs, accepted-tool phases and an exact signature of the indexed reasons, including
quiet files. Unchanged files reuse the ledger; changed or unverified files are read sequentially
in idle time. Neither cache holds titles, question/error text, tool arguments or transcripts.
Changed inventories invalidate cached discussion ownership hints; opening still uses the storage
identity gate. Vault-load create/modify events are ignored before startup, and later events are
coalesced per file. Large attention projections run in a disposable worker where available;
the portable fallback yields between log chunks. Discovery does not assemble transcript arrays
for log-format ordinary chats or normalized discussions. Identity normalization retains the
existing checked writer, including full legacy-format migration. Explicit refresh still rechecks files.
Missing fields do not resolve indexed approvals/questions/runs/errors; such rows remain uncertain.
Read-only discovery checks the existing safety copy for a damaged main file, without
repairing or removing either copy. Backup-only or still-unreadable states retain their pointers
as uncertain and do not retire entries. Renames move references before I/O, never delete and rebuild.
Live projection may show an accepted tool as work, but transient projection cannot retire evidence.
External file changes update open holders read-only; file writes preserve disk-confirmed decisions.
Opening a row does not write reconstructed index data back into the conversation.
The index is device-local and does not travel in settings transfer.

Discussion identity belongs to committed file metadata: `{ commentId, commentLocation }`.
The location is an exact canonical vault-relative path, not a basename. An anchored `kind: chat`
is still a discussion. New discussions commit a fresh ID and their location before publishing
markers. A self-located file retains its ID; a location mismatch means a copy, even when its
declared original is absent. Preparation commits the copy's own location and deterministic
`fork-v1-<hex SHA-256>` ID before discovery or opening can expose it. The hash input is UTF-8
JSON of `["abele.discussion.fork", 1, sourceId, canonicalPath]`. Repeated preparation changes
nothing. Messages and unrelated metadata are retained; legacy JSON is encoded as a complete log.

`ChatStorage.prepareDiscussion` is the mandatory gate for direct session loads, tab restoration,
discovery, migrations and writes. Its metadata transform compares exact revisions, rereads a
concurrently changed file, and publishes nothing from a failed normalization. Storage serializes
preparation and writes on the same file. The gate returns the exact verified bytes as well as
the parsed snapshot; a checked discussion append or rewrite compares those bytes, never a
later unverified read. Background summary backfill and manual note attach/detach use this same
gated, revision-checked metadata transform, including for anchored `kind: chat` and legacy JSON.
A changed incoming self-located identity supersedes local observations; obsolete session writes
are fenced until the whole snapshot is reconciled.
Concurrent conversation edits are conflicts, not an identity tie-break.

Only disposable, revision-tagged `path → identity` and `ID → set of paths` indexes are retained.
Old local `abele-discussion-locations` and aliases are ignored. A metadata-only inventory reads
each changed file revision once and retains self-declarations for duplicate detection. Vault
create/modify/delete/rename events invalidate affected observations; unchanged files require no
transcript rereads. Cold inventory/discovery is linear in file count, and a warm discussion save
reads only its own file. ID opening/deletion checks the inventory and validates the exact
candidate; file-link openers address the supplied file through the gate, never its basename.
A rejected legacy normalization caches its conflicting owner-set signature as well as the file
revision. Removing or re-identifying a competing owner permits a fresh lookup without restart.
There is no filename fallback and no basename alias.
Duplicate self-declared owners are conflicts, never first-writer-wins. Legacy discussions can
retain their stored or historical basename ID only at the old canonical marker path (including
an old path established by a trusted rename event). A legacy file with a stored ID can be
normalized as a copy when an actual discussion at that ID's canonical marker path establishes
the original owner. Other legacy files require explicit identity resolution; neither scan order
nor local storage establishes ownership. Unresolved legacy/duplicate identity does not hide
stored attention evidence: it remains visible as incomplete, without a published ID binding.

A trusted rename attaches its old logical path synchronously to the file's pending preparation,
including when discovery or a save is already reading it. Preparation normalizes at that old
logical path first, then commits the retained ID at the new location. Each successful intermediate
normalization advances the pending logical checkpoint, so consecutive trusted moves do not
re-identify an original or fork an already normalized copy again. Only exact paths select
sessions. Vault deletion invalidates and closes only the deleted file's owner, without flushing
it back to disk. **Deleting an original leaves its markers
broken**; a remaining copy cannot open or be deleted through them. Explicit restoration of the
same persisted identity can restore those links. File-link replacement of a contextual discussion
loads and prepares the target before handing the prior contextual tab back. That released slot
can be reused at the tab limit without closing ordinary chats or stopping the prior discussion.
Concurrent opens share file I/O, not caller freshness: each waiter has its own request token and
validity check. Completed contextual tokens are removed rather than restored, so a later
attention-list open cannot inherit a completed file link's contextual policy. Contextual release
also uses a per-session presentation generation. Every open/reveal of that session advances
its generation before deferred I/O; each contextual operation carries the generations it was
allowed to release through preparation, shared loading and final showing. Releases recheck
that generation after saving, and every deferred presentation step rechecks the same lease.
Late shared-load joiners therefore cannot retry a release superseded by a newer open.
Registration and caller freshness are checked again before removal or selection.
A superseded release is terminal for the participating contextual opens, including plain file
links with no selection guard. Its cancellation propagates through tab hand-back and the file
opener, so it cannot retry with a new token; independent shared-load waiters remain unaffected. These identifiers travel in chat files, not
settings or secrets.

Boundary: bytes alone cannot distinguish an unobserved move from a copy followed by deletion.
Without trusted provenance, a location mismatch forks. Identity-preserving synced renames must
provide final location metadata and the move as one logical revision; reordered intermediate
states need a sync adapter's pending/conflict protocol, which ordinary vault events do not
provide. The regression for that missing protocol remains an explicit expected failure.
Deterministic `(source ID, path)` identifies a fork slot, not successive independent copy births;
distinguishing those requires a synchronized birth token. Local indexes do not solve either.
This is not multi-device arbitration for local tool approvals.

## Device-local chat display pages

Chat display pages are cached in the device's IndexedDB database
`abele-chat-display-pages`, keyed by the transcript's vault resource URL. A revision
header identifies the source size and modification time and immutable pages of up
to 500 messages. Unchanged pages are reused; the header is published after changed pages
are stored. Interrupted cache writes discard their unpublished pages. Ordinary linear chats
open from the recent page; scrolling and search read archived pages on demand. The `.abchat`
transcript remains authoritative, including model history and settled attention evidence.
With this cache, writes and model actions load the complete source before changing it. Missing or stale
caches fall back to the transcript and rebuild the display pages. Branched chats use the
complete tree reader. These reconstructible pages are neither synced nor transferred.

On phones, ordinary chats larger than 4 MiB read the transcript in chunks of at most
256 KiB. With a matching display cache, scrolling and search use the cached public
pages and the first write or model action checks the source. Otherwise an in-memory
index of byte offsets supplies up to 80 public records per page, with a 12 MiB limit
on loaded source pages. The model uses up to 12 MiB of private history from the
latest compaction. Saving appends log records after checking the file revision,
length and final bytes. An uncertain append requires reopening before another save.
Legacy migration, full export and operations requiring a larger history need a computer.

Device-local chat rewrite copies store the original transcript and the intended replacement
with their byte lengths and hashes. When the replacement extends the original, the copy stores
only the added text alongside it. Recovery restores the original if the main file contains
a strict prefix of either version. An unrecognized main revision or an incomplete copy
leaves the main file in place and retains the copy separately for inspection.

## Node sessions (device-local)

Node history is owned by the daemon journal, not vault Markdown or `.abchat` files. A message
that replies to places is sent and journaled as the links block over the words, and read back
from it for display; the plain text box of a node chat shows each place as a `[↩N]` marker with
its numbered chip above the field. The
plugin never runs local tools for a node tab. Obsidian's vault-scoped local storage holds
`abele-node-installation` (local namespace UUID), `abele-node-registry` (installation
registration id, label, endpoint and pinned node identity; paired registrations also retain public key coordinates, public node fingerprint and installation ID), and the discriminated
local-chat/node-session layout in `abele-agent-tabs`. An open local chat's unsent composer text
and the paths of its attached files are kept there too, as `draft: {text, attachments?,
editingDraftId?}` on its tab, until they are sent or cleared. When that chat is gone, they wait
beside the tabs as `unsent: {text, attachments?}` until the next open chat takes them. None of these travel in settings
transfer or `data.json`. Tokens use device-local keychain slots `abele-node-<registration id>`
and bypass the synced secret catalog even when it is unlocked.

Paired private keys live only in origin/device-local IndexedDB `abele-node-keys-device`,
version 1, object store `keys`, keyed by stable node ID. Each record structured-clones a
non-extractable ECDSA P-256 CryptoKey, public coordinates, endpoint, node fingerprint and
optional installation ID. Pending `enrollment` retains the invitation secret and label only
here for lost-response recovery. Its optional `claim` stores the acknowledged installation,
device fingerprint and pending/confirmed claim state for that exact invitation. Remembering a
new invitation resets this receipt; an old registration/installation ID never proves that the
new claim reached the node. Legacy enrollments without a receipt remain explicitly retryable.
Confirmed connection clears only the captured invitation ID, endpoint, node fingerprint and
acknowledged installation/device fingerprint; stale completion cannot clear a newer enrollment.
Web Locks serialize
all windows sharing this namespace; cryptography happens outside short atomic IndexedDB
commits. Devices lacking these facilities refuse pairing. Nothing here is a vault file,
JSON setting, synced secret or transferable configuration. Removing a registration leaves
its key/history intact for re-pairing; actual revocation is node-owner controlled. Node pin
changes require explicit out-of-band owner verification, never automatic recovery. An endpoint
change with the same pin has its own explicit owner-verified action and transactional comparison
of the previous endpoint/pin; it preserves the device key and principal.

Local enrollment uses IndexedDB `abele-node-<local namespace>-<registration id>`;
paired history uses `abele-node-paired-<node id>-<installation id>` so same-principal
re-pairing retains receipts/cursors without sharing them with a new principal. Both use
version 1, object store `client`. Its `state` record holds pinned node/installation identity,
stream cursors, cached journal events, immutable operation outbox entries and durable receipts.
`operationRequests` retains the exact body of each sent operation for a retry; the requests of an
Obsidian delegate run are deleted once that run has finished.
Optional `chatDrafts`, keyed by session ID, retains unsent composer text and a quiet offline
submission note. Drafts survive closing a tab and reloading; they are not outbox entries and
are never sent automatically on reconnect. Only an explicit Send admits a turn, and admitted
text is removed from the draft without overwriting newer edits. Optional `turnDrafts`, keyed
by operation ID, retains the exact submitted composer bytes while a guarded turn's receipt is
unknown. These bytes are not another sendable draft. A terminal target refusal restores them
to `chatDrafts` with a no-send notice only when there is no newer draft, then removes the retained
submission. A successful receipt removes the retained submission without restoring it. Target
refusals never enqueue a fresh operation or automatically resend text. Observed node chat targets
may carry an opaque session-binding `incarnation` in device-local tab layout and presentation
snapshots; it is neither a path nor a Git revision and grants no authority.
Optional `delegation` in this same transactional `state` stores delegation task requests
and stable parent/task identities, the exact create request body, child links and last observed
status. Legacy stored delegation grants are ignored without a migration prompt. `awaitingResult` arms parent delivery when creation is reserved.
`notifiedAttention` retains the last delivered prompt/terminal notice so reconnecting does
not wake the manager twice. Manager operations retain `notified` for command completion;
Stop disarms both notification paths. Manager operations also retain `stopped` so recovering
an unknown command receipt cannot rearm a stopped parent. These fields are installation-local, not synced.
After a follow-up, `followupMailboxSeq` records the previous mailbox head so an old terminal event cannot settle
the new turn. The card's bounded child transcript uses the existing session window; branch
and changed-file summaries are replaceable in-memory projections. Parent IDs use the existing durable `chatId` metadata identity (allocated with a
checked chat save before delegation), never transient tab IDs. Reopening/renaming retains
it; the ordinary chat-copy flow creates a new identity and does not copy authority. Only that
public chat identity is in vault metadata; delegation task keys and mailboxes remain
installation-local/node-side.
Mailbox journals use independent stream IDs/cursors, not child session cursors. Delegation
receipts retain their request identity for recovery after a lost response. On startup registered
node connections resume mailbox delivery without needing an open chat tab. The parent card is
a replaceable projection of durable mailbox events, so replay/reload cannot append a second
result. Reports stay device-local (not appended to the parent's `.abchat`); `node_delegation_status`
returns their bounded summaries to the parent model on request. Complete child history stays on
the node and opens as a normal node chat. Revocation cancels active tasks but retains files,
workspaces and transcripts. Grants are node-authorized and device-bound: no new secret,
transfer entry, synced setting or vault file is introduced. Clearing local storage loses the
plugin's task links/caches; it does not stop children or erase node history.

Optional `artifactData` caches parsed normalized provider payloads by artifact ID for offline
projection after reload; it does not replace journal references or advance cursors. It keeps 256
entries across all chats and drops the oldest first; the node keeps the originals, so a dropped
output is read again when its chat next opens. Old state
records without this cache remain valid. Project/workspace/job state, trust, repository Claude
permission opt-in, workspace leases and native provider resume identities belong to the node,
not plugin settings or vault files.
Workspace file bytes and immutable diff snapshots also belong to node storage, identified
by workspace/content/diff IDs. Open read-only views and unsent review comments are tab-local
memory, retained while the node chat presenter lives; they are not vault files, settings,
or a persistent file cache. A submitted `review.submit` batch enters the existing IndexedDB
operation outbox with its immutable anchors and comments; reconnect retries that operation
identity. Review receipts, rejection labels and the resulting journal/input are retained by
the existing stores. No new settings, secret identifiers or transfer entries are introduced.
Optional `fileDrafts`, keyed by the JSON pair `[workspace_id, relative_path]`, stores a text
editor's original content identity and text, current unsent text, save status, immutable pending
operation ID/body, and retained result/error. It stays in the installation's IndexedDB `state`,
not settings transfer, synced secrets, vault Markdown or agent context. Baselines and saves are
bounded at 32,768 UTF-16 code units; unsent drafts may grow to the retained-content limit without
being silently discarded when save admission refuses them. A save identity/body commits locally
before outbox admission; source recreation resumes exactly that operation. Each shared
`[workspace_id, relative_path]` draft has a revision UUID, migrated transactionally for old
records. Repository-target drafts use `['repository', worktree_id, relative_path]` in the same
`fileDrafts` map, isolated from legacy workspace drafts. Their immutable pending bodies and
receipts use `worktree_id`; shared draft CAS and uncertain-operation retention are unchanged. Editing, rebase and discard compare that revision; save also verifies the exact visible
text and base identity before queuing that snapshot. Different models/windows cannot silently
replace each other's draft or submit text that their editor did not show. Failed-CAS private
text stays visible for copying; passive dialog reopening does not discard it. Explicit reload
refreshes shared drafts after network reads and local writes, and programmatic code restoration
never becomes an editor change. Synchronous validation failures use the same copy-warning and
save/reload fence as storage failures. A binary/oversized current file cannot hide retained text. File receipts retain
optional `request` method/params so client ID/body reuse is checked after settlement too. Known
conflicts can be explicitly rebased against a freshly loaded version; uncertain drafts retain
their identity/evidence and cannot be blindly edited, discarded or resubmitted. Node pre-write bytes, node-state recovery references and mutation receipts belong to the daemon.
Recovery references are not workspace-relative files: new copies are read with
`workspace.recovery.read`, and explicit `workspace.restore` has its own operation identity and
fresh current-content precondition. Physical copies have a 32-file/16-MiB per-workspace quota,
including uncertain writes; oldest copies can expire while immutable receipts remain. Existing
files are written in place, retaining their access metadata; new-file writes require an explicit
null base and exclusive creation. Save/check completion cannot adopt a newer shared revision
without its corresponding shown text/base. Historical read snapshots keep their separate
retention policy. Catalog file-change
invalidations are refresh hints, not authoritative contents. No new settings, tools or transfer
entries are introduced.

Prompt-answer receipts additionally retain optional `answer` metadata (session identity, prompt
identity and the submitted allow/deny choice), including terminal rejections. This is committed
with outbox removal, so a tab or plugin reload cannot offer another answer while journal
resolution is still pending. Older records without the metadata remain readable; pending
outbox entries and older successful prompt receipts also identify prior answers.
Events and cursors commit together before acknowledgment; the outbox commits before sending
and is removed only alongside a durable result. Rejected send receipts retain their session
identity and original text for an explicit local rejection card, including after an offline
replay and reload; they never become accepted journal messages. Unknown valid journal records remain cached.
Removing a connection forgets only its local preference and token; it neither deletes daemon
history nor revokes the daemon credential. Retained caches are installation-local, not encrypted
at rest, and are not canonical history. Re-enrollment uses a fresh cache namespace.

## Node chat drafts and preferences

The node chat agent picker remembers the last successfully started agent per node in device
local storage. It also uses the latest session or a configured provider when there is no saved
choice. Chosen text attachments are quoted into the node chat draft; sending includes their
content in the ordinary message, without creating a vault attachment or uploading a device path.

Chat-tree folders and node chat folder placement live in the synced `_folders.abelechats`
catalog, with node placement stored in its `nodes` map. Local chats store `treeFolderId` in
their `.abchat` metadata. Moving a node chat does not move files or sessions on the node.
Each folder can carry a `hidden` flag in that catalog. Hiding closes its open chats without
deleting them or moving files. The archive toggle reveals hidden folders; reopening a chat
reveals its folder and hidden ancestors again.
Manually renamed chats persist `manualTitle: true` beside their title, so background title
generation cannot replace it after reopening or syncing. With a title-based filename template,
renaming keeps the transcript in its directory and chooses a free name with ` 2`, ` 3`, etc.
Identity-based comment and discussion filenames remain stable when their display title changes.

Node file tabs keep their target, path, selected lines and optional matched-word column and
length in the device's workspace layout. These navigation hints do not copy file contents.

Incoming cross-chat letters keep device-local sender references and operation/input/turn IDs
in the installation's node IndexedDB state. These references decorate the incoming user
message and the matching answer with chat links on this device. Pending letter submissions
are removed from the outbox after an interrupted run; reconnect never sends them again.
Completed provenance stays available after reload. The node journal itself currently stores
the ordinary user turn without this plugin-side sender reference.

Node chat checkpoints and their file snapshots remain on the node. Rewind, branch, edit and
retry change conversation context without restoring files. Only the rewind dialog's explicit
file switch and confirmation send the exact preview identity and ordered file hashes to the
node. A failed or uncertain restore is never automatically replayed. Restored transcripts
project immutable journal prefixes, retaining the original events as evidence rather than
deleting history from device storage. Branches keep the source conversation intact.

## Node agents and their records on this device

Node-hosted agent definitions live in the ordinary `ai.agents` list with a `node` identity
(node ID, display name and provider). Their ordinary permission mode, scope and tool modes
travel through the Agents settings-transfer section. They are excluded from vault model
pickers and cannot become the default vault agent.

Node file tabs retain their Markdown reading/code choice in Obsidian's workspace layout as
`markdownMode`; absent a saved choice, the Markdown display setting applies.

The node client store also retains configured session-to-agent bindings. Delegation requests
retain their exact trusted tool snapshot with the ordinary idempotent creation intent; the
node atomically installs it before the child's first turn. These local recovery bindings
do not travel with settings. Execution-client IDs are installation-local; same-vault routing
uses the sync vault identity when available, otherwise a device-local vault identity.

Hosted questionnaires and local delegation branches live on the node. The client retains
immutable delegate admission and history-append requests in its local operation-request
store so lost replies can be reconciled with the exact same IDs and bytes. Physical branch
claims are never queued for replay. The configured conversation snapshot carries serialized
scope ceilings, permission mode, skills, tool sections, GitHub rights and delegation depth;
it is a ceiling for private ordinary sub-runs, never an expansion of current target policy.

The installation-local node client store also supports Obsidian tool execution receipts,
keyed by invocation ID. An `executing` receipt records intent before the handler's first
effect; a final receipt retains its structured result. A missing or unfinished receipt
after a node claim means the outcome is unknown, never permission to repeat the handler.
These receipts are device-local recovery evidence, not vault files or transferable settings.

Command and integration contexts are node-side, provider-independent execution records bound to a parent
chat and target. The installation-local client cache retains exact context creation,
preparation and owner-decision operation IDs, request parameters, short display-only
justifications, readable target labels in request display metadata, and their receipts. A
known preparation refusal is terminal without a synthetic approval; legacy local pending
refusals project as failed cards. These are recovery records, not transferable execution
grants. Integration context receipts include their journal stream identity; their create operation namespace is separate from command creation. Reconnecting reuses exact operations; interrupted commands are never blindly replayed.
Context creation attempts retain the original parent-and-target operation identity as their
base. After a definite refusal, a later call adds a numbered `-attempt-` suffix in the existing
request and receipt collections. Admission chooses the latest retained attempt atomically,
including pending requests, so reconnects and concurrent calls reuse an uncertain attempt.
Successful attempts are reused; old cached create refusals need no manual reset. The records
keep their existing format, and refused-attempt receipts are not overwritten.

The installation-local IndexedDB node cache stores client metadata separately from each
stream's journal. Legacy single-record caches migrate atomically on opening. Session streams
retain their latest 400 events (or the explicitly requested window); older history remains
on the node and the chat reads it in pages. Control streams, pending operations, local drafts,
approval answers and execution receipts are retained. Unchanged journals are neither read
again nor rewritten during metadata-only polling in the same client handle.
The catalog cache retains only the latest language diagnostics for each file and root;
superseded diagnostic snapshots are compacted on write and when an older cache is opened.
Live listeners still receive every diagnostic push, and replay cursors are unchanged.
Metadata is cached by a database revision; read-only consumers receive immutable snapshots,
and writes copy and validate changed branches. Delegation tasks use separate records, with
their exact tool snapshots shared by content fingerprint and reconstructed for retries.
The cache retains the latest 200 delivered terminal tasks, plus all unfinished or uncertain
work, pending sends and owner stop fences. The version-3 database stores per-row ordering
metadata and a bounded revision log alongside the existing payload records. Writes retain
an exact legacy-readable task snapshot for rollback. Reopening after an older client ran
imports its task changes without discarding
the retained retry bodies.
Record rows and their revision log commit with a small `records-stamp` value and a
monotonic change version. Each new handle imports the index and any legacy revision maps
on first access. Warm handles read only revisions newer than their cached version.
The latest 1024 changed transactions retain their deleted-row identities; a handle that falls
further behind rebuilds from current live rows. New-format deletes remove their row metadata.
Rows still named by legacy manifests retain a tombstone identifying the retired manifest
revision and a rollback-readable payload. A later legacy revision is imported on reopening;
unversioned tombstones cannot suppress recovery evidence. Referenced tool schemas remain
on disk while current views exclude the retired rows. The next write after recovering a
legacy revision removes its stale tombstone and publishes a recovery epoch atomically.
Warm handles check that small epoch alongside the revision version and rebuild once when
it changes, so an unrelated save cannot conceal recovered evidence behind a newer log.
Warm replay preserves insertion order
when a deleted row is recreated, so retention selects the same oldest rows on every handle.
Cached record collections share immutable paths, so saving one row does not copy
the collection.
Delegation tool references are counted only for changed rows. Aborted writes
publish neither a new stamp nor a new in-memory snapshot. Concurrent handles must run
the same stamped writer protocol; older-format writers are supported before reopening,
not concurrently with a cached reader. Existing record layouts remain readable.
Composer edits and new send identities write only their changed payload and revision rows.
Legacy manifests remain import sources and are not rewritten by these saves. Settled-history
retention runs when receipts, manager operations or delegation tasks change, rather than on
every composer edit; approval and uncertain-outcome evidence remain protected.
Startup removes orphaned registration caches belonging to this vault installation, while
preserving current registrations and caches whose ownership cannot be established (including
other installations and legacy paired caches).

## Node path views (device-local)

The node client keeps replaceable artifact payloads separately from client metadata in its
device-local database. Idle metadata reads do not clone those payloads or rewrite unchanged
state. Delegated developers also retain an owner-stop fence there: controller follow-ups
are refused until the owner submits a new message directly in the child chat.

Operation results, retained requests and manager actions use separate revisioned records;
changing one receipt does not rewrite the others. Model-supplied manager retry aliases are
scoped to the executing chat, tool and exact action. Exact retries retain the same identity.
The local cache retains the latest 1,000 unreferenced settled receipts and 200 delivered
terminal manager actions. Pending, uncertain, undelivered and recovery-linked evidence is
never removed by these limits. Command output remains bounded by the requested output tail.
Evicted detailed manager records leave their terminal outcome, executing chat identity and
exact request in the bounded receipt cache, preserving exact retries while that receipt is
retained. Pending editor drafts protect their write receipts and requests. Successful terminal
cancellations participate in retention without a separate parent notification.
The node-client database is version 3; older clients cannot reopen it and mistake separated
receipts for missing outcomes. Version-1 journals and version-2 metadata remain migratable.

Disconnecting a device revokes its own node credential before removing the local registration
when the node advertises device disconnection. Other devices are unaffected. An older or
unreachable node offers explicitly disclosed local removal instead; its credential remains on
the node. A failed revocation request or lost acknowledgement keeps the local registration,
without automatically enrolling a replacement credential. Reloading or closing a socket does
not revoke credentials or detach debugger sessions.

Chat tool records retain explicit provider file locations and the resolved node/project/target
of node file calls. These are presentation references, not access grants. Folded calls keep
their file paths visible; opening a node path uses its remote place, never vault resolution.

The Node drawer and its main-area file, history, chat and code-editor leaves retain only
registration/node/project IDs, an opaque workspace or worktree target, relative file paths
and session IDs in the workspace layout. They never store node credentials or claim chat
permissions. File navigation is bound to the leaf target, not the current drawer selection.
File leaves also retain their staged/unstaged origin or a committed origin with its full base
ref in layout state. A committed file reopens as a merge-base comparison against HEAD, using
the node's captured patch rather than working-tree bytes. Its base stays with the file when
the drawer changes its comparison.
Debug source mappings may also retain the requested line number so a source opened from a
recorded step or breakpoint list reopens with that line highlighted.
The Debug leaf retains its selected folder target, selected session and up to 256 known session
IDs, plus at most 256 source IDs, relative paths and session incarnations in layout state and
the device-local `abele-debug-selection` preference. Up to 256 watch expressions across those
sessions are retained too, without their evaluated values. Values are read again at a pause.
This also restores observation when a
mobile layout omits the previous desktop leaf. Reopening observes the
node's retained sessions; it never starts or reattaches a program automatically. Source mappings
are used only while their session and incarnation still match. Breakpoint locations retained
in memory can be carried to an explicit attach to the same program and inspector port; source
admission and normal breakpoint approval still apply.
The device-local `abele-debug-launch-arguments:` preferences retain argument text per node,
folder and program for the next explicit launch. They are not sent until the owner runs it.
Source mappings retain their owning session ID, and at most 256 opaque attachment identity
hashes retain the association with a process/inspector across reload without storing its command.
Selected file or comparison text can be quoted into a chat draft with its relative path, line
range and comparison side. Ask here creates a node chat bound to that file's target; Add to
chat uses an explicitly chosen Obsidian chat. Neither action sends a provider turn or grants
Obsidian chat scope. Drafts show a readable source citation and quoted text, not serialized
routing metadata. Quotes use the existing chat-draft stores, not a new selection cache.
A bounded `abele-node-path-cache:<registration-id>` local-preference snapshot retains the
last received drawer metadata, selected target and the loaded pages of its file tree across
restart (at most 1 MiB). Target metadata can include its registered root, full workspace path,
and root/managed/external role. If an opaque target ID disappears, only a unique catalogue
match within the same node, registration and project, with the same root, path and role,
recovers the panel selection. Older snapshots can recover a repository root from its folder
metadata; a worktree basename alone is insufficient. Missing or ambiguous matches require
explicit selection. Recovery reads the current target afresh and never changes session bindings
or grants. Unexpanded folders are not captured; this is not a complete repository
index. Pagination cursors, working observations and active read progress are session-local and
are not restored from that cache. It contains neither credentials, file bytes nor chat authorization and never claims
that a retained agent is still running. Loaded file text is additionally retained in a bounded
4 MiB session-memory cache for offline reopening. History and editor drafts keep their existing
lifetimes; reconnect reloads mutable state without replacing drafts or frozen commit views.
Registered repositories reported as unavailable remain visible as unavailable folders rather
than failing the entire catalogue. Their retained file observations are discarded. The panel
offers the existing confirmed project-unregister action, which removes only the registration,
never files or leftover local data on disk.
`abele-node-local-state-dir` and `abele-node-device-name` are device-local discovery/enrollment
preferences. An edited paired TLS route is stored separately as `transportUrl`; the signed
canonical endpoint, node pin and non-extractable device key remain unchanged.

`abele-node-path-seen` in local preferences records the last successfully opened observed
change ID by node, target kind, target ID and relative path (bounded to 4,096 entries).
It is device-local, not a settings-transfer field. A newer change arriving during loading
remains unread. Owner folder/worktree operations keep `nodePathIntents` in the existing
installation-local node client IndexedDB state until a typed receipt is known. Reopening a
folder picker reuses an unresolved operation's original parent handle, request and ID; it
never guesses that an operation ID alone means the filesystem effect succeeded.
A definitive `stale_resource` mkdir refusal retires only that failed logical intent. The
picker refreshes its parent handle, preserves the requested child name and waits for a new
Create action, which gets a new operation ID. Disconnects, timeouts and unknown outcomes
retain the original operation and parameters for reconciliation. A successful mkdir keeps
its created path in the logical intent until registration succeeds, so retrying registration
does not create the folder again. Directory handles and cursors are never persisted;
reconnection discards them along with mutable target observations, pagination and watches.
Stale target reads refresh the catalogue and retry once only for the same target identity.
A replaced target or stale session binding requires explicit reselection; recovery never
rebinds sessions or transfers execution/editing approval.

## Node repository tabs (device-local)

The shared repository leaf (`abele-github`) stores a discriminated `sourceTarget` in Obsidian's
workspace layout. Existing GitHub URL-only leaves still load. Node targets contain a registration
ID, installation ID, project ID, opaque worktree ID and an explicit home/file/folder/commit/
comparison location. A node leaf also retains its project/workspace display title for an offline
restart. Paths are relative; credentials, node URLs and chat grants never enter tab
state or repository links. Frozen commits retain their resolved IDs. Live Working tree aliases
observe afresh after restart; links to captured bytes include their retained content ID and
working observation. An expired observation/content returns an error, never silently reads the
current file under the old identity.

Forgejo repository tabs use a version-1 `sourceTarget` with provider, exact deployment web/API
bases, stable connection ID, full repository path, native web URL and optional observed commit.
Tokens and keychain slots are never stored in tab state. Removing or rebinding a saved Forgejo
connection leaves the tab unavailable until a connection is explicitly chosen; it does not
silently replace that account. Connection records continue to use `github.connections`, and
their existing provider fields and secret references travel through settings transfer.

Node comparison bases use the existing device-local base store with a source identity; they are
isolated by installation/project/worktree rather than display labels. Repository tab reads keep
at most 4 MiB of decoded content in a source-local LRU and bounded revision/link metadata in
session memory. Node content and per-file patch retention belong to the daemon. External-access
revocation clears the source and pending publications; reconnect requires mutable refresh.
Human-opened tabs grant no agent access. Current working files use the shared durable editor
inside the repository tab. External worktrees start read only; the node retains one explicit
owner editing approval per opaque worktree identity, revoked by the native tab toggle or project
external opt-out. Drafts/receipts stay device-local, and external changes report changed-on-disk
rather than replacing an active draft. Chat edit proposals use separate per-edit owner approval,
retain only a local draft and still require an explicit human Save.

## Device-local worktree creation receipts

The node client's local store retains `nodePathIntents` for accepted `workspace.create`
requests, including their operation ID, original parameters and typed workspace/job result.
The workspace/job result is JSON-encoded inside the existing string result field; folder
creation keeps its path string there. The mutation boundary decodes the typed receipt on reuse.
Reopening the dialog resumes that receipt instead of allocating a new creation operation.
The intent is released only after the successful job is reconciled to its exact catalogue
worktree and that target is selected. Failed or uncertain reconciliation keeps the receipt;
it does not infer identity from a branch name. This state is device-local, not note frontmatter
or a synced chat grant.

## Device-local node metadata caches

Node path snapshots in vault-scoped `abele-node-path-cache:<registration>` keys are
disposable metadata, never retained file edits. Startup and node removal delete snapshots
for absent registrations. A snapshot is at most 32,768 characters; the family shares a
65,536-character budget including keys. Eviction leaves active models intact; missing
snapshots are rebuilt from the node. Agent choices (`abele.node.last-agent:`) and debugger
launch arguments (`abele-debug-launch-arguments:`) each share a 32,768-character budget.
Their older entries are trimmed at startup and after writes, prioritizing the entry just saved.
Permission decisions and recovery evidence are not subject to these cache budgets.

## Debug launch preferences

The program launch dialog remembers runtime arguments, the working folder and literal
environment variables per node folder and entry in device-local Obsidian storage.
These preferences do not travel with vault files. An empty working folder asks the node
to use the entry's nearest package folder, falling back to the selected folder.

The device-local debugger workspace state retains each session's entry path alongside its
source mappings and attachment identity. File points are routed by that entry's package,
independently of the session being viewed. Points awaiting an attached process stay pending
for their node folder during the plugin session.

The optional `chats` map associates an exact `path\0hash` script version with its writing
chat’s durable identity (or saved chat path for legacy chats). This device-local presentation
metadata restores the review line when that chat reopens; it grants no execution authority.
Native hosts with exclusive capture/publication and durable object evidence use the exclusive
conditional tier. Adapter-only hosts use the checked tier: they compare current SHA-256 and
size, retain size/mtime, drain pending host saves and stat again immediately before mutation.
The interval between that final stat and mutation remains a race; success does not prove
atomic exclusion or object identity. Checked hosts never certify a recovered installation.

Ledger revision diagnostics retain the operation label, a writer-instance identifier and a
sequence number. They do not capture a full stack on every successful write. Actual failures
keep their error stacks; revision comparisons and transaction ownership checks are unchanged.

The sync ledger also retains per-file retry schedules (`file-retry:*`) and exact server
answers awaiting local settlement (`push-receipt:*`), including their original operation,
result and ledger base. Settlement retires the owning answer and retry schedule in one
transaction. Unreadable scheduling records are retained for review rather than discarded.
These records are device-local metadata; they are not synced or transferred with a connection.

Connections to the same server space that overlap in the local vault keep publication evidence
in their own sync ledgers. A publication records the restore generation, server file and
version IDs, feed sequence, physical and server paths, and the verified size and modification
time. Desktop records include the local file identity when available. Completed removals retain
the former paths and version as tombstones. The publication and its path index settle in the
same transaction as the file ledger. They travel neither with vault files nor with a connection
export. A peer can open an existing ledger after restart without creating or migrating it.

A parent-folder connection and a nested-folder connection in the same server space
share the local files in their overlap. Each follows its own scope and ignore rules.
When one applies a server change, the other can use that result to catch up without
downloading the same version again.

On an adapter without file identity, a matching indexed size and modification time preserves
the published baseline. A changed stamp counts as a local edit and a missing indexed path
counts as a subsequent absence. Desktop lookup can check the object identity for a matching
stamp. Lookup reads no file contents. Unreadable ledgers and an unready index defer work on
the affected paths. The queue serializes effects, so lookup uses settled publications even
when a paused connection still has a prepared intent. A connection added later establishes its
baseline through the ordinary initial exchange. Once the relevant ledgers have confirmed the
baseline and passed its feed sequence, the publishing connection can retire the publication
and its path index.

Overlapping connections in one window share an in-memory effect queue for their server
space and local vault. The queue orders local effects and ledger settlement. Server
requests run outside the queue. An engine that stops cancels its pending turn requests
and lets an admitted effect settle before releasing its turn.
On desktop, the sync host holds a browser lock for the local vault until shutdown
settles. A second window reports that sync runs in the other window and takes over
when the owner releases the lock.

An explicit put-back records missing file identities, sizes and original local and wire paths
in connection metadata `held-restore-paths` before retiring their file ledger entries.
Directory classification waits while those identities lack a local file receipt, including
after interruption or restart. Each file's restore ownership is retired atomically with its
own verified file ledger receipt, so a later offline deletion cannot inherit old restore
authority. A path excluded locally releases its ownership before snapshot selection; it no
longer blocks unrelated directory operations. A complete manifest/feed can also retire an
identity no longer in the remote inventory. Restore identities join the manifest's durable
recheck set, so partial inventory or a restart cannot be mistaken for remote absence.
The document is removed when
all have settled. An interrupted snapshot resumes its checkpoint or re-establishes coverage.
This prevents a restore in progress from being mistaken for deletion or movement of an empty
remote directory. Directory review during reconciliation can corroborate a tree returned to
its original location without publishing directory operations or replaying a pending request.
Pending file-write recovery checks current local exclusions before adopting or installing
the target. An excluded write retains its exact intent and private stage without publishing
the file or discarding its bytes. Including the path again allows ordinary verified recovery.
Projection classifications are checkpointed per completed inspection in the vault's host
database, so disconnecting or replacing a connection retains that work. Settled indexed
inventories enumerate names without reading every file; new untracked content is examined
in bounded background passes. Tracked edits and explicit file events are not deferred.
An ordinary acknowledged file without a saved projection inspection also reuses its verified
ledger identity when the settled index still matches; managed paths and pending edits do not
use that shortcut.
While candidates remain unexamined, the scanner preserves missing tracked identities and
postpones rename publication rather than inferring deletion from partial content evidence.
An incomplete bounded content pass preserves existing deletion holds and queued decisions;
only a complete pass can settle confirmed deletions. Directory-review evidence alone may unblock
an explicit put-back early: it checks its chosen missing targets independently and retains
their restore identities until settlement. Ordinary deferred content discovery keeps the
restore decision queued, so restarting comparison cannot reset its budget inside one sync.
Matching durable scan hints count as completed work
before the cold-file budget is charged, so restart discovery can advance without rereading.
Cold indexed files use bounded concurrent reads with time-based cooperative yields. A saved
verified hash matching the current index needs no content read. Index metadata alone cannot
supply a hash for previously unknown bytes. Private recovery archives are not live vault
projections: their journal owners and explicit recovery paths retain the independent checks.

Push-verdict cache stages carry a durable `push-cache` purpose in the private write journal
before allocation. The host inventories that journal and the private staging directory for
the SDK's serial recovery boundary. Only explicitly marked caches with no live pull-write
or pull-cleanup owner may be reclaimed. Unknown artifacts, unreadable metadata and stages
that may contain unpublished bytes remain intact for recovery.

Pull cleanup owners and retained stage aliases commit with the exact ledger update;
private bytes wait for durable acknowledgement. Cleanup retires owners in a final batch,
and connection departure drains committed cleanup before dropping its authority.
Captured removals use a connection-local retained-object summary. Victims remain private
for at least 24 hours; changed retained bytes restore exclusively or appear as a root
conflict file if their former parent is unavailable. Unknown recovery artifacts are kept.
Once a private removal-summary replacement is durable, its captured prior control record
is retired only after fresh byte verification of both the prior and successor records. Public files and retained payloads keep
their normal retention; independently changed metadata is preserved too. Disconnect
and guarded reset settle removal decisions through recovery before dropping the ledger.

Repeated local uploads have a per-file quiet period measured from the last completed
local upload of that file: 10 seconds through 10 KiB, 20 seconds through 100 KiB, and 30 seconds
above that. Other files, deletes and renames proceed independently. Waiting edits stay
pending; explicit sync, background, normal quit and plugin unload attempt to flush them.
Pause takes precedence over flushing. Competing incoming versions use ordinary conflict
handling. Quiet deadlines are memory-only: the file and its unchanged durable baseline
remain the restart obligation, so a new runtime uploads unsent disk edits immediately.
First uploads and incoming-write notifications pass straight through to the engine's
ordinary watcher checks; initial and reconnected pulls never enter upload pacing.

Explicit server deletion can retire an unpublished receipt after its writer has drained.
Its incoming bytes are moved into private recovery storage and reported through the existing
recovery notice. The owned write-journal entry first keeps the retained locator and a
`server-deletion` retirement generation. Departure then records the completed retained copy
with its private destination, size and SHA-256 before dropping the active installation
receipt. Startup and guarded reset finish that conversion after an interruption. This never
acknowledges a server version or publishes incoming bytes at a public path. Unresolved local
backups still require recovery.
Whole-vault receipts retain their legacy plugin-private recovery locator; scoped receipts
retain their connection-private locator. A journal owner does not change the storage area,
and a scoped connection cannot settle evidence outside its private area.
Preserved legacy backups carry a durable archive plan (private destination, size and SHA-256)
before they move into recovery storage. Startup and guarded test reset finish that same plan,
verify the kept bytes and mark its journal record archived. Completed archives remain
recorded and discoverable through the recovery notice, but do not block new connections.
Missing bytes or a mismatching archive remain unresolved; this never restores a public file
or deletes retained data.

On desktop, a pending move may retain its source object's identity: device, inode and exact
nanosecond birth time. The host checks it again on the captured object before applying a
conditional effect. Missing birth-time authority never falls back to stat or equal content.
Adapter-only hosts do not expose this capability; after a restart a pending move holds a
present source and retains its owned stage until the decision can safely resolve.

## Sync path identity

Sync directory metadata (`v2-directories` in the device ledger) uses schema version 2. Server
paths remain NFC; `localPath` retains each physical spelling alongside its directory identity.
Existing records migrate without resetting file entries or the feed cursor. Pending directory
requests retain their original operation and idempotency key. Legacy removals without identity
evidence remain held. Downgrading this metadata to an older client is unsupported; preserve the
ledger rather than resetting it. Normalization collision evidence is retained in
`normalization-collisions` and `normalization-directory-collisions` across restarts. Physical
paths in write journals, projections and retained artifacts remain unchanged.

## Token connection registry

`abele-sync-connections-v2` is the device-local registry, containing only kind `token`. Each
record has an address, authoritative space/token IDs and stable folder/group selector, an
independent ledger ID, pause and status. Secret references use the device-only
namespace `abele-sync-device-token-…`; raw keys never enter the registry, synced settings,
encrypted synced secrets or settings transfer. On desktop, a separate vault-local IndexedDB
transaction commits each credential before the connection is published. The host keychain
also retains its copy. On mobile, the system secure store remains the credential authority.
Engine-local state is bound to the local
connection ID under `abele-sync-token-state:`; copied settings cannot carry that identity.

The host write journal, preserved-copy decisions, token/item registries and share membership
live in the independent `abele-sync-host-v1` IndexedDB database, partitioned by the host's
local vault identity. Startup hydrates these rows before recovery or scanning. Existing
localStorage values are copied together with a migration marker in one transaction; legacy
copies are not retired before that commit. Subsequent starts use IDB as authority, so lost
or stale localStorage mirrors cannot resurrect retired work. Host commits never join SDK
state-store overlays. Enrollment commits before runtime startup, and retirement commits
before credential cleanup or runtime removal.
The external activation marker also lives in this host database. A stale localStorage
mirror cannot erase the proof needed to inspect an already activated external journal.
Schema version 3 stores journal entries and registry records separately in `host-records-v3`,
keyed by a collision-free string encoding of namespace, document key and record ID. Older
`host-records` rows remain migration input only and cannot resurrect retired entries.
with indexes for journal paths and acknowledged targets. Index fields and the upgrade marker
are populated atomically from existing rows; interrupted upgrades retry without losing evidence.
Each commit applies record deltas inside one IDB readwrite transaction, preserving records
another host added and rejecting stale changes to retired or conflicting records. The
version-1 host values migrate with a separate atomic marker and are not re-imported after
record retirement. A failed transaction rejects its own flush; later queued work can still
commit. Failed transactions invalidate outstanding inventory refreshes, including when later
work is queued. Other hosts notify invalidation through BroadcastChannel; correctness does not
depend on delivery because ownership and recovery decisions always read IndexedDB.
Ordinary commits read changed record IDs and container metadata, never the full journal.
Container metadata carries a monotonic append counter; removal followed by re-enrollment
allocates a new order in that same transaction. Journal mutations carry explicit record IDs
and expected prior values. Synchronous storage previews are drafts only and never authorize
file effects. An invalidated journal preview throws until an awaited `readValue` refreshes
the complete inventory; subsequent mutations cannot expose a partial preview.
Recovery inventories read committed groups, then recheck individual entries
before effects; stage ownership and acknowledgement use direct key or indexed target reads.
Journal draft hints index precomputed identities in a Map; commands update one hint without
scanning or serializing retained identities. Arrays are materialized only for explicit preview
reads. Generation retirement indexes archived fingerprints and processes the current inventory
once, committing only unchanged archived entries in one batch.
For a whole-file publication without a backup, the initial intent already carries the
replacement hash. Recovery retains that intent when publication consumed its temp; it is
retired only after the ledger commits the matching hash. This needs no intermediate installed
marker, keeping the small-pull path to intent creation and acknowledged retirement.
A live publication receipt avoids repeating its temp stat during acknowledgement; the
committed journal record is still rechecked. After restart, recovery uses the stat fallback.

Startup discards old personal/scoped access records, ledger references and known access
credentials. It performs no access or baseline import. Actual vault files and
IndexedDB databases are not deleted. `abele-sync-retired-access-cleanup-v1` temporarily holds
only credential references until verified deletion succeeds, allowing interrupted cleanup to
resume. Settings-only credential references and their server proofs are journaled before
rewriting old settings, so keychain failures remain recoverable even without those settings.
New token credentials and unrelated keys are protected. The old access runtime is
not started, including when cleanup fails.

A pending token binding is written before the device credential write, then activated only
after the credential commit completes on desktop or the secure store reads it back on mobile.
Re-pasting the same new token resumes interrupted provisioning;
different authority cannot take over that binding. A bound record cannot be retargeted: a different token needs a separate local record, preserving existing pending state. A renamed selector keeps its stable ID,
ledger and credential, including during interrupted provisioning: only address, space,
token and selector kind/ID bind the pending identity; the latest authoritative path is saved.
Malformed active storage requires recovery. Forget removes only the
selected metadata; credential/database retirement remains the runtime’s separate action.

Retained push placement stages verified download bytes under the reserved local directory
`.abele-sync/placement-outbox/<request-hash>/<sha>` before path leases. This directory never
syncs. Bounded runs are loaded during settlement and successful settlement removes staged
files. Interrupted settlement retains its request journal and staging for retry; orphan
temporary-directory cleanup belongs to the later recovery stage.

Pull placement fills its byte cache before path leases even for a matching baseline hash:
the ledger cannot prove that the local source still exists. Source and target are revalidated
under the lease before placement.

The token adapter's `abele-sync-token-state:commit` slot stores immutable request
operations, an idempotency key and the accepted receipt until host settlement
finishes. Use the registry's connection-bound storage port; this journal is
device-local and never enters settings transfer. An uncertain response retains
the original request, and a failed follow-up download retains its accepted
receipt. The production runtime uses core V2EngineClient and SyncEngine with per-connection IndexedDB state, shared placement coordination and durable executable staging. Upload byte staging remains the core engine's responsibility.

The device-local token registry records an interrupted split update in
`abele-sync-registry-write-v1`. Before reading connection records it finishes the exact
recorded document and item-selection writes, then retires that recovery record. This is
local recovery metadata and is never part of a transferred connection.

Desktop connection credentials also have a vault-scoped IndexedDB copy in
`abele-sync-device-credentials-v1`. Values use the host's OS-backed desktop encryption
when available; a host without that encryption stores them in the same plain form as its
secret storage. Startup retains only references in the active or pending connection
registry and upgrades older rows. Disconnect removes the corresponding row. Phone
credentials remain in the host's secure storage.

## Interrupted sync file writes

Conditional filesystem effects retain disk-backed operation records and displaced files in
the connection's private `conditional` area, or the plugin's device-local `sync-conditional`
directory for an unscoped adapter. `active` holds outstanding recovery pointers, `objects`
holds immutable intents, publication bytes and captured victims, and `completed`/`review`
hold retired pointers. Recovery restores a captured file into an unoccupied original name
or a visible conflict copy, preserving recognised extensions and physical parent spelling.
Each attempted file restoration records its destination under `restore-plans` before
publication. Empty, partial or invalid-shaped plans left by an interrupted write are ignored;
runtime validation failures, including reserved destinations, keep recovery pending.
Before publishing, recovery rechecks all recorded destinations for an existing visible inode.
Installation starts only after the plan is complete and flushed. After publication, a
durability failure keeps the operation active: recovery
retries that destination rather than publishing another visible alias. Native storage retains
the private victim link even after restoration, so a concurrent replacement of the public
name cannot destroy the retained bytes. Private-link retention is independent of recovery
pointer retirement. Completed history is not walked during startup recovery.
Native publication receipts verify the retained inode and current content. A mobile adapter
without stable object identity conservatively refuses to certify installation after restart;
content equality or a sealed stage alone is never publication evidence.
Portable absent-file write intents also retain whether publication may have begun.
That flag is flushed after staging and before rename. After an interruption, a verified
private stage permits retry, but a missing stage after publication began never permits
recreating a missing public file. Older intents without the flag keep the same conservative
rule when no private stage remains.

## Device-local connection trust

Settings section choices, local/shared snapshots and retained recovery versions use the
vault-scoped host IndexedDB store, as does external-file opening history. Startup migrates
their legacy localStorage values transactionally before loading settings, then clears the
legacy copies only after commit. Recovery versions and opening timestamps remain available
after restart without occupying the WebView localStorage quota.
If the section store is unavailable, settings loading, reloading and saving remain blocked
until its policy is available. Failed section and opening-history commits retain the latest
snapshot for retry before a subsequent flush can succeed. Opening-history bookkeeping
never blocks file access: if storage is unavailable or rejects the record, that opening
is skipped and the file still opens.
Section and opening-history flushes first commit an IndexedDB retry receipt. The main
transaction retires it atomically with the snapshot write. Startup replays outstanding
receipts before exposing settings. Receipt replay checks, applies and retires the live
receipt in one IndexedDB transaction without creating another receipt. An obsolete
snapshot that conflicts with current settings is retired from replay with its original
changes and current records retained as local IndexedDB evidence; current settings win.
After engine shutdown, storage refuses new saves and drains all previously submitted
batches and pending snapshots before closing. Shutdown can close after a failed commit when the
receipt is durable; if receipt persistence also fails, the stopped runtime retains its
queue and a later startup retries the receipt on a fresh database connection. Failed
engine shutdown remains blocked until the engine itself can stop safely.
On a cold start without section storage, Abele initializes complete defaults while keeping
settings loading and saving paused. A persistent notice explains the pause and offers a
plugin reload to retry normal startup; reopening the vault retries it too. The retry does
not enable writing defaults to shared settings before the device policy has loaded.
Retired sync credentials are removed from the host keychain as well as the durable
credential store. Access metadata for missing sync-owned secrets is pruned at startup and
removal; unrelated secrets and their metadata are preserved. A retired credential's durable
row remains until the host confirms that its keychain copy is absent.

Multi-item sync grouping uses the separate device-local `abele-sync-connection-sets-v1`
key. Each connection records its label and ordered item identities, scope identities, paths,
pause flags and detached flags. Detached entries are retained so their local copies and
ledger identities can be kept. Grouping never changes the single-scope registry format and
does not travel through settings transfer.

Connecting the full access offered by a scoped token keeps that token's ordinary item
grouping, so later issuer additions and removals remain live. Choosing a smaller device
subset creates the managed keys described below.
The device's chosen folders, groups and files are stored in each source record's
`abele-sync-token-state:device-scope-v1` slot. Restricted choices use device-owned scoped
access keys, with issuance, enrollment and revocation recovery in
`abele-sync-token-state:device-scope-lease-v1`. Credentials remain in device-secret storage.
The lease retains an activation intent until its child pause states have been applied, so
an interrupted activation can finish after restart without replacing the access key.
Activation uses the connection item's current requested pause state, preserving user changes
made after an interrupted attempt; the registry pause is its engine projection.
The source connection retains management access; its original item grouping, source/owned
record links and temporary restricted upload records use the `scope-original-set`,
`scope-source`, `scope-owned-by` and `scope-bootstrap` slots under the same token-state prefix.
`scope-stopped` prevents an interrupted or cancelled setup from restarting unnoticed.
`scope-pauses` retains the chosen per-item pause states when owned keys are replaced.

A device-scoped connection keeps a resume mark in `abele-sync-token-state:item-pause-overrides`
when an individual item resumes while the parent is paused. The mark is keyed by scope kind
and ID so it survives lease replacement. A paused membership always takes precedence.
Pausing or resuming the whole connection clears every mark and applies the choice to every item.
These records never sync or transfer. Changing scope retires only device-owned keys and
engine records; local files and server files remain. Offloaded files of the connections being
replaced are brought back before any of these records is saved; if one cannot come back, the
change is refused and they go on as before. When a change was saved while a `scope-source`
connection still had such files, that connection opens once, paused, only to bring them back. Group membership is resolved by the
server's scoped manifests and changes, including members first created on another device.

Per-item engine records use `abele-sync-item-connections-v1` separately from the legacy
registry, including file selectors. Each has its own device-secret reference and ledger;
the grouping records their local record IDs. The selected item record uses the separate
`abele-sync-item-selection-v1` key, preserving the legacy registry's selection for a downgrade.
A downgrade ignores the new keys and can still read the original registry. Departure
baselines are retained in the item ledger at the `plugin:retained-share-copies-v1:` metadata
prefix, after their active entries leave the feed. Explicit copy removal compares current
bytes with those baselines and preserves edited or otherwise covered files. It never sends
server deletes.

An explicitly confirmed item deletion retains its retry identity under
`abele-sync-item-delete:<token-id>:<item-id>` in device-local storage. Retrying the same
deletion reuses that identity rather than creating another server operation.

Node delegation records retain the owner's permission mode in the exact create request and
the node's effective tool-permission snapshot with the child and latest status. Missing
snapshots on older nodes remain unknown. Refusals retain their status reason; they never
authorize changing the owner's agent settings.
An exact create retry is refused if its retained bypass is no longer authorized by the
current owner mode; changing the retained mode requires a new task key. Stricter retained
requests remain exact retries even if the owner subsequently allows bypass.
Explicit session choices are stored in vault-scoped device-local IndexedDB under `abele-node-session-owner-mode:` plus
the JSON pair of node and session IDs. For device-side Obsidian tool execution, this choice
(or confirm-all when absent or unreadable) is bounded by the stricter node-reported mode;
node-reported bypass alone never grants device-side bypass.
Node-agent definitions retain whether the owner explicitly chose their permission default;
otherwise delegation inherits its parent's effective mode. Delegation captures the stricter
parent/developer mode at creation, as ordinary delegation does. New node chats receive the
agent default once; subsequent sends use the node's persisted session choice, including
choices made from another device, without reapplying the agent default.

The node panel keeps comparison-base refs per worktree in its device-local presentation
snapshot. These choices survive panel reloads and do not grant chat access or change Git.

Connection trust is an optional, default-off `trusted` flag in the device-local
`abele-sync-connections-v2` registry. Only the connection window changes it; settings
tools and transfers do not expose it. Trusted connections automatically approve incoming
executable reviews and linked private attachment questions. Scope, size limits, server
refusals and held-delete reviews still apply. Automatic actions appear in the connection log.

Stopped local chat turns retain a visible system message in their transcript. Approved tool
rows retain the arguments actually executed, including content edited during approval.

Push recovery stores `push-publication:<idempotency-key>` in device-local ledger metadata.
Its prepared phase is saved atomically with the push journal before uploads. Before submitting,
sync freshly confirms each deletion's path is absent and saves the exact submitted operations.
Returned commit receipts stay there until their ledger verdict and journal cleanup commit.
A restored file cancels an unsent deletion. If an uncertain submitted deletion's path is
restored, sync atomically retires the immutable request into `reconciliation-journal:<key>`
and its publication evidence into `reconciliation-publication:<key>`, then reconciles current
server and disk state. It never resubmits that destructive request to discover its outcome.
The reconciliation status and connection log explain the retirement; ordinary sync can
continue. Legacy journals without publication metadata are treated as uncertain. Absence
confirmation on the host reads the physical disk, bypassing its index and inventory caches.
These records do not travel in settings.

A provably unsubmitted create deleted locally can be retired from a mixed recovery
journal only after complete physical inventories, before and after server probes,
find no surviving copy, including hidden, ignored and private files. The original
request is preserved as `superseded-create-journal:<key>` in device-local metadata.
An incomplete inventory or uncertain submission keeps the original journal and stops
for manual recovery; pruning a create never authorizes the remaining deletions.

Retiring a destructive journal also records `restored-delete-protection:<file-id>` for
each restored local file, atomically with retirement. This snapshot binds protection to
the file's tracked version even when restored bytes and timestamps match its old baseline.
On receiving that version's server tombstone, Keep is automatic: one transaction records the
tombstone, retires the old tracked identity and clears the protection without removing local
bytes. Ordinary scanning then uploads the restored file as a new create, even with unchanged
bytes and timestamps. A crash before upload leaves an untracked local file that the next scan
uploads normally. Other destructive changes remain held until their authority is resolved;
the connection log explains them. A later acknowledged version ends the old protection.
If the local path is physically absent, ordinary deletion settlement can retire the snapshot.

Device-local sync scan fingerprints distinguish verified installations from ordinary scan
hints. Installation receipts retain the native identity, size, modification/creation times,
content-change revision and verified hash in the host IndexedDB store. Fresh watcher checks
and pull adoption may reuse only receipts still matching the live file; mutations invalidate
them before effects. Receipts are not permission to overwrite or delete files.
Ordinary native hashes may also retain a content-change revision captured unchanged
across the physical read. After upload acceptance, that revision, live identity and
mutation clocks can prove the current hash without another content read. Index hints
alone cannot certify acceptance, and recovery continues to require fresh physical proofs.

The connection ledger keeps server size refusals under `plugin:size-refusal:` plus the
encoded path. Each records the server/generation context, current limit, source size,
modification/creation times and hash. An unchanged over-limit file remains visibly refused
without repeating upload negotiation, including after a restart. A changed source or server
policy invalidates that reuse; transient refusals and quota/access errors keep their normal
retry rules. Neither cache travels through settings transfer.

## Executable review and attachment consent

`abele-sync-reviews-<device-local-vault-id>` is a separate device-only IndexedDB
writer using the retained store format. It must never share a server-space name
or an engine's pending metadata overlay. Initial open persists `device-review-identity-v1`
before exposing review ports; automatic reconnect verifies that durable identity without
reinitializing it. `token-executable-review-v1` stores
immutable code candidates: connection snapshot, file/version, operation and
paths, exact bytes/hash, original mtime, receipt time and review/apply status.
An explicit approval is saved immediately as `queued`, independently of connection
startup, pause, reachability or the engine lock. Installation consumes that durable
decision when a runtime is available. A blocked pull read may yield for installation;
issued writes settle first, then downloading resumes. Failed installations retain
the queued decision for retry; only successful installation changes it to `approved`.
Only explicitly selected IDs are approved; interrupted application retains the
same candidate. Later versions stay pending and active files are unchanged by
staging or rejection. Answered receipts remain stored for delivery deduplication.
Disconnect retires that connection's code candidates after its runtime stops. Review
refresh also removes candidates whose connection no longer exists; reconnecting stages
fresh candidates under the new connection rather than transferring old approvals.

`token-attachment-consent-v1` stores observed note references, received provenance,
questions and allow/deny decisions by connection plus stable **local** file ID.
Only an actual note-open creates questions. Received content from another
connection grants no publication consent. A decision follows edits/rename of
that identity, while a replacement at the same path has a new identity. Neither
document enters settings, synced secrets or settings transfer. Screens and core
runtime integration consume these ports separately; no UI or engine is started
by the metadata adapter.

The native Sync settings now read `abele-sync-connections-v2`. Connecting validates the
token with the server before adding a record; interrupted keychain provisioning reuses the
same pending binding. Disconnect stops that connection, verifies removal of its local
credential, then forgets its metadata without touching files or other connections. It does
not revoke a server token. `abele-sync-token-state:last-sync` stores only the last successful
sync time in the connection's device-local state. Progress, errors and conflict paths are
runtime state supplied by the core adapter, never synced settings.

Folder connections pin their initial local folder in the device-local registry's
`localRoot`. An existing connection pins its current scope path on first start.
A server rename stops exchange with the old and new paths shown; local files stay
in place and disconnect remains available. Server paths are validated before local
handling, and filesystem operations reject paths outside the pinned folder.
Folder discovery starts at that root and preserves foreign directory identities and
pending removals without processing them. Noncanonical incoming Unicode spellings
are rejected before local access. Host-resolved physical Unicode spelling is retained
inside the exact local root; canonical wire paths use retained file identities for
local placement and never authorize a Unicode root sibling. A folder connection stops if shared write recovery
requires touching another root, keeping the recovery records and local bytes.

Write-journal and retained-backup records carry a device-local connection owner.
Each connection's startup, enrollment, departure, and recovery select only its own
records. Other owners' and legacy unowned records remain intact for their owner or
local recovery; they never authorize this connection to read or change those files.

Folder connection startup, projection inspection, recovery, and native/adapter file
access share the same root boundary. Private placement downloads, write staging, and
recovery copies use a device-local `.abele-sync/connections/<connection-id>/` namespace.
Mobile capability probes use that same owned staging area. Abandoned owned inbox
downloads are discarded on restart, including journal entries whose temporary file
was never created or was already removed. Another connection's uncommitted inbox
downloads and legacy inbox stages remain untouched and do not block startup. Folder connections
honor the vault-root ignore file through an exact-path, read-only control-file
exception. This file is never listed, uploaded, or synchronized by a folder
connection; the exception permits no configuration-directory walk.

Non-root folder connections persist their initial device-local placement in `localRoot`,
including records migrated when their runtime starts. Server scope paths never redirect
local discovery. A server rename stops the connection and keeps local bytes, showing both
names. The explicit same-local-folder action records `serverRoot` and projects wire paths
onto the unchanged saved namespace; it never migrates existing baselines or moves local files.
A new manifest is required after confirmation, so the historical rename is never replayed
as local moves or server deletes. Disconnect remains available.
Incoming folder paths are validated before placement or review, and filesystem translations
refuse paths outside the connection boundary.

File and group scopes narrowed from a relocated folder retain its device-local prefix
mapping in `scopePlacement` (`server`, `local`). Group members under that prefix use
the same mapping. Enrollment, reconnect and restart preserve it; the engine ledger
continues to use server paths. Local files at the unmapped server prefix are outside
that connection and cannot be published by it.

`abele-sync-device-review-id-v1` is a verified device-local UUID for the review database.
Incoming-code review selects the exact displayed candidate ID; later candidates remain
pending. Only workspace file-open events ask the attachment-consent port to resolve stable
local identities. Closing a question defers it; allow/deny goes through that connection's
resolver and durable decision store. Camera/photo QR input reuses the settings-transfer
decoder; it populates the token field and still requires pressing Connect.

Token issuance and revocation use v2 directly. Issued token text is held only while its
dialog is open; it is never saved into settings, transfer, the registry or the sync log.
Each token connection uses the production v2 runtime. Root, folder and group connections use the same engine. Group attachment publication is explicit and follows the connection’s saved consent. No legacy engine is started.

Agent settings tools expose device-only token preferences as `sync.connections.<local-id>.address` and `.paused`. Only an unprovisioned record may change address; a live token never moves to a different endpoint. Credentials, ledger identity and internal state are not exposed. Writes reconcile the token host and report startup failure beside the saved value.

Explicit token-host eviction and hydration use the existing journalled external-file store.
Activation proofs and external-file journals stay in the device-local ledger and local storage.
All connections share the intentional-absence view; reference files are never uploaded as content.
Hydration may use another live token only after verifying that token’s own file/version identity
and the exact retained bytes. Downloads happen outside path leases; installation and removal
use the shared path coordinator. Eviction preserves unfinished per-destination edits before
removing local bytes. Disconnect materializes offloaded files and verifies retained evidence.
The local consent identity survives an acknowledged hydration, while an unrelated replacement
at the same path receives no inherited permission.

`plugin:token-asset-outbox` in each device-only ledger retains immutable approved attachment
content, path, original mtime, source identity and request key. Streaming entries store an
owned staging-file locator and size instead of a numeric byte array; older entries remain
readable. Unknown responses retry the same
request; known rejected items remain held while unrelated files and receiving continue.
Sync now retries a known refusal with a new key and its retained bytes. A matching receipt,
baseline adoption and queue removal commit together; a newer received baseline is never
downgraded by a late receipt. Settled/rejected receipt metadata remains device-only too.
Accepted publication also retains the stable local file identity and server file identity in
that ledger. Group attachment renames follow this recorded identity; replacements at the same
path do not acquire consent, and scope departures remove the rename eligibility.

The device-local `abele-sync-writes` host journal also owns resumable chunk stages in the plugin's
`sync-staging` directory under the vault configuration directory. Temporary publication files,
swap backups, external incoming files and capability probes use this private directory rather
than user content folders. It is excluded from sync inventory; folder cleanup still checks all
entries in user folders, including hidden files. A streaming entry records mtime, the expected previous content identity (or
absence), and the sealed replacement identity. Partial stages survive recovery without
publication; append resumes from the actual disk length, and seal verifies the full digest.
Each journal transition commits to the host database before its corresponding file effect.
Installed evidence is retained until the ordinary ledger commits its matching content identity;
startup also retires already-acknowledged evidence after an interrupted cleanup.
Publication still uses the write journal and the local-save fence or backup swap. A stage
with an unresolved backup remains an installation blocker. Sealed retained sources are
separate from unfinished publication, and are verified again before use.

Each token ledger persists the server restore generation, content reconciliation phase and
reason, missing-file evidence, and the rolling content-sweep cursor. Normal sweeps rehash up
to 16 tracked files and 16 MiB per cycle (one oversized file can advance alone); metadata-only
inspection does not advance that cursor. Reconciliation performs a full selected rehash once
and routes outgoing deletes to the existing held-deletes review, including single deletes.
Content revalidation bypasses scan caches and process-local write receipts. Ordinary scans on
hosts with file identity persist completed hashes in the device-local host database, keyed by
physical path. Each record pairs the hash with the file object identity, size, modification
time and creation/change time. Matching current identity and stats permit reuse after an
interrupted upload or plugin reload, including files without a committed server head. A changed
object or stat triggers a new hash; interrupted/inconsistent reads create no record. These
records are observations, independent of SDK transactions and publication acknowledgements.
The connection's not-synced list is a metadata projection of file retry schedules, incoming
held/refused obligations, directory refusals, held deletions and held publication work. Device-local
`not-synced-v1` preserves first-seen dates; `not-synced-outgoing:` retains push refusals until their
publication succeeds, and `not-synced-collisions` records unresolved path collisions. These records
never acknowledge installation or authorize publication. The UI reads a cached projection; a
metadata read failure is shown explicitly. Resolving an obligation removes its row automatically.
A row whose server answer only defers the file (no space or a rate limit) is kept as `waiting`:
it is shown and counted as waiting, apart from the refusals that are reported as not synced.
Their keys use the vault's normalized path policy; unchanged older path spellings migrate
lazily without content reads. Sync invalidates affected records durably
before adapter/native writes, moves or removals, including recovery, and prevents overlapping
hashes from recreating them during that mutation. Overlapping mutations reuse only an already
committed covering invalidation; a pending or aborted invalidation never permits a write to
start. An uncovered caller commits its own invalidation first. These scan hints never replace fresh byte
verification when the legacy write/move/delete bridge establishes its conflict base. Explicit
identity-bearing conditional operations retain their paired-identity contract.
Generation retirement clears the adapter's live receipts, including those shared by another
filesystem instance. Ordinary pull verification
can still use a live incremental receipt on append-only hosts. Fresh non-upload reads retain the
50 MiB whole-file fallback ceiling; larger files require bounded readers. Uploads alone may use
the explicit 200 MiB whole-file ceiling. A persisted digest
never substitutes for current bytes during explicit verification or placement.
Incoming name refusals retain their exact file/version or directory event and sequence in the
ledger before advancing the feed cursor. Windows and Android apply local name admission; other
platforms keep the wire naming policy. A selected-path retry resets only the selected retry
eligibility, preserving incoming ownership and unrelated schedules. Directory refusal records
may include `incomingSeq` and a `host` marker; older SDKs with strict metadata parsing cannot
safely read those newer records.

Startup external recovery inspects exact paths named by pending recovery operations. Ordinary
files are recognized lazily by the representation guards before scanning, upload reads or
writes; copied projection markers remain held. Cached inspection metadata may seed startup
inventory hints, but carries no directory-absence proof. Explicit lifecycle operations retain
their full evidence inspection.
Advisory inspection records load lazily during representation classification, with cooperative
validation. Native installation fingerprints may also retain a content-change revision
alongside object identity, timestamps and hash. Delayed index notifications do not discard
that proof; every reuse checks the native change revision, and observed mutations retire it.

Before startup recovery or publication, the host handshakes the server generation. A changed
generation archives old publication authority under `retired-host-generation:` in the ledger,
alongside the core's `retired-generation:` evidence. Local write intents are archived before
being marked with `retiredGeneration`; their temporary files and backups remain protected and
are never replayed or swept. Possible local restores likewise retain write evidence under
`reconciliation-host-writes:`. External-file documents from a retired generation remain intact
and archived; those connections stop with the existing recovery status pending reconciliation
of their retained external records. Neither restore path discards local files or resets the
ledger on an ordinary plugin upgrade.

Streaming pulls of at most one transfer chunk retain verified bytes in memory before acquiring
placement paths, without an extra private source stage. New one-chunk placements use the ordinary
atomic writer: one bounded write to a journal-owned temporary file, rename publication, then
retirement of the write intent. They do not create, append and seal a streaming target stage;
existing streaming recovery intents still follow their original stage recovery. Larger pulls retain a verified private
source stage when the host can read it; target publication reads that local source instead of
downloading the file again. The source stage is discarded after placement or a handled failure;
interrupted processes leave it under the same journal recovery rules as other private stages.
Hosts without bounded reads of large local files stream those versions directly from the server
to the durable target stage under the placement lease. Whole-file fallback limits are unchanged.

The iOS Capacitor adapter exposes whole-file `readBinary` (no offset), `appendBinary`,
`write`/`writeBinary`, `rename`, metadata and `getResourcePath`. Large incoming versions use
server HTTP Range requests of at most 1 MiB, sequentially appended to the target stage; there
is no whole-file receive fallback and no second download for local placement. SHA-256 is
updated incrementally after each acknowledged append. A process-local receipt binds that hash
to the stage's size and timestamps; sealing compares its digest with the version's expected
SHA-256 before publication. The sealed identity is journalled, but is not trusted as proof of
unchanged bytes after restart. Publication uses the live receipt, then transfers it across the
rename. Transfer memory stays proportional to a chunk, including native encoding overhead.

Local range readers are optional, independently probed capabilities: `getResourcePath` URLs
are tested with small WebView Range requests (exact 206 and Content-Range required); Capacitor
Filesystem `readFile` offset/length and `readFileInChunks` are also probed against small inputs.
When these readers are unavailable, upload reads alone use one adapter `readBinary` buffer with
an explicit 200 MiB hard ceiling (`MOBILE_WHOLE_READ_MAX`). Files above that ceiling are
refused before reading, with the requested size and limit in the error. This is a whole-file
read, not a bounded local stream. Outgoing multipart parts are independent copies of at most
1 MiB, so the bridge never receives the full backing buffer for a part. Closing the source
releases its buffer on success or failure. A resumed upload reads once again and skips parts
the server has acknowledged.

For large whole-read uploads, the scan hashes and publishes the content-addressed blob while
the same buffer is open. The ordinary engine still owns commits and path changes, and its
later blob check uses acknowledged uploads and a matching process-local size/mtime receipt
to avoid reopening the file, including revalidation scans and later cycles. A fully verified
received version may stand in for a reread the same way, but never for an upload: a scoped server
admits a new sha only against this principal's own upload and spends it on commit, so the blob
check skips the upload only for an own upload no commit has used yet (a rejected op keeps it; an
applied, merged or lost commit spends it). Server generation changes invalidate those upload
acknowledgements. Concurrent fingerprints of one path share
the same in-flight operation; no full buffer remains after it settles. This avoids retaining every scanned file in
memory until the upload phase. A server hit closes the buffer immediately. Scope and placement
proxies validate the path before this capability runs. Native/ranged hosts keep the ordinary
scan/upload flow. The default mobile selective size cap uses the same 200 MiB constant.
Non-upload readers, including book readers and unknown external-file verification, retain the
50 MiB whole-read guard. Successful uploads retain only their incremental hash and unchanged
file stamp for later offload verification; the upload buffer is released. A shared mobile large-file gate holds other large uploads and
hydration until that buffer has been dropped; closing or cancelling a queued hydration removes
its waiter. Offload preservation uses the same unchanged receipt when comparing destination
bases, without authorizing a whole read for edited or unknown files.

The exchange snapshot's `localReads` counters expose reads, delivered chunks, consumed bytes,
active sources, current/peak source-held buffers and maximum incoming backing-buffer size.
Ordinary files up to 50 MiB use the adapter directly and appear in the normal adapter-call
diagnostics; they do not increment the large-upload `wholeReads` counter.
For a whole-file read, one delivered chunk is the complete file. These counters measure
JavaScript-owned buffers; native/browser resident memory requires platform sampling.
The append-only large pull needs none of these local readers. If its process-local receipt is
lost, the matching pull intent restarts only its private stage from offset zero and downloads
one bounded stream anew. Recovery of an interrupted backup swap retains the backup without
hashing the installed target. Unknown large staging bytes still require bounded recovery;
the whole-read upload allowance does not authorize replay after an uncertain append.
External mobile fingerprints retain the hash with size/mtime; unchanged files reuse it,
including after reconciliation changes ctime. Changed large receipts refuse eviction and keep
the file local. A lost receipt requires a fresh authenticated read before eviction.
Custom providers without a streaming version API
also cannot receive large versions through their legacy whole-file API.

The bounded exchange diagnostics retain local adapter-call, journal-save, hash, atomic-write
and streaming-stage timings alongside network requests. These device-local timings expose the
work between range requests; they are not sync inventory and do not travel to the server.
Successful local-call debug output is grouped in batches of up to 64 events, with per-operation
counts, summed duration and maximum duration. Network and failed-operation logs remain
immediate. The exact last 64 events and first-sync operation counts remain synchronously
available in snapshots. Snapshots and first-sync completion flush partial batches; there is
no logging timer. This keeps console bridge round trips out of the per-read/stat/close loop
during initial local comparison, before any content request or download count can advance.

A pull intent can outlive the rename that published its stage. If the private stage is missing,
the matching intent downloads and verifies a new bounded stream. Uncertain installed bytes
are never acknowledged from metadata or a persisted digest: publication retains them as a
recoverable backup before installing the verified version. A local edit made after the previous
publication therefore survives too. Streaming journal entries mark this retention explicitly;
an interrupted recovery download can itself restart without reading those uncertain bytes.
The host records the allocated backup locator in the streaming journal before capturing an
uncertain destination. Capture only preserves bytes at that private locator; it never treats
their content as an acknowledged base. Recovery finishes that preservation before publishing.
Verified streaming stages are installed directly from their owned private source, without a
whole-file copy or read-back. Their restoration plans remain in the conditional intent's own
object directory even when the data source belongs to the streaming journal.
A still-private stage keeps its original expected base during recovery. Missing stage data
with a surviving host journal, or a native alias of the public file, marks publication as
uncertain; only that path retains the current destination before replacement. A new stage's
ownership callback runs before creation, and replacing a stage does not drop an earlier
installation receipt before the ledger acknowledges the publication.
The same recovery covers moves, case-only renames and older atomic-write intents without a
stage ID. Recreated source paths still obey the pending move's occupancy guards. An existing
private target stage can also resume by retaining an unverifiable installed destination;
recovery does not require hashing that destination first. Ordinary renames transfer live
incremental receipts to the new spelling; a case-folded alias resolves through the actual
directory entry, with an exact spelling taking precedence over an alias.

### Pull crash recovery matrix

`tests/integration/pullCrashLifecycle.test.ts` executes every cell below through both
`applyStaged()` → `pullRun.take()` and `recoverPendingPullWrites()`. Before an intent exists,
startup recovery does nothing and the next ordinary pull supplies the change. The fixtures
use multi-chunk versions, a case-insensitive disk, fresh adapter identities after each crash,
and independently saved destination edits, including rewrites with unchanged size and mtime.
An additional matrix runs every published-window cell with a one-chunk, stage-less intent
and an edit that grows beyond one chunk. No recovery calls `place()` without prior adoption.

Outcomes:

- **N**: ordinary pull; no earlier intent authorizes overwriting an independent destination.
- **H**: hold, preserving files and any pending intent/stage. Startup reports recovery required
  when a pending move has both a distinct source and an independently occupied destination.
- **P**: ordinary pull holds; startup preserves the occupied distinct source as an independent
  local file when the destination is absent. In one ledger transaction it relocates only the
  old association to the absent destination and rewrites the intent's base with no move source.
  It then verifies and installs the immutable version there. The ordinary scan uploads the
  independent source under a new file identity. No source bytes are moved, read or overwritten
  by recovery. The ledger retains the original file ID throughout, so another interruption
  discovers and finishes the rewritten intent instead of losing it.
- **R**: finish the exact intent's immutable version, then commit the ledger. Bounded readers
  authenticate and resume the private stage; an append-only host resets only that stage and
  downloads one bounded stream. Before publishing, recovery performs the pending move,
  including the exact case-only spelling. Any displaced destination or moved source is kept
  as a recoverable backup on either host; the intent never authenticates those local bytes.
- **A**: adopt only after authenticating installed bytes and checking source absence/occupancy.
  No publication is needed. If the intent still owns a private stage, use **R** instead so
  adoption cannot orphan that stage. A case-only move cannot rely on source absence through a folded
  alias, so it takes **R** and verifies the requested spelling instead.
- **S**: the ledger already contains this version. Retire its stale intent, if any, without
  downloading or writing; a subsequent local edit remains available to the ordinary scan.

“Complete, before move” is after sealing but before the before-publication callback.
“Complete, after move” is after that callback but before stage publication; for creates and
replacements those two windows coincide. “Published” is after stage publication and before
the ledger transaction. “Edited” means independently saved bytes at the destination, not a
change to the private download stage. Corrupt stage and network bytes are tested separately:
bounded readers reject a corrupted retained stage; append-only recovery discards only its
private bytes and verifies a fresh stream. Neither publishes bytes that fail the version hash.

| Crash window                                                      | Operation      | Bounded, unchanged | Bounded, edited | Append-only, unchanged | Append-only, edited |
| ----------------------------------------------------------------- | -------------- | ------------------ | --------------- | ---------------------- | ------------------- |
| Before stage/intent                                               | New            | N                  | H               | N                      | H                   |
| Before stage/intent                                               | Replace        | N                  | H               | H¹                     | H                   |
| Before stage/intent                                               | Move           | N                  | H               | H¹                     | H                   |
| Before stage/intent                                               | Case-only move | N                  | H               | H¹                     | H                   |
| Partial stage                                                     | New            | R                  | R               | R                      | R                   |
| Partial stage                                                     | Replace        | R                  | R               | R                      | R                   |
| Partial stage                                                     | Move           | P                  | H               | P                      | H                   |
| Partial stage                                                     | Case-only move | R                  | R               | R                      | R                   |
| Complete, before move                                             | New            | R                  | R               | R                      | R                   |
| Complete, before move                                             | Replace        | R                  | R               | R                      | R                   |
| Complete, before move                                             | Move           | P                  | H               | P                      | H                   |
| Complete, before move                                             | Case-only move | R                  | R               | R                      | R                   |
| Complete, after move                                              | New            | R                  | R               | R                      | R                   |
| Complete, after move                                              | Replace        | R                  | R               | R                      | R                   |
| Complete, after move                                              | Move           | R                  | R               | R                      | R                   |
| Complete, after move                                              | Case-only move | R                  | R               | R                      | R                   |
| Published, before ledger                                          | New            | A                  | R               | R²                     | R                   |
| Published, before ledger                                          | Replace        | A                  | R               | R²                     | R                   |
| Published, before ledger                                          | Move           | A                  | R               | R²                     | R                   |
| Published move, destination deleted and distinct source recreated | Move           | P                  | P               | P                      | P                   |
| Published, before ledger                                          | Case-only move | R                  | R               | R                      | R                   |
| Ledger committed                                                  | New            | S                  | S               | S                      | S                   |
| Ledger committed                                                  | Replace        | S                  | S               | S                      | S                   |
| Ledger committed                                                  | Move           | S                  | S               | S                      | S                   |
| Ledger committed                                                  | Case-only move | S                  | S               | S                      | S                   |

¹ With no durable intent and no bounded local reader, a multi-chunk existing file cannot be
authenticated. Preserve it. One-chunk files can use the same **N** path as a bounded host.
² A one-chunk installed version can instead be authenticated within the chunk budget and
take **A**, including older intents without stage IDs. An adoption mismatch preserves that
intent on a streaming-capable host; startup then runs **R** rather than silently clearing it.
Without a streaming recovery client, unresolved intent recovery stops without mutation.

If a pending distinct move's source path exists after interruption, that path may have been
recreated. A private stage or matching bytes cannot prove it is still the original source.
The ordinary pull holds it even when the destination is absent; its log explains that the
source may have been recreated. Startup takes **P** only for an absent destination and an
exact matching intent/base. This includes partial and sealed stages before the move. An
occupied destination still holds; it cannot authorize source relocation or replacement.
The engine-level server test runs startup recovery followed by real pull/scan/push exchanges:
the local source keeps its path and bytes, the server version arrives at the destination,
unrelated files exchange in both directions, and the intent retires without a retry loop.
It also interrupts after the metadata separation and proves the next startup completes it.
The recreated-source row is tested separately through both entry points on both host shapes;
it applies regardless of the recreated file's bytes or the presence of its private stage.
Case-only source aliases and moves whose distinct source is already absent continue through
the corresponding earlier rows.

These outcomes require an exact version and unchanged pre-write ledger base. An unrelated
intent, another tracked occupant, or a recreated distinct move source never grants overwrite
authority. Path occupancy is rechecked immediately before the recovery move/publication;
failure retains recovery evidence and clears only the failed write's echo-suppression entry.

The one-chunk atomic fast path is limited by the old ledger size as well as the incoming size.
Large previous entries use streaming replacement; the ordinary atomic writer also refuses
to whole-read a multi-chunk old file if it appears after the decision. Pull verification and
stage publication use bounded local readers or live incremental receipts. When neither can
authenticate existing local content, the pull holds it rather than allocating a whole-file
buffer or guessing its identity.

Private placement source caches are journalled as disposable network sources. Recovery removes
their unfinished temp files and journal records, including older cache records identified by
the reserved placement-inbox target. A process-local reservation starts before the source's
journal entry is published and spans creation, reopening, download and consumption. Creation
failure releases it so a later recovery can reclaim an incomplete source. Retirement releases
it after normal use. Active sources are also excluded from generic temp-file sweeps;
ordinary target stages and retained local-edit copies are not disposable caches.

Local edit preservation records may likewise retain a sealed source locator and size, shared
by the destinations that still need that immutable edit. These source files and their journal
records are device-local recovery evidence, never ordinary sync inventory or server content
identities. Failed or cancelled transfers retain their stages until explicit discard or
successful publication; matching bytes alone do not retire an uncertain external operation.

Private sync staging files without an owning connection or publication journal are
moved into `sync-recovery` under the plugin configuration directory, never deleted as
disposable work. Reset preserves owned private copies there before deleting its ledgers.
Disconnect keeps unresolved operations and their quarantine at the original paths until
recovery settles them. It moves completed private copies there before releasing ownership;
the move keeps the inode, so late saves through open descriptors survive. A crash before the ledger update can
recognize the deterministic recovery destination and finish preparation without replaying
the old bytes. Reused names preserve the earlier copy under a unique suffix.

These recoverable copies are kept indefinitely, outside sync and projection inspection;
a persistent notice gives their directory, and every batch of newly preserved copies
notifies again, including partial batches interrupted by a failed move. Active stages and
pending publication backups remain protected by their existing journals. No cleanup removes uncertain user bytes.

Explicitly following a moved connection root updates the target labels of that connection’s settled preserved-copy records after the destination file set is verified. Recovery copies stay in its private area, other connections’ records stay unchanged, and no files are moved or restored by this metadata update. Unfinished installs or copies outside the owned private area keep Follow stopped. Following a server rename keeps these local target labels unchanged.

Follow matches absolute desktop backup paths against the adapter’s exact owned private recovery directory. Only settled evidence target labels change; archive paths and bytes remain unchanged. Foreign archives, sibling prefixes and traversal aliases remain refused.

Bounded local edit history captures use owned private outbox stage targets, while their history records retain the original file path and immutable source handle. They are retained sources rather than pending installs into that file, so following a moved root leaves those stages and bytes intact. Unfinished ordinary target installs still stop Follow.

Deleting a connection's server scope stores a device-local request UUID and, after confirmation,
the server receipt in that connection's state before disconnecting. An uncertain attempt stays
stopped across restart and retries the same request; it never removes local files. A server
`scope_deleted` refusal likewise persists a stopped marker until explicit disconnect.

The attempt is `abele-sync-token-state:server-delete`, and its `phase` says how far it got.
While it is `preparing`, nothing was sent: offloaded files are being brought back and other
connections checked, and after a restart, a resume or a disconnect the attempt is dropped and
the connection goes on. It becomes `sent` right before the request, after a last check of what
the deletion takes; from then on only the server's answer or a disconnect ends it, and a retry
repeats the same request without needing a key that still works. An attempt without a phase was
saved by an earlier version: it counts as unsent only when its ledger holds no departure proof,
which was always required before sending. The request carries no server revision, so a file
another device adds between the last check and the request is deleted too.

Everything a deletion saves or stops is settled in one place, by how it ended:

- Confirmed: copies the server no longer lists stay here alone, the rest sync again, the
  connection leaves. Narrower keys a device scope issued under it are dropped without a request
  when the managing key is over; the server ended them in the same step.
- Refused, or abandoned before it was sent: nothing was deleted, so every copy syncs again and
  every connection goes on. A refusal counts only for the first request; after an answer was
  lost, a later refusal does not prove that nothing was deleted.
- Unknown: the attempt stays `sent` and its connection stopped, and only the copies the deletion
  would take stay out of sync. A retry, a disconnect or a later server inventory settles them.

An interrupted settlement is finished by the next start.

A connection whose access ended can be disconnected although its ledger never received a
departure proof; its records and recovery evidence stay. One that only needs a new token still
refuses while a file of it exists only on the server. When the server deleted the folder, the
connection can leave at once, running or after a restart. A notice then lists its files that
could not be brought back, except those that the server lists for another connection here.

Deleting server items from an issued share drains issuer connections in the same server space.
Before the request, candidate paths are persisted in each connection's device-only
`abele-sync-token-state:local-only-pending` list under the existing deletion barrier. Once
that list is durable, the barrier can be cleared safely, including across restart. After confirmation,
a complete paged manifest releases surviving paths and moves deleted paths to
`abele-sync-token-state:local-only`; these stay excluded from both local
publication and incoming changes. Engines restart and sync other paths normally. The exclusion
survives plugin restart and also holds subsequent edits to the kept copy; it is not a conflict,
a new upload or a local deletion. Disconnecting the connection retires its device-only list.
Vault rename events transfer retained copies into device-wide identities under
`abele-sync-local-only-copies-v1`, preserving the identity through file and folder moves,
including moves into another shared folder. These identities survive disconnection and restart.
Edits remain local-only until a successful explicit share of that file, its containing folder,
or the vault releases the selected exclusion; unrelated shares leave it intact.
Before releasing exclusions, every connection is drained and its matching old synced ledger
identities are retired. A kept file returns as a new upload, never as an unchanged copy of a
deleted server identity. Failed retirement leaves the exclusion in place and resumes engines.
Rename destinations are fenced in memory before saving their identities. Failed writes or
readback verification retain that fence across later scans and refreshes; a later successful
save makes the moved identity durable. Re-sharing cannot release an unsaved rename fence.
Before engine construction or journal recovery, startup verifies that every persisted kept-copy
path still exists. A missing path may be an unrecorded move anywhere in the vault, so all
connections stop with a visible error rather than publish an unknown destination. Restoring the
known location allows retry. An existing host retries pending rename metadata before startup;
no content or basename guessing is used. If all identity writes fail, the new location cannot
survive process loss; safety then depends on the old persisted path being detectably missing.
Vault deletion events retire kept-copy identities and their path exclusions durably, including
children of a deleted folder. If this write fails, the connection window lists the missing path
and offers a confirmed “Forget this kept copy” action. It checks that the path is still absent,
retires only that path and its descendants, and retries stopped connections. Confirmation warns
that an unknown moved copy may sync at its new location; a later file at the forgotten path is
ordinary content. Missing destinations remain vault-wide blockers because their scope is unknown.
Deleting an issued item during an incomplete download records new kept-copy obligations only
for paths observed locally after its writers have stopped and drained. Server-only manifest
entries are not missing local copies. Earlier pending obligations remain protected; a failed
local inspection stops the deletion rather than guessing which copies exist.
Retirement checks the exact saved path against the vault index after the delete event: deleting
a case-distinct sibling or folder never retires an identity whose saved path still exists.
Before fencing, a pending publication batch touching retained paths is quarantined intact in
ledger metadata `local-only-publication-journal:<idempotencyKey>` before clearing its replay slot.
Startup and runtime journal reads enforce the same rule. Mixed batches are never split or
replayed with a different receipt key; normal scanning regenerates unrelated work.
Only the deleting device keeps its copies: other connected devices apply the server deletion.
The server retains deleted content in trash for 30 days.
Which deletion excluded which paths is in `abele-sync-token-state:deletion-fences`: per deletion
its key, the server file id of each path, the paths nothing else excluded before, and `sent` once
the request may have left. A fence without `sent` proves that the server was never asked. An
uncertain request retains only its own exclusions. They are settled by the server's inventory
when nothing waits for that request any more and ten minutes have passed since it was sent.
Exclusions saved by an earlier version, without a fence, are settled the same way, and so are
those of a paused connection, which stays paused: a path one connection excludes is excluded for all.
The hidden original of a connection narrowed on this device is settled like a paused one. For a
connection whose access ended, the inventory of another running connection to the same server space
settles the paths inside that one's folder; the others wait until it is disconnected.
`abele-sync-token-state:deletion-fences-released` counts paths given back to sync, by
whichever connection; a change makes each one read the whole server inventory again, since news
about them was passed over.
A copy may lie under the name its server file had before a move, which the connection's own
ledger knows. It is excluded by that name, and server news about the same file id is not applied
to it while it is excluded.
Item deletion cannot be replayed as whole-scope deletion. Whole-token deletion from Share access
uses the same protection. Deleting a connection itself still disconnects its revoked token while
protecting and resuming other connections to that server space. Explicit local-copy removal
keeps a file when another saved connection has unknown coverage, including offline group membership.

## Device-local external-file state foundation

Folder connections retain a device-local `rootIssue` in their connection registry when the
root is deleted or moved locally. Child events share that one stopped state; they do not
authorize server deletions. Explicit restore requests a fresh snapshot. Explicit follow
stores `localRoot` in the device-local connection registry. The server selector and ledger
paths stay unchanged; filesystem access maps those paths into the selected local folder.
This placement survives reconnects and does not travel with a sharing token. Legacy unresolved
server-move evidence at `plugin:scope-root-follow` keeps recovery stopped rather than being
replayed or discarded.

Device-local placement changes refuse overlap with another connection's effective reserved
root. Explicitly connecting overlapping scopes and restoring them remain supported. A stopped folder continues tracking later
moves. Follow scans the destination independently of the watcher: it requires exactly the
known file and folder set, with no extra or missing entries. Known files may contain edits.
A retained, validated offload sidecar counts as its known file; its recorded identity, version,
hash and binding must agree. An invalid sidecar is an unknown entry. Refusal keeps sync stopped
and reports counts of extra or missing entries, including after restart.
External-file state and server receipts retain canonical paths too; their filesystem effects,
reservations and local UI paths pass through the same placement mapping.

The sync ledger reserves a schema-1 external-file document at `plugin:external-files` in its
IndexedDB `meta` store. The SQLite adapter uses `daemon:external-files` in the existing CLI
ledger. The ledger can now classify existing external records during ordinary personal and scoped
sync. Native file/folder/selection actions and commands expose confirmed offload, pin toggling and
download without opening. Per-connection device-local rules store folder, extensions, minimum
bytes and unopened-day filters under a separate local-storage key; applying always requires a
fresh file-list preview and confirmation. Last-opened timestamps are device-local too; unknown
ages are excluded from age rules. No background policy runs.
Device pin intentions also live in a separate local-storage inventory, survive connection
pauses/replacement and follow ordinary file/folder renames.
The device-local `abele-sync-ordinary-retained-v1` inventory records the size and SHA of
unchanged, completed-operation evidence moved into private retention. Unknown or changed copies
remain visible in the connection activity log and attention badge; background retention never
opens a Notice. Retention never deletes these bytes.
Shared connections include child-item activity in the visible parent log and attention badge.
The per-connection `abele-sync-token-state:startup-stop` field retains the reason a startup was
paused because the complete index showed most comparable local files missing. Only index-visible ledger
paths count: the config directory, hidden paths, private storage and excluded folders are omitted
from both populations. With at least 100 comparable ledger entries, fewer than 10% as many visible
files stops exchange before recovery and engine start. Smaller comparable populations are not judged.
Folder ledger paths and server exclusions are mapped to their local placement before comparison
with the host index and configuration directory; unrelated server exclusions do not affect local names.
Exclusions use NFC with trailing slashes removed, matching the SDK's folder selectors; empty
selectors are ignored. If the safety comparison cannot judge, it logs the failure and continues
without imposing a safety stop. Explicit Resume approval is consumed before attempting comparison.
This count uses the host's in-memory file index after layout readiness; it never walks the
filesystem or reads file contents. Startup waits for readiness instead of inspecting a partial index.
For group connections, only distinct ledger member paths count, including their offload
placeholders; unrelated files elsewhere in the vault cannot satisfy this check.
An explicit Resume clears the stop and authorizes one start in the current session. That
authorization is not persisted; another restart checks the local files again.
An owned or shared-item safety stop has its own reason and Resume instruction, shown ahead of
ordinary pause and stale progress with the action-required indicator, even when every item is paused.
Reader, gallery, canvas and agent
content reads can hydrate absent originals; listings show original paths, size and offloaded
state. Offloaded paths open an information card, and reading/live-preview embeds show a
local image preview or file row. Only explicit download actions fetch an embed's content;
rendering and hydration do not rewrite the note.
The `abele-external-previews-v1` app-local cache holds at most 128 JPEG data URLs, each
at most 56 KiB encoded and 512 pixels on the long side. The optional projection `preview`
field references a cache entry by SHA-256; `offloadedAt` records the local offload time.
Previews are never separate vault files or sync inputs. Missing previews fall back to a row.
Local attachment consent identities (`abele-token-local-files-v1`) live in the host IndexedDB
store, migrated from app-local storage. Eviction and hydration commit identity updates before
reporting completion, so a refused localStorage write does not block attachment offloading.
After migration commits, the old localStorage identity copy is cleared and is not recreated.
Retired credential cleanup references also live in host IndexedDB, committed before old access
metadata or credentials are removed; cleanup resumes there after an interrupted startup.

Records bind to the local ledger, normalized endpoint, vault, personal/scoped mode, principal,
grant, connection generation and credential association. They separate local representation
(`hydrated`, `remote-only`, `pending-download`), availability (`active`, `deleted`, `detached`,
`unavailable`), pin and device preference from existing selective-sync participation. Server
heads remain in the ordinary personal/scoped ledger. Earlier proven local bases, retained
artifact references and revision-checked operation phases are device-local recovery data;
they do not travel in settings, manifests, transfers, server device records or projection JSON.

On storage without bounded local reads, streamed receipt and hydration hash acknowledged
append chunks and check the resulting size before publication. Their write identities and
streaming file stamps remain in process memory, never in the ledger or journal. Changed stamps,
uncertain writes or a process restart invalidate that evidence: existing bytes then require
ordinary verification. Without bounded reads, unknown local files above 50 MiB refuse
non-upload whole-file reads while retaining the original and any recovery artifacts. Unknown large staging
bytes still refuse bounded-only recovery above 50 MiB. This
read fallback does not cap streamed receipt or hydration; selective-download limits still apply.

On hosts with stable file identity, `paired-file:<path>` ledger metadata binds a verified
hash to the file object, size and modification time. Matching pairs avoid content reads
on an ordinary synced restart. Changed objects or metadata require verification; explicit
content reconciliation still reads bytes. These records are local evidence, not server data.
Ordinary scanning can also use the host's cached raw-byte SHA-256 when its size and
modification time match a current disk stat. Missing or stale cache evidence falls back to
content verification. Startup uses indexed file metadata and a bulk ledger snapshot; an
unready or inconsistent index falls back to disk membership without treating index absence
as deletion. Inventory work yields to the host between bounded groups of paths.
The local IndexedDB ledger keeps a separate indexed spelling inventory alongside its
entries. Its upgrade preserves existing entries, metadata and recovery ownership;
unknown name policies retain a complete conservative lookup. Native first pulls install
at most 64 fresh destinations and 16 MiB per cohort; a larger file has its own cohort.
Independent host intents own private download files before creation. Each complete
inode is flushed before exclusive publication;
public directories are flushed before the cohort's single entry-ledger commit. Private aliases
retire only after committed cleanup acknowledges them; their directory is flushed once after
the cohort retires. Cleanup metadata joins the next cohort commit, with one final cleanup
commit at a page boundary. An interruption retains complete public
files and private recovery evidence; it never publishes a partial download. Verified complete
server-only caches can resume without downloading again. Replacements, moves, deletions and
user-data recovery intents keep their ordinary publication path.
Without ranged reads or identity, a streamed move installs the server version and retains
the unverified source through the same owned, ready-marked conditional capture as replacement.
The ledger advances only after the destination is installed; interruption preserves the intent.

Native unfenced publication retains displaced inodes in a device-local recovery directory
beside the vault, outside its indexed tree. The preserved-copy journal stores their absolute
local locators. Exclusive hard links keep late writes through existing handles recoverable;
publication removes the vault alias. Interrupted archival retries the deterministic locator
and checks inode identity before unlinking an alias. These locators never travel with settings
or sync. A recently published path continues to use disk metadata until the asynchronous
Obsidian index agrees, so a stale row cannot become an apparent local edit or deleted-file echo.

Conditional publication records intent before capture. Verified displaced bases move into
device-local `trash/<id>/victim` retention without unlinking the captured inode at settlement.
The `retained/<id>.json` pointer carries the original intent and retention timestamp.
Idle maintenance keeps these copies for seven days,
with a 512 MiB target per connection (payload plus 16 KiB charged metadata per record).
Above the target it retires the oldest unchanged copies first; a new capture remains until
a later maintenance pass. No quota eviction happens before a minimum age of 24 hours;
the target is soft and excess usage is logged. Changed victims become visible recovered copies, never quota
deletions. Legacy records without capture proof and unresolved reviews remain preserved.
A vault-local IndexedDB index atomically updates ordered retention rows and one summary
(count, charged bytes, earliest seven-day expiry). Startup reads only that summary, never
the retained ledger. Idle maintenance processes at most one victim per tick, and only when
expiry or the byte target requires it. Legacy filesystem pointers are imported lazily,
eight records per tick after a directory listing; new indexed records need no such walk.
Imported records start a fresh retention age because old pointers do not prove the time
capture completed. This may preserve legacy copies longer than seven days.
Pause, a new exchange, offline state and shutdown cancel scheduled work; shutdown drains
the current tick. A retained victim first moves to a private `dying` name, then receives
a fresh content/size/mtime/ctime check. Native retirement uses change time, not the vault
API's creation time. Changed bytes become a recovered copy; unchanged bytes may unlink.
Final reclamation after the retention window is a deliberate final delete, like emptying
a trash. Accepted limitation: descriptor held across retention window. Writes through an
external descriptor kept open across the 24-hour-or-longer minimum age are outside the
preservation guarantee, including writes after the final check and before unlink. There
is no claim of an atomic compare-and-unlink syscall.
A retained folder's `ready` marker certifies its completed durable handoff, so later maintenance
does not repeat destination fsyncs for settled copies.
Mismatches are restored without replacing an occupied name, using a visible conflict
copy when necessary. Retained reviews survive restart and prevent disconnect until resolved.
Native buffered-write receipt reviews are settled on startup by restoring the captured
local inode (or a visible conflict copy if its name is occupied). The complete owned object,
including incoming bytes, allocation, original intent and restoration plans, moves to
`conditional/recovered/<archive-id>`. A `retiring/<receipt>.json` record with `reviewArchive`
durably owns this handoff until the move and pointer cleanup finish; restart resumes it.
These archives are preserved indefinitely, outside automatic retention eviction. Their
incoming payload has no durable seal and is never certified as an installed file or blindly
published. The SDK can retry from server state after recovery.
An operation cut between publishing its file and recording that is finished, not undone: the
published object (or, without object identity, a consumed source plus the exact `incoming`
bytes) proves it, and the displaced file goes to the usual retention. Bytes a receipt was
receiving, and private metadata, are never shown as visible recovered files after a restart;
they stay private, because the server or the next write supplies them again.
A buffered move intent without a stage or a receipt had not moved its source; if that source
still has the ledger's size and time, the intent is withdrawn and the change received again.
After that recovery a starting or leaving connection retires what interrupted operations left
and nothing will come back for. A finished write whose receipt the ledger still names
(any `pull-` metadata row) waits for the next exchange; one it no longer names is retired like
any settled receipt, its displaced file kept under the retention policy. An operation that
never took a file loses only its own records. Anything else that still holds bytes moves whole
to `conditional/recovered/<archive-id>` through the same `retiring` handoff. Unreadable
evidence stays in place. None of this keeps a connection from starting; leaving still
requires every operation to be settled.
Absence-only buffered writes use an owned installation-journal record with `conditionalReceipt`,
`target`, `temp` and `replacementSha`; native receipt proof retains the installed inode reference
until ledger completion. The record and private data are discarded only on explicit receipt
retirement. Legacy buffered writes without an SDK receipt retain their intent until the
committed ledger acknowledges them, using the existing publication evidence without an
extra installed marker. Recovery preserves anonymous installation intents even when a
native temporary hard link still exists. It may durably remove that alias only after
confirming that it and the public path are the same inode; equal bytes are insufficient.
The journal survives alias cleanup until a matching committed ledger row acknowledges
publication. If that row already exists, the same recovery pass rechecks only the targets
whose aliases it just settled. No additional installed-marker write is required.
Mobile publication uses a checked tier: fresh content must match the expected
hash and size, pending host saves drain, and the file's size/mtime must remain unchanged
across that decision. An adapter path gate serializes in-process saves, directory mutations
and both paths of a move from the final check through capture, publication or restoration.
Fresh public content hashing and pending-save drainage happen before taking that gate.
After capture, the private victim is hashed again against the expected base before any
publication or retirement; same-size, same-mtime edits are restored and refused.
A replaced victim above 8 MiB is hashed after the gate instead, once the new file is in place:
under the gate only its size and mtime are compared, since hashing it there would leave its path empty meanwhile.
Bytes that then differ from the expected base return as a visible conflict copy beside the new file.
A host that cannot read files in chunks retains such a victim unverified when its size and mtime match.
Sync-owned adapter mutations use functions captured beneath the gate, including when
a later third-party wrapper forwards to the gated public method. There is no ambient bypass flag.
A checked lease ends when a save has waited behind it for two seconds, or when none of its
own steps has answered for two seconds. Slow steps that keep answering do not end it while
nothing waits, and time when the whole app was suspended is not counted. Expiry logs a bug,
releases queued user saves and refuses the sync operation; its active journal and any captured bytes remain for recovery.
The host API cannot cancel an already-issued adapter syscall. Late acknowledgements cannot
resume the revoked operation or authorize journal retirement.
Displaced files are quarantined before replacement or removal. Incoming bytes are written
to an owned private staging name, then renamed into the public path without overwriting
an existing destination. A refused publication keeps the local occupant and surfaces the
incoming bytes as a journalled recovered copy. Checked intent records carry
an `incoming` size and SHA-256 for buffered payloads before writing them. Recovery checks
that identity before exposing incoming bytes; a failed partial payload stays privately
owned for review and never becomes a visible recovered file. Checked intent records carry
an independent `data-restored` marker after acknowledged conflict-copy publication;
settled receipt cleanup removes that marker without touching the visible copy. They carry
`checked: true`, use no allocation sentinel, and cannot certify installation identity after
restart. Uncertain writes retain evidence; settled victims use the same retention policy.
When bounded verification of an existing target is unavailable, replacement may capture
it by rename and retain it before publishing incoming bytes without overwriting. Its intent
records `unverifiedVictim: true`: this authorizes retention of the owned capture, never
content equality, move adoption or immediate deletion. Interrupted private downloads use
the same preservation path rather than reading the whole existing target.
Buffered mobile creates use the installation journal's private `temp`; replacements use
the conditional object's `data` file. Adapter acknowledgements and the gate do not provide
atomic exclusion against another native process inside the adapter's own move implementation.
An expired checked operation keeps its active intent owned until any outstanding host call
settles. It then records `late-effect.json` (host methods, captured fingerprint and whether it
matches the expected base) in the conditional object before repairing from that intent.
Repair restores a captured file to a vacant source or keeps it as a conflicted copy when the
source is occupied. The original active intent also covers a crash before the late-effect
record; failed repair remains pending for restart. A late acknowledgement never certifies
success. This recovery requires retained bytes: a raw overwrite or unlink without a retained
preimage cannot be repaired from a hash alone.
When repair must restore both victim and incoming data, independent `restored` and
`data-restored` markers settle their public destinations. The active intent remains in the
recovery queue until both settle; only then does it move to review. Receipt cleanup removes
both markers without touching the visible copies.
The checked mutation port accepts private staging and conditional-object roots explicitly.
It rejects public raw writes, writable opens/handle mutations, unlink/remove, copy and
public-to-public rename before invoking adapter wrappers. Public effects use quarantine
capture or publication from private evidence (exclusive native link or mobile no-overwrite
rename). Config files outside those exact private roots remain public for this policy.
Receipt cleanup shares entry ownership with capture, recovery and retention eviction;
cleanup of an active entry refuses with a retryable conflict. This cannot exclude writes
through an external descriptor opened before the file was captured into retention.
Receipt cleanup first persists `retiring/<id>.json` outside the object directory. That marker
survives deletion of installation metadata and pointers and is removed last; recovery resumes
each idempotent step before inspecting ordinary captures. Retained-copy restoration has its
own durable settlement marker, independent of an earlier operation's review pointer.

The reserved projection format is `abele.external`, schema 1, at most 16 KiB UTF-8. Its
`.abele-ref` sidecar contains only vault/file identity, logical path, observed version, SHA-256,
size, MIME, mtime and optional media dimensions/duration. Strict parsing, placement and local
ownership are separate: foreign, recognizable moved, malformed or changed projections are
held; a known damaged path remains protected. An unrelated `.abele-ref` is an ordinary file.
Durable commit receipts require actual database completion; unknown outcomes require reopening
and inspection. No memory-store fallback or arbitrary power-loss guarantee is provided.

The plugin's generic IndexedDB ledger schema is version 3, preserving older rows while
rejecting older normal opens. Its protected `revision` metadata row also records the last
durable writer's operation/caller for local conflict diagnosis. A bounded in-memory revision
history allows disjoint plugin metadata writes to coexist with an engine overlay without
replaying file effects. Unknown or overlapping revisions restart the transaction from fresh
reads, at most three attempts; failed attempts never publish commit acknowledgements.
Push refusal evidence follows nested verdict savepoints and commits with its ledger changes;
root refusal notifications wait for persistence before later push work opens an overlay.
Device-local `abele-sync-external-activation-v1` holds
preparing/active bindings and database-instance identity outside the deletable ledger;
`abele-sync-external-generation-v1` associates canonical identity/credential fingerprints with
connection generation. `abele-sync-runtime-owner-v1:<database-name>` is a cooperating runtime
claim, not a filesystem lock. The projection inspection cache keeps, per physical path, size,
mtime, ctime, available native file identity and whether the file is a projection. It lives in
the sync host database (`abele-sync-host-v1`, one row per path under `!inspection-v1:`), because
a large vault's cache does not fit the host's local-storage quota; an earlier copy under the
local-storage key `abele-sync-external-inspection-v1` is moved there and removed. Hosts without
that database keep it under the local-storage key. It retains
the complete inspected inventory across restarts, and legacy entries missing current identity fields are
reinspected once. A completed listing retires paths that disappeared from its connection scope.
It is device-local optimization data, not account adoption or publication
authority. Changed candidates are reinspected; files above 16 KiB are
not read. Departure borrows an existing claim rather than replacing it, so refusal retains
its retryable runtime. `abele-sync-ignore-content-v1` keeps the root ignore text with its
size, mtime, ctime and available native file identity so an unchanged restart can reuse the scope
without a content read. Portable hosts use indexed metadata for ordinary files and adapter
metadata for hidden files; without either native identity or creation time they inspect again.
On mobile, bounded local reads can use native cache copies under
`abele-sync-read-v1/<hash-of-private-staging-URI>/read-<random-id>.mp4` in the app's
native cache directory. The suffix selects the host's ranged file-resource route; the
copy contains the original bytes and is never opened as media. Each resource request
is at most 1 MiB. These copies are derived, disposable read buffers: originals remain
in the vault, and neither upload nor recovery authority comes from a cache file.
Readers remove them on close or failure. Before reuse, the plugin removes only inactive,
recognized aliases in its own namespace; another namespace, unknown names and active
readers are preserved. A crash can leave a cache copy until the next use or OS cache
eviction. Lost cache files cause a fresh read/retry, not a vault recovery hold.
Retained `abele-sync-external-connection-switch-v1` evidence is a
recovery hold until its recorded credential and descriptor writes are reconciled. Explicit
disconnect preparation materializes active attachments, verifies local originals and retained
artifacts, then commits a revision-bound external-disconnect-ready-v1 ledger receipt. The
device-local abele-sync-external-retired-v1 inventory preserves predecessor ledger descriptors
and artifact ownership after departure or staged replacement. These records do not travel in
settings or transfers. Tombstones, lost access and uncertain installations remain blockers;
readiness never permits purging retained recovery bytes. A connection that opens again withdraws
an earlier preparation: its operation becomes `complete` and the receipt is cleared, so files can
be offloaded again. Only a departing connection prepares; a pause for another change does not.

Verified hydration commits `external-installation-v1:<fileId>` plugin metadata alongside its
acknowledged installation phase. The proof binds the installed path, version, size and SHA
to the ledger, generation and hydration operation; it does not replace the historical proven
base used for retained-artifact provenance. Disconnect checks use this current installation
proof or the ledger's current entry, so an exchanged edit, move or deletion of a file that came
back does not block departure. Retired ledgers continue to require readiness and intact recovery artifacts, while
ordinary originals handed to a replacement connection may be edited or renamed.

Startup inspects external, installation and publication journals before constructing the
personal engine or enabling scoped watchers/replay. Projection-update/move, tombstone and detach
jobs for activated, bound ledgers are recoverable per file, and so are interrupted eviction and
hydration; unknown inventories remain connection-wide holds. Before its first exchange a
connection settles each interrupted file from what is on disk: a missing original stays on the
server, a complete staged download is installed, an original equal to the server version is kept
as downloaded, and an interrupted offload with its original present is undone. A file that cannot
be proven stays held, is listed in `external-held-v1` ledger metadata and shown as not synced,
while other files and connections go on. A ledger that was still `preparing` its first record when
the app stopped holds no files, stops nobody and is completed by its own connection.

A file left only on the server by a connection that is gone from this device is taken over by
another connection to the same server space, once the server lists that file id for it with the
content it was offloaded with, or with a later version. The new owner's ledger alone changes, in one
commit: the file record, a completed `detach` operation with the id
`taken-over:<departed ledger id>:<uuid>`, and the file id in `token-offload-returning` metadata.
From then on the departed ledger's record of that file counts for nothing; it is not edited. The
download follows and is repeated after later exchanges until the file is here, then its id leaves the
list. A connection that is paused, starting or being deleted keeps its files. A file nobody can
take over blocks no other connection and is never uploaded from its record.

A remote metadata event creates a revision-checked
projection job and advances the ordinary head in the same IndexedDB phase commit, before
cursor progression. Scoped heads remain in scoped state; its checkpoint advances only after
the job and head have persisted. A restart can hold or resume the recorded job without
receiving that event again. An unexpected original retains its earlier proven local base.

An offloaded file follows what other devices do with it. After a move its stub is placed beside the
new path and the old stub leaves its place, unless somebody edited it. After a deletion the stub
goes away, the ordinary head is removed and the path is free for another file; the record stays,
`remote-only` and `deleted`, without a stub. If the file is restored under the same identity it is
offloaded again, or it is an ordinary file when another connection has it on the device already.
Stubs that leave their place are kept with the connection's private recovery copies. When the new
place of an offloaded file is still taken by another file, that one change waits in the ledger
metadata `external-waiting-v1`, a JSON list of server changes, and is tried again with every
exchange while other files go on.
An occupied/changed projection stays in `cleanup-pending`; it is never treated as a create,
rename, upload or deletion of the original. Saved representations and operation artifacts
stay device-local, never in settings, transfer data or projection JSON. Effect guards recheck runtime ownership, durable descriptor and credential/
generation at state, filesystem/native and HTTP boundaries. Destructive lifecycle operations
use a shared inventory and existing error handlers; unresolved dependencies cannot authorize
revoke, token/descriptor replacement or database retirement. Activated connections remain
conservatively protected until explicit disconnect preparation exists. Old direct Forget/Leave
can still delete IndexedDB without opening it; the surviving marker makes a new client refuse
empty bootstrap, not magically undo that unsupported old deletion.

The device-local `abele-script-toolbar-offered` record maps phone toolbar command IDs to
script paths for `mobileToolbarCommands`. Where the host provides a separate
`mobileToolbarButtons` strip, `abele-script-toolbar-buttons-offered` tracks its offers
independently. Reconciliation saves each host list before recording
an offer, verifies the list still matches, and serializes subsequent updates. A replaced
list or failed save keeps the previous offered record; a manual removal after a completed
offer stays removed. Stopping the toolbar prevents a pending save from publishing offers.

## Temporary execution context hold

A durable local `abele-script-execution-context-hold` plus `.abele-script-context-hold`
sentinel blocks script snapshots and their final compilation checks during isolated maintenance.
It is written before any managed provenance is temporarily detached and released only after
original state restoration succeeds. A missing original trust record is never local-code trust.

The offline/paused pending count is computed from a read-only local scan against the personal
ledger, using this device's selective and ignore filters. A failed first server request does not
mean there are no local edits; counting asks the server nothing and acknowledges no changes.

## Durable device intent and recovery evidence

Desktop crash diagnostics and periodic health samples live in the application's device-data
directory, outside the vault. The files rotate locally and are excluded from vault sync and
settings transfers. A numeric window contents ID links a crash to health samples from the same
window. Graphics process incidents use the latest preceding sample across windows.

The vault-scoped IndexedDB database `abele-device-intent:<appId>` holds session owner
modes, slide network choices, and retired script provenance descriptors. These are durable
intent/evidence, not evictable caches. Startup imports all three legacy localStorage key
families. Every import and new write requests strict transaction durability. Each import commits
before deleting its source; unsupported strict writes fail while retaining the source. Failed writes retain the source;
interrupted cleanup retries on startup or access. Durable values win over stale mirrors;
conflicting legacy bytes are retained in the database's `legacy` store for inspection.
Malformed retired evidence is preserved verbatim and is accessible through raw reads.

New owner choices are committed before session configuration proceeds. Tool preparation
and execution reload the durable choice and fail if the database cannot be read. A missing or
invalid choice resolves to confirm-all, never a permissive agent default. Retired provenance
is committed before replacing the active descriptor, with the recovery context rechecked
after that asynchronous commit. No per-id in-memory cache is maintained by this store;
database connections close after each operation. These records never sync or transfer.

Each tool preparation/execution holds its own permission snapshot across asynchronous
steps. Concurrent reads on a shared adapter neither invalidate readiness nor replace another
operation's choice. Execution reads again independently of an earlier preview.

Device intent startup opens the database even when no legacy entries remain. If opening
or using it fails, a localized notice explains that saved permission choices are unavailable
and actions remain restricted. The failure still propagates; no permissive fallback is used.
Every use retries. One notice is shown per outage per app, reset by a successful operation.

Malformed JSON or invalid permission-choice shapes are treated as missing intent, so
session reads resolve to confirm-all. The exact bytes remain available through raw reads
and are archived before returning the fallback, surviving subsequent replacement. A
malformed-choice notice is shown once per app until a successful write; ordinary reads
and evidence inspection do not reset it.

## Column flight diagnostics

Opt-in column flight diagnostics use device-local `localStorage`: `abele-columns-flight`
contains the current page's `performance.timeOrigin` as a string, and
`abele-columns-flight-buffer` retains a JSON envelope with up to 500 records of time,
code site, document length, viewport bounds and sequence counter. Unknown viewport bounds
are `-1`. Recording flushes synchronously every 20 pending records or 100 ms, with a
100 ms heartbeat for pending records. Editor update, redraw, decoration, input and selection
boundaries additionally flush on entry and exit, including measure requests during an update.
Those measure-request entries have an optional `detail` containing up to six caller stack
frames (at most 1200 characters) to locate the requesting code. Note text, note paths and
DOM content are not stored.
Redraw entries also retain bounded metadata: selection offsets, up to 64 changed ranges,
200 collected decoration ranges and 256 old editor tiles, including widget identities,
block/sides, lengths and parent consistency. Widget lifecycle entry/exit hooks are scoped
to that redraw and flushed synchronously, including host widgets. No document content or
DOM contents are included in this metadata.
The serialized buffer is capped at 65,536 characters, keeping the newest records that fit;
oversized traces from previous loads are compacted during plugin startup. Site names are
limited to 128 characters and details to 1,200 characters, including redraw metadata.
A flag from an earlier page load cannot enable recording, so relaunch preserves the last
saved trace for inspection. A same-page `storage` event applies a changed flag; removing
the flag and sending that event stops recording. Neither key is synced or transferred.

## Physics chart blocks

Physics plots are stored in notes as YAML inside `abele-chart` fences. The source
contains parameters, formulas and annotations. Samples are computed when the
block renders. See `chart_docs` for examples.

Three-dimensional geometry is stored as source YAML in `abele-3d` fences. Camera changes
while rotating are temporary. The axes, declared view, parameters and object specifications
in the fence define the still picture used in the note and in PDF.

An `abele-3d` block with `look: drawing` also stores named points, linework and formula notes
in its YAML. The block projects the drawing into SVG when rendered.

### Originals from Shrink pictures in vault

Before each replacement, the command verifies an original copy in a dated folder under
the vault's `.trash`. It reads the replacement back before discarding a temporary copy.
With **Keep originals** enabled, the copies stay in the trash. Abele Sync ignores them.
Exclude `.trash` in separate file-sync tools that copy hidden files.

The command records fingerprints of the original and the intended replacement in a
small record alongside the copies and records confirmation after readback. **Put back**
can recreate a missing file or restore one that still matches its confirmed replacement.
Before writing, **Put back** records that the restore is in progress. For an interrupted
write, it saves any different destination bytes under a readable name beside the copy
and shows the path. **Delete originals** checks the live file against the recorded
fingerprints and keeps copies with a pending write or restore. It removes only the
listed pairs that pass these checks, then prunes empty directories. An unsupported storage flush falls back
to readback verification. A write failure stops the batch and shows the copy's location.

## Background work in local chats

The Background activity badge shows how many tasks are running or paused. If neither
group has tasks, a check mark signals unread finished output. The tooltip names the
tasks, and opening the badge shows Running, Paused, and Finished sections.

Closing a chat tab stops its listener and pauses file watches, HTTP polls, and
automatic wakes. Running commands, scripts, and one-shot requests can finish and
keep their output. Background work never opens a closed chat. Reopen the chat
and use Start or Resume to continue. On startup, automatic work resumes only
for enabled work in chats open on the device. Discussion files also keep their
background work when their discussion panel is released. Startup decides which
chats are closed after restoring tabs and checking open presentations. If
restoration fails, startup leaves stored settings intact and waits for an open
presentation. A close pauses the tasks it finds.
New work started in the reopened chat can deliver its own wakes.
