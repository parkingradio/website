# Images

Three kinds of items have an image, at most one each: [artists](artists.md#photos) and
[collectives](collectives.md#photos) a photo, and [sessions](sessions.md#flyers) a flyer. These are the rules that all
of these images follow. Their endpoints, and what makes them public, are in the document of each kind, and, for the
flyers that the public gets, in [Events](events.md).

Connected apps don't get this document (see [`read_documentation`](mcp.md#read_documentation)): what they need of it is
also in the part of the areas' documents that they get.

## Accepted images

Images are JPEG, PNG or WebP files of up to 10 MB, whose type is checked from their contents, and which the server can
read in full, of at most 100 million pixels: one it can't, e.g. because it's cut short, or too damaged to be decoded, is
refused. An empty file counts as no image.

## Sending and removing an image

An item's image is optional. It's sent along with the item's fields when the item is added, or on its own, and it's
removed on its own, with `DELETE` on the item's `…/photo` or `…/flyer`: changing the item's fields never changes it.
Requests that can send one are `multipart/form-data`, with the image in the part `photo`, or `flyer` for a session's:

- The `POST` that adds an item has two parts: the item's fields as JSON, in a field rather than a file, and its image,
  which can be left out.
- `PUT` on the item's `…/photo` or `…/flyer` has one part, the image, which replaces the item's image, if it has one.

A few other fields or files are ignored (see [Unknown fields, in Conventions](README.md#conventions)), but a second part
for the image isn't, even an empty one: the request fails.

`PUT` and `DELETE` change nothing else about the item, but set its `updatedBy` and `updatedAt` (see
[Changes, in Conventions](README.md#conventions)), since its image is part of it.

Besides their other errors, `POST` and `PUT` fail with 400 when the request is malformed, when the image isn't a JPEG,
PNG or WebP file that can be read (see [Accepted images](#accepted-images)), or, for `PUT`, when there's none, and with
413 when the image is larger than 10 MB.

An artist or a collective who applies sends photos with another request, which has its own parts (see
[`POST /api/applications`](applications.md#post-apiapplications)).

## Storage

Images are kept in the app's private S3 bucket (see [Private files](../../deployment.md#private-files)), or in a local
directory in development, and only the server reads them. An image is deleted once no item of its kind has it anymore:
removing or replacing an item's image, or deleting the item, never removes it from another item of the same kind that
has the same. Once deleted, it stays in the bucket's previous versions for as long as the database's backups are kept,
like the item's row, and is gone for good after that.

## Sizes

The server also keeps each image at two sizes, 320 and 1280 pixels wide, made when it's sent: WebP images, upright as
its EXIF orientation says, never larger than the image, nor taller than WebP allows. They keep none of its metadata,
e.g. where it was taken, but keep its colours, as far as Display P3 has them: those of an image with a colour profile
are in Display P3, with a Display P3 profile of the server's own, and those of an image without one are as they are,
without a profile. They're deleted with it.

When it starts, the server makes, in the background, the sizes that the images it keeps don't have: until then, and for
good for an image it can't read, the endpoints fail with 404 for a size that isn't there.

The server reads one image at a time, whatever it's for, e.g. making its sizes, in the background too, or
[the flyer it gives RA](ra-publication.md#the-flyer): a request with one to read meanwhile waits for its turn, and isn't
refused.

## Getting an image

The team gets an item's image with `GET` on its `…/photo` or `…/flyer`:

| Query parameter | |
|---|---|
| `width` | A whole number, `320` or `1280`, whatever its leading zeros: that size of the image (see [Sizes](#sizes)). Without it, the image as it was sent |

Other query parameters are ignored.

It responds with the image itself, with the type it was checked to have, or with its size, as `image/webp`, rather than
JSON. Browsers are told not to guess another type (`X-Content-Type-Options: nosniff`), and that they can keep it, only
in the browser that asked for it, never in a shared cache, but have to check with the server before showing it again
(`Cache-Control: private, no-cache`). The image and each of its sizes have an `ETag` of their own, which changes
whenever the image does, or, for a size, how sizes are made, and a request with it in `If-None-Match` gets a 304 without
the image, even when the image is missing.

Otherwise, it fails with 400 when `width` is anything else, or is given more than once, and with 404 when the item has
no image, or when what's asked for is missing: the image, or, with `width`, that size of it, e.g. one it doesn't have
yet, though the image can still be had as it was sent, and replaced.

## Public sizes

The public only ever gets the sizes of the images of what's public, i.e. public artists, public collectives and events,
never the images themselves, so that they and their metadata stay private. Public profiles, as `photo`, and events, as
`flyer`, give the URLs of the sizes of their image, by width, `{"320": "<url>", "1280": "<url>"}`, or null when they
have none.

Clients take these URLs from the responses that give them, and never build them. Each one names the image, by its
content, and the size, e.g. `/api/artists/photos/<sha256>/w320.v2.webp`: so it's the same for every artist who has the
same photo, and likewise for collectives and for events, and it changes whenever what it serves would, when the image
changes, or how its sizes are made.

The endpoints at these URLs, [`GET /api/artists/photos/:image/:size`](artists.md#get-apiartistsphotosimagesize),
[`GET /api/collectives/photos/:image/:size`](collectives.md#get-apicollectivesphotosimagesize) and
[`GET /api/events/flyers/:image/:size`](events.md#get-apieventsflyersimagesize), respond with the size as `image/webp`.
Browsers are told not to guess another type (`X-Content-Type-Options: nosniff`). They can keep it for good, without
checking with the server again, since what's at that URL never changes, and shared caches, e.g. Cloudflare's, for 4
hours, since it can stop being public (`Cache-Control: public, max-age=31536000, s-maxage=14400, immutable`). It has no
`ETag`. Each endpoint only serves the sizes of the images of its own kind of item, while anything public of that kind
has them, even when others that aren't public have them too. Something public of another kind that has the same image
doesn't count: its sizes are at their own URLs.

So once an item isn't public anymore, or once its image is replaced or removed, public responses stop giving its sizes
right away, but whoever has their URLs can still get them from a shared cache until those 4 hours are up, and a browser
that already has them can show them for good.

These endpoints fail with 404 when nothing public of their kind has that image, e.g. once what had it isn't public
anymore, or once its image is replaced, when `:size` isn't the name of one of its sizes, e.g. one of another width, or
when that size is missing (see [Sizes](#sizes)). Their errors are never kept (`Cache-Control: no-store`), so that the
size is served as soon as it's there, or public again.
