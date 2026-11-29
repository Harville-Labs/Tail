# Feedback form example

A plain HTML page with a feedback form that posts to Tail's public intake endpoint, `POST /api/v1/intake`. Copy the form and the script into your own site.

This is the one place in the repository with hand-written JavaScript. It is an example for other people's sites, which may have no build step, so it stays a single file with no dependencies.

## Use it

1. In Tail, open the project's intake settings and create an intake key. Add your site's origin (for example `https://www.example.com`) to the key's allowed origins. Tail answers browser requests only from those origins.
2. In `index.html`, set `data-tail-url` to your Tail address and `data-tail-key` to the key's public key (`tail_pk_...`). The public key is not a secret; it only lets a page file feedback into that one project.
3. Serve the page from an allowed origin. To try it locally, add `http://localhost:8080` to the key and run `bunx serve -l 8080 examples/feedback-form`, or any static file server.

Each submission becomes a `feedback` issue in `triage`. The `meta` object (here, the page URL and the browser language) is shown as a table under the body. See [docs/api.md](../../docs/api.md#intake) for the limits and error codes.
