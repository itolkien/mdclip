# mdclip

mdclip is a small Chrome extension that copies the current selection or the readable page content as clean Markdown.

It adds a single right-click menu item: `mdclip`.

## Features

- Copy the readable page content as Markdown
- Copy only the selected section when text is selected
- Preserve headings, links, images, lists, tables, blockquotes, code blocks, and inline formatting
- Resolve relative links and images to absolute URLs
- Remove common page noise such as navigation, footers, sidebars, forms, buttons, ads, and media fallback text
- Include the source URL in the copied Markdown

## Installation

Download the latest release zip from the [Releases](https://github.com/itolkien/mdclip/releases) page.

Then:

1. Extract the zip file.
2. Open `chrome://extensions`.
3. Enable `Developer mode`.
4. Click `Load unpacked`.
5. Select the extracted `mdclip` folder.

After updating the extension, reload it from `chrome://extensions` and refresh any pages that were already open.

## Usage

### Copy the full readable page

1. Open an article, documentation page, or blog post.
2. Right-click anywhere on the page.
3. Click `mdclip`.
4. Paste the Markdown wherever you need it.

### Copy a selected section

1. Select the paragraph or section you want.
2. Right-click the selection.
3. Click `mdclip`.
4. Paste the selected content as Markdown.

## Development

```bash
npm ci
npm test
```

## Notes

Chrome does not allow extensions to replace or suppress the native right-click menu. mdclip intentionally adds one clear menu item and keeps the workflow simple.

## License

MIT
