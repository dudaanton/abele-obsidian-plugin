# Settings

The plugin's own services — model and image providers, voice input, web search, calendars,
Firefly and MCP servers — send their key to the address in their settings, on every device and
without a question. It makes no difference whether that address was typed here or came by sync.

An address that an agent put there with `write_settings`, or that an imported settings file brought
without its key, is different: the key waits until the person allows that address. The
wait is noted in the service's own `unconfirmedAddresses` (`fireflyUnconfirmedAddresses` for
Firefly) and travels with the settings, so no other device sends the key either. A plugin version
that does not know this note ignores it. An agent cannot remove the note. The person allows the
address with the button where the message appears — the chat error, the voice card, the service's
settings — or in **Review key destinations**, by typing the key again beside it, or by choosing
another address on the settings screen. An address refused on this device stays refused.

None of this lets a request of an agent or a script carry a service's key: such a request asks
as before, on each device. GitHub's connection transport is separate.

Named saved keys have an `allowedOrigins` list. It travels with their settings, but approvals
do not: each device confirms newly arrived origins. The request confirmation can add an address;
the key's card in AI → General → Secrets shows the list and lets the person remove addresses.
A permitted origin does not remove the per-request question.

Keys use HTTPS, except loopback HTTP and explicitly allowed home-network HTTP origins (port
included). **Review key destinations** shows the unencrypted warning and lets the person allow
or remove those exceptions. The dialog also accepts an address when its pending list is empty:
choose the concrete saved key or explicitly save a new named key in protected storage, then
**Allow key and address** records that key-recipient pair and the local HTTP exception when
needed. The canonical scheme, host and port and the unencrypted warning are shown beside the
action. A name collision never overwrites an existing key. Retry the original literal-header
script afterwards; no script is replayed automatically. The key-recipient permission remains visible after saving and reopening. Removing that
permission keeps the saved key and other keys' permissions; the separate HTTP exception
controls unencrypted transport for the address on this device. Other keys do not gain
permission from the HTTP exception. An imported named HTTP permission that is unconfirmed
here shows the unencrypted warning and explicit HTTP action on its own row, even with a blank
form. Cancelling script consent while persistence is pending aborts the owned operation and
waits for rollback; multi-key approval never resolves subsequent names to newly rebound keys.
Public HTTP is not eligible. Keyless local services are unchanged.


What the plugin's own settings are and what each group of them decides, for `read_settings` and
`write_settings`. Paths are dotted: `tasksFolder`, `ai.chatFolder`, `ai.agents.0.name`. One
setting per write, and the new value must be of the same type as the old one — read it first.

## Reading and changing them

`read_settings` with no arguments lists every setting with its value, or with its size when it
is a list or an object. With `path` it returns that one value as JSON; a list too long to return
whole comes back as one line per item — its place, id and name. `write_settings` takes a
`path` and a `value` and changes exactly that.

In a list, a path segment names one item by its place, its `id`, or its `name` (a label colour
by its `value`, a list of words by the word): `ai.agents.Writer.prompts`,
`headerButtons.<id>.icon`, `logsNotesTypes.log`. A name several items share is refused — use
the id.

## Changing one item of a list

Lists — `ai.agents`, `headerButtons`, `automations`, `links`, `journals`, `ai.providers`,
`taskLabelColors` and the rest — are changed one item at a time with `write_settings`' `op`,
never by writing the whole list back:

- `update` with `path` naming an item and `value` a JSON object of only the fields to change:
  `{"op":"update","path":"ai.agents.Writer","value":"{\"modelId\":\"m2\"}"}`. Nested objects
  merge — `{"toolModes":{"fetch":"ask"}}` changes one tool's mode — and `null` removes a field.
- `add` with `path` naming the list and `value` the new item; `index` inserts it at a place,
  otherwise it goes last. An agent, button, link, automation or journal is filled in with the
  same defaults the settings screen gives it, and gets an id when it has none.
- `remove` with `path` naming the item.
- `move` with `path` naming the item and `index` its new place.

Each answers with the one item it touched, which is also where its new id is. The same rules as
any write hold: types keep, keys stay out of reach, an interceptor has to be another agent and
its pattern has to compile.
`set` on a whole list still works, and a keychain id it was shown as `<hidden>` stays as it was.

Three rules hold for every write. The setting has to exist already: this changes settings rather
than inventing them, and a key the plugin never reads would otherwise sit in the file for good.
The type has to match, so a folder name cannot become a list by accident. And keys and their
keychain ids are neither readable nor writable — `ai.secrets`, anything named `apiKeyId` or
`token`, the search key, and `secretStore`, the synced keys (below). The chat index is not a
setting at all: it is a cache in a file of its own, rebuilt from the vault (see the vault
reference, Chats), and out of reach for the same reason a cache always is.

Say what changed afterwards. A setting is the person's, and a change they did not notice is a
change they cannot undo.

## Notes, tasks and journals

`tasksFolder` is where new tasks go; `tasksTimeChoices`, `tasksDateChoices` and
`tasksRecurrenceChoices` are the quick answers the task editor offers. `logsNotesTypes` names
the note types that count as logs — a note whose `type` is one of these is a log wherever it is
found, which is what the **Logs** list under a note is built from. `journals` are the journals
themselves, each with its own folder and note template. `weekStartsOnMonday` and
`busyDayThreshold` are the calendar's; `birthDate` (`YYYY-MM-DD`, empty when unset) and
`lifeExpectancy` (years, 80 by default) are what a calendar base's life in weeks is drawn from; `excludedPathsForDefaultTemplate` is where the default
template is deliberately not applied. `taskPriorityProperty` (default `priority`) selects the
property tasks read and write for priority; it is independent of the widget-only
`priorityProperties` name list. Existing note content is not migrated. `taskLabelProperty` is the task property labels are read
from (`labels` unless changed), and `taskLabelColors` gives a label a colour — a list of
`{ value, color }`, `color` one of `red`, `orange`, `yellow`, `green`, `cyan`, `blue`,
`purple`, `pink`. A label with no entry is grey.

On supported desktop installations, **Settings → Logs** shows recent window failures and
graphics process failures. Each entry can include the last health sample and show whether the
window reopened automatically. **Copy details** copies the recent entries as plain text.
If the host reports a crash or unexpected exit and a sample from the same window in the
preceding two minutes shows at least 70% heap use, Logs identifies memory exhaustion as probable.

## Finance and time

`accountsFolder`, `financeCategoriesFolder`, `transactionPathTemplate` and
`transactionTemplatePath` decide where a new transaction and its account land and what they are
made from. An empty `transactionPathTemplate` keeps existing transaction paths unchanged;
new and imported transactions use their titles in the vault root. `defaultCurrency` and
`pinnedCurrencies` are what the finance sidebar shows first.
`accountsList` is what the accounts sidebar lists: `sort` (`size` — the balance's magnitude —,
`balance` or `name`), `groupByType`, `types` (account types shown), `hideZero`, `showExcluded`
(accounts marked `excludeFromTotal`) and `currency` (one currency, or every one when empty).
`fireflyBaseUrl` is the Firefly III server a migration reads from; its token is in the keychain
(and in the synced keys when those are on), never in the settings — `fireflyToken` exists only
in old settings files and is moved to the keychain the next time the settings are saved.
`timeEntryPathTemplate` is where a time entry is written; `timeTrackableNoteTypes` and
`timeTrackAllNotes` decide which notes get the timer button in their header.

## The agent

An agent's `compactAtTokens` is optional. Leave it empty to use 300,000 tokens, capped at
75% of the active model's window when known. Set it to 0 to disable proactive notices and
`compact_context`. Manual compaction and the automatic 90% fallback remain available.

Everything under `ai.`. `ai.enabled` is the whole feature. `ai.providers` are the model
providers with their models; `ai.activeProviderId` and `ai.activeModelId` are the ones a new
chat starts on, and `ai.auxiliaryModelId` is the background model that writes titles, recaps,
summaries and compactions. `ai.agents` are the agents themselves — each with its own prompt, scope, tools
and model, its own background model (`auxiliaryProviderId`, `auxiliaryModelId`) and its own
interceptors (`interceptors`, the list in running order, each entry naming another agent's id
in `agentId` or a script marked `@interceptor` in `script`, with `checks`, `pattern`, `replyOnly`,
`contextDepth` and `enabled`; an entry naming the agent itself or a pattern that does not compile
is refused; agents saved before lists keep one interceptor in `interceptorAgentId`,
`interceptorContextDepth`, `interceptorScript` and `interceptorPattern`, which otherwise mirror
the list's first switched-on entry and, written, change it) —
and `ai.defaultAgentId` is the one a new chat opens with. `ai.commentAgentId` is
the agent a comment starts on, and `ai.commentFolder` and `ai.chatFolder` are where comments
and chats are written.

Each model's reasoning toggle stores `supportsReasoning`. Switching it off also stores
`reasoningDisabled: true`, which sends `reasoning_effort: "none"` on Chat Completions.
Switching it on clears that flag and keeps the previous `reasoningEffort` (low, medium or
high). Older models without the flag keep the provider's default when reasoning is off.
These model fields travel with the provider in settings transfers.

Each model provider has an **API** choice (`ai.providers.N.apiMode`):
`chat-completions` (the default when absent) or `responses`. Responses uses `/responses`
for streaming text, reasoning and function tools, including image input. Choose it when a
compatible endpoint requires Responses for reasoning with tools. The choice applies to every
model in that provider, including background and delegated agents, and travels with settings.
Requests send the full conversation with `store: false`; they do not depend on a saved response ID.

Each model connection has **Client name** (`ai.providers.N.clientName`): an optional
`User-Agent` for chat (including image attachments), agent, fallback and background requests,
and fetching the model list. Empty or whitespace-only keeps the existing transport defaults.
Desktop chat uses native streaming when a name is set because Chromium's page `fetch` ignores
`User-Agent`. Mobile chat still uses page `fetch`, which may ignore the header. Model listing,
image generation/editing and dictation use the native request transport; mobile header behavior
depends on Obsidian. Images and voice have separate connections and their own **Client name**
(`ai.imageProviders.N.clientName` and `ai.voice.clientName`); sharing a key does not share an
identity. All three values travel with their respective settings sections. No other identifying
client headers are added by these connections.

`ai.permissionMode` and `ai.toolModes` are permissions: the first decides whether writes are
confirmed, and the second holds one mode per tool — `off`, `ask` or `auto`. `ai.defaultScope`
and `ai.defaultFullVaultAccess` are what a chat may reach when its agent says nothing. Changing
any of these changes what an agent — including the one being asked — is allowed to do, so it is
the last thing to change quietly.

Compaction uses the chat's own model, system prompt, tools and cache routing key, not the
auxiliary model used for titles and history-card descriptions. Its final instruction requests
text only; no tool is executed during compaction. The default `compactPrompt` asks for sections
covering the owner's request and purpose, every owner message verbatim (especially prohibitions
and corrections), completed work and decisions, files/commands/errors, current work and the next
step justified by the latest instruction. A custom `compactPrompt` remains supported, including
its `{{messages}}` transcript placeholder. Recent messages remain unchanged after the summary.

`ai.prompts` holds the built-in prompts: `system`, `titleGeneration`, `recapPrompt`,
`summaryPrompt`, `compactPrompt`, `memoryTemplate` and `toolDescriptions`. `toolDescriptions`
holds overrides only — tool name to the text the person wants that tool to tell the model
instead of its own — and is usually empty. A tool's default description lives in the tool, not
in the settings; an entry equal to it, or to a default an older version saved there, is dropped
when the settings load, so writing one changes nothing. To change a description, write text
that differs; to go back to the default, remove the entry. `memoryTemplate` lays an agent's memory into
its system prompt, with `{{memory}}` standing for the list of items; an agent with no memory gets
nothing. The memory itself is `ai.agents.N.memory` — a list of `{ id, text, created }`, one
agent's own, added to and changed by `remember`, pruned by `forget`, and edited in that agent's
settings. `ai.scriptsEnabled` and `ai.scriptsFolder` are the script feature, and `ai.toolbarScripts`
the names of the scripts pinned to the toolbar, `ai.startupScripts` the scripts run when the
plugin starts, in order, with the devices each runs on, and `ai.startupScriptsPaused` the switch
that skips them (see the scripts section); `ai.reviewScripts` (on by default) is whether scripts
and templates wait for a review at all: off, everything runs as it is on every device the
settings reach, and only the person can switch it — `write_settings` refuses it, and an imported
settings file can switch it on but not off; `ai.confirmForeignScripts` holds a script that changed
without being written on a device until it is confirmed there — it switches a device on, but
whether a device checks, and what it has confirmed, is kept on that device, not in this file, so
turning it off here does not turn it off anywhere; `ai.voice` is
dictation — which model transcribes and where its key lives.

`ai.mcpServers` are the MCP servers the person connected, each `{ id, name, url, enabled, keyId,
headers, tools, fetchedAt }`. `url` is the server's MCP endpoint, reached over HTTP; `keyId`
names the keychain slot of a token sent as `Authorization: Bearer`; `headers` are sent as
written, a value naming a stored key as `${abele_key:name}`. `tools` is the list as it was last
fetched from the server, and it is what agents are told — fetching again is done in the
settings, where the person sees the new list. Tools are offered as `mcp_<server>_<tool>` aliases,
with collision suffixes when needed. In `toolModes` their keys are `mcp:` plus the JSON pair
`[server.id, originalToolName]`, independent of the server's label. They are off for an agent
until given; see the tools section. `ai.mcpLegacyToolMap` is the frozen upgrade-time ownership
of legacy aliases, used to migrate old chat permissions when those chats are opened later.
Renames and newly connected servers do not change that snapshot.

## Editor syntax highlighting

`editorSyntaxHighlight` (on by default) fills fenced-code language gaps in Source and Live
Preview with Obsidian's Prism and the current theme's token colours. Native editor tokens,
rendered blocks and reading-view highlighting stay unchanged. The switch is in **Other**,
travels with that settings section, and takes effect in already-open editors. See `display`
for the visible-range cache and large-block limits. Inline code is not language-highlighted.

## Maps

`mapCoordinatesProperty` is the note property a place is stored in — `coordinates` unless the
person changed it, and the map tools tell the person to write into whichever it names.
`mapStyle` picks the look of every map: `theme` (the default) draws OpenFreeMap's Bright in a light
theme and its Dark in a dark one; `liberty`, `bright`, `positron`, `dark` and `fiord` are those free
styles always; `custom` uses `mapStyleUrl`, a MapLibre style of one's own. None needs a key or an
account except one's own. A settings file with a URL and no `mapStyle` means that URL.

## GitHub

The persisted connection container also preserves an optional `provider` field for provider
adapters. An omitted field means GitHub. Records for unavailable providers retain their IDs,
deployment bases and key references through transfer; GitHub operations never use their keys.
They are excluded from the compatibility `github.server` and `github.keyId` projection.

The connection editor supports GitHub, Forgejo and Gitea. The Codeberg preset fills its address while
retaining Forgejo as the provider. Forgejo uses the complete deployment base
(including a port or path), native token authentication and a transient access check. Check does
not save a credential; Save does. Changing a provider or server clears the draft token and does
not reuse the previous credential binding. A Forgejo connection saved without a token can read
public repositories. A transferred connection with a missing referenced key instead reports that
the token is unavailable; it never borrows another account's key.

Forgejo browsing currently covers repository home/tree/files, branches/tags, issues and pull
request conversations, changed files and commits. File pages can pin an exact comparison base;
commit details and path history use native routes. Repository code/name search and heuristic
definitions use immutable revisions and native archives within the configured size limit.
Unsupported operations report that they are not available for this service in this version.
Changed-code search uses available patches and reports missing patches and imprecise diff links.
Native lists, pickers, comparison links, people, snippets and the single inbox use the selected
connection. Native inboxes support read, not Done; notification writes never change issue or
pull-request state. Explicit comments, merge confirmation and node PR creation use native
endpoints; drafts and threaded review replies are unavailable in the pinned APIs. Older node
host-only metadata cannot resolve deployment subpaths. Lost write responses are retained in
session memory and never blindly reposted. Creating a connection grants no agent access.
Both `forge_*` names and `github_*` compatibility names obey per-tool and per-connection
permissions; new neutral names default Off and delegated ceilings still apply.

`github.enabled` is the whole integration, off unless the person turned it on: supported service
issues, pull requests, discussions, commits and files at a ref open in tabs of their own.
Repository files and agent tools are read-only; native human comment/merge actions are explicit.
`github.openLinks` decides whether a click on such a link in a note opens that tab instead of
the browser. `github.connections` lists named connections with stable IDs, a `server` address
(empty for github.com), `owners` preferences and `isDefault` per server. Optional `account`
metadata is discovered by the access check, not typed by an agent. Every connection's `keyId`
names its keychain slot and is out of reach of these tools. `github.server` and `github.keyId`
remain compatibility projections for old plugin versions, not a second list of connections.
Each agent's `githubConnections` map stores `off`, `ask` or `auto` per stable connection ID.
The UI calls these Off, Ask and On. Missing/new IDs are Off for all hosts. On upgrade, a saved
agent without this map retains access only to the migrated single-server `github-legacy`
connection, matching its existing GitHub tool modes (Auto if any is Auto, otherwise Ask if any
is Ask). An existing map, including an empty map or explicit Off, is never changed. New agents
start with an empty map. This repair also applies if the credential was migrated earlier.
A chat's tool-mode
overrides cannot grant a connection the executing agent lacks; connection permission is separate
from the tool's own Ask/Off/Auto mode.
The token needs read access to Contents, Issues, Pull
requests and Discussions; without one only public repositories open, and discussions not at all.
While it is on, agents also have the read-only GitHub tools (the `tools` section, GitHub); with it
off they are not offered at all.
`github.defaultRepo` is the repository (`owner/repo`, or a link into it; empty by default) where
the command *Open GitHub link or item* looks up a bare `#123`, a title, a branch or a commit when
no GitHub tab has been used and nothing was opened from it yet this session.
`github.pinnedRepos` is the list of repositories pinned to the top of the command *Open GitHub
repository…*, in the order pinned, each `{ url }` with the repository's own address
(`https://github.com/owner/repo`, or the Enterprise server's), so a pin names its server. It
travels with the GitHub settings. The repositories opened lately are not here: they are this
device's own, in Obsidian's local storage.
`github.searchLimitMb` (100 by default) is the largest repository — its files at that commit
added up, in megabytes — that a tab's code search, go to definition or `github_grep` downloads
whole to search; a larger one is searched through GitHub's own code search instead, on the
default branch only.
`github.userDisplay` is what a person in a GitHub tab — an author, a commenter, a reviewer, a
commit's author — is shown by: `name` (the default), the name on their GitHub profile with their
picture, or `login`. The other one is in the tooltip, and a click on the person swaps the two in
place; someone whose profile has no name shows their login either way. Names and pictures are
kept on the device for a week (see the vault reference, GitHub people), not in these settings.
`github.pageWidth` is how wide a GitHub tab's text runs — conversations, commit messages,
rendered markdown, folder pages: `readable` (the notes' own line width), `custom` (the default,
`github.pageWidthPx` pixels, 1000 unless changed, from 400 to 4000) or `full` (the whole tab).
Diffs and code always take the whole tab. A change shows in open tabs at once.

## Calendars

`calendars.feeds` are the external calendars whose events show beside the tasks — in the sidebar
calendar, the sidebar timeline (today onward) and a daily note's footer (that day) — read only:
nothing is written to them, and no note is made from an event unless the person picks *Create
meeting note* on it. Each has an `id`, a `name`, a `color` (one of the named theme colours,
`blue` … `pink`), `enabled`, and a `source`: `ics`, a secret calendar link from Google, iCloud
or Outlook, or `caldav`, an account on a CalDAV server (`server`, `username`, and `calendarUrl`
for one of its calendars — empty for all of them). `keyId` names the keychain slot holding the
link or the CalDAV password; like every key it is out of reach of these tools, so a person adds
or changes one in **Settings → Calendars** themselves. A calendar added here without its link
shows nothing until they do. `calendars.refreshMinutes` (30 by default, 5 at least) is how often
they are read again while Obsidian is open; they are also read at startup and when their
settings change. What was last read is kept on the device (see the vault reference, Calendar
cache), so the lists show it without a network.

## Sync

Abele Sync requires a self-hosted **abele-sync** server; there is no hosted service.
Paste or scan a token in **Settings → Abele → Sync**. It includes the server and
folder or group. Root `/` means the whole vault. Each connection works independently.

The connection registry, credentials, ledger identities, pending work and pause state are
device-only. Synced settings and settings transfer never connect another device.
`sync.keySignature` is shared configuration; it does not contain connection credentials.

Agent settings tools can read `sync.connections` and write one preference as
`sync.connections.<local-id>.address` or `.paused`. Only an unprovisioned connection may
change its address; a live token stays with its original server. To connect elsewhere, use
a new token. Writes go through the token controller and report startup failure beside the
stored value. Credential slots, token keys, ledger identities and internal state are not settings.

Sync now runs unpaused connections. Pause, Disconnect and Share act on the chosen connection.
Disconnect leaves local files and other connections. Share issues an independent token;
revoking an issued token closes its access. Root and folder file exchange and incoming
executable review are active. Group exchange and attachment publication await the group binding.
New executable files, changes, renames and deletions stay pending until the exact candidate is
reviewed; a later candidate needs its own decision. Partial connections exclude `.obsidian`.

The palette has **Sync now**, **Pause or resume sync**, **Open sync settings** and
**Open deleted files**. Deleted-file history is not currently served by v2; the command
explains that limitation. **Open sync settings** and the status bar both open the Sync tab.

## Synced keys

Keys and tokens live in each device's own keychain, and a setting only names the slot. With
**Settings → Transfer → Synced keys** turned on, every key the plugin holds is also kept in one
encrypted store inside the plugin's settings file, `secretStore`, so it reaches the person's
other devices with the settings: each device is unlocked once with a passphrase and then has
every key, and a key added or changed on any device reaches the rest. Keys are still put into
each unlocked device's keychain, so turning the store off leaves them where they are. The one
key never in the store is the device sync token: each device enrols with the sync server and
keeps its own, since a device given another's token would sync as that device.

`secretStore` is not a setting: it is neither readable nor writable here, it is not carried by
a settings transfer, and nothing in it can be read without the passphrase. Each transfer section
writes only its own fields; keychain writes are limited to the references in the accepted
incoming settings, not the sender's list of slots. Status, unlocking,
changing the passphrase, removing the keys from one device and turning it off are all on that
screen and nowhere else. When a key the person expects is missing on a device, the answer may
be that synced keys are locked there — say so rather than asking for the key again.
New and changed store passphrases require at least 12 characters; existing shorter ones still
unlock. A present but malformed store is damaged, not disabled: local keys and the device's
saved unlock key stay in place until a valid copy is restored.

The same screen has **All keys**, the person's own list of every key the plugin knows on the
device — what each is for, where it is used, whether it is set and synced — where each can be
shown or copied and all of them copied at once. It is theirs alone: no tool reads it or its
values, and none should be asked to. Send a person who wants to see or copy a key there, or to the field the key was entered in:
every one of them has the same show and copy icons beside the stored key.

## Changelog

**Settings → Other → Changelog → Open changelog** opens all versions. This is an action,
not a writable setting. On a later update a dismissible notice can open the versions since
this device last ran the plugin. The version marker is local to this device and vault, not
in the settings or settings transfer; on the first version with this feature it is set
silently because older versions kept no marker.

## Everything else

`snippetsFolder` is where CSS snippets are written, `links` are the links added to note
headers, `fullWidthSidebars` widens the sidebars to the whole screen on
a phone and `halfWidthSidebarsOnTablet` to half of it on a tablet, `mermaidViewer` (on by
default, shown as **Draw diagrams**) draws mermaid and pele blocks with pele in the zoomable viewer; off shows ordinary source code,
`propertyWidgets` (on by default) draws some properties itself — a wallet's balance, sums in
number fields, file cards for File and Files properties and `cover` — `rememberNotePlaces` (on
by default) opens each note at the scroll and cursor it was left at on that device, unless it is
opened at a place of its own, `counterProperties` lists
the property names drawn as a counter, the number with − and + beside it, while that is on —
`dateProperties` (`date`, `due`), `priorityProperties` (`priority`), `labelProperties`
(`labels`) and `groupProperties` (`groups`) the names drawn as a date stepped a day at a time, a
task priority, labels and a list of links with a button adding one of the usual groups — and
`refreshDelay` is how long the plugin waits before rebuilding what a note shows.

`attachmentRules` is an ordered list of `{ notesFolder, location, attachmentsFolder,
subfolder }`: a file pasted, dropped or otherwise saved as an attachment of a note under
`notesFolder` (at any depth; `/` is the whole vault) goes where `location` says instead of
Obsidian's own attachment folder — `note` beside the note, `folder` into `attachmentsFolder`
(`/` the root), `subfolder` into a folder named `subfolder` under the note's folder. Of several
rules holding a note the one on the deepest folder wins. A rule missing its notes folder or the
field its `location` needs applies to nothing; notes under no rule keep Obsidian's setting.

`Compress pasted images` is off by default. When enabled, supported external images
can be scaled to 1280, 2000, or 3000 pixels on the longest side, or kept at their
original dimensions. A smaller encoding replaces the original at import time.
HEIC images that the device can decode are saved in a widely readable format even if the result is larger.
Obsidian’s phone attachment picker handles files internally and shares its byte-saving method with other features, so it follows the host’s normal import behavior.

`headerButtons` are buttons on notes, each `{ id, name, icon, runs, commandId, scriptName, params,
enabled, iconOnly, allNotes, noteTypes, folders, tags, otherFiles, conditions, conditionMode }`.
`runs: "command"` (what a new one is) runs `commandId`, any command id Obsidian has — a script's
is `abele:` followed by its command id — from among the icons at the top right of the note; on
a phone the third and later go into the note's more-options menu, and one whose command is not
registered (its plugin off) is hidden. `runs: "script"` (the default for an item without it)
runs `scriptName` with `params`, templates of the note's `{{title}}`, `{{path}}` and frontmatter,
from the plugin's header inside the note. Where it shows: every note with `allNotes`, else a
note of one of `noteTypes`, with one of `tags` (nested ones count, `#` optional), or under one of
`folders` (`*` is one folder, `**` any depth); then `conditions` on properties, `all` or `any`
by `conditionMode`. `otherFiles` puts a command button on PDFs, canvases, books and other
non-note files too, by folders and tags alone. They travel in a transfer, but header buttons
and automations always arrive with `enabled: false`; the person enables them locally afterwards.

`quickButton` is the floating button on a phone: `enabled` (off by default, it is a concept),
`tablet` (a tablet too), `side` (`right` or `left`), `lift` (pixels above where it rests,
dragged there by hand) and `actions`, the person's own entries at the top of its menu — each
`{ id, type, commandId, scriptName, name, icon }`, `type` being `command` or `script`. A command
entry is left out of the menu wherever the command cannot run. It travels in a transfer.

`linter` is the linter's setup: `exclude`, folders or globs no rule looks in, and `rules`, by rule
id (a built-in's, or `script:<name>`), each `{ enabled, severity, folders, exclude, types,
property, value, params }` — `severity` `error` or `warning`; `folders`/`exclude` folders or globs
(`Projects/*/Tasks`, `**/*.excalidraw.md`); `types` note types; `property`/`value` a property the
note must have, equal to the value when one is given; `params` the rule's own (for
`required-properties` a `properties` list whose entries may carry a default, `created: {{ctime}}`).
A rule with no entry runs as it ships. It travels in a transfer.

`reader` holds the book reader's settings. Among them `selectionScripts` is the book menu, the
scripts offered first on words selected in a book, in order: each `{ script, name, icon }`,
`script` being the script's `@name` and an empty `name` or `icon` meaning the script's own.
Scripts whose header says `@book` follow them without being listed; listing one gives it a place
and a name. `font` is `theme`, `serif`, `sans`, `book`, or `vault:<family>` for a family from
the fonts folder; `fontsFolder` is that folder's path (`Fonts` by default, empty for none), whose
`.ttf`, `.otf`, `.woff` and `.woff2` files are the reader's own fonts. It travels in a transfer
with the rest of `reader`; the font files themselves are vault files and go with the vault.

`keyboardDiagnostics` shows a panel at the top of the screen with what the app reports about
the on-screen keyboard — page and viewport sizes, Obsidian's keyboard height, the open dialog
and the focused field, the last keyboard events. It is a troubleshooting aid, off by default,
and is not carried by a settings transfer — but it is in the settings file, so while Abele Sync
carries **Plugin settings**, turning it on on one device turns it on on the others.

A header button runs `scriptName` with `params`, and shows on notes whose `type` is in
`noteTypes`, on notes anywhere under one of `folders`, or on every note when `allNotes` is on —
task notes included. `conditions` narrows that further by the note's frontmatter: each is
`{ property, test, value }`, `test` one of `equals` (the property is `value`, or holds it in a
list; case is ignored and `Garden` matches `[[Garden]]`), `not-equals` (anything else, a missing
property included), `filled` or `empty`. `conditionMode` is `all` (the default) or `any`. A
button with conditions and no `noteTypes`, `folders` or `allNotes` shows on any note that fits
them. `icon` is a Lucide name without its `lucide-` prefix (`calendar`, `play`); the settings
pick it from a grid. `enabled: false` keeps it configured but hidden, `iconOnly` leaves its
`name` off the header, and the order of the list is the order in the header.

`automations` is the list of scripts that run by themselves (the `scripts` docs, Automations).
Each rule has `event` — one of `task.completed`, `task.reopened`, `task.created`,
`task.changed`, `task.date-changed`, `note.created`, `note.changed`, `note.renamed`,
`note.deleted` — and runs `scriptName` with `params` (templates, as for a header button) on
notes whose `type` is in `noteTypes` (empty is any; ignored for task events), under one of
`folders` (empty is anywhere), and, when `property` is set, whose property equals `value` (or
is filled in, when `value` is empty). `throttleSeconds` is how often at most it runs for one
note, 0 for every change; `includeExternal` also runs it for changes that arrived by sync;
`enabled: false` keeps it without running it. A rule an agent adds needs an `id` of its own.

In Models → Voice input, choose **Speech-to-text server** to send dictation to a
speech server. Enter its HTTPS base URL with the API prefix the server uses, such as `/v1`, or
the full `/audio/transcriptions` URL. Enter the server's model name and optionally a language
code. If the server requires a key, the person types it in **API key** in the same section, as for
a model provider. Blank means no key is sent. The key goes to the address in these settings on
every device; an address put there by an agent, or by an imported file that did not bring the
key, waits for the person first.

### On-device dictation

Choose **On this device** in Models → Voice input. Select a language and writing system, or use the voice or app language.
Languages in the same model pack share one download. Press **Download model** to fetch
the verified model weights from a pinned TinyASR revision on
`raw.githubusercontent.com`. Once ready, recognition runs locally and can be
used offline. If the voice card needs the model, download it there and retry
the action with the existing recording.

When a model is ready, the voice card shows the words as you speak on devices
with live capture support. Pause leaves the text in place. Finish checks the
whole recording and shows the final words above the actions. If that check
fails, the card keeps the recording and marks the live words unfinished.
Try an action again to retry recognition. If the retry fails, you can explicitly
use the unfinished words. A slow or interrupted live preview can give way to a
short status line while the recording continues.

On-device recording also collects compact audio pieces for the final pass and
any retry. If capture covered the recording, recognition reads one piece at a
time. If capture missed audio, recognition uses the original recording.
