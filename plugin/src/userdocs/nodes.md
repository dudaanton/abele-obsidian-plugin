# Nodes: coding agents on your computers

A node is AbeleNode, a small program you run on a computer. Through it Abele reaches that
computer's folders and the coding agents installed there, from the same computer, another one
or a phone.

## What you can do with a node

- Chat with **Claude Code**, **pi** or another coding agent the node offers, working in a folder on
  that computer, and answer its questions from any of your devices.
- Read, search and edit the files of that folder, and follow its branches, changes, history and
  pull requests.
- Let an ordinary chat read or change those files, or hand a task to an agent there.
- Send saved HTTP requests and debug a program, both on the node's computer.

The node does the work. Closing a tab or Obsidian does not stop it, and its history stays on the
node.

## Connecting a node

### On this computer

Create a token with `abele-node token create`. In **Settings → Abele → Nodes**, under **Add the node
on this computer**, press **Add** and give a name, the node's address and the token. The token stays
in this device's keychain, even when the synced key store is unlocked, and is never sent to another
computer.

### On another computer or a phone

First, on the node's computer, turn on its listener for paired devices and publish it inside your
Tailscale network with Tailscale Serve. Never expose the listener that takes local tokens. Both
devices must be in that network. Check who else its access rules let in, and that the node accepts
connections from Obsidian on this kind of device: a desktop working does not prove a phone will.

1. On the node's computer run `abele-node pair invite`. The invitation is private and expires by
   the node's clock.
2. Here, under **Pair a node on another computer**, press **Pair**. Paste the invitation, or use
   **Scan invitation QR** to photograph the code or pick its picture.
3. Compare the full **node key fingerprint** with the one on the node, then press **Pair this device**.
4. On the node, compare the full **device key fingerprint** shown here and confirm that exact key.
   Nothing is allowed before that.

While it says **Waiting for owner confirmation**, the dialog checks by itself. You can close it and
check later from the Nodes settings.

Each device pairs separately. Its private key cannot be copied out, and the key and the invitation
stay on this device: they are not in the vault, the settings file, the synced keys or a settings
transfer. If the device cannot keep such a key, or another window is using it, pairing stops and
says so.

### Pairing again

- **The answer got lost.** Choose **Resume pairing** with the same invitation. The same key is used
  again, for up to 24 hours after the invitation was accepted. An earlier registration does not
  prove that a new pairing worked, so **Pair this device** stays until this invitation is confirmed.
  An older connection finishing never erases a newer invitation.
- **The device was revoked.** Only the owner revokes, with `abele-node pair revoke INSTALLATION_ID`.
  Ask for an invitation for the same installation ID; the sessions are kept.
- **The node has a new key, or moved to a new address.** The dialog shows the old and the new one and
  asks you to check the new one with the owner. A failed connection never changes either by itself.
- **The private key is lost.** The owner has to let the device in anew. A key cannot be copied from
  elsewhere.

## The Node panel

The **Node** panel in the left sidebar is where a node's folders, worktrees and files are. The
row under its header names the place shown, a branch with its folder under it. Press it to search
every folder, worktree and node chat. Its **…** menu holds everything done with that place: a new
chat, switching or comparing branches, new and attached worktrees, giving a chat access, opening a
folder, refreshing, and the node itself.

The header's buttons switch between the place's **files**, its **changes** (not staged, staged, and
committed on the branch but not in its base), its **history** and its **pull requests**. The fifth
mode, **Sessions**, lists the sessions there, each with a dot for what it does (working, waiting for
you, stopped with an error) and a red shield when it asks about nothing. The mode counts the
sessions waiting for you in orange.

Under the branch name, codes say what it is compared with and how far ahead and behind it is.
**Compare with…** picks another branch or tag, and the cross beside «vs …» goes back to the default.
Opening a file shows it in its own tab, where the pencil edits it in place.

## Chatting with an agent on a node

**+** opens an ordinary new chat. While it is empty, its agent list ends with **On <node>…** for each
node: pick a session that already exists, or start a new one with an agent the node has. An agent
that is not available there is greyed out. A new session can also be started from the Node panel.
The list may also offer a **fake session (non-executing)**, for trying the screen without running
anything.

The chat looks and works like any other, but the agent on the node answers. It does not use your
Abele agents or their settings. You can write text and attach text files. Local slash commands,
branching, editing earlier messages and rewind are not offered.

The header shows the title, the connection and what the session is doing. Its **…** menu has
**Folders and worktrees**, **Browse workspace files**, reconnecting and what is needed to resume the
session. An installed agent is not proof that its model is signed in or can be reached.

Links to files open the file on the node, never a note that happens to have the same name. A message
card (`abele-message`) inside a reply stays plain code and opens no note.

### What it did

Replies are drawn as Markdown. Each tool call is a row with its name and a short summary; click its
icon for the arguments, the result and the file. An edit shows the lines before and after, a write
shows what was written, nested work is grouped, and thinking is folded and says so when it is empty.
These are the agent's own reports, so look at the changes in the folder too.

Long output is fetched from the node and kept on this device. A read cut off by a lost connection is
tried again when the connection returns or the history refreshes; an answer that makes no sense is
not. Single outputs above 1 MiB are not shown inline.

### When it asks

A permission card shows the tool and a short summary; the full command, arguments or edit opens under
it. **Approve** and **Deny** answer that one action. **Stop** denies everything waiting and interrupts
the run, and stays available while an answer is on its way. An approval covers exactly that action:
arguments cannot be edited here and nothing is allowed for good. An approaching deadline is shown;
a distant one is not.

Questions show the choices, or a field for up to 32,768 characters. **Deny** cancels a question.

Answer while connected. After you choose, the card says **Answer sent**, also after switching tabs or
reloading, and a lost connection sends the same answer again, never a second one. That your answer was
saved and that the agent received it are two different facts; a refusal stays visible. Cards remain
in the chat after a reload, answered and expired ones too.

Your own Claude settings on that computer may allow a tool without asking. Such calls are marked
**Claude settings**, with the details on hover, and were not approved in Abele. Permissions stored
in a repository are off by default; a trusted project can turn them on.

**Ask for permission** in the menu of a fake session shows a sample question; nothing runs.

### Offline, waiting and stopped

The status says **Offline**, **Queued**, **Accepted**, **Running** or **Needs attention**.

- After the first connection, messages written offline stay on this device and are sent once when the
  node is back. If it is unclear whether one arrived, it stays queued rather than being sent as new.
- The message itself shows whether it waits on this device or on the node. The small **×** cancels one
  waiting on the node.
- The square in the message field stops what runs now, not a run started later. You cannot redirect
  an answer half-way.
- The next message continues the agent's own saved session. An interrupted message, or one whose fate
  is unknown, is never run again by itself.
- Coming back to the app reconnects and catches up. A phone may close the connection in the
  background.

Closing the tab does not stop the session. Reopening it, or restarting Abele, brings the history back
from the node. This device keeps a copy for speed, not a chat file in the vault.

### Long-lived sessions

A Claude Code chat that keeps one process for the whole session shows how it runs at the foot of the
message field: a glyph for its permission mode (a red crossed shield when it asks about nothing), the
model's family, and how much of the context is taken. More than 80% turns the share orange, more than
95% red. Pressing it opens one menu: **Compact the context…** first, then the model, the effort, the
subscription and the permission mode. Bypass can be chosen only when the node was started to allow
it. A change made while it answers applies from the next message.

The square in the message field stops what runs now, an answer, a turn the session started by
itself or a compaction, and keeps the session. **Stop the session…** in **⋯** also stops what it
runs in the background and its process; the conversation stays and the next message starts it
again. **Rename…** in **⋯** or `/rename` with the new name renames it everywhere.

Over the field a line says how many tasks it keeps running in the background; it opens to the
list. When one ends, a quiet line says what woke the session, and it answers by itself.
Compacting draws a line across the conversation; pressed, a finished one shows the retelling.
The compact dialog takes what to keep in focus and what to send once it is done. A message
another session on the node wrote to this one names that session over its words; pressed, it
opens that session's chat.

After `/` a session offers its own commands: `/compact`, `/model`, `/effort`, `/mode`, `/rename`
and `/stop`. `/compact` with words compacts at once and keeps those words in focus.

## Giving an ordinary chat access to a node

A chat's access settings list its node folders, each at one level: **Read**, **Edit** or **Edit and
run**. **Edit and run** also covers running commands; to hand tasks to the node's agents, the chat's agent
needs its **Delegate** tool on as well. Access given on one device works on all of them. In the Node panel, open the place's **…** menu
and choose **Give a chat access…** to pick a chat: the open one first, then the rest by when they were
last used, each with its agent and last question.

When a call is refused because the chat cannot reach that place, a line under it names what was
missing. **Give this chat access** opens the chat's node access with the node, folder and worktree
already chosen. **Open the Node panel** is for a node that is not connected. After access is given the
line says so; ask the agent to try again, it does not retry by itself.

## Editing a file

In a file's tab the pencil starts editing, in the same numbered view. The header then saves (also with
⌘ S), throws the edits away, or stops editing and keeps them. In **Browse workspace files** the button is
**Edit file**.

A file can be edited when it is UTF-8 text; one save takes up to 32,768 characters, and a longer draft
is kept but cannot be sent. Binary files, symbolic links and Git's own files are read only. Files that
are too large show their size instead of their text.

Unsaved text is kept on this device only, also after a restart, and is shared by every view of the same
file here. If another view changed it, an older one cannot replace it unseen or save it for you: copy
what you want to keep, then reload the shared draft. If the text could not be stored, it stays on the
screen with a warning, and saving and reloading wait until it can be. Reloading never undoes what you
typed while it was reading.

### Someone else changed the file

Saving first checks that the file is still the one you started from. If not, it says **Conflict** or
**Changed on disk** and keeps your text apart from the new version:

- **Reload** reads the file again and drops your draft, after asking.
- **Keep mine** reads the file again and keeps your text for the next save. Nothing is written yet, and
  another change can still conflict. It works too when the file has gone back to what it was.
- **Discard local draft** forgets your text and never touches the file.

Your text can still be read and copied if the file has become binary or too large to show. If the draft
changed while a save was being checked, you get a conflict, not a silent replacement.

### Save outcome unknown

This is neither success nor a reason to save again. Reconnect and press **Check save**: it asks about the
same save and never makes a new one. The editor is locked until the answer is known. If the node
itself is not sure, the file stays locked for you to look at. The node keeps the earlier version in its own storage, not in your folder, and
**Read retained predecessor** shows it. It keeps up to 32 files and 16 MiB per workspace and drops the
oldest first. Nothing is restored or saved again by itself, and matching contents are not taken as
proof of success.

### Other programs writing at the same time

The node puts its own saves in order, but not those of other editors or an agent's shell. It writes
into the existing file, so permissions, owner and attributes stay and an editor that has it open still
writes to the same file. A read-only file is refused. Two programs writing at once can still mix, as
with any editor. The node reports a difference it sees, and the next save checks again. **Saved** means
the node accepted that version, not that nobody changed it afterwards. No recovery files reach Git.

## Reviewing changes

**Browse workspace files** in a node chat's **…** menu shows the folder's files, including hidden,
ignored and untracked ones. Symbolic links are listed but not followed.

**Diffs** compares HEAD with the working files, staged changes, unstaged changes, the branch with its
base, or one commit. The branch comparison leaves out what is not committed. **History** lists commits
and opens their changes. The contents of untracked files are not shown in a diff.

A comparison is a snapshot: it does not change while the agent works. **Open new snapshot** takes a new
one. The controls set up the next one, and **Current comparison** names the one on the screen, also when
taking a new one failed. Reopening shows the same snapshot, mode and commit.

To comment, select line numbers, press **Comment**, then **Add to review**. A comment covers up to 200
lines and 2000 characters, and a review holds up to 32 comments, from several files and snapshots; one
that does not fit is refused before the field is cleared. Finish or clear a comment before choosing
other lines. **Send review** sends them all to the agent as one message. If the folder has changed, or
cannot be checked again, the selected lines are marked as out of date and never moved to other lines;
failing to take a large diff again does not lose your comments.

Without a connection the review waits on this device like a message. Its comments cannot be edited
while it is on its way, and **Check queued review** asks about the same review, never sends a second one.
If it is refused, the comments can be edited again. Unsent comments last while the chat tab is open, not
over a restart; sent ones are kept. A folder opened only for browsing cannot send a review: open it from
a session.

A link ending in `#L12` or `#L12-L20` opens the file at those lines. A file still opens when the folder
browsed before it is gone.

## Saved requests

**Open requests** shows a project's saved HTTP requests in the left sidebar, beside the file
explorer. The first row picks the project and the node it is on; the requests are files in that
project, in `.abele/requests/`, so they are there only while the node is online. The row under
it is the environment the requests go out in: its menu switches between them, makes a new one
and edits the one in use. Collections are folders, and each request shows its method as a code
and, faintly, the status it got the last time, red when that was an error or it did not get
through.

Opening requests selects the project of the active node tab, or the debugger's project.
When the first request has no environment, it asks for the server address and creates a local
environment. A local HTTP address printed in the debugger output is offered when available;
otherwise enter the address and port of the running service.

A request opens in a tab: the method, the address and **Send** on one line, what the address
comes to in this environment under it, then **Params**, **Headers**, **Body**, **Scripts** and
**Checks**. Write `{{name}}` for a value of the environment and `${abele_key:name}` for a saved
key: the key's value is never shown or written anywhere, and the first time a key goes to an
address you are asked to allow it, the same as for a script. A key that is not on this device
keeps **Send** off and says which where the answer would be, with **Open keys** beside it.
The tab's header copies the request as curl (keys still by name), duplicates it and reveals it in
its collection; **Rename** and **Delete** are in its **⋯**.

The node sends the request, so a service running on the node's machine answers. The answer is
beside the request on a wide tab and under it on a narrow one or a phone: the status, the time,
the size, the body, the headers and how the checks went. **History** lists every send with its
environment and time; pick one to see its answer again, or press the compare icon on one to see
how its body differs from the answer shown. A request that gets no answer in 30 seconds may still
have reached the service, and it is never sent again by itself.

Values that must not be written, a token taken from an answer most often, go under **Kept in
memory** in the environment's dialog: they are blanked wherever they show and forgotten when
Obsidian closes. A token a script takes from an answer is kept that way and goes back only to
the address it came from. **Scripts** runs a script of yours before the request goes or after
its answer comes, when its header says `// @request` (see [Scripts around a request](scripts#scripts-around-a-request)).
Checks are lines in the request file, such as `status == 201` or `body.items[0].qty == 2`.

While a program of the project is recorded under the debugger, the view says so at the top and
**Send** gets a switch beside it, enabled by default. The send goes into the recording: its answer says
how many steps the code took while the request was out, and pressing that opens the run with the
request heading those steps. **Only the requests** keeps those code steps under their request;
pick a step to read its values. A clock beside a step means it was put there by time. When the
environment has **Say the step** on, the request carries an `X-Abele-Step` header a record point
can take.

On a phone the view is in the left drawer and a request opens on the whole screen; it is sent
from the node all the same.

**Import requests from the clipboard** brings in what you copied: a `.http` file, a curl line, a
Postman, Insomnia or Bruno export, a HAR file a browser saved or an OpenAPI description. The view
opens on the collection they went into, the new rows in sight; a name already taken gets a number
after it and nothing is overwritten. A request that cannot be carried over (a file upload, a
GraphQL body) is skipped and counted in the message. They go into the project the view shows, values they name are added to the environment in use where it lacks them, and
anything that carried a credential (a cookie, an `Authorization` header, `-u user:password`) is
left out and named, so you can put it back as a saved key.

## Debugging a program on a node

You can debug a Node.js program in a node folder without opening a chat. Choose the folder in
the node panel, then use the node's **⋯** menu, the folder or file menu, or **Run a program**,
**Attach to a running program** and **Debug** in the command palette. A selected node file
supplies the command's folder; otherwise the node panel's selected folder is used.
Unavailable menu actions say whether to reconnect, update the node, enable `--debugger`, or
install its JavaScript debugger (`abele-node debugger install js`). Running code requires
trusting the registered project and allowing execution in the selected folder or worktree.
Existing chats keep the same actions in their **⋯** menu:

- **Run a program** starts a JavaScript file of the selected folder under the debugger. Pick one of
  the files open from that folder or type its path. **Runtime and environment** accepts Node
  arguments (for example `--import=tsx` for a TypeScript entry), a working folder relative to
  the selected folder, and literal `KEY=value` environment lines. An empty working folder uses
  the entry's nearest package folder. These choices are remembered per entry on this device.
  It waits on its first line, so you can set
  breakpoints before it goes on.
- **Attach to a running program** connects to a program that is already running with its
  debugger port open, for example a server you started with `node --inspect app.js` (or
  `--inspect-brk` to hold it on its first line). The list shows each Node.js program on the
  node's machine that waits for a debugger: its command, the folder it runs from, its process and
  port. Nothing in the list means no program was started with `--inspect`: start one and open the
  list again. A program that runs outside the selected folder is attached only after you confirm it.
- **Debug** opens that folder's debug sessions again. Chat-menu actions keep their chat scope.

The session opens in the **Debug** panel on the right: Continue, step, pause, the call stack,
variables and watches. The program's own file opens with a margin beside its lines: click it to
set a breakpoint, or make it a **record point**, which takes the values you name each time the
program passes and lets it go on, so a run can be read afterwards without stopping it. For an
attached program, lines take breakpoints only while its file is unchanged since the program
started; edit it and restart the program to debug the new code.

The last button of the panel is **Stop** for a program the debugger started and **Detach** for
one it attached to: detaching takes the debugger and its breakpoints away and the program runs
on. **Restart** runs a started program again with its breakpoints; an attached one is restarted
by whoever started it.

## Removing things

In the Node panel's **…** menu:

- **Delete the worktree…** removes the working copy and keeps its branch. It is refused while there are
  changed, untracked or ignored files.
- **Remove the folder from the node…** takes a folder off the node's list. It stays on disk with its files and branches;
  its worktrees have to be deleted first.
- **Disconnect this device…** forgets the connection here. The node keeps its folders, sessions and
  history, and the access it gave this device: only the owner can revoke that. Connecting again with
  another token starts a new local copy of the history.
