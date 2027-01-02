# AI chat and agents

Chats with AI models that can read and change your notes, inside limits you set.

Coding agents on your own computers, such as Claude Code, have a page of their own:
[Nodes](nodes).

## Setting it up

1. Turn on **Settings → Abele → AI Agent**.
2. On its **General** tab, add a provider: a name, the API's base address (any OpenAI-compatible
   API works), and the key. The key is kept in the device's keychain, not in the settings.
3. Add at least one model to the provider.
4. On the **Agents** tab, open the `Default` agent and give it that model.
5. Open the chat with **Show AI chat sidebar**, or the robot in the ribbon.

## Chatting

Type your message and press **Shift+Enter** or **Cmd/Ctrl+Enter** to send it; **Enter** starts a
new line. The paperclip attaches files from the vault or from disk, pictures included, and other
agent chats; files can also be dropped or pasted onto the message box.

The agent's tool calls in a row show as one line saying what it did, such as
"Searched 2 · Read", with the number of calls. Its glyph turns while the work is going on, and a
dot marks a run where something waits for you or was refused or failed. Click the line to see
the calls one by one.

Attached pictures show a thumbnail before sending. Tap it, or a picture in a sent message,
to open Abele's preview. **Draw** opens the picture to draw on; **Send back to the chat** in
the picture editor's Save menu replaces an unsent attachment with the edited picture, leaving your
message and other attachments alone. From a sent message it adds a new picture to your draft.
The agent sees the picture and knows its file path, so you can ask it to edit the file and
show the result. HEIC/HEIF photos become PNG automatically on iPhone/iPad, where the platform
can read them, in chats and other Abele image imports. Converted external imports keep only
PNG; a HEIC already in the vault stays beside its new PNG copy. On desktop without native
HEIC support, a short message explains that conversion is available on iPhone/iPad. The
original is kept and attached as a file, not a picture the model can see. Sending waits until
imports finish, even if you view a delegated run, receive text from **Use in AI agent**, return
a drawing, or close and reopen the whole chat panel while they are pending. Your draft and
its pending attachments stay with the conversation.
Opening another conversation in the same tab cancels the old conversation's pending imports;
they never appear in the new conversation.

While the agent is answering, the paperclip and microphone remain available. Sending puts
your message, with its attachments and any dictated words, in the waiting queue. The agent
receives it at its next step, or on a new turn when the current answer ends. The clock row
shows the text and attachment names; its pencil returns them to the composer for editing,
and its cross cancels that message without deleting any files. **Stop** returns queued text
and attachments to your draft. Waiting messages are saved with the chat, using references
to files in the vault. After a reload they stay visible: use the pencil and send again when
you are ready; opening the chat does not start them automatically.

Type `/` at the start of the message box to see what it can be: the chat's own commands first,
then your skills, then your prompts, each with a line of description. Keep typing to narrow the
list; the arrows and Enter choose, Esc closes it.

| Command         | What it does                                        |
| --------------- | --------------------------------------------------- |
| `/new`          | Start a new chat                                    |
| `/load`         | Open the chat history                               |
| `/compact`      | Replace older messages with a summary, to make room |
| `/scope`        | Choose which notes the chat may open                |
| `/prompt`       | Show the saved prompts                              |
| `/<skill name>` | Run a skill                                         |

Chats working at the same time keep their access separate: each tool uses the scope and agent
of the chat that called it, not whichever tab is selected or started most recently.

Up to 20 chats can be open at once, as tabs. When all 20 are open and another chat has to open,
a list asks which one to close, like the quick switcher: quiet chats first, the ones waiting for
you or working last, with a dot and the time of the last message. Esc closes nothing. Every chat is saved as a file in the chat folder
(`AI/Chats` by default), so it survives a restart and can be found again in the history. When a
chat approaches 90% of the model's configured context window, older messages are summarized
automatically by the chat's own model. This is checked before each model request, including between tool steps in one
long run. The latest tool calls, their results and any newly queued message stay intact so the
agent can continue, including after an earlier reply has been corrected. A reviewed correction
does not count as a new model reply that has read your latest message or tool results.
Results not yet included in reported usage are estimated; if the provider
returns no usage, the text of the context is estimated instead.

## Reading the conversation

The header keeps the agent, find, outline, history, new chat and **More chat actions** together.
On a phone, find and outline are in More so the agent's name keeps its room. Settings,
artifacts and agents are there too. A new empty conversation names the agent, describes its
purpose and offers access settings from its scope summary.

Reasoning is **Thinking** while it is arriving and **Thought** afterwards. It opens during
the turn and folds when the work finishes, unless you chose its disclosure yourself.
Consecutive tool calls form one work line such as **Searched 2 · Read**; press it to see the
individual calls, then a call's glyph for its parameters and result. A running glyph moves;
a status dot names waiting, refused or failed work in its tooltip.

Questions are cards with answer rows. Choose a row, use its numbered key while the card
has keyboard focus, or press **Your own answer** and type in the message field. The cross
skips the pending questions. An error retains your question and offers **Retry** and, when
configured, **Retry on** the fallback model. Automatic retry shows its countdown and attempt
number. Background chat tabs distinguish working and waiting with labelled dots.

The input's access button shows a vault glyph for full access, or a locked folder and the
number of selected places, including node grants. Its tooltip names all those places; press
it to edit the existing access settings. An empty access set remains available as zero places.
Only access errors, not a second list of node grants, appear over the messages.

An answer is drawn the way a note is: an agent can show you a gallery of pictures, a diagram, a
chart, a map, callouts, formulas and coloured highlights, or embed one of your notes, right in its
reply. Links in it open the note they name. The same goes for what a script shows you and for the
views scripts open.

Other plugins' executable blocks (for example `dataviewjs`) and inline queries in replies,
thinking, run output and script markdown are shown as code, not executed. The same applies to
GitHub text. Your notes still use installed plugins normally. Abele charts, maps, galleries and
pele diagrams (Mermaid source) in replies still render, and internet images still load as before. Pele
output is cleaned before it joins the page. External links open only HTTP(S) or email addresses;
links to notes remain available.

## Agents

An agent is a named setup: a model and a fallback model, instructions built from text blocks and
notes, which tools it may use, what it may see, and whether it may hand work to other agents.
Each chat picks an agent from the list in its header. Changing the model, scope or permissions
inside a chat changes them for that chat only.

A **utility agent** is hidden from that list. Scripts, other agents and interceptors call it.

## What an agent may see

The **scope** is the part of the vault a chat can open. It is built from files, folders, patterns
such as `Journal/**/*.md`, and groups. A group grants every note that belongs to it through
`groups`, at any depth. This is how you give an agent "this project" in a vault without folders.
If two notes answer to a short group link, it no longer grants membership in an agent's scope.
Write the full path, for example `[[Projects/Hub]]`, to say which group you mean.

**Full vault access** turns the scope off. Anything outside the scope is refused.

## Permissions

An agent's permission mode decides what it may change without asking:

- **Ask before every change**
- **Edit files without asking**: edits go through, deleting and moving still ask.
- **Everything without asking**

Every tool can also be set to off, ask or automatic, for example to keep web access off for one
agent. When a change needs your approval, the chat shows a card with what the agent would do,
the command, path or change itself, and **Deny** and **Allow**. **Deny** refuses only that call
and lets the agent continue. **Stop** on the left of the card refuses every pending call in the
run and stops the agent; queued messages return to the draft instead of starting another turn.
The card's **⋯** menu has the rarer answers: always allow that tool, always allow writes in
scope, and edit before allowing.

## Tools

Agents can read, write, search and move notes; follow the plugin's own links (a note's logs,
backlinks, tasks and transactions); search the web and read pages; look up addresses and routes
on a map; read your books; read GitHub; make and edit pictures; ask you questions with a form;
run your scripts; and delegate work to other agents.

**Current location**, under **Maps** in an agent's **Access** tab, asks your device where it is.
It starts on **Ask**: in an interactive chat, each request needs your approval unless you choose
**Auto**; **Off** removes the tool. Script `ctx.agent()` runs refuse **Ask**, since nobody can
confirm it there; **Auto** still permits it.
Delegated chat runs still refuse **Ask** because nobody can approve the request; choose **Auto**
if that agent should be allowed to request location there.
Your device may also ask for location permission. The answer includes the position,
accuracy, time and which platform answered — always the device running the chat, not another
synced device. It is sent to the model and kept in the conversation like any other tool answer.
When a background model writes a recap, the location is replaced with a placeholder. The chat's own
model, which already has the answer, also shortens the history. The original stays in the chat.
The agent should request it only for questions that depend on where you are. There is no
automatic address lookup; looking up the address separately sends the coordinates to the map's
existing lookup service.

They can also work out numbers from your vault rather than guess them: totals and averages,
spending per category or per month, trends, how two things move together, rough forecasts and
unusual values — over your finances, over notes such as daily notes with `weight` or `sleep`, or
over the rows of a base. Ask "how has my spending on food changed this year?" or "does my sleep
go with my weight?", and the agent answers from the computed figures, with a chart if you ask.

## Asking about a note

The note's context menus and mobile quick menu offer these actions in this order. The command
palette uses the same names:

- **Add to agent context** on a file, a folder or selected text adds it to the chat in front.
- **Chat about this** starts a chat with a link to the note already typed. With text selected,
  the link points at those lines and the text is quoted.
- **Attach to a chat** inserts a wikilink to the note into the input of the chat in front and
  shows that chat, without sending it or replacing its draft. With no chat open, a new chat
  opens with the link. With text selected, the link points at the selected lines, using the
  same format as **Copy link to selected lines**. Reading-mode selections also link to their
  lines when the passage can be resolved to the source.
- **Attach a chat to note** puts an existing chat in the note's **Chats** list (see below).
- **Copy wikilink** copies a wikilink to the note, even when the vault uses Markdown links.
  This action also works with the AI switched off.

- **Ask here** asks about a passage and keeps the chat tied to it. See [Comments](comments).

If the agent cannot see the note, this one chat is given access to it.

## Chats under a note

A chat that changes a note is listed under that note, in the **Chats** list of its footer. You can
also put one there yourself: **Attach a chat to note** in the command palette or a note's
context menu, or the attachment controls in **Files from this chat**. The unlink button on a chat's card
takes it away again. Scripts can have chats attached the same way.

## Setting up a chat

The access button beside the send button, or **Access, tools and chat settings** in the chat's
**⋯**, opens the chat's settings, named after the chat. **Access** is what the agent may read and
write. **Tools** lists the tools by group: the glyph at a tool's end says whether it asks first,
runs on its own or is off, and opens the choice; a group's glyph sets all its tools at once. Tools
that are always on are folded under **Always on**. **Chat** holds the model, the system prompt,
the interceptor and whether to hide reasoning; a setting changed for this chat alone shows a
reset glyph that returns it to the agent's.

Things done to a chat once in a while are in its **⋯**: **Reload from file**, **Copy debug data**
and **Delete chat**, which asks first.

The chat's settings button opens one dialog with everything about this chat: its scope, skills,
prompts, permissions, model and tools.

## Skills and prompts

A **skill** is a note with `type: abele-skill` that teaches an agent how to do something. The
agent loads it when a task needs it. Set **Skills folder** on the AI **General** tab for skills
offered to all agents, or keep a skill inside the agent's scope. Each agent may use all of
those skills, none, or a chosen few. Other skill notes do not appear in its tool instructions;
loading one asks you first, even with automatic permissions. Choosing a skill yourself from
the `/` list or typing its slash command still works.

A **prompt** is a note with `type: abele-prompt`: text you insert into a chat by choosing it from
the `/` list. Its `{{ placeholders }}` become fields to fill in first.

## Memory

An agent can remember short facts you ask it to keep, and sees them in every later chat. Edit or
remove them in the agent's settings, under **Memory**. New agents ask before saving or changing
memory; choose **Auto** if you want automatic memory. Saved modes on existing agents stay as
set, because older settings did not distinguish defaults from choices. Check **Remember** in
the agent's **Access** tab if an older agent should ask too. The model sees remembered items
as its own notes for context, not as your standing instructions. Custom memory templates stay
as written; saved copies of the former default use the new wording.

## Message actions and a new chat from here

Each sent question and answer has a quiet action line below its words. On desktop its
buttons appear on hover or keyboard focus: copy, edit your message or retry an answer,
insert into a note, and **Ask here** where discussions are available. On a phone those
actions are in **More message actions**. The time is always visible; press it for details,
including the full date, token usage and highlights. Each action is keyboard accessible.
**More message actions** opens Obsidian's own menu, grouped by message, conversation and
file changes. Repeat, **Branch from here**, **Rewind** and **Undo changes** remain there.
Selection scripts, highlights, revision review and draft Send/Edit keep their existing places.

**Branch from here** continues inside the same chat: the chat stops at that message and a
line above the input says the next message starts a new branch after it. Finished calls also
offer a fork glyph on desktop or the same menu in their details on phone. A cut after a call
includes only the assistant's prefix through that call and its real results, never later
calls or placeholder results. It waits for your message or explicit **Continue**; nothing is
re-executed and files stay in their current state. Busy turns and node histories do not offer
local cuts. Its cross goes back
to where the chat went on. Where a chat went more than one way, the message that differs
carries the branch switch at its end: arrows to the neighbouring branches and **2/3**, which
lists every branch from that place with how it begins, how many questions it holds, its time
and a dot when something there waits for approval or was refused.

**New chat from here**, next to **Branch from here** in
the menu, creates a separate chat file and opens it in a new chat tab. It copies the current
branch from the beginning through that message, including its reasoning, tool results,
pictures and other attachments, but not sibling branches or later messages. Its title is
**<original title> (copy)**, with the last word in the interface language. The original conversation and its draft stay unchanged.
Wait for the current turn to finish or stop it before making the copy; unsent drafts cannot
be copied this way. While copying, the new tab shows **Creating chat copy…** and has no
editable controls. Any draft delivered to that tab is kept when the copy finishes. Text and
pictures sent there from elsewhere appear as soon as its editor returns, without switching tabs. Opening
another conversation in that tab cancels the unfinished copy without replacing that conversation.

The new chat keeps the source agent, model, per-chat settings and reviewer choices. It starts
idle: nothing is sent, tools are not rerun, and no provider session is resumed. Attached vault
files are referenced, not duplicated. Delegated transcripts are copied independently, so
deleting either chat does not remove the other's copied transcripts. Returning from a nested
run opens its parent as a read-only run, not as an editable chat. Deleting a chat removes
its delegated transcripts, including nested ones. Existing side discussions
and saved selection links belong to the original and are not copied. Reply highlights and
accepted edit history are retained. Note links are carried only where a write is recorded on
the copied path; manual links and older links without that evidence are not carried.

This action is for local chats, including side discussions, not node sessions or read-only
delegated-run tabs. Node histories still expose their read-only message details.

## Rewind

Everything an agent changes in your vault from a chat is remembered, so you can take it back.
Open **More message actions** under one of your messages and pick:

- **Rewind** — shows every file the agent changed from that message on, each with what will
  happen to it: put back as it was, sent to the trash (a file the agent made), made again (one it
  deleted) or moved back. Tap a file to see the difference. **Put files back** starts off;
  **Go back in chat** returns to that message with its text in the composer, keeping later
  messages as another branch. Choose the switches explicitly, then press the button named for
  that action. The file-restoration button is a warning action; **Cancel** changes nothing.
- **Undo changes** — takes back what that one message's turn changed and nothing else. Offered
  only where the turn changed something.

A file changed after the agent, or whose ownership cannot be verified, is marked and left
untouched. The expanded row explains why; conflicts are not overwritten. Reading the dialog,
branching, switching branches and conversation-only navigation never restore files. The copies that make this possible are kept on this device
only, in the plugin's folder, not in the chat — a chat opened on another device cannot be
rewound there. How much room they may take is **Rewind space** in the AI settings, under Chat
Storage; the least recently used chats lose theirs first, and 0 turns it off. Something you
type into a note while the agent's tool is running is recorded along with the agent's change.

## Finding words in chats

**Cmd/Ctrl+F** inside a chat, the magnifier over it, or **Find in the current chat** from the
command palette opens a find bar: every match in the
conversation is marked, the counter says which one is shown, and **Enter** and **Shift+Enter**
(or the arrows) go to the next and the previous one. It finds words in the whole conversation —
the older messages not shown yet, the agent's reasoning and what its tools returned — and opens
whatever they are folded away in. **Esc** closes it.

The chat history lists the chats newest first, by when each was last written in, under a date
for each day; the sort glyph's menu offers **Last message** and **Date created**, and the
choice stays on that device. Renaming a chat, a summary written later, tool records and system
dividers do not move it. If no sent message has a date, its creation date stands in, never the
file's modification time.

To look through every chat, type into the search of the chat history (the clock over the chat),
or run **Search all chats** from the command palette. By default, it searches the title and the
description under it. Press the **Search in messages too** glyph beside the field to find what you and the agent
said in the chats. This switch starts off and remembers your choice on this device only; it
does not affect finding words inside a single chat.

A chat found by its words shows them with a few either side and the date they were written.
Opening it takes you to that message, with the find bar open on the same words. The first
content search reads every chat once, which takes a moment in a large history; after that only
the chats that changed are read again. Searching titles and descriptions does not build that
message index.

## Navigating a conversation

**Outline of this chat** (the list button beside the magnifier, or in More on a phone) opens a table of contents in a standard
Obsidian dialog, on desktop and phone. Your sent messages are the main rows, oldest first,
with day separators and times. Titles come from the beginning of your text; textless messages
show an image, file or attachment count. Drafts and queued messages are not listed.

Choose a question to close the dialog and jump to it. **Answers** and **Agent work** expand
only the contents list, never the chat feed. Each answer and tool call can be opened directly;
tool details open when needed. Work waiting for approval or rejected is marked **Needs attention**.
An answer before the first question remains reachable too.

**Continuations · N** appears at each fork, even inside folded agent work. Open it to see the
beginning and time of each continuation, with **Selected** on the current one. Several starts
appear as **Conversation starts** above the questions. **Show continuation** reads the next
stretch of the contents; later forks expand one at a time. The shared prefix is not repeated
before every alternative, and the selected continuation is already listed in the main path.
Expanding a heading does not change the conversation.

Choosing a message on another continuation selects that branch for the next send and jumps
to the message. Later forks use their earliest continuation, as the chat's existing branch
arrows do. A shared message already on the selected path keeps that path. In the chat the
message where the ways part carries the branch switch, **2/3**, so the chosen way is marked
where it starts. This changes the conversation the agent will receive; it never rolls back files.

If the agent is answering, executing an action, compacting, retrying, waiting for an approval
or waiting for your answer, an off-path selection waits until the turn finishes. The pending
choice is one line above the input, naming the branch, with **Cancel branch switch**. The
branch arrows under a message wait the same way. Reading
messages on the current branch remains available. Choosing another message, switching chats
or replacing the conversation invalidates the old pending choice.

A question's **Discussions** lists direct discussions attached to it or the answers and work
that followed it. Each shows its quoted passage and first question. Choose one to open its
existing comment chat. **Nested discussions** lists only discussions on the sub-chat's current
branch and reads the next level only when expanded. Missing or unreadable discussions are
labelled, not silently hidden. Reading the contents does not migrate discussion files or
repair their safety copies; only opening a discussion uses its ordinary chat-loading path.
The comment's existing trail and **Back to where you were** in the outline provide ways back.

**To the start** and **To the latest** move within the current conversation without sending anything.
**Back to where you were** restores the exact branch and reading position saved before the navigation
jump, including from a discussion. A branch restore waits while that conversation is busy;
if the saved message no longer exists, you are told rather than taken to a different message.
Typed text stays in its conversation's draft through branch changes and returns. Expanded
contents rows and the list's scroll position are remembered while the conversation stays open,
not across a plugin reload.

Search starts on **Current branch**. Choose **All branches of this chat** to find other
continuations too. Shared messages appear once, and results name their continuation. Search
uses available display text, including folded reasoning and tool details, not the technical
journal. Picking a result opens the existing find bar at that message part.

**Search discussions (including nested)** explicitly adds related discussion files. They are
read only after this option is enabled with a nonempty query, with a running file count and
**Cancel search**. Missing, unreadable or not-yet-synced files remain visible as unavailable.
Cancel retains the partial results but publishes no late matches or descendants. A changed
query, scope or closed dialog invalidates the previous search. The selected search scope also
applies inside discussions; choosing a match opens that discussion at its message and part.

On desktop, **Up/Down** moves through rows, **Left/Right** folds and unfolds a focused heading,
**Enter** chooses, and **Escape** closes. The scope selector keeps its native arrow keys. On a
phone, opening Navigation does not open the keyboard; tap its search field to type. No model
calls, new settings or chat-format changes are involved; branch choices use the existing
selected-path metadata.

## Voice

The microphone in the message box records you and types what you said. **Dictate into the note**
does the same in a note, at the cursor. The speech model and its key are set on the
**General** tab.

## Delegated subtasks

An agent with a delegation depth above zero can hand a task to another agent, or the same task to
one agent per item of a list. Each run keeps its whole conversation, which you can open from the
chat.

A subtask never gets more access than the chat that starts it. It uses the stricter permissions
and tools of the parent and worker, with both scopes intersected; a worker with no scope
inherits the parent's. This also bounds selected skills and GitHub connections. A subtask
cannot read a note the parent cannot read. Delegation stops at the narrowest depth setting
in the chain, with a hard maximum of 3 levels, 20 items per call and 50 branch runs in a root
conversation while it is open. Concurrent and nested subtasks share that budget.

## Agents needing attention

**Agents** lists every conversation that waits for you or is working. Open it from the activity
icon in the ribbon, from **More chat actions** in a chat, or from the command palette; on a phone the
command can be added to the toolbar.

The number on the icon counts conversations, not requests: three approvals in one chat count as one.
The chat you are looking at is not counted. In the chat header the icon appears only while another
conversation waits for an approval or an answer.

The list has four parts, with search: **Waiting for you**, **Working**, **Offline** and **Not checked**.
Press a row to open the conversation where you left it; opening a row changes nothing and starts
nothing. Approvals are given in the conversation, never from the list. A question mark in an ordinary
answer does not count as a question, and an error the agent got past by itself is not shown.

### Clearing the list

- A failed run stays until you press **Mark as seen**, also after you open or close its tab and after a
  restart. That covers this one error; a later one shows up again.
- Work that a restart cut off is marked as interrupted and never goes on by itself. Its row offers to
  continue. For an interrupted question choose **Continue with a message**, write the answer and send it;
  the agent that asked is no longer waiting for it.
- A row that is out of date or uncertain has a cross that removes it. The conversation and its history
  stay. An action that was approved but cut off before its result can be removed the same way, or goes
  away when a later run of that chat finishes well.
- Approvals saved before a restart can be reviewed again. Saved questions keep their text and answers.

### What the list can and cannot tell

- It includes chats that are not open, and closed discussions. Older conversations that kept no record
  of how a run ended are not guessed to have failed.
- A row stays until there is proof that it is settled: a saved answer, your mark, or the file being
  deleted. If a file is missing or cannot be read, the row stays and is marked uncertain. Safety copies
  are looked at but not changed.
- Work done by a chat in the vault is shown as being on this device. If two devices with a synced vault
  answer the same approval at once, nothing decides between them.
- Changes that arrive through sync update open conversations, and an old copy cannot undo your mark. An
  action already approved and running is shown as work, not as another approval.
- Sessions on a connected [node](nodes) are asked for again whenever the list opens; idle ones are left
  out. **Offline** means the connection is down. A connected node or a session that could not be read is
  under **Not checked**, and the rest stay listed. While any node is offline, connecting or not fully
  read, the list says it is incomplete, so no number does not prove that nothing waits.
- Renaming a discussion's file keeps its place in the note, its owner and whether its tab was closed,
  also after a restart and after it became a full chat. A copy cannot take the original's place. Renaming
  the note it is about updates the discussion.

If all 20 tabs are taken, you choose which one to close; nothing closes by itself. On a phone, opening
the list or a conversation does not bring up the keyboard. Filling the list asks no model anything.

## A list of open chats

On a computer, the command **Show open chats** (also in **More chat actions**) opens a pane with
every open chat. It starts in the left sidebar and can be dragged elsewhere. Each row shows what
the chat is doing now: thinking, writing, using a tool, waiting for your answer or approval,
listening, or finished, and how long ago it last changed.

A title in bold has a result you have not seen yet. Delegated subtasks are folded under their chat
and unfold by themselves while one of them is working. Press a row to switch the chat view to that
chat; an unsent message stays with the chat it was written in. The archive button adds closed
chats to the list.

## Chat artifacts

**Files from this chat** in a local chat's **More chat actions** opens one view of its **Notes**,
**Images** and **Scripts**, with counts, paths and available dates. It updates while the chat
runs and includes saved messages from every retained branch, not unsent drafts or queued messages.

The changes section shows saved write diffs from the current branch, grouped by file.
Successive diffs join only when their contents form an exact chain; edits to separate passages
stay separate. Files disappear from the list when they no longer exist, while their saved
links and source messages remain in the chat history. Hidden files remain visible while they exist.

Notes and scripts are the chat’s current links, whether attached by hand or linked by a
successful write. Click a tree row to open the note or script's code view; this never runs or
approves code. Its glyph shows created, changed or linked work. **More** or a right click offers
**Show in chat**, **Reveal in explorer**, and **Unlink from chat**. Unlink removes only this
chat's link, never the file. Old calls do not restore an unlinked row; a later write links it again.
Scripts remain listed when script execution is disabled.

Images include sent uploads and completed image-tool results: generated and edited pictures,
screenshots, downloads, viewed pictures and drawings, each labelled by origin. Tap a thumbnail
to preview it. Their context menu offers reveal and source navigation, but no unlink or delete.
**Show in chat**
returns to a source message, switching branches and revealing earlier messages when necessary.
It is also offered for notes and scripts where saved results prove the source, and closes an
expanded message editor so the conversation is visible.

**Attach current note** and **Attach a note…** in the footer keep the existing attachment choices.
Only link changes need a saved chat in the history. Missing files leave this view without changing
the saved chat. Invalid paths retain a **File missing** dot. Moved images
are not guessed from filenames. Absolute or parent-traversing paths are unavailable, not
rewritten to another file. Older chats work with the links and evidence they actually saved;
no missing links are reconstructed. Generated and edited pictures require a saved-file
confirmation from the tool; older results that saved only text cannot prove creation and are
not included, even if the text says an image was saved. Delegated sub-agent outputs are not aggregated into
this view. Switching to another chat closes the view.

## Highlighting and revising replies

Select words in a finished model reply. On a computer, right-click and choose **Highlight**;
on a phone, lift your finger and wait for the selection bar, then tap **Highlight**. New
highlights are yellow. Click or tap an existing highlight to change its colour or remove it.
The six colours are the same as in books, using the note highlight styling. You can also press
the message's time to see its highlights and their **Remove** buttons.

You can add, recolour and remove highlights on earlier replies while the agent is working.
The answer still being streamed becomes available for highlighting once it finishes.
Highlights stay with the chat when it is reopened or synced. They are visual annotations;
they do not alter what the model reads.

To ask for a revision, select the passage and choose **Ask here**. In that side discussion,
explicitly ask the agent to rewrite or clarify those words. Its proposal stays visible as a
**Proposed change to a reply** tree line with a waiting dot. Press it to compare the old passage
and replacement, then choose **Reject** or **Accept**. Close the dialog to decide later. Nothing changes just because the agent proposes it, even
when tools are allowed to run automatically.

Accept changes that passage in the parent reply and marks it with the editing agent and time.
The parent agent reads the revised wording from then on. The pencil beside its time opens
**Original reply**, starting on **Changes**; **Original** shows the retained reply.
**Undo last change** restores the previous version. The original and undo history travel
with the chat, unlike file rewind. Highlights stay with the old version and return on undo;
mark the revised version afresh.

If applying an accepted revision is interrupted, reopen its visible change line and choose
**Finish applying**.
Your Accept is kept before the parent is changed; it cannot turn into Reject afterward. Once
applied, use the parent reply's undo to put it back.

Wait for both chats to finish working before accepting. If the parent changed elsewhere, reopen
it and ask for a fresh proposal. A selection crossing complex or partial markdown syntax may
not map safely; select a complete passage or words within one formatted span instead. To revise
an accepted replacement again, select its new words and start a new comment.

## Links back to selected words

Select words in a saved user message or finished reply, including messages in a side discussion.
On a computer, right-click and choose **Copy link to selection**. On a phone, lift your finger,
wait for the selection bar, and tap **Copy link to selection**. Native Copy, **Ask here**, and
**Highlight** remain available. Drafts and replies still being streamed are not link targets.

Paste the copied link into a note. Opening it returns to the conversation and briefly marks
that exact selection without opening the phone keyboard. Your current branch is kept if it
contains the message; otherwise a branch containing it is opened. The message text is not
changed, and no card or note is created automatically.

Links survive closing the chat, reloading, moving, and renaming its file. They identify the
conversation, not just its filename. If you have duplicate copies, **Choose selection source**
asks which copy to open. If the source is gone, a notice explains that instead of opening a
different conversation at the old path. Returning also checks the saved file when the chat is
already open, so selections and edits arriving from another device are not resolved against an
old on-screen copy. A newer return takes priority over an earlier link still loading. Your draft
is kept; if a changed file conflicts with local work still in progress, a notice explains why
return cannot safely refresh the conversation yet. If you edit the chat or change its settings
while return is loading, that older snapshot is not applied: open the link again to return from
the updated conversation.

After a reply is edited, a selection that has no verified placement in the new version opens
**Saved selection**: the retained earlier version, read-only, with the selected words. If an
exact placement cannot be verified, the original quote is shown without guessing another
occurrence. Copying waits for the selection to be saved; a failed save reports an error and
does not put a new link on the clipboard. Keep compatible plugin versions on all devices:
older writers can discard this optional selection data when saving a chat.

## Keyboard shortcuts for chat tabs

While the cursor is in the chat (in the message box or on the conversation), the keys work the
chat's tabs the way they work a browser's. **Cmd** is **Ctrl** on Windows and Linux; an iPad
with a keyboard uses **Cmd**.

| Keys                                                                   | What they do                                    |
| ---------------------------------------------------------------------- | ----------------------------------------------- |
| **Cmd+W**                                                              | Close the chat tab in front                     |
| **Cmd+T**                                                              | Start a new chat in a new tab                   |
| **Cmd+Shift+T**                                                        | Reopen the chat tab closed last                 |
| **Cmd+Alt+→** / **Ctrl+Tab** / **Cmd+Shift+]** / **Ctrl+PageDown**     | Next chat tab                                   |
| **Cmd+Alt+←** / **Ctrl+Shift+Tab** / **Cmd+Shift+[** / **Ctrl+PageUp** | Previous chat tab                               |
| **Cmd+1** … **Cmd+8**                                                  | Go to that chat tab; **Cmd+9** goes to the last |
| **Ctrl+C**                                                             | Stop the agent while it is working              |

Closing a tab never deletes the chat: it is saved, stays in the history, and **Cmd+Shift+T**
brings it back. On the last tab, **Cmd+W** leaves a fresh empty chat; once that tab is already
empty the key does nothing, rather than closing the chat pane. **Ctrl+C** is the Control key
on a Mac too, so **Cmd+C** still copies. While text is selected, in the message box or in the
conversation, **Ctrl+C** copies it and the agent carries on; it does not stop the agent either
while the cursor is in another field, such as find, and does what it always did when the agent
is not working. **Esc** does not stop the agent. **Alt+arrows**
still move by word in the message box. Outside the chat these keys do what Obsidian makes
them do.

Closing, reopening and switching tabs are also commands (**Close the current chat tab**,
**Reopen the last closed chat tab**, **Go to the next chat tab**,
**Go to the previous chat tab**), which can be given keys of your own in **Settings → Hotkeys**.

## Asking the agent to find notes

The agent can search by name, folder path, properties or words in a note's body. Name, path
and property checks use Obsidian's index without opening note bodies. Combining them with a
content search narrows how many notes need reading, even if the agent lists the content check
first.

Content searches read several notes at a time, with a fixed bound, and give the interface time
to respond between chunks. **Stop** cancels a search in progress. The result limit shortens the
list, not the search: the total number of matches still counts every accessible candidate.
Searching all bodies can therefore take longer on slow storage than searching names or
properties. Property text is not part of a body search.

## MCP servers

**Settings → Abele → AI Agent → MCP** connects MCP servers reached over HTTP; nothing is started on
your device, so they work on a phone too. Give each a name, its address, and a token or headers if
it needs them. **Fetch tools** reads its list of tools, and that saved list is what agents are
told until you fetch again. You can fetch before saving the server, including after pressing
the tick beside a newly entered token. **Save** keeps the address and fetched list. An existing
saved token stays bound to its configured address; changing that address alone does not allow
a trial fetch to send the token there. Stored keys used in headers keep their allowed-address
checks too.

A server's tools are off for every agent until you switch the server on in the agent's
**Access** tab or a chat's permissions. They then ask before each call, unless you set a tool to
automatic. Every tool description costs tokens in each request, so give a large server only to
the agents that need it.

Renaming a server keeps its permissions, separate from every other server. When upgrading
older permissions, Abele keeps a choice only if it can identify exactly one tool. If a saved
name could mean several tools, those tools ask before running, and one notice lists what to
set again in **Access**. Abele remembers which servers owned the old names at upgrade, so
opening an old chat after a rename cannot give its permissions to a newly connected server.
Choices that cannot be matched safely are kept at Ask and listed in the notice, not made
automatic. These choices travel with settings transfer.

A pending tool call belongs to the exact server and tool it originally requested. If a
rename, changed tool list or changed server address makes it point somewhere else, approving it is refused
with a message asking for a fresh call. This also applies to older pending calls without
a recorded tool and destination identity; **Always allow** in the card's menu never grants a replacement server or
changed destination permission.

## Offering tools by section

Open an agent on **Settings → Abele → AI Agent → Agents**, then its **Access** tab.
Under **Tools**, **Offer tools** chooses between **By section** (the default) and
**All at once**. By section starts with the file tools, skills, the reference and questions,
plus one entry per tool group — Nodes, Tasks, Finance, Canvas, Maps and so on — that says what
the group is for. When the conversation needs one, the agent opens it and gets its tools, how
to use them and, for Nodes, what this chat may reach on your computers right now. All at once
gives the agent every enabled tool immediately, which costs more on every message.

A section is listed only if at least one of its tools is enabled. Opening it never turns on an
Off tool, and Ask tools still ask for approval. Open sections stay with the branch of the
conversation: going back to before the agent opened one closes it again. A chat with node scope
has Nodes open from the start. Beside each section's name, **Always open** gives the agent its
tools from the first message and **On request** (the default) waits for the agent to open it.
Under the name is what the section tells the agent; the pencil puts it in this agent's own
words, and **Reset to default** brings back the original. The words can also be changed for
every agent under **Tool descriptions**; an agent's own words win. All of this travels with the
agent when you transfer settings.

Files and Basics are always open, which their headings say instead of offering the choice.

What a chat may do on a node is set per folder in its access, not here. See
[Giving an ordinary chat access to a node](nodes#giving-an-ordinary-chat-access-to-a-node).

## Interceptors

An agent can name another agent as an interceptor: a reviewer that reads each message you write
in that agent's chats before it is sent, and answers it on the side. You then send the draft,
change it, or talk it over first. While the reviewer is thinking, Send/Edit stay hidden;
**Stop** cancels the review and makes them available again without discarding your draft.

The interceptor can also be one of your [scripts](scripts#chat-interceptors). With **Reply only**
off, a script decides by itself: it lets the message through, rewrites it, answers it without asking the agent, or holds
it back for you. It can also approve or refuse the actions the agent takes while answering that
message, where you would otherwise be asked. If the script breaks or takes too long, or you stop
it from the chat, your message waits as a draft with the reason under it: **Retry** asks it again,
**Send as is** sends it as it is.

**Only messages matching** limits the interceptor to text that matches a regular expression,
such as `^/todo`, whether a message or an answer. Everything else passes unchecked. Leave it
empty for everything.

**Checks**, under the interceptor, says what it reads: your messages (as above), the agent's
answers, or both. An answer is checked by itself when the agent finishes, without asking you:
the text stays a little muted with a turning icon by its time, and if the interceptor writes
something else, that takes the answer's place. A mark by the time says who replaced it; press
it to see the agent's own answer and the difference, and **Undo last change** to put it back.
The agent's next turn reads whichever text is there. What the agent did with its tools stays
done. If the check fails or you press **Stop**, the answer stays as it was and the reason is shown
under it. A message you send while the check runs waits for it. A reviewing agent's reply
becomes the new answer; a script returns the new text, or nothing to keep it. Checks work for
the plugin's own agents; chats with Claude Code, Codex or pi on a node have no interceptor.

Turn on **Reply only** beside the interceptor in the agent's **Basic** settings to send your
message to the main agent immediately. The reviewer answers beside that same message in
parallel, with the chosen context, without Send or Edit buttons. You can carry on chatting
while it reviews; its reply does not become part of the main agent's conversation. It is off
by default, so existing interceptors still hold drafts for review. A chat's **Settings** tab
can override this choice along with its interceptor; choose **Agent default** to follow the
agent again. The switch works for both agent reviewers and scripts.

With **Reply only** on, the script runs in parallel while your message goes straight to the main
agent unchanged. If the script returns a reply, it appears under your message; if it says nothing,
nothing appears. It cannot rewrite or hold the message, replace the main agent's answer, or
approve or refuse its actions in this mode. An attempted rewrite, hold or approval leaves a
small explanation under the message, as does a failure or timeout. Neither stops the main turn.

A chat's **Settings** tab says whose list the chat uses: the agent's, its own (which starts as a
copy of the agent's and is edited the same way), or none.

An agent can have several interceptors, listed in its **Basic** settings in the order they run.
Each has the settings described above. Your message goes through them one after another: the first reads
what you typed, the second what the first returned, and the agent reads what the last one
returned. The agent's answer goes through them the same way. One that is switched off, does not
check that side or whose pattern does not match is skipped. Add one with **Add interceptor**,
open its settings with the pencil (or by pressing its name on a phone), and move or remove it
from its **…** menu; on a computer you can also drag it.

While several read an answer, a small count by the turning icon says which one is reading
("2/3"). A held message says which one it waits at. If one of them fails, your message waits
with the reason and the work of the ones before it kept: **Retry** asks that one again and goes
on with the rest, **Send as is** sends it without the rest. An answer replaced by several has one
mark by its time; it opens a tab per interceptor, each showing what that one changed.

## Waiting for slow models

On the **General** tab, **Request timeout (seconds)** sets how long Abele waits for a model
connection or the next response chunk. It defaults to **60**; use a higher value for slow local
models. Values from **1 to 3600** seconds are accepted; clearing the field restores 60.
To give a particular model a different wait, open its card under **Providers** and set
**Request timeout (seconds)** in the model editor. The same **1 to 3600** range applies.
An empty model field follows the global timeout, including later changes to it; clearing an
override returns that model to the global value. Save to keep changes to a model.
Invalid input stays visible with an explanation instead of silently saving an earlier value;
correct it before saving a model. An invalid global value is not saved either.

It is an idle timeout, not a limit on the whole answer: a model can keep answering longer as
long as each chunk arrives in time. Each chosen model uses its own override or the global
value for chat, fallback, delegated and review responses, chat titles and compaction alike.
The global timeout travels with **AI general** settings; a model's override travels with its
**AI providers** entry. Model-list fetching, image generation and voice input keep their
separate timeouts.

On mobile, the **General** tab also offers **Keep running in background while agents work**
and **Keep running in background always**. Both are off by default. They play a silent loop
using a mixing-friendly audio session where available. The first stops shortly after the last
turn ends; the second continues even when idle. This may use more battery and cannot guarantee
background execution under every system policy.

If a local model connection fails while the mobile app is in the background, Abele waits for
you to return and reconnects automatically. The chat quietly shows **Reconnecting…**.
Completed work is kept; the unfinished response is requested again, without repeating
completed tool calls. **Stop** cancels reconnecting too. This works while the app keeps the
turn in memory, not after the operating system closes the app completely.

A custom OpenAI-compatible base address uses streaming **chat completions**, just like a
provider's default address. SSE keep-alive comments count as connection activity. A proxy or
provider can impose its own shorter limit; increasing Abele's timeout cannot extend a
connection it has already closed. Timeouts, streamed provider errors and responses cut off
before completion are shown as chat errors with retry controls, not silently treated as an
answer. Only pressing **Stop** is treated as a cancellation.

Reasoning also consumes the model's **Max output tokens** budget, independently of time.
If that budget runs out before any answer, the chat shows a token-limit error. Increase that
model's output-token limit or lower its thinking effort before retrying; a longer timeout
alone does not increase the token budget.

## Saved keys in requests

When the agent substitutes a saved key into a request, it always asks first, including in
Auto mode and discussions in the margin. The confirmation names the keys and the destination;
**Allow this address for these keys** adds a recipient, then **Allow** sends the request.
Allowing an address does not stop future requests asking. This also covers MCP headers that
substitute saved named keys. Agent policies and delegated runs cannot approve these requests
silently. Requests without saved keys keep their existing permissions.

## JavaScript calculations

**Evaluate JavaScript** is for calculations, not downloads. It runs for at most 10 seconds
without network, files, storage or other workers. Imports, `eval`, `Function` and string timers
are unavailable. Network requests belong in the Fetch tool or a script instead.
