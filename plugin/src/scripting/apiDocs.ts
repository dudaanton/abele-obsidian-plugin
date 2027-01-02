/**
 * What a script can call, written once for both readers.
 *
 * The agent asks for this through the `script_api_docs` tool before it writes a script; a
 * person asks for it through the "Show script API reference" command, which renders it as
 * markdown in a modal. Same text either way — two copies would drift, and the one the person
 * reads would be the stale one.
 */
export const SCRIPT_API_DOCS = `# Script API Reference

Scripts are async JavaScript functions that run with full vault access (no scope restrictions).
All functions below are available as top-level globals — no imports needed.
Use \`return\` to output a result string.

---

## Header Format

Every script must start with a comment block declaring its metadata:

\`\`\`js
// @name My Script Name
// @description What the script does
// @icon lucide-icon-name
// @param paramName string "Required string parameter"
// @param count number? "Optional number parameter"
// @param dryRun boolean? "Optional flag (shown as toggle in UI)"
// @param style string "CSS style" = "bold"
// @param limit number? "Max results" = 50
// @param verbose boolean? "Verbose output" = true
// @book
// @chat-selection
// @toolbar
// @startup
// @lint warning
// @interceptor 60
\`\`\`

- \`@icon\`: Lucide icon name for toolbar display (e.g. \`scroll-text\`, \`sparkles\`, \`wand\`). Defaults to \`scroll-text\` if omitted. See https://lucide.dev for available icons.
- Parameter types: \`string\`, \`number\`, \`boolean\`, \`text\`
- Add \`?\` after type for optional (e.g. \`number?\`)
- Boolean params are rendered as toggles, not text inputs
- Default values: add \`= value\` after description. Use quotes for strings with spaces: \`= "my value"\`
- Defaults pre-fill the form UI and are used as fallback when the param is not provided (e.g. via link URL)
- Add \`selection\` after description/default to auto-fill from editor selection: \`// @param text string "Input text" selection\`. Run on words in a book or saved chat message, it is filled with those captured words
- \`@book\`: the script is on the book menu, offered first on the book reader's selection bar (so can any script chosen in Settings → Books, and any script can be picked there from the list); see \`book\` below
- \`@chat-selection\`: opt into the chat selection menu independently of \`@book\`. Settings → Scripts → Selection menus → Chats owns order, label and icon; membership pins a script only to that surface. Unlisted header opt-ins follow alphabetically. Removing a settings pin does not disable a header opt-in
- \`@toolbar\`: the script is on the toolbar — an icon on the left ribbon on a computer, run on the note in front and its selection, and a place on the phone's toolbar above the keyboard (so can any script pinned from the script library)
- \`@startup\`: the script runs each time the plugin starts, after the vault is open, with its parameter defaults and no forms (\`form()\` answers \`null\`); \`@startup desktop\` or \`@startup mobile\` runs it on those devices only. A script that needs a parameter without a default is skipped. The startup list in Settings → Scripts → Startup does the same and sets the order
- Parameters are available via the \`params\` object (e.g. \`params.paramName\`)
- \`@lint\` (or \`@lint warning\`): the script is a rule of the linter, not something to run — no command, no agent tool. Declare \`function check(note)\` returning what is wrong: a list of messages or of \`{ message, line, fixable }\` (line 1-based over the whole file). Optionally \`function fix(note)\` returning the note's whole new text, or \`null\`. (Or \`return { check, fix }\`.) \`note\` has \`path\`, \`name\`, \`folder\`, \`content\`, \`lines\`, \`frontmatter\` (parsed, or \`null\`), \`frontmatterError\`, \`frontmatterEnd\`, \`body\`, \`bodyStart\`, \`ctime\`, \`mtime\`. Only read: \`read\`, \`ls\`, \`find\`, \`noteInfo\`, \`listTemplates\`, \`activeNotePath\`, \`log\`, \`dayjs\` work; anything that writes, asks, opens or fetches throws. Keep \`check\` fast and pure: it runs once per note over the whole vault. The rule is set up in Settings → Linter, with the built-in ones
- \`@interceptor\` (or \`@interceptor 60\`): the script is a chat interceptor, not something to run — no command, no agent tool. Chosen as an agent's or a chat's interceptor, it runs on each message the person sends there (only those matching the interceptor's pattern, when one is set) before the agent sees it (or alongside the agent with **Reply only**), and what it returns decides what becomes of the message; see \`message\` and \`chat\` below. The number is how many seconds it may take, 30 unless it says (at most 600)

---

## Workspace

| Function | Returns | Description |
|----------|---------|-------------|
| \`activeNotePath()\` | \`string \\| null\` | Get the file path of the currently active note (null if no note is open) |

---

## File Operations

All async. Full vault access — no scope restrictions.

| Function | Returns | Description |
|----------|---------|-------------|
| \`read(path)\` | \`string\` | Read file content |
| \`edit(path, oldString, newString)\` | — | Replace first exact match of \`oldString\` with \`newString\` |
| \`write(path, content)\` | — | Overwrite entire file with new content |
| \`create(path, content)\` | \`string\` | Create new file (parent folders created automatically). Returns the path it was created at |
| \`remove(path)\` | — | Move file to trash |
| \`move(from, to)\` | \`string\` | Move or rename a file. Returns where it ended up |
| \`copy(from, to)\` | \`string\` | Copy a file. Returns where the copy ended up |
| \`ls(path?)\` | \`string[]\` | List folder contents (file/folder paths). Omit path for vault root |
| \`find(opts)\` | \`string[]\` | Search files (see below) |
| \`replace(path, actions)\` | \`string\` | Apply replacement actions to a file (see below) |
| \`open(path)\` | — | Open a file in the Obsidian editor |
| \`setCover(notePath, mediaPath?)\` | — | Set cover image from a vault path or HTTP(S) image address. If mediaPath omitted, uses first media embed in note. Handles video thumbnails automatically |
| \`noteInfo(path)\` | \`object\` | What a note is, ready for a card (see below) |

A name cannot carry \`* " \\ / < > : | ?\`, nor \`#\`, \`^\`, \`[\` or \`]\` — a wikilink cannot point
past those. They are taken out rather than refused, which is why create, move and copy return the path:
use what comes back, not the string you passed.

### noteInfo(path)

Everything a script wants to know about a note before it shows it, without parsing the file:

\`\`\`js
const n = await noteInfo('Notes/Aftersun.md')
// n.path, n.name, n.folder            — where it is
// n.title                             — frontmatter \`title\`, else the file name
// n.frontmatter, n.tags               — properties as objects; tags without \`#\`, frontmatter and body together
// n.created, n.modified               — ISO timestamps
// n.cover                             — frontmatter \`cover\`, else the first image embed, as a vault path or HTTP(S) address — or null
// n.body                              — the markdown without frontmatter, for \`Markdown({ text: n.body, filePath: n.path })\`
// n.text                              — the prose: no markup, embeds or \`::abele-gallery::\` markers, lines kept
// n.excerpt                           — the first ~280 characters of \`text\`, cut at a word
// n.words
\`\`\`

Use it for a feed, a deck, a list: \`read()\` gives the file as written, and a card built from
that shows the frontmatter, the gallery marker and a link name where the picture should be.

### find(opts)

Supports both simple shorthand and advanced criteria:

**Shorthand** (fields are AND-combined):
\`\`\`js
await find({ name: "daily" })                        // name contains "daily"
await find({ property: "type", value: "task" })      // property equals value
await find({ content: "TODO" })                      // body contains "TODO"
await find({ folder: "Projects" })                   // anywhere under Projects/
\`\`\`

**Advanced criteria** — each criterion has \`type\`, \`operator\`, and optionally \`property\`/\`value\`:
\`\`\`js
await find({
  criteria: [
    { type: "property", operator: "equals", property: "type", value: "task" },
    { type: "property", operator: "notExists", property: "completed" },
    { type: "name", operator: "regex", value: "/2026-04/" },
  ],
  include_frontmatter: true,  // include YAML properties in results
  limit: 100,                 // max results (default 50)
})
\`\`\`

Criteria types: \`path\`, \`name\`, \`property\`, \`content\`
Operators: \`equals\`, \`contains\`, \`notContains\`, \`startsWith\`, \`endsWith\`, \`regex\`, \`exists\`, \`notExists\`
(\`exists\`/\`notExists\` only for \`property\` type)

Shorthand and criteria can be combined — they are merged.

### replace(path, actions)

Apply one or more replacement actions to a file. Actions are applied sequentially.

\`\`\`js
await replace("Notes/note.md", [
  { type: "set-property", property: "status", value: "done" },
  { type: "remove-property", property: "draft" },
  { type: "add-to-list", property: "tags", value: "reviewed" },
  { type: "remove-from-list", property: "tags", value: "pending" },
  { type: "replace-in-list", property: "tags", old_value: "old-tag", value: "new-tag" },
  { type: "replace-in-content", old_value: "old text", value: "new text" },
  { type: "replace-in-content", old_value: "/regex/gi", value: "replacement" },
  { type: "replace-in-property", property: "title", old_value: "old", value: "new" },
  { type: "move", directory: "Archive/" },
])
\`\`\`

Action types: \`set-property\`, \`remove-property\`, \`add-to-list\`, \`remove-from-list\`, \`replace-in-list\`, \`replace-in-content\`, \`replace-in-property\`, \`move\`.
\`old_value\` supports regex in \`/pattern/flags\` format for replace operations.
List values can contain \`;\` separator to add/remove multiple items at once.

---

## Templates

| Function | Returns | Description |
|----------|---------|-------------|
| \`applyTemplate(path, variables?)\` | \`string\` | Create note from template. \`variables\`: \`{ name: value }\` |
| \`listTemplates(type?)\` | \`string\` | List available templates, optionally filtered by type |
| \`createFromTemplate(templatePath)\` | — | Open the create-note-from-template modal for a specific template |

---

## Network

| Function | Returns | Description |
|----------|---------|-------------|
| \`fetch(url, opts?)\` | \`{ status, headers, data, text }\` | HTTP request; default five minutes and 20 MiB; configurable up to thirty minutes and 200 MiB |
| \`downloadImage(url, filename?)\` | \`string\` | Download image to vault, returns saved path |
| \`downloadFile(url, opts?)\` | \`string\` | Download any file to vault, returns saved path |

\`fetch\` options: \`{ method?, headers?, body?, multipart?, maxUploadBytes?, timeout?, maxBytes? }\`
\`body\` accepts a string, \`ArrayBuffer\`, typed array, \`DataView\` or \`Blob\`. Use
\`JSON.stringify\` for JSON and set \`Content-Type\` in \`headers\`. A binary body sends its
exact bytes (only the selected range for views), with no saved-key substitution in
those bytes. Direct body uploads are buffered and have no Script API size cap. Device memory,
transport and server limits apply. \`maxBytes\` limits the response.
All three network methods accept \`timeout\` (milliseconds, maximum 1800000; missing, zero or negative values use the default 300000) and \`maxBytes\` (positive integer bytes, default 20971520, maximum 209715200).
For example: \`await fetch(url, { timeout: 1200000, maxBytes: 100 * 1024 * 1024 })\`.
Invalid options fail before sending. Deadlines include redirects. Desktop stops reading at
the size limit. On mobile, the native API exposes Content-Length only after buffering the
whole body, so size checks cannot prevent that allocation. A timed-out mobile request may
finish in the platform; its answer is ignored.

\`downloadFile\` options: \`{ filename?, extension?, method?, headers?, body?, timeout?, maxBytes? }\` — supports POST for APIs that return binary (e.g. TTS).
\`downloadImage\` options: \`{ filename?, headers?, timeout?, maxBytes? }\`

A timeout ends the wait and prevents a late response from starting a vault write. Mobile cannot recall a request already sent, or cancel a vault write already issued.
Secret substitution: use \`\${abele_key:name}\` in url, headers, or text body to inject secrets configured in AI settings.

Script fetch returns the redirect response before a saved key, binary body or
multipart request can cross origins. Check the status before using the response.

### Multipart uploads

\`hashFile(path, 'SHA-256')\` reads a local vault file in chunks and returns lowercase
hex. Both hashing and uploads require indexed regular files with vault-relative paths.
Download offloaded originals first. Absolute paths, URLs, traversal and linked paths
are refused. A size or modification time change during the read fails the operation.

\`\`\`js
const path = 'Samples/sample.bin'
try {
  const sha = await hashFile(path, 'SHA-256')
  const result = await fetch('https://upload.example/items', {
    method: 'POST',
    headers: { Authorization: 'Bearer \${abele_key:sample}' },
    multipart: {
      fields: { metadata: JSON.stringify({ sha }) },
      files: [{ field: 'files', path, filename: 'example.bin', mime: 'application/octet-stream' }]
    },
    maxUploadBytes: 64 * 1024 * 1024,
    timeout: 300000
  })
  return { status: result.status, etag: result.headers.etag }
} catch (error) {
  if (error.sent) return 'Check the destination before retrying.'
  if (error.code === 'FILE_CHANGED') return 'Wait for the file to finish saving.'
  if (error.code === 'UPLOAD_TOO_LARGE') return 'Choose a smaller batch.'
  throw error
}
\`\`\`

Choose POST, PUT or PATCH. Supply at least one field or file. Omit \`body\`, \`onChunk\`,
\`Content-Type\` and \`Content-Length\`. The plugin supplies the boundary and framing.
UTF-8 string fields come first, followed by files in array order. Repeated file
field names are allowed. The default filename is the basename. MIME defaults to the
type inferred from the path or \`application/octet-stream\`. All parts, paths and
names are literal. Saved keys in headers use the usual destination approval.

- Up to 100 files. \`maxUploadBytes\` is a positive integer limiting the sum of file
  sizes, default and maximum 2 GiB. Fields and framing together have a separate
  4 MiB limit. Field names and filenames allow up to 4096 UTF-16 code units.
- Desktop streams from disk with backpressure, up to 2 GiB plus 4 MiB of framing
  and fields. Phone buffers at most 16 MiB including framing, checked before reading.
  Phone uploads need the original browser fetch and server CORS permission. Expose
  ETag through CORS to read it. Phone hashing requires local byte-range support.
- \`maxBytes\` limits the response. HTTP errors such as 409, 412, 413 and 415 are
  ordinary results. Uploads never follow redirects or retry. A browser redirect
  fails the request. An early server error returns its HTTP status. A success
  response completed before all bytes were sent raises UPLOAD_INCOMPLETE.
  Stop or an optional multipart \`signal\` cancels the operation.
  The timeout includes preparation and transfer. An issued file read may finish.
- Check \`error.code\` for \`INVALID_MULTIPART\`, \`INVALID_PATH\`, \`INVALID_ALGORITHM\`,
  \`FILE_NOT_FOUND\`, \`FILE_CHANGED\`, \`FILE_READ_FAILED\`, \`UPLOAD_DENIED\`,
  \`UPLOAD_TOO_LARGE\`, \`UPLOAD_UNSUPPORTED\`, \`UPLOAD_ABORTED\`, \`UPLOAD_TIMEOUT\`,
  \`UPLOAD_FAILED\` or \`RESPONSE_TOO_LARGE\`. A file index, when supplied, starts at
  zero. When \`error.sent\` is true the server may have committed the upload.

### Chat listeners

In an approved listener, \`listener\` supplies \`op\`, \`uuid\`, \`device\`, \`params\`, \`cursor\` and
\`fetch\` (the same buffered request as \`ctx.fetch\`, throwing on non-2xx responses).
For \`poll\` return \`{items:[{id,data}],cursor,more}\` with stable string IDs, a string
cursor and boolean more. For \`ack\` send the completed cursor and return true, or
just return without a value if the service has no acknowledgement. Let failures
throw. Only the first interactive poll can ask to allow a saved key's address.
See Scripts for the full example. Start via \`manage_background_tasks\` with
\`action: "start_listener"\`, the script tool name (\`script_<slug>\` as listed among your tools)
or the script's own name, and non-secret JSON params.

### Zip

| Function | Returns | Description |
|----------|---------|-------------|
| \`unzip(zipPath, targetFolder?)\` | \`string[]\` | Extract zip inside the target folder (defaults to zip filename without extension). Rejects escaping paths before any write; maximum 64 MB compressed, 512 MB unpacked and 5000 entries. Returns created file paths |

---

## AI

| Function | Returns | Description |
|----------|---------|-------------|
| \`agent(task, opts?)\` | \`string \\| string[]\` | Hand a task to an agent |
| \`extractVideoFrames(path, opts?)\` | \`VideoFrame[]\` | Sample a vault video in memory on desktop and mobile |
| \`agents()\` | \`object[]\` | List agents: \`{ id, name, description, utility }\` |
| \`generateImage(prompt, model?)\` | \`string\` | Generate image from text, returns vault path |

\`generateImage\` model parameter: optional \`"providerId::modelId"\` key from image generation settings. If omitted, uses the default image model.

\`agent\` options: \`{ agent?: string, items?: string[], batchSize?: number, images?: { dataUrl: string }[] }\`
- \`agent\` — the name or id of the agent to run. Defaults to the agent new chats start on.
- \`items\` — fan out: one sub-agent per item, results returned in the same order.
- \`batchSize\` — how many run at once when fanning out (default 5, max 10).
- \`images\` — up to 32 in-memory JPEG, WebP or PNG base64 data URLs; sent to every branch.
  The selected model must accept image inputs. Provider refusal rejects with an image-input error.

The agent brings its own model, instructions, tools and scope. Call \`agents()\` to see what is configured.

\`\`\`js
const summary = await agent("Summarise this note", { agent: "Researcher" })
const each = await agent("Extract the date", { items: paths })
const frames = await extractVideoFrames('Media/sample-clip.mp4', { count: 8, maxWidth: 768, format: 'jpeg' })
const description = await agent('Describe these frames in order', { images: frames })
\`\`\`

\`extractVideoFrames\` uses the platform video decoder and one canvas, on desktop and mobile.
Options default to \`{ count: 8, maxWidth: 768, format: 'jpeg' }\`: count is an integer 1–32,
maxWidth an integer 1–2048, format jpeg/webp/png. Frames are sampled at
\`duration * (i + 1) / (count + 1)\`, skipping both endpoints. Each frame is
\`{ dataUrl, timestamp, width, height }\` (timestamp in seconds). Aspect ratio is preserved,
never enlarged; height is also capped at 2048 pixels. JPEG/WebP quality is 0.8.
Only encoded frames remain in memory; no images are written to the vault. Codec support
depends on the platform. Missing files, unusable duration, unsupported encoding and decoder
errors reject; metadata, each seek and each frame presentation time out after 15 seconds.
The decoder briefly plays muted and inline after each seek, waits for a presented frame,
then pauses before encoding. Stopping the script releases the decoder. This function needs
no external executable or service.

---

## Analytics

\`analytics\` — statistics over finance, notes and bases, the same as the \`read_data\` and
\`analyze_data\` tools but answering with objects. Read-only; rows outside the scope are left out.
Sources, analyses and every option: \`query_docs\` section \`analytics\`.

| Function | Returns | Description |
|----------|---------|-------------|
| \`analytics.read(source)\` | \`{ columns, rows, meta }\` | A source as a table, money in decimals |
| \`analytics.profile(source, { where?, limit? })\` | \`object\` | Columns profiled, row count, first rows |
| \`analytics.analyze(spec)\` | \`object\` | Totals, groups, series, trend, seasonality, correlation, forecast, anomalies |
| \`analytics.describe(values)\` | \`object\` | count, sum, mean, median, stdev, min, max, percentiles |
| \`analytics.percentile(values, p)\`, \`analytics.median(values)\` | \`number\` | |
| \`analytics.resample(points, { period, agg, fill })\` | \`{ period, value, n }[]\` | \`points\`: \`{ date: 'YYYY-MM-DD', value }[]\` |
| \`analytics.rolling(values, window, agg?)\` | \`(number \\| null)[]\` | Rolling mean or sum |
| \`analytics.linearFit(values)\`, \`analytics.trend(series)\` | \`object\` | Slope, r², change |
| \`analytics.correlation(xs, ys, { method?, detrend? })\` | \`object\` | r, n, p and a hint |
| \`analytics.forecast(values, { method, horizon, window?, season? })\` | \`object\` | Points with 80%/95% ranges |
| \`analytics.anomalies(values, { method?, threshold? })\` | \`object\` | Values past the IQR fences or a z-score |

Source: \`{ kind: 'finance', measure?: 'transactions' | 'flow' | 'balance', from?, to?, accounts?,
categories?, only?, linkedTo?, currency? }\`, \`{ kind: 'notes', folder?, type?, where?, tag?, date?,
columns? }\` or \`{ kind: 'base', path, view? }\`.

\`\`\`js
const a = await analytics.analyze({
  source: { kind: 'finance', only: 'expense', currency: 'EUR' },
  period: 'month',
  analyses: ['trend', { type: 'forecast', horizon: 3 }],
})
log(a.trend.slopePerPeriod, a.forecast.points)
const weights = await analytics.read({ kind: 'notes', folder: 'Daily', columns: ['weight'] })
\`\`\`

---

## Scripts

| Function | Returns | Description |
|----------|---------|-------------|
| \`runScript(name, params?)\` | \`string\` | Call another script by name |

---

## UI

| Function | Returns | Description |
|----------|---------|-------------|
| \`notice(message, timeout?)\` | — | Show Obsidian notification |
| \`setStatus(text)\` | — | Say what the script is doing now — shown in the status bar and against the run |
| \`form(fields)\` | \`object \\| null\` | Ask for values: a dialog when a person runs the script from a command, note button, link or open view; a form handed to the agent from a chat. \`null\` when nobody answers |
| \`show(markdown, title?)\` | — | Show rendered markdown to read when a person runs the script or it has a view open |

\`form\` fields: \`[{ name, label, type?, options?, default?, required?, text?, filter?, multiple?, returns?, create?, placeholder? }]\`
Types: \`"text"\` (default), \`"textarea"\`, \`"note"\`, \`"note-picker"\`, \`"select"\`, \`"boolean"\`, \`"markdown"\`

A \`"note-picker"\` field chooses notes by typing, as in the quick switcher, out of the ones its
\`filter\` lets through. The filter speaks \`find()\`'s shorthand and criteria — \`name\`,
\`folder\`, \`property\`/\`value\`, \`criteria\` — except \`content\`, which it refuses. Its answer
is the note's path, or with \`returns: "link"\` a wikilink; with \`multiple: true\` a list of
them (an empty list when nothing is chosen). \`default\` takes the same. \`create: true\` offers
to make a note of a name nothing matches, in the filter's folder and carrying its property; it
is off unless asked. Asked from a chat, the agent is shown the notes it may choose from and a
note outside the filter is sent back to it.

From a chat the agent answers with \`answer_form\`, which it has whenever it may run a script. The
form waits past the end of its turn, and answers \`null\`, as a dismissed dialog does, when the
agent cancels, when the chat is stopped, closed or deleted, or after 30 minutes without an answer.
Always handle \`null\` by ending the script: one that keeps asking after that is stopped.

\`\`\`js
const r = await form([
  { name: "wallet", label: "Wallet", type: "note-picker", filter: { property: "type", value: "account" } },
  { name: "people", label: "With", type: "note-picker", filter: { folder: "People" }, multiple: true, returns: "link" },
])
// r.wallet → "Finance/Accounts/Cash.md"      r.people → ["[[Anna]]", "[[Boris]]"]
\`\`\`

A \`"note"\` field is Obsidian's own note editor: links with \`[[\`, formatting, checklists and, on
a phone, Obsidian's toolbar above the keyboard. Its value is the markdown written in it. Use it
where the answer is a piece of a note — a description, a journal entry — rather than a word.

A \`"markdown"\` field asks for nothing: it renders \`text\` as markdown for the person to read
and select, and returns no value. Use it to explain a form, or to put a result beside the
questions. \`show(markdown, title?)\` is the same block on its own — prefer it over
\`notice\` for anything long: a notice is truncated, disappears, and cannot be selected.

### Views

A script can open a tab of its own — cards, buttons, inputs, markdown, tables, its own HTML
and CSS — and keep handling presses after the run has ended. Call \`script_api_docs\` with
\`section: 'views'\` for that reference. In short:

\`\`\`js
const v = view({ title: 'Hello' })
const b = new Button({ text: 'Press me', onClick: () => notice('Pressed') })
v.body = [new Markdown('# Hello'), b]
await v.open()
\`\`\`

---

## Globals

| Name | Type | Description |
|------|------|-------------|
| \`params\` | \`object\` | Resolved parameter values from the script header |
| \`event\` | \`object \\| null\` | What happened, when an automation started the run (see above) |
| \`book\` | \`object \\| null\` | The words in a book the script was run on from the reader (see below) |
| \`selection\` | \`object \\| null\` | Read-only captured selection, its source metadata and backlink (see below) |
| \`books\` | \`object\` | Reader-file library, saved progress and navigation (see below); not available in lint rules |
| \`analytics\` | \`object\` | Statistics over finance, notes and bases (see Analytics above) |
| \`vocabulary\` | \`object\` | Words a note's properties or a highlight name, underlined in books (see below) |
| \`message\` | \`object \\| null\` | The message, or the agent's answer, an interceptor script decides about (see below) |
| \`chat\` | \`object \\| null\` | The chat that message is sent in, read-only (see below) |
| \`signal\` | \`AbortSignal\` | Cancellation signal — check \`signal.aborted\` in long loops |
| \`dayjs\` | \`function\` | [Day.js](https://day.js.org) date library — \`dayjs()\`, \`dayjs('2026-01-01').add(7, 'day')\`, \`.format('YYYY-MM-DD')\`, etc. |
| \`log(...args)\` | — | Append to script output. Objects are JSON-stringified |

\`log()\` output is captured and returned as the script result.
You can also \`return "result"\` directly.

### event — when an automation started the run

A script can be run by itself when something happens to a note (Settings → Scripts →
Automations). Such a run finds what happened in \`event\`; any other run finds \`null\` there.

\`\`\`js
event.kind        // what the automation waits for: 'task.completed', 'task.reopened',
                  // 'task.created', 'task.changed', 'task.date-changed', 'note.created',
                  // 'note.changed', 'note.renamed', 'note.deleted'
event.kinds       // every one of those this change was — completing a task also changes it
event.path        // the note; where it was, for a deleted one
event.oldPath     // before a rename
event.type        // its \`type\` frontmatter
event.before      // frontmatter before the change — null for a new note
event.after       // frontmatter after it — null for a deleted note
event.changed     // names of the properties that changed, added or removed
event.bodyChanged // whether the text below the frontmatter changed
event.origin      // 'local' — made on this device — or 'external', arrived by sync or from another app
event.rule        // { id, name } of the automation
\`\`\`

\`\`\`js
// @name Log completed task
// @param log string "Log note" = "Task log.md"
if (!event) return 'Meant to be run by an automation'
const line = '- ' + dayjs().format('YYYY-MM-DD HH:mm') + ' [[' + event.path.replace(/\\.md$/, '') + ']]\\n'
const text = await read(params.log).catch(() => null)
if (text === null) await create(params.log, line)
else await write(params.log, text + line)
\`\`\`

What the script writes does not set off the same automation again, and an automation set off
by another one's write stops after three in a row. A script that writes to the note it was
run for is therefore safe; one that writes to every note of the type it waits for is still
only run once per note per the automation's interval, measured from the start of the run.
Four runs can hold queue slots. After ten seconds a run frees its slot but continues working.
The same rule still waits for it to finish before running again on that note. In one minute, the 31st run of a rule on the same note or the 5,001st run of
that rule across all notes pauses that rule until the automations are edited or Obsidian
restarts. The notice identifies the rule and the note that hit the limit.
\`event\` is not a reserved name: a script with its own
\`const event\` simply has its own.

### books — reader-file library

\`books.list()\` returns every readable book/PDF file in the vault as detached snapshots;
\`books.get(path)\` returns one or null. Neither opens or parses a binary. No book-note,
cover, attachment or file-finding data is inferred. Unlike \`book\` (the selection context
from the reader), \`books\` is available to any ordinary script. Not in lint rules.

Each result has \`path\`, \`format\` (epub/mobi/azw/azw3/fb2/fbz/cbz/pdf), \`title\`,
\`author\` (cached from the book on opening, otherwise null), \`position\` (saved
\`{ cfi, fraction, at }\` or null), \`progress\` (fraction 0–1 or null), \`finished\`,
\`pageCount\`, \`currentPage\`, \`pageUnit\` ('locations', 'pages' or null),
\`lastOpenedAt\`, \`lastPositionAt\`, \`highlightCount\`. Dates are epoch milliseconds.
\`at\`/\`lastPositionAt\` change when the saved CFI changes; opening changes only
\`lastOpenedAt\`. Zero progress is real. Finished means progress reached 1 (reading
backward may unset it). For reflowing books the engine tracks whole-book locations of
roughly 1,500 bytes, **not printed pages**; fixed layout/PDF use real page counts.
\`currentPage\` is the 1-based approximate \`ceil(progress * pageCount)\`, clamped to
1–count. Measurements are null until a normal reader open, without parsing unopened
books to backfill. \`highlightCount\` is null unless an open reader tab has indexed
highlights (zero then means none).

\`await books.open(path)\` reuses an existing Abele book tab or opens a new tab, even
for PDFs with automatic takeover off, restoring the reader's latest saved place. It
throws on unknown/unsupported paths. \`books.onChange(fn, { signal: v.signal })\` returns
an unsubscribe and invalidates on local reading, synced reader data, vault file events and
tab layout changes (including reader closure and loss of a cached highlight count);
re-query in the callback. Subscribe before the initial list, using the *view* signal
(not the run's \`signal\`), and use \`v.on('focus', refresh)\` or a manual Refresh
button to recover external changes. See \`query_docs\` section \`scripts\` for a
runnable shelf using Card, Grid, Search and Button. No position setter is exposed.

### selection — captured words and their source

Book runs also receive read-only \`selection\`: \`text\`, \`sentence\`, \`title\`, \`pathHint\`,
\`backlink\`, and \`source\`. \`source.kind === 'book'\` carries \`place\` (the CFI),
\`chapter\` and \`language\`; the existing \`book\` API is unchanged. Other ordinary runs
receive \`null\`. A script may declare its own \`selection\` variable.

The shared runtime also supports \`source.kind === 'chat'\`: \`chatId\`, \`messageId\`,
\`revisionId\`, \`role\`, \`author\`, \`quote\`, rendered \`range\`, \`projectionVersion\`
and surrounding \`context\`. Chat contexts include a durable \`anchorId\` and \`backlink\`;
\`pathHint\` is only a navigation hint, not identity. Select words in a saved user or assistant
message, including a nested discussion. Desktop right-click offers pinned scripts plus
“Other script…”; long menus fold into “Scripts…”. On narrow touch layouts the settled selection
bar offers one “Scripts…” button opening the searchable native list. Its pin only changes
menu membership, never executes. Ask here, Highlight and native Copy remain available.
Chat-selection runs do not supply \`book\` or an interceptor's \`chat\`/\`message\`.

Selection is captured before pickers, review or forms. Selection parameters use its words
before their defaults; only an empty required parameter opens the initial form. The chat
adapter validates the captured revision and durably saves the anchor after review and forms,
before execution receives a backlink. Conflicts and failed saves do not execute the script.
Reruns retain that captured source, including its revision and anchor, rather than reading
current selection or creating another anchor. Changing a message does not retarget a run.
Ordinary selection execution does not edit message text. Explicit \`await selection.bind(notePath)\`
links only the captured occurrence to an existing card. Pass the actual path returned by
\`create()\`, not the proposed filename. On books this delegates to vocabulary marking for
the selected words in that book; chat-wide word-form marking is not supported.

The result is \`{status, targetPath, backlink, operationId, recoverable, reason?}\`.
Statuses are \`pending\`, \`applied\`, \`known-not-written\`, \`uncertain\`, \`undone\`.
Only \`applied\` means the link was acknowledged or proven by atomically stored operation
identity. The backlink addresses the source even on failure; it does not claim binding success.
A stale source, unsafe Markdown mapping, code/existing-link selection or an unrepresentable
target leaves the card intact. No nearest-occurrence fallback is used. The source conversation
must still be open, including for a rerun; its captured revision must still be current.

Card links in the conversation offer Open card, Copy source link and Remove link (Undo binding).
Removal applies only the owned inverse; it never deletes the card or restores a stale message.
Undoing a reply correction refuses if it cannot prove that active card links will be preserved.
Remove the owned links first, then undo the correction; refusal leaves source and binding status unchanged.
Recovery offers Retry binding only for pending/known-not-written operations. It does not rerun
translation or card creation. Uncertain publication requires inspection/reopen and cannot be
blindly retried or acknowledged from matching bytes. If journaling fails, retain the returned
card path; \`recoverable: false\` does not promise durable recovery. Active associations are
projected separately as untrusted words-to-note references; card contents are never loaded
into the model automatically.

\`const card = await create('Cards/sample.md', selection.text + '\\n\\n' + selection.backlink)\`
\`const binding = await selection.bind(card)\`
\`if (binding.status !== 'applied') log(binding.targetPath + ': ' + binding.status)\`

### book — when run on words in a book

Select words in the book reader (or tap a highlight) and the bar under the page runs a script on
them: the scripts on the book menu — chosen in Settings → Books, pinned from the script
list, or with \`// @book\` in their header — are offered there first, and "Other script…" picks any
other. Such a run finds the words in \`book\`; any other run finds \`null\`.
Parameters marked \`selection\` start out as the words, and the form is shown only when a
required one is still empty.

\`\`\`js
book.text      // the words selected, or the highlight's
book.sentence  // the whole sentence they are in (several, when the words run across them)
book.link      // a link to the place, as "Copy link" makes it: [[Dune.epub#cfi=…|Chapter 3]]
book.path      // the book's path in the vault
book.title     // the book's title
book.chapter   // the chapter — "Page N" in a PDF
book.cfi       // the place itself
book.language  // the book's language as it says it ('lv', 'en-GB'); '' when it says none
\`\`\`

A note that holds \`book.link\` — in its text or in a property — is marked in the book: the words
get a dotted underline, and tapping them opens the note.

\`\`\`js
// @name Word card
// @book
// @param word string "Word" selection
if (!book) return 'Run it on words selected in a book'
const translation = (await agent('Translate "' + params.word + '" into English as used here, answer with the translation only:\\n' + book.sentence)).trim()
await create('Cards/' + params.word + '.md', '**' + params.word + '** — ' + translation + '\\n\\n> ' + book.sentence + '\\n> — ' + book.link + '\\n')
\`\`\`

### vocabulary — a word underlined everywhere in a book

\`vocabulary\` keeps a rule in a note's properties: these forms of a word are underlined wherever
they stand as whole words in a book (a reflowing one, not a PDF), and tapping one opens the note.
Several notes naming the same word make the tap a menu. The rule is properties of the note
(\`word-forms\`, \`word-language\`, \`word-books\`, \`word-scope\`, \`word-underline\`; see
\`query_docs\` section \`vault\`, Books), so a person can edit it by hand too.

| Function | Returns | Description |
|----------|---------|-------------|
| \`vocabulary.mark({ note, forms, language?, books?, scope?, replace? })\` | \`rule\` | Adds the forms (an array, or one string with commas) and the books to the note's rule, each once: the same call twice changes nothing. Run on words in a book, \`books\` is that book and \`language\` its language unless given. \`scope: 'language'\` applies it to every book in the language. \`replace: true\` puts the forms in place of the note's |
| \`await vocabulary.get(note)\` | \`rule \\| null\` | \`{ note, forms, language, books, scope, on }\`, or null when the note names no forms |
| \`vocabulary.off(note)\`, \`vocabulary.on(note)\` | — | Stops underlining the note's words, or starts again; the forms stay |
| \`vocabulary.mark({ highlight, forms, color?, replace? })\` | \`{ highlight, book, text, forms, note }\` | Keeps the forms with a highlight instead, in its entry in the highlights note; a tap on the words leads to that entry. \`highlight: book\` is the words the script was run on — highlighted first (in \`color\`, yellow by default) when they are not yet; a link to a highlight's place (\`[[Book.epub#cfi=…]]\`, the \`highlight\` this returns) names one there already. Forms are added, each once, or put in place of its own with \`replace\` |
| \`await vocabulary.get({ highlight })\` | \`object \\| null\` | The highlight's words and forms, or null when there is no highlight at that place |
| \`vocabulary.off({ highlight })\` | — | Takes the highlight's forms away: a highlight is underlined everywhere while it has forms. \`on\` has no highlight form |

The note must exist. Forms are matched whole, ignoring case; letters with and without a
diacritic are different words, and nothing is reduced to a stem: list each form to underline.
A form of several words is kept but underlines nothing yet.

\`\`\`js
// @name Translate word
// @book
// @param word string "Word" selection
if (!book) return 'Run it on words selected in a book'
const answer = await agent('Translate "' + params.word + '" as used here. First line: the translation. Second line: the word\\'s forms in ' + (book.language || 'its language') + ', separated by commas.\\n' + book.sentence)
const [translation, forms = params.word] = answer.trim().split('\\n')
const card = await create('Cards/' + params.word + '.md', '**' + params.word + '** — ' + translation + '\\n\\n> ' + book.sentence + '\\n> — ' + book.link + '\\n')
await vocabulary.mark({ note: card, forms: [params.word, ...forms.split(',')] })
\`\`\`

Terms kept as highlights in one shared highlights note (Settings → Books → Highlights → one note
for every book, a template whose body may have \`{{ forms }}\` for them) — the term highlighted, its
forms underlined everywhere in the book, a tap on any of them bringing back its entry:

\`\`\`js
// @name Term
// @book
// @param word string "Term" selection
if (!book) return 'Run it on a word selected in a book'
const answer = await agent('List the forms of "' + params.word + '" in ' + (book.language || 'its language') + ' that a text would use, separated by commas, nothing else.\\n' + book.sentence)
const term = await vocabulary.mark({ highlight: book, forms: [params.word, ...answer.split(',')], color: 'purple' })
return term.text + ': ' + term.forms.join(', ') + ' — kept in ' + term.note
\`\`\`

### message and chat — when a script is a chat's interceptor

A script with \`// @interceptor\` in its header, chosen as an interceptor (an agent's settings, or a
chat's), runs on each message the person sends in that chat before the agent sees it, or in
parallel with **Reply only** enabled. It finds
the message in \`message\` and the chat around it in \`chat\`; any other run finds \`null\` in both.
Both are read-only copies: changing them throws.

\`\`\`js
message.kind         // 'message' here; 'answer' when it checks the agent's answer (below)
message.text         // what was typed
message.attachments  // vault paths attached to it
chat.id, chat.title, chat.path    // the chat, and its file (null before it has one)
chat.kind            // 'chat', or 'comment' for a discussion on a note
chat.messages        // the conversation so far: [{ role: 'user' | 'assistant', text, attachments?, timestamp }]
chat.attachments     // every path attached in the chat so far
chat.activeNote      // the note open in the editor, or null
chat.note            // for a comment, the note it is about; otherwise null
chat.agent           // { id, name, description, providerId, modelId, permissionMode,
                     //   toolModes, fullVaultAccess, scope } as this chat runs it
\`\`\`

With **Reply only** off (the default), what it returns decides:

| return | what happens |
|---|---|
| nothing, \`null\`, \`true\` | the message goes to the agent as written |
| \`'text'\` | this text goes instead |
| \`{ text?, attachments? }\` | sent, with either replaced |
| \`{ reply: 'text' }\` | the agent is not asked: the message and this answer go into the chat |
| \`{ hold: 'why' }\` | not sent: it stays as a draft with the reason beside it, for the person to send, change or delete |

Beside a send, \`approve\` and \`deny\` answer for the person on the tool calls the agent makes in
the turn this message starts, where they would have been asked: \`approve: true\` (every such
call), \`approve: ['edit', 'write']\` (those tools), or \`approve: (call) => …\` — \`call\` is
\`{ name, args, outOfScope }\`, and it answers \`true\` to run it, \`false\` to refuse it, anything else
to ask the person as usual (within 5 seconds, or the person is asked). \`deny: ['rm']\` refuses
those tools. Only a function can approve a call outside the chat's scope. The say ends with the
turn, or when another message joins it. A tool switched off is never offered, whatever this says.

For MCP calls, \`call\` also includes \`permissionKey\` (the pinned server/tool identity) and
\`destinationKey\` (the pinned HTTP endpoint). Prefer these to the mutable provider alias
\`name\` in decision functions. Static MCP names in approval/denial lists are bound once to
the owners present when the script starts. Approval follows that exact tool and endpoint,
including across compaction, never a replacement server reusing its alias. Denial follows the
original server/tool even if its endpoint changes; unresolved denials remain restrictive.
An unknown MCP approval name cannot authorize a server connected later.

With **Reply only** on, the same read-only \`message\` and \`chat\` snapshots are supplied, but the
message and its attachments are sent to the main agent immediately and unchanged. Return
\`{ reply: 'text' }\` to add an asynchronous interceptor answer under that person's message,
not an answer instead of the main agent. Return nothing, \`null\` or \`true\` to show nothing.
A bare string is still a rewrite, not a reply. Rewrites (\`'text'\`, \`{ text?, attachments? }\`),
\`hold\`, and \`approve\`/\`deny\` have no effect in this mode; an ignored rewrite, hold or tool
policy leaves a quiet explanation under the message. Approval callbacks are never called.
Failures and timeouts show their reason there without stopping the main turn. The pattern
filter still applies. Replies stay with their own messages and are saved with them, even if
later reviews finish first; they never enter the main agent's conversation. Stopping a review
does not turn an already-sent message into a draft or undo the script's earlier side effects.

A script that throws, returns something else, is not confirmed on this device or runs out of
time never loses the message: with **Reply only** off it is kept back as a draft with the reason
beside it, and the person retries the script or sends it as is. So does stopping from the chat.
With several interceptors, the script is given what the one before it returned, and what it
returns is what the next one gets. A stop or a timeout does not undo what the script already did.

\`\`\`js
// @name Quick tasks
// @interceptor 10
// Chosen with the pattern ^/todo — every other message goes straight to the agent.
const task = message.text.replace(/^\\/todo\\s*/, '')
const line = '- [ ] ' + task + '\\n'
const text = await read('Tasks.md').catch(() => null)
if (text === null) await create('Tasks.md', line)
else await write('Tasks.md', text + line)
return { reply: 'Added: ' + task }
\`\`\`

#### Checking the agent's answers

With **Checks** set to the agent's answers (or both), the script also runs when the agent's turn
ends with a final answer, before anything else happens in the chat. Then \`message.kind\` is
\`'answer'\` (it is \`'message'\` for the person's message), \`message.text\` is the answer,
\`message.attachments\` is empty, and \`message.tools\` lists the turn's tool calls, read-only:
\`[{ name, args, result, refused }]\` (\`result\` is null for a call that never ran). \`chat.messages\`
ends with the person's message the answer replies to. What it returns decides, by itself, with
nobody asked:

| return | what happens |
|---|---|
| nothing, \`null\`, \`true\` | the answer stays |
| \`'text'\` or \`{ text }\` | this text takes the answer's place; the original stays in the reply's window, a press away |
| \`{ note: 'text' }\` | the answer stays, with this line under it (beside \`text\` too) |

Anything else — \`reply\`, \`hold\`, \`attachments\`, \`approve\`, \`deny\` — is refused, and the
answer stays with the reason under it, as it does when the script throws, times out or is
stopped. The replacement is what the agent is told it said in later turns. Tool calls and file
changes made during the turn are not undone. Messages the person sends during the check wait.

\`\`\`js
// @name Units
// @interceptor 10
if (message.kind !== 'answer') return
const fixed = message.text.replace(/(\\d+) ?mi\\b/g, (_, n) => Math.round(n * 1.609) + ' km')
if (fixed !== message.text) return { text: fixed, note: 'Miles turned into kilometres.' }
\`\`\`

\`message\` and \`chat\` are not reserved names: a script with its own \`const message\` has its own.

### Reserved names

The compiler declares these names inside the script function:

\`dayjs\`, \`read\`, \`edit\`, \`write\`, \`create\`, \`remove\`, \`move\`, \`copy\`,
\`ls\`, \`find\`, \`replace\`, \`open\`, \`setCover\`, \`noteInfo\`, \`agent\`, \`extractVideoFrames\`, \`agents\`,
\`form\`, \`log\`, \`params\`, \`signal\`, \`fetch\`, \`applyTemplate\`, \`listTemplates\`,
\`createFromTemplate\`, \`generateImage\`, \`downloadImage\`, \`downloadFile\`, \`notice\`,
\`show\`, \`runScript\`, \`setStatus\`, \`activeNotePath\`, \`unzip\`, \`view\`.

The component classes listed in the view reference are reserved too. Declaring one of these
names inside the script fails to start it, with a message naming the conflict.

### Shadowable globals

\`event\`, \`book\`, \`selection\`, \`books\`, \`analytics\`, \`vocabulary\`, \`message\` and \`chat\` are
supplied by the surrounding scope, not reserved inside the script. A script can declare its
own variable with one of those names without a compiler error.

### Lint-rule globals

The read-only context keeps exactly these names:

\`params\`, \`signal\`, \`dayjs\`, \`event\`, \`book\`, \`log\`, \`activeNotePath\`,
\`read\`, \`ls\`, \`find\`, \`noteInfo\`, \`listTemplates\`.

Other functions throw when called; other objects are unavailable. A lint rule changes a note
only by returning its fixed text, not through write APIs.

### Run lifecycle

Every run is listed while Obsidian is open — its status, how long it took, each \`log()\` line
with the time it was printed, and what it returned — under **Show script runs**, where it can
also be stopped or run again. Nothing about a run is written to the vault.

Stop revokes the run's file-writing, network and prompt APIs, including child scripts and
automations. Interceptor deadlines do the same; a timed-out approval callback loses its
capabilities too. Catching an error does not restore them. An already-issued vault mutation
cannot be cancelled: the row says **Stopping…** until admitted operations settle, then
**Stopped**. Earlier writes are not rolled back. This is cooperative cancellation, not a
JavaScript sandbox: check \`signal\` and yield in long loops; Stop cannot interrupt synchronous
JavaScript or recall requests already sent to a server.

---

## Examples

### Read and transform
\`\`\`js
// @name Summarize Note
// @description Create an AI summary of a note
// @param path string "Path to the note"
const content = await read(params.path)
const summary = await agent("Summarize this concisely:\\n\\n" + content)
await create(params.path.replace('.md', ' Summary.md'), summary)
return "Summary created"
\`\`\`

### Batch processing
\`\`\`js
// @name Tag Untagged Notes
// @description Find notes without tags and add a default tag
// @param tag string "Tag to add"
const files = await find({
  criteria: [
    { type: "property", operator: "notExists", property: "tags" },
    { type: "path", operator: "startsWith", value: "Notes/" },
  ]
})
for (const path of files) {
  const content = await read(path)
  const newContent = content.replace(/^---/, "---\\ntags: [" + params.tag + "]")
  await edit(path, content, newContent)
}
return files.length + " notes tagged"
\`\`\`

### User interaction
\`\`\`js
// @name Quick Note
// @description Create a note with a form
const result = await form([
  { name: "title", label: "Title", required: true },
  { name: "body", label: "Content", type: "textarea" },
  { name: "important", label: "Mark as important", type: "boolean" },
])
if (!result) return "Cancelled"
const prefix = result.important === "true" ? "⚠️ " : ""
await create("Notes/" + result.title + ".md", prefix + result.body)
return "Created: " + result.title
\`\`\``
