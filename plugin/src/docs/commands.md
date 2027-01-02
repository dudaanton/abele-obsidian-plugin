# Commands

What the person can do from the command palette. An agent cannot run these, but knowing them is
how to answer "how do I…" without inventing an answer — and how to hand back a step that is
genuinely theirs to take. Every one is prefixed **Abele:** in the palette.

## Tasks and notes

- Create new task — and _Create new task and insert into current note_, which leaves a link behind
- Create note from template · Insert template at cursor · Replace current note with template
- Create note in group
- Open today's daily note
- Paste from clipboard at cursor
- Insert colored highlight · Remove colored highlight
- Reindex footnotes
- Cycle checkbox state — cycles an inline checklist on the current editor line through Open,
  In progress, Done, Cancelled, Forwarded, Scheduled, Question and Important. Not a task-note
  completion command; the checkbox's context menu offers the same states directly
- Copy link to selected lines — copies a link to the selected line range in the current note
- Copy link with text — available when text is selected in the editor. Copies a link to the same
  line range in the vault's link format, using the visible selected text as its label.
- Comment here — opens an AI comment chat for the selected passage
- Add comment — opens a free-form text comment dialog for selected ordinary-note text, with
  colour or underline, rich Markdown editing and dated entries. Works with AI disabled and
  is also in the editor selection menu; reading-mode selections can use the command palette

## Presentations

- New presentation — asks for a name and creates a deck in the default new-note location;
  a folder's menu creates it in that folder
- Open presentation — view the current `type: presentation` note as a deck
- Preview presentation beside editor — retain the source editor and open a live deck beside it
- Play presentation — show on one screen, desktop fullscreen or a full-window mobile overlay
- Present with speaker view — open an audience popout on desktop and show current/next slides,
  notes and timer in the original tab; mobile uses a local full-window presenter

## Finance and time

- Create new transaction — and _Create new transaction and insert into current note_, which leaves a link behind
- Start timer for current note · Stop active timer
- Show finance sidebar · Show accounts sidebar · Show time tracking sidebar

## Views

- Toggle zen mode — hide window chrome around the active tab; no default hotkey. Also available
  as Zen mode in every tab menu. Escape exits after overlays close. One shared, persisted page
  width, independent window state. Surfaces remain full width. Starting Zen in a sidebar
  opens that panel in a temporary tab. Leaving Zen returns it to its original side.

- Show timeline sidebar · Show todo sidebar · Show AI chat sidebar
- Agents — lists conversations needing an explicit approval, an answer or acknowledgement of a
  stopped-run error, plus current local work and incomplete connection coverage. The activity
  ribbon and shared chat header open the same modal. Counts conversations, not operations;
  returns to existing chats/discussions without running models or approving from the list.
  Local execution evidence survives closed tabs and restart; Node all-session summary coverage
  is currently marked incomplete rather than inferred from open tabs.
- Add to agent context — adds the note (or its selected passage) to the chat in front and
  opens the agent sidebar. File and folder menus offer the same action
- Chat about this — a new chat with a link to that note ready in the input, and access
  to it if the agent had none. The note's context menus offer the same action.
  With text selected in that note, the link points at the selected lines and the text is
  quoted under it
- Attach to a chat — inserts a wikilink to the note into the input of the chat in front (the
  sidebar's active tab) and shows it, keeping any draft already there and giving that chat
  access to the note; no chat is picked. With no chat open, a new chat opens with the link.
  With text selected, inserts the same line-range link as Copy link to selected lines,
  including reading-mode selections that can be resolved to source lines. Nothing is sent
- Attach a chat to note — picks a chat from the history and links it to the note, the
  same link a chat makes by writing to it, so it appears in the note's **Chats** list. From a chat,
  the link button in its header attaches it to the note in front or to one picked, and detaches it; under the note, the unlink
  button on a chat's card detaches it. Scripts take chats the same way, and list them under their
  code. An agent cannot attach chats itself
- Show open chats — reveals the desktop **Open chats** pane. It starts on the left and can
  be moved through the workspace. Choosing a row switches the conversation in the chat view.
- Search all chats — opens the chat history. Search matches titles and the descriptions shown
  under them by default. Turn on **Content** beside the field to also search sent user and
  assistant messages, with snippets that open at the matching message. The switch is off on a
  new device and remembered only on that device. Its first content search reads all chats once;
  later searches reread only changed chats. Cmd/Ctrl+F inside a chat still searches that whole
  conversation, including reasoning and tool results, regardless of the history switch
- Copy wikilink — copies a wikilink to the note, even when the vault uses Markdown links.
  Also available in the note's context menus and mobile quick menu with the AI switched off
- Find in the current chat — opens search within the conversation in front
- Close the current chat tab · Reopen the last closed chat tab · Go to the next chat tab · Go to
  the previous chat tab — work the chat's tabs. They have no hotkeys of their own: inside the chat
  Cmd/Ctrl+W, Cmd/Ctrl+Shift+T, Cmd/Ctrl+Alt+arrows, Ctrl+Tab and Cmd/Ctrl+1..9 do the same.
  Closing a tab saves the chat and never deletes it
- Open quick menu — opens the configured quick actions without pressing the floating button
- Show script runs · Show script API reference
- Review scripts waiting for confirmation — reviews scripts awaiting this device's approval
- Review key destinations — shows where every key is sent, allows an address that waits or a saved
  key for one more address, and manages explicit home-network HTTP exceptions
- Open GitHub link or item — the GitHub link under the cursor opens straight away; otherwise a
  picker takes a pasted link (github.com or the configured server), or `#123`, `owner/repo#123`,
  a commit SHA, a branch, `owner/repo`, or words of a title, and offers what GitHub has for it
  while typing — pull requests, issues and discussions by number or title, branches, commits,
  repositories. A bare number or a title is looked up in the repository of the GitHub tab used
  last, else the one last opened from the picker, else `github.defaultRepo`. It opens in the tab
  already showing that item, else the GitHub tab used last, else a new one; Mod+Enter opens a new
  tab. The same picker is _Open another GitHub item…_ in a GitHub tab's "more options" menu (only
  while the GitHub integration is on)

  The same picker supports configured Forgejo/Gitea URLs, repository shorthand, issue/PR
  numbers and titles, branches, tags, commits and comparisons on the chosen deployment. Native
  searches stay on that service, with unsupported qualifiers explained. Repository pickers
  retain provider and deployment identity for pinned/recent entries. Clicking a supported
  native link in a note opens the same repository tab; other links remain browser exits.
- Open node repository — choose a connected node, registered project and workspace, then browse
  its repository in the same tab layout as GitHub. Workspaces include the original checkout,
  node worktrees and opted-in external worktrees. Working tree shows local changes above HEAD;
  branches and commits stay frozen until deliberately refreshed. Human browsing does not grant
  an agent access. The workspace files dialog offers the same entry point
- Open requests — the project's saved HTTP requests in the left sidebar: pick the project of a
  node, the environment, then open a request in a tab to send it from the node.
- Import requests from the clipboard — a copied `.http` file, curl line, HAR file, OpenAPI
  description or Bruno request becomes saved requests of the project Requests shows; credentials
  in it are left out and named.
- Open GitHub repository… — a picker of repositories: pinned ones (`github.pinnedRepos`), the ones
  opened lately on this device, the account's own and the starred ones (with a token, asked of
  GitHub once an hour), and GitHub's repository search for what is typed; `owner/repo` typed whole
  is offered as itself. A choice opens the repository's front page, Mod+Enter in a new tab;
  Alt+Enter pins or unpins the row. A GitHub tab's "more options" menu has the same command, and
  **Pin repository** / **Unpin repository** for the repository it shows (only while the GitHub
  integration is on)
- Show GitHub notifications — the shared Git inbox in the right sidebar. Choose a connection
  with the account selector; switching clears the old rows and pending results. Native
  Forgejo/Gitea inboxes offer All/Unread and Mark read, never Done; pinned read changes that
  would remove the pin are unavailable. Bulk read uses the displayed complete snapshot’s
  service activity cutoff. Read actions never change issue/PR state. Missing connections
  explain the problem instead of borrowing another account. The legacy GitHub selection keeps
  its separate classic notifications token binding. For GitHub: All (read and
  unread, not Done) by default, or Unread; one repository or all. Old unread-only saved panels
  migrate once to All. A click opens the pull request, issue, commit or discussion in a GitHub
  tab (at the latest comment) and leaves it unread. Every row's check means Done on GitHub
  (DELETE thread), removing it from both inboxes, not unsubscribing. The panel's double check
  marks all read (of the chosen repository), not Done: read rows remain in All. There is no
  bulk Done REST endpoint. Bulk Read passes the displayed page's cutoff as `last_read_at`,
  without forcing `read: true`; another panel's polling cannot advance that cutoff. Polling
  keeps disappeared rows dimmed until refresh or filter change, except explicitly Done versions.
  Done uses the displayed row's original client and string thread ID. Non-204 replies leave the
  row visible with a lasting error naming the HTTP status, thread ID and token field; refresh
  alone does not clear it. If GitHub accepts Done but lists the unchanged version again, a notice
  labels it as a session-local fallback (last 1,000 Done versions per client, not saved or synced).
  **Show locally hidden** forgets that fallback. Changed timestamps, comment/review URLs, reasons
  or subject details reappear; read/unread changes alone do not. No PR-reason blacklist is used.
  Releases, workflow runs and alerts open on GitHub. Needs a classic token with the
  `notifications` or `repo` scope — GitHub does not let a fine-grained token read notifications —
  read from its own setting, `github.notifications.keyId` (Notifications token), else the main
  token. Successful replies without `repo` in `X-OAuth-Scopes` show a quiet private-access hint;
  `X-GitHub-SSO: partial-results` hints at missing organization authorization. Neither blocks
  the list or changes which token scopes are required.
  Also in a GitHub tab's "more options" menu (only while the GitHub integration is on)
- Chat about this GitHub item — in a GitHub tab: a new chat with a link to the item in the
  input. The same is the speech-bubble button in the tab's header and in its "more options"
  menu; _Ask here_ under selected lines of code starts one with those lines quoted, and so does
  _Chat about this_ while lines are selected

## Media

- Convert legacy drawings to canvases — converts standalone drawing SVGs throughout the vault,
  leaving originals and note embeds untouched. Repeating skips existing conversions; unrelated
  canvas names are never overwritten. Pen and marker strokes become editable canvas ink.
  Drawings with shapes, text or note cards also keep an exact original preview beside the ink.
  A completion notice reports converted, existing and failed counts; the console lists details.
- New canvas — asks for a name, creates an empty `.canvas`, and opens the human editor. Its
  controls add text, files and links; completing text publishes one shared-session transaction
- Open current canvas in diagram viewer — opens the active `.canvas` in the Abele editor,
  even when the default-opening setting is off. Steps play with camera framing and
  narration; the header's native Canvas action returns that leaf to the editor
- Insert columns · Insert two equal columns · Insert three equal columns · Insert text with an aside
- Column options · Remove columns — edit the current quote frame without discarding its content
- Insert image gallery · Convert images on page to galleries
- Set cover from first image/video in note
- Import files to vault · Save remote media to vault
- Find and delete unused media · Shrink pictures in vault · Deduplicate media attachments

Shrink pictures in vault filters indexed JPEG, PNG and WebP files by type, folder and
minimum size. Choose individual pictures or all matches, set the longest side and confirm.
The command keeps the file name and format and replaces a picture only when it saves at
least 10% and 32 KiB. Stop finishes the current file before ending the batch.
Closing the window leaves the batch running in the background, and the same command reopens its progress or result.
Shrinking drops the HDR layer of a phone photo. Keep originals preserves the full photo.
A decoded 48 MP desktop photo uses about 186 MiB for its RGBA pixels. A decoded
24 MP phone photo uses about 93 MiB. A 2560 × 1920 output canvas adds about
19 MiB, plus compressed buffers and browser overhead. The command decodes one
picture at a time and skips files outside the device's dimension budget or above
60 MB on a phone and 250 MB on a computer. Previews skip files above 30 MB.

The originals row can put back an original if the current file still matches the
replacement or is missing. After an interrupted write, Put back saves any different
destination bytes beside the original and shows their path. Delete originals keeps copies
from interrupted writes and copies whose destination no longer matches a known whole picture.
JPEGs with a capture date or location available only in XMP are left alone.

Unused media keeps attachments mentioned in files it can read but cannot parse. It retries
failed reads and uses Obsidian's stored links and properties for confirmed missing notes and
unreadable notes with a cache entry, even when whole folders of cached notes have vanished.
The dialog counts partial and missing sources and shows up to 20 names in each tooltip.
For files without usable cached references, the scan checks the nearest surviving folder.
Cleanup stops if the storage looks disconnected, if more than 20 such files are missing
and they exceed a fifth of the indexed structured sources, or if any source is unreadable
without usable references. Unreadable sources are reported together. Storage and references are checked
again before each move to the trash. Deduplication also keeps duplicates referenced by missing
or unreadable notes in the cache and leaves malformed sources alone.

## Reading

- Toggle e-ink mode for books on this device — switches the reader's device-local e-ink presentation
- Toggle zen mode for books on this device — switches the reader's device-local distraction-free presentation

## Bulk and migration

- Find and replace in frontmatter and content of all notes, matching the criteria
- Migrate tasks from Dataview · Migrate from Dataview fields
- Migrate data from Firefly III · Migrate time entries from Toggl
- Migrate this Excalidraw drawing to a canvas — available for the active Excalidraw drawing;
  creates and opens a new Abele canvas beside it, leaving the original untouched. The drawing's
  file menu offers **Migrate to Abele canvas**. Existing output names get a numeric suffix;
  drawings migrated before open their existing canvas instead
- Migrate all Excalidraw drawings to canvases — asks for confirmation with the drawing count,
  then migrates the vault's drawings, skipping ones already migrated. The report lists each
  result, conversion losses and failures. Both commands redirect links and embeds in referring
  notes and canvas file nodes to each newly migrated canvas, reporting rewritten-reference
  counts and update errors; embedded drawings continue to render as pictures. The agent tool
  `canvas_import_excalidraw` offers the same migration for one drawing or all drawings in scope

- Lint current note · Lint folder… · Lint vault · Open linter — the linter's run shown in its own
  tab, grouped by note or rule, with fixes; also **Lint this note** / **Lint this folder** in the
  file menus. The `lint` and `lint_fix` tools do the same for an agent

## Sync

These commands use a self-hosted **abele-sync** server; there is no hosted service.
Connect with a token in **Settings → Abele → Sync**.

- Sync now — runs every unpaused token connection independently; when all are paused it
  explains how to resume.
- Pause or resume sync — pauses all connections, or resumes them when all were paused.
- Open sync settings — opens the Sync tab; the status bar opens it too.
- Open deleted files — currently explains that deleted-file history is not served by v2.
- Download to this device — downloads the active offloaded file through its sync connection.
- Keep on this device — pins the active file on this device, downloading it if needed; running
  it again on a pinned file removes the pin without removing its local copy.
- Keep only on the server — previews eligible local files and the space to reclaim, then asks
  for confirmation before removing verified local copies. Links stay unchanged; pinned, busy
  or unsynced files stay on this device.

Connections, sharing tokens, incoming executable review and private-file decisions are on
the Sync tab. Each connection has its own status and last sync. Disconnect keeps local
files and other connections. Groups remain unavailable until the server finishes preparing
them. Incoming executable changes require approving the exact reviewed version.

## Other

- Open changelog — every plugin version in a tab, newest first, with dated changes grouped as new features, fixes and improvements; also **Settings → Other → Changelog**. Works with AI off and without a network
- Open documentation — the plugin's own documentation for people, page by page with a search
  over it; also **Documentation** at the top of each tab of the plugin's settings. Send a person
  there for a walk-through rather than retelling it
- Create script · Create CSS snippet · Reload CSS snippets
- Dictate into the note — records, transcribes, and puts the words at the cursor
- Copy current location coordinates — asks the device for its position and copies it as
  `latitude, longitude`, ready for a note's coordinates property; nothing is stored or sent
- Debug · Run a program · Attach to a running program — debugging on a node for the folder of the
  active node file (or the place selected in the node panel), without opening a chat; says why when
  the node, the folder or the debugger is not available

Each script in the vault also appears as its own command, **Script: <name>**.
