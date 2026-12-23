# Scripts and automations

Small JavaScript programs kept in your vault, for anything the plugin does not do by itself.

## Agents started by scripts

Agents called by a script or automation refuse actions that would need confirmation in a chat.
**Ask** is not automatic permission: choose **Auto** for a tool that should run there. File
edits follow the chosen agent's permission mode and source-file scope, not another chat's or
the global mode. Direct file operations in your own scripts are unchanged.

## Turning scripts on

Scripts run inside Obsidian with full access to your vault, so they are off until you turn them on
in **Settings → Abele → Scripts → General** and choose the folder they live in. Only run scripts
you have read or trust.

Scripts an agent creates or edits wait for you to approve that exact version in the script
library. This also applies to lint rules, startup scripts and automations, even when checking
scripts from other devices is off. Approving a file write only saves the file. You can separately
approve the script's own tool call or set that script tool to **Auto** to let the agent activate
its code. A later edit needs approval again or another authorized script-tool run. Scripts you
write yourself keep working as before.

## Archives

Script `unzip()` keeps every extracted file inside its target folder. An archive with an
absolute or escaping path is refused before any file is created. Limits are 64 MB compressed,
512 MB unpacked and 5000 entries. Ordinary nested and hidden files inside the folder still
extract as before.

## Network requests

A request using a saved `${abele_key:name}` asks before sending to an address not yet allowed
for those keys on this device. The dialog shows which keys and which address, without exposing
values. **Allow address and send** remembers the address for those keys, so later requests to
it do not ask again. Paths and query strings can change; a different host, scheme or port needs
its own approval. Cancel or Stop sends nothing.
Manage the address list under **AI → General → Secrets**. It travels with settings, but other
devices still need to confirm new addresses. An agent started by a script cannot approve this
question for you.

Script `fetch` requests stop waiting after five minutes and reject responses over 20 MB.
A shorter `timeout` still works; zero or a longer timeout no longer means an unlimited wait.
Other buffered service requests use a 30-second default. Image generation has up to five minutes.
A stalled chat connection or silent stream stops after one minute; chat responses are capped at
20 MB and individual stream events at 2 MB. Mobile's native transport cannot be cancelled while
buffering, but late or oversized answers are not used.

## A script

A script is a `.js` file in the scripts folder that starts with a header:

```js
// @name Tag untagged notes
// @description Finds notes without tags and adds one
// @icon tag
// @param tag string "Tag to add" = "todo"

const tasks = await find({ property: "type", value: "task" })
log(`Found ${tasks.length} tasks`)
return 'Done'
```

`@param` lines become a form when you run the script yourself (a parameter ending in
`selection` starts out as the words you have selected), and arguments when an agent or
another script calls it. **Create script** starts a new one. **Show script API reference** lists
everything a script can use: notes and search, templates, forms and dialogs, web requests, dates,
and `agent()` to hand the fuzzy part of a job to a model. An AI agent can write scripts for you.

## Running a script

- From the command palette: every script is a command, **Script: <name>**.
- From **Settings → Abele → Scripts → Library**, which lists every script with its description.
- From a button in a note's header, which runs it on that note.
- From the toolbar: see below.
- On words selected in a book, from the bar under the page: see [Books](books).
- From a link, inside or outside Obsidian.
- By an AI agent, which sees your scripts as tools.
- By itself, through an automation.
- Each time Obsidian starts: see below.

## Selection menus

**Settings → Abele → Scripts → Selection menus** has separate **Books** and **Chats** lists.
Add a script to pin it to either menu, or to both by adding it to each list. Each list keeps its
own order, name and icon: choosing a book label does not copy it into chats. Taking a script
off a list leaves the script itself in the library. The book list is also available under
**Book reader**.

A header line `// @book` opts in to books only; `// @chat-selection` opts in to chats only.
Use both lines for both surfaces. Scripts added in settings come first, in your chosen order;
other header opt-ins follow alphabetically. An empty name uses the script's name; an empty
icon uses its header icon, or a scroll. A script's header still opts it in after you remove its
settings entry: remove that header line too to hide it from that menu.

Select words in a saved chat message or discussion to run a script. On a computer, use the
selection menu; on a phone, use **Scripts…** after the selection handles settle. The searchable
list's pin changes the menu without running the script. Ask here, Highlight and native Copy
remain available. Forms keep the original words even if you switch tabs.

A script may explicitly call `selection.bind(cardPath)` after creating or choosing a card.
Only the captured occurrence becomes a real link in the message. Ordinary script execution
and menu settings do not add links. Expand **Card links** for **Open card**, **Copy source link**
and **Remove link (undo binding)**; removing the link never deletes its card.

If linking fails, the card is kept. **Retry binding only** retries the saved link operation, not
translation or card creation. An uncertain publication asks you to reopen and inspect the
persisted source instead of replaying blindly. Card contents are not loaded into the model
automatically, and other forms of the word elsewhere in the chat are not marked.

## Script runs

**Show script runs** lists every run of this session: its status, its log lines, what it returned
or why it failed. A run can be stopped, run again, or run again with changed values. While a
script runs, the status bar says so.

A book-selection run keeps the original words and place, even if you change tabs while choosing
its script or filling in a form. **Run again** and **Run as new** keep that same source; the latter
lets you change parameter values, not the selection. Scripts can read the captured words,
sentence and source link through the read-only `selection` object as well as the existing `book`
object. Scripts in the library can still use their own variable named `selection`.
**Run as new** asks you to confirm a script from elsewhere before displaying its parameter form.
Cancelling a selection run also closes its confirmation dialog, without approving the script or
opening another confirmation for that cancelled run.

## The toolbar

Pin a script in **Settings → Abele → Scripts → Library** (the pin on its card), or add a
`// @toolbar` line to its header, and it is on the toolbar:

- on a computer, an icon on the left ribbon, the strip of icons at the edge of the window, with
  the script's name as its tooltip. It runs the script on the note in front and on the words
  selected in it. Reorder or hide it in Obsidian's **Settings → Appearance → Ribbon menu configuration**, like
  any other; renaming the script keeps its place.
- on a phone, a button at the start of the toolbar above the keyboard. Move it or take it off in
  Obsidian's **Settings → Toolbar**, like any other; one you took off stays off until you pin it
  again.

Unpin it and it goes from both. Every script is also a command, so you can give it a hotkey or put
it on the phone's toolbar yourself without pinning it.

## Startup scripts

Press the power button on a script's card in **Settings → Abele → Scripts → Library**, or add a
`// @startup` line to its header, and it runs each time Obsidian starts, once your vault is open.
The **Startup** tab next to the library lists them: put them in the order they should run, and
choose for each whether it runs on every device, only on computers, or only on phones and tablets
(a header line can say `// @startup desktop` or `// @startup mobile`). Your scripts sync to every
device, so this is how one stays off the phone.

They run one after another. A script's parameters get their defaults, since nobody is asked
anything at startup; one that needs a value without a default is skipped, and a notice says so. A
script that fails does not stop the others, and one that takes longer than half a minute is left
to go on in the background while the next starts. Turning the plugin off and on or updating it
counts as a start too.

If a startup script goes wrong, turn on **Don't run startup scripts** in the Startup tab, which
skips all of them until you switch it back. A script that froze Obsidian is skipped by itself the
next time Obsidian starts, with a notice naming it, so you can reach the settings — on a phone too.

## Scripts from other devices

A script runs code on every device your vault reaches. If you would rather a script that arrives
from elsewhere — through Obsidian Sync, iCloud, Syncthing or git — did not run until you have
looked at it, turn on **Confirm scripts from other devices** under **Settings → Abele → Scripts →
General**. It is off unless you turn it on.

With it on, a script that appears or changes without being written on this device waits. Buttons,
automations, startup and agents do not run it, a notice says it arrived, and its card in the
library says **Waiting to be confirmed**. Press its button, its review icon, or the notice's
**Review**, or run **Review scripts waiting for confirmation** from the command palette: you see
the script — what changed since you last confirmed it, or the whole of it if it is new — and
**Confirm** lets it run. A button you pressed runs the script right after.

Scripts you write on this device, in the code editor or through an agent or a transfer, count as
confirmed. Turning the setting on accepts every script in the folder as it is at that moment.
What you confirmed is remembered on this device only, so each device asks for itself. Turned on
anywhere, it turns on on your other devices as the settings reach them; turned off, it goes off
only on the device where you do it.

## Header buttons

**Settings → Abele → Header buttons** (also under **Scripts**) puts buttons on notes. A button
runs either a command or a script.

- **A command** — any command Obsidian has: its own, another plugin's, the plugin's, or a
  script's, since every script is a command too. Choose it from a searchable list. The button
  sits among the icons at the top right of the note, with its name as the tooltip. If the plugin
  that gives the command is switched off, the button hides until it is back. On a phone the header
  holds two of them; the rest are at the top of the note's **More options** menu. Turn on **Also
  on other files** to have it on PDFs, canvases, books and other files opened in a tab too.
- **A script** — the button sits in the plugin's own header inside the note and can hand the
  script values from the note, such as its title or a property.

A new button runs a command and shows on every note. Narrow it down to notes of some types, with
some tags (nested tags count), in some folders — `Projects/*/Notes` for the notes folder of every
project — and to notes whose properties match conditions you set. The order in the list is the
order in the header. Pick its icon from a grid.

## Automations

**Settings → Abele → Scripts → Automations** runs a script by itself when something happens: a task
completed, reopened, created, changed or moved to another date; a note created, changed, renamed
or deleted. A rule can be limited to note types, folders or a property value, and to at most one
run every so many seconds per note.

An automation runs on the device where the change was made. Changes that arrived by sync are
skipped unless the rule says **Also for changes from other devices**. If automations start
setting each other off too often, they pause until you edit one or restart Obsidian.

## Links

**Settings → Abele → Links** gives a script or a command a name, so a link can start it:

```
obsidian://abele?name=add-expense&amount=12
```

The link's extra values reach the script as parameters. Such a link works from a note, a browser,
a shortcut on your phone or another app. **Wait for sync** holds it until Obsidian has finished
syncing after launch.

## Script views

A script can open a tab of its own with cards, buttons, fields, tables and its own HTML: a feed of
notes, flashcards, a dashboard. The tab is saved with your workspace and comes back after a
restart.

## Lint rules

A script whose header says `// @lint` is a rule of the [linter](linter) rather than something to
run. It declares a `check` that is handed each note and gives back what is wrong with it — a list
of messages, or of `{ message, line }` — and may declare a `fix` that gives back the note's whole
new text:

```js
// @name No spaces at line ends
// @description Lines do not end in spaces
// @lint warning

function check(note) {
  return note.lines.flatMap((text, i) =>
    /[ \t]+$/.test(text) ? [{ message: 'Spaces at the end of the line', line: i + 1 }] : []
  )
}

function fix(note) {
  return note.lines.map((text) => text.replace(/[ \t]+$/, '')).join('\n')
}
```

The note has its `path`, `name`, `folder`, whole `content` and its `lines`, the `frontmatter` as
properties (or `null`), the `body` under them and the line it starts on, `bodyStart`. Without
`warning` in the header a finding is an error. The rule is listed in **Settings → Abele →
Linter** with the others, where it can be switched off or kept to some folders. A lint script is
not a command and not a tool for the agent: the linter is what runs it. It can read the vault
but not change it — writing, asking, opening or fetching stops it with an error — so a note only
changes through the text its fix returns, when you or the agent apply the fix.

## Chat interceptors

A script whose header says `// @interceptor` can stand in front of an agent. Pick it as the
**Interceptor** in the agent's settings, or in one chat's settings. Each message you send there
reaches the script as `message`, with the chat around it as `chat`: the conversation so
far, what is attached, the note open in the editor and the agent's settings. What the script
returns decides what happens when **Reply only** is off:

```js
// @name Quick tasks
// @interceptor 10

// Picked with "Only messages matching" set to ^/todo
const task = message.text.replace(/^\/todo\s*/, '')
const line = '- [ ] ' + task + '\n'
const text = await read('Tasks.md').catch(() => null)
if (text === null) await create('Tasks.md', line)
else await write('Tasks.md', text + line)
return { reply: 'Added: ' + task }
```

Return nothing to send the message as it is, a text to send that instead, `{ reply }` to answer
it yourself, or `{ hold: 'why' }` to keep it back as a draft. Beside a send, `approve` and
`deny` answer for you on the actions the agent takes for that message: `approve: ['edit']`,
`approve: true`, or a function that looks at each one. The full list is in the script reference.

Named MCP approvals belong to the server, tool and address present when the script starts,
not to a name that another server may later reuse. They stay with that identity even if the
chat compacts its history. A changed address needs a fresh approval. Named denials still
follow their original server and tool. Decision functions also receive the pinned tool and
destination identities; see the script reference for those fields.

Turn on **Reply only** in either settings screen to send the message unchanged to the main agent
at once while the script runs alongside it. Return `{ reply: 'text' }` to show a side answer
under the message, or nothing to stay silent. Rewrites, holds and tool approvals are ignored
with an explanation under the message; the script cannot replace the main agent's answer.
Failures and timeouts also show their reason there without affecting the main turn.

With **Checks** set to the agent's answers, the script also reads each finished answer, with
`message.kind` set to `'answer'` and the turn's tool calls in `message.tools`. Return nothing to
keep it, a text to put in its place, and `{ note }` for a line under it. The replacement happens
by itself; the original stays a press away on the mark by the answer's time.

The number after `@interceptor` is how many seconds the script may take, 30 if you leave it out.
A script that fails, takes longer, or waits to be confirmed on this device never loses your
message: it waits as a draft with the reason under it, and **Retry** or **Send as is** sends it
on. With several interceptors, each script is given what the one before it returned. An interceptor script is
not a command and not a tool for the agent.

## Scripts around a request

A script whose header says `// @request` can run around a [saved request](ai-chat#saved-requests):
named under the request's **Scripts**, before it goes or after its answer comes. Only such a
script can be named there, since a request's file can be written by anyone working in the
project. It gets `params.request` (method, url, headers, body, with keys still by name),
`params.vars`, `params.environment`, and after the send `params.response` (status, ms, headers,
body). It may return `{ request }` to change what goes, and `{ vars }` to set values of the
environment:

```js
// @name Keep the token
// @request

const token = JSON.parse(params.response.body).token
return { vars: { token } }
```

A value the environment keeps plainly is written into it; any other is kept in memory only and
goes back only to the address the answer came from. A request you send yourself may ask you to
confirm a script from another device; one an agent sends never asks, and refuses the script.

## CSS snippets

Choose a snippets folder in **Settings → Abele → Other**. The CSS files in it are loaded, and
reloaded as you edit them. **Create CSS snippet** makes a new one; **Reload CSS snippets** loads
them all again.

## Uploading local files

Use `fetch` with `multipart.files` and optional `multipart.fields` for POST, PUT or
PATCH. Desktop streams up to 100 files totalling 2 GiB, with up to 4 MiB for text
and framing. Phones buffer up to 16 MiB in total and require browser access to the
destination through CORS. Set `maxUploadBytes` to lower the file limit.
`hashFile(path, 'SHA-256')` computes a digest in chunks where local reads support it.
See the Script API reference for a complete example and error codes. Stop cancels
the transfer. Check the destination before retrying an interrupted upload.

## Background scripts

An agent can start a script in the background to keep the chat available while it runs. The chat’s activity list shows its output and can stop the same run shown in Running scripts. The agent can wake on output or on completion. Restarting Obsidian interrupts the script and preserves the output already saved.

A background script can use `ctx.fetch(url, {onChunk: (line) => ctx.log(line)})` to read redacted output as it arrives. This mode has no overall timeout unless the script supplies one. Background scripts need approved keys in advance and cannot open forms. Stop takes effect at an asynchronous boundary and prevents later calls through the script context.

For an upload, pass a string, `ArrayBuffer`, typed array, `DataView` or `Blob` as `body`.
Set `Content-Type` in `headers`, including the boundary if you assembled a multipart body.
Binary bodies send their exact bytes, including any literal saved-key placeholder text.
Use `JSON.stringify` to send JSON. Direct body uploads are buffered in memory with no Script API
size cap. Device, transport and server limits apply. `maxBytes` limits the response.

Use functions to share logic within a background script. `ctx.runScript` is available in foreground scripts. A background script cannot open a view. Its pending script fetches and timers are cancelled when the run ends.

For a short-line `text/plain` stream, configure the server to send `X-Content-Type-Options: nosniff`. Chromium can otherwise buffer the first lines while detecting the content type.
