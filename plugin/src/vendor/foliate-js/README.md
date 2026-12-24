# foliate-js (vendored)

The e-book engine behind Abele's book reader.

- Upstream: https://github.com/johnfactotum/foliate-js
- Commit: `78914aef4466eb960965702401634c2cb348e9b1` (2026-05-01, "Use original hrefs for
  external links and add isExternal in fb2.js (#129)")
- Licence: MIT, `LICENSE` in this directory, copied from the same commit.

The author does not publish the library to npm and asks projects to carry the source; the
`foliate-js` package on npm is a republish by somebody else and is not used. The files here were
taken from the commit above as they are, and changed only where this README lists a patch.
Updating is a deliberate step: take a newer commit, re-apply the patches, update this file.

## Files taken

`view.js`, `epub.js`, `epubcfi.js`, `paginator.js`, `fixed-layout.js`, `progress.js`,
`overlayer.js`, `text-walker.js`, `search.js`, `footnotes.js`, `mobi.js`, `fb2.js`,
`comic-book.js`.

Not taken: the demo reader (`reader.html`, `reader.js`, `ui/`), `opds.js`, `dict.js`,
`quote-image.js`, `uri-template.js`, the tests, the rollup setup and upstream's own `vendor/`
(zip.js, fflate and PDF.js). Archives are opened by Abele with the `fflate` package it already
depends on.

## Local changes

Every change is marked `ABELE PATCH` at its site.

1. **The frame sandbox is the host's to set** (`frame-options.js`, new; `paginator.js`,
   `fixed-layout.js`). Upstream hard-codes `allow-same-origin allow-scripts` on every page frame,
   because WebKit does not deliver events into a frame without `allow-scripts` (WebKit bug
   218086). Abele drops `allow-scripts` wherever the engine allows it — Chromium, which is the
   desktop app and Android — and keeps it only on the iPhone and iPad.
2. **Archives and PDF are opened by the host** (`view.js`, `makeBook`). The branches that
   imported upstream's vendored zip.js and PDF.js throw instead; the MOBI branch imports `fflate`
   from npm instead of upstream's vendored copy. Abele builds the book object itself and passes
   it to `open()`, so `makeBook` is only reached for formats that need neither.

3. **A book may name its fixed-layout renderer** (`view.js`, `open`). A book object carrying
   `fixedLayoutRenderer` gets that element instead of `foliate-fxl`: Abele's continuous scroll
   for PDFs (`src/reader/pdfScroll.ts`) is one.

4. **MOBI metadata is unescaped in an inert document** (`mobi.js`, `unescapeHTML`). Upstream set a
   book's own title, author and description as `innerHTML` of a `textarea` made in the app's
   document; a crafted value can end the textarea and leave an element that loads and runs there.
   Abele makes the textarea in a document from `DOMParser`, where nothing loads or runs.

   Books in the other formats are also read more completely than upstream reads them:

   - `mobi.js`, Kindle's KF8: stylesheets and drawings carry their media type, without which they
     were refused and the book showed unstyled; text is unpacked by one read at a time, so two
     parts asked for at once cannot mix their records; each part is parsed by itself, as HTML only
     when it is not well-formed, for its text as for its page; a missing picture or font leaves
     the page without it, not the book without the page; a drawing repeated in a part shows each
     time.
   - `mobi.js`, old Mobipocket: a header too short to hold the flags of trailing bytes has none.
   - `mobi.js`: metadata that counts more entries than it has is an error, not a loop to that count.
   - `fb2.js`: a poem's title, a section's annotation, and emphasis and note links in verse show;
     the words of a line of verse in a tag the format does not have stay.
   - `progress.js`: the start and the end of a book are its first and last part with a page.
   - `comic-book.js`: a picture's extension counts in any case, and a Mac's `._` files are no pages.

5. **The engine's elements are named per load of the plugin** (`elements.js`, new; `view.js`,
   `paginator.js`, `fixed-layout.js`, `footnotes.js`). Upstream registers `foliate-view`,
   `foliate-paginator` and `foliate-fxl` once for the page. A name cannot be registered twice or
   taken back, so the plugin could not load again after being turned off and on, or updated,
   until the app restarted. Each load now registers `<name>-<six letters>` of its own, and
   creates its elements by those names. They are registered the first time a book asks for one
   (`defineOnFirstUse`, `tagName`), not when the module loads: a registered class holds the whole
   bundle it came from, so registering on load kept every earlier load of the plugin in memory.

6. **A finger that is selecting never moves the page** (`paginator.js`, the touch handlers).
   Upstream scrolled the page under every finger that moved and cancelled the move, which took a
   long press's small movements away from the platform's selection and turned the page under
   words being selected; and it turned the page by itself whenever a selection reached past the
   page while a pointer was down — a touch's pointer is cancelled, not lifted, once a long press
   selects, so that flag stayed set. Now a touch is a swipe only once it has moved past a small
   slop soon after it began, with nothing selected and nothing the host holds the page for
   (`holdPages`, a bar open); a touch that begins in something that scrolls sideways itself (a
   wide table) is left to it; and the host turns pages under a selection held at the edge
   (`src/reader/selectionPaging.ts`).

7. **Pages can move by part of a page, and scroll for a while where they were** (`paginator.js`,
   `columns`, `stepBy`, `showAnchor`, `setFlow`). A selection carried on past the page moves it by
   half a page (`src/reader/selectionStep.ts`): one column of two with `stepBy`, and on pages of
   one column a scroll with `setFlow('scrolled', anchor, true)` — in the page's own box, the text
   as wide as on its page and a line shown at the top as on a page, so going over to it and back
   moves no line. `showAnchor` puts a place on screen without selecting it.

8. **A swipe can turn the page without the page following the finger** (`paginator.js`,
   `stillSwipes`). In e-ink mode (`src/reader/eink.ts`) the host sets it: the page stays put while
   the finger moves — a slow screen redrawn at every move smears — and is turned once, its way,
   as the finger lifts.

8. **A hidden page is not laid out** (`paginator.js`, `Paginator.render`, `View.expand`). A tab
   put behind another has no size, and its resize observer fired a render at none: the chapter
   poured into columns of no height, a column per line, which the app had to lay out first when
   the tab was shown again — most of a second for a short chapter, seconds for a long one, and
   a frozen app for a reader's own book. It also moved to a place worked out from a page of no
   width, and said so as a relocation. Now nothing is rendered or measured while the tab has no
   size; its size coming back renders it once, at the place it had.
9. **A zoomed page scrolls from its edge** (`fixed-layout.js`, the host's style and `#render`).
   Upstream centred the pages with the flex box, which cuts off the left of a page wider than the
   screen; they are centred by their own auto margins now. The renderer also says the `scale` it
   drew at, which the host's zoom steps from.

   A chapter that cannot be loaded leaves the reader in the one it was in (`paginator.js`,
   `#goTo`). Upstream lost track of the chapter shown, and no page could be turned after it. A
   page turn that meets such a chapter goes on to the next one that opens.

9. **An annotation's key and its place can differ** (`view.js`, `addAnnotation`). An annotation
   carrying `cfi` is drawn there and kept under its `value`, so the marks of notes linking to
   words (`abele-link:<cfi>`) live beside a highlight on the same words instead of replacing it.

10. **An overlay is positioned when it is attached** (`paginator.js`, `View.overlayer`). The
    frame is laid out before its overlay exists. Leaving the new SVG at its default origin until
    a later resize notification places paginated marks a whole page before their words. Attaching
    it now immediately applies the frame's layout, including the scrolled page's margins, rather
    than relying on another resize or font event to place it.

11. **Relocations retain their cause** (`view.js`, `#onRelocate`). The paginator reports `anchor`
    when fonts, columns or other layout changes re-anchor the page, but the view discarded that
    reason. The host then treated a changed visible CFI range as fresh reading and echoed a
    remote place with a newer timestamp. Forwarding the reason lets the host update geometry and
    measurements without advancing the reading clock or discarding a queued remote place.

12. **Concurrent chapter loads share their pending URL** (`epub.js`, `Loader.loadItem`).
    Two root requests for the same chapter await one load, retaining a reference for each
    consumer instead of making a second URL the cache forgets. Recursive resource loads are
    not made to await their parent, so circular book resources cannot deadlock. Destroying
    a loader also invalidates pending URL creation and clears its reference bookkeeping.

13. **Fixed-layout frames release host-owned resources** (`fixed-layout.js`, `#releaseFrames`).
    A page source's optional `onUnload` callback is called when its frame leaves a spread or
    the renderer closes, including PDF images and their frame URLs. Independent consumers
    retain their own leases while a replacement spread is being loaded.

14. **Speech is supplied by the host** (`view.js`). The unused `initTTS` entry point and
    upstream's `tts.js` are omitted. Abele's narrator and read-aloud controls remain unchanged.

15. **Going somewhere waits for a page that is turning** (`paginator.js`, `goTo`). Upstream dropped
    it while a turn held the lock, so a chapter picked then, or another device's place followed by
    the turn itself, was never shown while the reader said it had been.

16. **Going somewhere says the place gone to** (`paginator.js`, `#afterScroll`; `progress.js`,
    `rangeFrom`; `view.js`, `#onRelocate`). A relocation told only what is on screen, from the top
    of the page. Kept as the book's place and opened after the text was laid out narrower or
    shorter, that was a page ending before the chapter gone to. `placeCFI` starts at the target.

    A place gone to by how far in it is — the slider, a page turned back into the end of a chapter —
    has no such words: a new layout keeps the share of the chapter and shows other words. That
    relocation says `byShare`, and the host keeps the page now shown.

## Additions

`view.d.ts`, `epub.d.ts` and `frame-options.d.ts` type the parts of the modules beside them that
Abele calls. They are Abele's, not upstream's.

## PDF

Upstream's `pdf.js` adapter is not carried as a file: Abele's `src/reader/pdfBook.ts` is adapted
from it (same MIT licence), using the PDF.js Obsidian ships instead of a vendored copy, and adding
the reader's page policy, audit and link rules. The two layer stylesheets are in
`src/vendor/pdfjs-css/`.

## What Abele adds around it

The engine itself does not make a book safe to show: its author says so, and asks for a Content
Security Policy. Abele's cleaning, policy and page audit are in `src/reader/bookSafety.ts`; the
reasons are in `docs/Book reader.md`.
