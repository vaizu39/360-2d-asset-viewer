# Offline 360 & Image Sequence Viewer

Client-only static viewer intended for GitHub Pages.

## Dataset

Select the parent folder containing:

- `asli/` for original images
- `preview/` for optional lightweight WebP images

360 naming:

`{name}_{elevation}_{rotation}.png`

Examples:

`miku_head_000_000.png`
`miku_head_022_022.png`
`miku_head_067_045.png`

The parser reads the last two underscore-separated tokens, so underscores in the name are allowed.

Image sequence naming:

`{name}_{frame}.png`

Examples:

`miku_head_0001.png`
`miku_head_0002.png`

## Notes

- No server, API key, Google Drive, or localStorage cache is used.
- Files are processed locally by the browser.
- `preview/` is preferred when a matching basename exists; `asli/` is the fallback.
- Canvas image smoothing is disabled for hard-edged pixel/sakuga-style imagery.
- The viewer keeps the active image and nearby images in memory and unloads farther images.


## RAW download & filename

The viewer shows the exact current source filename below the image.

`Download RAW` downloads the matching original from `raw/`. For compatibility with the first version, `asli/` is also accepted as the original folder. `preview/` is never used for RAW downloads.
