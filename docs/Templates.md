# Custom Templates

Templates allow you to quickly create notes with predefined structure, variables, and automation.

## Creating a Template

A template is a regular markdown file with special frontmatter properties:

```yaml
---
type: template
template_for: place
template_dir: "Travel/Places"
order: 1
target_folder: "Places/{{ date.format('YYYY') }}"
target_name: "{{ name }}"
---

# {{ name }}

Visited: {{ date }}
```

### Required Properties

| Property | Description |
|----------|-------------|
| `type` | Must be `"template"` |
| `template_for` | Note type: `place`, `book`, `default`, etc. Used for grouping |

### Optional Properties

| Property | Description |
|----------|-------------|
| `template_dir` | Hierarchy path in selection modal: `"Dir1/Dir2"` |
| `order` | Sort order (lower = higher in list) |
| `target_folder` | Destination folder for new note (supports variables) |
| `target_name` | File name without extension (supports variables) |
| `callbacks` | Commands to execute after creation: `"command:id1;command:id2"` |
| `template_for_*` | Properties to set on target note (see below) |

## Variables

Variables use `{{ }}` syntax and work in template body, `target_folder`, and `target_name`.

### Date Variables

| Syntax | Result |
|--------|--------|
| `{{ date }}` | Current date (`YYYY-MM-DD`) |
| `{{ date.format('DD.MM.YYYY') }}` | Custom format |
| `{{ date.offset(7) }}` | Date + 7 days |
| `{{ date.offset(-1).format('MMM D') }}` | Yesterday with custom format |

### User Variables

Any other `{{ variable_name }}` becomes a text input field in the modal:

```markdown
# {{ title }}

Author: {{ author }}
Rating: {{ rating }}
```

This template prompts for three inputs: title, author, rating.

### Wikilink Variable

Opens a file picker. The selected file is inserted as `"[[path/to/file|file]]"` — always quoted, with `|alias` showing the filename. `.md` extension is stripped automatically.

```
{{ project::wikilink }}
```

### Image Variable

Image picker with three sources: vault file, disk file, or clipboard paste. The image is imported into the vault attachment folder and the variable is replaced with the resulting path.

```
{{ cover::image }}
```

### Select Variable

Dropdown with predefined options:

```
{{ status::select(Draft,Active,Done) }}
{{ priority::select(Low,Medium,High) }}
```

### List Variables

| Syntax | UI | Output |
|--------|----|--------|
| `{{ tags::list }}` | Textarea, one item per line | YAML list: `- tag1`, `- tag2` |
| `{{ links::wiki_list }}` | File picker per item (add/remove) | YAML wikilink list: `- "[[file]]"` |

### Default Values

Any variable (except `date` and plugin) supports a default value via `::default(...)`:

```
{{ title::default(Untitled) }}
{{ project::wikilink::default(Projects/Main.md) }}
{{ status::select(Draft,Active,Done)::default(Draft) }}
{{ tags::list::default(tag1,tag2) }}
{{ links::wiki_list::default(fileA.md,fileB.md) }}
```

Defaults pre-fill the form but can be overridden by the user. `initialValues` (e.g. selected text) take priority over defaults.

**Escaping:** use `\(` `\)` `\,` for literal parentheses and commas inside default values:

```
{{ ref::wiki_list::default(path/normal.md,path/name\(with parens\).md) }}
```

### Plugin Method Calls

```
{{ plugin_id;method_name;Label text }}
```

Calls `app.plugins.plugins[plugin_id][method_name](userInput)` and inserts the result,
only after this template version has been confirmed on this device. Without confirmation,
the field inserts the supplied text without calling the method.

## Target Note Properties

Use `template_for_*` properties to set frontmatter on the created note. This is useful when Obsidian's property type system prevents you from using variables directly (e.g., date fields).

```yaml
---
type: template
template_for: note
template_for_created: "{{ date }}"
template_for_status: draft
template_for_tags: "idea, {{ category }}"
---

# {{ title }}
```

When this template is applied, the resulting note will have:

```yaml
---
type: note
created: 2026-01-03
status: draft
tags: "idea, science"
---

# My Note Title
```

The `template_for_` prefix is stripped, and variables are resolved.

## Commands

### Create Note from Template

1. Opens template selection modal (grouped by `template_dir`)
2. Prompts for variables (if any)
3. Creates file at `target_folder/target_name.md` (or Obsidian default location)
4. Executes `callbacks` sequentially

### Replace Current Note with Template

Replaces entire content of active file. Ignores `target_folder` and `target_name`.

### Insert Template at Cursor

Inserts template content at cursor position. Ignores `target_folder` and `target_name`.

## Selection Autofill

When text is selected before invoking a template:

- **1 variable**: Auto-filled, no prompt shown
- **Multiple variables**: First variable auto-filled, prompt shown for the rest

## Default Template

A template with `template_for: default` automatically applies to new empty files.

```yaml
---
type: template
template_for: default
---

Created: {{ date }}
```

**Conditions:**
- File must be empty
- File path not in excluded folders (configurable in settings)

## Callbacks

Execute commands after note creation:

```yaml
callbacks: "command:daily-notes:create;command:templater:insert"
```

Format: `command:<command-id>` separated by `;`

Templates with callbacks or plugin-method placeholders require explicit confirmation on each
device, using the same Review dialog as scripts. Approval covers the full template text and
the execution settings used; an edit requires confirmation again. Existing templates and
local or agent writes are not automatically approved, and the setting for scripts from other
devices does not disable this check.

**Settings → Scripts → Review scripts before they run** does. Switched off, every script and
template runs without asking, on all your devices, including code an agent wrote that you have not
seen. Switch it on again and whatever you have not approved waits for you.

Until confirmed, ordinary content is applied and notes are still created, but callbacks are
skipped and plugin-method fields retain the supplied text. A persistent notice offers
**Review**, once per version per session. **Confirm** enables future uses on this device,
without replaying the skipped work; **Not now** leaves it waiting. Automatic defaults, scripts
and agents do not wait for the dialog. Confirmations do not sync or travel in settings
transfer. Templates with no executable features need no confirmation.

Commands run sequentially via `app.commands.executeCommandById()`.

## Settings

| Setting | Description |
|---------|-------------|
| `excludedPathsForDefaultTemplate` | Folders where default template won't apply (e.g., `attachments/`, `templates/`) |

## Examples

### Book Note

```yaml
---
type: template
template_for: book
template_dir: "Reading"
order: 1
target_folder: "Books"
target_name: "{{ title }}"
template_for_author: "{{ author::wikilink }}"
template_for_status: "{{ status::select(To Read,Reading,Finished)::default(To Read) }}"
template_for_tags: "{{ tags::list::default(book) }}"
---

# {{ title }}

Started: {{ date }}

## Notes

```

### Daily Note

```yaml
---
type: template
template_for: daily
target_folder: "Journal/{{ date.format('YYYY/MM') }}"
target_name: "{{ date }}"
---

# {{ date.format('dddd, MMMM D') }}

## Tasks

- [ ] 

## Notes

```

### Meeting Note with Callback

```yaml
---
type: template
template_for: meeting
template_dir: "Work/Meetings"
callbacks: "command:calendar:insert-event"
---

# {{ topic }}

Date: {{ date }}
Attendees: {{ attendees }}

## Agenda

## Action Items

- [ ] 
```
