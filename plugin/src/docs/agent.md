# The agent

How an agent in this plugin is configured, and what limits it is working inside. Worth reading
when a person asks why something was refused, or why a chat behaves differently from another.

## Agents

An agent is a named configuration: which model it talks to, what its system prompt is, which
tools it may use, what part of the vault it can see, and how far it may delegate. Chats pick an
agent; a chat can override the agent's model and permissions for itself without changing the
agent.

A **utility agent** is hidden from the chat picker. It exists to be called by scripts,
delegation or interceptors rather than talked to directly.

## Models

Three model choices per agent:

- **Model** — what it talks with.
- **Fallback model** — offered as a retry when a request fails, and used automatically in a
  delegated run where nobody is there to press a button.
- **Background model** — for the plugin's own work on that agent's chats: their titles, their
  descriptions in the history and the recaps shown under notes. It does not compact them. Unset, the plugin-wide Background Model setting decides; unset there too,
  the chat's own model does it.

When a request fails on something transient — 429, a 5xx, a dropped connection — the chat can
retry on its own with a growing delay, if that is switched on. A rejected key or a malformed
request is not retried.

## Permissions

`confirm-all` asks before every action. `allow-edit` lets file edits through and asks about the
rest. `allow-all` asks about nothing. Each tool can additionally be set to `off`, `ask` or
`auto`, which is how a person switches off, say, web access for one agent.

Each tool call carries its own chat's scope and agent, even while other chats run tools at the
same time. Switching tabs or another chat finishing cannot change that access.

Being refused is not a failure to work around. Say what was refused and why; do not look for
another tool that does the same thing unwatched.

## Scope

Scope is the part of the vault an agent can read and write. It is built from entries of four
kinds: a **file**, a **folder**, a **pattern**, or a **group**.

A group entry is the powerful one: it grants everything linked to that group through `groups`,
and everything under those, at any depth. In a flat vault this is how a person grants "this
project and all its notes" without a folder for it. Membership follows the link destination
Obsidian resolves from the note containing `groups`: a short or partial link works even with
namesakes elsewhere when it resolves to this group. A link resolved elsewhere or nowhere grants
no membership in this group. Only links in `groups` count, not body mentions or other properties.
The same rule applies to the scope editor's group preview.

`fullVaultAccess` turns the scope off entirely. If a path is outside the scope, the tools will
refuse it — that is the plugin working, not a bug to report.

A chat can reach one file more than its agent: the person attaches it, or starts the chat with
**Chat about this** on a note the agent cannot see. That note is added to this chat's scope as a
file entry and saved with the chat; the agent's own scope is not changed.

A message that links to notes arrives with a line at its end saying which path each link
resolves to (`"Budget" is Projects/Budget.md`), for the notes the chat can reach. The person did
not type that line and does not see it; use the path, not the name, with the tools.

Chat files (`.abchat`) are never in a scope, whatever the entries say: a chat file holds every
note its own agent read and everything its tools returned. With the whole vault open, `read` on
one gives only what was said in it, the same as an attached chat.

## Chats

On desktop, **Show open chats** opens a movable pane with the open chat hierarchy, activity and
unread results. Selecting a conversation reveals the chat view. The archive button includes closed
chats and hidden folders. The pane closes independently of the conversations it shows.

Ordinary local chats can receive a context notice at the agent's configured threshold and
again after another 50,000 tokens of growth. Update your working notes if you use them,
then call `compact_context` with what to preserve. Continue the current task after the
outcome. The same tools and notices are available when an ordinary chat wakes to handle
new work. A finished turn waits for the next ordinary turn. Delegated runs, unattended
automation, comments and native node sessions have their own existing behavior.
If the 90% automatic fallback leaves the context as it was, a proactive notice can still
ask the agent to compact older work from the current turn. At 95%, a chat with proactive
compaction enabled can try that same selection automatically. Another attempt in the
running turn waits for 50,000 tokens of growth.

Chats live in the vault as `.abchat` files, so they survive a restart and can be searched. A
long chat can be compacted: the older turns are replaced by a summary and the conversation
carries on. The chat's own model writes that summary, with the chat's own system prompt, not the
background model.

The chat's **Jump to latest message** arrow appears when the reader scrolls far up. It returns
to the newest message and resumes following the reply in both ordinary and node chats.

Writing to a note links this chat to it: the note shows a card for every chat that changed it,
so what you do here is visible from there afterwards. Reading a note links nothing.

The person can attach another agent chat to a message, the way a note or an image is attached.
What arrives is the conversation only: what the person and that chat's agent wrote to each
other, under a line naming the chat. Its tool calls, what they returned and its reasoning are
left out, so a note the other agent read is not shown to this one. What that agent quoted in
its own replies is part of what it wrote, and does come through.

The person can **reply** to the agent's answers, as in a messenger: a whole answer, or words
selected in it. Each place replied to stands in their message as a chip where they put it, their
own words before and after it, and one message can reply to several places. The agent is not given
its words again. Over the person's text comes a block of links, then the text with `[reply N]`
where each place stands:

```
<reply-links>
…
[reply 1] message <id>, characters 120-184, begins: <at most eight opening words>
[reply 2] message <id>, the whole message, begins: <at most eight opening words>
</reply-links>

[reply 1] Why so? [reply 2] And this?
```

`characters` are offsets into the rendered text of that message, as the person saw it. The same
block reaches every agent: a model behind a chat-completions endpoint and an agent run by a node,
Claude Code included.

A chat can also be a **comment chat**: one anchored to a passage in a note. It starts on the
agent named by `commentAgentId` and the person can point it at another from the chat's own
header, so each comment runs on the agent it was given. It is scoped to the note it is anchored
in on top of that agent's own scope, and is told at the start of every turn where it is — the
note, the quoted passage, the paragraph around it. Its file lives in the comments folder rather
than the chat folder.

A comment is read where every chat is read: as a tab in the AI sidebar, opened by pressing the
marker's icon in the note. One at a time — a second marker pressed replaces the tab rather than
adding one. Everything an ordinary chat can do it can do, and one thing more: what the person
types can be *kept as a note* instead of sent, so not every user turn in a comment was a
question. Opening one as a full chat keeps the anchor and the file where they are, moves it
into the chat history and takes `edit_selection` away, because from then on it is an ordinary
chat: the marker stays in the note and leads to it.

A comment can also be asked about a message inside a chat — an agent's answer or the person's
own message: the person selects words in it and picks **Ask here**, or picks it with nothing
selected to ask about the whole message. It opens the same way, as a tab, but it runs on the
**chat's own agent** with that agent's scope, not on `commentAgentId`. It is told the chat's
title, the selected words, the message they are in and what was said before it in that chat —
only what the person and the agent wrote, like an attached chat, never tool calls, their
results or reasoning. The chat file itself is not in its scope and it has no `edit_selection`:
a message in a chat is not something to rewrite.

The same works inside a comment: a message in one can be asked about in turn, and so on to any
depth. The new comment runs on the agent of the comment it came from and is told that comment's
messages the same way. The levels above that are named, not carried: the words each one was asked
about and where — so the chain costs a line per level, however deep it goes.

An explicit branch after a completed local call sends only the assistant's prefix through
that call, with its actual results; later calls, outputs and image injections are not part
of that branch's model context. Stored-result reads respect that boundary too. Branching
starts no agent turn, re-executes no earlier call and never changes files. The person writes
a new message or explicitly asks to continue. Files still reflect their current state, not
a historical snapshot. Streaming, execution and pending decisions block the cut. Node
sessions do not offer local branching.

The conversation presents reasoning as a Thinking/Thought disclosure and consecutive tool
calls as one work line grouped by kind. These are presentation only: every call retains its
own arguments, result and approval identity. The person opens the work line and a call's
icon to inspect that evidence. Approval cards use Deny, Allow and Stop; permanent tool/write
choices and argument editing are in the card's menu, not additional permissions. A question
card offers options or an answer typed in the composer. Skipping ends the pending questions.
The access glyph opens the chat's existing scope settings; its count includes node grants
but does not expand or replace any grant. An empty access set is still visible for editing.

## Delegation

An agent can hand a self-contained piece of work to another agent with the `delegate` tool. The
sub-run has its own agent and conversation. For existing files, its scope is the intersection
of the target scope and the parent's captured access. An empty target scope inherits.
Permissions and tool modes take the
stricter value captured at the start of the branch, and GitHub connection rights and skill
selection are bounded too. Changing the executor's settings while a branch runs does not
raise that branch's captured permission mode. Scope snapshots keep the granted entries fixed,
and refresh their file inventory as the vault changes.

A tool that successfully creates a new vault file gives the creating run access to that file,
even outside the parent's scope. The access follows a rename and expires on deletion. A nested
run's ceiling includes the direct caller's live grants at dispatch. Overwrites and paths named
in a result confer no access. The caller still needs its own access to read a returned file.
Chat logs and `.abcomment` files earn no creation grant. Ordinary chats save the file entry
with their workspace scope. Delegated runs keep only the live file identity for new outputs.
A node-hosted nested run receives the caller's grants only during live dispatch on the same host.
Saved vault runs reopen as read-only transcripts.

`maxDelegateDepth` counts from the root and the narrowest chain limit wins.
A limit of 0 forbids delegation. Hard limits are 3 levels, 20 items per call and 50 branch runs per
root conversation while it is open, shared across concurrent and nested calls.

Delegate when the work is genuinely separate — a long search, a second opinion, a job needing
different expertise within the same access. Do not delegate what is one tool call away.

## Skills

Skills are notes with `type: abele-skill` describing how to do something. Only selected grants
access by name across the vault. All skills offers enabled skills in the configured skills folder and chat
scope, or throughout the vault when no folder is configured. No skills offers an empty list.
With duplicate names, the folder wins, then chat scope. A selected name with multiple matches
outside both locations requires approval for that call. Loading any skill outside the offered
list asks for approval even under allow-all. Unattended runs cannot approve it. Load matching
skills with the `skill` tool. Loading a skill does not widen chat scope.

## Image attachments

When you add pictures to a vault chat, the composer inserts a link to each picture at the
caret. The links let you refer to individual pictures in the same message. Open a picture's
context menu to insert its link into the composer or copy the link.

An attached picture arrives as model image input and a text label with its vault path and,
when shorter, the link used in the composer.
Use that exact path, relative to the vault root, with image tools; do not invent a temporary
path or treat the image input as the only copy. The picture is a real vault file and is added
to this chat's scope. `read_image` shows it again; `edit_image` takes its path in `source` and
saves a new image. The result appears as a clickable preview under the tool call. To include
an existing image in your reply, use `![[Attachments/sample-image.png]]` with its actual path.
Text `read`/`write`/`edit` tools are not binary image editors. Pending imports belong to the
conversation that started them, not its tab: loading or resetting the conversation cancels
its pending attachments. Drawing returns and draft edits preserve unrelated imports. Send
waits until the current draft's imports finish, including after viewing a delegated run,
receiving new composer text, or closing and reopening the whole chat panel. Draft text,
attachments and pending imports belong to the conversation session, not either UI component.

HEIC/HEIF imports become PNG only when the platform decodes them natively (iPhone/iPad).
Then only the PNG is attached and sent to the model; refer to its labeled path. External
converted imports keep only PNG; an existing vault HEIC stays beside its PNG copy. On a
platform without native decoding, such as desktop, HEIC stays an ordinary binary file, with
a `[File attachment: <path> (HEIC/HEIF; not converted)]` label and no model image input.
Do not claim to see its pixels or use text tools to edit its bytes; conversion is available
on iPhone/iPad. Its original file is never deleted. Pending pictures open in the plugin's preview; Draw opens a drawing tab, whose
**Send back to the chat** replaces the pending original with the saved drawing, keeping the
rest of the draft. Drawing from a sent message attaches a new picture instead.

## Interceptors

An agent can name another agent as an **interceptor**: a reviewer that reads each message the
person writes in that agent's chats before it is sent, and answers it in a side conversation.
The person then sends the draft on, edits it, or talks it over with the reviewer first. Any agent
can be one, utility agents included, except the agent itself. **Interceptor context** says how
much of the conversation the reviewer sees: the message only, the last few preceding messages,
or all preceding messages. During a holding review, Send/Edit are hidden but the chat's Stop
control cancels the reviewer and restores those actions without discarding the draft.

The interceptor can also be a **script** whose header says `// @interceptor`. It is shown the
message and the chat around it — the conversation so far, what was attached, the note open in
the editor, the agent's settings — and what it returns decides: send the message as written,
send a rewritten one, answer it itself without asking the agent, or hold it back as a draft for
the person. Beside a send it can answer for the person on the tool calls of the turn that
message starts — approve or refuse them where the person would have been asked. Such approval
reaches the actual tool, including a foreign skill and calls behind a manually approved queue
head; it applies only to that turn's decided calls, not other skills or later turns; with several
scripts, the last one that answered for tool calls is the one whose answers apply. A script that
fails, runs out of time, is stopped or waits to be confirmed on this device holds the message with
the reason shown under it, never losing it: Retry asks it again, Send as is sends it unchanged.
The script API reference (`script_api_docs`) has the whole contract under `message` and `chat`.

**Only messages matching** narrows either kind to messages matching a regular expression, written
bare (`^/todo`) or as `/pattern/flags`; the rest go straight to the agent. Empty means every
message. A pattern that does not compile is refused when set and, if one arrives anyway, lets
every message through to the interceptor.

**Checks** (`interceptorChecks`) says what the interceptor reads: `message` (the person's messages,
the default and what every interceptor did before), `answer` (the agent's finished answers) or
`both`. Checking an answer is automatic and asks nobody: when the agent's turn ends with a final
answer, the interceptor reads it before anything else happens in the chat; the answer is muted
with a turning glyph meanwhile, and Stop cancels the check. A script returns nothing to keep the
answer, a text (or `{ text }`) to put in its place, and may add `{ note }`, a line shown under
the answer. An agent reviewer is given the answer with the configured context, and its whole
reply takes the answer's place; an empty reply, or the same text, keeps it. A replacement is
stored as a revision of the reply (`by: "interceptor"`), one per interceptor that replaced it:
the chat shows it with the replaced-answer mark naming the interceptor, the original stays in the reply window with **Undo last change**,
and the next turn, a retry, a branch and an edit all read the replacement as what the agent
said; undone, they read the agent's own text again. Only the final text changes; tool calls and
file changes made during the turn stay done. A failure, a timeout or Stop keeps the answer and
says why under it. A message typed during the check waits until it is over. **Reply only** is
about messages and is hidden when only answers are checked. The pattern is tried on whatever is
being checked. Delegated runs never check answers. Only the plugin's own agents have an
interceptor: node sessions (Claude Code, Codex, pi) keep their own history on the node, and
neither kind of check runs there yet.

**Reply only** (`interceptorReplyOnly: true`) runs an agent or script review alongside the main turn:
the message is sent immediately, with no draft or Send/Edit actions. The reviewer's answer stays
in that message's side conversation, even if later turns finish first, and is never sent to the
main agent. It neither delays the main turn nor is cancelled when that turn finishes. False or
absent means the existing hold-for-review behaviour. The switch is available in the agent's
Basic settings and the chat's interceptor override, for both agents and scripts.

With **Reply only**, the script receives the same read-only inputs, but the message and its
attachments go to the main agent immediately and unchanged. Returning `{ reply: 'text' }` adds
only a side reply under that person's message; it does not replace the main agent's answer.
Returning nothing adds nothing. Rewrites (including a bare string), holds and tool-approval
answers have no effect and leave an explanatory note under the message. Failures and timeouts
also leave their reason there without affecting the main turn. Replies and notes are saved
with the message, even when scripts finish out of order.

A chat follows its agent's list until the person gives it a list of its own (**Own for this
chat**, which starts as a copy of the agent's) or Off in the chat's settings; that choice is the
chat's own, and switching the chat to a different agent keeps it. A chat that never chose follows
whichever agent it is on now. A reviewer's own interceptors are never asked: it answers as one
plain reply. Delegated
runs and scripts never use one — nobody is there to read the review. A message typed while the
agent is working waits for its own turn when a blocking script or a hold-for-review agent
interceptor would take it, rather than joining the running one past it. Reply-only review lets queued
messages join the running turn as usual, reviewing each independently.

An agent has a list of **interceptors**, run one after another in the list's order; each is set
up as described above for one. Over the person's message, the first is given the text as typed,
the second what the first returned, and the agent reads what the last one returned. Over the
agent's answer the same happens. An interceptor that is switched off, does not check that side or
whose pattern does not match the text it would be given (judged after the ones before it changed
it) is skipped. A reply-only one comments beside the message and passes the text on unchanged; it
never holds it. A reviewing agent holds the message for the person, and **Send** goes on with the
next interceptor. One that fails or is stopped stops the message there: it waits as a draft with
the reason, naming the interceptor and its place ("2 of 3"); what the ones before it changed is
kept; **Retry** runs that one again and the rest after it, **Send as is** sends it as it is without
the rest. Over an answer, one that fails or is stopped keeps the answer as it stands and the ones
after it do not read it. While several read an answer, the turning glyph by its time counts which
one reads now ("2/3"); a held message says which one it waits at. An answer replaced by several
has one mark among the bar's actions (its own glyph, not the Edit pencil) that opens its versions:
the original and one tab per interceptor, each showing what that one changed and what it said.

The list on the agent is `interceptors`, in running order. Each entry has `id`, `agentId` (a
reviewing agent's id, never the agent's own), `script` (a script's `@name`; set, it wins over the
agent), `checks` (`message`, `answer` or `both`), `pattern` (the regular expression, or empty),
`replyOnly` (boolean), `contextDepth` (0 the text alone, -1 everything, N the last N messages; an
agent reviewer only) and `enabled` (false keeps its place and skips it). An agent saved before
lists has no `interceptors`; its single fields `interceptorAgentId`, `interceptorContextDepth`,
`interceptorReplyOnly`, `interceptorChecks`, `interceptorScript` and `interceptorPattern` are then
its list of one. With a list, those single fields mirror its first switched-on entry for older
builds, and writing one of them changes that entry.

## Rewind

Everything a chat's tools change in the vault is remembered, so the person can take it back —
there is no tool for it, and nothing an agent has to do. While any of the chat's tool calls runs,
every change to a file is recorded under the user message whose turn it was: notes written,
edited, created, deleted, renamed or moved, frontmatter changed, folders made or removed, and
what other tools write on the way — highlights and bookmarks from the book tools, files a script
run by the agent writes, tasks and transactions created, pictures and downloads, and the links
Obsidian rewrites in other notes after a rename. A delegated run's changes are recorded in the
chat that delegated it. Not recorded: the plugin's own settings, the trash and chat files.

From a user message the person can **rewind**: every change made since that message, by any
turn, is put back — files the agent made go to the trash, deleted ones come back, moved ones
move back — and, if they choose, the conversation goes back to that message as well, with the
message in the box to send again. **Undo changes** takes back one turn's changes alone. A file
somebody changed after the agent last did is shown as such and left alone; conflicting or
unverified work is not overwritten. The dialog starts with file restoration off. Only its
explicit file-restoration button applies the displayed plan. Branching and conversation-only
navigation never restore files. What the person types into a note *while* a tool is running cannot be told from
the agent's change and is recorded with it.

The copies live on this device only — see *Chats* in the vault section — so a chat opened on
another device can be read but not rewound there.

Moving a file back does not touch the notes that link to it. When notes the rewind leaves alone
link to its present name, the dialog names them on that file's row before anything is put back:
their links will need mending by hand.

## Background work in local chats

The Background activity badge shows how many tasks are running or paused. If neither
group has tasks, a check mark signals unread finished output. The tooltip names the
tasks, and opening the badge shows Running, Paused, and Finished sections.

A completion, output, file watch or listener can wake a chat. The agent can continue
background work on that turn, including starting scripts, HTTP requests, node commands
and listeners. The chat’s ordinary permissions apply, and listener setup still asks for
approval. Stop prevents further automatic turns until you send a message or resume.

Closing a chat tab stops its listener and pauses file watches, HTTP polls, and
automatic wakes. Running commands, scripts, and one-shot requests can finish and
keep their output. Background work never opens a closed chat. Reopen the chat
and use Start or Resume to continue. On startup, automatic work resumes only
for chats saved in the device's open tabs and only if the work is still enabled.
